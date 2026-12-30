// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
//
// signoff-host on Windows (SIGNOFF-75). The same commands, files and frames as signoff-host.c, which explains them.
// What differs:
// - The terminal is a pseudoconsole (Windows 10 1809 or newer).
// - Viewers connect to a named pipe with a random name. The name is in <name>.json, in a folder of this user, and the
//   pipe lets in this user only: nobody else on the PC can read the session or pose as it.
// - Threads instead of poll(): one reads the program, one types to it, one waits for it, and two serve each viewer.
//   Everything they share is behind `lock`.
#define WIN32_LEAN_AND_MEAN
#define UNICODE
#define _UNICODE
#define _WIN32_WINNT 0x0A00
#define NTDDI_VERSION 0x0A000006
#include <windows.h>
#include <bcrypt.h>
#include <sddl.h>
#include <shellapi.h>
#include "host-common.h"

#ifndef PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE
#define PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE 0x00020016
#endif
#define PIPE_PREFIX "\\\\.\\pipe\\signoff-host-"
#define WAIT_FREE_MS 2000 // how long stop waits for the name to be free
#define GOODBYE_MS 1000   // viewers get this long to take the last output

typedef struct {
  HANDLE pipe, wake; // wake: something to write, or it is gone
  Buf in, out;
  int cols, rows, gone, threads;
} Viewer;

// ---- small helpers -------------------------------------------------------------------------------------------------

static const char *problem(void) {
  static char s[512];
  DWORD code = GetLastError();
  wchar_t w[400];
  DWORD n = FormatMessageW(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS, NULL, code, 0, w, 400, NULL);
  while (n && (w[n - 1] == '\r' || w[n - 1] == '\n' || w[n - 1] == '.')) n--;
  w[n] = 0;
  if (!n || !WideCharToMultiByte(CP_UTF8, 0, w, -1, s, sizeof s, NULL, NULL)) snprintf(s, sizeof s, "Windows error %lu", code);
  return s;
}
static wchar_t *wide(const char *s) {
  int n = MultiByteToWideChar(CP_UTF8, 0, s, -1, NULL, 0);
  wchar_t *w = malloc((size_t)n * sizeof *w);
  if (!w) { errno = ENOMEM; die("memory"); }
  MultiByteToWideChar(CP_UTF8, 0, s, -1, w, n);
  return w;
}
static char *utf8(const wchar_t *w) {
  int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, NULL, 0, NULL, NULL);
  char *s = malloc((size_t)n);
  if (!s) { errno = ENOMEM; die("memory"); }
  WideCharToMultiByte(CP_UTF8, 0, w, -1, s, n, NULL, NULL);
  return s;
}
static int64_t now_ms(void) {
  FILETIME t;
  GetSystemTimeAsFileTime(&t);
  return (int64_t)(((uint64_t)t.dwHighDateTime << 32 | t.dwLowDateTime) / 10000) - 11644473600000LL;
}
static void info_path(wchar_t *out, size_t cap, const wchar_t *dir, const wchar_t *name) {
  if (wcspbrk(name, L"/\\:") || name[0] == '.' || !name[0]) { fprintf(stderr, "signoff-host: bad session name\n"); exit(2); }
  if (_snwprintf(out, cap, L"%ls\\%ls.json", dir, name) < 0) { fprintf(stderr, "signoff-host: path too long\n"); exit(2); }
}

// What <name>.json says: the host's process id, and its pipe. 0: no such session.
static int read_info(const wchar_t *file, DWORD *host, char *pipe, size_t cap) {
  HANDLE f = CreateFileW(file, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, 0, NULL);
  if (f == INVALID_HANDLE_VALUE) return 0;
  char s[1024];
  DWORD n = 0;
  ReadFile(f, s, sizeof s - 1, &n, NULL);
  CloseHandle(f);
  s[n] = 0;
  unsigned long pid = 0;
  if (sscanf(s, "{\"host\":%lu", &pid) != 1) return 0;
  *host = pid;
  const char *p = strstr(s, "\"pipe\":\"");
  if (!p) return 0;
  size_t at = 0;
  for (p += 8; *p && *p != '"' && at + 1 < cap; p++) { if (*p == '\\') p++; pipe[at++] = *p; }
  pipe[at] = 0;
  return strncmp(pipe, PIPE_PREFIX, sizeof PIPE_PREFIX - 1) == 0;
}

