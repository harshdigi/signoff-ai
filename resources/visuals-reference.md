# Visual blocks: reference

The long form of the "Visuals" section of the protocol. Printed by `signoff visuals`.

## Three levels, cheapest first
0. Plain Markdown. The app upgrades it by itself and you write nothing extra: a table sorts on a click and has
   "Show as chart" when a column is numbers; a task list (`- [ ]`) shows its progress; `file:line` in backticks is a
   link; a list of only such links is laid out as chips.
1. A visual block: you describe, the app draws. Everything the user then does (click a part, filter by status,
   switch Today / After, play the steps, expand) runs in the app and costs you nothing.
2. A live visual: a page you write yourself. Many times the tokens and the time of a block. Only when the user asks
   ("make it interactive", or the button with that name). Use it for what a block cannot do: an animation, a
   simulation the user can drive, a custom layout, 3D.

## When to draw
- A short or simple answer stays text.
- A block when the content has a shape (a path, a comparison, numbers, a sequence in time, a list with states, the
  files of a change) and would take more than a few lines to say. Also when the user asks to explain, show or map
  something, or asks what changes.
- One visual, then at most a line or two the picture cannot say. Never describe the picture in words.
- Never an ASCII drawing in a code block.
- "Visualize" on a reply sends you "Show the reply above as a visual": pick the block that fits.
- Blocks are drawn in chat replies, plans (plan mode and `signoff plan`) and flow docs. A decision's question,
  context, options and draft, and a review summary, are plain text: no blocks there.
- In a terminal the block is the JSON you wrote, so keep it readable: short keys, one small object per line.

## Parts: what the user can click
Every box, arrow, option, criterion, answer, series, point, number, event, item, file and step is a part. Any part
may carry:
- `detail`: one or two lines of Markdown that explain it.
- `refs`: `["path:line", ...]`, up to 6. Each is checked by the app.
- `status`: where it stands. `live` (on main), `branch` (coded, not merged), `new` (this work), `changed`, `removed`,
  `missing` (needed, owed by other work), `planned`, `problem`. Each has its own colour, icon and word, and the card
  shows a legend the user can filter by.
- `changes`: what is different after the change.
- `tags`: up to 5 short labels (a ticket key, "rate limited").
A click on a part opens its details beside the drawing: the explanation, what changes, each cite with Verified or Not
checked and Open, and its comments. Give every part that matters a `detail`; a part with none says so.

The user can comment on a part. You get it as a review comment: `#c7 Comment on visual '<title>' → part '<label>':
<text>`. Answer in the chat and record the answer with `signoff comment reply --id 7 --text "..."`: it shows on that
part. "Ask Claude" on a part starts their next message with `About "<part>" in "<title>":`.

## What the app checks
- The JSON must parse and match the shape. An unknown key, a wrong value or a size over the limit is refused; the
  block then shows what is wrong, with the field (`nodes[2].kind`), and the user can ask you to fix it.
- Cites (`ref`, `refs`, a walkthrough's `file`) are looked up inside the open folder's repos and worktrees, the
  session's own repo first. Use the path from the repo root.
  - Verified: the file and the line exist, and a name the part's label carries (`RefundService#call`, `gift_cards`,
    `MAX_RETRIES`) is within 5 lines of that line. A cite with no line is verified when the file is there.
  - Not checked: the line is past the end, or the name is not near it. It still opens.
  - A path outside the open folder is shown as text and never opened.
- A walkthrough with `file` shows the lines as they are on disk now, not as you remember them.
- The card's foot says "Verified n of m refs".

## Limits
| Block | Limits |
|---|---|
| any | 20,000 characters; title 80; a part: detail 600, changes 300, 6 refs, 5 tags |
| flow | 30 boxes, 60 arrows, 20 steps, 6 groups; label 60, note 160, caption 280; 5 rules in a box |
| walkthrough | 120 lines of code, 20 steps; caption 280 |
| compare | 2 to 5 options, 12 rows; a cell's text 120 |
| chart | 40 x labels, 6 series; pie: 1 series, 6 parts |
| stats | 8 |
| timeline, steps | 30 |
| changemap | 60 files |
| callout | title 80, text 800 |
| live | a page of 512 KB; height 120 to 720 |

