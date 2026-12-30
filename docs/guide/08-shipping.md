# Tests, cost and shipping

## The test plan

The **Tests** tab lists what must work for a ticket. Claude drafts the cases with you. Each one has steps, what should happen, its result, and the evidence.

- **Pass** needs evidence, such as the test that proves it.
- **Blocked** says what it waits for, often a question.
- Below the plan you see the tests this ticket changed. Run them with one click and read the report.

## Committing and pull requests

When Claude is ready to commit, push or open a pull request, you get a card with the exact message. You can change it before you approve. How often you see these cards depends on [how much Claude asks](/docs/asking/).

Claude does not merge without asking you.

## After the pull request

**Ship** and **Monitor** are under **More** in a session.

- When the checks on the pull request are green, the app can draft a message to the people who should review it. It is sent only if you choose that.
- After the merge, it can watch the deploy and look for new errors. If something breaks, it prepares a session with a plan. It changes nothing by itself.

## Time and cost

The bottom bar shows the time and the estimated cost of the session. A ticket's page adds up all its sessions.

The cost is Claude Code's own estimate in US dollars. On a Pro or Max plan you pay for the plan, not this amount. The plan's limits show there too, when Claude Code reports them.
