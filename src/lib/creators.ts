// Creators: the variety creators the owner wants to be like and the creators who own one of their
// games. What each list line says, what is working right now, and how the games are filed.
// Shorts and long-form are never ranked or averaged together: everything here works on one format.

import { ageDays, creatorHits, median, type ScoredUpload } from "../../supabase/functions/yt-api/scoring.ts";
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

/** Their uploads in one format, newest first, each against their usual (0 when there is no usual yet). */
export function latestUploads(c: ResearchChannel, f: CreatorFormat): ScoredUpload[] {
  const typical = typicalOf(c, f);
  return recentOf(c, f).map((r) => ({ ...r, score: typical && typical > 0 ? Math.round((100 * r.views) / typical) / 100 : 0 }));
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

/** The game "Make my version" files the owner's idea under: the AI's reading of the hit, else the creator's game. */
export function hitGame(label: { game: string | null } | undefined, c: { creator_game: string | null }): string | null {
  return label?.game?.trim() || c.creator_game?.trim() || null;
}
