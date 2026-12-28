/**
 * Writing saves itself, like a Google Doc: a second after the owner stops typing, and at once when a box
 * closes, a page turns or the app goes to the background. Only the fields that changed are sent, so a hook
 * typed on the phone never wipes an outline written on the laptop. Every key is also kept on the device
 * until it is saved (`outbox.ts`), so closing the app or losing the connection loses nothing, and a box
 * opens on whatever is still waiting there. Newer text saved on another device comes in while the box is
 * open (`absorb`); when both changed, both are kept. Nothing here touches React or the database: the editors
 * hand in how to save (`AutosaveSpec`).
 */

import { mergeValue, type Pushed, same } from "./outbox.ts";

export type Row = Record<string, unknown>;

export interface SaveState {
  status: "idle" | "waiting" | "saving" | "saved" | "failed";
  /** Why part of the writing is not being saved yet (an empty title, a half-typed link), or null. */
  held: string | null;
  /** What something new still needs before it can be saved at all ("Give it a title to save it."), or null. */
  needs: string | null;
}

export interface AutosaveSpec<F> {
  /** The database fields the form writes, cleaned the way they are stored (trimmed, empty to null). */
  row(form: F): Row;
  /** The form with these database fields put in it (newer text from another device). Without it they are set by name. */
  apply?(form: F, fields: Row): F;
  /** Fields that cannot be saved as they stand, each with what to tell the owner. They keep their old value. */
  hold?(row: Row, form: F): Record<string, string>;
  /** For a form that is not a row yet: whether it has what it needs to become one, and what to say when it hasn't. */
  ready?(form: F): boolean;
  needs?: string | ((form: F) => string);
  /** Makes the row under this id. Asked again with the same id when the answer was lost, so it is made once. */
  create?(id: string, row: Row): Promise<Pushed | void>;
  /** Writes these fields; `base` is what the database held for them before. */
  patch(id: string, fields: Row, base: Row): Promise<Pushed | void>;
  /** Keeps what was typed on the device, at every key (`Outbox.keep`, `keepNew`, `keepDraft`). */
  keep?(id: string, fields: Row, base: Row): void;
  keepNew?(id: string, row: Row | null): void;
  keepDraft?(form: F | null): void;
  /** What this device still has waiting for the row, and the draft a blank new form opens on. */
  unsaved?(id: string): { fields: Row; base: Row } | null;
  draft?(blank: F): F | null;
  /** These fields as saved now, read when the form opens and when the owner comes back to it. */
  fresh?(id: string, fields: string[]): Promise<Row | null>;
  /** Tells the device's outbox an editor is open on this row; gives back how to say it closed. */
  busy?(id: string): () => void;
}

/** The pause after the last key before saving, and the wait before trying again after a failed save. */
export const SAVE_DELAY = 1000;
export const RETRY_DELAY = 5000;

const without = (row: Row, keys: string[]): Row => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));

export class Autosaver<F> {
  private form: F;
  /** What the database holds for this row, as far as this device knows. */
  private confirmed: Row;
  private rowId: string | null;
  /** The id a new row will have: chosen here, so asking twice still makes one. */
  private readonly newId: string;
  /** Fields the owner changed since the form opened, and ones whose last save failed (it may have landed). */
  private readonly typed = new Set<string>();
  private readonly unsure = new Set<string>();
  private chain: Promise<boolean> = Promise.resolve(true);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private current: SaveState = { status: "idle", held: null, needs: null };
  private saved = false;
  private changed = false;
  /** The draft on the device is this form's (it opened on it, or wrote it), so it is this form's to clear. */
  private drafted = false;

  constructor(
    private readonly spec: () => AutosaveSpec<F>,
    start: { id: string | null; form: F },
    private readonly opts: { delay?: number; retry?: number; onState?: (s: SaveState) => void; onPut?: (fields: Row) => void; newId?: () => string } = {},
  ) {
    const s = spec();
    this.form = start.form;
    this.rowId = start.id;
    this.newId = start.id ?? opts.newId?.() ?? crypto.randomUUID();
    this.confirmed = start.id ? s.row(start.form) : {};
    if (start.id) {
      // The form opens on what this device still has to send, never on the older text under it.
      const waiting = s.unsaved?.(start.id);
      if (waiting) {
        this.form = this.put(this.form, waiting.fields);
        this.confirmed = { ...this.confirmed, ...waiting.base };
        this.changed = true;
      }
    } else {
      const left = s.draft?.(start.form);
      if (left) {
        this.form = left;
        this.changed = true;
        this.drafted = true;
      }
    }
    this.current = { ...this.current, held: this.heldNow(), needs: this.needsNow() };
  }

