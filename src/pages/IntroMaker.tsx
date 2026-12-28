// Claude's intro maker, beside the title helper and the script starter: three intros for the video, each
// opening a different way and each following the owner's intro formula (premise, problem, plug, payoff),
// in the voice of their own past scripts. Like every helper it never writes in the owner's hook: the
// intros are kept as Claude's draft under the Hook box, and the owner takes the lines they want ("I'm
// going to nitpick and take pieces from it and then build my own").

import { useState } from "react";
import { useDraftScope } from "../components/drafts.tsx";
import { useToast } from "../components/ui.tsx";
import { draftIntros } from "../lib/api.ts";
import { introItems, ofPart } from "../lib/drafts.ts";
import { useConnection } from "../lib/hooks.ts";
import type { IdeaDraft } from "../lib/types.ts";

export function IntroMaker({ form }: { form: IdeaDraft }) {
  const connection = useConnection();
  const scope = useDraftScope();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const ai = Boolean(connection.data?.ai);
  const made = ofPart(scope?.drafts ?? [], "hook").some((d) => introItems(d).length > 0);
  const short = form.format === "short";

  const run = async () => {
    if (!scope) return;
    setBusy(true);
    try {
      const out = await draftIntros({
        idea_id: form.id, title: form.title, game: form.topic?.trim() || null, format: form.format ?? "long",
        hook: form.hook, concept: form.concept, thumbnail: short ? null : form.thumbnail_concept,
        other_titles: (form.title_options ?? []).filter((t) => t.trim()),
      });
      await scope.keep([{ part: "hook", body: out.intros.map((i) => i.body).join("\n\n"), made_by: "intro maker", meta: { intros: out.intros } }]);
      toast(`Claude's ${out.intros.length} intros are under your Hook box. Tap the lines you want.`);
    } catch (err) {
      toast(err instanceof Error ? err.message : "The intros could not be written. Try again.", { error: true });
    }
    setBusy(false);
  };

  return (
    <div className="intro-maker">
      <div className="small" style={{ fontWeight: 650 }}>Claude's intro maker</div>
      <div>
        <button type="button" className="btn btn-small" disabled={busy || !ai || !form.title.trim() || !scope} onClick={() => void run()}>
          {busy ? "Writing intros" : made ? "Write 3 more" : "Write 3 intros"}
        </button>
      </div>
      <small className="muted">
        {!ai ? "Add your Claude API key in Settings to switch this on."
          : !form.title.trim() ? "Give the video a title first."
          : busy ? "This takes up to a minute."
          : `Three intros that open different ways, each following your formula (${short ? "the premise first" : "premise, problem, plug, payoff"}), in your voice. They go under your Hook box, not in it.`}
      </small>
    </div>
  );
}
