// The daily check-in (Home, the first time the app opens each day): a greeting and the date, a quote of
// the day from the owner's own lines, what is on today, the week ahead and how the channel moved, then
// "Start my day" folds it to one line for the rest of the day. The owner asked for "a daily startup at
// the beginning of the day ... a daily check-in every day".

import { useMemo, useState } from "react";
import { Loading } from "../components/ui.tsx";
import { type CheckLine, connectionWarning, dateLabel, greeting, quoteOfTheDay, todayLines, weekLines } from "../lib/checkin.ts";
import { useGoals } from "../lib/growth.ts";
import { useConnection, useDaily, useIdeas, useSyncRuns, useVideos } from "../lib/hooks.ts";
import { makingOrder, nextStep } from "../lib/nextStep.ts";
import { weekNote } from "../lib/pulse.ts";
import { rhythmStatus } from "../lib/rhythm.ts";
import { doneOn, localDay } from "../lib/swings.ts";
import { inMaking, stepHref, usePieceCounts } from "./MakingNow.tsx";
import { useNotes } from "./Notes.tsx";
import { useRhythm } from "./Rhythm.tsx";
import { useSwingGuide, useSwings } from "./Swings.tsx";

const KEPT = "yt-checkin-day";
const doneDay = () => { try { return localStorage.getItem(KEPT); } catch { return null; } };
const UPLOAD: Record<string, string> = { long: "a video", short: "a Short", live: "a stream" };

/** Whether today's check-in is open: it is, until "Start my day" on this browser today. */
export function useCheckIn() {
  const today = localDay();
  const [closedOn, setClosedOn] = useState(doneDay);
  const keep = (value: string) => {
    setClosedOn(value);
    try { localStorage.setItem(KEPT, value); } catch { /* private mode */ }
  };
  return { open: closedOn !== today, start: () => keep(today), reopen: () => keep("") };
}

export function DailyCheckIn({ onStart }: { onStart: () => void }) {
  const ideas = useIdeas();
  const notes = useNotes();
  const counts = usePieceCounts();
  const swings = useSwings();
  const guide = useSwingGuide();
  const rhythm = useRhythm();
  const videos = useVideos();
  const goals = useGoals();
  const daily = useDaily();
  const connection = useConnection();
  const runs = useSyncRuns();
  const today = localDay();
  const lastOk = runs.data?.find((r) => r.status === "ok" || r.status === "partial");
  const warning = connectionWarning(connection.data, lastOk ? lastOk.finished_at ?? lastOk.started_at : null, new Date());

  const brief = useMemo(() => {
    const all = ideas.data ?? [];
    const making = makingOrder(all.filter(inMaking));
    const now = Date.now();
    const owed = (rhythm.data ?? []).filter((r) => r.active).map((r) => {
      const s = rhythmStatus(r, videos.data ?? [], now);
      return { label: UPLOAD[r.format] ?? r.format, late: s.late, dueToday: !s.late && s.since !== null && s.since >= r.every_days, since: s.since };
    });
    const openGoals = (goals.data ?? []).filter((g) => !g.done_at);
    return {
      quote: quoteOfTheDay(notes.data ?? [], today),
      today: todayLines({
        today, making, swingsDone: doneOn(swings.data ?? [], today).size, swingsTotal: guide.parts.length, rhythm: owed,
        nextOf: (idea) => {
          const full = all.find((i) => i.id === idea.id)!;
          const step = nextStep(full, counts.data?.get(idea.id) ?? { cuts: 0, thumbs: 0 });
          return { text: step.text, href: stepHref(idea.id, step.place) };
        },
      }),
      week: weekLines({ today, ideas: making, goals: openGoals }),
      channel: weekNote({ videos: videos.data ?? [], daily: daily.data ?? [], ideas: all, today, goals: [], rhythmShown: true, next: false }),
    };
  }, [ideas.data, notes.data, counts.data, swings.data, guide, rhythm.data, videos.data, goals.data, daily.data, today]);

  if (ideas.isLoading || notes.isLoading || videos.isLoading) return <Loading label="Getting your day ready" />;
  return (
    <section className="checkin" aria-label="Daily check-in">
      {warning ? (
        <div className="checkin-alert" role="alert">
          <p className="checkin-alert-title">{warning.title}</p>
          {warning.lines.map((l) => <p key={l}>{l}</p>)}
          <a className="btn btn-primary" href="#/settings">Fix it in Settings</a>
        </div>
      ) : null}
      <header>
        <p className="checkin-hello">{greeting(new Date().getHours())}</p>
        <h2 className="checkin-date">{dateLabel(today)}</h2>
      </header>
      {brief.quote ? (
        <figure className="checkin-quote">
          <figcaption className="checkin-label">Quote of the day</figcaption>
          <blockquote>{brief.quote.lines.map((l, i) => <p key={i}>{l}</p>)}</blockquote>
          <p className="checkin-from">{brief.quote.from}</p>
        </figure>
      ) : null}
      <Block title="Today" lines={brief.today} />
      <Block title="This week" lines={brief.week} />
      {brief.channel.length ? <Block title="Your channel" lines={brief.channel} /> : null}
      <button type="button" className="btn btn-primary checkin-go" onClick={onStart}>Start my day</button>
    </section>
  );
}

function Block({ title, lines }: { title: string; lines: CheckLine[] }) {
  return (
    <section className="checkin-block">
      <h3 className="checkin-label">{title}</h3>
      <ul>
        {lines.map((l) => {
          const body = (
            <span className="checkin-text">
              {l.note ? <span className="checkin-note">{l.note}</span> : null}
              <span>{l.text}</span>
            </span>
          );
          return (
            <li key={l.text}>
              {l.href ? <a className="checkin-row" href={l.href}>{body}<span className="checkin-go-arrow" aria-hidden="true">›</span></a> : <div className="checkin-row">{body}</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** After "Start my day": one line at the top of Home that opens the check-in again. */
export function CheckInLine({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="checkin-line" onClick={onOpen}>
      <span>Today's check-in</span>
      <span className="small muted">{dateLabel(localDay())}</span>
    </button>
  );
}