static HANDLE dial(const wchar_t *dir, const wchar_t *name) {
  wchar_t file[MAX_PATH * 4];
  info_path(file, MAX_PATH * 4, dir, name);
  DWORD host;
  char pipe[256];
  if (!read_info(file, &host, pipe, sizeof pipe)) return INVALID_HANDLE_VALUE;
  wchar_t *w = wide(pipe);
  HANDLE h;
  for (;;) {
    h = CreateFileW(w, GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_EXISTING, FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, NULL);
    // Busy: every waiting end was just taken by another viewer; the host makes a new one at once.
    if (h != INVALID_HANDLE_VALUE || GetLastError() != ERROR_PIPE_BUSY || !WaitNamedPipeW(w, 2000)) break;
  }
  free(w);
  return h;
}

// One read or write on a pipe that is read and written at the same time. 0: the other end is gone.
static DWORD pipe_io(HANDLE h, void *p, DWORD n, int writing) {
  OVERLAPPED o = {0};
  o.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
  DWORD done = 0;
  BOOL ok = writing ? WriteFile(h, p, n, NULL, &o) : ReadFile(h, p, n, NULL, &o);
  if (ok || GetLastError() == ERROR_IO_PENDING) ok = GetOverlappedResult(h, &o, &done, TRUE);
  CloseHandle(o.hEvent);
  return ok ? done : 0;
}
static int send_all(HANDLE h, char *p, size_t n) {
  while (n) {
    DWORD w = pipe_io(h, p, n > 1 << 20 ? 1 << 20 : (DWORD)n, 1);
    if (!w) return 0;
    p += w;
    n -= w;
  }
  return 1;
}

// ---- the host ------------------------------------------------------------------------------------------------------

static CRITICAL_SECTION lock;
static CONDITION_VARIABLE typed;            // keys has something, or the program ended
static Viewer *viewers[MAX_VIEWERS];        // the one here longest is first
static int viewers_n, looked_at;
static Buf keys;
static int cols, rows, stopping, child_gone, output_done;
static HPCON console;
static HANDLE console_in, console_out, child, job, all_done, stop_asked;
static wchar_t info_file[MAX_PATH * 4];

static void wake(Viewer *v) { SetEvent(v->wake); }
static void tell_all(char kind, const void *s, size_t n) {
  for (int i = 0; i < viewers_n; i++) { frame(&viewers[i]->out, kind, s, n); wake(viewers[i]); }
}
static void resize(int c, int r, const Viewer *by) {
  if (c <= 0 || r <= 0 || (c == cols && r == rows)) return;
  cols = c;
  rows = r;
  if (console) ResizePseudoConsole(console, (COORD){(SHORT)c, (SHORT)r});
  for (int i = 0; i < viewers_n; i++) if (viewers[i] != by) { size_frame(&viewers[i]->out, 'S', c, r); wake(viewers[i]); }
}

// Gives the name back, when the file is still ours.
static void let_go(void) {
  DWORD host;
  char pipe[256];
  if (read_info(info_file, &host, pipe, sizeof pipe) && host == GetCurrentProcessId()) DeleteFileW(info_file);
}

// Out of the list at once; freed by the last of its two threads.
static void leave(Viewer *v) {
  if (v->gone) return;
  v->gone = 1;
  for (int i = 0; i < viewers_n; i++) if (viewers[i] == v) {
    memmove(&viewers[i], &viewers[i + 1], (size_t)(viewers_n - i - 1) * sizeof *viewers);
    viewers_n--;
    break;
  }
  CancelIoEx(v->pipe, NULL);
  wake(v);
}
static void thread_ends(Viewer *v) {
  EnterCriticalSection(&lock);
  leave(v);
  int last = --v->threads == 0;
  LeaveCriticalSection(&lock);
  if (!last) return;
  CloseHandle(v->pipe);
  CloseHandle(v->wake);
  free(v->in.room);
  free(v->out.room);
  free(v);
}

