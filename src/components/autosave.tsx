// Autosave on screen: every box and editor that holds the owner's writing saves itself through these.
// How saving works is in `src/lib/autosave.ts`; what waits on the device is in `src/lib/outbox.ts`.

import { type QueryKey, useQueryClient } from "@tanstack/react-query";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type AutosaveTable, resumeUnsaved, saveFields, unsavedWaiting } from "../lib/api.ts";
import { askBeforeClosing, type Autosave, Autosaver, autosaveView, type AutosaveSpec, caretAfter, type Row, type SaveState } from "../lib/autosave.ts";
import { same } from "../lib/outbox.ts";
import { useToast } from "./ui.tsx";

/** Coming back to the app reads the newest saved text again, but not at every glance. */
const LOOK_AGAIN = 10_000;

/**
 * Saves a form as the owner types (see `Autosaver`). It also saves at once when the app goes to the
 * background, the page is left, or the form closes, and brings in newer saved text when it opens and when
 * the owner comes back. `spec` may change every render; the newest is used. `onPut` is told the fields to
 * put in the form on screen.
 */
export function useAutosave<F>(spec: AutosaveSpec<F>, start: { id: string | null; form: F }, onPut?: (fields: Row) => void): Autosave<F> & { readonly value: F } {
  const latest = useRef({ spec, onPut });
  latest.current = { spec, onPut };
  const [, setState] = useState<SaveState | null>(null);
  const ref = useRef<Autosaver<F> | null>(null);
  // The box the owner is typing in, and where, while newer text goes into it.
  const typing = useRef<{ box: HTMLTextAreaElement | HTMLInputElement; text: string; start: number; end: number } | null>(null);
  if (!ref.current) {
    ref.current = new Autosaver(() => latest.current.spec, start, {
      onState: setState,
      onPut: (fields) => {
        const box = document.activeElement;
        if ((box instanceof HTMLTextAreaElement || box instanceof HTMLInputElement) && box.selectionStart !== null) {
          typing.current = { box, text: box.value, start: box.selectionStart, end: box.selectionEnd ?? box.selectionStart };
        }
        latest.current.onPut?.(fields);
      },
    });
  }
  const saver = ref.current;
  // Refilling a box sends its cursor to the end: put it back where the owner was typing.
  useLayoutEffect(() => {
    const was = typing.current;
    typing.current = null;
    if (was && was.box.isConnected && was.box.value !== was.text) {
      was.box.setSelectionRange(caretAfter(was.text, was.start, was.box.value), caretAfter(was.text, was.end, was.box.value));
    }
  });

  useEffect(() => {
    saver.revive();
    const release = latest.current.spec.busy?.(saver.key) ?? (() => {});
    let live = true;
    let looked = 0;
    // What waits here goes first, so what is read back is never older than what was typed.
    const catchUp = async () => {
      const { fresh } = latest.current.spec;
      if (Date.now() - looked < LOOK_AGAIN) return;
      looked = Date.now();
      try {
        if (!(await saver.flush()) || !fresh || !saver.id) return;
        const newest = await fresh(saver.id, saver.fields);
        if (live && newest) saver.absorb(newest);
      } catch {
        // Offline: the text this device has.
      }
    };
    const seen = () => { if (document.visibilityState === "hidden") void saver.flush(); else void catchUp(); };
    const back = () => void catchUp();
    const leave = () => void saver.flush();
    void catchUp();
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("focus", back);
    window.addEventListener("pagehide", leave);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("focus", back);
      window.removeEventListener("pagehide", leave);
      // Closing the box, turning the page: what was typed in the last second goes too.
      void saver.flush().finally(release);
      saver.dispose();
    };
  }, [saver]);

  return Object.defineProperty(autosaveView(saver, saver.state), "value", { get: () => saver.value }) as Autosave<F> & { readonly value: F };
}

/** Puts the cursor in a box that opens with writing in it: where the page was tapped (`at`), else after the last word. */
export function useCursor(box: RefObject<HTMLInputElement | HTMLTextAreaElement | null>, on = true, at?: number | null): void {
  useLayoutEffect(() => {
    const el = box.current;
    if (!on || !el) return;
    const place = at ?? el.value.length;
    el.setSelectionRange(place, place);
    // Once, as the box opens.
  }, []);
}

