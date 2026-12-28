# App revamp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Regroup the app's nine sections into four places on a phone (Today · Make · Channel · More), folding rarely used pages into where they belong, without moving anything the owner wrote.

**Architecture:** A new pure module `src/lib/sections.ts` holds the sections, each place's tabs and the table that sends every old address to its new one (query kept), so it can be unit tested. `App.tsx` reads it for the rail, the phone bar, the More sheet and the routes. The Board gains a "By date" view (the Planner) and a "New from Claude" line; Making now on Today shows one video; By game gains a Shorts-to-long fold; each video's details gain its tests.

**Tech Stack:** Vite, React, TypeScript, react-query, vitest; Playwright for the phone-size check.

**Spec:** `docs/superpowers/specs/2026-12-28-app-revamp-design.md`

## Global Constraints

- Phone bar: **Today · Make · Channel · More**; More holds Research, Playbook, Goals, Comments, Settings.
- Make tabs: Notebook · Board · Swings. Channel tabs: Videos · Charts · Recap · By game.
- Nothing the owner wrote moves or is removed; no database or backend change.
- Every page still exists, and every old link lands in the right place, its `?v=` and other parameters kept.
- Tabs fit on one line on a phone (390px); nothing is wider than the screen.
- Copy: plain words, sentence case (CLAUDE.md).

## Review Focus

- `#/videos?v=<id>` (in old bookmarks, the check-in, toasts): opens that video's details under Channel. Pinned in Task 1's redirect test.
- `#/stats/funnel`: lands on By game with the Shorts-to-long fold open. Pinned in Task 1's test (`/channel/games?open=funnel`) and Task 4's browser check.
- `#/ideas/planner`: lands on the Board in "By date". Pinned in Task 1's test (`/ideas/board?view=date`).
- A query already on the old link plus one the redirect adds (`#/stats/funnel?x=1`): both kept. Pinned in Task 1's test.
- The phone bar marks the right place: Channel on every `/channel/...` page, More on Research, Playbook, Goals, Comments and Settings. Checked in Task 5's browser run.

---

### Task 1: Sections and old addresses

**Files:**
- Create: `src/lib/sections.ts`
- Modify: `src/App.tsx`, `src/pages/Growth.tsx` (drop `STATS_TABS`, `VIDEO_TABS`, `IDEA_TABS`; keep `Tabs` and `PLAYBOOK_TABS` moves to sections), `src/pages/Overview.tsx`, `src/pages/Videos.tsx`, `src/pages/Ideas.tsx`, and every `#/videos`, `#/stats`, `#/videos/tests`, `#/ideas/planner` link (list from `grep -rn '#/videos\|#/stats\|#/ideas/planner' src`)
- Test: `tests/lib.test.ts`

**Interfaces:**
- Produces: `NAV: { path: string; label: string; icon: string }[]` (Today `/`, Make `/ideas`, Channel `/channel`, Research, Playbook, Goals, Comments, Settings), `DOCK = 3`, `MAKE_TABS`, `CHANNEL_TABS` (`""` Videos, `charts`, `recap`, `games`), `PLAYBOOK_TABS`, and `redirectFor(section: string, sub: string, query: URLSearchParams): string | null` returning the new path with every query parameter kept.

- [ ] **Step 1: Write the failing test** `describe("Sections: old addresses land in the right place")`:
  - `redirectFor("videos", "", q("v=abc"))` → `"/channel?v=abc"`
  - `redirectFor("videos", "tests", q(""))` → `"/channel/tests"`
  - `redirectFor("stats", "", q(""))` → `"/channel/charts"`; `("stats","recap")` → `"/channel/recap"`; `("stats","games")` → `"/channel/games"`
  - `redirectFor("stats", "funnel", q("x=1"))` → `"/channel/games?x=1&open=funnel"`
  - `redirectFor("ideas", "planner", q(""))` → `"/ideas/board?view=date"`
  - older moves still hold: `("recap","")` → `"/channel/recap"`, `("notes","")` → `"/playbook/lines"`, `("ideas","notebook")` → `"/ideas"`, `("ideas","templates")` → `"/playbook"`
  - `redirectFor("ideas", "", q("edit=1"))`, `("channel","games")`, `("ideas","suggested")`, `("ideas","editor")` → `null`
  - `NAV.slice(0, DOCK).map(n => n.label)` equals `["Today", "Make", "Channel"]`; `NAV.slice(DOCK)` labels equal `["Research", "Playbook", "Goals", "Comments", "Settings"]`
