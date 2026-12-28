// The daily check-in: what the owner sees first each day. A greeting and the date, a quote of the day
// from their own lines to remember, what is on today, the week ahead, and how the channel moved. The
// owner asked for "a daily startup at the beginning of the day, where I can get my schedule, get a daily
// quote, get what's going on today, maybe what's upcoming in the week".
//
// The quote comes from the owner's own lines, never a made-up or misremembered famous one: the same line
// on every device that day, every line once before any comes round again.

import { notePages, type NoteLike } from "./notebook.ts";
import { day } from "./format.ts";
import type { Connection, Idea } from "./types.ts";

export interface CheckLine { text: string; href?: string; note?: string }

const DAY_MS = 86_400_000;
const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso}T12:00:00Z`) / DAY_MS);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const weekday = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });

/** "Good morning" before noon, "Good afternoon" until 5, then "Good evening". */
export const greeting = (hour: number) => (hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");

/** "Sunday, November 29". */
export const dateLabel = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

export interface Quote { lines: string[]; from: string }

/**
 * Today's quote: one of the owner's own lines (a part of one written in parts), the same all day and on
 * every device, going through every line before any repeats. A part that is a to-do list is left out:
 * a box to tick is not a quote.
 */
export function quoteOfTheDay(notes: (NoteLike & { topic?: string | null; created_at?: string })[], today: string): Quote | null {
  const pool = [...notes]
    .sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id))
    .flatMap((n) => notePages(n).map((p) => ({ note: n, ...p })))
    .filter((p) => !/^\s*[-*•]\s+\[[ xX]\]/m.test(p.part === null ? p.body : `${p.heading}\n${p.body}`))
    .map((p) => {
      const text = p.part === null ? p.body : `${p.heading}\n${p.body}`;
      const lines = text.split("\n").map((l) => l.replace(/^\s*[-*•]\s+/, "").trim()).filter(Boolean);
      const from = [p.note.source?.trim(), p.note.topic?.trim()].filter(Boolean).join(" · ") || "Your lines to remember";
      return { lines, from };
    })
    .filter((q) => q.lines.length > 0);
  if (!pool.length) return null;
  const n = dayNumber(today);
  return pool[((n % pool.length) + pool.length) % pool.length];
}

type Making = Pick<Idea, "id" | "title" | "target_date" | "status">;

/** "Due today", "2 days late", "Due in 5 days", or null with no date. */
function due(date: string | null, today: string): string | null {
  if (!date) return null;
  const days = dayNumber(date.slice(0, 10)) - dayNumber(today);
  if (days < 0) return `${-days} ${days === -1 ? "day" : "days"} late`;
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  return `Due in ${days} days`;
}

/**
 * What is on today: the one video to work on (due soonest) and its next step, anything else due today or
 * late, the daily idea swings until all are done, and the uploads the owner's own rhythm says are due.
 * `making` comes in Making now's order; `nextOf` gives a video's next step and the link that does it.
 */
export function todayLines(input: {
  today: string;
  making: Making[];
  nextOf: (idea: Making) => { text: string; href: string };
  swingsDone: number;
  swingsTotal: number;
  rhythm: { label: string; late: boolean; dueToday: boolean; since: number | null }[];
}): CheckLine[] {
  const lines: CheckLine[] = [];
  const [focus, ...rest] = input.making;
  if (focus) {
    const step = input.nextOf(focus);
    lines.push({ text: `${focus.title}: ${step.text}`, href: step.href, note: due(focus.target_date, input.today) ?? undefined });
    const alsoDue = rest.filter((i) => i.target_date && i.target_date.slice(0, 10) <= input.today);
    if (alsoDue.length) {
      lines.push({ text: `Also due: ${alsoDue.map((i) => i.title).join(", ")}`, href: `#/ideas?edit=${alsoDue[0].id}` });
    }
  } else {
    lines.push({ text: "Nothing is being made right now. Pick an idea to make.", href: "#/ideas" });
  }
  if (input.swingsDone < input.swingsTotal) {
    lines.push({ text: `Daily idea swings: ${input.swingsDone} of ${input.swingsTotal} done`, href: "#/ideas/swings" });
  }
  const owed = input.rhythm.filter((r) => r.late || r.dueToday);
  if (owed.length) {
    const words = owed.map((r) => (r.since === null ? r.label : `${r.label} (${r.since} ${r.since === 1 ? "day" : "days"} since the last)`));
    lines.push({ text: `By your upload rhythm, due now: ${words.join(", ")}`, href: "#/goals" });
  }
  return lines;
}

/**
 * The week ahead: every dated video and goal in the next 7 days, a line per day, in order. With nothing
 * dated this week it says so, and names the next dated thing after it.
 */
export function weekLines(input: {
  today: string;
  ideas: Making[];
  goals: { title: string; due_on: string | null }[];
}): CheckLine[] {
  const end = addDays(input.today, 7);
  const items = [
    ...input.ideas.filter((i) => i.target_date).map((i) => ({ date: i.target_date!.slice(0, 10), text: `${i.title} is due`, href: `#/ideas?edit=${i.id}` })),
    ...input.goals.filter((g) => g.due_on).map((g) => ({ date: g.due_on!.slice(0, 10), text: `Goal: ${g.title}`, href: "#/goals" })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const week = items.filter((x) => x.date > input.today && x.date <= end);
  if (!week.length) {
    const later = items.find((x) => x.date > end);
    return [
      { text: "Nothing has a date in the next 7 days." },
      ...(later ? [{ text: `Next after that: ${later.text.replace(/ is due$/, "")}, ${day(later.date)}`, href: later.href }] : []),
    ];
  }
  const byDay = new Map<string, typeof week>();
  for (const x of week) byDay.set(x.date, [...(byDay.get(x.date) ?? []), x]);
  return [...byDay.entries()].map(([date, list]) => ({
    text: list.length > 1 && list.every((x) => x.text.endsWith(" is due"))
      ? `${list.map((x) => x.text.replace(/ is due$/, "")).join(" and ")} are due`
      : list.map((x) => x.text).join("; "),
    href: list[0].href,
    note: `${weekday(date)}, ${day(date)}`,
  }));
}

/**
 * The warning that opens the check-in when YouTube is not feeding the dashboard: the sign-in dropped (Google
 * refused it), it was never made, or it is connected but nothing has synced for over a day and a half (the
 * sync runs every 6 hours). Says since when, so the owner knows everything below is stale. Null when all is well.
 * The owner missed a dropped connection for two weeks while the check-in hid the notice under "Start my day".
 */
export function connectionWarning(
  conn: Pick<Connection, "youtube_connected" | "connection_error"> | undefined,
  lastSync: string | null,
  now: Date,
): { title: string; lines: string[] } | null {
  if (!conn) return null;
  const since = lastSync ? `Nothing has updated since ${day(lastSync)}: your numbers, idea scores and suggestions.` : null;
  if (conn.connection_error) {
    return { title: "YouTube is disconnected", lines: [conn.connection_error, ...(since ? [since] : [])] };
  }
  if (!conn.youtube_connected) {
    return { title: "YouTube is not connected", lines: ["Connect it in Settings so your numbers update on their own.", ...(since ? [since] : [])] };
  }
  if (lastSync && now.getTime() - Date.parse(lastSync) > 36 * 3_600_000) {
    return { title: "Your numbers have stopped updating", lines: [`The last sync that worked was ${day(lastSync)}.`, "Open Settings and tap Sync now to see what is wrong."] };
  }
  return null;
}
