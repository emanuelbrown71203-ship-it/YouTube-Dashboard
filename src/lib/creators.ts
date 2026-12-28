// Creators: the variety creators the owner wants to be like and the creators who own one of their
// games. What each list line says, what is working right now, and how the games are filed.
// Shorts and long-form are never ranked or averaged together: everything here works on one format.

import { ageDays, creatorHits, creatorShownIds, median, minOutlierViews, type ScoredUpload } from "../../supabase/functions/yt-api/scoring.ts";
import { compact } from "./format.ts";
import type { ResearchChannel } from "./types.ts";

export type CreatorFormat = "long" | "short";

const recentOf = (c: ResearchChannel, f: CreatorFormat) => (f === "long" ? c.recent_long : c.recent_short) ?? [];
const typicalOf = (c: ResearchChannel, f: CreatorFormat) => (f === "long" ? c.typical_long : c.typical_short);
const uploadsOf = (c: ResearchChannel, f: CreatorFormat) => (f === "long" ? c.uploads_30d_long : c.uploads_30d_short) ?? 0;

/** They have uploads stored in this format. */
export const hasFormat = (c: ResearchChannel, f: CreatorFormat): boolean => recentOf(c, f).length > 0;

/** The format they post most in the last 30 days; on a tie the one they post at all, long-form first. */
export function mainFormat(c: ResearchChannel): CreatorFormat {
  const long = uploadsOf(c, "long");
  const short = uploadsOf(c, "short");
  if (long !== short) return long > short ? "long" : "short";
  return !hasFormat(c, "long") && hasFormat(c, "short") ? "short" : "long";
}

/** How their uploads from 3 to 30 days ago did against their usual; newer ones have not had time. */
export function monthVsUsual(c: ResearchChannel, f: CreatorFormat, now: Date): number | null {
  const typical = typicalOf(c, f);
  if (!typical || typical <= 0) return null;
  const views = recentOf(c, f).filter((r) => {
    const age = ageDays(r.published_at, now);
    return age >= 3 && age <= 30;
  }).map((r) => r.views);
  const mid = median(views);
  return mid === null ? null : Math.round((100 * mid) / typical) / 100;
}

export interface WorkingItem extends ScoredUpload {
  channel_id: string;
  channel: string;
  format: CreatorFormat;
}

/** The hits from the last 30 days across every creator, in one format, the biggest first. */
export function workingNow(channels: ResearchChannel[], f: CreatorFormat, now: Date, limit = 3): WorkingItem[] {
  return channels
    .flatMap((c) => creatorHits(recentOf(c, f), typicalOf(c, f), f, now)
      .filter((h) => ageDays(h.published_at, now) <= 30)
      .map((h) => ({ ...h, channel_id: c.id, channel: c.title ?? "", format: f })))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

const gameKey = (game: string) => game.trim().replace(/\s+/g, " ").toLowerCase();

/** Game creators filed by game, under the owner's spelling: the owner's games first, then the rest A to Z. */
export function gameFolds(channels: ResearchChannel[], myGames: string[]): { game: string; creators: ResearchChannel[] }[] {
  const folds = new Map<string, { game: string; creators: ResearchChannel[] }>();
  for (const c of channels) {
    if (!c.creator_game?.trim()) continue;
    const key = gameKey(c.creator_game);
    const name = myGames.find((g) => gameKey(g) === key) ?? c.creator_game.trim().replace(/\s+/g, " ");
    const fold = folds.get(key) ?? { game: name, creators: [] };
    fold.creators.push(c);
    folds.set(key, fold);
  }
  const rank = (game: string) => {
    const at = myGames.findIndex((g) => gameKey(g) === gameKey(game));
    return at === -1 ? Number.MAX_SAFE_INTEGER : at;
  };
  return [...folds.values()].sort((a, b) => rank(a.game) - rank(b.game) || a.game.localeCompare(b.game));
}

/** Their uploads in one format, newest first, each against their usual. 0 (not judged) when there is no
 *  usual yet, or when the upload was under 3 days old when its views were noted: it had barely started. */
export function latestUploads(c: ResearchChannel, f: CreatorFormat): ScoredUpload[] {
  const typical = typicalOf(c, f);
  const noted = Date.parse((f === "long" ? c.baseline_long_at : c.baseline_short_at) ?? "") || Date.now();
  return recentOf(c, f).map((r) => {
    const young = noted - Date.parse(r.published_at) < 3 * 86_400_000;
    return { ...r, score: typical && typical > 0 && !young ? Math.round((100 * r.views) / typical) / 100 : 0 };
  });
}

const DAY = 86_400_000;

/** Subscribers gained over about the last 30 days, from the daily snapshots (two at least 25 days apart). */
export function subscriberGain(rows: { date: string; subscribers: number | null }[]): number | null {
  const known = rows.filter((r) => r.subscribers !== null);
  const last = known.at(-1);
  if (!last) return null;
  const cutoff = Date.parse(last.date) - 25 * DAY;
  const base = [...known].reverse().find((r) => Date.parse(r.date) <= cutoff && Date.parse(r.date) >= Date.parse(last.date) - 40 * DAY);
  return base ? (last.subscribers as number) - (base.subscribers as number) : null;
}

/** A typed game, spelled the way it is already spelled in `known` (the owner's games first), else tidied. */
export function snapGame(typed: string | null | undefined, known: string[]): string | null {
  const tidy = (typed ?? "").trim().replace(/\s+/g, " ").slice(0, 100);
  if (!tidy) return null;
  return known.find((k) => gameKey(k) === gameKey(tidy)) ?? tidy;
}

/** The owner's games, then the games their creators are followed for, once each whatever the case. */
export function creatorGameChoices(myGames: string[], channels: Pick<ResearchChannel, "creator_game">[]): string[] {
  const out = [...myGames];
  for (const c of channels) {
    const g = snapGame(c.creator_game, out);
    if (g && !out.includes(g)) out.push(g);
  }
  return out;
}

/** The game "Make my version" files the owner's idea under: the AI's reading of the hit, else the creator's
 *  game, in the owner's spelling so the board and the idea's score find it. */
export function hitGame(label: { game: string | null } | undefined, c: { creator_game: string | null }, known: string[] = []): string | null {
  return snapGame(label?.game?.trim() || c.creator_game, known);
}

/** The videos a creator's page shows (their newest per format and every hit), for the AI's notes on them. */
export function creatorPageIds(c: ResearchChannel, now: Date): string[] {
  const ids = (["long", "short"] as const).flatMap((f) => creatorShownIds(recentOf(c, f), typicalOf(c, f), f, now));
  return [...new Set(ids)];
}

/** What their hits say when there are none: a usual not known yet is not the same as no hits. */
export function noHitsLine(typical: number | null | undefined, f: CreatorFormat): string {
  return typical
    ? `No hits in the last 6 months over ${compact(minOutlierViews(f))} views.`
    : "Their usual is not known yet (it needs 5 uploads), so hits can't be picked out.";
}

/** The owner's game an Outliers search names, as whole words (the longest name wins), or null. A creator
 *  followed from that search goes under that game; anything else goes under Variety. */
export function searchedGame(query: string, myGames: string[]): string | null {
  const q = ` ${gameKey(query).replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ")} `;
  const hits = myGames.filter((g) => q.includes(` ${gameKey(g)} `));
  return hits.sort((a, b) => b.length - a.length)[0] ?? null;
}