// Handles one viewer's complete frames. 0: it sent nonsense and has to go.
static int obey(Viewer *v) {
  size_t at = 0;
  while (v->in.n - at >= 5) {
    uint32_t n = length(v->in.p + at);
    if (n > MAX_FRAME) return 0;
    if (v->in.n - at < 5 + (size_t)n) break;
    const char *s = v->in.p + at + 5;
    const unsigned char *u = (const unsigned char *)s;
    switch (v->in.p[at]) {
      case 'I':
        if (automatic_reply(s, n)) { if (viewers[0] == v) add(&keys, s, n); }
        else {
          resize(v->cols, v->rows, NULL); // the size follows the window typed in last
          add(&keys, s, n);
        }
        WakeAllConditionVariable(&typed);
        break;
      case 'R':
        if (n != 4) return 0;
        v->cols = u[0] << 8 | u[1];
        v->rows = u[2] << 8 | u[3];
        resize(v->cols, v->rows, v);
        size_frame(&v->out, 'R', cols, rows);
        wake(v);
        break;
      case 'K': SetEvent(stop_asked); break;
      default: return 0;
    }
    at += 5 + n;
  }
  if (at) drop(&v->in, at);
  return 1;
}

static DWORD WINAPI hear(void *arg) {
  Viewer *v = arg;
  char *s = malloc(65536);
  for (;;) {
    DWORD n = s ? pipe_io(v->pipe, s, 65536, 0) : 0;
    if (!n) break;
    EnterCriticalSection(&lock);
    int stay = !v->gone;
    if (stay) { add(&v->in, s, n); stay = obey(v); }
    LeaveCriticalSection(&lock);
    if (!stay) break;
  }
  free(s);
  thread_ends(v);
  return 0;
}
static DWORD WINAPI speak(void *arg) {
  Viewer *v = arg;
  for (;;) {
    WaitForSingleObject(v->wake, INFINITE);
    EnterCriticalSection(&lock);
    Buf now = v->out;
    memset(&v->out, 0, sizeof v->out);
    int gone = v->gone;
    LeaveCriticalSection(&lock);
    int sent = !gone && send_all(v->pipe, now.p, now.n);
    free(now.room);
    if (!sent) break;
  }
  thread_ends(v);
  return 0;
}

static void welcome(HANDLE pipe) {
  Viewer *v = calloc(1, sizeof *v);
  if (!v) { CloseHandle(pipe); return; }
  v->pipe = pipe;
  v->wake = CreateEventW(NULL, FALSE, TRUE, NULL);
  v->threads = 2;
  EnterCriticalSection(&lock);
  if (viewers_n == MAX_VIEWERS) { LeaveCriticalSection(&lock); CloseHandle(pipe); CloseHandle(v->wake); free(v); return; }
  viewers[viewers_n++] = v;
  looked_at = 1;
  size_frame(&v->out, 'S', cols, rows);
  give_kept(&v->out);
  LeaveCriticalSection(&lock);
  CloseHandle(CreateThread(NULL, 0, hear, v, 0, NULL));
  CloseHandle(CreateThread(NULL, 0, speak, v, 0, NULL));
}

static DWORD WINAPI read_program(void *arg) {
  (void)arg;
  static char s[65536];
  DWORD n;
  while (ReadFile(console_out, s, sizeof s, &n, NULL) && n) {
    EnterCriticalSection(&lock);
    keep(s, n);
    read_modes(s, n);
    for (int i = viewers_n - 1; i >= 0; i--) if (viewers[i]->out.n > VIEWER_BEHIND + KEPT) leave(viewers[i]);
    tell_all('O', s, n);
    LeaveCriticalSection(&lock);
  }
  EnterCriticalSection(&lock);
  output_done = 1;
  LeaveCriticalSection(&lock);
  SetEvent(all_done);
  return 0;
}
static DWORD WINAPI type_keys(void *arg) {
  (void)arg;
  for (;;) {
    EnterCriticalSection(&lock);
    while (!keys.n && !child_gone) SleepConditionVariableCS(&typed, &lock, INFINITE);
    Buf now = keys;
    memset(&keys, 0, sizeof keys);
    int over = child_gone;
    LeaveCriticalSection(&lock);
    DWORD w = 0;
    for (size_t at = 0; !over && at < now.n; at += w) if (!WriteFile(console_in, now.p + at, (DWORD)(now.n - at), &w, NULL) || !w) over = 1;
    free(now.room);
    if (over) return 0;
  }
}

