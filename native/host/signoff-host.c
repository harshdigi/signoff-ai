// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
//
// signoff-host: keeps one Claude session running, whoever is looking at it (SIGNOFF-70).
// - One process per session. It holds the session's terminal and its last output, and passes bytes to and from every
//   viewer over a unix socket. It never reads the screen itself; the app does (src/main/own-host.ts).
// - It outlives the app and the terminal window that started it. It ends with the program it runs.
//
//   signoff-host start <dir> <name> <cols> <rows> <cwd> -- command…   start it in the background; prints its pid
//   signoff-host attach <dir> <name>                                  show a running one in this terminal
//   signoff-host stop <dir> <name>                                    end it; returns once its name is free again
//
// Files in <dir> (0700): <name>.sock, and <name>.json: {"host":pid,"child":pid,"startedAt":ms}. Both go when it ends.
// A frame, both ways: one letter, the payload's length (4 bytes, big endian), the payload.
//   from a viewer: I keys typed · R size (cols, rows: 2 bytes each) · K end the session
//   to a viewer:   S size, now set by another viewer · R the size after this viewer's own R (one answer for each)
//                  O output (first what was kept, then live) · L the kept output is complete · X exit code
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <termios.h>
#include <unistd.h>
#ifdef __APPLE__
#include <util.h>
#else
#include <pty.h>
#endif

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
typedef struct { int fd; Buf in, out; int cols, rows; } Viewer;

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

static void path_of(char *out, size_t cap, const char *dir, const char *name, const char *ending) {
  if (strchr(name, '/') || name[0] == '.' || !name[0]) { fprintf(stderr, "signoff-host: bad session name\n"); exit(2); }
  if ((size_t)snprintf(out, cap, "%s/%s%s", dir, name, ending) >= cap) { fprintf(stderr, "signoff-host: path too long: %s\n", dir); exit(2); }
}
static struct sockaddr_un address(const char *dir, const char *name) {
  struct sockaddr_un a;
  memset(&a, 0, sizeof a);
  a.sun_family = AF_UNIX;
  path_of(a.sun_path, sizeof a.sun_path, dir, name, ".sock");
  return a;
}
static int dial(const char *dir, const char *name) {
  struct sockaddr_un a = address(dir, name);
  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) die("socket");
  fcntl(fd, F_SETFD, FD_CLOEXEC);
  if (connect(fd, (struct sockaddr *)&a, sizeof a) == 0) return fd;
  close(fd);
  return -1;
}

// ---- the host ----------------------------------------------------------------------------------------------------

