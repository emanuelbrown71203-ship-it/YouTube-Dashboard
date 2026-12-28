-- YouTube Dashboard (yt_*) 29: Creators, the channels the owner wants to be like.
--
-- The owner asked for a place to hold their competition: the variety creators they most want to be
-- like (they play many games, like the owner does), and the creators who own one of the owner's
-- games (Baldur's Gate, Valheim, Resident Evil, Cuphead...). Not only numbers against theirs: what
-- each creator posted lately, which ideas and thumbnails worked for them, all without clutter.
--
-- It builds on the watched channels (yt_research_channels.watched = following): each one now says
-- which group it sits in (creator_game: null = a variety creator, else the game it is followed for).
-- The AI's reading of the videos a creator's page shows (which game, and the idea in a few words) is
-- kept apart, because the recent upload lists are rewritten on every refresh. Claude's briefing says
-- who is who.
--
-- Nothing here removes a row.

alter table public.yt_research_channels add column if not exists creator_game text;
comment on column public.yt_research_channels.creator_game is
  'Creators tab: the game this creator is followed for, spelled like yt_videos.topic. null = a variety creator (plays many games; the kind the owner most wants to be like).';
comment on table public.yt_research_channels is
  'Other YouTube channels seen in research. watched = followed on the Creators tab (refreshed by the sync, up to 50); creator_game null = a variety creator, else the game they are followed for. typical_long / typical_short = median views of the channel''s last ~30 regular uploads / Shorts. recent_long / recent_short = those uploads as [{id, title, views, likes, comments, published_at, duration_s}]; baseline_long_at / baseline_short_at = when each was last fetched.';

create table if not exists public.yt_creator_videos (
  id          text primary key,
  channel_id  text not null,
  game        text,
  idea        text check (length(idea) <= 120),
  read_at     timestamptz not null default now()
);
comment on table public.yt_creator_videos is
  'The AI''s reading of the videos a followed creator''s page shows (their newest 10 per format and every hit): id = the video id, channel_id = the creator, game = which game it is about (spelled like yt_videos.topic; null = not one game or could not tell), idea = the video''s idea in a few words, without the game''s name. Written only by the sync; one row per video, read once.';
create index if not exists yt_creator_videos_channel_idx on public.yt_creator_videos (channel_id);

alter table public.yt_creator_videos enable row level security;
create policy "Owners can read" on public.yt_creator_videos for select to authenticated using ((select public.yt_is_owner()));
revoke all on table public.yt_creator_videos from anon, authenticated;
grant select on table public.yt_creator_videos to authenticated;

-- Move a creator between Variety (an empty game) and one game.
create or replace function public.yt_creator_group(p_channel_id text, p_game text)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.yt_is_owner() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.yt_research_channels
     set creator_game = nullif(btrim(p_game), '')
   where id = p_channel_id and watched;
end;
$$;
revoke all on function public.yt_creator_group(text, text) from public, anon, authenticated;
grant execute on function public.yt_creator_group(text, text) to authenticated;

-- Claude's briefing: the creators with their group, up to 50. Everything else as it was.
create or replace function public.yt_claude_context()
returns jsonb language sql stable set search_path = '' as $$
with
ch as (select * from public.yt_channel order by updated_at desc limit 1),
bounds as (select max(date) as d from public.yt_analytics_daily),
cur as (
  select count(*) as days, sum(a.views) as views, sum(a.engaged_views) as engaged_views,
         round(sum(a.minutes_watched) / 60.0, 1) as watch_hours,
         sum(a.subs_gained) as subs_gained, sum(a.subs_lost) as subs_lost,
         sum(a.likes) as likes, sum(a.comments) as comments, sum(a.shares) as shares,
         min(a.date) as from_date, max(a.date) as to_date
  from public.yt_analytics_daily a, bounds b
  where a.date > b.d - 28 and a.date <= b.d
),
prev as (
  select count(*) as days, sum(a.views) as views, sum(a.engaged_views) as engaged_views,
         round(sum(a.minutes_watched) / 60.0, 1) as watch_hours,
         sum(a.subs_gained) as subs_gained, sum(a.subs_lost) as subs_lost,
         min(a.date) as from_date, max(a.date) as to_date
  from public.yt_analytics_daily a, bounds b
  where a.date > b.d - 56 and a.date <= b.d - 28
),
fmt as (
  select c.content_type, sum(c.views) as views, sum(c.engaged_views) as engaged_views,
         round(sum(c.minutes_watched) / 60.0, 1) as watch_hours
  from public.yt_content_type_daily c, bounds b
  where c.date > b.d - 28 and c.date <= b.d
  group by c.content_type
),
recent as (
  select id, title, content_type, published_at::date as published, views, likes, comments,
         views_per_day, vs_typical, discovery
  from public.yt_v_videos
  where privacy = 'public'
  order by published_at desc nulls last
  limit 10
),
top_all as (
  select id, title, content_type, published_at::date as published, views, likes, watch_hours,
         subs_gained, discovery
  from public.yt_v_videos
  order by views desc nulls last
  limit 10
),
ideas as (
  select
    count(*) filter (where not archived and status <> 'published') as open_ideas,
    count(*) filter (where not archived and status <> 'published' and format = 'long') as open_long,
    count(*) filter (where not archived and status <> 'published' and format = 'short') as open_short,
    count(*) filter (where status = 'published') as published
  from public.yt_v_ideas
),
next_up as (
  select id, format, status, discovery, priority, title, target_keyword, hook, target_date
  from public.yt_v_ideas
  where not archived and status <> 'published'
  order by priority, target_date nulls last, created_at
  limit 10
),
watched as (
  select id, title, handle, creator_game, subscribers, typical_long, typical_short, uploads_30d_long, uploads_30d_short
  from public.yt_research_channels
  where watched
  order by subscribers desc nulls last
  limit 50
),
kw as (
  select keyword, overall_score, volume_score, competition_score, my_rank, analyzed_at::date as analyzed
  from public.yt_keywords
  where saved
  order by overall_score desc nulls last
  limit 25
),
swipe as (
  select id, title, channel_title, format, views, outlier_score, published_at::date as published
  from public.yt_research_videos
  where saved
  order by saved_at desc
  limit 25
),
runs as (
  select kind, query, created_at, jsonb_array_length(results) as results
  from public.yt_research_runs
  order by created_at desc
  limit 10
),
last_sync as (
  select source, status, started_at, finished_at, error
  from public.yt_sync_runs
  order by started_at desc
  limit 1
)
select jsonb_build_object(
  'generated_at', now(),
  'channel', (select jsonb_build_object(
      'id', id, 'title', title, 'handle', handle, 'subscribers', subscribers,
      'total_views', views, 'videos', videos, 'country', country,
      'created', published_at::date, 'counters_updated_at', updated_at) from ch),
  'last_28_days', (select to_jsonb(cur) from cur),
  'previous_28_days', (select to_jsonb(prev) from prev),
  'views_change_pct', (select round(100.0 * (cur.views - prev.views) / nullif(prev.views, 0), 1) from cur, prev),
  'engaged_views_change_pct', (select round(100.0 * (cur.engaged_views - prev.engaged_views) / nullif(prev.engaged_views, 0), 1) from cur, prev),
  'by_format_last_28_days', (select coalesce(jsonb_agg(to_jsonb(fmt) order by fmt.views desc), '[]'::jsonb) from fmt),
  'my_formats', (select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb) from public.yt_v_my_formats f),
  'recent_uploads', (select coalesce(jsonb_agg(to_jsonb(recent) order by recent.published desc), '[]'::jsonb) from recent),
  'top_videos_all_time', (select coalesce(jsonb_agg(to_jsonb(top_all) order by top_all.views desc), '[]'::jsonb) from top_all),
  'reports', (select coalesce(jsonb_object_agg(key, jsonb_build_object('from', period_start, 'to', period_end, 'rows', data)), '{}'::jsonb) from public.yt_reports),
  'ideas', (select to_jsonb(ideas) from ideas),
  'next_up_ideas', (select coalesce(jsonb_agg(to_jsonb(next_up)), '[]'::jsonb) from next_up),
  'research', jsonb_build_object(
    'channels_i_watch', (select coalesce(jsonb_agg(to_jsonb(watched)), '[]'::jsonb) from watched),
    'saved_keywords', (select coalesce(jsonb_agg(to_jsonb(kw)), '[]'::jsonb) from kw),
    'saved_outlier_videos', (select coalesce(jsonb_agg(to_jsonb(swipe)), '[]'::jsonb) from swipe),
    'recent_runs', (select coalesce(jsonb_agg(to_jsonb(runs)), '[]'::jsonb) from runs)
  ),
  'last_sync', (select to_jsonb(last_sync) from last_sync),
  'notes', jsonb_build_array(
    'Analytics lag YouTube by 2-3 days; last_28_days ends at the latest day with data.',
    'Since 2026-08-27 YouTube counts a view from the first frame (views ~1.7-1.9x higher on long-form). Use engaged_views to compare across that date.',
    'Formats: short = Shorts, long = regular uploads, live = live streams and their replays.',
    'vs_typical / outlier_score = views divided by the median views of that channel''s recent uploads in the same format.',
    'Keyword scores are 0-100 estimates from the top search results, not real search volumes.',
    'research.channels_i_watch = the creators the owner follows on the Creators tab: creator_game null = a variety creator (plays many games, the kind the owner most wants to be like), otherwise a creator followed for that one game. yt_creator_videos says which game each of their shown videos is and its idea in a few words.',
    'For anything not in this briefing, query the yt_ tables and views directly; every table has a comment explaining it.'
  )
);
$$;
