// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Groups a burst of calls: the first goes out at once, those in the next gapMs become one call at its end.
export function groupCalls(send: () => void, gapMs: number): { call: () => void; stop: () => void } {
  let timer: NodeJS.Timeout | null = null
  let again = false
  const call = (): void => {
    if (timer) {
      again = true
      return
    }
    send()
    timer = setTimeout(() => {
      timer = null
      if (!again) return
      again = false
      call()
    }, gapMs)
  }
  return { call, stop: () => { if (timer) clearTimeout(timer); timer = null; again = false } }
}