static int woken[2];
static void on_signal(int sig) {
  int kept = errno;
  char c = (char)sig;
  ssize_t ignored = write(woken[1], &c, 1);
  (void)ignored;
  errno = kept;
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

static Viewer viewers[MAX_VIEWERS];
static int viewers_n;
static void leave(int i) {
  close(viewers[i].fd);
  free(viewers[i].in.room);
  free(viewers[i].out.room);
  viewers[i] = viewers[--viewers_n];
}
static void tell_all(char kind, const void *s, size_t n) {
  for (int i = 0; i < viewers_n; i++) frame(&viewers[i].out, kind, s, n);
}

static int cols, rows;
// by: the viewer that asked (it gets its own answer, below), or -1 for all.
static void resize(int terminal, int c, int r, int by) {
  if (c <= 0 || r <= 0 || (c == cols && r == rows)) return;
  cols = c;
  rows = r;
  struct winsize w = {.ws_col = c, .ws_row = r};
  ioctl(terminal, TIOCSWINSZ, &w);
  for (int i = 0; i < viewers_n; i++) if (i != by) size_frame(&viewers[i].out, 'S', c, r);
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

// Handles one viewer's complete frames. 0: it sent nonsense and has to go. stop: it asked to end the session.
static int obey(int i, int terminal, Buf *keys, int *stop) {
  Viewer *v = &viewers[i];
  size_t at = 0;
  while (v->in.n - at >= 5) {
    uint32_t n = length(v->in.p + at);
    if (n > MAX_FRAME) return 0;
    if (v->in.n - at < 5 + (size_t)n) break;
    const char *s = v->in.p + at + 5;
    const unsigned char *u = (const unsigned char *)s;
    switch (v->in.p[at]) {
      case 'I':
        if (automatic_reply(s, n)) { if (i == 0) add(keys, s, n); break; }
        resize(terminal, v->cols, v->rows, -1); // the size follows the window typed in last
        add(keys, s, n);
        break;
      case 'R':
        if (n != 4) return 0;
        v->cols = u[0] << 8 | u[1];
        v->rows = u[2] << 8 | u[3];
        resize(terminal, v->cols, v->rows, i);
        size_frame(&v->out, 'R', cols, rows);
        break;
      case 'K': *stop = 1; break;
      default: return 0;
    }
    at += 5 + n;
  }
  if (at) drop(&v->in, at);
  return 1;
}

static void welcome(int fd) {
  if (viewers_n == MAX_VIEWERS) { close(fd); return; }
  fcntl(fd, F_SETFL, O_NONBLOCK);
  fcntl(fd, F_SETFD, FD_CLOEXEC);
#ifdef SO_NOSIGPIPE
  int on = 1;
  setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof on);
#endif
  Viewer *v = &viewers[viewers_n++];
  memset(v, 0, sizeof *v);
  v->fd = fd;
  size_frame(&v->out, 'S', cols, rows);
  if (kept_n == KEPT) {
    // The oldest output is gone: the modes set back then, and a start at a whole line.
    for (int m = 0; m < modes_n; m++) {
      char s[32];
      frame(&v->out, 'O', s, snprintf(s, sizeof s, "\x1b[?%d%c", modes[m].mode, modes[m].on ? 'h' : 'l'));
    }
    size_t skip = 0;
    while (skip < 4096 && kept[(kept_at + skip) % KEPT] != '\n') skip++;
    size_t from = (kept_at + skip) % KEPT, left = KEPT - skip, first = KEPT - from < left ? KEPT - from : left;
    frame(&v->out, 'O', kept + from, first);
    if (left > first) frame(&v->out, 'O', kept, left - first);
  } else if (kept_n) frame(&v->out, 'O', kept, kept_n);
  frame(&v->out, 'L', "", 0);
}

// Gives the name back: a new session may take it at once, while this one is still ending. Only files that are ours:
// the app may have removed them already, and a new host may have made its own.
static void let_go(const char *dir, const char *name) {
  char file[1024], s[128];
  path_of(file, sizeof file, dir, name, ".json");
  int fd = open(file, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return;
  ssize_t n = read(fd, s, sizeof s - 1);
  close(fd);
  s[n > 0 ? n : 0] = 0;
  int host = 0;
  if (sscanf(s, "{\"host\":%d", &host) != 1 || host != getpid()) return;
  unlink(address(dir, name).sun_path);
  unlink(file);
}

static int64_t now_ms(void) {
  struct timeval t;
  gettimeofday(&t, NULL);
  return (int64_t)t.tv_sec * 1000 + t.tv_usec / 1000;
}

static int stopping;            // someone asked to end the session
static int64_t kill_at;         // the program ignored the hang-up until then: it is killed
static void hang_up(pid_t child, const char *dir, const char *name) {
  if (stopping) return;
  stopping = 1;
  kill_at = now_ms() + STOP_MS;
  let_go(dir, name);
  kill(-child, SIGHUP);
  kill(child, SIGHUP);
}

static int serve(int listening, int terminal, pid_t child, const char *dir, const char *name) {
  Buf keys = {0};
  int code = 0, child_gone = 0, hung_up = 0, stop = 0, looked_at = 0;
  int64_t look_until = 0, ended_at = 0;
  for (;;) {
    if (child_gone && now_ms() > ended_at + LAST_WORDS_MS) hung_up = 1;
    if (child_gone && hung_up) {
      if (looked_at || stopping) break;
      if (!look_until) look_until = now_ms() + FIRST_LOOK_MS;
      if (now_ms() > look_until) break;
    }
    struct pollfd f[MAX_VIEWERS + 3];
    f[0] = (struct pollfd){.fd = woken[0], .events = POLLIN};
    f[1] = (struct pollfd){.fd = listening, .events = POLLIN};
    f[2] = (struct pollfd){.fd = hung_up ? -1 : terminal, .events = POLLIN | (keys.n ? POLLOUT : 0)};
    int seen = viewers_n;
    for (int i = 0; i < seen; i++) f[3 + i] = (struct pollfd){.fd = viewers[i].fd, .events = POLLIN | (viewers[i].out.n ? POLLOUT : 0)};
    // The program is gone but something it started still holds the terminal: what is left to read is read, no waiting.
    int ready = poll(f, 3 + seen, child_gone ? 100 : stopping ? 500 : -1);
    if (ready < 0 && errno != EINTR) break;
    if (stopping && !child_gone && now_ms() > kill_at) kill(child, SIGKILL);
    if (ready < 0) continue;
    if (ready == 0) { if (child_gone) hung_up = 1; continue; }

    if (f[0].revents) {
      char c[64];
      ssize_t n = read(woken[0], c, sizeof c);
      for (ssize_t i = 0; i < n; i++) if (c[i] == SIGTERM) stop = 1;
      int status;
      if (waitpid(child, &status, WNOHANG) == child) {
        child_gone = 1;
        ended_at = now_ms();
        code = WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
      }
    }
    if (f[2].revents & (POLLIN | POLLHUP | POLLERR)) {
      static char s[65536];
      ssize_t n = read(terminal, s, sizeof s);
      if (n > 0) { keep(s, n); read_modes(s, n); tell_all('O', s, n); }
      else if (n == 0 || (errno != EAGAIN && errno != EINTR)) hung_up = 1;
    }
    if (!hung_up && keys.n && (f[2].revents & POLLOUT)) {
      ssize_t n = write(terminal, keys.p, keys.n);
      if (n > 0) drop(&keys, n);
    }
    for (int i = seen - 1; i >= 0; i--) {
      int stay = 1;
      if (f[3 + i].revents & (POLLIN | POLLHUP | POLLERR)) {
        char s[65536];
        ssize_t n = read(viewers[i].fd, s, sizeof s);
        if (n > 0) { add(&viewers[i].in, s, n); stay = obey(i, terminal, &keys, &stop); }
        else if (n == 0 || (errno != EAGAIN && errno != EINTR)) stay = 0;
      }
      if (viewers[i].out.n > VIEWER_BEHIND + KEPT) stay = 0;
      if (!stay) {
        // The rest keep their order, so the oldest stays first.
        Viewer gone = viewers[i];
        memmove(&viewers[i], &viewers[i + 1], (viewers_n - i - 1) * sizeof(Viewer));
        viewers[viewers_n - 1] = gone;
        leave(viewers_n - 1);
      }
    }
    if (stop) hang_up(child, dir, name);
    if (f[1].revents & POLLIN) {
      int fd = accept(listening, NULL, NULL);
      if (fd >= 0) { welcome(fd); looked_at = 1; }
    }
    // Sent at once, not at the next turn of the loop: this is the path a typed key's echo takes.
    for (int i = 0; i < viewers_n; i++) while (viewers[i].out.n) {
      ssize_t n = write(viewers[i].fd, viewers[i].out.p, viewers[i].out.n);
      if (n <= 0) break; // full: poll says when; gone: its read says so
      drop(&viewers[i].out, n);
    }
  }
  if (!stopping) let_go(dir, name);
  unsigned char x = code;
  tell_all('X', &x, 1);
  for (int i = 0; i < viewers_n; i++) {
    fcntl(viewers[i].fd, F_SETFL, 0);
    struct timeval t = {.tv_sec = 1};
    setsockopt(viewers[i].fd, SOL_SOCKET, SO_SNDTIMEO, &t, sizeof t);
    for (size_t at = 0; at < viewers[i].out.n;) {
      ssize_t n = write(viewers[i].fd, viewers[i].out.p + at, viewers[i].out.n - at);
      if (n <= 0) break;
      at += n;
    }
  }
  return code;
}

// Starts the session. Returns the host's pid in the caller once it can be attached to; the host itself never returns.
static pid_t start(const char *dir, const char *name, int c, int r, const char *cwd, char **command) {
  if (mkdir(dir, 0700) < 0 && errno != EEXIST) { fprintf(stderr, "signoff-host: %s: %s\n", dir, strerror(errno)); exit(NOT_STARTED); }
  int fd = dial(dir, name);
  if (fd >= 0) { close(fd); fprintf(stderr, "signoff-host: %s is already running\n", name); exit(NOT_STARTED); }
  struct sockaddr_un a = address(dir, name);
  unlink(a.sun_path); // left by a host that was killed: nothing answered above
  int said[2];
  if (pipe(said) < 0) die("pipe");
  pid_t host = fork();
  if (host < 0) die("fork");
  if (host > 0) {
    close(said[1]);
    char s[512];
    ssize_t n = read(said[0], s, sizeof s - 1);
    close(said[0]);
    if (n == 1 && s[0] == '+') return host;
    waitpid(host, NULL, 0);
    s[n > 0 ? n : 0] = 0;
    fprintf(stderr, "signoff-host: could not start %s: %s\n", name, n > 0 ? s : "it ended at once");
    exit(NOT_STARTED);
  }
  close(said[0]);
  fcntl(said[1], F_SETFD, FD_CLOEXEC);
  setsid();
#define FAIL(what) do { dprintf(said[1], "%s: %s", what, strerror(errno)); _exit(1); } while (0)
  signal(SIGHUP, SIG_IGN);
  signal(SIGINT, SIG_IGN);
  signal(SIGQUIT, SIG_IGN);
  signal(SIGPIPE, SIG_IGN);
  if (pipe(woken) < 0) FAIL("pipe");
  for (int i = 0; i < 2; i++) { fcntl(woken[i], F_SETFL, O_NONBLOCK); fcntl(woken[i], F_SETFD, FD_CLOEXEC); }
  struct sigaction sa = {.sa_handler = on_signal, .sa_flags = SA_RESTART};
  sigaction(SIGCHLD, &sa, NULL);
  sigaction(SIGTERM, &sa, NULL);

  int listening = socket(AF_UNIX, SOCK_STREAM, 0);
  if (listening < 0) FAIL("socket");
  fcntl(listening, F_SETFD, FD_CLOEXEC);
  umask(0077);
  if (bind(listening, (struct sockaddr *)&a, sizeof a) < 0) FAIL("bind");
  if (listen(listening, 16) < 0) FAIL("listen");

  // The program's own start is waited for: a missing folder or command is told to whoever asked, not swallowed.
  int ran[2];
  if (pipe(ran) < 0) FAIL("pipe");
  fcntl(ran[0], F_SETFD, FD_CLOEXEC);
  cols = c;
  rows = r;
  struct winsize w = {.ws_col = c, .ws_row = r};
  int terminal;
  pid_t child = forkpty(&terminal, NULL, NULL, &w);
  if (child < 0) FAIL("terminal");
  if (child == 0) {
    fcntl(ran[1], F_SETFD, FD_CLOEXEC);
    signal(SIGHUP, SIG_DFL);
    signal(SIGINT, SIG_DFL);
    signal(SIGQUIT, SIG_DFL);
    signal(SIGPIPE, SIG_DFL);
    signal(SIGCHLD, SIG_DFL);
    signal(SIGTERM, SIG_DFL);
    umask(0022);
    if (chdir(cwd) < 0) { dprintf(ran[1], "%s: %s", cwd, strerror(errno)); _exit(127); }
    execvp(command[0], command);
    dprintf(ran[1], "%s: %s", command[0], strerror(errno));
    _exit(127);
  }
  close(ran[1]);
  char why[400];
  ssize_t bad = read(ran[0], why, sizeof why);
  close(ran[0]);
  if (bad > 0) { unlink(a.sun_path); ssize_t ignored = write(said[1], why, bad); (void)ignored; _exit(1); }

  char file[1024], tmp[1100];
  path_of(file, sizeof file, dir, name, ".json");
  snprintf(tmp, sizeof tmp, "%s.tmp", file);
  int info = open(tmp, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
  if (info < 0) { kill(child, SIGHUP); unlink(a.sun_path); FAIL(tmp); }
  dprintf(info, "{\"host\":%d,\"child\":%d,\"startedAt\":%lld}\n", getpid(), child, (long long)now_ms());
  close(info);
  if (rename(tmp, file) < 0) { kill(child, SIGHUP); unlink(a.sun_path); FAIL(file); }

  // From here it stands alone: nothing of whoever started it is held open.
  int null = open("/dev/null", O_RDWR);
  for (int i = 0; i < 3; i++) dup2(null, i);
  if (null > 2) close(null);
  if (chdir("/") < 0) FAIL("/");
  fcntl(terminal, F_SETFL, O_NONBLOCK);
  fcntl(terminal, F_SETFD, FD_CLOEXEC);
  ssize_t ignored = write(said[1], "+", 1);
  (void)ignored;
  close(said[1]);
  _exit(serve(listening, terminal, child, dir, name));
}

// ---- a terminal showing a session ----------------------------------------------------------------------------------

static struct termios before;
static void put_back(void) {
  // The modes the session turned on, and its keyboard protocol; then the terminal's own settings.
  for (int m = 0; m < modes_n; m++) {
    int normally_on = modes[m].mode == 25 || modes[m].mode == 7; // cursor shown, long lines wrap
    if (modes[m].on != normally_on) dprintf(1, "\x1b[?%d%c", modes[m].mode, normally_on ? 'h' : 'l');
  }
  dprintf(1, "\x1b[<u\x1b[0m");
  tcsetattr(0, TCSAFLUSH, &before);
}
static int send_all(int fd, const char *p, size_t n) {
  while (n) {
    ssize_t w = write(fd, p, n);
    if (w < 0 && errno == EINTR) continue;
    if (w <= 0) return 0;
    p += w;
    n -= w;
  }
  return 1;
}

static int attach(const char *dir, const char *name) {
  int fd = dial(dir, name);
  if (fd < 0) { fprintf(stderr, "signoff-host: %s is not running\n", name); return 1; }
  if (!isatty(0) || tcgetattr(0, &before) < 0) { fprintf(stderr, "signoff-host: attach needs a terminal\n"); return 1; }
  if (pipe(woken) < 0) die("pipe");
  fcntl(woken[0], F_SETFL, O_NONBLOCK);
  fcntl(woken[1], F_SETFL, O_NONBLOCK);
  struct sigaction sa = {.sa_handler = on_signal, .sa_flags = SA_RESTART};
  sigaction(SIGWINCH, &sa, NULL);
  sigaction(SIGTERM, &sa, NULL);
  sigaction(SIGHUP, &sa, NULL);
  signal(SIGPIPE, SIG_IGN);
  struct termios raw = before;
  cfmakeraw(&raw);
  tcsetattr(0, TCSAFLUSH, &raw);
  atexit(put_back);

  Buf in = {0}, out = {0};
  struct winsize w;
  int code = 0, tell_size = 1;
  for (;;) {
    if (tell_size && ioctl(0, TIOCGWINSZ, &w) == 0) size_frame(&out, 'R', w.ws_col, w.ws_row);
    tell_size = 0;
    if (out.n && !send_all(fd, out.p, out.n)) break;
    out.n = 0;
    struct pollfd f[3] = {{.fd = fd, .events = POLLIN}, {.fd = 0, .events = POLLIN}, {.fd = woken[0], .events = POLLIN}};
    if (poll(f, 3, -1) < 0) { if (errno == EINTR) continue; break; }
    char s[65536];
    if (f[2].revents) {
      ssize_t n = read(woken[0], s, 64);
      for (ssize_t i = 0; i < n; i++) { if (s[i] == SIGWINCH) tell_size = 1; else exit(0); } // the window closed: only this view ends
    }
    if (f[1].revents) {
      ssize_t n = read(0, s, sizeof s);
      if (n <= 0) exit(0);
      frame(&out, 'I', s, n);
    }
    if (f[0].revents) {
      ssize_t n = read(fd, s, sizeof s);
      if (n <= 0) break;
      add(&in, s, n);
      size_t at = 0;
      while (in.n - at >= 5 && in.n - at >= 5 + (size_t)length(in.p + at)) {
        uint32_t len = length(in.p + at);
        if (in.p[at] == 'O') {
          read_modes(in.p + at + 5, len);
          if (!send_all(1, in.p + at + 5, len)) exit(0);
        }
        if (in.p[at] == 'X') { code = (unsigned char)in.p[at + 5]; exit(code); }
        at += 5 + len;
      }
      if (at) drop(&in, at);
    }
  }
  put_back();
  fprintf(stderr, "signoff-host: lost the session %s\n", name);
  _exit(1);
}

// Asks the host to end and waits until the name is free, so the caller can start it again at once. Not running: done.
static int stop_session(const char *dir, const char *name) {
  int fd = dial(dir, name);
  if (fd < 0) return 0;
  Buf out = {0};
  frame(&out, 'K', "", 0);
  if (!send_all(fd, out.p, out.n)) die("stop");
  // The host closes nothing yet (the program may still be saving): its files going away is the answer.
  struct sockaddr_un a = address(dir, name);
  for (int i = 0; i < 2000; i++) {
    if (access(a.sun_path, F_OK) < 0) return 0;
    usleep(1000);
  }
  fprintf(stderr, "signoff-host: %s did not end\n", name);
  return 1;
}

int main(int argc, char **argv) {
  const char *what = argc > 1 ? argv[1] : "";
  if (!strcmp(what, "attach") && argc == 4) return attach(argv[2], argv[3]);
  if (!strcmp(what, "start") && argc > 8 && !strcmp(argv[7], "--")) {
    int c = atoi(argv[4]), r = atoi(argv[5]);
    if (c <= 0 || r <= 0) { fprintf(stderr, "signoff-host: bad size\n"); return 2; }
    printf("%d\n", start(argv[2], argv[3], c, r, argv[6], argv + 8));
    return 0;
  }
  if (!strcmp(what, "stop") && argc == 4) return stop_session(argv[2], argv[3]);
  fprintf(stderr, "use: signoff-host start <dir> <name> <cols> <rows> <cwd> -- command…\n       signoff-host attach <dir> <name>\n       signoff-host stop <dir> <name>\n");
  return 2;
}
