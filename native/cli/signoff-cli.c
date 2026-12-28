// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
//
// signoff, the command Claude sessions and hooks run (SIGNOFF-61, finding H7).
// - It does no work itself: it sends what was typed to the running app over a unix socket and prints the reply.
//   The protocol is in src/shared/cli-wire.ts.
// - The socket: $SIGNOFF_SOCK, else signoff.sock beside $DECISION_IDE_DB, else in the app's data folder.
// - App not running: a hook ends quietly with 0 (Claude Code then asks in the terminal, a status is dropped);
//   any other command says so and ends with 1.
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

int main(int argc, char **argv) {
  int hook = argc > 1 && strcmp(argv[1], "hook") == 0;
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
  char cwd[4096];
  if (!getcwd(cwd, sizeof cwd)) cwd[0] = 0;
  puts_(&b, "{\"op\":\"run\",\"argv\":[");
  for (int i = 1; i < argc; i++) { if (i > 1) puts_(&b, ","); put_json(&b, argv[i]); }
  puts_(&b, "],\"cwd\":");
  put_json(&b, cwd);
  puts_(&b, ",\"env\":{");
  int first = 1;
  for (const char **k = CLIENT_ENV; *k; k++) {
    const char *v = getenv(*k);
    if (!v) continue;
    if (!first) puts_(&b, ",");
    first = 0;
    put_json(&b, *k); puts_(&b, ":"); put_json(&b, v);
  }
  char pid[64];
  snprintf(pid, sizeof pid, "},\"pid\":%d}\n", (int)getpid());
  puts_(&b, pid);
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
