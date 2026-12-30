// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// What a migration adds, as SQL that takes it away again. A test that steps a board back to an older version runs
// these first, so the later migrations can run again on it. Kept here for the tests outside this folder too.
// v40 (the requirement and the result): its two tables, and the three columns on test_cases.
const V40 = 'DROP TABLE requirement_criteria; DROP TABLE requirements; ALTER TABLE test_cases DROP COLUMN criterion; ALTER TABLE test_cases DROP COLUMN criterion_version; ALTER TABLE test_cases DROP COLUMN verified_session;'
// v41 (the app's own language servers) only remakes signatures with one more kind: it runs again as it is, like v39.
// v42 (the gate and the review loop): its three tables, and the seals on gate runs. Its remake of signatures runs
// again as it is too.
export const UNDO_V42 = "DROP TABLE review_findings; DROP TABLE hand_overs; DROP TABLE gate_runs; DELETE FROM signatures WHERE kind = 'gate';"
// v46 (the folder a session starts in): its column.
export const UNDO_V46 = 'ALTER TABLE sessions DROP COLUMN start_cwd;'
// v45 (a review updated in place): its three columns.
export const UNDO_V45 = `${UNDO_V46} ALTER TABLE reviews DROP COLUMN version; ALTER TABLE reviews DROP COLUMN removed; ALTER TABLE review_changes DROP COLUMN version;`
// v44 (what Claude Code reports about cost and plan limits): its table (the index goes with it). Back to v43.
export const UNDO_V44 = `${UNDO_V45} DROP TABLE session_usage;`
// v43 (factory jobs): its two tables (the index and the trigger go with them).
// Back to v42: with everything later in front, newest first. A later migration adds its undo in front, here only.
export const UNDO_V43 = `${UNDO_V44} DROP TABLE job_events; DROP TABLE jobs;`
// Back to v41.
export const UNDO_AFTER_V41 = `${UNDO_V43} ${UNDO_V42}`
// Back to v39: what v40 added and everything after it.
export const UNDO_V40 = `${UNDO_AFTER_V41} ${V40}`
// Only the newest migration's change: a board one version behind.
export const UNDO_NEWEST = UNDO_V46
