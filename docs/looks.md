# Looks

A look changes how Signoff AI is decorated: colours, fonts, corners, spacing and a few layout choices.

- A look is **data, not code**. It is one small JSON file. Nothing in it is ever run.
- So a look from someone else is safe to try. It needs no approval and no developer tools.
- The app is the house and a look is the decoration. **The house keeps the keys**: a look cannot make the cards that ask for your approval hard to read, and cannot cover them.
- No look uses the network. Importing, exporting and pasting are files and text on your computer.

Open **Settings → Look** to see the looks as small drawings of the app.

## Using and sharing

| Button | What it does |
|---|---|
| **Use** | Switches to that look at once, in dark and in light. |
| **Back to Sign Here** | One click back to the house look. |
| **Duplicate & edit** | Opens a copy in the editor: colour inputs with a live drawing and a live contrast check. Save it as a new look. |
| **Export…** | Saves the look as a `.signoff-look.json` file where you choose. |
| **Import…** | Opens a look file. You see its drawing and any reason it is refused. It is added only when you press **Add**. |
| **Copy as text** | Puts the same JSON on the clipboard, to paste into a chat or a message. |
| **Paste a look** | Takes that text. It is checked the same way as a file, then **Add**. |
| **Remove** | Deletes one of your looks (it asks once). The looks the app ships cannot be removed. |

Your looks are files in the app's data folder, under `looks/` (on macOS `~/Library/Application Support/decision-ide/looks/`, on Windows `%APPDATA%\signoff-ai\looks`, on Linux
`~/.config/signoff-ai/looks/`).

- A file name there is lowercase letters, digits and dashes, ending in `.signoff-look.json`.
- Only plain files directly in that folder are read. A link is never followed. At most 200 files are read.
- A look the app saves is written in the app's own words: colours as hex, sizes as px. It is not a copy of what was given.
- Safe mode (hold Option at start, or `--safe-mode`) shows the house look for that run.

## The format

```json
{
  "look": 1,
  "name": "Dusk",
  "author": "Asha",
  "description": "Evening colours.",
  "base": "both",
  "tokens": {
    "dark": { "page": "#101410", "brand": "oklch(0.82 0.17 85)" },
    "light": { "page": "#F6FAF4" }
  },
  "fonts": { "ui": "rounded", "mono": "Menlo" },
  "density": "compact",
  "rail": { "labels": false },
  "corners": "round",
  "accentStyle": "ribbon",
  "editorTheme": { "dark": "Dark 2026", "light": "Light+" },
  "panels": { "waitingDock": "top" }
}
```

| Key | Values | If left out |
|---|---|---|
| `look` | `1` (the format version) | Required |
| `name` | One line, 1 to 60 characters | Required |
| `author` | One line, up to 80 characters | Empty |
| `description` | One line, up to 280 characters | Empty |
| `base` | `"dark"`, `"light"` or `"both"`: the themes this look colours | Required |
| `tokens` | `dark` and `light`, each a list of token: value (see the whitelist) | No token changes |
| `fonts.ui` | `system`, `rounded`, `serif`, `mono`, `Avenir Next`, `Helvetica Neue`, `Georgia`, `Charter`, `Optima` | `system` |
| `fonts.mono` | `system`, `SF Mono`, `Menlo`, `Monaco`, `Courier New`, `Andale Mono` | `system` |
| `density` | `comfortable`, `compact` | `comfortable` |
| `rail.labels` | `true`, `false`: a word under each icon of the left rail | `true` |
| `corners` | `sharp`, `soft`, `round` | `soft` |
| `accentStyle` | `flag`, `ribbon`, `dot`: how "needs you" is drawn | `flag` |
| `editorTheme.dark` | `Dark Modern`, `Dark+`, `Dark 2026`, `Visual Studio Dark` | The app's own choice |
| `editorTheme.light` | `Light Modern`, `Light+`, `Light 2026`, `Visual Studio Light` | The app's own choice |
| `panels.waitingDock` | `bottom`, `top`: where "Waiting on you" sits in a chat | `bottom` |

Rules:

- A file is at most 64 KB.
- **Any key not in this table is refused**, at every level, with a line that names it.
- `base` says which themes the look colours. With `"dark"`, the light theme stays the house's, and `tokens.light` is refused because it would never show. The other choices (fonts, corners, density) apply in both themes. The app still follows the system's dark or light setting.
- A font is a name from the lists above. Each is a set of fonts macOS already has. No web fonts and no font files.
- An editor theme is one the app ships. If an add-on set its own editor theme, the add-on's theme wins.

## The whitelist

A look can set only these tokens. Write the name without dashes: `"page"`, not `"--page"`.

Colours (41):

