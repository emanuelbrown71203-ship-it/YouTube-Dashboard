// Claude's drafts, kept apart from the owner's own writing (yt_drafts). The owner builds their own intro,
// script, titles and plans by taking pieces of what Claude wrote ("I'm going to nitpick and take pieces
// from it and then build my own"), so nothing Claude writes goes into their boxes: it sits in its own
// "Claude's draft" under each box, and a line goes into theirs only when they tap it.
//
// Pure helpers only, so the tests can load them; reading and saving drafts lives in api.ts.

import type { Emotion } from "./emotions.ts";

export type DraftPart = "hook" | "concept" | "outline" | "titles" | "thumbnail" | "notes" | "plan";
export type DraftMaker = "script starter" | "title helper" | "intro maker" | "suggestion" | "plan helper" | "claude";
export interface TitleItem { title: string; why?: string; emotions?: Emotion[] }
/** One of the intro maker's intros: how it opens, why it should work, its lines, and the emotions they spark. */
export interface IntroItem { angle: string; why?: string; body: string; emotions?: Emotion[] }
export interface Draft {
  id: string;
  idea_id: string | null;
  goal_id: string | null;
  part: DraftPart;
  body: string;
  made_by: DraftMaker;
  meta: { from_cut?: string | null; items?: TitleItem[]; intros?: IntroItem[]; reality?: string | null };
  created_at: string;
}
export type NewDraft = Pick<Draft, "part" | "body" | "made_by"> & Partial<Pick<Draft, "idea_id" | "goal_id" | "meta">>;

/** Who wrote a draft, in the owner's words. */
export const MAKER: Record<DraftMaker, string> = {
  "script starter": "the script starter",
  "title helper": "the title helper",
  "intro maker": "the intro maker",
  suggestion: "the suggestion you kept",
  "plan helper": "Draft a plan",
  claude: "Claude, in your Claude app",
};

/** A line reduced to its words: no list marker or tick box, spacing, case or curly quotes. */
function bare(line: string): string {
  return line
    .replace(/^\s*(?:[-*•]\s+)?(?:\[[ xX]\]\s+)?/, "")
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Whether the owner already has this line of Claude's in their own text (however it is marked or spaced). */
export function inMine(line: string, mine: string | null | undefined): boolean {
  const want = bare(line);
  if (!want) return false;
  return (mine ?? "").split("\n").some((l) => bare(l) === want);
}

/** The owner's text with one line of Claude's added at the end, on its own line. Their words are never touched. */
export function addLine(mine: string | null | undefined, line: string): string {
  const base = (mine ?? "").replace(/\s+$/, "");
  const next = line.replace(/\s+$/, "");
  return base ? `${base}\n${next}` : next;
}

/** Several lines at once, in order, leaving out any already in the owner's text. */
export function addLines(mine: string | null | undefined, lines: string[]): string {
  return lines.reduce((text, l) => (l.trim() && !inMine(l, text) ? addLine(text, l) : text), mine ?? "");
}

export interface DraftLine { text: string; gap: boolean; direction: boolean; sub: boolean }

/** A draft's lines for showing: a blank line is a gap, [directions] and sub-points are marked. */
export function draftLines(body: string): DraftLine[] {
  const out: DraftLine[] = [];
  for (const raw of body.replace(/\r/g, "").split("\n")) {
    const text = raw.replace(/\s+$/, "");
    if (!text.trim()) {
      if (out.length && !out[out.length - 1].gap) out.push({ text: "", gap: true, direction: false, sub: false });
      continue;
    }
    out.push({ text, gap: false, direction: /^\s*\[.*\]\s*$/.test(text), sub: /^\s{2,}\S/.test(text) });
  }
  while (out.length && out[out.length - 1].gap) out.pop();
  return out;
}

/** The lines of a draft that hold words (gaps left out). */
export const wordLines = (body: string) => draftLines(body).filter((l) => !l.gap).map((l) => l.text);

/** Drafts for one part, newest first. */
export function ofPart(drafts: Draft[], part: DraftPart): Draft[] {
  return drafts.filter((d) => d.part === part).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** Titles in a titles draft, with the why and the emotions when the title helper gave them. */
export function titleItems(draft: Pick<Draft, "body" | "meta">): TitleItem[] {
  const items = new Map((draft.meta.items ?? []).map((i) => [i.title.trim(), i]));
  return wordLines(draft.body).map((t) => items.get(t.trim()) ?? { title: t.trim() });
}

/** The intro maker's intros in a draft, each with words in it; empty for any other draft. */
export function introItems(draft: Pick<Draft, "meta">): IntroItem[] {
  return (draft.meta.intros ?? []).filter((i) => wordLines(i.body ?? "").length > 0);
}

/** How many lines a draft has, in words: "8 lines". */
export const lineCount = (body: string) => {
  const n = wordLines(body).length;
  return `${n} ${n === 1 ? "line" : "lines"}`;
};
