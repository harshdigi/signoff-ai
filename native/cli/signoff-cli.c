// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
//
// signoff, the command Claude sessions and hooks run (SIGNOFF-61, finding H7).
// - It does no work itself: it sends what was typed to the running app over a unix socket and prints the reply.
//   The protocol is in src/shared/cli-wire.ts.
// - The socket: $SIGNOFF_SOCK, else signoff.sock beside $DECISION_IDE_DB, else in the app's data folder.
// - App not running: a hook ends quietly with 0 (Claude Code then asks in the terminal, a status is dropped);
//   any other command says so and ends with 1.
// - One command does work here: hook statusline, the status line of the sessions the app starts (SIGNOFF-62/D4).
//   It must print a line whatever happens, and it runs your own status line command, which the app must never do.
#include <errno.h>
#include <fcntl.h>
#include <libgen.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#define SOCKET_NAME "signoff.sock"
#define DATA_DIR "/Library/Application Support/decision-ide/"

// The variables the app accepts from a client (CLIENT_ENV in src/shared/cli-wire.ts).
static const char *CLIENT_ENV[] = {"CLAUDE_CODE_SESSION_ID", "CLAUDECODE", "CLAUDE_PID", "DECISION_IDE_SESSION", "DECISION_IDE_APP", "DECISION_IDE_TMUX", NULL};

typedef struct { char *p; size_t n, cap; } Buf;

static void put(Buf *b, const char *s, size_t n) {
  if (b->n + n + 1 > b->cap) {
    b->cap = (b->n + n + 1) * 2;
    b->p = realloc(b->p, b->cap);
    if (!b->p) { fputs("signoff: out of memory\n", stderr); exit(1); }
  }
  memcpy(b->p + b->n, s, n);
  b->n += n;
  b->p[b->n] = 0;
}
static void puts_(Buf *b, const char *s) { put(b, s, strlen(s)); }

// A JSON string. Bytes pass as they are (UTF-8); control characters, quotes and backslashes are escaped.
static void put_json(Buf *b, const char *s) {
  puts_(b, "\"");
  for (const unsigned char *c = (const unsigned char *)s; *c; c++) {
    char esc[8];
    if (*c == '"' || *c == '\\') { esc[0] = '\\'; esc[1] = (char)*c; put(b, esc, 2); }
    else if (*c < 0x20) { snprintf(esc, sizeof esc, "\\u%04x", *c); put(b, esc, 6); }
    else put(b, (const char *)c, 1);
  }
  puts_(b, "\"");
}

static int write_all(int fd, const char *p, size_t n) {
  while (n) {
    ssize_t w = write(fd, p, n);
    if (w < 0) { if (errno == EINTR) continue; return -1; }
    p += w; n -= (size_t)w;
  }
  return 0;
}

static int socket_path(char *out, size_t cap) {
  const char *s = getenv("SIGNOFF_SOCK");
  if (s && *s) return snprintf(out, cap, "%s", s) < (int)cap ? 0 : -1;
  const char *db = getenv("DECISION_IDE_DB");
  if (db && *db) {
    char copy[4096];
    if (snprintf(copy, sizeof copy, "%s", db) >= (int)sizeof copy) return -1;
    return snprintf(out, cap, "%s/%s", dirname(copy), SOCKET_NAME) < (int)cap ? 0 : -1;
  }
  const char *home = getenv("HOME");
  if (!home || !*home) return -1;
  return snprintf(out, cap, "%s%s%s", home, DATA_DIR, SOCKET_NAME) < (int)cap ? 0 : -1;
}

// The request line: what was typed, the folder it ran in, CLIENT_ENV, and this process's id.
static void request_line(Buf *b, int argc, char **argv) {
  char cwd[4096];
  if (!getcwd(cwd, sizeof cwd)) cwd[0] = 0;
  puts_(b, "{\"op\":\"run\",\"argv\":[");
  for (int i = 1; i < argc; i++) { if (i > 1) puts_(b, ","); put_json(b, argv[i]); }
  puts_(b, "],\"cwd\":");
  put_json(b, cwd);
  puts_(b, ",\"env\":{");
  int first = 1;
  for (const char **k = CLIENT_ENV; *k; k++) {
    const char *v = getenv(*k);
    if (!v) continue;
    if (!first) puts_(b, ",");
    first = 0;
    put_json(b, *k); puts_(b, ":"); put_json(b, v);
  }
  char pid[64];
  snprintf(pid, sizeof pid, "},\"pid\":%d}\n", (int)getpid());
  puts_(b, pid);
}