// Closing the console tells the program its window is gone, as a hang-up does elsewhere. It can wait for the program,
// so it has a thread of its own.
static DWORD WINAPI close_console(void *arg) {
  (void)arg;
  EnterCriticalSection(&lock);
  HPCON c = console;
  console = NULL;
  LeaveCriticalSection(&lock);
  if (c) ClosePseudoConsole(c);
  return 0;
}

// The pipe's rules: this user and Windows itself, nobody else, and not over the network.
static SECURITY_ATTRIBUTES only_me(void) {
  static SECURITY_ATTRIBUTES sa = {sizeof sa, NULL, FALSE};
  if (sa.lpSecurityDescriptor) return sa;
  HANDLE token;
  BYTE room[256];
  DWORD n;
  wchar_t *sid = NULL, rules[300];
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return sa;
  if (GetTokenInformation(token, TokenUser, room, sizeof room, &n) && ConvertSidToStringSidW(((TOKEN_USER *)room)->User.Sid, &sid)) {
    _snwprintf(rules, 300, L"D:P(A;;GA;;;SY)(A;;GA;;;%ls)", sid);
    ConvertStringSecurityDescriptorToSecurityDescriptorW(rules, SDDL_REVISION_1, &sa.lpSecurityDescriptor, NULL);
    LocalFree(sid);
  }
  CloseHandle(token);
  return sa;
}
static HANDLE pipe_end(const wchar_t *name, int first) {
  SECURITY_ATTRIBUTES sa = only_me();
  if (!sa.lpSecurityDescriptor) return INVALID_HANDLE_VALUE; // never one that others could open
  return CreateNamedPipeW(name, PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED | (first ? FILE_FLAG_FIRST_PIPE_INSTANCE : 0),
    PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS, PIPE_UNLIMITED_INSTANCES, 65536, 65536, 0, &sa);
}
typedef struct { wchar_t *name; HANDLE first; } Door;
static DWORD WINAPI answer_door(void *arg) {
  Door *d = arg;
  HANDLE pipe = d->first;
  for (;;) {
    OVERLAPPED o = {0};
    o.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
    DWORD ignored;
    BOOL ok = ConnectNamedPipe(pipe, &o);
    DWORD why = ok ? 0 : GetLastError();
    if (why == ERROR_IO_PENDING) ok = GetOverlappedResult(pipe, &o, &ignored, TRUE);
    else if (why == ERROR_PIPE_CONNECTED) ok = TRUE;
    CloseHandle(o.hEvent);
    HANDLE next = pipe_end(d->name, 0); // made before this one is served, so the name never goes away
    if (ok) welcome(pipe);
    else CloseHandle(pipe);
    if (next == INVALID_HANDLE_VALUE) return 1;
    pipe = next;
  }
}

// An argument as Windows programs read it back (the rules of CommandLineToArgvW).
static void put_arg(wchar_t **at, const wchar_t *arg) {
  wchar_t *o = *at;
  if (*arg && !wcspbrk(arg, L" \t\n\v\"")) { while (*arg) *o++ = *arg++; *at = o; return; }
  *o++ = '"';
  for (;; arg++) {
    size_t slashes = 0;
    while (*arg == '\\') { arg++; slashes++; }
    if (!*arg) { for (size_t i = 0; i < slashes * 2; i++) *o++ = '\\'; break; }
    if (*arg == '"') { for (size_t i = 0; i < slashes * 2 + 1; i++) *o++ = '\\'; *o++ = '"'; }
    else { for (size_t i = 0; i < slashes; i++) *o++ = '\\'; *o++ = *arg; }
  }
  *o++ = '"';
  *at = o;
}
static wchar_t *command_line(wchar_t **args, int n) {
  size_t cap = 1;
  for (int i = 0; i < n; i++) cap += wcslen(args[i]) * 2 + 3;
  wchar_t *line = malloc(cap * sizeof *line), *at = line;
  if (!line) { errno = ENOMEM; die("memory"); }
  for (int i = 0; i < n; i++) { if (i) *at++ = ' '; put_arg(&at, args[i]); }
  *at = 0;
  return line;
}

