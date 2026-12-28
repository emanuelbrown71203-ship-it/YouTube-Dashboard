/**
 * Writing saves itself, like a Google Doc: a second after the owner stops typing, and at once when a box
 * closes, a page turns or the app goes to the background. Only the fields that changed are sent, so a hook
 * typed on the phone never wipes an outline written on the laptop. Until a save has gone through, what was
 * typed is also kept on the device (`keepLocal`), and goes up the next time the app opens or the connection
 * comes back (`resumeLocal`), unless another device saved newer text first. Nothing here touches React or
 * the database: the editors hand in how to save (`AutosaveSpec`).
 */

export type Row = Record<string, unknown>;

export interface SaveState {
  status: "idle" | "waiting" | "saving" | "saved" | "failed";
  /** Why part of the writing is not being saved yet (an empty title, a half-typed link), or null. */
  held: string | null;
}

export interface AutosaveSpec<F> {
  /** The database fields the form writes, cleaned the way they are stored (trimmed, empty to null). */
  row(form: F): Row;
  /** Fields that cannot be saved as they stand, each with what to tell the owner. They keep their old value. */
  hold?(row: Row, form: F): Record<string, string>;
  /** For a form that is not a row yet: whether it has what it needs to become one. */
  ready?(form: F): boolean;
  /** Makes the row (once) and gives back its id. */
  create?(row: Row): Promise<string>;
  /** Writes these fields; `base` is what the database held for them before. */
  patch(id: string, fields: Row, base: Row): Promise<void>;
}

/** The pause after the last key before saving, and the wait before trying again after a failed save. */
export const SAVE_DELAY = 1000;
export const RETRY_DELAY = 5000;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const without = (row: Row, keys: string[]): Row => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));

export class Autosaver<F> {
  private form: F;
  /** What the database holds for this row, as far as this device knows. */
  private confirmed: Row;
  private rowId: string | null;
  private chain: Promise<boolean> = Promise.resolve(true);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private current: SaveState = { status: "idle", held: null };
  private saved = false;
  private changed = false;

  constructor(
    private readonly spec: () => AutosaveSpec<F>,
    start: { id: string | null; form: F },
    private readonly opts: { delay?: number; retry?: number; onState?: (s: SaveState) => void } = {},
  ) {
    this.form = start.form;
    this.rowId = start.id;
    this.confirmed = start.id ? spec().row(start.form) : {};
  }

  get id(): string | null { return this.rowId; }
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
    if (this.timer) clearTimeout(this.timer);
    const held = this.heldNow();
    if (this.pending()) {
      this.set({ status: "waiting", held });
      this.timer = setTimeout(() => void this.flush(), this.opts.delay ?? SAVE_DELAY);
    } else {
      this.set({ status: this.current.status === "waiting" ? (this.saved ? "saved" : "idle") : this.current.status, held });
    }
  }

  /** Why part of the form, as it stands, cannot be saved yet. */
  private heldNow(): string | null {
    const spec = this.spec();
    return this.saves(spec) ? Object.values(spec.hold?.(spec.row(this.form), this.form) ?? {})[0] ?? null : null;
  }

  /** A save would go ahead: the row exists, or a new one is ready to be made. Until then nothing is "held". */
  private saves(spec: AutosaveSpec<F>): boolean {
    return this.rowId !== null || (this.changed && Boolean(spec.create) && (spec.ready?.(this.form) ?? true));
  }

  /** Saves now (after any save already running). True when everything that can be saved is saved. */
  flush(): Promise<boolean> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    this.chain = this.chain.then(() => this.once());
    return this.chain;
  }

  /** Newer saved text, swapped in only while the owner has not typed anything yet. */
  reset(form: F): boolean {
    if (this.changed) return false;
    this.form = form;
    this.confirmed = this.rowId ? this.spec().row(form) : {};
    return true;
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
  }

  private pending(): boolean {
    const spec = this.spec();
    const row = spec.row(this.form);
    const fields = without(row, Object.keys(spec.hold?.(row, this.form) ?? {}));
    if (this.rowId === null) return this.changed && Boolean(spec.create) && (spec.ready?.(this.form) ?? true);
    return Object.keys(fields).some((k) => !same(fields[k], this.confirmed[k]));
  }

  private set(next: SaveState) {
    if (next.status === this.current.status && next.held === this.current.held) return;
    this.current = next;
    this.opts.onState?.(next);
  }

  private async once(): Promise<boolean> {
    const spec = this.spec();
    const row = spec.row(this.form);
    const held = spec.hold?.(row, this.form) ?? {};
    const heldMessage = this.saves(spec) ? Object.values(held)[0] ?? null : null;
    const fields = without(row, Object.keys(held));
    try {
      if (this.rowId === null) {
        // A new row is made only from something the owner did: a form that came filled in and was left alone is not kept.
        if (!this.changed || !spec.create || !(spec.ready?.(this.form) ?? true)) {
          this.set({ status: "idle", held: heldMessage });
          return true;
        }
        this.set({ status: "saving", held: heldMessage });
        this.rowId = await spec.create(fields);
        this.confirmed = { ...fields };
        this.saved = true;
      } else {
        const patch = Object.fromEntries(Object.entries(fields).filter(([k, v]) => !same(v, this.confirmed[k])));
        const keys = Object.keys(patch);
        if (keys.length) {
          this.set({ status: "saving", held: heldMessage });
          await spec.patch(this.rowId, patch, Object.fromEntries(keys.map((k) => [k, this.confirmed[k] ?? null])));
          this.confirmed = { ...this.confirmed, ...patch };
          this.saved = true;
        }
      }
    } catch {
      this.set({ status: "failed", held: heldMessage });
      if (!this.disposed) this.retryTimer = setTimeout(() => void this.flush(), this.opts.retry ?? RETRY_DELAY);
      return false;
    }
    this.set({ status: this.pending() ? "waiting" : this.changed || this.saved ? "saved" : "idle", held: heldMessage });
    return true;
  }
}