// ---- hook statusline -------------------------------------------------------------------------------------------------
// Claude Code runs this as the status line of a session the app started, with its numbers as JSON on stdin, and shows
// what it prints.
// 1. The JSON goes to the app, which records it and answers with its own line. The app is closed, slow or refuses:
//    nothing is recorded, and that is all.
// 2. You have a status line of your own: it is run with the same stdin and its output is printed unchanged.
//    Looked for in ~/.claude/settings.json only: a statusLine of type "command". A status line set in a project's
//    files is NOT run: a repo you just cloned could carry one, and this runs before you have looked at it.
// 3. Otherwise, or when yours fails or takes too long: the app's line; with no answer from the app, NO_ANSWER_LINE.
// It always prints a line and ends with 0. Nothing goes to stderr.
#define STATUSLINE_APP_WAIT_MS 300        // the app records the reading and answers, or it is not waited for
#define STATUSLINE_OWN_WAIT_MS 2000       // your own status line command
#define STATUSLINE_MAX_IN (1024 * 1024)   // the status line JSON
#define STATUSLINE_MAX_OUT (64 * 1024)    // what a status line prints
#define SETTINGS_MAX (2 * 1024 * 1024)    // a settings file
#define JSON_MAX_DEPTH 64
// Closed: nothing was recorded. Slow: the reading may still have been recorded, so the line does not say it was not.
#define NO_ANSWER_LINE "Signoff AI did not answer (closed or busy)\n"
// Set for your own command, so a status line that calls this one again prints the app's line instead of looping.
#define STATUSLINE_ENV "SIGNOFF_STATUSLINE"

static long now_ms(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (long)t.tv_sec * 1000 + t.tv_nsec / 1000000;
}

// Reads fd to its end. -1: an error, or more than max bytes.
static int read_all(int fd, Buf *b, size_t max) {
  char chunk[65536];
  for (;;) {
    ssize_t r = read(fd, chunk, sizeof chunk);
    if (r < 0) { if (errno == EINTR) continue; return -1; }
    if (r == 0) return 0;
    if (b->n + (size_t)r > max) return -1;
    put(b, chunk, (size_t)r);
  }
}

// ---- just enough JSON to find a string by its keys ----
// Not a validator: it walks objects by key and skips the other values. A file that does not end where its braces
// say is refused, so a cut-off file names no command.
typedef struct { const char *p, *end; } Cur;

static void ws(Cur *c) { while (c->p < c->end && (*c->p == ' ' || *c->p == '\t' || *c->p == '\n' || *c->p == '\r')) c->p++; }

// At a string's opening quote: moves past its closing quote.
static int skip_string(Cur *c) {
  if (c->p >= c->end || *c->p != '"') return -1;
  c->p++;
  while (c->p < c->end) {
    char ch = *c->p++;
    if (ch == '"') return 0;
    if (ch == '\\') { if (c->p >= c->end) return -1; c->p++; }
  }
  return -1;
}

// At a value: moves past it. Objects and arrays must close in the order they opened, at most JSON_MAX_DEPTH deep.
static int skip_value(Cur *c) {
  ws(c);
  if (c->p >= c->end) return -1;
  if (*c->p == '"') return skip_string(c);
  if (*c->p != '{' && *c->p != '[') {
    const char *from = c->p;
    while (c->p < c->end && *c->p != ',' && *c->p != '}' && *c->p != ']' && *c->p != ' ' && *c->p != '\t' && *c->p != '\n' && *c->p != '\r') c->p++;
    return c->p > from ? 0 : -1;
  }
  char open[JSON_MAX_DEPTH];
  int depth = 0;
  while (c->p < c->end) {
    char ch = *c->p;
    if (ch == '"') { if (skip_string(c) != 0) return -1; continue; }
    c->p++;
    if (ch == '{' || ch == '[') {
      if (depth == JSON_MAX_DEPTH) return -1;
      open[depth++] = ch;
    } else if (ch == '}' || ch == ']') {
      if (depth == 0 || open[depth - 1] != (ch == '}' ? '{' : '[')) return -1;
      if (--depth == 0) return 0;
    }
  }
  return -1;
}

