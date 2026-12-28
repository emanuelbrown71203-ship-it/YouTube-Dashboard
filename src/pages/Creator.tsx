// One creator's page, in three short parts: how they're doing (each format apart), their hits (what
// beat their usual, with the idea behind it and a way to start the owner's own version), and their
// latest uploads. Managing them (group, refresh, stop following) waits in a closed fold at the bottom.

import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ErrorNote, Fold, Loading, Mult, Segmented, Thumb, useToast } from "../components/ui.tsx";
import { refreshChannel, setCreatorGame, stopWatchingChannel } from "../lib/api.ts";
import { type CreatorFormat, hasFormat, latestUploads, creatorGameChoices, creatorPageIds, hitGame, mainFormat, noHitsLine, snapGame, subscriberGain } from "../lib/creators.ts";
import { setPendingIdea } from "../lib/draft.ts";
import { ago, compact, multiple, whole } from "../lib/format.ts";
import { keys, useChannel, useChannelDaily, useConnection, useCreatorVideos, useIdeas, useMyFormats, useVideos, useWatched } from "../lib/hooks.ts";
import { navigate } from "../lib/router.ts";
import { libraryComplete } from "../lib/stats.ts";
import { currentGames } from "../lib/thumbs.ts";
import type { CreatorVideo, IdeaDraft, ResearchChannel } from "../lib/types.ts";
import { CREATOR_LATEST, creatorHits, type ScoredUpload } from "../../supabase/functions/yt-api/scoring.ts";
import { CreatorPic, youtubeLink } from "./Creators.tsx";
import { refFrom, WideThumb } from "./Thumbnails.tsx";

const todayIso = () => new Date().toISOString().slice(0, 10);
const ANOTHER = "__another";

export function Creator({ id }: { id: string }) {
  const watched = useWatched();
  const [now] = useState(() => new Date());
  const c = (watched.data ?? []).find((x) => x.id === id) ?? null;
  const ids = useMemo(() => (c ? creatorPageIds(c, now) : []), [c, now]);
  const labels = useCreatorVideos(ids);

  if (watched.isLoading) return <Loading />;
  if (watched.error) return <ErrorNote error={watched.error} retry={() => void watched.refetch()} />;
  if (!c) {
    return (
      <>
        <p className="small" style={{ margin: "0 0 10px" }}><a href="#/creators">‹ Creators</a></p>
        <div className="panel empty">
          <h3>This creator is not on your list</h3>
          <p>They may have been taken off it. <a href="#/creators">Go to Creators</a> to add them again.</p>
        </div>
      </>
    );
  }
  return <CreatorPage c={c} labels={labels.data ?? []} now={now} />;
}

function CreatorPage({ c, labels, now }: { c: ResearchChannel; labels: CreatorVideo[]; now: Date }) {
  const watched = useWatched();
  const videos = useVideos();
  const ideas = useIdeas();
  // The owner's games first, so a game typed in another case is filed under their spelling.
  const games = useMemo(
    () => creatorGameChoices(currentGames(videos.data ?? [], ideas.data ?? [], todayIso()), watched.data ?? []),
    [videos.data, ideas.data, watched.data],
  );
  const both = hasFormat(c, "long") && hasFormat(c, "short");
  const [picked, setPicked] = useState<CreatorFormat | null>(null);
  const format: CreatorFormat = picked ?? mainFormat(c);
  const byId = useMemo(() => new Map(labels.map((l) => [l.id, l])), [labels]);
  const back = c.creator_game ? "#/creators/games" : "#/creators";
  const name = c.title ?? c.handle ?? "This creator";

  return (
    <>
      <p className="small" style={{ margin: "0 0 10px" }}><a href={back}>‹ Creators</a></p>
      <div className="creator-head">
        <CreatorPic c={c} size={56} />
        <div className="grow">
          <h1 className="clip" style={{ margin: 0 }}>{name}</h1>
          <div className="small muted clip">{c.handle ? `${c.handle} · ` : ""}{c.creator_game ? `Plays ${snapGame(c.creator_game, games)}` : "Variety creator"}</div>
        </div>
        <a className="btn btn-small" href={`https://www.youtube.com/channel/${c.id}`} target="_blank" rel="noreferrer">Open on YouTube</a>
      </div>

      <HowTheyreDoing c={c} />

      {both ? (
        <div style={{ margin: "26px 0 -8px" }}>
          <Segmented label="Which videos" value={format} onChange={setPicked} options={[{ value: "long", label: "Long-form" }, { value: "short", label: "Shorts" }]} />
        </div>
      ) : null}
      <Hits c={c} format={format} labels={byId} name={name} now={now} games={games} />
      <Latest c={c} format={format} labels={byId} />
      <Manage c={c} games={games} />
    </>
  );
}