- [ ] **Step 2: Run** `npx vitest run tests/lib.test.ts -t "old addresses"`: FAIL, module not found.
- [ ] **Step 3: Implement `src/lib/sections.ts`** (a `MOVED` table keyed `section` or `section/sub`; targets may carry their own query, merged after the old one).
- [ ] **Step 4: Wire `App.tsx`:** rail and More from `NAV`/`DOCK`; `redirectFor` replaces `MOVED` (navigate with replace); routes: `/` Today (Overview home, heading "Today"), `/ideas` (Notebook, Make tabs, heading "Make"), `/ideas/board`, `/ideas/swings`, `/ideas/suggested` and `/ideas/editor` (Make tabs, Board current for suggested, none for editor), `/channel` (Videos), `/channel/charts` (Overview stats), `/channel/recap`, `/channel/games`, `/channel/tests` (Channel tabs, none current for tests; heading "Channel"). Update links in the files above to the new paths; video details close to `/channel`.
- [ ] **Step 5: Run** `npx vitest run tests/lib.test.ts && npm run typecheck`: PASS.
- [ ] **Step 6: Commit** `git commit -m "Four places: Today, Make, Channel, More"`.

### Task 2: The Board: By date, and new ideas from Claude

**Files:** Modify `src/pages/Ideas.tsx`, `src/pages/Suggested.tsx`

**Interfaces:** Consumes `MAKE_TABS` (Task 1), `Planner` (`Growth.tsx`), `useSuggestions` and `splitByBatch` (`src/lib/suggestions.ts`).

- [ ] **Step 1:** The grouping `Segmented` becomes a `<select aria-label="Group ideas by">` with `By game (N)`, `By stage (N)`, `By date`; `view` type `"game" | "stage" | "date"`, remembered as now (`yt-ideas-view`); `?view=date` in the route sets it. In "date" the format, whose and order selects hide and `<Planner />` shows in place of the list.
- [ ] **Step 2:** Under Making now, when suggestions wait: one link row to `#/ideas/suggested`, "New from Claude" with `"<fresh> new ideas"` (fresh from `splitByBatch`), or `"<all> waiting"` when none are fresh.
- [ ] **Step 3:** Suggested page: a "‹ Back to the board" link above its content.
- [ ] **Step 4: Run** `npm run typecheck`: PASS. **Commit** `"Board: By date and new ideas from Claude"`.

### Task 3: Today shows one video

**Files:** Modify `src/pages/MakingNow.tsx`

- [ ] **Step 1:** With `where === "home"`, the first video of `makingOrder` keeps its full card; the rest go under a `Fold` titled `Other videos` with summary `"<n> more"`, each as the compact card the Board uses. The Board is unchanged.
- [ ] **Step 2: Run** `npm run typecheck`: PASS. **Commit** `"Today: the video due soonest, the rest folded"`.

### Task 4: Channel: Shorts to long in By game, tests in each video

**Files:** Modify `src/App.tsx` (By game route), `src/pages/Growth.tsx`, `src/pages/Videos.tsx`

**Interfaces:** Produces `VideoTests({ video }: { video: Video })` in `Growth.tsx`.

- [ ] **Step 1:** `/channel/games` renders `<Games />` then `<Fold title="Shorts to long" summary="Views your Shorts sent on to your long videos" open={query open === "funnel"}><Funnel /></Fold>`.
- [ ] **Step 2:** `VideoTests`: a `Fold` "Title and thumbnail tests" (summary `"<n> running"` or `"None yet"`) listing this video's tests (kind, what, dates or verdict, Edit), changes noticed on it with "Track as a test", a "Test a new title or thumbnail" button opening `TestEditor` with `video_id` set, and a "See all tests" link to `#/channel/tests`. Replace the "Tests" button in `VideoDetail` with it.
- [ ] **Step 3:** Charts tiles: Recap, By game, Shorts to long (`#/channel/games?open=funnel`), Tests (`#/channel/tests`), Planner (`#/ideas/board?view=date`).
- [ ] **Step 4: Run** `npm run typecheck && npm test`: PASS. **Commit** `"Channel: Shorts to long under By game, tests on each video"`.

### Task 5: Check it, write it down, ship it

**Files:** Modify `CLAUDE.md` (Sections rule, the notebook and swings paths, Videos and Stats mentions, Making now on Today)

- [ ] **Step 1:** `npx tsx dev/reset-db.ts yttest && npm test && npm run typecheck && npm run build`: all pass.
- [ ] **Step 2:** Local browser at 390px, light and dark, typing key by key: the phone bar reads Today · Make · Channel · More and marks the right place on every section; Make and Channel tabs on one line; `#/videos?v=<id>`, `#/stats/funnel`, `#/ideas/planner` land as in Task 1; the Board's By date shows the planner; "New from Claude" opens Suggested and back; Today shows one video and "Other videos"; a video's tests fold opens the test editor with the video picked; nothing wider than the screen; no page errors.
- [ ] **Step 3:** Update `CLAUDE.md`; commit; push.
- [ ] **Step 4:** Ship the site only (no database or backend change): Vercel production deployment of the pushed commit, wait until the live site serves the new script, read-only phone check with a minted code, switch it off after.
