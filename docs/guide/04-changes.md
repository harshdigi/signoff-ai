# Reviewing changes

When you review its changes, Claude shows each one as a card before it goes in.

![Reading a change, asking for something different, and signing](/clips/review.mp4)

## Reading a change

- The summary comes first. Every point is marked **Verified** or **Inferred**, so you know where to look.
- **Sensitive** files are listed first, such as money, logins and database changes. You choose these areas in **Settings → Safety → Protected areas**.
- Open a file to see the lines that were added and removed.

## Signing or asking

- **Sign off all files** accepts the whole change. There is one button, not one for each file.
- **Ask for changes** on a file sends it back. The same card is updated, so you don't start again.
- **Question** asks Claude about a file without holding anything up.

## A quick way to review

1. Read the points marked **Inferred**. Claude did not check those.
2. Read the sensitive files, line by line.
3. Look at the tests: do they fail without the change?
4. Skim the rest.

## Looking back

![The Changes tab](/pics/changes-light.webp)


The **Changes** tab shows what a session, a ticket, one commit or today changed. Select lines to comment on them. Claude's answer shows next to the code.
