// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// How long Signoff keeps its copy of a conversation (main/transcript-copies.ts), in days. 0 = forever.
// - A copy is deleted when its conversation has not changed for that many days.
// - A new install keeps 90 days. An install that already has copies when this setting first exists keeps them
//   forever, until you pick a time in Settings: nothing you saved is deleted before you chose.
export const KEEP_FOREVER = 0
export const DEFAULT_COPY_DAYS = 90
export const COPY_DAYS: readonly number[] = [30, 90, 180, 365, KEEP_FOREVER]
const DAY_MS = 86_400_000

export const copyDaysLabel = (days: number): string => (days === KEEP_FOREVER ? 'Forever' : days === 365 ? '1 year' : `${days} days`)

// The value recorded at the first start that has this setting.
export const firstCopyDays = (hasCopies: boolean): number => (hasCopies ? KEEP_FOREVER : DEFAULT_COPY_DAYS)

export const copyExpired = (changedAt: number, days: number, now: number): boolean => days !== KEEP_FOREVER && now - changedAt > days * DAY_MS