function HowTheyreDoing({ c }: { c: ResearchChannel }) {
  const daily = useChannelDaily(c.id);
  const me = useChannel();
  const myFormats = useMyFormats();
  const videos = useVideos();
  const complete = libraryComplete(videos.data ?? [], me.data?.videos);
  const mine = (f: CreatorFormat) => myFormats.data?.find((m) => m.content_type === f)?.typical_views ?? null;
  const gain = subscriberGain(daily.data ?? []);
  const points = (daily.data ?? []).filter((r) => r.subscribers !== null).map((r) => r.subscribers as number);
  const formats = (["long", "short"] as const).filter((f) => hasFormat(c, f));
  return (
    <section className="section" style={{ marginTop: 20 }}>
      <div className="section-head"><h2>How they're doing</h2><span className="small muted">Updated {ago(c.baseline_long_at ?? c.baseline_short_at)}</span></div>
      <div className="panel panel-pad stack">
        {formats.length === 0 ? <p className="soft">No uploads stored yet. They fill in with the next update.</p> : null}
        {formats.map((f) => {
          const typical = f === "long" ? c.typical_long : c.typical_short;
          const uploads = (f === "long" ? c.uploads_30d_long : c.uploads_30d_short) ?? 0;
          return (
            <div key={f}>
              <div className="small" style={{ fontWeight: 700, marginBottom: 6 }}>{f === "long" ? "Long-form" : "Shorts"}</div>
              <div className="kv">
                <div><div className="k">Usually gets</div><div className="v fig">{typical ? `${compact(typical)} views` : "Not known yet"}</div></div>
                <div><div className="k">In the last 30 days</div><div className="v fig">{whole(uploads)} {uploads === 1 ? "upload" : "uploads"}</div></div>
                {complete && mine(f) ? <div><div className="k">You usually get</div><div className="v fig">{compact(mine(f))} views</div></div> : null}
              </div>
            </div>
          );
        })}
        <div>
          <div className="small" style={{ fontWeight: 700, marginBottom: 6 }}>Subscribers</div>
          <div className="row-wrap">
            <span className="fig" style={{ fontSize: 20 }}>{c.subscribers_hidden ? "Hidden" : compact(c.subscribers)}</span>
            {gain !== null ? <span className="small soft">{gain >= 0 ? "+" : "−"}{compact(Math.abs(gain))} in the last 30 days</span> : null}
          </div>
          {points.length >= 3 ? <SubsLine points={points} /> : null}
        </div>
      </div>
    </section>
  );
}

