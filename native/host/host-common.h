// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
//
// What the session host is on every system (signoff-host.c: macOS and Linux, signoff-host-win.c: Windows): its limits,
// the frames, the output it keeps, and reading the program's terminal modes.
#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define KEPT (1024 * 1024)            // output kept for a viewer that comes later
#define VIEWER_BEHIND (8 * 1024 * 1024) // a viewer that reads this much too slowly is dropped; it can attach again
#define MAX_FRAME (16 * 1024 * 1024)
#define LAST_WORDS_MS 1000 // after the program ended: what it started may still print to its terminal, this long at most
#define FIRST_LOOK_MS 3000 // a program that ends at once waits this long for its first viewer, so its last words are read
#define STOP_MS 10000 // a program asked to end gets this long (Claude Code runs its SessionEnd hooks)
#define NOT_STARTED 75 // exit code: the session could not be started, so the caller may run the command itself
#define MAX_VIEWERS 32
#define MAX_MODES 64

typedef struct { char *p; size_t n; char *room; size_t cap; } Buf; // p: what is left, inside room

static void die(const char *what) {
  fprintf(stderr, "signoff-host: %s: %s\n", what, strerror(errno));
  exit(1);
}
static void add(Buf *b, const void *s, size_t n) {
  size_t used = b->p - b->room;
  if (used + b->n + n > b->cap) {
    if (b->n + n > b->cap / 2) {
      size_t cap = (b->n + n) * 2;
      char *room = malloc(cap);
      if (!room) { errno = ENOMEM; die("memory"); }
      memcpy(room, b->p, b->n);
      free(b->room);
      b->room = room;
      b->cap = cap;
    } else memmove(b->room, b->p, b->n);
    b->p = b->room;
  }
  memcpy(b->p + b->n, s, n);
  b->n += n;
}
static void drop(Buf *b, size_t n) {
  b->n -= n;
  b->p = b->n ? b->p + n : b->room;
}
static void frame(Buf *b, char kind, const void *s, size_t n) {
  unsigned char h[5] = {(unsigned char)kind, n >> 24, n >> 16, n >> 8, n};
  add(b, h, 5);
  add(b, s, n);
}
static uint32_t length(const char *p) {
  const unsigned char *u = (const unsigned char *)p;
  return (uint32_t)u[1] << 24 | (uint32_t)u[2] << 16 | (uint32_t)u[3] << 8 | u[4];
}
static void size_frame(Buf *b, char kind, int cols, int rows) {
  unsigned char s[4] = {cols >> 8, cols, rows >> 8, rows};
  frame(b, kind, s, 4);
}


static char kept[KEPT];
static size_t kept_n, kept_at; // kept_at: where the oldest byte is once it is full
static void keep(const char *s, size_t n) {
  for (size_t i = 0; i < n;) {
    size_t at = kept_n < KEPT ? kept_n : kept_at;
    size_t room = KEPT - at, take = n - i < room ? n - i : room;
    memcpy(kept + at, s + i, take);
    if (kept_n < KEPT) kept_n += take;
    else kept_at = (kept_at + take) % KEPT;
    i += take;
  }
}

// The private modes the program last set (alternate screen, mouse, bracketed paste…): once the oldest output is gone,
// a new viewer gets these first. Read byte by byte, so a sequence split over two reads is seen too.
static struct { int mode, on; } modes[MAX_MODES];
static int modes_n, mode_state, mode_nums[16], mode_nums_n;
static void read_modes(const char *s, size_t n) {
  for (size_t i = 0; i < n; i++) {
    char c = s[i];
    if (c == 27) { mode_state = 1; continue; }
    if (mode_state == 1) { mode_state = c == '[' ? 2 : 0; continue; }
    if (mode_state == 2) { mode_state = c == '?' ? 3 : 0; mode_nums_n = 1; mode_nums[0] = 0; continue; }
    if (mode_state != 3) continue;
    if (c >= '0' && c <= '9') { if (mode_nums[mode_nums_n - 1] < 100000) mode_nums[mode_nums_n - 1] = mode_nums[mode_nums_n - 1] * 10 + (c - '0'); continue; }
    if (c == ';' && mode_nums_n < 16) { mode_nums[mode_nums_n++] = 0; continue; }
    if (c == 'h' || c == 'l') for (int k = 0; k < mode_nums_n; k++) {
      int m = 0;
      while (m < modes_n && modes[m].mode != mode_nums[k]) m++;
      if (m == MAX_MODES) continue;
      if (m == modes_n) modes_n++;
      modes[m].mode = mode_nums[k];
      modes[m].on = c == 'h';
    }
    mode_state = 0;
  }
}

// What a terminal answers by itself when asked (its kind, the cursor's place, its colours). Every viewer answers, but
// the program asked once: only the viewer that has been here longest may (viewers[0] is kept the oldest below).
static int automatic_reply(const char *s, size_t n) {
  if (n < 3 || s[0] != 27) return 0;
  if (s[1] == ']' || s[1] == 'P') return 1;
  if (s[1] != '[') return 0;
  char last = s[n - 1];
  if (s[2] == '?' || s[2] == '>') return last == 'c' || last == 'y' || last == 'u' || last == 'n' || last == 'R';
  if (last != 'R' && last != 'n') return 0;
  int semicolons = 0;
  for (size_t i = 2; i < n - 1; i++) {
    if (s[i] == ';') semicolons++;
    else if (s[i] < '0' || s[i] > '9') return 0;
  }
  return last == 'n' || semicolons == 1;
}

// What was kept, for a viewer that just came, and the mark that it is complete.
static void give_kept(Buf *out) {
  if (kept_n == KEPT) {
    // The oldest output is gone: the modes set back then, and a start at a whole line.
    for (int m = 0; m < modes_n; m++) {
      char s[32];
      frame(out, 'O', s, snprintf(s, sizeof s, "\x1b[?%d%c", modes[m].mode, modes[m].on ? 'h' : 'l'));
    }
    size_t skip = 0;
    while (skip < 4096 && kept[(kept_at + skip) % KEPT] != '\n') skip++;
    size_t from = (kept_at + skip) % KEPT, left = KEPT - skip, first = KEPT - from < left ? KEPT - from : left;
    frame(out, 'O', kept + from, first);
    if (left > first) frame(out, 'O', kept, left - first);
  } else if (kept_n) frame(out, 'O', kept, kept_n);
  frame(out, 'L', "", 0);
}
