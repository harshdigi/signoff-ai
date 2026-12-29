# Privacy

Draft. The maker of Signoff AI reads and publishes this before the first release that has sign-in.

This is about the released app. A copy you build from source has no sign-in and sends nothing.

## What the app sends, and why

| What | When | Why |
|---|---|---|
| Your email address | When you sign in and at each check | To know who may use the app |
| The app version and the time | At start and every 6 hours | To see which versions are in use |
| Three totals a day: sessions started, cards answered, reviews signed off | With a check | To see whether the app is useful. Off: Settings → General → Account |
| Your request for access | Only when you press Request access | So you can be let in |

You sign in on a page of the maker's Firebase project. Firebase keeps your account there: your email address, a scrambled
form of your password if you use one, and, if you sign in with Google or another service, what that service shares, such
as your name and picture.

When you press Send on feedback, the app also sends what you typed, your stars, your email address and the app version. A
review is shown publicly only if you ticked that box, and never with your email.

## What it never sends

Your code, diffs, prompts, chats, file or folder names, repo names, branch names, ticket text, decisions, or anything
from your terminals.

## Where it is kept

In Google Firebase, in the maker's project. The database rules let you write only your own record. Only the maker can
read all of them. It is not sold or shared.

## Paying and contributing

Both open a web page in your browser, run by the payment service. The app never sees card details.

## Having it removed

Sign out in Settings, then ask for your record to be deleted: [contact address to be added by the maker]. Your work on
your Mac is not touched.
