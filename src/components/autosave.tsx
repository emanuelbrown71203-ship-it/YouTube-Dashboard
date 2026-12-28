import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { resumeUnsaved } from "../lib/api.ts";
import { Autosaver, type AutosaveSpec, type SaveState } from "../lib/autosave.ts";
import { useToast } from "./ui.tsx";

export interface Autosave<F> {
  state: SaveState;
  /** Tell it the form as it now stands; it saves after a short pause. */
  change(form: F): void;
  /** Save now. True when everything that can be saved is saved. */
  flush(): Promise<boolean>;
  /** Newer saved text, swapped in only while the owner has not typed yet. */
  reset(form: F): boolean;
  /** The row's id: null for a new form until it has been made. */
  id: string | null;
  savedAny: boolean;
  touched: boolean;
  blocked: boolean;
}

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

  return {
    state,
    change: (form) => saver.change(form),
    flush: () => saver.flush(),
    reset: (form) => saver.reset(form),
    id: saver.id,
    savedAny: saver.savedAny,
    touched: saver.touched,
    blocked: saver.blocked,
  };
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
