// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
//
// signoff on Windows (SIGNOFF-75): the same command as signoff-cli.c, which explains it. What differs:
// - The app listens on a named pipe with a random name; signoff.sock is a file with that name in it, in the app's data
//   folder, which only this user can read.
// - A pipe cannot be closed in one direction, so a hook's input is read to its end first and its length is sent.
// - hook statusline prints the app's line. A status line of your own is not run here.
#define WIN32_LEAN_AND_MEAN
#define UNICODE
#define _UNICODE
#include <windows.h>
#include <shellapi.h>
#include "cli-common.h"

#define PIPE_PREFIX "\\\\.\\pipe\\signoff-"
#define MAX_IN (64 * 1024 * 1024) // MAX_STDIN in src/main/cli-server.ts
#define STATUSLINE_APP_WAIT_MS 300
#define BUSY_WAIT_MS 2000

static char *utf8(const wchar_t *w) {
  int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, NULL, 0, NULL, NULL);
  char *s = malloc((size_t)n);
  if (!s) exit(1);
  WideCharToMultiByte(CP_UTF8, 0, w, -1, s, n, NULL, NULL);
  return s;
}
static void write_all(DWORD where, const char *p, size_t n) {
  HANDLE h = GetStdHandle(where);
  for (DWORD w; n; p += w, n -= w) if (!WriteFile(h, p, n > 1 << 20 ? 1 << 20 : (DWORD)n, &w, NULL) || !w) return;
}

// The file with the pipe's name: $SIGNOFF_SOCK, else beside $DECISION_IDE_DB, else in the app's data folder.
static int name_file(wchar_t *out, DWORD cap) {
  DWORD n = GetEnvironmentVariableW(L"SIGNOFF_SOCK", out, cap);
  if (n) return n < cap ? 0 : -1;
  const wchar_t *rest = L"\\signoff.sock";
  n = GetEnvironmentVariableW(L"DECISION_IDE_DB", out, cap);
  if (n && n < cap) {
    while (n && out[n - 1] != '\\' && out[n - 1] != '/') n--;
    out[n] = 0;
    rest = L"signoff.sock";
  } else {
    n = GetEnvironmentVariableW(L"APPDATA", out, cap);
    if (!n || n >= cap) return -1;
    rest = L"\\decision-ide\\signoff.sock";
  }
  if (n + wcslen(rest) + 1 > cap) return -1;
  wcscpy(out + n, rest);
  return 0;
}
static HANDLE dial(void) {
  wchar_t file[4096], wname[256];
  char name[256];
  DWORD n = 0;
  if (name_file(file, 4096) != 0) return INVALID_HANDLE_VALUE;
  HANDLE f = CreateFileW(file, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, 0, NULL);
  if (f == INVALID_HANDLE_VALUE) return f;
  ReadFile(f, name, sizeof name - 1, &n, NULL);
  CloseHandle(f);
  while (n && (name[n - 1] == '\n' || name[n - 1] == '\r')) n--;
  name[n] = 0;
  if (strncmp(name, PIPE_PREFIX, sizeof PIPE_PREFIX - 1) != 0) return INVALID_HANDLE_VALUE;
  MultiByteToWideChar(CP_UTF8, 0, name, -1, wname, 256);
  for (;;) {
    HANDLE h = CreateFileW(wname, GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_EXISTING, SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, NULL);
    if (h != INVALID_HANDLE_VALUE || GetLastError() != ERROR_PIPE_BUSY || !WaitNamedPipeW(wname, BUSY_WAIT_MS)) return h;
  }
}

