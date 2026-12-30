# Sessions and your terminal

## What the words mean

| Word | What is happening |
|---|---|
| **Working** | Claude is busy |
| **Needs you** | A question, a change or a permission waits for you |
| **Done** | It finished |
| **Stuck** | It stopped without finishing. Press **Resume** |
| **Idle** | Nothing to do right now |

## Closing and coming back

Conversations are saved. **History** has the older ones. When you quit the app, its sessions stop, and each goes on where it was when you open it again. **Settings → General → When you quit** can keep them running.

A session with nothing to do for 20 minutes is paused to free memory. Your next message wakes it. Change the time in **Settings → Working with Claude → Idle sessions**.

## Start ticket

**Start ticket**, at the top right, is for work with several parts. It keeps the plan and its subtasks together, each with its own session and branch.

## Your own terminal

Do you like to start `claude` yourself? Turn on **Settings → Claude's toolbox → Use Signoff from your own terminal**. Those sessions then show up in the app, with the same cards.

This changes two files in your home folder. The app shows you the change first, and **Undo** puts everything back.

## Notes on how your code works

After your first finished session in a project, the app offers to write short documents about how it works, with each claim tied to a line of code. You pick which parts. Claude writes them in the background, into a **Claude Docs** folder in that project, and can only read your code while it does. **Settings → Claude's toolbox → Flow docs** has it any time. It uses your Claude plan. Sessions read them before they change that code, and tell you when a change makes one wrong.
