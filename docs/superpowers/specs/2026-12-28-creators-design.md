# Creators: the channels the owner wants to be like

## Why

The owner wants one place for their competition, in two groups:

- **Variety creators.** They play many games, like the owner does, and they are who the owner most
  wants to be like.
- **Game creators, filed by game** (Baldur's Gate, Valheim, Resident Evil, Cuphead...). These show
  how each niche is doing.

Their words: "I don't want to just compare their numbers to my numbers. I need to go further than
that ... see how their thumbnails are performing, their ideas, like what videos have they made
recently". Also: "I don't want it to be jam packed full of just random stuff ... streamlined to the
point".

The purpose is to borrow what works (formats, thumbnail styles, ideas), not to see who is bigger.

The owner approved the design in chat: "yes build it", and Creators gets its own tab ("it's okay to
give them their own tab").

## The design (as approved)

**Where it lives**
- Creators is its own section, `#/creators`.
- The phone bar becomes **Today · Make · Channel · Creators · More**.
- Research → Channels moves into Creators. `#/research/channels` lands on `#/creators`.

**The Creators page**, top to bottom:
1. **Working right now.** At most 3 videos from the owner's creators that beat their own usual by the
   most, published in the last 30 days. A video only counts once it is over the views floor (10,000
   long-form, 100,000 Shorts). If nothing qualifies, the block is left out.
2. **Two tabs: Variety · By game.**
   - Each creator is one line: picture, name, and how their last month compares with their usual.
   - Under By game, each game is a closed fold, with the owner's games first.
3. **Add a creator.** Paste a name, @handle or link, then pick Variety or a game.
   - Up to 50 creators.
   - Each creator updates once a day by itself, once YouTube is connected.

**A creator's page**, `#/creators/<channel id>`, in three short parts:
1. **How they're doing.**
   - Usual views for long-form and for Shorts, kept apart.
   - Uploads in the last 30 days.
   - Subscribers over time.
2. **Their hits.** Recent videos that beat their usual.
   - Each shows a big thumbnail, the title, how many times their usual it got, and the idea behind it
     in one line.
   - Each has a button that starts the owner's own idea from it.
3. **Latest uploads.** Their last 10, with the weaker ones greyed out. Older ones stay folded.

## Rules that hold

- **Shorts and long-form stay separate.** No ranking, totalling or averaging across them:
  - Working right now, Their hits and Latest uploads each show one format at a time.
  - A format switch appears only when both formats have something to show.
  - Usual views are two figures side by side.
- **The views floor applies to everything offered as a model.** That means Working right now and
  Their hits. Latest uploads is a plain record of what they posted, so it has no floor and no
  "make my version".
- **Claude never writes in the owner's boxes.** Starting an idea from a hit opens the idea editor
  with an empty title. The hit's game is filled in. The video is kept as a thumbnail reference with
  the idea, and as its inspiration link. This is the same way the Thumbnails tab starts an idea.
- **Show what's next, fold the rest.** Games are closed folds. A creator page shows 3 hits with
  "Show N more", and 10 uploads with the older ones behind a tap. Managing a creator (group, refresh,
  stop following) sits in a closed fold at the bottom.
- **Nothing is hard-removed.** Stop following sets `watched = false`, as today.
- **Only `yt_` objects.** The repository is public, so no real numbers go into it.

## Approaches considered

1. **A new section built on the existing watched-channels list (picked).**
   - `yt_research_channels` already stores each watched channel's usual views, its last 30 uploads
     per format, uploads in 30 days, and daily subscriber snapshots, all refreshed by the sync.
   - Creators adds a group to each creator and a page per creator, and moves the list out of
     Research.
   - Least new machinery: one migration, small backend changes, two pages.
2. **A separate creators table.** This duplicates what `yt_research_channels` already holds, and it
   splits the outlier search's channel cache in two. Rejected.
3. **Keep it inside Research → Channels.** The owner asked for its own tab. Rejected.

## How it is built (calls made while writing this up)

**Database**, migration 029:
- **The group.** `yt_research_channels.creator_game text`: null means a variety creator; a value
  means a game creator in that game, spelled like `yt_videos.topic`.
  - One column cannot contradict itself, and nothing else needs a "kind". (My call.)
- **What each video is.** A new `yt_creator_videos` table (`id` video id, `channel_id`, `game`,
  `idea`, `read_at`) holds the AI's reading of a creator's video: which game it is, and its idea in
  a few words.
  - Owners can read it; only the server writes it.
  - It lives apart from `recent_long` and `recent_short`, which are rewritten on every refresh.
- **Moving a creator.** `yt_creator_group(p_channel_id, p_game)` moves a creator between Variety and
  a game. It is owner only, like `yt_watch_channel`.
- **The briefing.** The `watched` part of `yt_claude_context()` adds `creator_game` and lists up to
  50, so Claude knows who is a variety creator and who plays which game.

**Backend** (edge function):
- **Following.** `/research` action `channel_watch` takes an optional `game` (null = variety) and
  sets it. `MAX_WATCHED` goes from 25 to 50.
- **Refreshing.** The sync refreshes 15 stale creators per run instead of 10. Syncs run every 6 hours
  and a creator is stale after 20 hours, so 50 creators stay within a day.
- **Labelling.** A new sync extras step, `creator_videos`, has the AI read the videos the pages show
  that it has not read yet: the newest 10 per format, plus every hit. It returns each one's game
  (named like the owner's own videos) and its idea in at most 8 words, without the game's name.
  - It only runs when the AI helper is switched on.
  - It is capped per turn, and it counts towards "more to do", like the other extras steps.
- **Shared rules.** The rules for what a hit is and what is shown live in `scoring.ts`, so the
  browser and the backend agree:
  - a hit is at least 2x their usual, over the views floor, and from the last 180 days;
  - the page shows the newest 10 uploads.

**Site:**
- **The list page** is `src/pages/Creators.tsx`.
- **A creator's page** is `src/pages/Creator.tsx`.
- **The page logic** is `src/lib/creators.ts`, tested in `tests/lib.test.ts`.
  - "Last month against their usual" is the median views of uploads published 3 to 30 days ago,
    divided by their usual for that format. Uploads under 3 days old have not had time.
  - A creator's line uses their main format: the one with more uploads in the last 30 days, and
    long-form when it is a tie.
- **Sections.** `NAV` gains Creators after Channel, and `DOCK` becomes 4. The tab lists add
  `CREATORS_TABS` (Variety, By game). `MOVED` gains `research/channels`. The Research page loses its
  Channels tab, and `ResearchChannels.tsx` goes, since its parts move into Creators.
- **Icon.** A new "creators" icon: two people.
- **Not connected.** While YouTube is not connected:
  - Finding and adding are switched off, with one line saying why.
  - The page shows a one-line notice linking to Settings.
- **"You".** A creator's usual views show "You: N" beside them, only when the owner's library is
  complete. This is a small comparison, not the point of the page.
- **Starting an idea.** The button reads "Make my version".
  - It opens the idea editor the way a Thumbnails reference does: empty title, the hit's game when
    known, the video kept as a reference, and the inspiration link set.
  - "Save as my idea" would wrongly suggest that their title gets saved. (My call.)
- **Order.**
  - Creators sort by subscribers, which is stable from day to day; the "x their usual" figure shows
    who is doing well.
  - Games sort with the owner's games first (open ideas, then what they posted in the last year),
    then the rest alphabetically.

## Non-goals

- No other channels' click rates. YouTube does not give them out.
- No vidIQ.
- No new searching for creators beyond what Find does today.
- No notifications.

## Left to the builder

The exact styling, the empty-state wording, and the subscriber line drawing, within the app's
existing look and the copy rules in CLAUDE.md.
