# Why decisions

AI can write the code now. Someone still has to decide what it should do, and answer for it. Signoff AI is built around that part of the work.

## Deciding was always the job

> Writing code has never been the sole activity of a software engineer. The craft has always been figuring out what code to write.

Simon Willison, [What is agentic engineering?](https://simonwillison.net/guides/agentic-engineering-patterns/what-is-agentic-engineering)

> When machines write code faster than humans can read it, Software Engineering (SE) can no longer be primarily about programming. It must become the discipline of deciding what should exist and proving it behaves accordingly.

Karina Kohl and Luigi Carro, [When Code Becomes Abundant](https://arxiv.org/abs/2602.04830), 2026. This is a position paper: an argument, not a measurement.

## Does AI write better code than we do?

Sometimes. It depends on the tool and the task.

| Pull requests by | Undone later |
|---|---|
| Codex | 6.1% |
| People | 11.5% |
| Devin | 14.5% |

These numbers come from [a study of 37,623 pull requests](https://arxiv.org/abs/2609.17598) from December 2024 to July 2025. It is one author's paper on arXiv, and the summary gives no such number for Claude Code.

## Does asking first help?

Yes, when the ticket leaves something out. Researchers took 500 real GitHub issues, removed details, and gave them to Claude Sonnet 4.5.

| How it worked | Issues solved |
|---|---|
| It just started | 54.8% |
| It asked first | 70.4% |
| It had the full issue from the start | 70.8% |

The [study](https://arxiv.org/abs/2603.26233) is from 2026. The answers came from another AI model that knew the full issue, not from a person. With a second model, Kimi K2.6, the same order to ask first gave the worst result, 47.2%, because it often asked in a way that ended the task.

## What happens to a choice nobody mentioned?

A [study from December 2026](https://arxiv.org/abs/2612.46079) followed 95 open choices through to the finished code.

| The choice was built as the person wanted | DeepSeek V4 Flash | GLM 5.3 Flash |
|---|---|---|
| The model asked | 98.1% | 94.2% |
| The model decided by itself | 66.4% | 60.6% |

The models often didn't ask. GPT-5.5 was tested too, and it brought up fewer than 40% of the open choices. The authors note that this shows a link, not a proof that asking is the cause.

## And the newest models?

They still miss what a ticket doesn't say. In [a test from August 2026](https://arxiv.org/abs/2608.09072), Claude Code, Codex and OpenCode ran with six models, Claude Sonnet 5 and GPT-5.6 Terra among them. They solved 31.5% of the tasks on average. The main reason for failing was a requirement that was meant but not written down.

## What people add when they step in

Another [study from December 2026](https://arxiv.org/abs/2612.36092) looked at 88,787 real Claude Code tasks. People approved almost every request. But when they did refuse and wrote how to change course:

- 88% of those messages gave a requirement they had not mentioned before
- 69% chose between options that would all have worked

That is a decision, not a safety check. Signoff AI asks for it on purpose.

## What you get from it

- **The right thing gets built.** An open point becomes a question, not a guess you find later.
- **You read less and know more.** The card says what was checked and what was assumed.
- **You can say why.** Each ticket keeps the question, your answer, and when you gave it.
- **Your time goes where it counts.** Claude does the typing between two decisions.

## What speaks against it

Too many decisions tire people. Stack Overflow's blog calls it [decision fatigue](https://stackoverflow.blog/2026/05/21/coding-agents-are-giving-everyone-decision-fatigue), and warns that tired people make sloppier decisions.

So you choose [how much Claude asks](/docs/asking/), and small things don't have to reach you.
