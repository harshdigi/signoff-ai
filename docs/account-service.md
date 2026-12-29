# The account service: a guide for the maker

How to set up sign-in for a release, and how to lock, charge, or force an update later. Everything is changed in the
Firebase console; the apps follow at their next check (at start and every 6 hours).

## Set it up once

1. **console.firebase.google.com:** create a project. Under Project settings, add a Web app and tick Firebase Hosting.
2. **Authentication → Sign-in method:** turn on what you want, such as Google and Email/Password.
3. **Firestore Database:** create it in production mode. Then add a collection `policy` with a document `current` and a
   text field `mode` = `open`.
4. **Put the sign-in page and the rules online.** From the `firebase` folder of this repo:
   `npx firebase-tools login`, then `npx firebase-tools deploy --project <project-id>`.
5. In the folder you build from, make `release-access.json` (git ignores it) with the Web API key and the project id from
   Project settings: `{ "firebaseKey": "...", "firebaseProject": "..." }`.
   The build prints `account service: <project>` when it found it.

## Ways to sign in

The page asks Firebase which methods are on. Turn one on or off in **Authentication → Sign-in method** and the page
follows: no code change, no new version of the app. It knows Google, Email/Password, Apple, Microsoft, GitHub, Facebook, X
and Yahoo. Phone and anonymous sign-in are not offered: access is given by email address.

An email address has to be confirmed before it counts. With a password, Firebase sends a link first.

## The switches: `policy/current`

| Field | Type | What it does |
|---|---|---|
| `mode` | text | `open`, `allowlist`, `paid` or `locked` |
| `message` | text | Your words on any stop |
| `payFrom` | date | When `paid` begins; until then people see a notice |
| `price` | text | Shown as you write it, such as "₹499 a month" |
| `payUrl` | text | Your payment page (https). Without it there is no Subscribe button |
| `freeIfJoinedBefore` | date | Everyone who joined before it stays free |
| `latestVersion` | text | Announces a new version |
| `releaseNotes` | text | One line about it |
| `minVersion` | text | The oldest version allowed: a forced update |
| `minVersionFrom` | date | When that begins; until then people see a notice |
| `contributeUrl` | text | Your contribute page (https) |

A mistake, such as a mode that does not exist, is refused as a whole: apps keep the answer they had, and show the
reason in Settings → Account. Check your own app after a change (Settings → Account → Check now).

## One person: `people/<email address>`

The document's name is the email address in small letters. The same fields also work on the person's own record under
`accounts`, once they have signed in: use whichever is easier. Blocked in either place is blocked.

| Field | Type | What it does |
|---|---|---|
| `free` | true or false | Always let in, in every mode |
| `blocked` | true or false | Never let in |
| `paidUntil` | date | Paid up to that moment |

## Feedback and reviews: `feedback`

Each suggestion, problem and review is one document: `kind`, `text`, `stars` (1 to 5 for a review), `quote` (they allow you
to show it publicly, without their email), `email`, `version` and `at`. Filter by `kind`, and sort by `at`. One person can
send ten a day.

After changing the rules file, put it online again: `npx firebase-tools deploy --only firestore --project <project-id>`.

## Recipes

- **Closed group first:** give each person `free` = true, then set `mode` to `allowlist`. Requests appear in `requests`.
- **Pause everyone:** `mode` = `locked`, with a `message`. You need `free` = true yourself.
- **Start charging:** set `price`, `payUrl`, `payFrom`, and `freeIfJoinedBefore` if early users stay free. Then `mode` = `paid`.
- **Force an update:** publish the release on GitHub first, then `latestVersion`, `minVersion` and `minVersionFrom`.
- **What people see:** a line on top of the window, and a macOS notification when the window is not in front: once per
  new version, and once more in the last day before `minVersionFrom`. Leave at least a day before that date. People who
  turned off "Tell me when something needs me" get the line only. Versions up to 1.0.7 have none of this.

## Limits

- It covers the app you release. The source is public, so anyone can build a copy without it.
- An app that is offline keeps its last answer for 14 days.
- A session that is already running can still be used from its Terminal tab.