// At an object: moves to the value of `key` (the last one, when it is there twice, as a JSON reader takes it).
// 0: found. 1: not there, or not an object. -1: not well formed.
static int find_key(Cur *c, const char *key) {
  size_t klen = strlen(key);
  const char *found = NULL;
  ws(c);
  if (c->p >= c->end || *c->p != '{') return 1;
  c->p++;
  for (;;) {
    ws(c);
    if (c->p >= c->end) return -1;
    if (*c->p == '}') break;
    if (*c->p == ',') { c->p++; continue; }
    const char *k = c->p + 1;
    if (skip_string(c) != 0) return -1;
    int match = (size_t)(c->p - 1 - k) == klen && memcmp(k, key, klen) == 0;
    ws(c);
    if (c->p >= c->end || *c->p != ':') return -1;
    c->p++;
    ws(c);
    if (match) found = c->p;
    if (skip_value(c) != 0) return -1;
  }
  if (!found) return 1;
  c->p = found;
  return 0;
}

static int hex4(const char *p, unsigned *out) {
  unsigned v = 0;
  for (int i = 0; i < 4; i++) {
    char ch = p[i];
    unsigned d = ch >= '0' && ch <= '9' ? (unsigned)(ch - '0') : ch >= 'a' && ch <= 'f' ? (unsigned)(ch - 'a' + 10) : ch >= 'A' && ch <= 'F' ? (unsigned)(ch - 'A' + 10) : 16;
    if (d == 16) return -1;
    v = v * 16 + d;
  }
  *out = v;
  return 0;
}

static void put_utf8(Buf *b, unsigned cp) {
  char u[4];
  if (cp < 0x80) { u[0] = (char)cp; put(b, u, 1); }
  else if (cp < 0x800) { u[0] = (char)(0xC0 | (cp >> 6)); u[1] = (char)(0x80 | (cp & 0x3F)); put(b, u, 2); }
  else if (cp < 0x10000) { u[0] = (char)(0xE0 | (cp >> 12)); u[1] = (char)(0x80 | ((cp >> 6) & 0x3F)); u[2] = (char)(0x80 | (cp & 0x3F)); put(b, u, 3); }
  else { u[0] = (char)(0xF0 | (cp >> 18)); u[1] = (char)(0x80 | ((cp >> 12) & 0x3F)); u[2] = (char)(0x80 | ((cp >> 6) & 0x3F)); u[3] = (char)(0x80 | (cp & 0x3F)); put(b, u, 4); }
}

// At a string value: its text, escapes read. NULL: not a string, a bad escape, or a NUL in it. The caller frees it.
static char *string_at(Cur c) {
  Buf b = {0};
  put(&b, "", 0);
  ws(&c);
  if (c.p >= c.end || *c.p != '"') { free(b.p); return NULL; }
  c.p++;
  while (c.p < c.end) {
    char ch = *c.p++;
    if (ch == '"') return b.p;
    if (ch == 0) break;
    if (ch != '\\') { put(&b, &ch, 1); continue; }
    if (c.p >= c.end) break;
    char e = *c.p++;
    const char *plain = e == '"' ? "\"" : e == '\\' ? "\\" : e == '/' ? "/" : e == 'b' ? "\b" : e == 'f' ? "\f" : e == 'n' ? "\n" : e == 'r' ? "\r" : e == 't' ? "\t" : NULL;
    if (plain) { put(&b, plain, 1); continue; }
    unsigned cp, low;
    if (e != 'u' || c.end - c.p < 4 || hex4(c.p, &cp) != 0) break;
    c.p += 4;
    if (cp >= 0xD800 && cp <= 0xDBFF) {
      // The first half of a pair: the second must follow.
      if (c.end - c.p < 6 || c.p[0] != '\\' || c.p[1] != 'u' || hex4(c.p + 2, &low) != 0 || low < 0xDC00 || low > 0xDFFF) break;
      c.p += 6;
      cp = 0x10000 + ((cp - 0xD800) << 10) + (low - 0xDC00);
    } else if (cp >= 0xDC00 && cp <= 0xDFFF) break;
    if (cp == 0) break;
    put_utf8(&b, cp);
  }
  free(b.p);
  return NULL;
}

// The string at keys[0].keys[1]... of the JSON text; NULL when it is not there or is not a string.
static char *json_string(const Buf *text, const char **keys) {
  if (!text->p) return NULL;
  Cur c = {text->p, text->p + text->n};
  for (; *keys; keys++) if (find_key(&c, *keys) != 0) return NULL;
  return string_at(c);
}

