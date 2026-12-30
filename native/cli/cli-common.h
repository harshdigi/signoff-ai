// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
//
// What the signoff command sends, the same on every system (signoff-cli.c: macOS and Linux, signoff-cli-win.c: Windows).
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// Closed: nothing was recorded. Slow: the reading may still have been recorded, so the line does not say it was not.
#define NO_ANSWER_LINE "Signoff AI did not answer (closed or busy)\n"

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

// The request line: what was typed, the folder it ran in, CLIENT_ENV, and this process's id.
// stdin_bytes: how much input follows; -1: not known, the client closes its half when it ends.
static void put_request(Buf *b, int argc, char **argv, const char *cwd, int pid, long long stdin_bytes) {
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
  char end[96];
  snprintf(end, sizeof end, "},\"pid\":%d", pid);
  puts_(b, end);
  if (stdin_bytes >= 0) { snprintf(end, sizeof end, ",\"stdinBytes\":%lld", stdin_bytes); puts_(b, end); }
  puts_(b, "}\n");
}
