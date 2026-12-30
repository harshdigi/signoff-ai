# How much Claude asks

Every session has a **Claude asks** button, at the top right.

![The menu, and what each choice does](/clips/asks.mp4)

| Choice | What happens |
|---|---|
| **Everything** | Claude stops for every choice and every change |
| **The important things** | You approve the plan. Then it writes code, fixes tests and commits. It asks before pushing |
| **Key decisions and the result** | For a job with a team: you sign what done means, the key decisions and the result |
| **Before a push or pull request** | It plans, builds and commits. Nothing leaves your computer before you say so. New installs start here |
| **Nothing, runs on its own** | It plans, builds, pushes and opens the pull request |
| **Custom** | You decide for each kind of thing, such as tests, commits or pushes |

All but the first need Claude Code's Auto mode. A new install starts in it; otherwise the app asks once before it switches. If your model or plan has no Auto mode, the chat says so in one line and Claude asks before each step.

## Which one is for me?

- **New to the app:** Before a push or pull request. It is already on.
- **Code you must not break:** Everything.
- **Everyday work:** The important things.
- **A big ticket with a team:** Key decisions and the result.
- **Small work on your own project, that you check in the pull request:** Nothing, runs on its own.

This sets one session. For new sessions, use **Settings → Working with Claude → How much should Claude ask you?**

## What always asks

Production, merges, pushes to main, deletes, messages to people, money and secrets. No choice in this menu changes that.

This list is an instruction Claude follows, not a wall. In Auto mode, Claude Code itself decides which commands to ask about. [The security page](https://github.com/harshdigi/signoff-ai/blob/main/SECURITY.md) explains the limits.

## It learns from you

Approve the same kind of thing ten times in a row in one project, such as commits, and the app asks whether to stop asking for it there. See and undo this in **Settings → Working with Claude → Stopped asking**.

## When Claude starts, and when it asks first

A clear request starts at once. Claude talks first only when your request can mean different things.

## Only talking

Press **Just talk for now** below the chat box. Claude then changes nothing and posts no cards, until you let it work again.
