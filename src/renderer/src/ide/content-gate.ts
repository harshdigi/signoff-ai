// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Lets a re-read value through only when its content differs from the last one let through (JSON data from main).
// An identical re-read, the usual case, then sets no state and re-renders nothing.
export function contentGate<T>(initial: T): (value: T) => boolean {
  let last = JSON.stringify(initial)
  return (value) => {
    const json = JSON.stringify(value)
    if (json === last) return false
    last = json
    return true
  }
}