## flow
How a request or a journey moves. Boxes with a `ref` open the file at that line.

```flow
{"title": "Gift card at checkout: today and after ABC-12", "sub": "What is live and what this ticket adds",
 "compare": {"before": "Today", "after": "After ABC-12"},
 "nodes": [
  {"id": "enter", "label": "Code + email", "kind": "screen", "status": "live", "ref": "app/views/checkout/gift_card.html.erb:14"},
  {"id": "otp", "label": "Enter OTP", "kind": "screen", "status": "new", "notes": ["Expires in 10 min", "5 wrong codes: start over"],
   "detail": "The shopper types the code from the email.", "changes": "A new step before Amount.", "refs": ["app/models/gift_card_otp.rb:31"]},
  {"id": "amount", "label": "Amount", "kind": "screen", "status": "changed", "changes": "Opens only with the token."}],
 "edges": [{"from": "enter", "to": "otp", "label": "match", "status": "new"},
           {"from": "enter", "to": "amount", "label": "straight through", "status": "removed"},
           {"from": "otp", "to": "amount", "label": "code ok", "status": "new"}],
 "steps": [{"at": "enter", "say": "The shopper enters the card code."}, {"at": "otp", "say": "New: a code is emailed and typed in."}]}
```
- `kind`: service, job, table, screen, external, decision. Each has its own outline and icon.
- `compare`: the names of two states. The card then has a Today / After / Both switch: parts with status new, missing
  or planned are faded in "before", parts with status removed are faded in "after". One diagram, not two.
- `notes`: up to 5 short rules listed inside the box. `note`: one line under the label.
- `groups`: `[{"id": "web", "label": "Browser"}]`, and `"group": "web"` on a box: a frame around those boxes (a lane).
- `dir`: right or down. Left out: the app picks what fits the width.
- `steps` gives Back, Play and Next; each step lights one box and shows its caption. Name the boxes in the order the
  request passes them. A step whose box follows the last one by an arrow runs along that arrow.
- An arrow may carry `label`, and the part facts (`detail`, `status`, ...).

## walkthrough
Code explained a few lines at a time.

```walkthrough
{"title": "RefundService#call", "file": "app/services/refund_service.rb", "lines": [5, 14], "expect": "def call(order)",
 "steps": [{"lines": [5, 6], "say": "It starts from the last captured payment."},
           {"lines": [7, 9], "say": "A gift card payment goes back on the card."}]}
```
- `lines`: the first and last line shown. A step's `lines` are file line numbers inside that range.
- `expect`: text those lines must still hold. If it is gone, the block says the file may have changed.
- Without a file: `{"code": "def call\n  1\nend", "lang": "ruby", "steps": [{"lines": [2, 2], "say": "..."}]}`.
  Lines count from 1. It is marked "Not checked", so prefer `file`.

## compare
Options against criteria. Phrase each criterion so that "yes" is the good answer.

```compare
{"title": "Where to store the refund method",
 "options": [{"id": "a", "name": "Enum on payments", "recommended": true}, {"id": "b", "name": "Separate table"}],
 "rows": [{"criterion": "No migration", "values": {"a": "yes", "b": {"mark": "no", "text": "one new table"}}},
          {"criterion": "Room for more methods", "values": {"a": "partial", "b": "yes"}}],
 "note": "Both keep old payments readable."}
```
- A value is a mark (`"yes"`, `"no"`, `"partial"`, `"n/a"`) or `{"mark": ..., "text": ...}`. Every option needs one in every row.
- At most one option is `recommended`. It is shown as "Claude suggests". The decision itself still goes on the board.

## chart
```chart
{"type": "bar", "title": "Spec time by folder", "unit": "s", "x": ["models", "services"],
 "series": [{"name": "Before", "values": [12, 41]}, {"name": "After", "values": [11, 22]}],
 "before": "Before", "after": "After"}
```
- `type`: bar, line, area, stacked, pie.
  - bar: amounts side by side. line: change over time. area: one total over time. stacked: parts of a total over time
    (no negative numbers). pie: parts of one whole, up to 6; fold the rest into "Other".
