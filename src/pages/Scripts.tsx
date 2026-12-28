// The owner's own scripts, kept so the script starter writes the way they write: their intros, the beats
// they hand their editor and the voiceover they write against the cut.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { RichNote } from "../components/notes.tsx";
import { Drawer, ErrorNote, Icon, Loading, useToast } from "../components/ui.tsx";
import { fail, newDrafts, savesTo, withUnsaved } from "../lib/api.ts";
import { linkHold } from "../lib/autosave.ts";
import { SaveStatus, useAutosaveForm, useCloseSaving } from "../components/autosave.tsx";
import { ago, multiple, whole } from "../lib/format.ts";
import { useVideos } from "../lib/hooks.ts";
import { guessVideo, scriptVideos } from "../lib/scriptMatch.ts";
import { supabase } from "../lib/supabase.ts";
import type { Video } from "../lib/types.ts";

export interface Script {
  id: string;
  title: string;
  body: string;
  topic: string | null;
  source_url: string | null;
  /** The upload it was for, so how that video did counts when the AI reads the owner's track record. */
  video_id: string | null;
  created_at: string;
}
type ScriptDraft = Partial<Script> & { title: string; body: string };

const COLUMNS = "id, title, body, topic, source_url, video_id, created_at";
const scriptsKey = ["scripts"];
/** Long enough for an hour-long video's script. */
const MAX_LENGTH = 60000;

async function getScripts(): Promise<Script[]> {
  const { data, error } = await supabase.from("yt_scripts").select(COLUMNS).is("trashed_at", null).order("created_at", { ascending: false }).limit(200);
  fail(error);
  return withUnsaved("yt_scripts", (data ?? []) as unknown as Script[]);
}

async function binScript(id: string): Promise<void> {
  const { error } = await supabase.from("yt_scripts").update({ trashed_at: new Date().toISOString() }).eq("id", id);
  fail(error);
}

export const useScripts = () => useQuery({ queryKey: scriptsKey, queryFn: getScripts });
const message = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong. Try again.");
const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** "For: <title>, 9.2x your usual" for a script tied to an upload. */
function forVideo(id: string | null, videos: Video[]): string | null {
  const v = id ? videos.find((x) => x.id === id) : null;
  return v ? `For "${v.title}"${v.vs_typical !== null ? `, ${multiple(v.vs_typical)} your usual` : ""}` : null;
}

export function Scripts() {
  const scripts = useScripts();
  const videos = useVideos();
  const queryClient = useQueryClient();
  const [reading, setReading] = useState<Script | null>(null);
  const [editing, setEditing] = useState<ScriptDraft | null>(null);
  const reload = () => void queryClient.invalidateQueries({ queryKey: scriptsKey });
  if (scripts.isLoading) return <Loading label="Loading your scripts" />;
  if (scripts.error) return <ErrorNote error={scripts.error} retry={() => void scripts.refetch()} />;
  const list = scripts.data ?? [];
  return (
    <>
      <div className="row-wrap between" style={{ marginBottom: 14, gap: 10 }}>
        <p className="soft grow" style={{ maxWidth: "70ch", margin: 0 }}>
          Scripts you wrote for past videos. Draft a script, in the idea editor, reads the closest ones (the same game first) so the draft sounds like you. Say which video each was for, and how that video did counts when your intros and scripts are scored. Paste in each new one after the video goes up.
        </p>
        <button type="button" className="btn btn-primary" onClick={() => setEditing({ title: "", body: "" })}><Icon name="plus" />Add a script</button>
      </div>
      <div className="panel">
        {list.length === 0 ? (
          <div className="empty"><h3>No scripts yet</h3><p>Paste in a script you wrote for a past video and the script starter will learn how you write.</p></div>
        ) : list.map((s) => (
          <button key={s.id} type="button" className="item script-row" onClick={() => setReading(s)}>
            <span className="grow" style={{ minWidth: 0, textAlign: "left" }}>
              <span className="title clip" style={{ display: "block", fontWeight: 600 }}>{s.title}</span>
              <span className="meta row-wrap small muted">
                {s.topic ? <span className="tag">{s.topic}</span> : null}
                <span>{whole(words(s.body))} words</span>
                {s.video_id ? <span className="clip">{forVideo(s.video_id, videos.data ?? [])}</span> : <span>Not tied to a video</span>}
                <span>Added {ago(s.created_at)}</span>
              </span>
            </span>
          </button>
        ))}
      </div>
      {reading ? (
        <ScriptReader
          script={reading} onClose={() => setReading(null)}
          onEdit={() => { setEditing(reading); setReading(null); }}
          onBinned={() => { setReading(null); reload(); }}
        />
      ) : null}
      {editing ? <ScriptEditor draft={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} /> : null}
    </>
  );
}

