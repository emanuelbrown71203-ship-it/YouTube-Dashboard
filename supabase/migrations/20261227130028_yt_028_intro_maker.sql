-- YouTube Dashboard (yt_*) 28: Claude's intro maker.
--
-- The owner asked for an intro maker beside the title helper and the script starter. It writes three intros
-- for an idea, each opening a different way and each following their intro formula (premise, problem, plug,
-- payoff). Like every helper, it never writes in the owner's own hook: its intros are kept as Claude's draft
-- of the hook (part 'hook', made_by 'intro maker', meta.intros = each intro with how it opens, why, its text
-- and the emotions it sparks), and the owner takes the lines they want.
--
-- The only change is one more name a draft can be made by; the check is swapped for a wider one. Nothing is
-- removed.

alter table public.yt_drafts drop constraint if exists yt_drafts_made_by_check;
alter table public.yt_drafts add constraint yt_drafts_made_by_check
  check (made_by in ('script starter', 'title helper', 'suggestion', 'plan helper', 'claude', 'intro maker'));
comment on table public.yt_drafts is
  'What Claude wrote for an idea or a goal, kept apart from the owner''s own writing: the owner takes the lines they want into their own boxes. idea_id or goal_id = what it is for, part = hook | concept (what happens) | outline | titles (one per line) | thumbnail | notes | plan (a goal''s steps), body = the text, line by line, made_by = script starter | title helper | intro maker (three intros, meta.intros) | suggestion (the pitch and other titles of a suggestion the owner kept) | plan helper | claude (written through the connector), meta = extras (from_cut, title items with why and emotions, intros with angle, why, body and emotions). The newest row of each part is shown; trashed_at set = binned by the owner.';
