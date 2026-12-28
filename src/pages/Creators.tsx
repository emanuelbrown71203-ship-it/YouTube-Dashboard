// Creators: the variety creators the owner wants to be like, and the creators who own one of their games.
// Top to bottom: what is working for them right now (3 at most), then the creators, one line each, under
// Variety or By game. Adding one asks which group it goes in. Each line opens that creator's page.

import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useMemo, useState } from "react";
import { Drawer, ErrorNote, Fold, Loading, Mult, Segmented, useToast } from "../components/ui.tsx";
import { lookupChannel, watchChannel } from "../lib/api.ts";
import { type CreatorFormat, gameFolds, mainFormat, monthVsUsual, type WorkingItem, workingNow } from "../lib/creators.ts";
import { ago, compact, multiple, whole } from "../lib/format.ts";
import { keys, useConnection, useCreatorVideos, useIdeas, useVideos, useWatched } from "../lib/hooks.ts";
import { CREATORS_TABS } from "../lib/sections.ts";
import { currentGames } from "../lib/thumbs.ts";
import type { CreatorVideo, ResearchChannel } from "../lib/types.ts";
import { MAX_CREATORS } from "../../supabase/functions/yt-api/scoring.ts";
import { Tabs } from "./Growth.tsx";
import { WideThumb } from "./Thumbnails.tsx";

const todayIso = () => new Date().toISOString().slice(0, 10);
export const youtubeLink = (id: string, format: CreatorFormat) => `https://www.youtube.com/${format === "short" ? "shorts/" : "watch?v="}${id}`;
const formatName = (f: CreatorFormat) => (f === "long" ? "Long-form" : "Shorts");

/** The owner's games, then the games their creators are followed for, once each. */
export function creatorGameChoices(myGames: string[], channels: ResearchChannel[]): string[] {
  const out = [...myGames];
  for (const c of channels) {
    const g = c.creator_game?.trim();
    if (g && !out.some((o) => o.toLowerCase() === g.toLowerCase())) out.push(g);
  }
  return out;
}

export function CreatorPic({ c, size = 44 }: { c: Pick<ResearchChannel, "thumbnail_url" | "title">; size?: number }) {
  return c.thumbnail_url
    ? <img className="creator-pic" src={c.thumbnail_url} alt="" loading="lazy" style={{ width: size, height: size }} />
    : <span className="creator-pic" aria-hidden="true" style={{ width: size, height: size }}>{(c.title ?? "?").slice(0, 1)}</span>;
}

export function Creators({ tab }: { tab: string }) {
  const watched = useWatched();
  const labels = useCreatorVideos();
  const connection = useConnection();
  const videos = useVideos();
  const ideas = useIdeas();
  const [now] = useState(() => new Date());
  const [adding, setAdding] = useState<{ game: string | null; kind: "variety" | "game" } | null>(null);
  const connected = connection.data?.youtube_connected === true;
  const channels = useMemo(() => watched.data ?? [], [watched.data]);
  const myGames = useMemo(() => currentGames(videos.data ?? [], ideas.data ?? [], todayIso()), [videos.data, ideas.data]);
  const byId = useMemo(() => new Map((labels.data ?? []).map((l) => [l.id, l])), [labels.data]);
  const variety = channels.filter((c) => !c.creator_game?.trim());
  const folds = useMemo(() => gameFolds(channels, myGames), [channels, myGames]);
  const onGames = tab === "games";

  return (
    <>
      <div className="page-head">
        <h1>Creators</h1>
        <button type="button" className="btn btn-primary" onClick={() => setAdding({ kind: onGames ? "game" : "variety", game: null })}>Add a creator</button>
      </div>

      {connection.data && !connected ? (
        <div className="notice" style={{ marginBottom: 16 }}>
          <span className="grow">Creators update once YouTube is connected again.</span>
          <a className="btn btn-small" href="#/settings">Fix it in Settings</a>
        </div>
      ) : null}

      {watched.isLoading ? <Loading /> : watched.error ? <ErrorNote error={watched.error} retry={() => void watched.refetch()} /> : (
        <>
          <WorkingNow channels={channels} labels={byId} now={now} />
          <Tabs label="Creators" base="/creators" current={onGames ? "games" : ""} tabs={CREATORS_TABS} />
          {onGames ? (
            folds.length === 0 ? (
              <div className="panel empty">
                <h3>No game creators yet</h3>
                <p>Add the creators who own a game you play, to see how that game is doing.</p>
                <button type="button" className="btn" onClick={() => setAdding({ kind: "game", game: null })}>Add a creator</button>
              </div>
            ) : (
              <div className="stack">
                {folds.map((f) => (
                  <Fold key={f.game} title={f.game} summary={`${f.creators.length} creator${f.creators.length === 1 ? "" : "s"}`} rememberAs={`yt-creators-game-${f.game.toLowerCase()}`}>
                    <div className="panel">{f.creators.map((c) => <CreatorLine key={c.id} c={c} now={now} />)}</div>
                    <button type="button" className="btn btn-small" style={{ marginTop: 10 }} onClick={() => setAdding({ kind: "game", game: f.game })}>Add to {f.game}</button>
                  </Fold>
                ))}
              </div>
            )
          ) : variety.length === 0 ? (
            <div className="panel empty">
              <h3>No variety creators yet</h3>
              <p>Add the creators who play lots of games, the ones you want to be like.</p>
              <button type="button" className="btn" onClick={() => setAdding({ kind: "variety", game: null })}>Add a creator</button>
            </div>
          ) : (
            <div className="panel">{variety.map((c) => <CreatorLine key={c.id} c={c} now={now} />)}</div>
          )}
        </>
      )}

      {adding ? (
        <AddCreator
          preset={adding} channels={channels} games={creatorGameChoices(myGames, channels)} connected={connected}
          onClose={() => setAdding(null)}
        />
      ) : null}
    </>
  );
}