function ScriptReader(props: { script: Script; onClose: () => void; onEdit: () => void; onBinned: () => void }) {
  const toast = useToast();
  const videos = useVideos();
  const s = props.script;
  const bin = async () => {
    try {
      await binScript(s.id);
      toast("Moved to the bin.");
      props.onBinned();
    } catch (err) {
      toast(message(err), { error: true });
    }
  };
  return (
    <Drawer
      title={s.title} onClose={props.onClose}
      footer={(
        <>
          <button type="button" className="btn btn-danger" onClick={() => void bin()}>Move to bin</button>
          <button type="button" className="btn btn-primary" onClick={props.onEdit}>Edit</button>
        </>
      )}
    >
      <p className="small muted" style={{ margin: 0 }}>
        {[s.topic, `${whole(words(s.body))} words`, forVideo(s.video_id, videos.data ?? [])].filter(Boolean).join(", ")}
        {s.source_url ? <> · <a href={s.source_url} target="_blank" rel="noreferrer">Open the original</a></> : null}
      </p>
      <div className="script-body"><RichNote text={s.body} /></div>
    </Drawer>
  );
}

function ScriptEditor(props: { draft: ScriptDraft; onClose: () => void; onSaved: () => void }) {
  const videos = useVideos();
  const queryClient = useQueryClient();
  const closeSaving = useCloseSaving();
  const { form, set, saver } = useAutosaveForm<ScriptDraft>({
    ...savesTo("yt_scripts", (id, fields) => queryClient.setQueryData<Script[]>(scriptsKey, (list) => list?.map((s) => (s.id === id ? { ...s, ...fields } as Script : s)))),
    ...newDrafts<ScriptDraft>("yt_scripts", (f) => !f.title.trim() && !f.body.trim()),
    row: (f) => ({
      title: f.title.trim(), body: f.body.trim().slice(0, MAX_LENGTH), topic: f.topic?.trim() || null,
      source_url: f.source_url?.trim() || null, video_id: f.video_id || null,
    }),
    hold: (row): Record<string, string> => {
      const link = linkHold(row.source_url as string | null);
      return {
        ...(row.title ? {} : { title: "What it was for can't be empty, so the old one is kept." }),
        ...(row.body ? {} : { body: "The script can't be empty, so the old one is kept." }),
        ...(link ? { source_url: link } : {}),
      };
    },
    ready: (f) => Boolean(f.title.trim() && f.body.trim()),
    needs: "Say what it was for and paste the script to save it.",
  }, { id: props.draft.id ?? null, form: props.draft });
  const close = async () => {
    if (!(await closeSaving(saver))) return;
    if (saver.savedAny) props.onSaved(); else props.onClose();
  };
  return (
    <Drawer
      title={form.id ? "Edit script" : "Add a script"} onClose={() => void close()}
      footer={(
        <>
          <span />
          <div className="save-row">
            <SaveStatus state={saver.state} />
            <button type="button" className="btn btn-primary" onClick={() => void close()}>Done</button>
          </div>
        </>
      )}
    >
      <label className="field">
        <span>What it was for</span>
        <input className="input" value={form.title} maxLength={160} onChange={(e) => set("title", e.target.value)} placeholder="Cuphead 1 HP" />
      </label>
      <label className="field">
        <span>Game</span>
        <input className="input" value={form.topic ?? ""} maxLength={80} onChange={(e) => set("topic", e.target.value)} placeholder="Elden Ring" />
      </label>
      <label className="field">
        <span>The script</span>
        <textarea className="textarea" style={{ minHeight: 280 }} value={form.body} maxLength={MAX_LENGTH} onChange={(e) => set("body", e.target.value)} placeholder="Paste it here: the intro, the beats, the voiceover, your notes for the editor" />
      </label>
      <VideoPicker form={form} videos={videos.data ?? []} onPick={(id) => set("video_id", id)} />
      <label className="field">
        <span>Link to the original (optional)</span>
        <input className="input" type="url" value={form.source_url ?? ""} onChange={(e) => set("source_url", e.target.value)} placeholder="https://docs.google.com/..." />
      </label>
    </Drawer>
  );
}

/** Which upload the script was for: a list of long-form videos (same game first), with the likely one offered, never chosen for them. */
function VideoPicker(props: { form: ScriptDraft; videos: Video[]; onPick: (id: string | null) => void }) {
  const list = scriptVideos(props.videos, props.form.topic);
  const guess = props.form.video_id ? null : guessVideo({ title: props.form.title, topic: props.form.topic }, props.videos);
  return (
    <label className="field">
      <span>The video it was for</span>
      <select className="select input" value={props.form.video_id ?? ""} onChange={(e) => props.onPick(e.target.value || null)}>
        <option value="">Not tied to a video</option>
        {list.map((v) => <option key={v.id} value={v.id}>{v.title}{v.vs_typical !== null ? ` (${multiple(v.vs_typical)} your usual)` : ""}</option>)}
      </select>
      {guess ? (
        <small>
          Looks like "{guess.title}". <button type="button" className="btn btn-quiet btn-small" onClick={() => props.onPick(guess.id)}>That's the one</button>
        </small>
      ) : <small>How that video did counts when your intros and scripts are scored. Leave it empty for an outline you have not made yet.</small>}
    </label>
  );
}