/** A form that saves itself: what it holds now, ways to change it, and its saver. */
export function useAutosaveForm<F extends object>(spec: AutosaveSpec<F>, start: { id: string | null; form: F }) {
  const put = (fields: Row) => {
    const next = spec.apply?.(formRef.current, fields) ?? ({ ...formRef.current, ...fields } as F);
    formRef.current = next;
    setForm(next);
  };
  const saver = useAutosave(spec, start, put);
  const [form, setForm] = useState<F>(() => saver.value);
  // The form as it stands, for the saver, which runs between renders.
  const formRef = useRef(form);
  /** Puts something on screen that is not the owner's writing (a score just stored): nothing to save. */
  const show = (patch: Partial<F>) => {
    formRef.current = { ...formRef.current, ...patch };
    setForm(formRef.current);
  };
  const update = (patch: Partial<F>) => {
    show(patch);
    saver.change(formRef.current);
  };
  const set = <K extends keyof F>(key: K, value: F[K]) => update({ [key]: value } as unknown as Partial<F>);
  return { form, formRef, update, set, show, saver };
}

/** What the owner is told when a box closes and its save has not gone through. */
export const KEPT_HERE = "Not saved yet, but it's kept on this device. It saves by itself when it can.";

/**
 * A tick, a stage, a date, a line added: shown in the list at once and saved behind it, only those fields.
 * When it can't be saved it stays on this device and goes up later. True when it is saved.
 */
export function useSaveNow<T extends { id: string }>(table: AutosaveTable, key: QueryKey) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return async (id: string, fields: Partial<T>): Promise<boolean> => {
    const before = queryClient.getQueryData<T[]>(key)?.find((x) => x.id === id) as Row | undefined;
    const base = Object.fromEntries(Object.keys(fields).map((k) => [k, before?.[k] ?? null]));
    const show = (now: Row) => queryClient.setQueryData<T[]>(key, (list) => list?.map((x) => (x.id === id ? { ...x, ...now } : x)));
    show(fields as Row);
    try {
      const { sent, saved } = await saveFields(table, id, fields as Row, base);
      // Another device's lines were kept too: show them.
      if (!same(sent, saved)) show(saved);
      return true;
    } catch {
      toast(KEPT_HERE);
      return false;
    }
  };
}

/** A save that takes longer than this no longer keeps a box open: what was typed is on the device. */
const CLOSE_WAIT = 1500;

/** Closing an editor saves what is left first. False when the owner chose to stay. */
export function useCloseSaving() {
  const toast = useToast();
  return async <F,>(saver: Autosave<F>): Promise<boolean> => {
    const ask = askBeforeClosing(saver);
    if (ask && !window.confirm(ask)) return false;
    if (saver.id === null && saver.blocked) saver.discard();
    const slow = new Promise<boolean>((done) => { window.setTimeout(() => done(false), CLOSE_WAIT); });
    if (!(await Promise.race([saver.flush(), slow]))) toast(KEPT_HERE);
    return true;
  };
}

/** "Saving…", "Saved", what is missing or held back, or "Not saved yet" while offline. */
export function saveStatusText(state: SaveState): string {
  if (state.status === "failed") return "Not saved yet. Trying again…";
  if (state.held) return state.held;
  if (state.needs) return state.needs;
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
/** How often what is waiting is tried again while the app is open, and how long typing is left to its own editor. */
const TRY_AGAIN = 30_000;
const JUST_TYPED = 10_000;

/**
 * Sends what was typed on this device but never saved (the app was closed, or the connection dropped): when
 * the app opens, when the connection or the owner comes back, and every half minute while something waits.
 */
export function useResumeUnsaved(): void {
  const queryClient = useQueryClient();
  const toast = useToast();
  const latest = useRef({ queryClient, toast });
  latest.current = { queryClient, toast };
  useEffect(() => {
    const run = async (age: number) => {
      if (resuming) return;
      resuming = true;
      try {
        if ((await unsavedWaiting()) === 0) return;
        const { sent, older } = await resumeUnsaved(age);
        if (sent > 0) latest.current.toast("Saved what you wrote while offline.");
        if (older.length) latest.current.toast(`A newer version was saved on another device, so that one was kept. What you typed here was: "${older.join('", "')}"`);
        if (sent > 0 || older.length) void latest.current.queryClient.invalidateQueries();
      } finally {
        resuming = false;
      }
    };
    void run(0);
    const online = () => void run(0);
    const seen = () => { if (document.visibilityState === "visible") void run(JUST_TYPED); };
    const timer = window.setInterval(seen, TRY_AGAIN);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", seen);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", seen);
    };
  }, []);
}
