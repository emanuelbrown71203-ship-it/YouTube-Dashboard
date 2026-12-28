/**
 * What the owner typed and has not been saved yet, kept on the device. Every autosave goes out through here:
 * the text is written to the device the moment it is typed (`keep`), sent one save at a time for each row
 * (`push`), and taken off the device only once the database has it. A save first looks at what the database
 * holds now. When another device changed the same box meanwhile, both versions are kept (`mergeText`), so
 * nothing the owner wrote is ever silently replaced. What could not be sent goes up later (`resume`).
 * Nothing here touches React or Supabase: `api.ts` hands in how to read and write.
 */

import type { Row } from "./autosave.ts";

/** The part of `Storage` this uses, so tests can hand in their own. */
export interface KeyStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
  readonly length: number;
}

export interface OutboxDb {
  /** These fields of one row as saved now, or null when this browser can't see the row. */
  read(table: string, id: string, fields: string[]): Promise<Row | null>;
  write(table: string, id: string, fields: Row): Promise<void>;
  /** Makes the row. False when it is already there. */
  insert(table: string, id: string, row: Row): Promise<boolean>;
}

/** The device's storage, with room in memory for what it can't take (it is full, or switched off). */
export function roomy(store: KeyStore | null): KeyStore {
  const extra = new Map<string, string>();
  const keys = () => [...Array.from({ length: store?.length ?? 0 }, (_, i) => store!.key(i)).filter((k): k is string => k !== null && !extra.has(k)), ...extra.keys()];
  return {
    getItem: (k) => extra.get(k) ?? store?.getItem(k) ?? null,
    setItem: (k, v) => {
      try {
        if (!store) throw new Error("no storage");
        store.setItem(k, v);
        extra.delete(k);
      } catch {
        extra.set(k, v);
        store?.removeItem(k);
      }
    },
    removeItem: (k) => { extra.delete(k); store?.removeItem(k); },
    key: (i) => keys()[i] ?? null,
    get length() { return keys().length; },
  };
}

// ---------------------------------------------------------------------------
// Two versions of the same writing
// ---------------------------------------------------------------------------

/** The same moment can be written two ways ("…00.000Z" here, "…00+00:00" from the database). */
const norm = (v: unknown) => (typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(v) && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : v ?? null);
export const same = (a: unknown, b: unknown): boolean => JSON.stringify(norm(a)) === JSON.stringify(norm(b));

/** Boxes that hold lines, where two versions can both be kept. Everywhere else there is one value. */
const WRITING = ["hook", "concept", "outline", "notes", "thumbnail_concept", "title_options", "text", "body", "plan", "learned"];

/** What one version changed: which lines of the old text it replaced, and with what. */
function changeIn(from: string[], to: string[]) {
  let top = 0;
  while (top < from.length && top < to.length && from[top] === to[top]) top++;
  let end = 0;
  while (end < from.length - top && end < to.length - top && from[from.length - 1 - end] === to[to.length - 1 - end]) end++;
  return { from: top, until: from.length - end, put: to.slice(top, to.length - end) };
}

/**
 * Two versions of a text that both grew from `base`. Changes in different places both go in; where the same
 * lines were changed, the other device's version stays and the owner's lines from here go under it.
 */
export function mergeText(base: string, mine: string, theirs: string): string {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const old = base.split("\n");
  const m = changeIn(old, mine.split("\n")), t = changeIn(old, theirs.split("\n"));
  const added = m.put.filter((l) => !l.trim() || !t.put.includes(l));
  const lines = [...old];
  if (m.from >= t.until && !(m.from === t.from && m.until === t.until && m.until > m.from)) {
    lines.splice(m.from, m.until - m.from, ...(m.from === t.until ? added : m.put));
    lines.splice(t.from, t.until - t.from, ...t.put);
  } else if (m.until <= t.from) {
    lines.splice(t.from, t.until - t.from, ...t.put);
    lines.splice(m.from, m.until - m.from, ...m.put);
  } else {
    const from = Math.min(m.from, t.from), until = Math.max(m.until, t.until);
    const all = theirs.split("\n");
    const kept = all.slice(from, all.length - (old.length - until));
    lines.splice(from, until - from, ...kept, ...added.filter((l) => l.trim() && !kept.includes(l)));
  }
  return lines.join("\n");
}