// The statusLine command of one settings file; NULL when the file is missing, too long, not read as JSON, has no
// statusLine, or one that is not { "type": "command", "command": "<not empty>" }.
static char *status_command_in(const char *path) {
  int fd = open(path, O_RDONLY);
  if (fd < 0) return NULL;
  Buf text = {0};
  int bad = read_all(fd, &text, SETTINGS_MAX);
  close(fd);
  char *command = NULL;
  if (bad == 0) {
    const char *type_keys[] = {"statusLine", "type", NULL}, *command_keys[] = {"statusLine", "command", NULL};
    char *type = json_string(&text, type_keys);
    if (type && strcmp(type, "command") == 0) command = json_string(&text, command_keys);
    free(type);
    if (command && !*command) { free(command); command = NULL; }
  }
  free(text.p);
  return command;
}

// Your own status line command: the one in ~/.claude/settings.json, the file only you write.
// - Claude Code also reads a project's .claude/settings.json and settings.local.json. Those are not read here: they
//   come with the repo, and a command in them would run from a folder you may not have checked yet.
static char *own_status_command(void) {
  const char *home = getenv("HOME");
  if (!home || home[0] != '/') return NULL;
  Buf path = {0};
  puts_(&path, home);
  puts_(&path, "/.claude/settings.json");
  char *command = status_command_in(path.p);
  free(path.p);
  return command;
}

// ---- the app's part: record, and its own line ----
static void wait_until(int fd, short events, long deadline) {
  struct pollfd p = {fd, events, 0};
  long left = deadline - now_ms();
  if (left > 0) poll(&p, 1, (int)left);
}

// Sends the reading to the app and collects the line it answers with. Nothing in `line` after it: the app is closed,
// did not answer in STATUSLINE_APP_WAIT_MS, or refused.
static void ask_app(int argc, char **argv, const Buf *in, Buf *line) {
  long deadline = now_ms() + STATUSLINE_APP_WAIT_MS;
  struct sockaddr_un addr;
  memset(&addr, 0, sizeof addr);
  addr.sun_family = AF_UNIX;
  if (socket_path(addr.sun_path, sizeof addr.sun_path) != 0) return;
  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) return;
  fcntl(fd, F_SETFL, fcntl(fd, F_GETFL, 0) | O_NONBLOCK);
  if (connect(fd, (struct sockaddr *)&addr, sizeof addr) != 0) {
    if (errno != EINPROGRESS) { close(fd); return; }
    wait_until(fd, POLLOUT, deadline);
    int err = 0;
    socklen_t len = sizeof err;
    if (getsockopt(fd, SOL_SOCKET, SO_ERROR, &err, &len) != 0 || err != 0) { close(fd); return; }
  }
  Buf out = {0};
  request_line(&out, argc, argv);
  if (in->n) put(&out, in->p, in->n);
  size_t sent = 0;
  while (sent < out.n && now_ms() < deadline) {
    ssize_t w = write(fd, out.p + sent, out.n - sent);
    if (w > 0) sent += (size_t)w;
    else if (w < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) wait_until(fd, POLLOUT, deadline);
    else if (w < 0 && errno != EINTR) break;
  }
  int ok = sent == out.n;
  free(out.p);
  if (ok) shutdown(fd, SHUT_WR);
  Buf rx = {0};
  int answered = 0;
  while (ok && !answered && now_ms() < deadline) {
    char chunk[4096];
    ssize_t r = read(fd, chunk, sizeof chunk);
    if (r == 0) break; // closed with no exit frame
    if (r < 0) {
      if (errno == EAGAIN || errno == EWOULDBLOCK) { wait_until(fd, POLLIN, deadline); continue; }
      if (errno == EINTR) continue;
      break;
    }
    put(&rx, chunk, (size_t)r);
    if (rx.n > STATUSLINE_MAX_OUT * 2) break;
    size_t at = 0;
    while (rx.n - at >= 5) {
      const unsigned char *h = (const unsigned char *)rx.p + at;
      size_t len = ((size_t)h[1] << 24) | ((size_t)h[2] << 16) | ((size_t)h[3] << 8) | h[4];
      if (rx.n - at < 5 + len) break;
      const char *body = rx.p + at + 5;
      if (h[0] == 'o') put(line, body, len);
      // The exit frame: 0 is the only answer that counts.
      else if (h[0] == 'x' && len == 4) { answered = body[0] == 0 && body[1] == 0 && body[2] == 0 && body[3] == 0; ok = 0; break; }
      at += 5 + len;
    }
    memmove(rx.p, rx.p + at, rx.n - at);
    rx.n -= at;
  }
  free(rx.p);
  close(fd);
  if (!answered || line->n > STATUSLINE_MAX_OUT) line->n = 0;
}

