import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { resumeUnsaved } from "../lib/api.ts";
import { askBeforeClosing, type Autosave, Autosaver, autosaveView, type AutosaveSpec, type SaveState } from "../lib/autosave.ts";
import { useToast } from "./ui.tsx";

/**
 * Saves a form as the owner types (see `Autosaver`). It also saves at once when the app goes to the
 * background, the page is left, or the form closes. `spec` may change every render; the newest is used.
 */
export function useAutosave<F>(spec: AutosaveSpec<F>, start: { id: string | null; form: F }): Autosave<F> {
  const latest = useRef(spec);
  latest.current = spec;
  const [state, setState] = useState<SaveState>({ status: "idle", held: null });
  const ref = useRef<Autosaver<F> | null>(null);
  if (!ref.current) ref.current = new Autosaver(() => latest.current, start, { onState: setState });
  const saver = ref.current;

  useEffect(() => {
    saver.revive();
    const hidden = () => { if (document.visibilityState === "hidden") void saver.flush(); };
    const leave = () => void saver.flush();
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", leave);
      // Closing the box, turning the page: what was typed in the last second goes too.
      void saver.flush();
      saver.dispose();
    };
  }, [saver]);

  return autosaveView(saver, state);
}

/** A form that saves itself: what it holds now, ways to change it, and its saver. */
export function useAutosaveForm<F extends object>(spec: AutosaveSpec<F>, start: { id: string | null; form: F }) {
  const [form, setForm] = useState<F>(start.form);
  // The form as it stands, for the saver, which runs between renders.
  const formRef = useRef(form);
  const saver = useAutosave(spec, start);
  const update = (patch: Partial<F>) => {
    const next = { ...formRef.current, ...patch };
    formRef.current = next;
    setForm(next);
    saver.change(next);
  };
  const set = <K extends keyof F>(key: K, value: F[K]) => update({ [key]: value } as unknown as Partial<F>);
  return { form, formRef, update, set, saver };
}

/**
 * Closing an editor saves what is left first. `needs` says what a new one is missing ("Give the goal a
 * number to reach to keep it."), asked about when there is writing but it can't be made yet. False when the
 * owner chose to stay.
 */
export async function closeSaving<F>(saver: Autosave<F>, needs: string): Promise<boolean> {
  const ask = askBeforeClosing(saver, needs);
  if (ask && !window.confirm(ask)) return false;
  if (await saver.flush()) return true;
  return window.confirm(saver.id === null
    ? "This isn't saved: there's no connection. Close it anyway? It will be lost."
    : "Not saved yet: there's no connection. Close anyway? Your writing stays on this device and saves when you're back online.");
}

/** "Saving…", "Saved", why something is not saved yet, or "Not saved yet" while offline. */
export function saveStatusText(state: SaveState): string {
  if (state.status === "failed") return "Not saved yet. Trying again…";
  if (state.held) return state.held;
  if (state.status === "waiting" || state.status === "saving") return "Saving…";
  if (state.status === "saved") return "Saved";
  return "Saves as you type";
}

export function SaveStatus({ state }: { state: SaveState }) {
  const warn = state.status === "failed" || Boolean(state.held);
  return <span className={`save-status${warn ? " warn" : ""}`} role="status" aria-live="polite">{saveStatusText(state)}</span>;
}

/** One pass at a time, however many times the effect runs. */
let resuming = false;

/**
 * Sends what was typed on this device but never saved (the app was closed, or the connection dropped), when
 * the app opens and whenever the connection comes back.
 */
export function useResumeUnsaved(): void {
  const queryClient = useQueryClient();
  const toast = useToast();
  const latest = useRef({ queryClient, toast });
  latest.current = { queryClient, toast };
  useEffect(() => {
    const run = async () => {
      if (resuming) return;
      resuming = true;
      try {
        const sent = await resumeUnsaved();
        if (sent > 0) {
          latest.current.toast("Saved what you wrote while offline.");
          void latest.current.queryClient.invalidateQueries();
        }
      } catch {
        // Still offline: tried again when the connection comes back.
      } finally {
        resuming = false;
      }
    };
    void run();
    window.addEventListener("online", run);
    return () => window.removeEventListener("online", run);
  }, []);
}