- Every series has one number for every `x` label.
- `before` and `after` (bar, exactly two series): the change is written over each pair.
- `notes`: `[{"at": "services", "detail": "The slow factory was replaced here."}]` says something about one x label.
- `unit`: `ms`, `%`, `$`. A currency sign goes in front of the number.
- One measure per chart. Two measures of different size: two charts.

## stats
```stats
[{"label": "Specs passing", "value": 412, "was": 398, "better": "higher"},
 {"label": "Spec run", "value": 124, "unit": "s", "was": 181, "better": "lower"}]
```
- `was` shows the change; `better` says which way is good. `value` may be short text ("2m 4s") when there is no `was`.

## timeline
```timeline
[{"at": "Mon 10:02", "title": "Deployed", "kind": "done"},
 {"at": "Mon 10:40", "title": "First refund failed", "detail": "GiftCard::Expired, 3 times", "kind": "problem"},
 {"at": "Now", "title": "Waiting on question 3", "kind": "now"},
 {"at": "After", "title": "Backfill the failed refunds", "kind": "next"}]
```

## steps
```steps
[{"title": "Add GiftCardRefund", "state": "done"},
 {"title": "Specs for both paths", "state": "doing", "detail": "3 of 5 written"},
 {"title": "Expired cards", "state": "blocked", "detail": "Needs question 3"},
 {"title": "Refund email", "state": "todo"}]
```
- For a plan the user tracks, also keep the steps on the ticket (`signoff subtask`); this block is only a picture of them.

## changemap
```changemap
{"title": "ABC-12 so far",
 "files": [{"path": "app/services/refund_service.rb", "added": 8, "removed": 2},
           {"path": "db/schema.rb", "added": 2, "removed": 0, "area": "database"}]}
```
- Files are grouped by `area`, or by their first two folders. A file the app finds opens on click.
- `{"from": "review"}` takes the files and line counts of your open review instead (chat only).

## callout
```callout
{"kind": "warning", "title": "top_up! raises on an expired card", "text": "Three refunds failed this way on Monday."}
```
- `kind`: finding, warning, decision (something already settled; cite its id), note.
- It cannot ask for anything. A question for the user is a board decision.

## mermaid
```mermaid
sequenceDiagram
  Support->>RefundService: call(order)
  RefundService-->>Support: refunded
```
- For sequence, state, class and ER diagrams. A request's path with files to open is a `flow`, not a mermaid flowchart.
- Labels are plain text: no HTML, no links, no click handlers.

## live
A page you wrote, shown in a sealed frame inside the same card. Only on request.

```live
{"file": "tmp/visuals/otp-limits.html", "title": "OTP limits, by hand", "sub": "Press the buttons; click a tile for its rule"}
```
- Write one self-contained `.html` file (up to 512 KB) in your folder, the open folder's repos or your scratchpad,
  then name it in the block. Inline `<style>` and `<script>` only.
- The frame has no network and no access to the app: no remote scripts, fonts, images or requests (images as
  `data:` only). It cannot open windows or links. Plan for that; do not try to work around it.
- The app puts a small kit in front of your page:
  - the look's colours as CSS variables: `--sheet --well --raise --ink --ink-2 --quiet --line --line-strong --accent
    --accent-tint --ok --bad --brand-ink --chart-1` to `--chart-6`, `--st-live` to `--st-problem`, `--font-ui
    --font-mono`. Use them; do not hard-code colours, so the page follows the user's look in dark and light.
  - `signoff.part(element, {id, label, detail, refs})`: makes that element a part. Clicking it opens the card's
    details for it, and the user can comment on it or ask about it. Mark every element that means something.
  - `signoff.ask(id)`, `signoff.comment(id)` for your own buttons. `signoff.openRef("path:line")` shows that line in
    the card's details, checked, with Open: the page cannot open a file by itself.
  - The frame grows with your page up to 480 px, then scrolls; Expand gives it the window. `"height"` fixes it.
- Keep it small: one idea the user can drive.

## Pictures
- `![what it shows](tmp/plot.png)`: a file in your session's folder, in one of the open folder's repos, or in your
  scratchpad. PNG, JPEG, GIF, WebP or SVG, up to 10 MB. A plain path, not `file://`.
- Anything else (a web address, a path elsewhere) is named, not shown.