function WorkingNow({ channels, labels, now }: { channels: ResearchChannel[]; labels: Map<string, CreatorVideo>; now: Date }) {
  const long = useMemo(() => workingNow(channels, "long", now), [channels, now]);
  const short = useMemo(() => workingNow(channels, "short", now), [channels, now]);
  const [picked, setPicked] = useState<CreatorFormat | null>(null);
  if (long.length === 0 && short.length === 0) return null;
  const format: CreatorFormat = picked ?? (long.length ? "long" : "short");
  const items = format === "long" ? long : short;
  return (
    <section style={{ marginBottom: 24 }}>
      <div className="section-head">
        <h2>Working right now</h2>
        {long.length && short.length ? (
          <Segmented label="Which videos" value={format} onChange={setPicked} options={[{ value: "long", label: "Long-form" }, { value: "short", label: "Shorts" }]} />
        ) : <span className="small muted">{formatName(format)}, last 30 days</span>}
      </div>
      <div className="working">
        {items.map((w) => <WorkingCard key={w.id} w={w} label={labels.get(w.id)} />)}
      </div>
    </section>
  );
}

function WorkingCard({ w, label }: { w: WorkingItem; label: CreatorVideo | undefined }) {
  const link = youtubeLink(w.id, w.format);
  return (
    <article className="working-card">
      <a className="thumb-card-pic" href={link} target="_blank" rel="noreferrer" aria-label={`Open "${w.title}" on YouTube`}>
        <WideThumb id={w.id} size="medium" />
        <span className="thumb-card-mult"><Mult value={w.score} title={`${multiple(w.score)} their usual views`} /></span>
      </a>
      <a className="title clip2" href={link} target="_blank" rel="noreferrer">{w.title}</a>
      {label?.idea ? <div className="small soft">{label.game ? `${label.game}: ` : ""}{label.idea}</div> : null}
      <div className="small muted">
        <a href={`#/creators/${w.channel_id}`}>{w.channel}</a>, {compact(w.views)} views, {ago(w.published_at)}
      </div>
    </article>
  );
}

function CreatorLine({ c, now }: { c: ResearchChannel; now: Date }) {
  const f = mainFormat(c);
  const vs = monthVsUsual(c, f, now);
  const uploads = (f === "long" ? c.uploads_30d_long : c.uploads_30d_short) ?? 0;
  const waiting = !c.baseline_long_at && !c.baseline_short_at;
  const sub = waiting ? "Waiting for its first update"
    : uploads ? `${formatName(f)} · ${whole(uploads)} in the last 30 days`
    : `No ${f === "long" ? "long-form" : "Shorts"} in the last 30 days`;
  return (
    <a className="creator-line" href={`#/creators/${c.id}`}>
      <CreatorPic c={c} />
      <span className="creator-text">
        <span className="creator-name clip">{c.title ?? c.handle ?? "A creator"}</span>
        <span className="small muted clip">{sub}</span>
      </span>
      {vs === null ? <span className="muted" title="Not enough recent uploads to compare">–</span> : <Mult value={vs} title="Their last 30 days against their usual" />}
    </a>
  );
}