  get id(): string | null { return this.rowId; }
  /** The row's id, or the one it will have. */
  get key(): string { return this.rowId ?? this.newId; }
  /** The form as it stands. */
  get value(): F { return this.form; }
  /** The database fields it writes. */
  get fields(): string[] { return Object.keys(this.spec().row(this.form)); }
  get state(): SaveState { return this.current; }
  /** Something was saved since the form opened. */
  get savedAny(): boolean { return this.saved; }
  /** The owner changed something since the form opened. */
  get touched(): boolean { return this.changed; }
  /** A new form with changes that cannot be kept yet (a new idea with no title). */
  get blocked(): boolean { return this.rowId === null && this.changed && !(this.spec().ready?.(this.form) ?? true); }

  change(form: F): void {
    this.form = form;
    this.changed = true;
    this.keep();
    const held = this.heldNow(), needs = this.needsNow();
    if (this.pending()) {
      this.set({ status: "waiting", held, needs });
      this.arm();
    } else {
      if (this.timer) { clearTimeout(this.timer); this.timer = null; }
      this.set({ status: this.current.status === "waiting" ? (this.saved ? "saved" : "idle") : this.current.status, held, needs });
    }
  }

  /** Saves now (after any save already running). True when everything that can be saved is saved. */
  flush(): Promise<boolean> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    this.chain = this.chain.then(() => this.once());
    return this.chain;
  }

  /**
   * What the database holds now, brought into the form: a field nobody touched here simply takes it, and one
   * the owner is writing keeps their words with the other device's (`mergeValue`). `base` is what both
   * versions grew from.
   */
  absorb(newest: Row, base: Row = this.confirmed): void {
    if (this.rowId === null) return;
    const spec = this.spec();
    const row = spec.row(this.form);
    const held = spec.hold?.(row, this.form) ?? {};
    const put: Row = {};
    const known = { ...this.confirmed };
    for (const [field, theirs] of Object.entries(newest)) {
      if (!(field in row)) continue;
      known[field] = theirs;
      if (field in held) continue;
      const value = mergeValue(field, base[field], row[field], theirs);
      if (!same(value, row[field])) put[field] = value;
    }
    this.confirmed = known;
    if (Object.keys(put).length) {
      this.form = this.put(this.form, put);
      this.opts.onPut?.(put);
    }
    if (this.pending()) {
      this.keep();
      if (!this.disposed && !this.timer && this.current.status !== "saving") {
        this.set({ ...this.current, status: "waiting" });
        this.arm();
      }
    }
  }

  /** The owner chose not to keep something that could not be made: nothing of it is left on the device. */
  discard(): void {
    if (this.rowId !== null) return;
    this.changed = false;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.spec().keepNew?.(this.newId, null);
    this.keepDraft(null);
    this.set({ status: "idle", held: null, needs: null });
  }

  /** Back in use after `dispose` (React runs an effect's clean-up and set-up again in development). */
  revive(): void {
    this.disposed = false;
  }

  /** No more timers. A flush already asked for still finishes. */
  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.timer = this.retryTimer = null;
  }

  private put(form: F, fields: Row): F {
    return this.spec().apply?.(form, fields) ?? ({ ...form, ...fields } as F);
  }

  /** What something new still needs before it can be made, once the owner has written in it. */
  private needsNow(): string | null {
    const { needs } = this.spec();
    return this.blocked ? (typeof needs === "function" ? needs(this.form) : needs ?? null) : null;
  }

  private keepDraft(form: F | null): void {
    if (form === null && !this.drafted) return;
    this.drafted = form !== null;
    this.spec().keepDraft?.(form);
  }

  private arm(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.opts.delay ?? SAVE_DELAY);
  }

  /** What can be saved of the form as it stands, and why the rest can't. */
  private split(): { fields: Row; held: string | null } {
    const spec = this.spec();
    const row = spec.row(this.form);
    const held = spec.hold?.(row, this.form) ?? {};
    return { fields: without(row, Object.keys(held)), held: this.goes(spec) ? Object.values(held)[0] ?? null : null };
  }

  private heldNow(): string | null {
    return this.split().held;
  }

  /** A save would go ahead: the row exists, or a new one is ready to be made. Until then nothing is "held". */
  private goes(spec: AutosaveSpec<F>): boolean {
    return this.rowId !== null || (this.changed && Boolean(spec.create) && (spec.ready?.(this.form) ?? true));
  }

  /** Keeps the form on the device as it stands, before anything is sent. */
  private keep(): void {
    const spec = this.spec();
    const { fields } = this.split();
    if (this.rowId === null) {
      if (!spec.create) return;
      const ready = this.goes(spec);
      spec.keepNew?.(this.newId, ready ? fields : null);
      this.keepDraft(ready ? null : this.form);
      return;
    }
    for (const [k, v] of Object.entries(fields)) if (!same(v, this.confirmed[k])) this.typed.add(k);
    const kept = Object.keys(fields).filter((k) => this.typed.has(k));
    if (kept.length) spec.keep?.(this.rowId, pick(fields, kept), pick(this.confirmed, kept));
  }

  /** The fields a save would send now. */
  private left(fields: Row): string[] {
    return Object.keys(fields).filter((k) => this.unsure.has(k) || !same(fields[k], this.confirmed[k]));
  }

  private pending(): boolean {
    if (this.rowId === null) return this.goes(this.spec());
    return this.left(this.split().fields).length > 0;
  }

  private set(next: SaveState) {
    if (next.status === this.current.status && next.held === this.current.held && next.needs === this.current.needs) return;
    this.current = next;
    this.opts.onState?.(next);
  }

  private async once(): Promise<boolean> {
    const spec = this.spec();
    const { fields, held } = this.split();
    const needs = this.needsNow();
    let sending: string[] = [];
    try {
      if (this.rowId === null) {
        // A new row is made only from something the owner did: a form that came filled in and was left alone is not kept.
        if (!this.goes(spec)) {
          this.set({ status: "idle", held, needs });
          return true;
        }
        this.set({ status: "saving", held, needs });
        const done = (await spec.create!(this.newId, fields)) ?? { sent: fields, saved: fields };
        this.rowId = this.newId;
        this.keepDraft(null);
        this.form = this.put(this.form, { id: this.newId });
        this.opts.onPut?.({ id: this.newId });
        this.saved = true;
        this.confirmed = { ...done.sent };
        this.absorb(done.saved, done.sent);
      } else {
        sending = this.left(fields);
        if (sending.length) {
          this.set({ status: "saving", held, needs });
          const patch = pick(fields, sending);
          const done = (await spec.patch(this.rowId, patch, pick(this.confirmed, sending))) ?? { sent: patch, saved: patch };
          for (const k of sending) this.unsure.delete(k);
          this.saved = true;
          this.confirmed = { ...this.confirmed, ...patch };
          this.absorb(done.saved, { ...this.confirmed, ...done.sent });
        }
      }
    } catch {
      for (const k of sending) this.unsure.add(k);
      this.set({ status: "failed", held: this.heldNow(), needs: null });
      if (!this.disposed) {
        if (this.retryTimer) clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => void this.flush(), this.opts.retry ?? RETRY_DELAY);
      }
      return false;
    }
    // Typed (or undone) while that was going out: it goes too, without waiting for another key.
    const more = this.pending();
    this.set({ status: more ? "waiting" : this.changed || this.saved ? "saved" : "idle", held: this.heldNow(), needs: this.needsNow() });
    if (more && !this.timer && !this.disposed) this.arm();
    return true;
  }
}