// What the host tells the "start" that is waiting for it: "+", or why not.
static void say(const char *s) {
  DWORD w;
  WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), s, (DWORD)strlen(s), &w, NULL);
}
static int fail(const char *what) {
  char s[900];
  snprintf(s, sizeof s, "%s: %s", what, problem());
  say(s);
  return 1;
}

static int start_program(const wchar_t *cwd, wchar_t **command, int n) {
  HANDLE in, out;
  if (!CreatePipe(&in, &console_in, NULL, 0) || !CreatePipe(&console_out, &out, NULL, 0)) return fail("pipe");
  HRESULT made = CreatePseudoConsole((COORD){(SHORT)cols, (SHORT)rows}, in, out, 0, &console);
  CloseHandle(in);
  CloseHandle(out);
  if (FAILED(made)) { SetLastError((DWORD)made & 0xFFFF); return fail("terminal"); }
  STARTUPINFOEXW si;
  memset(&si, 0, sizeof si);
  si.StartupInfo.cb = sizeof si;
  si.StartupInfo.dwFlags = STARTF_USESTDHANDLES; // none given: the program uses its console, not what the host was started with
  SIZE_T room = 0;
  InitializeProcThreadAttributeList(NULL, 1, 0, &room);
  si.lpAttributeList = malloc(room);
  if (!si.lpAttributeList || !InitializeProcThreadAttributeList(si.lpAttributeList, 1, 0, &room) ||
      !UpdateProcThreadAttribute(si.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, console, sizeof console, NULL, NULL)) return fail("terminal");
  // Everything the program starts ends with the session: closing the job ends them.
  job = CreateJobObjectW(NULL, NULL);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit;
  memset(&limit, 0, sizeof limit);
  limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (!job || !SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limit, sizeof limit)) return fail("job");
  PROCESS_INFORMATION pi;
  wchar_t *line = command_line(command, n);
  if (!CreateProcessW(NULL, line, NULL, NULL, FALSE, EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED, NULL, cwd, &si.StartupInfo, &pi)) {
    char *what = utf8(GetLastError() == ERROR_DIRECTORY ? cwd : command[0]);
    return fail(what);
  }
  if (!AssignProcessToJobObject(job, pi.hProcess)) { fail("job"); TerminateProcess(pi.hProcess, 1); return 1; }
  ResumeThread(pi.hThread);
  CloseHandle(pi.hThread);
  child = pi.hProcess;
  return 0;
}