// ---- your own status line ----
static volatile sig_atomic_t own_pid = 0;
// Claude Code stops a status line that is still running when the next one is due: yours stops with it.
static void stop_own(int sig) {
  (void)sig;
  if (own_pid > 0) kill(-(pid_t)own_pid, SIGKILL);
  _exit(0);
}

// Runs your command with sh -c, the same stdin, and no change to it. 0: it ended with 0 in time; `out` is what it
// printed. Anything else (it failed, printed too much, or took longer than STATUSLINE_OWN_WAIT_MS): -1, and it is
// stopped with everything it started.
static int run_own(const char *command, const Buf *in, Buf *out) {
  int to[2], from[2];
  if (pipe(to) != 0) return -1;
  if (pipe(from) != 0) { close(to[0]); close(to[1]); return -1; }
  pid_t pid = fork();
  if (pid < 0) { close(to[0]); close(to[1]); close(from[0]); close(from[1]); return -1; }
  if (pid == 0) {
    setpgid(0, 0);
    int nul = open("/dev/null", O_WRONLY);
    if (dup2(to[0], 0) < 0 || dup2(from[1], 1) < 0 || (nul >= 0 && dup2(nul, 2) < 0)) _exit(127);
    close(to[0]); close(to[1]); close(from[0]); close(from[1]);
    if (nul > 2) close(nul);
    signal(SIGPIPE, SIG_DFL);
    setenv(STATUSLINE_ENV, "1", 1);
    execl("/bin/sh", "sh", "-c", command, (char *)NULL);
    _exit(127);
  }
  setpgid(pid, pid);
  own_pid = pid;
  signal(SIGTERM, stop_own); signal(SIGINT, stop_own); signal(SIGHUP, stop_own);
  close(to[0]); close(from[1]);
  fcntl(to[1], F_SETFL, fcntl(to[1], F_GETFL, 0) | O_NONBLOCK);
  long deadline = now_ms() + STATUSLINE_OWN_WAIT_MS;
  size_t sent = 0;
  int in_open = 1, ended = 0, bad = 0, status = 0;
  while (!ended && !bad) {
    long left = deadline - now_ms();
    if (left <= 0) { bad = 1; break; }
    if (in_open && sent == in->n) { close(to[1]); in_open = 0; }
    struct pollfd p[2] = {{from[0], POLLIN, 0}, {in_open ? to[1] : -1, POLLOUT, 0}};
    if (poll(p, 2, (int)left) < 0) { if (errno == EINTR) continue; bad = 1; break; }
    if (in_open && (p[1].revents & (POLLOUT | POLLERR | POLLHUP))) {
      ssize_t w = write(to[1], in->p + sent, in->n - sent);
      if (w > 0) sent += (size_t)w;
      // It closed its stdin without reading it all: not an error, many status lines read nothing.
      else if (w < 0 && errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR) { close(to[1]); in_open = 0; }
    }
    if (p[0].revents & (POLLIN | POLLHUP | POLLERR)) {
      char chunk[4096];
      ssize_t r = read(from[0], chunk, sizeof chunk);
      if (r > 0) { put(out, chunk, (size_t)r); if (out->n > STATUSLINE_MAX_OUT) bad = 1; }
      else if (r == 0) ended = 1;
      else if (errno != EINTR) bad = 1;
    }
  }
  if (in_open) close(to[1]);
  close(from[0]);
  // Its output ended: it has until the same deadline to exit.
  int reaped = 0;
  while (!bad && !reaped) {
    pid_t w = waitpid(pid, &status, WNOHANG);
    if (w == pid) reaped = 1;
    else if (w < 0 && errno != EINTR) bad = 1;
    else if (now_ms() >= deadline) bad = 1;
    else { struct timespec nap = {0, 5 * 1000000}; nanosleep(&nap, NULL); }
  }
  kill(-pid, SIGKILL); // whatever it left running
  if (!reaped) waitpid(pid, &status, 0);
  own_pid = 0;
  return !bad && WIFEXITED(status) && WEXITSTATUS(status) == 0 ? 0 : -1;
}