typedef struct { int argc; char **argv; Buf in; Buf *line; } Job; // line: collect the answer here instead of printing it
#define NO_APP_CODE (-1)
#define CUT_OFF (-2)
// Sends the command and relays the answer. The command's exit code, or one of the two above.
static int ask(Job *j) {
  HANDLE h = dial();
  if (h == INVALID_HANDLE_VALUE) return NO_APP_CODE;
  wchar_t wcwd[4096];
  if (!GetCurrentDirectoryW(4096, wcwd)) wcwd[0] = 0;
  Buf b = {0};
  put_request(&b, j->argc, j->argv, utf8(wcwd), (int)GetCurrentProcessId(), (long long)j->in.n);
  if (j->in.n) put(&b, j->in.p, j->in.n);
  DWORD w;
  for (size_t at = 0; at < b.n; at += w) if (!WriteFile(h, b.p + at, b.n - at > 1 << 20 ? 1 << 20 : (DWORD)(b.n - at), &w, NULL) || !w) return CUT_OFF;
  Buf rx = {0};
  static char s[65536];
  DWORD n;
  while (ReadFile(h, s, sizeof s, &n, NULL) && n) {
    put(&rx, s, n);
    size_t at = 0;
    while (rx.n - at >= 5) {
      const unsigned char *u = (const unsigned char *)rx.p + at;
      uint32_t len = (uint32_t)u[1] << 24 | (uint32_t)u[2] << 16 | (uint32_t)u[3] << 8 | u[4];
      if (rx.n - at < 5 + (size_t)len) break;
      const char *body = rx.p + at + 5;
      if (u[0] == 'o') { if (j->line) put(j->line, body, len); else write_all(STD_OUTPUT_HANDLE, body, len); }
      else if (u[0] == 'e' && !j->line) write_all(STD_ERROR_HANDLE, body, len);
      else if (u[0] == 'x' && len == 4) return (int)((uint32_t)u[5] << 24 | (uint32_t)u[6] << 16 | (uint32_t)u[7] << 8 | u[8]);
      at += 5 + (size_t)len;
    }
    memmove(rx.p, rx.p + at, rx.n - at);
    rx.n -= at;
  }
  return CUT_OFF;
}
static DWORD WINAPI ask_thread(void *arg) { return (DWORD)ask(arg); }

int main(void) {
  Job j = {0};
  wchar_t **wargv = CommandLineToArgvW(GetCommandLineW(), &j.argc);
  j.argv = calloc((size_t)j.argc + 1, sizeof *j.argv);
  if (!wargv || !j.argv) return 1;
  for (int i = 0; i < j.argc; i++) j.argv[i] = utf8(wargv[i]);
  int hook = j.argc > 1 && strcmp(j.argv[1], "hook") == 0;
  // Only a hook has input (Claude Code's JSON). Other commands never read stdin, so it is not waited for.
  if (hook) {
    static char s[65536];
    DWORD n;
    HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
    while (ReadFile(in, s, sizeof s, &n, NULL) && n && j.in.n <= MAX_IN) put(&j.in, s, n);
  }
  if (hook && j.argc > 2 && strcmp(j.argv[2], "statusline") == 0) {
    Buf line = {0};
    j.line = &line;
    HANDLE t = CreateThread(NULL, 0, ask_thread, &j, 0, NULL);
    DWORD code = 1;
    if (WaitForSingleObject(t, STATUSLINE_APP_WAIT_MS) == WAIT_OBJECT_0) GetExitCodeThread(t, &code);
    if (code == 0 && line.n) write_all(STD_OUTPUT_HANDLE, line.p, line.n);
    else write_all(STD_OUTPUT_HANDLE, NO_ANSWER_LINE, sizeof NO_ANSWER_LINE - 1);
    ExitProcess(0);
  }
  int code = ask(&j);
  if (code != NO_APP_CODE && code != CUT_OFF) return code;
  if (hook) return 0; // a hook must not fail the turn
  fputs(code == NO_APP_CODE
    ? "signoff: Signoff AI is not running, or was updated and needs a restart. Open or restart the app, then run this again.\n"
    : "signoff: Signoff AI closed before the command finished.\n", stderr);
  return 1;
}
