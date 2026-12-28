# App revamp: four places instead of nine

## Why

The app grew to nine sections and about 23 pages; the Ideas tabs alone wrap onto two lines on a
phone. Over the last month the owner used the notebook, ideas, daily swings, lines to remember and the
daily check-in, and left tests, their own thumbnails, research by hand, goals, templates, Suggested and
For my editor alone. They want the app to feel small again: open it, see what to do today, get to the
video's pages without hunting through tabs. Approved in chat: "yes that sounds right, run with it".

## The design (as approved)

Phone bottom bar: **Today · Make · Channel · More**. The wide-screen rail lists the same, then the rest.

- **Today** (was Home, `#/`): the check-in as it is. Making now shows only the video due soonest
  with its next step; the others fold under "Other videos (N)". Then the swings line and Find.
- **Make** (was Ideas, `#/ideas`): three tabs, Notebook · Board · Swings, on one line.
  - Suggested becomes one line at the top of the Board, "New from Claude", opening the Suggested page
    (still at `#/ideas/suggested`, with a way back to the Board).
  - The Planner becomes "By date" in the Board's grouping dropdown (game, stage, date); the old
    `#/ideas/planner` lands there.
  - For my editor lives on each video's own notebook page, where it already is; the old
    `#/ideas/editor` page still opens for old links, with no tab.
- **Channel** (Videos and Stats together, `#/channel`): Videos · Charts · Recap · By game.
  - Shorts to long moves inside By game as a fold.
  - Tests move into each video's details: its tests, changes noticed on it, and "Test a new title or
    thumbnail". The full tests page stays at `#/channel/tests`, linked from there, with no tab.
- **More**: Research, Playbook, Goals, Comments, Settings.

## Rules

- Nothing the owner wrote moves or is removed; no database change.
- Every page still exists, and every old link lands in the right place, its `?v=` and other
  parameters kept (`#/videos?v=x` opens that video under Channel).
- Tabs fit on one line on a phone; nothing is wider than the screen.

## Approaches considered

1. **Regroup the navigation and fold rarely used pages into the places they belong** (picked): keeps
   every page and the owner's habits (the notebook, swings, check-in) as they are, and only moves
   where things sit.
2. Hide unused sections behind a setting: less moving, but the owner would still see the clutter and
   have to manage it.
3. Rebuild the screens around one home feed: more change than asked for, and it would undo the
   notebook the owner just settled into.

## Left to the builder

Route names under Channel (`charts`, `recap`, `games`, `tests`), where the redirect table lives (a
pure module so it can be tested), page headings matching the new names, and the copy on moved links.