// ---------------------------------------------------------------------------
// Copies kept on the device until a save goes through
// ---------------------------------------------------------------------------

/** The part of `Storage` the copies use, so tests can hand in their own. */
export interface KeyStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

interface LocalCopy { v: unknown; base: unknown; at: number }

export const LOCAL_PREFIX = "yt-unsaved:";
/** A copy older than this is dropped unsent: the text it was written against is long gone. */
const LOCAL_DAYS = 30;
const keyOf = (table: string, id: string, field: string) => `${LOCAL_PREFIX}${table}:${id}:${field}`;

function readCopy(store: KeyStore, key: string): LocalCopy | null {
  try {
    const parsed = JSON.parse(store.getItem(key) ?? "null") as LocalCopy | null;
    return parsed && typeof parsed === "object" && "v" in parsed ? parsed : null;
  } catch {
    return null;
  }
}

/** Keeps what is about to be sent. `base` is only noted the first time: what the database held when typing started. */
export function keepLocal(store: KeyStore, table: string, id: string, fields: Row, base: Row, now = Date.now()): void {
  for (const [field, v] of Object.entries(fields)) {
    const key = keyOf(table, id, field);
    const old = readCopy(store, key);
    store.setItem(key, JSON.stringify({ v, base: old ? old.base : base[field] ?? null, at: now }));
  }
}

/** Drops the copies of fields just saved, unless newer typing replaced them meanwhile. */
export function dropLocal(store: KeyStore, table: string, id: string, sent: Row): void {
  for (const [field, v] of Object.entries(sent)) {
    const key = keyOf(table, id, field);
    const copy = readCopy(store, key);
    if (copy && same(copy.v, v)) store.removeItem(key);
  }
}

/**
 * Sends the copies left on this device (the app was closed, or offline). A copy goes up only when the
 * database still holds what it was written against; when another device saved newer text, that text wins
 * and the copy is dropped. A copy whose write fails stays for next time. Gives back how many went up.
 */
export async function resumeLocal(
  store: KeyStore,
  db: { read(table: string, id: string, field: string): Promise<unknown | undefined>; write(table: string, id: string, fields: Row): Promise<void> },
  now = Date.now(),
): Promise<number> {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key?.startsWith(LOCAL_PREFIX)) keys.push(key);
  }
  let pushed = 0;
  for (const key of keys) {
    const copy = readCopy(store, key);
    const [table, id, field] = key.slice(LOCAL_PREFIX.length).split(":");
    if (!copy || !table || !id || !field || now - copy.at > LOCAL_DAYS * 86_400_000) {
      store.removeItem(key);
      continue;
    }
    try {
      const current = await db.read(table, id, field);
      if (current !== undefined && !same(current, copy.v) && same(current, copy.base)) {
        await db.write(table, id, { [field]: copy.v });
        pushed++;
      }
      store.removeItem(key);
    } catch {
      // Still offline, or the write was refused: kept for next time.
    }
  }
  return pushed;
}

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

/** An idea's title is never saved empty: the old one stays until a new one is typed. */
export const ideaHold = (row: Row): Record<string, string> =>
  (row.title ? {} : { title: "Your title can't be empty, so the old one is kept." });

/** Why a link can't be saved yet (it is half typed), or null when it can (or the box is empty). */
export function linkHold(link: string | null | undefined): string | null {
  const v = (link ?? "").trim();
  return v && !/^https?:\/\//i.test(v) ? "The link should start with https://, so it isn't saved yet." : null;
}

/** What an editor holds of its saver. */
export interface Autosave<F> {
  state: SaveState;
  /** Tell it the form as it now stands; it saves after a short pause. */
  change(form: F): void;
  /** Save now. True when everything that can be saved is saved. */
  flush(): Promise<boolean>;
  /** Newer saved text, swapped in only while the owner has not typed yet. */
  reset(form: F): boolean;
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
    reset: (form) => saver.reset(form),
    get id() { return saver.id; },
    get savedAny() { return saver.savedAny; },
    get touched() { return saver.touched; },
    get blocked() { return saver.blocked; },
  };
}

/**
 * What to ask before an editor closes, or null to close at once: a new one with writing that can't be made
 * yet would be lost, and something held back (an emptied title, a half-typed link) would stay as it was.
 */
export function askBeforeClosing(s: { id: string | null; blocked: boolean; state: SaveState }, needs: string): string | null {
  if (s.id === null && s.blocked) return `${needs} Close without keeping it?`;
  if (s.state.held) return `${s.state.held} Close anyway?`;
  return null;
}
