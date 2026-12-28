# Working on the YouTube Dashboard

This repo is a private dashboard for one YouTube channel (TheRealZay2K,
channel id `UChsuiSVwIF3O23DdjL907jg`). The owner uses it to track stats, plan
long-form and Shorts ideas, and research what works elsewhere on YouTube. They
want Claude to already know their numbers when they ask a question.

The owner is a creator, not a developer. Write to them in plain language, give
answers from the data, and keep technical detail out unless they ask.

## Answering questions about the channel

Everything lives in the Supabase project **zay-apps** (ref
`nivsnjvrsqekyocvtema`), in tables prefixed `yt_`. The project is shared with
other apps (`pa_*`, `households`...): never touch anything without the `yt_`
prefix.

Start with the one-call briefing, then query deeper only if needed:

```sql
select public.yt_claude_context();
```

It returns the channel, the last 28 days against the 28 before, the split by
format, recent and top uploads, 28-day breakdowns, the ideas board, saved
research and the last sync. Every table and view has a comment explaining it;
`list_tables` shows them. The ones you will use most:

| Table or view | What it holds |
|---|---|
| `yt_v_videos` | One row per upload with derived numbers: `views_per_day`, `vs_typical` (views against the 20 uploads before it in the same format; this is the channel's own outlier score), `search_pct`, `recommended_pct`, `discovery`. Prefer this over `yt_videos`. |
| `yt_analytics_daily` | Channel-wide Studio numbers per day: views, engaged views, minutes watched, subscribers gained and lost. |
| `yt_content_type_daily` | The same per day and format (`short`, `long`, `live`). |
| `yt_video_analytics_daily` | Day-by-day numbers for uploads in their first weeks. |
| `yt_reports` | Latest 28-day breakdowns as JSON: traffic sources, countries, age and gender, devices, top videos. |
| `yt_v_my_formats` | Usual views and upload pace per format. |
| `yt_v_ideas` | The ideas board (ideas in the bin, and suggestions still waiting on the Suggested page, are left out). |
| `yt_research_videos`, `yt_keywords`, `yt_research_channels`, `yt_research_runs` | Outliers found, phrases scored, channels seen (the ones with `watched` are the creators the owner follows on Creators: `creator_game` null = a variety creator, else the game they are followed for), and every research run with what it returned. |
| `yt_creator_videos` | The AI's reading of the videos a followed creator's page shows (their newest 10 per format and every hit): `game` and `idea` (a few words, no game name). Written only by the sync. |
| `yt_sync_runs` | Sync history. Check the newest row before trusting freshness. |
| `yt_goals`, `yt_tests`, `yt_video_changes` | The owner's goals (each with a `plan`: steps as checkboxes), their title and thumbnail tests (what they changed, what they expected, how it went), and every title or thumbnail change the sync noticed. |
| `yt_video_reach_daily`, `yt_v_video_reach` | Impressions and click-through rate per video, per day and over the newest 28 days. From YouTube's bulk reach report, a day or two behind; empty until the YouTube Reporting API is on in Google Cloud. |
| `yt_video_pulse` | The live public view count of each upload, noted about once an hour in its first 3 days. With `yt_videos.published_at` it gives views by hours since publishing: the first 48 hours tracker. Only exists for uploads after 2026-11-17; older uploads are compared through their first days in `yt_video_analytics_daily`. |
| `yt_templates` | The owner's own templates: what a title, a thumbnail or an intro of theirs should have, plus `other` ones (storytelling, retention, Shorts, their checklists) (`kind`, `name`, `body`, usually one point per line). `active` ones are used: ideas are checked against the title, thumbnail and intro ones (the AI's reading is kept in `yt_ideas.template_check`), and the AI helpers follow all of them. Follow these when you suggest titles, thumbnails, openings or scripts. |
| `yt_idea_refs` | Thumbnail references kept with an idea: other people's videos (`video_id`, with title, channel, views and `outlier_score` copied in), or a screenshot the owner added (no `video_id`; `image` and `image_small` hold it as JPEG data, framed to the thumbnail in the browser by `src/lib/pictures.ts`), and the owner's `note` on what to take from each. A video's picture is `https://i.ytimg.com/vi/<video_id>/mqdefault.jpg`. Lists never select the two image columns: read one row's picture at a time. |
| `yt_notes` | Lines the owner wants to remember (from a podcast, a video, anywhere): `text`, `source`, `source_url`, `topic`. `on_front` ones show on the front page. |
| `yt_comments` | Recent comments with the AI's reading: `sentiment`, `theme`, `is_question`. `pinned` ones sit on the front page. |
| `yt_idea_thumbs` | The owner's own thumbnails for an idea, one row per version to compare (`image`, `image_small` as JPEG data, framed in the browser; lists never select them), each with its two-way `score`. |
| `yt_scripts` | Scripts the owner wrote for past videos (`title`, `topic`, `body`, `source_url`, and `video_id`: the upload it was for, which the owner picks on My scripts, so how that video did counts in their track record): their intros, the beats they hand their editor with directions in brackets, and voiceover written against the cut. Playbook → My scripts. The script starter reads the two closest (same game first) to write in their voice. |
| `yt_editor_notes` | Notes for the owner's editor, read from markers they export from Premiere Pro, kept per video idea (`idea_id`, `name` = which cut, `markers` = `{at, end, name, note, type}`). Idea editor → For my editor, and Ideas → For my editor. |
| `yt_editor_docs` | The Google Doc each video's notes for the editor went into (`idea_id`, `doc_id`, `doc_url`, `pushed_at`). Written only by the server. |
| `yt_swings` | Daily idea swings done (`day` = the owner's own date, `kind` = full, segment, short or upgrade, `idea_id` = the idea it wrote or upgraded, `levers` ticked on an upgrade, and on an upgrade `before_title` and `before_topic`: the title and game before, when they changed). Ideas a swing wrote have `source = 'swing'`. |
| `yt_drafts` | Claude's drafts, kept apart from the owner's own writing: what the script starter, the intro maker (three intros in `meta.intros`), the title helper, "Draft a plan", a kept suggestion or Claude (through the connector) wrote for an idea (`idea_id`) or a goal (`goal_id`). `part` = `hook`, `concept`, `outline`, `titles` (one per line), `thumbnail`, `notes` or `plan`; `made_by` says which helper; the newest of each part is shown. The idea's or goal's own fields hold only what the owner wrote or took. |
| `yt_rhythm` | The owner's upload rhythm: one target per format (`long`, `short`, `live`), "post at least every `every_days` days". `active = false` switches one off. Today shows the days since the last upload of that format against it. |

`yt_v_videos` also carries `topic` (the game), `estimated_revenue`, `feeders`
(which videos sent viewers to a long video) and `engaged_views` (lifetime, from
YouTube Studio: views without the people who scrolled past in the first moment;
the video's details show it under its views as "N% of views", `engagedShare` in
`src/lib/stats.ts`). The owner may call these "verified views". `yt_research_videos.explanation`
holds the AI's plain-English notes on an outlier.

Things to keep in mind when reading the numbers:

- YouTube's analytics trail by two to three days. "Last 28 days" ends at the
  newest day that has data, not today.
- Since 2026-08-27 YouTube counts a view from the first frame, which raised
  view counts (about 1.7 to 1.9 times on long-form). Compare `engaged_views`
  across that date, not `views`.
- `avg_view_pct` can exceed 100 on Shorts because they loop.
- Until YouTube is connected the tables hold a partial snapshot (the newest
  uploads and the all-time top videos). `vs_typical` and "usual views" are not
  meaningful on a partial library; say so rather than quote them.
- Keyword scores are estimates from the videos that rank today, not search
  volumes. Say "estimate" when you quote one.
- An outlier has to have reached a real audience, not only beaten its
  channel's usual: at least 10,000 views on long-form and 100,000 on Shorts
  (`MIN_OUTLIER_VIEWS`, `isBreakout` in `scoring.ts`). The owner aims at
  50,000 views, and a tiny channel's 7x on 504 views was "a horrible
  starting point". Breakouts, idea check examples and scores, thumbnail
  references, the suggestion and script helpers and the Outliers search all
  use the floor. Never offer a video under it as a reference or a model.

Do not spend the owner's vidIQ credits unless they ask you to. The research
tools here exist so that is not needed. The dashboard's own YouTube lookups are
free and the owner has said to use them whenever a score needs them.

## Changing things for the owner

- **Add or edit an idea**: insert into or update `public.yt_ideas`
  (`source = 'claude'`). Fields: `title`, `format` (`long` | `short`),
  `status` (`idea` > `scripting` > `filming` > `editing` > `scheduled` >
  `published`), `discovery` (`recommended` | `search`), `target_keyword`,
  `hook`, `concept`, `outline`, `thumbnail_concept`, `title_options`,
  `priority` (1 high to 3 low), `target_date`, `notes`, and `topic`: the
  game the idea sits under, spelled like `yt_videos.topic` ("Elden Ring").
  Always set it; the board groups by it.
  The owner writes an idea most days, so a new idea is only an idea and sits
  under its game. Set `picked_at = now()` only when they say they have
  decided to make it: that puts it on the production board (the Board's By stage),
  where `status` says how far along it is (`idea` = picked, not started).
  Never set `status` past `idea` without `picked_at`.
  **Anything you write for an idea goes in `yt_drafts`, not in the idea.**
  A hook, what happens, an outline, a thumbnail idea, other titles or notes
  that you wrote are inserted as Claude's drafts (`idea_id`, `part`, `body`,
  `made_by = 'claude'`); the idea gets only its title, game, format and the
  rest. The owner builds their own from pieces of what you write ("I'm not
  going to take your actual intro. I'm going to nitpick and take pieces from
  it and then build my own"), and your text stacked on theirs was confusing.
  Write into the idea's own fields only words the owner gave you to save.
  Rows with `in_suggested = true` are suggestions the dashboard wrote that
  wait on the Suggested page; they are not the owner's ideas until kept
  (`in_suggested = false`). `suggestion` says why each was suggested.
- **Save a template for them**: insert into `public.yt_templates` (`kind`:
  `title` | `thumbnail` | `intro` | `other`, `name`, `body`).
- **Save a line for them**: insert into `public.yt_notes` (`text`, and
  where it came from in `source`). Bin with `trashed_at`.
- **Bullets and checkboxes**: the note-style fields (an idea's `concept`,
  `outline` and `notes`, a goal's `notes`, a test's `learned`, a line's
  `text`, a template's `body`) are plain text where a line starting with
  `- ` shows as a bullet and `- [ ] ` or `- [x] ` as a checkbox the owner
  can tick in the app. Write steps and checklists that way. Ticking only
  rewrites that marker (`src/lib/notes.ts`, `src/components/notes.tsx`).
  When a template goes to the AI the markers are taken off, so a tick is
  never read as "this point is met".
- **Line by line, always.** Anything written for the owner (templates,
  hooks, what happens, outlines, scripts, plans, idea challenges) goes one
  short thought per line, never a paragraph, with shot directions in
  [square brackets] on their own lines: their words, it is "a lot easier to
  digest". The backend enforces it on everything the AI writes
  (`lineByLine` and `sentences` in `growth.ts`; script beats put each
  sentence under the beat as a sub-bullet), and the connector is told to.
- **Never hard-remove rows.** To bin an idea set `trashed_at = now()`. Browsers
  are switched off with `revoked_at`, codes with `used_at`.
- **Never write the stats tables by hand.** They belong to the sync.
- **Add a goal or a test**: insert into `public.yt_goals` (`kind`:
  `subscribers` | `video_views` | `personal`, with `target`, `start_value`,
  `video_id`; a `video_views` goal with no `video_id` is met by any video of
  its `format`: `short` | `long` | `live`; `notes` = why it matters; `plan` =
  the steps to get there as `- [ ] ` checkboxes under plain heading lines.
  Every goal should have a plan, the owner's words: write one with it) or `public.yt_tests` (`video_id`, `kind`, `what`, `why`,
  `started_on`). Bin either with `trashed_at`.
- **Let a new device in**: `select public.yt_create_access_code('note');`
  returns a one-time code that works for 24 hours (up to 7 days with a second
  argument). Give the code to the owner in the chat.
- **Run research for them**: call the deployed function's `/research` route
  from the app, or read what earlier runs found in `yt_research_runs`.

## How it is built

- `src/`: Vite + React + TypeScript. Reads go straight to Supabase with the
  publishable key; row level security lets only owners in.
- `supabase/migrations/`: twenty-nine files, all `yt_` objects. No statement in them
  removes a table, a column or a row (017 only lets `yt_idea_refs.video_id` be
  empty, for screenshots).
- `supabase/functions/yt-api/`: one edge function, deployed with JWT
  verification off because it checks callers itself. Routes: `/auth/setup`,
  `/auth/start`, `/auth/callback`, `/auth/finish`, `/auth/disconnect`, `/sync`,
  `/sync/extras`, `/sync/pulse`, `/research`, `/ai/setup`, `/ai/titles`,
  `/ai/check`, `/ai/import`, `/ai/script`, `/ai/intros`, `/ai/plan`, `/ai/score`, `/ai/intro`, `/editor/doc`, `/ideas/check`, `/ideas/suggest`,
  `/mcp/setup`, `/mcp/<secret>`, `/health`. `/sync/pulse` runs every hour (cron job `yt-pulse`, scheduler
  secret only): it spots a new upload and starts a sync, or notes the live
  view counts of uploads in their first 3 days; two lookups each time. A sync does the quick
  work, then has the database call `/sync/extras` (scheduler secret only) for
  the slow work: the AI naming games and reading comments, and what feeds the
  long videos. Extras work for under a minute and ask for another turn while
  anything is left, so no request runs out of time; their results are added
  to the same `yt_sync_runs` row under `games`, `comments_read`, `feeders`. Google sign-in only lets a browser in when the same
  browser that started it comes back with the secret it kept (`/auth/finish`);
  do not weaken that. `index.ts` is the only Deno-specific file (eleven files in the folder); the rest take their
  database client, `fetch` and clock as arguments so tests can replace them.
  Supabase stops accepting the older `anon` key at the end of 2026, so the app
  sends the publishable key from `.env` and `index.ts` reads the function's
  `SUPABASE_PUBLISHABLE_KEYS`; do not go back to `SUPABASE_ANON_KEY`.
- The AI helper (`growth.ts`, called through `deps.claude` in `index.ts`) uses
  the owner's own Claude API key from `yt_private` and the official SDK. It
  describes outliers, sorts comments into themes and names the game each
  video is about. It reads text, and looks at pictures only to score a thumbnail the owner
  added (with their past thumbnails and breakout ones beside it, `pieces.ts`). It never
  sees video, and the screens say so.
  Earnings and comments each need an optional Google permission, recorded in
  `google_scopes`; the sync skips what was not granted.
- Claude's connector (`mcp.ts`) is a Model Context Protocol server at
  `/mcp/<secret>`, for the owner's Claude app: it reads the briefing and
  adds or edits ideas, lines and templates. A hook, what happens, outline,
  thumbnail idea, other titles or notes it is given go to Claude's drafts
  (`yt_drafts`, `made_by = 'claude'`) unless the call says `owners_words`:
  the owner's own words, given to Claude to save. The secret is made in Settings,
  shown once and stored only as a hash (`mcp_token_hash` in `yt_private`).
  Whoever holds the address can use the tools, so keep them to reading the
  briefing and writing the owner's own notes: nothing that removes a row,
  touches the stats, or returns anything from `yt_private`.
- Idea scores (`src/lib/ideaScore.ts`) are worked out in the browser, not
  stored: "Your history" (the game's track record in that format, which
  kinds of title have beaten the owner's usual, a hint from the other
  format, momentum) and "Recommended" (how this exact video did for the
  channels that made it, the game as a whole, the share of views YouTube's
  recommendations brought, the title). A part with too little evidence is
  left out and said so; under half the evidence gives no number. They are
  estimates: say so.
  The biggest part of "Recommended" is the check on the idea itself
  (`coverIdeas` in `research.ts`): one YouTube search for the idea
  ("Elden Ring using only summons"), the results sorted into the same idea,
  the same kind of video, or neither (by the AI when its key is set, else
  by the idea's own words), and the ones that count set against their own
  channel's usual. It is stored as a `yt_research_runs` row of kind
  `outliers` with `params.mode = 'idea'` and `params.idea_id`; `summary`
  holds `same` and `close` (`n`, `scored`, `broke_out`, `median`, `newest`,
  `small`: only videos over the views floor are scored and counted, `small`
  says how many were left out) and a few `examples`, all over the floor
  (`min_views`). Checks stored before the floor are summed up again from
  their `results` at the start of the next pass (`resummariseChecks`), with
  no new lookups. A check lasts 30 days or until the idea's title or
  game changes, costs about 100 to 130 lookups, and identical ideas share
  one. To tell the owner how an idea looks, read that row. A search on the
  game alone cannot tell two ideas on the same game apart: it is only a
  small part of the score.
  The owner never has to search for a score to work: when a game with open
  ideas has no breakout search newer than 14 days, the dashboard runs one
  itself (`coverGames` in `research.ts`; the Board asks for it through
  `/research` action `cover`, and `/sync/extras` does two more after each
  sync), and every idea filed under a game gets its own check the same way
  (`/sync/extras` does up to four a turn; opening the Board starts a
  pass through `/ideas/check`). These spend the day's free lookups like any
  search, up to the same ceiling, and are stored with `params.auto = true`.
- Suggested ideas (Make → Board → "New from Claude", `#/ideas/suggested`; `ideas.ts`, `src/pages/Suggested.tsx`):
  the dashboard writes ideas itself, as idea rows with `in_suggested = true`,
  so each gets the same YouTube check and scores as any idea before the
  owner sees it. A batch of 10 (8 long-form, 2 Shorts) comes every 7 days
  and whenever the owner taps Give me more; follow-ups (3) come when an
  upload beats its usual by 2x or more (the next part of a series first,
  then the same challenge on another of their games). The hourly pulse
  sees what is due and has the database call `/ideas/suggest` with the
  scheduler secret. The AI is given the owner's winners and flops, what is
  breaking out in their games and on other games, Shorts that did well,
  comment requests, their title templates, everything they already have or
  made, and the suggestions they kept and turned down. **Titles matter most
  to the owner**: a title must name the game and state the challenge
  plainly; `titleProblems` in `ideas.ts` throws out vague, shouting (two or
  more words in capitals; one for emphasis, like "EVERY", is the owner's
  style) or hype titles whatever the AI wrote, falling back to a clear alternative, and
  `isRepeat` drops the same video however it is worded (titles that differ
  in a number, like "Act 2" and "Act 3", are different videos). Keep sends
  one to the board with the title the owner picked, and moves the rest of
  what the AI wrote (the pitch, the other titles) to Claude's drafts, so
  their own boxes start empty (`keepSuggestion` in `src/lib/api.ts`); Not for me bins it and rules out only that video (the
  AI is told not to read it as that kind of challenge, title or format failing);
  ones left alone for 21 days are retired (`suggestion.expired`), which does
  not count as turned down. The tab shows only the newest batch on top (with
  follow-ups from the day before it or since) and folds every earlier batch,
  even one from minutes before, into "Earlier suggestions"
  (`src/lib/suggestions.ts`): after Give me more the owner sees just what
  was written, and never has to turn ideas down just to clear them.
- The owner's rules are a guide, not a law (their words: "there is always an
  exception to the rule"). Every AI helper gets their active templates and
  lines to remember with `OWN_RULES` (`growth.ts`): follow them by default,
  but where the evidence of what is working says otherwise, go with the
  evidence and say so. Do the same when you advise them. Titles carry the
  emotions they spark (curiosity, desire, fear: the owner colour-codes titles
  that way), and the title box in the editor counts against the length their
  own title template gives (`lengthRule` in `src/lib/emotions.ts`).
- Goals carry a plan (`yt_goals.plan`): steps the owner ticks off, counted by
  `planStatus` in `src/lib/growth.ts`. A goal row shows "Next step" and how
  many steps are done (on Today only that line, never the whole plan); a goal
  of their own, with no number to reach, shows its steps as its progress bar.
  "Draft a plan" in the goal editor (`/ai/plan`, `draftGoalPlan` in
  `growth.ts`) writes a plan from the channel's numbers, one kind of video
  at a time, with the owner's templates and lines, and says in one sentence
  how realistic the goal is. It is kept as Claude's plan under the owner's
  plan box, never in it; they tap the steps they want.
- The script starter (Script fold in the idea editor; `/ai/script`) drafts
  a hook, what happens and timed beats with a shots checklist, from the
  idea, the owner's intro templates, the idea's YouTube check, their best
  titles, their lines to remember, and the two closest of their own past
  scripts (`pastScripts` in `ideas.ts`: same game first, then newest; the
  opening and the ending of each), so the draft takes their voice and habits:
  short spoken lines, a viewer's doubt in quotes answered straight after,
  callbacks, named threats, and directions for the editor in brackets. The
  draft never goes into the owner's boxes: it is kept as Claude's draft
  under each one (the hook's on the notebook's Intro page). Once the idea has cuts
  brought in from Premiere (`cutNotes` in `ideas.ts`), the button reads
  "Draft from Cut N": the beats follow the newest cut's own timeline, every
  note left on it becomes a direction for the editor or the voiceover for
  that stretch, and earlier cuts count only where the newest repeats them.
- Claude's intro maker (the notebook's Intro page, and beside the script
  starter in the idea editor; `/ai/intros`, `draftIntros` in `ideas.ts`,
  `src/pages/IntroMaker.tsx`): "Write 3 intros" writes three intros that
  open different ways (on the stakes, a question, the ending...), each
  following the intro formula (premise, problem, plug, payoff, emotions on
  each line, specific hooks, what is shown), in the voice of the openings
  of the owner's two closest past scripts. It reads the idea, its other
  titles and thumbnail idea, the owner's intro and other templates and
  lines, what their last intro score found weak (`intro_check`), and the
  breakouts on the same idea from its YouTube check. Each intro comes back
  line by line, a [direction] on its own line before what is said. They
  are kept as one Claude's draft of the hook (`made_by = 'intro maker'`),
  shown under the Hook box one intro at a time (the first open, the others
  folded to how they open, each with its emotions and why), with a line
  to tap or "Add this intro to mine". The owner asked for it "like how we
  have the title and script creator".
- Piece scores (`/ai/score`, `pieces.ts`; `src/pages/PieceScore.tsx`,
  `PieceScores.tsx`, `IntroScore.tsx`, `MyThumbnails.tsx`): a title (with the
  other titles, all at once), the intro, the script (hook, what happens and
  outline together) and the owner's own thumbnails are each scored two
  ways, like ideas: "Your history" (their own templates, and how their past
  titles, thumbnails and scripts did) and "Recommended" (next to the videos
  that broke out on the same idea, from its YouTube check, and in its game,
  only over the views floor, plus how a new viewer would react). The parts
  and what each is worth are `PIECE_PARTS` in `scoring.ts`; the AI scores
  each part 0 to 100 and `pieceSide` adds them up. A part with nothing to go
  on (no templates of that kind, no past script tied to its video, no idea
  check, no breakout pictures) is left out and says how to fix it, and a
  side with under half its evidence shows no number. The intro's "Your
  history" includes the intro formula: premise 20, problem 20, plug 5,
  payoff 15, emotions 20 (curiosity, desire or fear on each spoken line,
  like their titles: "just like a title it should hook with emotions"),
  hooks 10 and show it 10 (`INTRO_PARTS`), spoken lines numbered without the
  [directions] (`introLayout`). For thumbnails the AI is shown the owner's
  picture, up to 6 of their past thumbnails (best and weakest) and up to 5
  breakout ones from YouTube; any that will not load is left out. For
  intros and scripts it cannot see other people's videos, so "Recommended"
  there is its judgement against what the breakouts promised; say so. Each
  reading says what is missing, what could be better, and offers things to
  try (titles can be kept as options; nothing is rewritten for the owner).
  Readings are kept in `yt_ideas.title_check`, `intro_check`,
  `script_check` and `yt_idea_thumbs.score`, with `textKey` of what was
  scored so the editor says when it changed since. When the owner asks you
  to rate a title, intro, script or thumbnail, use the same parts and
  weights, and say they are estimates.
- The notebook (Make, the first tab at `#/ideas`; the board moved to
  `#/ideas/board`, and `#/ideas/notebook` still lands here;
  `src/pages/Notebook.tsx`, `src/lib/notebook.ts`): everything the owner
  wrote, one page at a time on a sheet of paper (a margin line and punched
  holes, light and dark): the videos being made, then each game as a chapter
  in the board's order, then their lines to remember, a page per heading
  when a note is written in parts (`notePages`). **Keep it plain.** The
  first version used a handwriting font and ruled the whole page; the owner
  found the font hard to read ("especially in large text"), headings ran
  into the text under them, and asked for it not to be "super fancy". So it
  is all in the app's own font, and ruled lines sit only under the owner's
  own writing (`.nb-lines`), where every line of text is exactly one rule
  tall (30px), so text never crosses a line. Never bring back a decorative
  font, rotation, or rules behind cards and controls.
  Top to bottom: where you are ("Making now · Video 2 of 4") with the
  Contents button, the video's title, then a tab per page that stays at the
  top of the screen while the page scrolls, then the sheet, then buttons
  named for the page they turn to ("‹ Intro", "For my editor ›") and
  "Previous video" / "Next video". Each video's pages, in the order it is
  made (`videoPages`): Plan, Title, Intro (the hook and its score), Script
  (script starter, what happens, outline, script score), For my editor,
  Thumbnail (long-form only) and Notes; a phone shortens two tab names
  (`TAB_NAMES`). A tab shows a tick when its page's steps are done and a
  dot when the next step is on it. The Plan page comes first: stage and
  date, one "Next step" box with its button, and every step in order under
  Decide, Write it, Film it, Edit it and Post it (`planSteps` in
  `src/lib/nextStep.ts`). Steps tick themselves from what is written and
  added, never by hand; one the video moved past is "skipped", not done;
  the order inside each part matches `nextStep`, so the plan and Making now
  agree. Tapping any part of a page (or its Write or Edit button) opens a
  box as tall as the writing, which saves as they type (`PaperText`), and
  Done closes it; boxes tick and save without opening it; turning the page
  saves what was just typed and never asks. Swipe or the arrow keys turn the page too (back from a video's
  first page goes to the start of the one before). Contents is a side
  panel (full screen on a phone): each chapter opens to its videos, a box
  finds one by any of its words (`tocMatches`), and New idea is at the
  bottom. A single line is named by its first words there (`noteName`),
  since several lines share a source. It reopens on the page they left
  (kept by its key, in this browser). Links in
  (`#/ideas?edit=<id>&open=<place>`, from Making now, the planner, Find,
  swings) open that video on its step's page (`pageOfPlace`); a published
  idea opens in the editor instead. New idea, and an idea started in
  Research, open the idea editor, then turn to the new idea's plan. "Open
  the full editor" keeps priority, made for, search phrase, the upload link
  and the bin. The owner asked for "everything its own piece of paper" and
  "my plan for each video at the beginning".
- Daily idea swings (Make → Swings; `src/pages/Swings.tsx`,
  `src/lib/swings.ts`): the owner's 15-minute routine, read from their own
  active template with "swing" in its name (`parseSwings`: each heading's
  minutes and points, and the score levers), so what they change there the
  app follows. It is a run of small cards, never one long form (the owner
  found that "clunky" and asked for "fill in the box ... and then it swipes
  me to the next thing ... a little timer"): a Start card, then each swing
  as three cards with one box each, step dots, and a timer ring that starts
  the first time the swing is shown (`timeLeft`; amber near the end; time's
  up only nudges, never stops a save). Next, Enter or a swipe slides to the
  next card, Back or a swipe back returns. Full game, segmented and Short
  swings ask for the title (with the template's formula and example under
  it, `swingHint`), then the game (tapping one slides on by itself), then
  the twist, "what makes it worse" or "what happened" (optional), and save a
  new idea under its game (`source = 'swing'`; a Short swing makes a Short).
  The upgrade swing shows one idea whose best score is in the 70s (plain
  ideas before ones being made, a different one each day, "Pick another
  idea" swaps it; `pickUpgrade`), then the levers as big cards, then the
  better title with the upgrade before and after right under it (the old
  title struck through, its game, and "Your history" moving as they type;
  "Recommended" says it waits for the new title's YouTube check). A title
  that names another of their games offers to move the idea there, and
  Change picks any game (the owner once turned a Poppy Playtime idea into a
  Valheim one and it stayed filed under Poppy Playtime). It keeps the old
  title in Other titles, and keeps what it changed on its own swing row
  (`levers`, `before_title`, `before_topic`: `upgradeChange`, read back by
  `upgradeOf`), never in the idea's notes, which are the owner's own words.
  Once saved, the before and after stays on screen until they tap Next (the
  owner asked that the upgrade "actually show what the upgraded swing looks
  like"); after the other swings, a big tick, then the next swing slides in
  by itself (`nextSwing`); the swing on screen stays put until then. Tapping
  a swing already done today shows what it made (an upgrade before and
  after) with "Write another" or "Upgrade another". Four
  bars on top show what is done and jump to any swing; after the fourth, an
  "All done" card lists what was written. What is half-typed and when each
  timer began are kept in that browser for the day, so leaving mid-swing
  loses nothing. Each swing done is a `yt_swings` row, so "2 of 4 today"
  and "days in a row" are the same on every device.
- Notes for the editor (idea editor → For my editor, the notebook's For my editor page, and `#/ideas/editor`;
  `src/pages/EditorNotes.tsx`, `src/lib/markers.ts`): the owner leaves
  markers with comments on a cut in Premiere, exports them (Markers panel,
  File, Export, Markers) and brings the file in on the video's idea. It is
  read in the browser (Premiere writes tab-separated UTF-16; comma-separated
  UTF-8 from other editors works too), kept in `yt_editor_notes`, and shown as
  a numbered list in time order: readable time ("1:05 to 1:20") with the
  exact timecode, the marker's name, and its note one sentence per line.
  Put in Google Docs (`/editor/doc`, `docs.ts`) makes one Google Doc per
  video in the owner's Drive with every cut in order, and rewrites that same
  doc on the next send, so the editor keeps one link (`yt_editor_docs`).
  It needs Google's optional `drive.file` permission (`DOCS_SCOPE`, asked
  for at sign-in; Settings → Google permissions → Turn on Google Docs asks
  again without disconnecting), which only reaches docs the dashboard made,
  and the Google Drive API switched on in the owner's Google Cloud project.
  Copy and Share give the same list as plain text.
  Cuts show in the order they were made (Cut 1 above Cut 2), the newest
  open, and the next one is brought in under the last.
- Creators (`#/creators`; `src/pages/Creators.tsx`, `src/pages/Creator.tsx`,
  `src/lib/creators.ts`): the owner's competition, to borrow what works,
  not to see who is bigger ("I don't want to just compare their numbers to
  my numbers ... their thumbnails ... their ideas ... what videos have they
  made recently", and not "jam packed"). Variety creators (play many games,
  the ones the owner most wants to be like) and game creators filed by game
  (`yt_research_channels.creator_game`), up to 50 (`MAX_CREATORS` in
  `scoring.ts`). The page opens on "Working right now" (at most 3 hits from
  the last 30 days, one format at a time), then one line per creator with
  their last 30 days against their usual (`monthVsUsual`: uploads 3 to 30
  days old, their main format). A creator's page: how they're doing (usual
  views per format, uploads in 30 days, "You usually get" only on a
  complete library, subscribers over time from `yt_research_channel_daily`),
  their hits (`creatorHits`: 2x their usual, over the views floor, last 180
  days; big thumbnails, the idea, "Make my version", which opens the idea
  editor with an empty title, the hit's game, the video as a thumbnail
  reference and its link: never their title in the owner's box), then their
  latest 10 uploads (weaker ones faded), and a closed Manage fold (group,
  update now, stop following). The sync refreshes 15 stale creators a run
  (every 6 hours, stale after 20), and its extras step `creator_videos`
  (`readCreatorVideos` in `growth.ts`) has the AI name the game and the
  idea of every shown video once (`creatorShownIds`), 120 a turn, only when
  the AI helper is on. Adding asks Variety or one game; finding works only
  while YouTube is connected. A typed game is saved in the spelling already
  in use (`snapGame`), so the board never gets a second section for it, and
  Follow on a Research → Outliers result files the creator under the game
  the search names (`searchedGame`), else Variety. The pages read the AI's
  notes only for the videos on screen (`creatorPageIds`).
- Thumbnail references (Research, Thumbnails tab; `src/pages/Thumbnails.tsx`)
  are long-form videos in `yt_research_videos` from the last year that did
  at least 3x their channel's usual with 10,000 views or more, split into the owner's games (open
  ideas plus what they posted in the last year) and everything else. They
  fill in by themselves: the game searches, every idea check (which keeps
  what it found there), and `coverOutside` in `research.ts`, which searches
  challenge formats on any game (`OUTSIDE_QUERIES`, each every 7 days, at
  most 3 a day; stored with `params.thumbs = true`). Those searches are
  limited to YouTube's Gaming category (`videoCategoryId=20`): broad words
  like "challenge run" otherwise return dance, fitness and drama videos.
  `yt_research_videos.category` keeps the category, and outside the
  owner's games only `category = '20'` is shown. A pasted link goes
  through `/research` action `video_lookup`. Shorts are left out on purpose.
- `public/about.html`, `privacy.html` and `terms.html`: plain public pages, there
  because Google keeps "Publish app" greyed out until the Branding page has a
  home page and a privacy policy on an authorized domain. While the Google app
  is in "Testing", only listed testers get in and each sign-in lasts seven days
  (that is what dropped YouTube on 2026-11-30). When the dashboard starts
  reading, keeping or sending something new, change the privacy page with it.
- `dev/`: a local stand-in for the hosted backend (`server.ts`), a made-up
  YouTube (`mock-youtube.ts`) and a database reset script.

## Rules for this repo

- **The repository is public.** Never commit the owner's stats, a database
  dump, a seed with real numbers, or any secret. The Supabase URL and the
  publishable key in `.env` are public by design.
- Google's client secret and refresh token live only in `yt_private`, which
  no browser can read. Never ask the owner to paste a secret into a chat; the
  Settings screen has a form for it.
- Write copy the way the app already does: plain words, sentence case, no
  jargon, errors that say what happened and what to do.
- **Shorts, long-form videos and streams are three separate worlds.** Their
  view counts are not comparable, so never rank, total, average or set a
  target across them: goals, By game, "best of the month" and the Videos
  list each work on one format at a time (`vs_typical` already does). The
  one allowed bridge is a hint, said as a hint: a Short that beat the other
  Shorts suggests the idea could carry a long video (`shortsWorthAVideo`).
  The same goes when answering the owner's questions from the data.
- **Sections** (`NAV`, `DOCK` and the tab lists in `src/lib/sections.ts`):
  Today (`#/`), Make (`#/ideas`: Notebook, Board, Swings), Channel
  (`#/channel`: Videos, Charts, Recap, By game), Creators (`#/creators`:
  Variety, By game; a creator's page at `#/creators/<channel id>`), then
  Research (outliers, thumbnails, search phrases), Playbook (templates,
  lines to remember, my scripts), Goals, Comments and Settings. A phone's
  bar shows Today, Make, Channel, Creators and More, which holds the rest.
  The owner gave Creators a tab of its own ("it's okay to give them their
  own tab"); Research → Channels moved into it. The owner asked for a
  revamp once the tabs piled up (the Ideas tabs wrapped onto two lines), so
  a page used now and then folds into the place it belongs instead of
  getting a tab: Claude's suggestions are one "New from Claude" line on the
  Board (`#/ideas/suggested`), the upload planner is the Board's "By date"
  grouping, Shorts to long is a fold under By game, a video's title and
  thumbnail tests sit in its details (the full list at `#/channel/tests`),
  and notes for the editor live on each video's notebook page
  (`#/ideas/editor` still opens). Every old address lands on its new page
  with its parameters kept (`redirectFor`: `#/videos?v=<id>` opens that
  video under Channel); a link that moves gets an entry there. Tabs fit on
  one line on a phone. Put a new page in the place it belongs; when it fits
  none of them, give it a section of its own. Never tuck it under whichever
  section is handy.
- **Everything the owner writes saves itself.** They kept typing, forgetting
  to hit Save, and finding it gone on another device; they asked for it to
  save "like a Google file does". Every box and editor (the notebook, the
  idea editor, goals, tests, lines, templates, scripts, the note on a
  thumbnail reference) saves a second after they stop typing, and at once
  when it closes, the page turns or the app goes to the background. The
  button is "Done", never "Save", there is no Cancel, and a small line
  says "Saving…", "Saved", what is still missing ("Give the idea a title to
  save it.") or "Not saved yet. Trying again…" (`SaveStatus`), with no toast.
  How it works: `Autosaver` in `src/lib/autosave.ts` (sends only the fields
  that changed, one save at a time, retries every 5 seconds), used through
  `useAutosave` and `useAutosaveForm` in `src/components/autosave.tsx`, with
  `savesTo` in `src/lib/api.ts` saying how a table saves. Every save goes out
  through one `Outbox` (`src/lib/outbox.ts`): each key typed is written to
  the device first (`yt-unsaved:` in localStorage) and taken off once it is
  saved. A save reads what the database holds before it writes. When another
  device changed the same box meanwhile, both versions are kept, line by line
  (`mergeText`, for the fields in `WRITING`); a title, a link or a name is
  one value, so the one just typed wins, and one left over from being offline
  gives way to a newer one and a toast says what theirs said. Never write one
  of these fields around the outbox: ticks, stages, dates and added lines use
  `useSaveNow`, which sends only what changed (sending the title along once
  put an old title back). A box opens on what still waits on the device, then
  brings in newer saved text when it opens and when the owner comes back to
  the app; the cursor stays where they are typing (`caretAfter`). A box opens
  with the cursor where the page was tapped (`placeOfTap`), else after the last
  word (`useCursor`). What could not be sent goes up when the app opens, the
  connection or the owner comes back, and every half minute.
  Two tabs of one browser are like two devices: each keeps its copies under its
  own name (`OpenTabs` in `src/lib/api.ts`, a browser lock held while the tab is
  open), they save one at a time, and what a closed tab left is taken over by
  the next one, except while a box is open on that row (`Outbox.adopt`). Never
  keep unsaved text under a name two tabs share: one wrote over the other's.
  Anything else on a page that writes into a box (Claude's titles) goes into the
  open box (`PaperText`'s `onOpen`), never around it. A title or a game is saved
  half typed but never searched for half typed: the board starts no YouTube
  lookup until the owner leaves the box and it is saved (`useNaming`).
  A new idea becomes a row once it has a title (a goal once it has a number
  or a name, a test once it has a video and what, a template or script once
  it has a name and a body), under an id chosen in the browser, so it is made
  once even when an answer is lost, and never from a filled-in form the owner
  did not touch. Until then it is kept on the device, and the next New of its
  kind opens on it. What Claude or a reference search brings back while it is
  being made is kept with it (read the id and the waiting list when the
  answer arrives, not when it was asked for). A title, a line, a template or
  a script is never saved empty and a half-typed link is held back: the line
  says why, and closing asks. Closing with no connection does not ask: a
  short message says it is kept on the device. A line written in parts keeps
  its pages as they were while its box is open (`openPart`), because a blank
  line typed in it would start a new part. A save updates the list on screen
  instead of fetching it again (they watch the Supabase quota); the list
  refreshes once on closing. Settings, the quick-add boxes and the swings
  keep their buttons. Give any new writing box the same.
- **Claude never writes in the owner's boxes.** Everything an AI helper or
  Claude writes for an idea or a goal (the script starter, the intro maker, the title helper,
  "Draft a plan", a kept suggestion's pitch and titles, the connector) is
  kept in `yt_drafts` and shown as "Claude's draft" in its own tinted,
  dashed block under the owner's box (`ClaudeDraft` and `DraftsProvider` in
  `src/components/drafts.tsx`, helpers in `src/lib/drafts.ts`). Each line
  is a button that adds it to the end of the owner's writing (into the open
  box when they are typing), "Add all to mine" takes the lot, lines already
  in theirs are ticked, and "Bin this draft" hides it. Claude's titles offer
  "Use as my title" and "Add to my titles". A new draft opens by itself;
  older ones fold under "Earlier drafts". The owner's words are never
  replaced, and scores, steps and checks read only what they wrote (the
  YouTube check falls back to Claude's hook and pitch while they have
  written none). On the board, suggestions they kept show "Claude's idea"
  and the "Whose ideas" dropdown splits mine from Claude's. The owner asked
  to "separate everything that is generated by you, and then have a
  category for stuff that's made by me". Score readings ("Lines to try",
  "Things to try") are Claude's too and stay inside the score.
- **Show what's next, fold the rest.** The owner has ADHD and said the app
  was "a bit much"; they asked it to "show me what's next". The first time
  Today opens each day it shows only the daily check-in (`src/pages/CheckIn.tsx`,
  `src/lib/checkin.ts`): first, when YouTube is not feeding the dashboard
  (the sign-in dropped, was never made, or no sync has worked for 36 hours),
  a red warning saying since when nothing has updated, with "Fix it in
  Settings" (`connectionWarning`; the owner missed a dropped sign-in for two
  weeks while it hid under "Start my day"); then a greeting and the date, a quote of the day, Today
  (the video due soonest with its next step and link, anything else due or
  late, the daily swings until done, uploads the owner's rhythm says are
  due), This week (dated videos and goals a line per day, or the next dated
  thing after the week) and Your channel (`weekNote` with `next: false`).
  The quote is one of the owner's own lines to remember (`quoteOfTheDay`: a
  part of one written in parts, to-do parts left out), the same all day on
  every device and every line once before any repeats; never invent or
  attribute a famous quote. "Start my day" folds it to one "Today's
  check-in" line for the rest of the day (remembered in that browser), and
  Today goes on as below. The owner asked for "a daily startup at the
  beginning of the day ... a daily check-in every day". Then Today is
  "Making now" (`src/pages/MakingNow.tsx`): the video in production (picked,
  not out yet) due soonest, with ONE next step (`nextStep` in
  `src/lib/nextStep.ts`: from its stage and what is written, the first
  unticked box on their own list when there is one) and one button ("Do it"
  opens the idea editor on that part, or "Move to <stage>"); the other
  videos being made wait under "Other videos (N)". Under it, one
  line for the daily idea swings until today's four are done, then one
  Find box (`src/pages/Find.tsx`: every word, across ideas, lines, templates,
  scripts and goals). Everything else (the new upload, follow-ups, the "This
  week" card, a saved line and a pinned comment, up to 2 goals, 3 latest
  uploads) sits in one closed "Everything else" fold, remembered per browser.
  Never say a thing twice, leave out a block with nothing in it, and put
  charts and breakdowns under Channel → Charts (`#/channel/charts`), not on Today. New
  things go behind a tap unless they are the next step.
- Keep screens short on a phone. Detail that is not needed every time goes
  in a `Fold` (`src/components/ui.tsx`): a closed heading with a one-line
  summary. The idea editor keeps title, game, format and "Am I making it?"
  open and folds scores, script, thumbnail, other titles, plan and notes;
  Settings folds every part. The idea editor of a video being made shows its
  next step under the stage, with "Go" opening that part (`Fold`'s
  `openSignal`). Score advice shows the one thing most missing and the
  biggest win, the rest under "Show N more"; Suggested shows the strongest 3
  of the newest batch first. The board opens on the "New from Claude" line
  (when suggestions wait), a compact Making now, then each game as one line
  until tapped (remembered per browser; adding an
  idea opens its game), and never makes the owner clear old ideas
  (`src/lib/ideaOrder.ts`): games keep their order (most ideas first), and
  an open game shows its 5 newest ideas, with older ones folded under "Show
  N older ideas". `sort_order` is when an idea joined the
  board; keeping a suggestion resets it to that moment. Filters are dropdowns, not rows of
  chips.
- On a wider screen the side panel (`Drawer`: the idea editor and every
  other editor) can be dragged wider by the bar on its left edge, or with
  the arrow keys; double-tap resets it. Its text grows with it (`drawerScale`
  in `src/components/ui.tsx`: 1x at 560px, up to 1.5x at 960px), and the
  width is remembered in that browser. A phone shows it full screen, at the
  usual size, with no bar.
- On a phone nothing may be wider than the screen, the idea editor
  included: it only ever moves up and down. Switches (`Segmented`) side by
  side in a `.field-row` go one under the other on a phone. Every text box
  is 16px on a touch screen, because an iPhone zooms into a smaller one when
  it is tapped. Pulling down at the top of any page reloads the app
  (`src/components/pull.tsx`); the browser's own pull is switched off so
  there is only one, and a pull inside the editor or a box does nothing.
- Live streams are many and small. "Latest uploads", the planner and the
  upload markers leave them out; they have their own Streams tab.
- Thumbnails load only while on or near the screen (`Thumb` in
  `src/components/ui.tsx`). An upright Short picture comes from YouTube at
  full size, and a phone showing dozens at once turns them black.
- Charts follow the palette in `src/styles/app.css`: blue for Shorts, orange
  for long-form, green for live, one blue ramp for "how many times the
  usual". Text never takes a series colour.

## Before you say something works

```bash
npx tsx dev/reset-db.ts yttest   # needs a local Postgres, see dev/README.md
npm test                         # scoring, stats, and the backend end to end
npm run typecheck && npm run build
```

`npm run dev:local` plus `npm run dev` runs the whole app locally against the
made-up YouTube; drive it in a browser before calling a screen done. Type into
forms one key at a time (`page.keyboard.type`), not by setting the whole value
at once: that is how a cursor that jumps out of a box after one character got
through.

## Shipping changes

- **Database**: add a new numbered file in `supabase/migrations`, prove it on
  the local database, then apply it with the Supabase connector's
  `apply_migration`. The owner has said to always allow it (and `execute_sql`
  and Vercel's `create_deployment`): `.claude/settings.json` lets them run
  without a permission prompt. If Supabase still asks the owner to confirm,
  it waits only 60 seconds: tell them a prompt is coming. Regenerate
  `src/lib/database.types.ts` with `npx tsx dev/gen-types.ts`.
- **Edge function**: deployed as one bundled file. The source grew past
  what one `deploy_edge_function` call can carry (about 270,000 characters
  went through; 303,000 did not), so `npm run bundle:fn` builds
  `dev/deploy/yt-api/index.js` from `supabase/functions/yt-api` with the
  pinned esbuild (the same code, without comments and types; never
  committed). The type check and the tests skip `index.ts`; check it with
  Deno first, from a copy of the folder outside the repository (see
  `dev/README.md`), and run the bundle once in Deno against the local
  database (`/health` answers). Then `deploy_edge_function` with that one
  file (entry `index.js`, `verify_jwt` false). Afterwards confirm the live
  function answers (next section) and that `get_edge_function` returns the
  bundle: `python3 -I dev/compare-deployed.py --bundle <saved result>` must
  end with `MATCH`.
  The whole release, in order, is the `ship` skill (`.claude/skills/ship`).
- **Site**: the Vercel project `youtube-dashboard`, built from this
  repository with the settings in `vercel.json`. Vercel's production branch
  is `main`, which holds only a README until the work is merged, so a push
  to the working branch makes a preview and nothing more. To put a change
  live, start a production deployment of the branch with the Vercel
  connector (`create_deployment`, target `production`). The site's public
  address is the first entry of the `allowed_origins` JSON list in
  `yt_private`; the project's other Vercel addresses sit behind Vercel's own
  login. If the address changes, update that list or Google sign-in will
  refuse to return there.
- Do not create hosting projects, publish the site, or open a pull request
  unless the owner asks.

## Checking the live app from a cloud session

The owner's `youtube-dashboard` cloud environment allows the live backend
(`nivsnjvrsqekyocvtema.supabase.co`) and the site
(`youtube-dashboard-ashen-six.vercel.app`), so `curl` and a browser reach
them directly there. Other environments block both: then ask the database to
make the request and read the answer back:

```sql
select net.http_get(url := 'https://nivsnjvrsqekyocvtema.supabase.co/functions/v1/yt-api/health');
select status_code, left(content, 300) from net._http_response where id = 123;  -- the id the first line returned
```

Answers are kept for about six hours. Read only the rows for requests you
made: that table is shared with the other apps. To see what a signed-in
browser sees, sign up an anonymous user (`POST /auth/v1/signup` with the
publishable key in the `apikey` header), redeem a code minted for the check,
call the routes with that session, and switch the test browser off again
with `revoked_at` when you are done. Build the headers inside SQL so the
session token never leaves the database.