// The host itself: signoff-host run <dir> <name> <cols> <rows> <cwd> -- command…, started by "start".
static int run(wchar_t **argv, int argc) {
  InitializeCriticalSection(&lock);
  InitializeConditionVariable(&typed);
  all_done = CreateEventW(NULL, TRUE, FALSE, NULL);
  stop_asked = CreateEventW(NULL, TRUE, FALSE, NULL);
  info_path(info_file, MAX_PATH * 4, argv[2], argv[3]);
  cols = _wtoi(argv[4]);
  rows = _wtoi(argv[5]);

  unsigned char random[16];
  if (BCryptGenRandom(NULL, random, sizeof random, BCRYPT_USE_SYSTEM_PREFERRED_RNG)) return fail("random");
  char pipe[128] = PIPE_PREFIX;
  for (size_t i = 0; i < sizeof random; i++) snprintf(pipe + strlen(pipe), 3, "%02x", random[i]);
  Door door = {wide(pipe), NULL};
  door.first = pipe_end(door.name, 1);
  if (door.first == INVALID_HANDLE_VALUE) return fail("pipe");
  if (start_program(argv[6], argv + 8, argc - 8)) return 1;

  char info[512], escaped[256];
  size_t e = 0;
  for (const char *p = pipe; *p; p++) { if (*p == '\\') escaped[e++] = '\\'; escaped[e++] = *p; }
  escaped[e] = 0;
  snprintf(info, sizeof info, "{\"host\":%lu,\"child\":%lu,\"startedAt\":%lld,\"pipe\":\"%s\"}\n", GetCurrentProcessId(), GetProcessId(child), (long long)now_ms(), escaped);
  wchar_t tmp[MAX_PATH * 4 + 8];
  _snwprintf(tmp, MAX_PATH * 4 + 8, L"%ls.tmp", info_file);
  SECURITY_ATTRIBUTES sa = only_me();
  HANDLE f = CreateFileW(tmp, GENERIC_WRITE, 0, &sa, CREATE_ALWAYS, 0, NULL);
  DWORD w;
  BOOL written = f != INVALID_HANDLE_VALUE && WriteFile(f, info, (DWORD)strlen(info), &w, NULL);
  if (f != INVALID_HANDLE_VALUE) CloseHandle(f);
  if (!written || !MoveFileExW(tmp, info_file, MOVEFILE_REPLACE_EXISTING)) { fail("session file"); TerminateJobObject(job, 1); return 1; }

  CloseHandle(CreateThread(NULL, 0, read_program, NULL, 0, NULL));
  CloseHandle(CreateThread(NULL, 0, type_keys, NULL, 0, NULL));
  CloseHandle(CreateThread(NULL, 0, answer_door, &door, 0, NULL));
  say("+");
  CloseHandle(GetStdHandle(STD_OUTPUT_HANDLE));

  HANDLE either[2] = {child, stop_asked};
  if (WaitForMultipleObjects(2, either, FALSE, INFINITE) == WAIT_OBJECT_0 + 1) {
    stopping = 1;
    let_go();
    CloseHandle(CreateThread(NULL, 0, close_console, NULL, 0, NULL));
    if (WaitForSingleObject(child, STOP_MS) == WAIT_TIMEOUT) TerminateJobObject(job, 1);
    WaitForSingleObject(child, STOP_MS);
  }
  DWORD code = 0;
  GetExitCodeProcess(child, &code);
  EnterCriticalSection(&lock);
  child_gone = 1;
  LeaveCriticalSection(&lock);
  WakeAllConditionVariable(&typed);
  // Its last words: closing the console flushes them, and the reader then sees the end.
  if (!stopping) CloseHandle(CreateThread(NULL, 0, close_console, NULL, 0, NULL));
  WaitForSingleObject(all_done, LAST_WORDS_MS);
  for (int waited = 0; !stopping && waited < FIRST_LOOK_MS; waited += 50) {
    EnterCriticalSection(&lock);
    int seen = looked_at;
    LeaveCriticalSection(&lock);
    if (seen) break;
    Sleep(50);
  }
  if (!stopping) let_go();
  EnterCriticalSection(&lock);
  unsigned char x = (unsigned char)(code > 255 ? 255 : code); // Windows codes can be larger; a crash is not a 0
  tell_all('X', &x, 1);
  LeaveCriticalSection(&lock);
  for (int waited = 0; waited < GOODBYE_MS; waited += 20) {
    Sleep(20);
    EnterCriticalSection(&lock);
    int waiting = 0;
    for (int i = 0; i < viewers_n; i++) if (viewers[i]->out.n) waiting = 1;
    LeaveCriticalSection(&lock);
    if (!waiting) break;
  }
  EnterCriticalSection(&lock);
  for (int i = 0; i < viewers_n; i++) FlushFileBuffers(viewers[i]->pipe);
  ExitProcess(0); // the job closes with it, and ends what the program left running
}

// ---- the commands --------------------------------------------------------------------------------------------------