| Group | Tokens |
|---|---|
| Surfaces | `desk` `page` `sheet` `raise` `well` |
| Text | `ink` `ink-2` `quiet` |
| Lines | `edge` `line` `line-strong` |
| Your move (flags, Approve) | `brand` `brand-hover` `brand-press` `on-brand` `brand-ink` `brand-tint` `brand-edge` |
| Claude at work, links | `accent` `accent-solid` `on-accent` `accent-tint` `sel` `focus` |
| Done | `ok` `ok-solid` `on-ok` `ok-tint` |
| Needs attention (Decline) | `bad` `bad-solid` `on-bad` `bad-tint` |
| Parked | `parked` `parked-tint` |
| Marks and ticket hues | `mark` `cat-1` `cat-2` `cat-3` `cat-4` `cat-5` `cat-6` |

- A colour is a literal: hex (`#RGB`, `#RRGGBB`), `rgb()`, `hsl()` or `oklch()`.
- Colours must be solid. Only `mark` (the highlighter) may be see-through (`#RRGGBBAA`).
- Never accepted in a value: `var(`, `url(`, `;`, `{`, `}`, `expression`, `@import`, `\`, `/*`, `<`, `>`. Names such as `red`, and functions such as `color-mix()` or `calc()`, are not colours here.

Sizes, in px, each inside its range:

| Tokens | Range |
|---|---|
| `r-1` `r-2` `r-3` `r-4` (corner radii) | 0 to 8, 16, 24, 32 |
| `sp-1` … `sp-10` (spacing) | 0 to 4, 8, 12, 16, 24, 32, 40, 48, 64, 96 |
| `fs-1` … `fs-7` (type sizes) | 10–13, 11–14, 12–15, 13–17, 14–20, 17–24, 22–34 |

House tokens are everything else in `assets/main.css`, and no look can set them:

- `code-bg`: code keeps the background its syntax colours were chosen for.
- `shadow-1` `shadow-2` `shadow-3`, the motion tokens (`dur-*`, `ease-*`), `r-full` (status chips stay pills).
- `font-ui` and `font-mono` directly: fonts are picked with `fonts`, from the lists.
- The older names that point at other tokens (`bg`, `panel`, `warn`, `k-*` and so on): they follow their target.

Today's stylesheets use the radius tokens only for the main shapes and do not use the spacing or type-size tokens yet. `corners` and `density` work through their own rules.

## The contrast rule

After a look's tokens are laid over the house's, the app measures the result in **both** themes. One failure refuses the look, and every failing pair is listed, for example:

> Text on Approve is 2.1:1 in the dark theme; needs 4.5:1

Three checks run:

1. **Named pairs.** Text needs 4.5:1; shapes that must be seen (outlines, the focus ring) need 3:1. They cover:
   - text, secondary text and quiet text on cards, the page, the sidebar, hovered and selected rows, inputs;
   - the always-ask lock line on a card;
   - text on Approve (also hovered and pressed), and the outline of Approve and of a flag;
   - "Waiting on you" text, and text on the waiting dock;
   - Decline text on a card, error text, text on a solid Decline;
   - links, "Working", "Done" and "Parked" text on a card and on their tints; text on blue and green fills;
   - text on a pressed button, on the option you chose, and secondary text on a selected row;
   - text under the highlighter swipe (`mark` is see-through, so it is measured over a card, the page and the sidebar);
   - the focus ring and control borders.
2. **Every rule of the app's stylesheets that puts text on a fill** must still read at 4.5:1. This is the same check the app's own CSS test runs. A pair found this way is named by its tokens and the rule that uses it.
   - It also covers the parts that only set a text colour and sit on a surface: the three stamps (Signed off, Declined, Claude decided), the sign line, the status bar's tally, the History button, empty states and the rest. Each is measured on every surface it is drawn on.
3. **Approve stays its own colour.** `brand` must stay visibly apart from `bad-solid` and `bad` (Decline), `ok-solid` (done) and `accent-solid` (Claude at work).

What a look can never change:

- Each status keeps its icon and its word. A look may make all statuses one colour (Graphite Mono does); they still read.
- Cards, buttons and the waiting dock are drawn by the app. A look has no way to add, move or cover anything on the page.
- The window writes a look one CSS variable at a time, only for names on the whitelist, only with values the app wrote. A look's own text never becomes CSS.

Every look is checked each time it is read. A look that passed once and no longer does (after an app update, say) is listed as refused, and the house look shows instead, with the reason on the Look page.

## The looks the app ships

| Look | What it shows |
|---|---|
| **Sign Here** | The house look, and the default. It sets nothing. |
| **Ledger** | Cool paper, navy ink, red flags. Compact rows, sharp corners, ribbon flags, Avenir Next. |
| **Terminal Green** | Phosphor on near-black with amber flags; green-bar paper in light. Monospace, sharp, a rail without words. |
| **Blossom** | Warm paper, rose flags, lavender links. Round corners, a rounded font, round "needs you" pills. |
| **Graphite Mono** | Greys only and one orange flag. "Waiting on you" sits above the chat. |

Their files are in `src/main/looks/`. They load through the same check as your own looks.