/**
 * Where the cursor goes when the text under it is replaced by one with another device's lines in it: the same
 * place in the owner's own words. `at` is where it was in `before`.
 */
export function caretAfter(before: string, at: number, after: string): number {
  let top = 0;
  while (top < before.length && before[top] === after[top]) top++;
  if (at <= top) return at;
  let end = 0;
  while (end < before.length && end < after.length && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  if (before.length - at <= end) return after.length - (before.length - at);
  // Text came in on both sides: its line is somewhere in the new text.
  const start = before.lastIndexOf("\n", at - 1) + 1;
  const stop = before.indexOf("\n", at);
  const line = before.slice(start, stop < 0 ? undefined : stop);
  const found = `\n${after}\n`.indexOf(`\n${line}\n`);
  return Math.min(found < 0 ? at : found + (at - start), after.length);
}

const pick = (row: Row, keys: string[]): Row => Object.fromEntries(keys.map((k) => [k, row[k] ?? null]));

// ---------------------------------------------------------------------------
// What each editor saves
// ---------------------------------------------------------------------------

/** Fields of an idea the browser never writes: the AI's readings (server only), and what waits to be kept with it. */
const NOT_IDEA_FIELDS = [
  "id", "created_at", "updated_at", "template_check", "template_checked_at", "intro_check", "intro_checked_at", "title_check",
  "script_check", "pending_refs", "pending_drafts", "in_suggested", "suggested_at", "suggestion",
];

/** An idea's own fields as they are stored: the title trimmed, other titles trimmed with the empty ones dropped. */
export function ideaRow(form: import("./types.ts").IdeaDraft): Row {
  const row = without(form as Row, NOT_IDEA_FIELDS);
  row.title = (form.title ?? "").trim();
  if (Array.isArray(form.title_options)) row.title_options = form.title_options.map((t) => t.trim()).filter(Boolean);
  return row;
}

/** A new idea becomes a row once it has a title. */
export const ideaReady = (form: { title?: string | null }): boolean => Boolean(form.title?.trim());


/** Why a link can't be saved yet (it is half typed), or null when it can (or the box is empty). */
export function linkHold(link: string | null | undefined): string | null {
  const v = (link ?? "").trim();
  return v && !/^https?:\/\//i.test(v) ? "The link should start with https://, so it isn't saved yet." : null;
}

/** An idea's title is never saved empty (the old one stays until a new one is typed), and a half-typed link waits. */
export function ideaHold(row: Row): Record<string, string> {
  const link = linkHold(row.inspiration_url as string | null | undefined);
  return {
    ...(row.title ? {} : { title: "Your title can't be empty, so the old one is kept." }),
    ...(link ? { inspiration_url: link } : {}),
  };
}

/** What an editor holds of its saver. */
export interface Autosave<F> {
  state: SaveState;
  /** Tell it the form as it now stands; it saves after a short pause. */
  change(form: F): void;
  /** Save now. True when everything that can be saved is saved. */
  flush(): Promise<boolean>;
  /** Lets go of something new that can't be made yet: the owner chose not to keep it. */
  discard(): void;
  /** The row's id: null for a new form until it has been made. */
  readonly id: string | null;
  readonly savedAny: boolean;
  readonly touched: boolean;
  readonly blocked: boolean;
}

/** The saver as an editor sees it: id and the rest are read when asked, so they are right after an `await`. */
export function autosaveView<F>(saver: Autosaver<F>, state: SaveState): Autosave<F> {
  return {
    state,
    change: (form) => saver.change(form),
    flush: () => saver.flush(),
    discard: () => saver.discard(),
    get id() { return saver.id; },
    get savedAny() { return saver.savedAny; },
    get touched() { return saver.touched; },
    get blocked() { return saver.blocked; },
  };
}

/**
 * What to ask before an editor closes, or null to close at once: a new one with writing that can't be made
 * yet would not be kept, and something held back (an emptied title, a half-typed link) would stay as it was.
 */
export function askBeforeClosing(s: { id: string | null; blocked: boolean; state: SaveState }): string | null {
  if (s.id === null && s.blocked) return `${s.state.needs ?? "This isn't saved yet."} Close without keeping it?`;
  if (s.state.held) return `${s.state.held} Close anyway?`;
  return null;
}

/** Why the AI can't check an idea right now, or null when it can: it reads the idea as saved. */
export function checkWaits(id: string | null | undefined, state: SaveState): string | null {
  if (!id) return "Give the idea a title first, then check it.";
  if (state.status === "failed") return "Your last changes aren't saved yet, so it can't be checked. You can once it says Saved.";
  return state.status === "waiting" || state.status === "saving" ? "Saving your changes first…" : null;
}
