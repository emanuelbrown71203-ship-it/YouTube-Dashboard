// Claude's drafts on screen. Whatever Claude writes for an idea or a goal sits in its own block under the
// owner's box, never in it: the owner reads it, taps the lines they want, and those lines are added to the
// end of their own writing. Their words are never replaced. The owner asked for this ("I'm not going to
// take your actual intro. I'm going to nitpick and take pieces from it and then build my own").

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { addDrafts, getDrafts, trashDraft } from "../lib/api.ts";
import { addLine, addLines, type Draft, draftLines, type DraftPart, inMine, introItems, lineCount, MAKER, type NewDraft, ofPart, wordLines } from "../lib/drafts.ts";
import { ago } from "../lib/format.ts";
import { EmotionTags, useToast } from "./ui.tsx";

interface Scope {
  drafts: Draft[];
  /** Keeps new drafts from Claude: saved with the idea or goal, or held until a new one is saved. */
  keep: (rows: NewDraft[]) => Promise<void>;
  trash: (draft: Draft) => Promise<void>;
}
const DraftScope = createContext<Scope | null>(null);
export const useDraftScope = () => useContext(DraftScope);

export const draftsKey = ["drafts"] as const;
const FRESH_MS = 30 * 60_000;

/** Gives the boxes inside it Claude's drafts for one idea or goal. Before it is saved, drafts wait in `pending`. */
export function DraftsProvider(props: {
  ideaId?: string | null;
  goalId?: string | null;
  pending?: NewDraft[];
  onPending?: (rows: NewDraft[]) => void;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const of = props.ideaId ? { idea_id: props.ideaId } : props.goalId ? { goal_id: props.goalId } : null;
  const saved = useQuery({ queryKey: [...draftsKey, props.ideaId ?? null, props.goalId ?? null], queryFn: () => getDrafts(of ?? {}), enabled: Boolean(of) });
  // Held drafts get a stand-in id and the moment they were written, so they show like saved ones.
  const born = useRef(new Map<NewDraft, string>());
  const pending = props.pending ?? [];
  // Claude can take a while: by the time a draft comes back the idea may have been made. Read these when it does.
  const now = useRef({ of, pending, onPending: props.onPending });
  now.current = { of, pending, onPending: props.onPending };
  const drafts = useMemo(() => {
    const held = pending.map((p, i): Draft => {
      if (!born.current.has(p)) born.current.set(p, new Date().toISOString());
      return { id: `pending-${i}`, idea_id: null, goal_id: null, meta: {}, ...p, created_at: born.current.get(p)! } as Draft;
    });
    return [...held, ...(saved.data ?? [])];
  }, [pending, saved.data]);
  const scope: Scope = {
    drafts,
    keep: async (rows) => {
      const { of: saved, pending: held, onPending } = now.current;
      if (!saved) {
        onPending?.([...rows, ...held]);
        return;
      }
      await addDrafts(rows.map((r) => ({ ...r, ...saved })));
      await queryClient.invalidateQueries({ queryKey: draftsKey });
    },
    trash: async (draft) => {
      if (draft.id.startsWith("pending-")) {
        props.onPending?.(pending.filter((_, i) => `pending-${i}` !== draft.id));
        return;
      }
      try {
        await trashDraft(draft.id);
        await queryClient.invalidateQueries({ queryKey: draftsKey });
        toast("Draft binned. Your own writing is as it was.");
      } catch (err) {
        toast(err instanceof Error ? err.message : "Could not bin the draft. Try again.", { error: true });
      }
    },
  };
  return <DraftScope.Provider value={scope}>{props.children}</DraftScope.Provider>;
}

/** Keeps drafts written for a goal that is saved after them (a new goal has no id until then). */
export const keepPendingDrafts = (rows: NewDraft[], of: { idea_id?: string; goal_id?: string }) =>
  addDrafts(rows.map((r) => ({ ...r, ...of })));

const PART_NAME: Record<DraftPart, string> = {
  hook: "hook", concept: "what happens", outline: "outline", titles: "titles", thumbnail: "thumbnail idea", notes: "notes", plan: "plan",
};

/**
 * Claude's draft of one part, under the owner's own box. Closed to one line unless it is new; open, each
 * line is a button that adds it to the end of the owner's writing. Lines already in theirs are ticked.
 */
export function ClaudeDraft(props: {
  part: DraftPart;
  /** The owner's own text as it stands, unsaved typing included. */
  mine: string | null | undefined;
  /** The owner's text with Claude's lines added: save it, or put it in the open box. */
  onAdd: (next: string) => void;
}) {
  const scope = useDraftScope();
  const drafts = ofPart(scope?.drafts ?? [], props.part);
  const newest = drafts[0];
  const isFresh = (d?: Draft) => Boolean(d && Date.now() - Date.parse(d.created_at) < FRESH_MS);
  const [open, setOpen] = useState(() => isFresh(newest));
  const seen = useRef(newest?.id);
  useEffect(() => {
    // A draft written just now opens by itself.
    if (newest && newest.id !== seen.current && isFresh(newest)) setOpen(true);
    seen.current = newest?.id;
  }, [newest]);
  if (!scope || !newest) return null;
  const intros = introItems(newest).length;
  const name = intros ? "intros" : PART_NAME[props.part];
  return (
    <div className="claude-draft" role="group" aria-label={`Claude's ${name}`}>
      <button type="button" className="claude-draft-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="claude-badge">Claude's</span>
        <span className="claude-draft-name">{name}</span>
        <span className="claude-draft-sum">{intros ? `${intros} to pick from` : lineCount(newest.body)} · {ago(newest.created_at)}</span>
        <span className="claude-draft-chev" aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      {open ? (
        <div className="claude-draft-body">
          <p className="claude-draft-help">From {MAKER[newest.made_by]}. Tap a line to add it to yours. Your writing stays as it is.</p>
          <DraftBody draft={newest} mine={props.mine} onAdd={props.onAdd} onTrash={() => void scope.trash(newest)} />
          {drafts.length > 1 ? (
            <details className="claude-earlier">
              <summary>Earlier drafts ({drafts.length - 1})</summary>
              {drafts.slice(1).map((d) => (
                <div key={d.id} className="claude-earlier-one">
                  <p className="claude-draft-help">From {MAKER[d.made_by]}, {ago(d.created_at)}</p>
                  <DraftBody draft={d} mine={props.mine} onAdd={props.onAdd} onTrash={() => void scope.trash(d)} />
                </div>
              ))}
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** A line as the owner reads it: list markers drawn as a bullet or a box. What is added keeps the markers. */
const shown = (line: string) => line.trim().replace(/^- \[ \] /, "☐ ").replace(/^- \[[xX]\] /, "☑ ").replace(/^[-*] /, "• ");

interface BodyProps { draft: Draft; mine: string | null | undefined; onAdd: (next: string) => void; onTrash: () => void }

/** A draft's text, or the intro maker's intros one by one. */
function DraftBody(props: BodyProps) {
  return introItems(props.draft).length ? <DraftIntros {...props} /> : <DraftText {...props} />;
}

/** Each line of Claude's text as a button that adds it to the end of the owner's writing. */
function LineButtons({ body, mine, onAdd }: { body: string; mine: string | null | undefined; onAdd: (next: string) => void }) {
  return (
    <ul className="claude-lines">
      {draftLines(body).map((l, i) => {
        if (l.gap) return <li key={i} className="claude-gap" aria-hidden="true" />;
        const taken = inMine(l.text, mine);
        return (
          <li key={i}>
            <button
              type="button" className={`claude-line${taken ? " taken" : ""}${l.direction ? " direction" : ""}${l.sub ? " sub" : ""}`}
              disabled={taken} aria-label={taken ? `In yours: ${l.text.trim()}` : `Add to yours: ${l.text.trim()}`}
              onClick={() => onAdd(addLine(mine, l.text))}
            >
              <span className="claude-plus" aria-hidden="true">{taken ? "✓" : "+"}</span>
              <span className="claude-text">{shown(l.text)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function DraftText({ draft, mine, onAdd, onTrash }: BodyProps) {
  const words = wordLines(draft.body);
  const allIn = words.every((l) => inMine(l, mine));
  return (
    <>
      {draft.meta.from_cut ? <p className="claude-draft-help">Built from {draft.meta.from_cut}.</p> : null}
      <LineButtons body={draft.body} mine={mine} onAdd={onAdd} />
      <div className="claude-draft-foot">
        <button type="button" className="btn btn-small" disabled={allIn} onClick={() => onAdd(addLines(mine, words))}>{allIn ? "All in yours" : "Add all to mine"}</button>
        <button type="button" className="btn btn-quiet btn-small" onClick={onTrash}>Bin this draft</button>
      </div>
    </>
  );
}

/**
 * The intro maker's intros, one under the other: the first open, the rest folded to how they open, so a
 * phone shows one intro at a time. Each line adds itself to the owner's hook; "Add this intro to mine"
 * takes the whole of one.
 */
function DraftIntros({ draft, mine, onAdd, onTrash }: BodyProps) {
  return (
    <>
      {introItems(draft).map((intro, k) => {
        const words = wordLines(intro.body);
        const allIn = words.every((l) => inMine(l, mine));
        return (
          <details key={k} className="claude-intro" open={k === 0}>
            <summary>
              <span className="claude-intro-n">Intro {k + 1}</span>
              <span className="claude-intro-angle">{intro.angle || "Another way in"}</span>
              <span className="claude-intro-chev" aria-hidden="true" />
            </summary>
            <div className="claude-intro-body">
              {intro.emotions?.length ? <EmotionTags emotions={intro.emotions} /> : null}
              {intro.why ? <p className="claude-draft-help">{intro.why}</p> : null}
              <LineButtons body={intro.body} mine={mine} onAdd={onAdd} />
              <div className="claude-draft-foot">
                <button type="button" className="btn btn-small" disabled={allIn} onClick={() => onAdd(addLines(mine, words))}>{allIn ? "This one is in yours" : "Add this intro to mine"}</button>
              </div>
            </div>
          </details>
        );
      })}
      <div className="claude-draft-foot">
        <button type="button" className="btn btn-quiet btn-small" onClick={onTrash}>Bin these intros</button>
      </div>
    </>
  );
}