static int start(wchar_t **argv, int argc) {
  if (!CreateDirectoryW(argv[2], NULL) && GetLastError() != ERROR_ALREADY_EXISTS) { fprintf(stderr, "signoff-host: %s: %s\n", utf8(argv[2]), problem()); return NOT_STARTED; }
  HANDLE there = dial(argv[2], argv[3]);
  if (there != INVALID_HANDLE_VALUE) { CloseHandle(there); fprintf(stderr, "signoff-host: %s is already running\n", utf8(argv[3])); return NOT_STARTED; }

  wchar_t self[MAX_PATH * 4];
  GetModuleFileNameW(NULL, self, MAX_PATH * 4);
  wchar_t **args = malloc((size_t)argc * sizeof *args);
  if (!args) die("memory");
  memcpy(args, argv, (size_t)argc * sizeof *args);
  args[0] = self;
  args[1] = L"run";
  wchar_t *line = command_line(args, argc);

  // Only the end it answers on is handed over, so nothing else of the caller is held open by a session.
  SECURITY_ATTRIBUTES inherited = {sizeof inherited, NULL, TRUE};
  HANDLE listen, told;
  if (!CreatePipe(&listen, &told, &inherited, 0)) { fprintf(stderr, "signoff-host: pipe: %s\n", problem()); return NOT_STARTED; }
  SetHandleInformation(listen, HANDLE_FLAG_INHERIT, 0);
  STARTUPINFOEXW si;
  memset(&si, 0, sizeof si);
  si.StartupInfo.cb = sizeof si;
  si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
  si.StartupInfo.hStdOutput = told;
  SIZE_T room = 0;
  InitializeProcThreadAttributeList(NULL, 1, 0, &room);
  si.lpAttributeList = malloc(room);
  if (!si.lpAttributeList || !InitializeProcThreadAttributeList(si.lpAttributeList, 1, 0, &room) ||
      !UpdateProcThreadAttribute(si.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, &told, sizeof told, NULL, NULL)) { fprintf(stderr, "signoff-host: %s\n", problem()); return NOT_STARTED; }
  // Its own folder is Windows' own: a session must not keep a project's folder from being renamed or removed.
  wchar_t home[MAX_PATH];
  if (!GetSystemDirectoryW(home, MAX_PATH)) wcscpy(home, L"C:\\");
  PROCESS_INFORMATION pi;
  DWORD how = EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP | CREATE_UNICODE_ENVIRONMENT;
  // Out of the caller's job, if there is one that would end it with the caller. A job that forbids leaving: started in it.
  BOOL ok = CreateProcessW(self, line, NULL, NULL, TRUE, how | CREATE_BREAKAWAY_FROM_JOB, NULL, home, &si.StartupInfo, &pi);
  if (!ok && GetLastError() == ERROR_ACCESS_DENIED) ok = CreateProcessW(self, line, NULL, NULL, TRUE, how, NULL, home, &si.StartupInfo, &pi);
  if (!ok) { fprintf(stderr, "signoff-host: could not start %s: %s\n", utf8(argv[3]), problem()); return NOT_STARTED; }
  CloseHandle(told);
  char s[1024];
  DWORD n = 0;
  if (!ReadFile(listen, s, sizeof s - 1, &n, NULL)) n = 0;
  s[n] = 0;
  if (n == 1 && s[0] == '+') { printf("%lu\n", pi.dwProcessId); return 0; }
  fprintf(stderr, "signoff-host: could not start %s: %s\n", utf8(argv[3]), n ? s : "it ended at once");
  return NOT_STARTED;
}

static int stop_session(const wchar_t *dir, const wchar_t *name) {
  HANDLE h = dial(dir, name);
  if (h == INVALID_HANDLE_VALUE) return 0;
  Buf out = {0};
  frame(&out, 'K', "", 0);
  if (!send_all(h, out.p, out.n)) { fprintf(stderr, "signoff-host: stop: %s\n", problem()); return 1; }
  wchar_t file[MAX_PATH * 4];
  info_path(file, MAX_PATH * 4, dir, name);
  for (int i = 0; i < WAIT_FREE_MS / 5; i++) {
    if (GetFileAttributesW(file) == INVALID_FILE_ATTRIBUTES) return 0;
    Sleep(5);
  }
  fprintf(stderr, "signoff-host: %s did not end\n", utf8(name));
  return 1;
}

// ---- a terminal showing a session ----

