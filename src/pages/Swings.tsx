// Daily idea swings (Ideas → Daily swings): the owner's 15-minute routine as a run of small cards. Each
// swing is two or three cards with one box on each: write it, tap Next (or swipe) and the next card slides
// in. The swing's timer runs in the corner from the moment the swing starts; time's up only nudges, it never
// stops a save. Once a swing is saved, the next one slides in by itself. Three swings write a new idea under
// its game; the upgrade swing pushes one idea in the 70s with one of the owner's score levers.
//
// The owner asked for it to be "very simple and to the point ... I fill in the box ... and then it swipes me
// to the next thing ... a little timer". The old version was one long form, which they found "clunky".

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, type TouchEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loading, useToast } from "../components/ui.tsx";
import { addSwing, getSwings, saveIdea } from "../lib/api.ts";
import { keys, useIdeas } from "../lib/hooks.ts";
import {
  bestScore, doneOn, localDay, nextSwing, parseSwings, pickUpgrade, streak, swingHint, type SwingKind, type SwingPart, timeLeft,
} from "../lib/swings.ts";
import type { Idea } from "../lib/types.ts";
import { ScoreChips, useIdeaScores } from "./Pulse.tsx";
import { useTemplates } from "./Templates.tsx";

export const swingsKey = ["swings"];
export const useSwings = () => useQuery({ queryKey: swingsKey, queryFn: getSwings });
const message = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong. Try again.");
const SHORT: Record<SwingKind, string> = { full: "Full game", segment: "Segment", short: "Short", upgrade: "Upgrade" };
/** How long the "Saved" card stays before the next swing slides in. */
const SAVED_FOR = 1400;

/** The routine from the owner's own template (the active one with "swing" in its name), or as they first wrote it. */
export function useSwingGuide() {
  const templates = useTemplates();
  return useMemo(() => parseSwings((templates.data ?? []).find((t) => t.active && /swing/i.test(t.name))?.body), [templates.data]);
}

// ---------------------------------------------------------------------------
// Today's progress, kept in this browser: started or not, when each swing's timer began, and what is
// half-written, so leaving the page mid-swing loses nothing.
// ---------------------------------------------------------------------------

interface DayState { started: boolean; clocks: Partial<Record<SwingKind, number>>; drafts: Partial<Record<SwingKind, Record<string, string>>> }
const empty = (): DayState => ({ started: false, clocks: {}, drafts: {} });

function useDay(day: string) {
  const key = `yt-swings-${day}`;
  const [state, setState] = useState<DayState>(() => {
    try { return { ...empty(), ...JSON.parse(localStorage.getItem(key) ?? "{}") }; } catch { return empty(); }
  });
  const update = useCallback((change: (s: DayState) => DayState) => setState((s) => {
    const next = change(s);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  }), [key]);
  return {
    state,
    start: () => update((s) => ({ ...s, started: true })),
    /** When this swing's timer began; it begins the first time the swing is shown. */
    clock: (kind: SwingKind) => state.clocks[kind],
    startClock: (kind: SwingKind) => update((s) => (s.clocks[kind] ? s : { ...s, clocks: { ...s.clocks, [kind]: Date.now() } })),
    draft: (kind: SwingKind) => state.drafts[kind] ?? {},
    setDraft: (kind: SwingKind, patch: Record<string, string>) => update((s) => ({ ...s, drafts: { ...s.drafts, [kind]: { ...s.drafts[kind], ...patch } } })),
    clear: (kind: SwingKind) => update((s) => {
      const drafts = { ...s.drafts };
      delete drafts[kind];
      const clocks = { ...s.clocks };
      delete clocks[kind];
      return { ...s, drafts, clocks };
    }),
  };
}
type Day = ReturnType<typeof useDay>;