/** The value to keep when `mine` and `theirs` both came from `base`: writing is merged; one value is the one from here. */
export function mergeValue(field: string, base: unknown, mine: unknown, theirs: unknown): unknown {
  if (same(mine, theirs) || same(theirs, base)) return mine;
  if (same(mine, base)) return theirs;
  if (!WRITING.includes(field)) return mine;
  const text = (v: unknown) => (Array.isArray(v) ? v.join("\n") : typeof v === "string" ? v : "");
  const merged = mergeText(text(base), text(mine), text(theirs));
  return Array.isArray(mine) || Array.isArray(theirs) ? merged.split("\n").filter(Boolean) : merged || null;
}

// ---------------------------------------------------------------------------
// The outbox
// ---------------------------------------------------------------------------

/** One field waiting: what was typed, what the database held when typing began, and marks of what was sent without an answer. */
interface Copy { v: unknown; base: unknown; at: number; sent?: number[] }
interface NewRow { row: Row; at: number }
/** What went out of these boxes, and what the database holds for them now. */
export interface Pushed { sent: Row; saved: Row }

const WAITING = "yt-unsaved:";
const DRAFT = "yt-draft:";
/** Stands for "the whole row, not made yet" where a field's name goes. */
const WHOLE = "+";
/** A copy older than this is let go unsent: the text it was written against is long gone. */
const KEEP_DAYS = 30;
/** One-value boxes whose words are worth telling the owner about when a newer version is kept instead. */
const WORDS = ["title", "name", "what", "why", "note", "source", "source_url", "inspiration_url", "target_keyword"];

/** A short mark of a value, to recognise it again without keeping it. */
function markOf(v: unknown): number {
  const text = JSON.stringify(norm(v));
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 33) ^ text.charCodeAt(i)) >>> 0;
  return h;
}

export class Outbox {
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly open = new Map<string, number>();

  constructor(
    private readonly store: KeyStore,
    private readonly db: OutboxDb,
    private readonly now: () => number = Date.now,
  ) {}

  /** Keeps what was typed on the device, before anything is sent. `base` is what the database held before it. */
  keep(table: string, id: string, fields: Row, base: Row): void {
    for (const [field, v] of Object.entries(fields)) {
      const key = this.keyOf(table, id, field);
      const old = this.read<Copy>(key);
      const seen = !old || same(base[field], old.base) || same(base[field], old.v) || Boolean(old.sent?.includes(markOf(base[field])));
      // Newer text has come into the box since: that is what the next save is compared with.
      const from = old && seen ? old.base : base[field] ?? null;
      const unanswered = Boolean(old?.sent?.length);
      // Back to what is saved, and nothing else was sent: there is nothing left to send.
      if (same(v, from) && !unanswered) { this.store.removeItem(key); continue; }
      const value = seen ? v ?? null : mergeValue(field, from, v, mergeValue(field, old!.base, old!.v, from));
      this.put(key, { v: value, base: from, at: old && same(old.v, value) ? old.at : this.now(), ...(unanswered ? { sent: old!.sent } : {}) });
    }
  }

  /** Keeps something new until it has been made. Null forgets it (its title was taken out again). */
  keepNew(table: string, id: string, row: Row | null): void {
    const key = this.keyOf(table, id, WHOLE);
    if (row) this.put(key, { row, at: this.now() }); else this.store.removeItem(key);
  }

  /** A new form that can't be made yet (no title): the next New of its kind opens on it. Null lets it go. */
  keepDraft(table: string, form: unknown): void {
    if (form) this.store.setItem(DRAFT + table, JSON.stringify(form)); else this.store.removeItem(DRAFT + table);
  }
  draft<F>(table: string): F | null {
    return this.read<F>(DRAFT + table);
  }

  /** What this row still has waiting here, and what the database held under it. */
  unsaved(table: string, id: string): { fields: Row; base: Row } | null {
    const copies = this.copies(table, id);
    if (!copies.length) return null;
    return {
      fields: Object.fromEntries(copies.map((c) => [c.field, c.copy.v])),
      base: Object.fromEntries(copies.map((c) => [c.field, c.copy.base])),
    };
  }