static HANDLE screen, keyboard, session;
static DWORD screen_before, keyboard_before;
static CRITICAL_SECTION sending;
static void put_back(void) {
  for (int m = 0; m < modes_n; m++) {
    int normally_on = modes[m].mode == 25 || modes[m].mode == 7; // cursor shown, long lines wrap
    if (modes[m].on != normally_on) printf("\x1b[?%d%c", modes[m].mode, normally_on ? 'h' : 'l');
  }
  printf("\x1b[<u\x1b[0m");
  fflush(stdout);
  SetConsoleMode(screen, screen_before);
  SetConsoleMode(keyboard, keyboard_before);
}
static void send_frame(char kind, const void *s, size_t n) {
  Buf out = {0};
  frame(&out, kind, s, n);
  EnterCriticalSection(&sending);
  send_all(session, out.p, out.n);
  LeaveCriticalSection(&sending);
  free(out.room);
}
static DWORD WINAPI pass_keys(void *arg) {
  (void)arg;
  char s[4096];
  DWORD n;
  while (ReadFile(keyboard, s, sizeof s, &n, NULL) && n) send_frame('I', s, n);
  exit(0);
}
static DWORD WINAPI __attribute__((noreturn)) pass_size(void *arg) {
  (void)arg;
  int c = 0, r = 0;
  for (;; Sleep(200)) {
    CONSOLE_SCREEN_BUFFER_INFO b;
    if (!GetConsoleScreenBufferInfo(screen, &b)) continue;
    int nc = b.srWindow.Right - b.srWindow.Left + 1, nr = b.srWindow.Bottom - b.srWindow.Top + 1;
    if (nc == c && nr == r) continue;
    c = nc;
    r = nr;
    unsigned char z[4] = {c >> 8, c, r >> 8, r};
    send_frame('R', z, 4);
  }
}
static int attach(const wchar_t *dir, const wchar_t *name) {
  session = dial(dir, name);
  if (session == INVALID_HANDLE_VALUE) { fprintf(stderr, "signoff-host: %s is not running\n", utf8(name)); return 1; }
  screen = GetStdHandle(STD_OUTPUT_HANDLE);
  keyboard = GetStdHandle(STD_INPUT_HANDLE);
  if (!GetConsoleMode(screen, &screen_before) || !GetConsoleMode(keyboard, &keyboard_before)) { fprintf(stderr, "signoff-host: attach needs a terminal\n"); return 1; }
  SetConsoleOutputCP(CP_UTF8);
  SetConsoleCP(CP_UTF8);
  SetConsoleMode(screen, ENABLE_PROCESSED_OUTPUT | ENABLE_WRAP_AT_EOL_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING | DISABLE_NEWLINE_AUTO_RETURN);
  SetConsoleMode(keyboard, ENABLE_VIRTUAL_TERMINAL_INPUT);
  atexit(put_back);
  InitializeCriticalSection(&sending);
  CloseHandle(CreateThread(NULL, 0, pass_size, NULL, 0, NULL));
  CloseHandle(CreateThread(NULL, 0, pass_keys, NULL, 0, NULL));
  Buf in = {0};
  static char s[65536];
  DWORD n;
  while ((n = pipe_io(session, s, sizeof s, 0))) {
    add(&in, s, n);
    size_t at = 0;
    while (in.n - at >= 5 && in.n - at >= 5 + (size_t)length(in.p + at)) {
      uint32_t len = length(in.p + at);
      DWORD w;
      if (in.p[at] == 'O') { read_modes(in.p + at + 5, len); WriteFile(screen, in.p + at + 5, len, &w, NULL); }
      if (in.p[at] == 'X') exit((unsigned char)in.p[at + 5]);
      at += 5 + len;
    }
    if (at) drop(&in, at);
  }
  fprintf(stderr, "signoff-host: lost the session %s\n", utf8(name));
  return 1;
}

int main(void) {
  int argc;
  wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  const wchar_t *what = argc > 1 ? argv[1] : L"";
  if (!wcscmp(what, L"attach") && argc == 4) return attach(argv[2], argv[3]);
  if (!wcscmp(what, L"stop") && argc == 4) return stop_session(argv[2], argv[3]);
  if ((!wcscmp(what, L"start") || !wcscmp(what, L"run")) && argc > 8 && !wcscmp(argv[7], L"--")) {
    if (_wtoi(argv[4]) <= 0 || _wtoi(argv[5]) <= 0) { fprintf(stderr, "signoff-host: bad size\n"); return 2; }
    return what[0] == 's' ? start(argv, argc) : run(argv, argc);
  }
  fprintf(stderr, "use: signoff-host start <dir> <name> <cols> <rows> <cwd> -- command...\n       signoff-host attach <dir> <name>\n       signoff-host stop <dir> <name>\n");
  return 2;
}
