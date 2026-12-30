# Privacy

This is about the released app. A copy you build from source has no sign-in and sends nothing.

## What the app sends, and why

| What | When | Why |
|---|---|---|
| Your email address | When you sign in and at each check | To know who may use the app |
| The app version and the time | At start and every 6 hours | To see which versions are in use |
| Three totals a day: sessions started, cards answered, reviews signed off | With a check | To see whether the app is useful. Off: Settings → General → Account |
| When something breaks: the error, where in the app's code it happened, the app version, your system, how often and on which days | A minute later, or with the next check | To fix what fails on other people's computers. Off: Settings → General → Account |
| Your request for access | Only when you press Request access | So you can be let in |

You sign in on a page of the maker's Firebase project. Firebase keeps your account there: your email address, a scrambled
form of your password if you use one, and, if you sign in with Google or another service, what that service shares, such
as your name and picture.

When you press Send on feedback, the app also sends what you typed, your stars, your email address and the app version. A
review is shown publicly only if you ticked that box, and never with your email.

### Failure reports

Crashes, a frozen window, a failed part of the window, a chat that cannot start and a failed setup step are reported, at
most 20 a day. Before a report is kept, the app takes out everything quoted, passwords and keys, web and email addresses,
whole folder and file paths, your computer's user name, and the names of your folders, branches, tickets and sessions.
Settings → General → Account shows what is waiting and what was sent, word for word. This cleaning is automatic: a word
the app does not know as a name could remain in an error message.

## What it never sends

Your code, diffs, prompts, chats, file or folder names, repo names, branch names, ticket text, decisions, or anything
from your terminals.

## Where it is kept

In Google Firebase, in the maker's project. The database rules let you write only your own record. Only the maker can
read all of them. It is not sold or shared.

## Paying and contributing

Both open a web page in your browser, run by the payment service. The app never sees card details.

## Having it removed

In the app, open Settings → General → Feedback and write "delete my account". Only the maker can read it. If you can no
longer sign in, open an issue at https://github.com/harshdigi/signoff-ai/issues without your email address in it, and you
will be asked for it privately. Your work on your Mac is not touched.
