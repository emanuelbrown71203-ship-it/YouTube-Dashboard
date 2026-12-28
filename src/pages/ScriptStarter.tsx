// The script starter: the AI drafts the hook, what happens and the beats from the idea, the owner's
// templates and what worked for the same idea elsewhere. The draft never goes into the owner's boxes: it
// is kept as Claude's draft under each one (the hook's on the Intro page), and the owner takes the lines
// they want. They build their own from pieces of it, so nothing of theirs is ever replaced.

import { useState } from "react";
import { useDraftScope } from "../components/drafts.tsx";
import { useToast } from "../components/ui.tsx";
import { draftScript } from "../lib/api.ts";
import type { NewDraft } from "../lib/drafts.ts";
import { useConnection } from "../lib/hooks.ts";
import type { IdeaDraft } from "../lib/types.ts";
import { useCuts } from "./EditorNotes.tsx";

export function ScriptStarter({ form, where }: { form: IdeaDraft; where: "notebook" | "editor" }) {
  const connection = useConnection();
  const scope = useDraftScope();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const ai = Boolean(connection.data?.ai);
  // With cuts brought in from Premiere, the draft is built on the newest cut and the notes left on it.
  const cuts = useCuts(form.id);
  const cut = cuts[cuts.length - 1];

  const run = async () => {
    if (!scope) return;
    setBusy(true);
    try {
      const out = await draftScript({
        idea_id: form.id, title: form.title, game: form.topic?.trim() || null, format: form.format ?? "long",
        hook: form.hook, concept: form.concept, outline: form.outline,
      });
      const meta = { from_cut: out.from_cut };
      const rows: NewDraft[] = (["hook", "concept", "outline"] as const)
        .filter((part) => out[part]?.trim())
        .map((part) => ({ part, body: out[part], made_by: "script starter", meta }));
      await scope.keep(rows);
      const from = out.from_cut ? `Built from ${out.from_cut}. ` : "";
      const hookWhere = where === "notebook" && rows.some((r) => r.part === "hook") ? " The hook's is on the Intro page." : "";
      toast(`${from}Claude's draft is under each box. Tap the lines you want.${hookWhere}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : "The draft could not be written. Try again.", { error: true });
    }
    setBusy(false);
  };

  return (
    <div className="script-starter">
      <div className="row-wrap" style={{ gap: 10, alignItems: "center" }}>
        <button type="button" className="btn btn-small" disabled={busy || !ai || !form.title.trim() || !scope} onClick={() => void run()}>
          {busy ? "Writing a draft" : cut ? `Draft from ${cut.name}` : "Draft a script"}
        </button>
        <small className="muted grow" style={{ minWidth: 0 }}>
          {!ai ? "Add your Claude API key in Settings to switch this on."
            : busy ? "This takes up to a minute."
            : cut ? `Lays the outline on ${cut.name}'s timeline, works in the ${cut.markers.length} ${cut.markers.length === 1 ? "note" : "notes"} you left on it, and writes the voiceover in your voice. It goes under your boxes, not in them.`
            : "Claude writes a draft from your idea, your templates and what worked for others. It goes under your boxes, not in them: take the lines you want."}
        </small>
      </div>
    </div>
  );
}
