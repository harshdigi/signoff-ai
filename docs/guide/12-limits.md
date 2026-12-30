# Advantages and limits

Signoff AI runs Claude Code. The code Claude writes is as good or as bad as in a terminal. What changes is how you steer it and what you see.

## Next to Claude Code in a terminal

The better side is in bold. This is the maker's own judgement, not a measurement.

| | Signoff AI | Terminal |
|---|---|---|
| Claude's questions | **Cards that stay until you answer, with the code and the cost of a wrong answer** | Asked in the chat, which keeps scrolling |
| Reading a change | **One card for the whole change. What Claude checked is marked** | Edit by edit as they come, or later in git |
| Several sessions | **One window shows which one needs you** | You keep track of them yourself |
| What was decided | **Kept for each ticket: the question, your answer, and when** | Somewhere in the conversation |
| A one-line fix | Works, but the cards are more than you need | **Faster** |
| Where it runs | Macs with macOS 13 or newer | **Mac, Windows, Linux and servers** |
| Use of your Claude plan | A little more: each session gets about 20,000 characters of instructions. A team uses several sessions | **Only your own work** |
| Who makes it | One independent developer. New, with rough edges | **Anthropic** |
| Price | Free, on top of your Claude plan | Your Claude plan |

## What you gain

- **You decide the things that matter.** Questions wait on a card. They don't scroll away in a chat.
- **You know what was checked.** Every point says Verified or Inferred.
- **You review once.** One card for the whole change, not an approval for every edit.
- **You can look back.** Each ticket keeps its questions, your answers, and when you gave them.
- **You can run more at once.** One list shows which session needs you.

## What it costs you

- **It is slower for tiny jobs.** For a one-line fix, Claude Code in a terminal is quicker.
- **It uses a little more of your plan.** Each session starts with about 20,000 characters of instructions, so Claude knows how to use the cards. A team uses several sessions at once.
- **You need to sign in.** The app sends your email address, its version and a few totals. [The whole list](/docs/privacy/)
- **It takes space.** About 550 MB.

## What it cannot do yet

- **No Windows or Linux download.**
- **Apple has not checked it.** A browser download needs [a few extra clicks](/install/#browser).
- **It does not update itself.** You run the install command again.
- **It is new, and one person makes it.** Expect rough edges. [Tell me about them](https://github.com/harshdigi/signoff-ai/issues)

## What it does not promise

- **The list of things that always ask is an instruction to Claude, not a wall.** In Auto mode, Claude Code decides which commands to ask about, and the app never sees the others. For code you must protect, choose **Everything** and keep your usual protection on the main branch.
- **Verified is Claude's own word.** It names the line or test, so you can check. Do that where it matters.
- **It does not replace a review by a person.** It helps you do yours.

[The security page](https://github.com/harshdigi/signoff-ai/blob/main/SECURITY.md) has the full list, written for developers.