  /** Rows as saved, with what is still waiting here put on top, so a page never shows less than was typed. */
  overlay<T extends { id: string }>(table: string, rows: T[]): T[] {
    const waiting = new Set(this.rows().filter((r) => r.table === table).map((r) => r.id));
    if (!waiting.size) return rows;
    return rows.map((row) => {
      if (!waiting.has(row.id)) return row;
      const next: Row = { ...row };
      for (const { field, key, copy } of this.copies(table, row.id)) {
        if (!(field in next)) continue;
        const now = next[field] ?? null;
        next[field] = this.together(field, copy, now);
        // Both devices' lines are on the page now, so a tick there builds on both.
        if (WRITING.includes(field) && !this.ours(copy, now)) this.put(key, { ...copy, v: next[field], base: now });
      }
      return next as T;
    });
  }

  /** How many rows have something waiting. */
  waiting(): number {
    return this.rows().length;
  }

  /** An editor is open on this row and sends its own typing: `resume` leaves it alone until released. */
  busy(table: string, id: string): () => void {
    const key = `${table}:${id}`;
    this.open.set(key, (this.open.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.open.get(key) ?? 1) - 1;
      if (left > 0) this.open.set(key, left); else this.open.delete(key);
    };
  }

  /**
   * Sends what these boxes of the row have waiting (all of them when none are named), after anything already
   * on its way. Gives back what went out and what is saved now: they differ when another device's text was kept too.
   */
  async push(table: string, id: string, fields?: string[]): Promise<Pushed> {
    const { sent, saved } = await this.inTurn(table, id, () => this.send(table, id, false, fields));
    return { sent, saved };
  }

  /** Runs after every save already asked for on this row, so a read never brings back text older than a save. */
  inTurn<T>(table: string, id: string, run: () => Promise<T>): Promise<T> {
    const key = `${table}:${id}`;
    const turn = (this.queues.get(key) ?? Promise.resolve()).catch(() => {}).then(run);
    this.queues.set(key, turn);
    const done = () => { if (this.queues.get(key) === turn) this.queues.delete(key); };
    turn.then(done, done);
    return turn;
  }

  /**
   * Sends everything left on this device: the app was closed, or there was no connection. `age` leaves what
   * was typed in the last moments to the editor it is being typed in. `older` is what gave way to a newer
   * title (or link, or name) saved on another device, for the owner to see.
   */
  async resume(age = 0): Promise<{ sent: number; older: string[] }> {
    const older: string[] = [];
    let sent = 0;
    for (const { table, id, at } of this.rows()) {
      if (this.now() - at > KEEP_DAYS * 86_400_000) { this.forget(table, id); continue; }
      if (this.open.has(`${table}:${id}`) || this.now() - at < age) continue;
      try {
        const res = await this.inTurn(table, id, () => this.send(table, id, true));
        if (res.wrote) sent++;
        older.push(...res.older);
      } catch {
        // Still offline, or refused: kept for next time.
      }
    }
    return { sent, older };
  }

  private async send(table: string, id: string, later: boolean, fields?: string[]): Promise<Pushed & { wrote: boolean; older: string[] }> {
    const made = await this.make(table, id);
    const copies = this.copies(table, id).filter((c) => !fields || fields.includes(c.field));
    if (!copies.length) return { sent: made ?? {}, saved: made ?? {}, wrote: Boolean(made), older: [] };
    const current = await this.db.read(table, id, copies.map((c) => c.field));
    if (!current) throw new Error("That could not be found.");
    const older: string[] = [];
    const sent: Row = { ...made }, saved: Row = { ...made }, write: Row = {};
    for (const { field, copy } of copies) {
      const now = current[field] ?? null;
      let value = this.together(field, copy, now);
      // Sent long after it was typed: one value (a title, a stage) gives way to the newer one.
      if (later && !WRITING.includes(field) && !this.ours(copy, now) && !same(value, now)) {
        if (WORDS.includes(field) && typeof value === "string" && value.trim()) older.push(value);
        value = now;
      }
      sent[field] = copy.v;
      saved[field] = value;
      if (!same(value, now)) write[field] = value;
    }
    if (Object.keys(write).length) {
      // Marked before it goes: if the answer is lost, what the database holds next time is known as ours.
      for (const { field, key } of copies) {
        const copy = this.read<Copy>(key);
        if (copy && field in write) this.put(key, { ...copy, sent: [...(copy.sent ?? []), markOf(write[field])].slice(-50) });
      }
      await this.db.write(table, id, write);
    }
    for (const { field, key, copy } of copies) {
      const now = this.read<Copy>(key);
      if (!now) continue;
      if (same(now.v, copy.v)) this.store.removeItem(key);
      // Typed on while this was going out: the rest waits, on top of what is saved now.
      else this.put(key, { v: mergeValue(field, copy.v, now.v, saved[field]), base: saved[field], at: now.at });
    }
    return { sent, saved, wrote: Boolean(made) || Object.keys(write).length > 0, older };
  }