export function DailySwings() {
  const guide = useSwingGuide();
  const swings = useSwings();
  const ideas = useIdeas();
  const today = localDay();
  const day = useDay(today);
  const rows = swings.data ?? [];
  const done = doneOn(rows, today);
  const order = guide.parts.map((p) => p.kind);
  const [chosen, setChosen] = useState<SwingKind | null>(null);
  // Swings saved on this visit, before the list of today's swings has come back from the server.
  const [justDone, setJustDone] = useState<Set<SwingKind>>(new Set());
  const doneNow = new Set([...done, ...justDone]);
  const active = chosen ?? nextSwing(order, doneNow);
  const part = guide.parts.find((p) => p.kind === active) ?? null;
  // The swing on screen stays put until the owner moves on: today's list coming back from the server
  // (with the swing just saved in it) must not swap the "Saved" card for the next swing early.
  const started = day.state.started || doneNow.size > 0;
  // Only once today's swings have loaded, or it would settle on one already done.
  const loaded = !swings.isLoading;
  useEffect(() => {
    if (loaded && started && chosen === null && active) setChosen(active);
  }, [loaded, started, chosen, active]);
  // The games offered for a new idea: the ones open ideas already sit under, most ideas first.
  const games = useMemo(() => {
    const count = new Map<string, number>();
    for (const i of ideas.data ?? []) if (i.topic && i.status !== "published") count.set(i.topic, (count.get(i.topic) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g).slice(0, 6);
  }, [ideas.data]);

  if (swings.isLoading) return <Loading label="Getting your swings ready" />;
  const finish = (kind: SwingKind) => {
    setJustDone((s) => new Set(s).add(kind));
    day.clear(kind);
    setChosen(nextSwing(order, new Set([...doneNow, kind]), kind));
  };
  // Skip moves on to another open swing; with none left it is not offered.
  const skip = nextSwing(order, doneNow, active ?? undefined) ? (kind: SwingKind) => setChosen(nextSwing(order, doneNow, kind)) : undefined;

  return (
    <div className="sw">
      <Progress parts={guide.parts} done={doneNow} active={started ? active : null} days={streak(rows, today)} onPick={(k) => { day.start(); setChosen(k); }} />
      {!started ? (
        <StartCard parts={guide.parts} onStart={day.start} />
      ) : part === null ? (
        <DoneCard rows={rows.filter((r) => r.day === today)} ideas={ideas.data ?? []} days={streak(rows, today)} />
      ) : part.kind === "upgrade" ? (
        <UpgradeSwing key={`upgrade-${today}`} part={part} levers={guide.levers} today={today} day={day} again={done.has("upgrade")} next={nextSwing(order, new Set([...doneNow, "upgrade"]), "upgrade")} onDone={() => finish("upgrade")} onSkip={skip && (() => skip("upgrade"))} />
      ) : (
        <WriteSwing key={part.kind} part={part} games={games} today={today} day={day} again={done.has(part.kind)} next={nextSwing(order, new Set([...doneNow, part.kind]), part.kind)} onDone={() => finish(part.kind)} onSkip={skip && (() => skip(part.kind))} />
      )}
    </div>
  );
}

/** The four swings as a row of bars: filled when done, outlined for the one open now. Tap one to go to it. */
function Progress({ parts, done, active, days, onPick }: { parts: SwingPart[]; done: Set<SwingKind>; active: SwingKind | null; days: number; onPick: (k: SwingKind) => void }) {
  return (
    <nav className="sw-progress" aria-label="Today's swings">
      <div className="sw-progress-top">
        <span><strong>{done.size} of {parts.length}</strong> done today</span>
        {days > 1 ? <span className="muted">{days} days in a row</span> : null}
      </div>
      <div className="sw-bars">
        {parts.map((p) => (
          <button
            key={p.kind} type="button" className={`sw-bar${done.has(p.kind) ? " done" : ""}${active === p.kind ? " now" : ""}`}
            aria-current={active === p.kind ? "step" : undefined} aria-label={`${p.label}${done.has(p.kind) ? ", done" : ""}`} onClick={() => onPick(p.kind)}
          >
            <span className="sw-bar-line" aria-hidden="true" />
            <span className="sw-bar-name">{done.has(p.kind) ? "✓ " : ""}{SHORT[p.kind]}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}

function StartCard({ parts, onStart }: { parts: SwingPart[]; onStart: () => void }) {
  const total = parts.reduce((n, p) => n + p.minutes, 0);
  return (
    <section className="sw-card sw-start">
      <h2 className="sw-prompt">Ready for today's swings?</h2>
      <p className="sw-sub">{total} minutes. One box at a time, with a timer for each.</p>
      <ol className="sw-plan">
        {parts.map((p) => <li key={p.kind}><span>{p.label}</span><span className="muted">{p.minutes} min</span></li>)}
      </ol>
      <button type="button" className="btn btn-primary sw-go" onClick={onStart}>Start</button>
    </section>
  );
}

/** Seconds left on a swing's timer, ticking. */
function useLeft(startedAt: number | undefined, minutes: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);
  return startedAt ? Math.min(minutes * 60, timeLeft(startedAt, minutes, now)) : minutes * 60;
}

/** The swing's countdown as a ring in the corner. It turns amber near the end and only ever nudges. */
function TimerRing({ left, minutes }: { left: number; minutes: number }) {
  const r = 20, c = 2 * Math.PI * r;
  const share = left / (minutes * 60);
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return (
    <div className={`sw-timer${left === 0 ? " up" : left <= 30 ? " low" : ""}`} role="timer" aria-label={left ? `${clock} left` : "Time's up"}>
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <circle className="sw-timer-track" cx="24" cy="24" r={r} />
        <circle className="sw-timer-fill" cx="24" cy="24" r={r} strokeDasharray={c} strokeDashoffset={c * (1 - share)} transform="rotate(-90 24 24)" />
      </svg>
      <span className="fig">{clock}</span>
    </div>
  );
}

/**
 * One card of a swing: its name, the step dots and the timer on top, one prompt and its box in the middle
 * (sliding in from the side it came from), the buttons at the bottom. A sideways swipe goes on or back.
 */
function StepCard(props: {
  part: SwingPart; day: Day; step: number; steps: number; dir: 1 | -1; prompt: string; again: boolean;
  children: ReactNode; footer: ReactNode; onSwipe: (dir: 1 | -1) => void;
}) {
  const { part, day } = props;
  // The timer starts the first time this swing is shown (and keeps its start time if the page is left).
  const startClock = useRef(day.startClock);
  startClock.current = day.startClock;
  useEffect(() => { startClock.current(part.kind); }, [part.kind]);
  const left = useLeft(day.clock(part.kind), part.minutes);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => {
    const inBox = (e.target as HTMLElement).closest("input, textarea, select");
    touch.current = inBox ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onTouchEnd = (e: TouchEvent) => {
    const s = touch.current;
    touch.current = null;
    if (!s) return;
    const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) props.onSwipe(dx < 0 ? 1 : -1);
  };
  return (
    <section className="sw-card" aria-label={part.label}>
      <header className="sw-head">
        <div className="sw-head-text">
          <p className="sw-kicker">{part.label}</p>
          <div className="sw-dots" aria-label={`Step ${props.step + 1} of ${props.steps}`}>
            {Array.from({ length: props.steps }, (_, i) => <span key={i} className={i < props.step ? "past" : i === props.step ? "now" : undefined} />)}
          </div>
        </div>
        <TimerRing left={left} minutes={part.minutes} />
      </header>
      {left === 0 ? <p className="sw-nudge" role="status">Time's up. Save what you have.</p> : null}
      {props.again && props.step === 0 ? <p className="sw-sub">Done today already. Another one never hurts.</p> : null}
      <div key={props.step} className={`sw-step ${props.dir > 0 ? "in-right" : "in-left"}`} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <h2 className="sw-prompt">{props.prompt}</h2>
        {props.children}
      </div>
      <footer className="sw-foot">{props.footer}</footer>
    </section>
  );
}

/** After a save: a big tick, then the next swing slides in by itself (or straight away on a tap). */
function SavedCard({ text, next, onNext }: { text: string; next: SwingKind | null; onNext: () => void }) {
  // Kept in a ref so the page redrawing (the saved idea coming back from the server) never restarts the wait.
  const go = useRef(onNext);
  go.current = onNext;
  useEffect(() => {
    const timer = window.setTimeout(() => go.current(), SAVED_FOR);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <section className="sw-card sw-saved" role="status">
      <div className="sw-tick" aria-hidden="true">✓</div>
      <h2 className="sw-prompt">Saved</h2>
      <p className="sw-sub">{text}</p>
      <button type="button" className="btn btn-primary sw-go" onClick={onNext}>{next ? `Next: ${SHORT[next]} ›` : "Finish ›"}</button>
    </section>
  );
}

/** Back and Next along the bottom of a card. */
function Foot({ step, onBack, next, nextLabel, canNext, busy, onSkip, hideNext }: { step: number; onBack: () => void; next: () => void; nextLabel: string; canNext: boolean; busy?: boolean; onSkip?: () => void; hideNext?: boolean }) {
  return (
    <>
      {step > 0 ? <button type="button" className="btn btn-quiet" onClick={onBack}>‹ Back</button>
        : onSkip ? <button type="button" className="btn btn-quiet" onClick={onSkip}>Skip</button> : <span />}
      {hideNext ? null : <button type="button" className="btn btn-primary sw-next" disabled={!canNext || busy} onClick={next}>{busy ? "Saving" : nextLabel}</button>}
    </>
  );
}

/** A full game, segmented or Short swing: the title, then the game, then the twist; saved to the ideas. */
function WriteSwing(props: { part: SwingPart; games: string[]; today: string; day: Day; again: boolean; next: SwingKind | null; onDone: () => void; onSkip?: () => void }) {
  const { part, day } = props;
  const queryClient = useQueryClient();
  const toast = useToast();
  const draft = day.draft(part.kind);
  const lastGame = (() => { try { return localStorage.getItem("yt-ideas-game") ?? ""; } catch { return ""; } })();
  const title = draft.title ?? "";
  const game = draft.game ?? lastGame;
  const twist = draft.twist ?? "";
  const set = (patch: Record<string, string>) => day.setDraft(part.kind, patch);
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const hint = swingHint(part.lines);
  const short = part.kind === "short";
  const extra = part.kind === "full" ? { prompt: "What's the twist?", placeholder: "One wipe deletes the save" }
    : part.kind === "segment" ? { prompt: "What makes it worse?", placeholder: "He only sells 3 things" }
    : { prompt: "What happened?", placeholder: "In one line" };
  const canNext = step === 0 ? Boolean(title.trim()) : step === 1 ? Boolean(game.trim()) : true;

  const save = async () => {
    setBusy(true);
    try {
      const idea = await saveIdea({
        title, format: short ? "short" : "long", status: "idea", priority: 2, title_options: [], discovery: null,
        topic: game.trim() || null, concept: twist.trim() ? `- ${twist.trim()}` : null, source: "swing",
      });
      await addSwing({ day: props.today, kind: part.kind, idea_id: idea.id });
      try { if (game.trim()) localStorage.setItem("yt-ideas-game", game.trim()); } catch { /* private mode */ }
      void queryClient.invalidateQueries({ queryKey: keys.ideas });
      void queryClient.invalidateQueries({ queryKey: swingsKey });
      setSaved(game.trim() ? `Under ${game.trim()}, with your ideas.` : "With your ideas.");
    } catch (err) {
      toast(message(err), { error: true });
    }
    setBusy(false);
  };
  const go = (to: number) => { if (to < 0) return; setDir(to > step ? 1 : -1); setStep(to); };
  const next = () => { if (!canNext) return; if (step < 2) go(step + 1); else void save(); };
  if (saved !== null) return <SavedCard text={saved} next={props.next} onNext={props.onDone} />;

  return (
    <StepCard
      part={part} day={day} step={step} steps={3} dir={dir} again={props.again}
      prompt={step === 0 ? (short ? "What's the Short?" : "What's the video?") : step === 1 ? "Which game?" : extra.prompt}
      onSwipe={(d) => (d > 0 ? next() : go(step - 1))}
      footer={<Foot step={step} onBack={() => go(step - 1)} next={next} canNext={canNext} busy={busy} onSkip={props.onSkip} nextLabel={step < 2 ? "Next ›" : "Save idea"} />}
    >
      {step === 0 ? (
        <>
          {hint.about.length ? <p className="sw-sub">{hint.about.join(". ")}</p> : null}
          <input
            className="input sw-input" autoFocus value={title} maxLength={200} aria-label={short ? "The Short" : "The video"}
            placeholder={short ? "One moment, one story" : "Your title"}
            onChange={(e) => set({ title: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") next(); }}
          />
          {hint.formula || hint.example ? (
            <div className="sw-hint">
              {hint.formula ? <p><span className="sw-hint-label">Formula</span>{hint.formula}</p> : null}
              {hint.example ? <p><span className="sw-hint-label">Example</span>{hint.example}</p> : null}
            </div>
          ) : null}
        </>
      ) : step === 1 ? (
        <>
          {props.games.length ? (
            <div className="sw-choices" role="group" aria-label="Your games">
              {props.games.map((g) => (
                <button
                  key={g} type="button" className="sw-choice" aria-pressed={game === g}
                  onClick={() => { set({ game: g }); window.setTimeout(() => go(2), 220); }}
                >
                  {g}
                </button>
              ))}
            </div>
          ) : null}
          <input
            className="input sw-input" value={props.games.includes(game) ? "" : game} maxLength={80} aria-label="Another game"
            placeholder={props.games.length ? "Or type another game" : "The game"}
            onChange={(e) => set({ game: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") next(); }}
          />
        </>
      ) : (
        <>
          <p className="sw-sub">Optional. One line is plenty.</p>
          <input
            className="input sw-input" autoFocus value={twist} maxLength={200} aria-label={extra.prompt} placeholder={extra.placeholder}
            onChange={(e) => set({ twist: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") next(); }}
          />
          <p className="sw-recap"><span className="muted">Saving:</span> {title.trim()}{game.trim() ? <span className="muted"> · {game.trim()}</span> : null}</p>
        </>
      )}
    </StepCard>
  );
}

/** The upgrade swing: today's idea in the 70s, then a lever (or two), then the better title. */
function UpgradeSwing(props: { part: SwingPart; levers: string[]; today: string; day: Day; again: boolean; next: SwingKind | null; onDone: () => void; onSkip?: () => void }) {
  const { part, day } = props;
  const ideas = useIdeas();
  const scores = useIdeaScores(ideas.data ?? []);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [skip, setSkip] = useState<string[]>([]);
  const idea = useMemo(
    () => pickUpgrade(ideas.data ?? [], (id) => bestScore(scores.get(id)), props.today, skip),
    [ideas.data, scores, props.today, skip],
  );
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [title, setTitle] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const newTitle = (title ?? idea?.title ?? "").trim();
  const names = [...ticked].sort().map((i) => props.levers[i].split(":")[0].trim());
  const canNext = step === 0 ? Boolean(idea) : step === 1 ? ticked.size > 0 : Boolean(newTitle);
  const another = () => {
    if (idea) setSkip((s) => [...s, idea.id]);
    setTicked(new Set());
    setTitle(null);
  };
  const save = async (it: Idea) => {
    setBusy(true);
    try {
      const note = `- Upgrade swing (${props.today}): ${names.join("; ")}`;
      const renamed = newTitle && newTitle !== it.title;
      // The old title is kept as an option, so nothing the owner wrote is lost.
      const options = renamed ? [it.title, ...(it.title_options ?? []).filter((o) => o !== it.title && o !== newTitle)].slice(0, 5) : it.title_options ?? [];
      await saveIdea({ id: it.id, title: renamed ? newTitle : it.title, title_options: options, notes: [it.notes?.trim(), note].filter(Boolean).join("\n") });
      await addSwing({ day: props.today, kind: "upgrade", idea_id: it.id, levers: names });
      void queryClient.invalidateQueries({ queryKey: keys.ideas });
      void queryClient.invalidateQueries({ queryKey: swingsKey });
      setSaved(renamed ? "The old title is kept in Other titles. Its scores update as it's checked again." : "The lever is noted on the idea.");
    } catch (err) {
      toast(message(err), { error: true });
    }
    setBusy(false);
  };
  const go = (to: number) => { if (to < 0) return; setDir(to > step ? 1 : -1); setStep(to); };
  const next = () => { if (!canNext || !idea) return; if (step < 2) go(step + 1); else void save(idea); };
  if (saved !== null) return <SavedCard text={saved} next={props.next} onNext={props.onDone} />;
  const hint = swingHint(part.lines);

  return (
    <StepCard
      part={part} day={day} step={step} steps={3} dir={dir} again={props.again}
      prompt={step === 0 ? "Today's idea to upgrade" : step === 1 ? "Pick a lever" : "Write the better title"}
      onSwipe={(d) => (d > 0 ? next() : go(step - 1))}
      footer={<Foot step={step} onBack={() => go(step - 1)} next={next} canNext={canNext} busy={busy} onSkip={props.onSkip} hideNext={!idea} nextLabel={step === 0 ? "Upgrade this ›" : step === 1 ? "Next ›" : "Save upgrade"} />}
    >
      {!idea ? (
        <p className="sw-sub">None of your ideas has a score yet. Scores fill in as each idea is checked against YouTube.{props.onSkip ? " Skip this one for today." : " That was the last swing for today."}</p>
      ) : step === 0 ? (
        <>
          {hint.about.length ? <p className="sw-sub">{hint.about.join(". ")}</p> : null}
          <div className="sw-idea">
            <p className="sw-idea-title">{idea.title}</p>
            {idea.topic ? <p className="small muted">{idea.topic}</p> : null}
            <ScoreChips scores={scores.get(idea.id)} />
          </div>
          <button type="button" className="btn btn-quiet sw-another" onClick={another}>Pick another idea</button>
        </>
      ) : step === 1 ? (
        <div className="sw-choices stacked" role="group" aria-label="Score levers">
          {props.levers.map((l, i) => {
            const [name, ...rest] = l.split(":");
            return (
              <button
                key={i} type="button" className="sw-choice lever" aria-pressed={ticked.has(i)}
                onClick={() => setTicked((t) => { const n = new Set(t); if (n.has(i)) n.delete(i); else n.add(i); return n; })}
              >
                <strong>{name.trim()}</strong>
                {rest.length ? <span>{rest.join(":").trim()}</span> : null}
              </button>
            );
          })}
        </div>
      ) : (
        <>
          <p className="sw-recap"><span className="muted">Now:</span> {idea.title}</p>
          <p className="sw-recap"><span className="muted">Lever:</span> {names.join(", ")}</p>
          <input
            className="input sw-input" autoFocus value={title ?? idea.title} maxLength={200} aria-label="The better title"
            onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") next(); }}
          />
          <p className="sw-sub">The old title stays in Other titles.</p>
        </>
      )}
    </StepCard>
  );
}

function DoneCard({ rows, ideas, days }: { rows: { kind: SwingKind; idea_id: string | null }[]; ideas: Idea[]; days: number }) {
  return (
    <section className="sw-card sw-saved">
      <div className="sw-tick" aria-hidden="true">✓</div>
      <h2 className="sw-prompt">All done for today</h2>
      <p className="sw-sub">{days > 1 ? `${days} days in a row. ` : ""}See you tomorrow.</p>
      {rows.length ? (
        <ul className="sw-list">
          {rows.map((r, i) => {
            const idea = ideas.find((x) => x.id === r.idea_id);
            return <li key={i}><span className="muted">{SHORT[r.kind]}</span>{idea ? <a href={`#/ideas?edit=${idea.id}`}>{idea.title}</a> : <span>Saved</span>}</li>;
          })}
        </ul>
      ) : null}
    </section>
  );
}

/** One line on Home until today's swings are done; then it is left out. */
export function SwingsLine() {
  const swings = useSwings();
  if (swings.isLoading || swings.error) return null;
  const done = doneOn(swings.data ?? [], localDay()).size;
  if (done >= 4) return null;
  return (
    <a className="swings-line" href="#/ideas/swings">
      <span><strong>Daily idea swings</strong> <span className="muted">· {done} of 4 today</span></span>
      <span className="btn btn-small">{done ? "Keep going" : "Swing"}</span>
    </a>
  );
}