static int statusline(int argc, char **argv) {
  signal(SIGPIPE, SIG_IGN);
  Buf in = {0}, line = {0}, own = {0};
  // Input that is not a status line's (too long, unreadable): nothing is sent and nothing of yours is run.
  int readable = read_all(0, &in, STATUSLINE_MAX_IN) == 0;
  if (readable) ask_app(argc, argv, &in, &line);
  char *command = readable && !getenv(STATUSLINE_ENV) ? own_status_command() : NULL;
  if (command && run_own(command, &in, &own) == 0) write_all(1, own.p ? own.p : "", own.n);
  else if (line.n) write_all(1, line.p, line.n);
  else write_all(1, NO_ANSWER_LINE, sizeof NO_ANSWER_LINE - 1);
  return 0;
}

int main(int argc, char **argv) {
  int hook = argc > 1 && strcmp(argv[1], "hook") == 0;
  if (hook && argc > 2 && strcmp(argv[2], "statusline") == 0) return statusline(argc, argv);
  // Without the app: a hook must not fail the turn; anything else says why it did nothing.
  #define NO_APP(msg) do { if (hook) return 0; fputs("signoff: " msg "\n", stderr); return 1; } while (0)
  signal(SIGPIPE, SIG_IGN);

  struct sockaddr_un addr;
  memset(&addr, 0, sizeof addr);
  addr.sun_family = AF_UNIX;
  if (socket_path(addr.sun_path, sizeof addr.sun_path) != 0) NO_APP("cannot work out where Signoff AI's socket is (path too long, or no HOME)");
  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0 || connect(fd, (struct sockaddr *)&addr, sizeof addr) != 0) NO_APP("Signoff AI is not running, or was updated and needs a restart. Open or restart the app, then run this again.");

  // The request line.
  Buf b = {0};
  request_line(&b, argc, argv);
  if (write_all(fd, b.p, b.n) != 0) NO_APP("Signoff AI closed the connection.");
  free(b.p);

  // Only a hook has input (Claude Code's JSON). Other commands never read stdin, so it is not waited for.
  int in_open = hook;
  if (!in_open) shutdown(fd, SHUT_WR);

  // Relay: stdin to the app, the app's frames to stdout and stderr, until its exit frame.
  char in[65536];
  unsigned char *rx = NULL;
  size_t rxn = 0, rxcap = 0;
  for (;;) {
    struct pollfd p[2] = {{fd, POLLIN, 0}, {in_open ? 0 : -1, POLLIN, 0}};
    if (poll(p, 2, -1) < 0) { if (errno == EINTR) continue; break; }
    if (in_open && (p[1].revents & (POLLIN | POLLHUP | POLLERR | POLLNVAL))) {
      ssize_t r = read(0, in, sizeof in);
      if (r > 0) { if (write_all(fd, in, (size_t)r) != 0) in_open = 0; }
      else if (r == 0 || errno != EINTR) { in_open = 0; shutdown(fd, SHUT_WR); }
    }
    if (p[0].revents & (POLLIN | POLLHUP | POLLERR)) {
      if (rxn + sizeof in > rxcap) { rxcap = (rxn + sizeof in) * 2; rx = realloc(rx, rxcap); if (!rx) return 1; }
      ssize_t r = read(fd, rx + rxn, sizeof in);
      if (r < 0 && errno == EINTR) continue;
      if (r <= 0) break; // closed with no exit frame: the app quit
      rxn += (size_t)r;
      size_t at = 0;
      while (rxn - at >= 5) {
        uint32_t len = ((uint32_t)rx[at + 1] << 24) | ((uint32_t)rx[at + 2] << 16) | ((uint32_t)rx[at + 3] << 8) | rx[at + 4];
        if (rxn - at < 5 + (size_t)len) break;
        const char *body = (const char *)rx + at + 5;
        char kind = (char)rx[at];
        if (kind == 'o') write_all(1, body, len);
        else if (kind == 'e') write_all(2, body, len);
        else if (kind == 'x' && len == 4) {
          int32_t code = (int32_t)(((uint32_t)(unsigned char)body[0] << 24) | ((uint32_t)(unsigned char)body[1] << 16) | ((uint32_t)(unsigned char)body[2] << 8) | (unsigned char)body[3]);
          return code;
        }
        at += 5 + (size_t)len;
      }
      memmove(rx, rx + at, rxn - at);
      rxn -= at;
    }
  }
  NO_APP("Signoff AI closed before the command finished.");
}
