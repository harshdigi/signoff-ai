/* Signoff AI · written by harshdigi (https://github.com/harshdigi)
 * SPDX-License-Identifier: FSL-1.1-ALv2
 *
 * Tests on Windows only: lets a script stand in for a program (any-system.ts runnable). Windows starts only real
 * programs, so a copy of this sits next to the script: claude.exe beside claude. It runs
 *   <what claude.run names, e.g. node.exe> <claude> <its own arguments, word for word>
 * in the same console and gives back its exit code. The script ends with it. */
#include <stdio.h>
#include <windows.h>

int wmain(void) {
  static wchar_t own[4096], file[4096], with[4096], line[32768];
  static char text[4096];
  DWORD n = GetModuleFileNameW(NULL, own, 4000), got = 0;
  if (n < 5) return 90;
  own[n - 4] = 0; /* without .exe: the script */
  _snwprintf(file, 4095, L"%ls.run", own);
  HANDLE f = CreateFileW(file, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
  if (f == INVALID_HANDLE_VALUE || !ReadFile(f, text, sizeof text - 1, &got, NULL)) return 91;
  CloseHandle(f);
  MultiByteToWideChar(CP_UTF8, 0, text, -1, with, 4096);
  wchar_t *rest = GetCommandLineW();
  if (*rest == L'"') { for (rest++; *rest && *rest != L'"'; rest++) ; if (*rest) rest++; }
  else while (*rest && *rest != L' ' && *rest != L'\t') rest++;
  _snwprintf(line, 32767, L"\"%ls\" \"%ls\"%ls", with, own, rest);

  HANDLE job = CreateJobObjectW(NULL, NULL);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {0};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof limits);
  STARTUPINFOW si = {0};
  PROCESS_INFORMATION pi;
  GetStartupInfoW(&si);
  if (!CreateProcessW(NULL, line, NULL, NULL, TRUE, CREATE_SUSPENDED, NULL, NULL, &si, &pi)) return 92;
  AssignProcessToJobObject(job, pi.hProcess);
  SetConsoleCtrlHandler(NULL, TRUE); /* Ctrl+C is the script's to answer */
  ResumeThread(pi.hThread);
  DWORD code = 93;
  WaitForSingleObject(pi.hProcess, INFINITE);
  GetExitCodeProcess(pi.hProcess, &code);
  return (int)code;
}