function SubsLine({ points }: { points: number[] }) {
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const path = points.map((p, i) => `${(i / (points.length - 1)) * 100},${28 - ((p - min) / span) * 26}`).join(" ");
  return (
    <svg className="subs-line" viewBox="0 0 100 30" preserveAspectRatio="none" role="img" aria-label="Subscribers over time">
      <polyline points={path} fill="none" stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

function Hits({ c, format, labels, name, now, games }: { c: ResearchChannel; format: CreatorFormat; labels: Map<string, CreatorVideo>; name: string; now: Date; games: string[] }) {
  const [all, setAll] = useState(false);
  const hits = creatorHits(format === "long" ? c.recent_long : c.recent_short, format === "long" ? c.typical_long : c.typical_short, format, now);
  const shown = all ? hits : hits.slice(0, 3);
  const makeMine = (h: ScoredUpload) => {
    const label = labels.get(h.id);
    setPendingIdea({
      title: "", format, status: "idea", priority: 2, title_options: [], discovery: "recommended",
      topic: hitGame(label, c, games), inspiration_url: youtubeLink(h.id, format), inspiration_video_id: h.id, source: "research",
      pending_refs: [refFrom({ ...h, channel: name, subscribers: c.subscribers_hidden ? null : c.subscribers })],
    } as IdeaDraft);
    navigate("/ideas");
  };
  return (
    <section className="section">
      <div className="section-head"><h2>Their hits</h2><span className="small muted">At least twice their usual, last 6 months</span></div>
      {hits.length === 0 ? (
        <p className="soft">{noHitsLine(format === "long" ? c.typical_long : c.typical_short, format)}</p>
      ) : (
        <div className="stack">
          {shown.map((h) => {
            const label = labels.get(h.id);
            const link = youtubeLink(h.id, format);
            return (
              <article key={h.id} className="hit">
                <a className="thumb-card-pic hit-pic" href={link} target="_blank" rel="noreferrer" aria-label={`Open "${h.title}" on YouTube`}>
                  <WideThumb id={h.id} size="medium" />
                  <span className="thumb-card-mult"><Mult value={h.score} title={`${multiple(h.score)} their usual views`} /></span>
                </a>
                <div className="hit-body">
                  <a className="title" href={link} target="_blank" rel="noreferrer">{h.title}</a>
                  {label?.idea ? <div className="soft">The idea: {label.idea}</div> : null}
                  <div className="small muted">{label?.game ? `${label.game} · ` : ""}{compact(h.views)} views · {ago(h.published_at)}</div>
                  <div><button type="button" className="btn btn-small" onClick={() => makeMine(h)}>Make my version</button></div>
                </div>
              </article>
            );
          })}
          {hits.length > 3 ? (
            <button type="button" className="btn btn-small" style={{ alignSelf: "flex-start" }} onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show ${hits.length - 3} more`}
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}

function Latest({ c, format, labels }: { c: ResearchChannel; format: CreatorFormat; labels: Map<string, CreatorVideo> }) {
  const shown = latestUploads(c, format).slice(0, CREATOR_LATEST);
  return (
    <section className="section">
      <div className="section-head"><h2>Latest uploads</h2><span className="small muted">Faded ones did under their usual</span></div>
      {shown.length === 0 ? <p className="soft">None stored yet.</p> : (
        <div className="panel">
          {shown.map((u) => {
            const link = youtubeLink(u.id, format);
            const game = labels.get(u.id)?.game;
            return (
              <div key={u.id} className={`item${u.score > 0 && u.score < 1 ? " weak" : ""}`}>
                <a href={link} target="_blank" rel="noreferrer" aria-label={`Open "${u.title}" on YouTube`}><Thumb src={`https://i.ytimg.com/vi/${u.id}/mqdefault.jpg`} seconds={format === "long" ? u.duration_s : null} short={format === "short"} small /></a>
                <div className="grow">
                  <a className="title clip2" href={link} target="_blank" rel="noreferrer" style={{ color: "var(--ink)", textDecoration: "none" }}>{u.title}</a>
                  <div className="small muted">{game ? `${game} · ` : ""}{compact(u.views)} views · {ago(u.published_at)}</div>
                </div>
                {u.score > 0 ? <Mult value={u.score} title={`${multiple(u.score)} their usual views`} /> : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function Manage({ c, games }: { c: ResearchChannel; games: string[] }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const connection = useConnection();
  const connected = connection.data?.youtube_connected === true;
  const current = c.creator_game?.trim() ?? "";
  // Worked out on every draw, not once: the games may arrive after the page opens.
  const currentChoice = snapGame(current, games) ?? "";
  const [pick, setPick] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const choices = currentChoice && !games.includes(currentChoice) ? [currentChoice, ...games] : games;
  const shown = pick ?? currentChoice;
  const chosen = (pick === ANOTHER ? snapGame(other, games) : snapGame(shown, games)) ?? "";

  const run = async (name: string, work: () => Promise<unknown>, done: string, after?: () => void) => {
    setBusy(name);
    setError(null);
    try {
      await work();
      await queryClient.invalidateQueries({ queryKey: keys.watched });
      toast(done);
      after?.();
    } catch (err) {
      setError(err);
    }
    setBusy(null);
  };

  return (
    <section className="section">
      <Fold title="Manage" summary="Group, refresh, stop following">
        <div className="stack">
          <label className="field">
            <span>Group</span>
            <select className="select input" value={shown} onChange={(e) => setPick(e.target.value)}>
              <option value="">Variety creator</option>
              {choices.map((g) => <option key={g} value={g}>Plays {g}</option>)}
              <option value={ANOTHER}>Plays another game…</option>
            </select>
          </label>
          {shown === ANOTHER ? (
            <label className="field">
              <span>Game name</span>
              <input className="input" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Like Cuphead" maxLength={100} />
            </label>
          ) : null}
          <div className="row-wrap">
            <button
              type="button" className="btn btn-small btn-primary"
              disabled={busy !== null || chosen === current || (shown === ANOTHER && !chosen)}
              onClick={() => void run("group", () => setCreatorGame(c.id, chosen || null), chosen ? `Moved to ${chosen}.` : "Moved to Variety.")}
            >
              {busy === "group" ? "Saving" : "Save group"}
            </button>
            <button
              type="button" className="btn btn-small" disabled={!connected || busy !== null}
              title={connected ? undefined : "Connect YouTube in Settings first"}
              onClick={() => void run("refresh", async () => {
                const res = await refreshChannel(c.id);
                queryClient.setQueryData(keys.quota, res.quota.used_today);
              }, "Updated.")}
            >
              {busy === "refresh" ? "Updating" : "Update now"}
            </button>
            <button
              type="button" className="btn btn-small btn-danger" disabled={busy !== null}
              onClick={() => void run("stop", () => stopWatchingChannel(c.id), `Stopped following ${c.title ?? "them"}.`, () => navigate("/creators"))}
            >
              Stop following
            </button>
          </div>
          {error ? <ErrorNote error={error} /> : null}
        </div>
      </Fold>
    </section>
  );
}
