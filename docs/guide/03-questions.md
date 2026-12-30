# Questions

Claude asks when your ticket leaves something open, such as what should happen in a rare case. Each question is a card.

![Reading a question, checking the code, and signing](/clips/question.mp4)

## What is on a card

- **What is true now**, and why it needs an answer. **Verified** means Claude checked it in the code. **Inferred** means it did not.
- **Two to four options**, each with what happens if you pick it.
- **What Claude would pick**, and why.
- **The code it is about.** Open it without leaving the card.
- **What a wrong answer costs**, and how easily it is undone.

## Answering

Pick an option and sign. You can take it back for a few seconds. Then the answer goes to the session, and Claude goes on.

- **None of them fits?** Press **Something else…** and write what you want.
- **Prefer two steps?** Turn on **Settings → Working with Claude → Signing off a question**: you pick an option first, then approve it.
- **Answered in the chat instead?** Claude notes it on the card and closes it.

Not sure yet? Press **Ask Claude** and ask under the card. The question stays open until you sign.

## An example

> **A refund is due on a gift card that has expired. What should happen?**
>
> Verified: topping up an expired card fails today (`gift_card.rb:48`).
>
> A. Reactivate the card for 90 days. *Claude suggests this: one balance per customer, no new code to email.*
> B. Issue a new gift card.
> C. Fall back to store credit.
>
> If wrong: one migration to undo.

## Questions for someone else

Open **⋯** on the card and mark the question as open for product, with what you need to know. It stops waiting on you, and **Copy for product** gives you a clean list to paste into Slack or Jira.

## Why your signature counts

The app signs each answer with a key only it has. A session cannot answer its own questions, except the kinds you handed over. See [How much Claude asks](/docs/asking/).