type Found = Awaited<ReturnType<typeof lookupChannel>>["channels"][number];
const ANOTHER = "__another";

function AddCreator(props: {
  preset: { kind: "variety" | "game"; game: string | null };
  channels: ResearchChannel[];
  games: string[];
  connected: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [kind, setKind] = useState(props.preset.kind);
  const [pick, setPick] = useState(props.preset.game ?? props.games[0] ?? ANOTHER);
  const [other, setOther] = useState("");
  const [input, setInput] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const game = kind === "variety" ? null : (pick === ANOTHER ? other : pick).replace(/\s+/g, " ").trim() || null;
  const ready = kind === "variety" || game !== null;
  const isLink = /@|youtube\.com|UC[\w-]{22}/.test(input);
  const following = (id: string) => props.channels.some((c) => c.id === id);

  const find = (e: FormEvent) => {
    e.preventDefault();
    if (input.trim().length < 2 || busy) return;
    setBusy("find");
    setError(null);
    lookupChannel(input.trim()).then(
      (res) => {
        setFound(res.channels);
        queryClient.setQueryData(keys.quota, res.quota.used_today);
        setBusy(null);
      },
      (err) => { setError(err); setBusy(null); },
    );
  };

  const add = (c: Found) => {
    setBusy(c.id);
    setError(null);
    watchChannel(c.id, game).then(
      async (res) => {
        queryClient.setQueryData(keys.quota, res.quota.used_today);
        await queryClient.invalidateQueries({ queryKey: keys.watched });
        toast(`Now following ${c.title}.`);
        setBusy(null);
      },
      (err) => { setError(err); setBusy(null); },
    );
  };

  return (
    <Drawer title="Add a creator" onClose={props.onClose}>
      <div className="stack">
        <div className="field">
          <span>Who are they?</span>
          <Segmented label="Who are they?" value={kind} onChange={setKind} options={[{ value: "variety", label: "Variety creator" }, { value: "game", label: "Plays one game" }]} />
        </div>
        {kind === "game" ? (
          <label className="field">
            <span>Which game?</span>
            <select className="select input" value={pick} onChange={(e) => setPick(e.target.value)}>
              {props.games.map((g) => <option key={g} value={g}>{g}</option>)}
              <option value={ANOTHER}>Another game…</option>
            </select>
          </label>
        ) : null}
        {kind === "game" && pick === ANOTHER ? (
          <label className="field">
            <span>Game name</span>
            <input className="input" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Like Cuphead" maxLength={100} />
          </label>
        ) : null}

        {!props.connected ? (
          <div className="notice"><span className="grow">Connect YouTube in Settings to add creators.</span><a className="btn btn-small" href="#/settings">Settings</a></div>
        ) : null}

        <form className="stack" onSubmit={find}>
          <div className="quick-add">
            <input className="input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Name, @handle or link" aria-label="Creator to find" maxLength={200} />
            <button type="submit" className="btn btn-primary" disabled={!props.connected || busy !== null || input.trim().length < 2}>{busy === "find" ? "Looking" : "Find"}</button>
          </div>
          <p className="small muted">
            {isLink ? "A handle or link costs next to nothing." : "A handle or link costs next to nothing. Searching by name uses 1% of today's free lookups."}
            {" "}You follow {whole(props.channels.length)} of {MAX_CREATORS}.
          </p>
        </form>

        {error ? <ErrorNote error={error} /> : null}

        {found ? (
          found.length === 0 ? <p className="soft">YouTube found no channel for that. Try the @handle from their channel page.</p> : (
            <div>
              {found.map((c) => (
                <div key={c.id} className="row" style={{ padding: "10px 0", borderTop: "1px solid var(--line)", gap: 10 }}>
                  <CreatorPic c={c} size={36} />
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="clip" style={{ fontWeight: 600 }}>{c.title}</div>
                    <div className="small muted clip">{c.handle ? `${c.handle}, ` : ""}{c.subscribers_hidden ? "Subscribers hidden" : `${compact(c.subscribers)} subscribers`}</div>
                  </div>
                  {c.watched || following(c.id)
                    ? <span className="small muted">Following</span>
                    : <button type="button" className="btn btn-small" disabled={busy !== null || !ready} title={ready ? undefined : "Pick the game first"} onClick={() => add(c)}>{busy === c.id ? "Adding" : "Add"}</button>}
                </div>
              ))}
              {!ready ? <p className="small muted">Type the game's name first.</p> : null}
            </div>
          )
        ) : null}
      </div>
    </Drawer>
  );
}