  /** Makes a row that isn't there yet, and gives back what it was made with. What was typed meanwhile waits as fields of it. */
  private async make(table: string, id: string): Promise<Row | null> {
    const key = this.keyOf(table, id, WHOLE);
    const waiting = this.read<NewRow>(key);
    if (!waiting) return null;
    const { row } = waiting;
    if (!(await this.db.insert(table, id, row))) {
      // An earlier try got through and its answer was lost. Anything typed since goes in now.
      const there = await this.db.read(table, id, Object.keys(row));
      if (!there) throw new Error("That could not be found.");
      const rest = Object.fromEntries(Object.entries(row).filter(([f, v]) => !same(v, there[f])));
      if (Object.keys(rest).length) await this.db.write(table, id, rest);
    }
    const now = this.read<NewRow>(key);
    this.store.removeItem(key);
    if (now) {
      for (const [f, v] of Object.entries(now.row)) {
        if (!same(v, row[f])) this.put(this.keyOf(table, id, f), { v: v ?? null, base: row[f] ?? null, at: now.at });
      }
    }
    return row;
  }

  /** What the database holds is what this text was written against, or something this device sent itself. */
  private ours(copy: Copy, now: unknown): boolean {
    return same(now, copy.base) || Boolean(copy.sent?.includes(markOf(now)));
  }
  private together(field: string, copy: Copy, now: unknown): unknown {
    return this.ours(copy, now) ? copy.v : mergeValue(field, copy.base, copy.v, now);
  }

  private keyOf(table: string, id: string, field: string) { return `${WAITING}${table}:${id}:${field}`; }
  private put(key: string, value: Copy | NewRow) { this.store.setItem(key, JSON.stringify(value)); }
  private read<T>(key: string): T | null {
    try {
      const value = JSON.parse(this.store.getItem(key) ?? "null") as T | null;
      return value && typeof value === "object" ? value : null;
    } catch {
      return null;
    }
  }
  private keys(): string[] {
    return Array.from({ length: this.store.length }, (_, i) => this.store.key(i)).filter((k): k is string => Boolean(k?.startsWith(WAITING)));
  }
  private copies(table: string, id: string): { field: string; key: string; copy: Copy }[] {
    const start = `${WAITING}${table}:${id}:`;
    return this.keys().filter((k) => k.startsWith(start) && k !== start + WHOLE)
      .map((key) => ({ field: key.slice(start.length), key, copy: this.read<Copy>(key)! })).filter((c) => c.copy);
  }
  /** Every row with something waiting, and when it was last typed in. */
  private rows(): { table: string; id: string; at: number }[] {
    const all = new Map<string, { table: string; id: string; at: number }>();
    for (const key of this.keys()) {
      const [table, id] = key.slice(WAITING.length).split(":");
      const at = this.read<{ at: number }>(key)?.at ?? 0;
      const row = all.get(`${table}:${id}`);
      if (row) row.at = Math.max(row.at, at); else all.set(`${table}:${id}`, { table, id, at });
    }
    return [...all.values()];
  }
  private forget(table: string, id: string) {
    for (const key of this.keys()) if (key.startsWith(`${WAITING}${table}:${id}:`)) this.store.removeItem(key);
  }
}
