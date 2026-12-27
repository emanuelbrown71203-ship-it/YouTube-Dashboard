-- YouTube Dashboard (yt_*) 27: Claude's drafts, kept apart from the owner's own writing.
--
-- The owner builds their own intros, scripts and titles by taking pieces of what Claude wrote, never the
-- whole thing ("I'm going to nitpick and take pieces from it and then build my own"). When a draft was
-- written straight into their boxes it stacked on top of their own words and got confusing. So whatever
-- Claude writes for an idea or a goal (the script starter's hook, what happens and outline, title ideas,
-- the pitch and other titles of a suggestion they kept, a goal plan, and anything Claude writes through
-- the connector, unless they are the owner's own words given to Claude to save) is kept here, and the idea's or goal's own fields hold only what the owner wrote or
-- chose to take. Each run is a new row; the newest of each part is shown, earlier ones stay.
--
-- The upgrade swing also stops writing a line into the idea's notes: what it changed (the old title and
-- the old game) is kept on its own swing row instead.
--
-- Owners read and write these; nothing here is ever removed.

create table if not exists public.yt_drafts (
  id          uuid primary key default gen_random_uuid(),
  idea_id     uuid references public.yt_ideas (id),
  goal_id     uuid references public.yt_goals (id),
  part        text not null check (part in ('hook', 'concept', 'outline', 'titles', 'thumbnail', 'notes', 'plan')),
  body        text not null check (length(body) between 1 and 20000),
  made_by     text not null check (made_by in ('script starter', 'title helper', 'suggestion', 'plan helper', 'claude')),
  meta        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  trashed_at  timestamptz,
  constraint yt_drafts_one_home check ((idea_id is null) <> (goal_id is null))
);
comment on table public.yt_drafts is
  'What Claude wrote for an idea or a goal, kept apart from the owner''s own writing: the owner takes the lines they want into their own boxes. idea_id or goal_id = what it is for, part = hook | concept (what happens) | outline | titles (one per line) | thumbnail | notes | plan (a goal''s steps), body = the text, line by line, made_by = script starter | title helper | suggestion (the pitch and other titles of a suggestion the owner kept) | plan helper | claude (written through the connector), meta = extras (from_cut, title items with why and emotions). The newest row of each part is shown; trashed_at set = binned by the owner.';
create index if not exists yt_drafts_idea_idx on public.yt_drafts (idea_id, part, created_at desc) where trashed_at is null and idea_id is not null;
create index if not exists yt_drafts_goal_idx on public.yt_drafts (goal_id, created_at desc) where trashed_at is null and goal_id is not null;

alter table public.yt_drafts enable row level security;
create policy "Owners can read drafts" on public.yt_drafts for select to authenticated using ((select public.yt_is_owner()));
create policy "Owners can add drafts"  on public.yt_drafts for insert to authenticated with check ((select public.yt_is_owner()));
create policy "Owners can edit drafts" on public.yt_drafts for update to authenticated
  using ((select public.yt_is_owner())) with check ((select public.yt_is_owner()));
revoke all on table public.yt_drafts from anon, authenticated;
grant select, insert, update on table public.yt_drafts to authenticated;

alter table public.yt_swings add column if not exists before_title text;
alter table public.yt_swings add column if not exists before_topic text;
comment on column public.yt_swings.before_title is 'Upgrade swings: the idea''s title before the upgrade, when it changed.';
comment on column public.yt_swings.before_topic is 'Upgrade swings: the game the idea sat under before the upgrade, when it moved.';
