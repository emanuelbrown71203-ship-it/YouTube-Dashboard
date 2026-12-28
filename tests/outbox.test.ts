import { describe, expect, it } from "vitest";
import { Autosaver, type AutosaveSpec, type Row } from "../src/lib/autosave.ts";
import { type KeyStore, mergeText, mergeValue, Outbox, type OutboxDb, roomy } from "../src/lib/outbox.ts";

/** A Storage stand-in for the tests. */
function memory(room = Infinity): KeyStore & { keys: () => string[] } {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => { if (v.length > room) throw new Error("QuotaExceededError"); m.set(k, v); },
    removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
    keys: () => [...m.keys()],
  };
}

/** A database of one table's rows that can be offline, slow, or lose its answer after writing. */
function database(rows: Record<string, Row> = {}) {
  const writes: [string, Row][] = [];
  const reads: string[] = [];
  const state = { offline: false, loseAnswer: 0, gate: null as Promise<void> | null };
  const db: OutboxDb = {
    read: async (_t, id, fields) => {
      if (state.offline) throw new Error("offline");
      reads.push(id);
      return rows[id] ? Object.fromEntries(fields.map((f) => [f, rows[id][f] ?? null])) : null;
    },
    write: async (_t, id, fields) => {
      if (state.gate) await state.gate;
      if (state.offline) throw new Error("offline");
      writes.push([id, fields]);
      rows[id] = { ...rows[id], ...fields };
      if (state.loseAnswer > 0) { state.loseAnswer--; throw new Error("the answer never came"); }
    },
    insert: async (_t, id, row) => {
      if (state.gate) await state.gate;
      if (state.offline) throw new Error("offline");
      if (rows[id]) return false;
      writes.push([id, row]);
      rows[id] = { ...row };
      if (state.loseAnswer > 0) { state.loseAnswer--; throw new Error("the answer never came"); }
      return true;
    },
  };
  const hold = () => { let open!: () => void; state.gate = new Promise((r) => { open = r; }); return () => { state.gate = null; open(); }; };
  return { db, rows, writes, reads, state, hold };
}
const T = "yt_ideas";
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("Two versions of the same writing", () => {
  it("changes in different places both go in", () => {
    expect(mergeText("one\ntwo\nthree", "one!\ntwo\nthree", "one\ntwo\nthree\nfour")).toBe("one!\ntwo\nthree\nfour");
    expect(mergeText("one\ntwo\nthree", "one\ntwo\nthree\nfour", "zero\ntwo\nthree")).toBe("zero\ntwo\nthree\nfour");
  });
  it("the same line changed on both keeps both, the other device's first", () => {
    expect(mergeText("", "from the phone", "from the laptop")).toBe("from the laptop\nfrom the phone");
    expect(mergeText("a\nb", "a\nb phone", "a\nb laptop")).toBe("a\nb laptop\nb phone");
  });
  it("lines added at the same spot are both kept, and one added on both is there once", () => {
    expect(mergeText("a", "a\nmine", "a\ntheirs")).toBe("a\ntheirs\nmine");
    expect(mergeText("a", "a\nsame", "a\nsame\nmore")).toBe("a\nsame\nmore");
  });
  it("only one side changed: that side", () => {
    expect(mergeText("a", "a", "b")).toBe("b");
    expect(mergeText("a", "b", "a")).toBe("b");
  });
  it("writing is merged, other titles are merged as lines, and one value is the one just typed", () => {
    expect(mergeValue("hook", null, "phone", "laptop")).toBe("laptop\nphone");
    expect(mergeValue("title_options", ["A"], ["A", "mine"], ["A", "theirs"])).toEqual(["A", "theirs", "mine"]);
    expect(mergeValue("title", "Old", "Mine", "Theirs")).toBe("Mine");
    expect(mergeValue("status", "idea", "idea", "filming")).toBe("filming");
  });
});

describe("What waits on the device to be saved", () => {
  it("is kept at once, sent, and gone once it is saved", async () => {
    const st = memory(); const d = database({ i1: { hook: null } });
    const box = new Outbox(st, d.db);
    box.keep(T, "i1", { hook: "a" }, { hook: null });
    expect(st.keys()).toEqual(["yt-unsaved:yt_ideas:i1:hook"]);
    expect(await box.push(T, "i1")).toEqual({ sent: { hook: "a" }, saved: { hook: "a" } });
    expect(d.rows.i1.hook).toBe("a");
    expect(st.length).toBe(0);
  });

  it("never overwrites what another device saved in the same box", async () => {
    const st = memory(); const d = database({ i1: { hook: "from the laptop" } });
    const box = new Outbox(st, d.db);
    box.keep(T, "i1", { hook: "from the phone" }, { hook: null });
    expect(await box.push(T, "i1")).toEqual({ sent: { hook: "from the phone" }, saved: { hook: "from the laptop\nfrom the phone" } });
    expect(d.rows.i1.hook).toBe("from the laptop\nfrom the phone");
  });

  it("a box sends only its own text; another box's typing waits for its own save", async () => {
    const st = memory(); const d = database({ i1: { hook: null, outline: null } });
    const box = new Outbox(st, d.db);
    box.keep(T, "i1", { hook: "half a th" }, { hook: null });
    box.keep(T, "i1", { outline: "- [x] one" }, { outline: null });
    await box.push(T, "i1", ["outline"]);
    expect(d.writes).toEqual([["i1", { outline: "- [x] one" }]]);
    expect(box.unsaved(T, "i1")?.fields).toEqual({ hook: "half a th" });
  });

  it("typing more while a save hangs is kept, and lands last", async () => {
    const st = memory(); const d = database({ i1: { hook: null } });
    const box = new Outbox(st, d.db);
    const open = d.hold();
    box.keep(T, "i1", { hook: "a" }, { hook: null });
    const first = box.push(T, "i1");
    await tick();
    box.keep(T, "i1", { hook: "abc" }, { hook: null });
    const second = box.push(T, "i1");
    open();
    await first; await second;
    expect(d.writes.map(([, f]) => f.hook)).toEqual(["a", "abc"]);
    expect(st.length).toBe(0);
  });

  it("a save that landed but whose answer was lost is not mistaken for another device", async () => {
    const st = memory(); const d = database({ i1: { hook: null } });
    const box = new Outbox(st, d.db);
    d.state.loseAnswer = 1;
    box.keep(T, "i1", { hook: "abc" }, { hook: null });
    await expect(box.push(T, "i1")).rejects.toThrow();
    box.keep(T, "i1", { hook: "abcd" }, { hook: null });
    // The app is opened again: only the device's storage is left.
    expect((await new Outbox(st, d.db).resume()).sent).toBe(1);
    expect(d.rows.i1.hook).toBe("abcd");
  });

  it("undone before anything was sent leaves nothing behind; undone while a save runs is sent too", async () => {
    const st = memory(); const d = database({ i1: { hook: "a" } });
    const box = new Outbox(st, d.db);
    box.keep(T, "i1", { hook: "ab" }, { hook: "a" });
    box.keep(T, "i1", { hook: "a" }, { hook: "a" });
    expect(st.length).toBe(0);
    const open = d.hold();
    box.keep(T, "i1", { hook: "ab" }, { hook: "a" });
    const first = box.push(T, "i1");
    await tick();
    box.keep(T, "i1", { hook: "a" }, { hook: "a" });
    open();
    await first;
    await box.push(T, "i1");
    expect(d.rows.i1.hook).toBe("a");
    expect(st.length).toBe(0);
  });

  it("a tick on the page builds on text still waiting, it doesn't replace it", async () => {
    const st = memory(); const d = database({ i1: { outline: "- [ ] one" } });
    const box = new Outbox(st, d.db);
    box.keep(T, "i1", { outline: "- [ ] one\n- [ ] two" }, { outline: "- [ ] one" });
    box.keep(T, "i1", { outline: "- [x] one\n- [ ] two" }, { outline: "- [ ] one\n- [ ] two" });
    await box.push(T, "i1");
    expect(d.rows.i1.outline).toBe("- [x] one\n- [ ] two");
  });

  it("once newer text has come into the box, that is what the next save is compared with", async () => {
    const d = database({ i1: { outline: "one\ntwo\nthree" } });
    const box = new Outbox(memory(), d.db);
    box.keep(T, "i1", { outline: "one goes\ntwo" }, { outline: "one\ntwo" });
    // The other device's third line is brought in, then the owner writes on in it.
    box.keep(T, "i1", { outline: "one goes\ntwo\nthree" }, { outline: "one\ntwo\nthree" });
    box.keep(T, "i1", { outline: "one goes\ntwo\nthree well" }, { outline: "one\ntwo\nthree" });
    await box.push(T, "i1");
    expect(d.rows.i1.outline).toBe("one goes\ntwo\nthree well");
  });

  it("typing on in a box opened on newer text keeps what another tab of this browser still has waiting", async () => {
    const d = database({ i1: { outline: "one\ntwo\nthree" } });
    const box = new Outbox(memory(), d.db);
    box.keep(T, "i1", { outline: "one A\ntwo" }, { outline: "one\ntwo" });
    box.keep(T, "i1", { outline: "one\ntwo\nthree B" }, { outline: "one\ntwo\nthree" });
    await box.push(T, "i1");
    expect(d.rows.i1.outline).toBe("one A\ntwo\nthree B");
  });

  it("a tick on a page that shows both devices' text keeps both", async () => {
    const d = database({ i1: { outline: "- [ ] one\ntwo\nthree" } });
    const box = new Outbox(memory(), d.db);
    box.keep(T, "i1", { outline: "- [ ] one\ntwo offline" }, { outline: "- [ ] one\ntwo" });
    const [shown] = box.overlay(T, [{ id: "i1", outline: "- [ ] one\ntwo\nthree" }]);
    expect(shown.outline).toContain("two offline");
    box.keep(T, "i1", { outline: shown.outline.replace("[ ]", "[x]") }, { outline: shown.outline });
    await box.push(T, "i1");
    expect(d.rows.i1.outline).toBe(shown.outline.replace("[ ]", "[x]"));
  });

  it("lists and boxes show what is still waiting, on top of what is saved", () => {
    const box = new Outbox(memory(), database().db);
    box.keep(T, "i1", { hook: "typed offline" }, { hook: null });
    const saved = [{ id: "i1", title: "A", hook: null as string | null }, { id: "i2", title: "B", hook: "b" }];
    expect(box.overlay(T, saved)).toEqual([{ id: "i1", title: "A", hook: "typed offline" }, { id: "i2", title: "B", hook: "b" }]);
    expect(box.overlay(T, [{ id: "i1", title: "A" }])).toEqual([{ id: "i1", title: "A" }]);
    expect(box.unsaved(T, "i1")).toEqual({ fields: { hook: "typed offline" }, base: { hook: null } });
    expect(box.unsaved(T, "i2")).toBeNull();
  });

  it("a list read back with the words already in it leaves nothing waiting", () => {
    const { db } = database({ a: { hook: "Old" } });
    const out = new Outbox(memory(), db);
    out.keep(T, "a", { hook: "Old\nMine" }, { hook: "Old" });
    expect(out.overlay(T, [{ id: "a", hook: "Old\nTheirs\nMine" }])[0].hook).toBe("Old\nTheirs\nMine");
    expect(out.waiting()).toBe(0);
  });

  it("a list read again while a save goes out leaves nothing waiting once it is saved", async () => {
    const { db, rows, hold } = database({ a: { hook: "Old\nTheirs" } });
    const out = new Outbox(memory(), db);
    out.keep(T, "a", { hook: "Old\nMine" }, { hook: "Old" });
    const open = hold();
    const going = out.push(T, "a");
    await tick();
    out.overlay(T, [{ id: "a", hook: "Old\nTheirs" }]);
    open();
    await going;
    expect(rows.a.hook).toBe("Old\nTheirs\nMine");
    expect(out.waiting()).toBe(0);
  });

  it("the same moment written two ways is not a change", async () => {
    const st = memory(); const d = database({ i1: { picked_at: "2026-12-28T10:00:00+00:00", status: "idea" } });
    const box = new Outbox(st, d.db);
    box.keep(T, "i1", { picked_at: "2026-12-28T10:00:00.000Z", status: "filming" }, { picked_at: null, status: "idea" });
    await box.push(T, "i1");
    expect(d.writes).toEqual([["i1", { status: "filming" }]]);
  });
});

describe("Sending what was left on the device", () => {
  it("goes up when the app opens, and stays while there is no connection", async () => {
    const st = memory(); const d = database({ i1: { hook: null }, i2: { hook: null } });
    const box = new Outbox(st, d.db);
    box.keep(T, "i1", { hook: "a" }, { hook: null });
    box.keep(T, "i2", { hook: "b" }, { hook: null });
    d.state.offline = true;
    expect(await box.resume()).toEqual({ sent: 0, older: [] });
    expect(box.waiting()).toBe(2);
    d.state.offline = false;
    expect((await box.resume()).sent).toBe(2);
    expect(box.waiting()).toBe(0);
  });

  it("a title typed offline gives way to a newer one, and the owner is told what it said", async () => {
    const st = memory(); const d = database({ i1: { title: "From the laptop" } });
    const box = new Outbox(st, d.db);
    box.keep(T, "i1", { title: "From the phone" }, { title: "Old" });
    expect(await box.resume()).toEqual({ sent: 0, older: ["From the phone"] });
    expect(d.rows.i1.title).toBe("From the laptop");
    expect(st.length).toBe(0);
  });

  it("a row this browser can't see is kept for later, not dropped; a month-old one is let go", async () => {
    let now = 100 * 86_400_000;
    const st = memory();
    const box = new Outbox(st, database().db, () => now);
    box.keep(T, "hidden", { hook: "a" }, { hook: null });
    await box.resume();
    expect(st.length).toBe(1);
    now += 31 * 86_400_000;
    await box.resume();
    expect(st.length).toBe(0);
  });

  it("leaves a row alone while its editor is open (the editor sends its own), and what was only just typed", async () => {
    let now = 1_000_000;
    const d = database({ i1: { hook: null } });
    const box = new Outbox(memory(), d.db, () => now);
    const release = box.busy(T, "i1");
    box.keep(T, "i1", { hook: "a" }, { hook: null });
    expect((await box.resume()).sent).toBe(0);
    release();
    expect((await box.resume(10_000)).sent).toBe(0);
    now += 11_000;
    expect((await box.resume(10_000)).sent).toBe(1);
  });
});

describe("Something new, made on this device", () => {
  it("is made once even when the first answer is lost, with what was typed since", async () => {
    const st = memory(); const d = database();
    const box = new Outbox(st, d.db);
    d.state.loseAnswer = 1;
    box.keepNew(T, "n1", { title: "M", hook: null });
    await expect(box.push(T, "n1")).rejects.toThrow();
    box.keepNew(T, "n1", { title: "My idea", hook: "h" });
    await box.push(T, "n1");
    expect(Object.keys(d.rows)).toEqual(["n1"]);
    expect(d.rows.n1).toEqual({ title: "My idea", hook: "h" });
    expect(st.length).toBe(0);
  });

  it("typed on while it is being made: the rest goes in right after", async () => {
    const st = memory(); const d = database();
    const box = new Outbox(st, d.db);
    const open = d.hold();
    box.keepNew(T, "n1", { title: "M" });
    const making = box.push(T, "n1");
    await tick();
    box.keepNew(T, "n1", { title: "My idea", hook: "h" });
    open();
    expect(await making).toEqual({ sent: { title: "My idea", hook: "h" }, saved: { title: "My idea", hook: "h" } });
    expect(d.rows.n1).toEqual({ title: "My idea", hook: "h" });
    expect(st.length).toBe(0);
  });

  it("offline, it is made the next time there is a connection", async () => {
    const st = memory(); const d = database();
    d.state.offline = true;
    const box = new Outbox(st, d.db);
    box.keepNew(T, "n1", { title: "On the train" });
    await expect(box.push(T, "n1")).rejects.toThrow();
    d.state.offline = false;
    expect((await new Outbox(st, d.db).resume()).sent).toBe(1);
    expect(d.rows.n1).toEqual({ title: "On the train" });
  });

  it("not ready to be made (no title yet) is kept as a draft for the next New, until it is made or let go", () => {
    const st = memory();
    const box = new Outbox(st, database().db);
    box.keepDraft(T, { title: "", hook: "typed first" });
    expect(new Outbox(st, database().db).draft(T)).toEqual({ title: "", hook: "typed first" });
    expect(box.waiting()).toBe(0);
    box.keepDraft(T, null);
    expect(box.draft(T)).toBeNull();
  });
});

describe("A device with no room left", () => {
  it("still keeps the newest text while the app is open", () => {
    const st = memory(200);
    const store = roomy(st);
    const box = new Outbox(store, database().db);
    box.keep(T, "i1", { hook: "short" }, { hook: null });
    const long = "x".repeat(500);
    box.keep(T, "i1", { hook: long }, { hook: null });
    expect(box.unsaved(T, "i1")?.fields).toEqual({ hook: long });
    expect(st.keys()).toEqual([]);
    expect(box.waiting()).toBe(1);
  });
  it("works with no storage at all (some private windows)", () => {
    const box = new Outbox(roomy(null), database().db);
    box.keep(T, "i1", { hook: "a" }, { hook: null });
    expect(box.waiting()).toBe(1);
  });
});

describe("Two tabs of the same browser", () => {
  /** Tabs share the device's storage and the database. `close` is a tab that is gone without saving. */
  const browser = (rows: Record<string, Row>) => {
    const store = memory(), d = database(rows), closed = new Set<string>();
    let turn: Promise<unknown> = Promise.resolve();
    const alone = <R,>(_name: string, run: () => Promise<R>): Promise<R> => {
      const next = turn.catch(() => {}).then(run);
      turn = next;
      return next;
    };
    const tab = (me: string) => new Outbox(store, d.db, () => 1000, { me, gone: (t) => closed.has(t), alone });
    return { ...d, store, tab, close: (me: string) => { closed.add(me); } };
  };
  /** The hook's box, open in one tab. */
  const box = (out: Outbox, hook: string | null) => new Autosaver<{ hook: string }>((): AutosaveSpec<{ hook: string }> => ({
    row: (f) => ({ hook: f.hook || null }),
    apply: (f, fields) => ("hook" in fields ? { hook: String(fields.hook ?? "") } : f),
    keep: (id, fields, base) => out.keep(T, id, fields, base),
    unsaved: (id) => out.unsaved(T, id),
    patch: (id, fields, base) => { out.keep(T, id, fields, base); return out.push(T, id, Object.keys(fields)); },
  }), { id: "a", form: { hook: hook ?? "" } });

  it("each keeps its own typing: one never replaces the other's before it is saved", async () => {
    const b = browser({ a: { hook: "First line" } });
    const one = b.tab("one"), two = b.tab("two");
    one.keep(T, "a", { hook: "First line\nTyped in tab one" }, { hook: "First line" });
    two.keep(T, "a", { hook: "Before it all\nFirst line" }, { hook: "First line" });
    await two.push(T, "a");
    await one.push(T, "a");
    expect(b.rows.a.hook).toBe("Before it all\nFirst line\nTyped in tab one");
    expect(b.store.keys()).toEqual([]);
  });

  it("typed in turns, nothing is lost and no line is there twice", async () => {
    const b = browser({ a: { hook: "First line" } });
    const one = box(b.tab("one"), "First line"), two = box(b.tab("two"), "First line");
    one.change({ hook: "First line\nOne says" });
    two.change({ hook: "Two says\nFirst line" });
    await Promise.all([one.flush(), two.flush()]);
    one.change({ hook: one.value.hook.replace("One says", "One says hello") });
    await one.flush();
    two.change({ hook: two.value.hook.replace("Two says", "Two says hi") });
    await two.flush();
    expect(b.rows.a.hook).toBe("Two says hi\nFirst line\nOne says hello");
    expect(two.value.hook).toBe(b.rows.a.hook);
    one.dispose(); two.dispose();
  });

  it("saves at the same instant take turns", async () => {
    const b = browser({ a: { hook: null } });
    const one = b.tab("one"), two = b.tab("two");
    one.keep(T, "a", { hook: "One" }, { hook: null });
    two.keep(T, "a", { hook: "Two" }, { hook: null });
    const open = b.hold();
    const both = Promise.all([one.push(T, "a"), two.push(T, "a")]);
    await tick();
    open();
    await both;
    expect(b.rows.a.hook).toBe("One\nTwo");
  });

  it("a tab still open sends its own; one that was closed is picked up by the next, in lists, boxes and saves", async () => {
    const b = browser({ a: { hook: "Old", notes: null } });
    const one = b.tab("one"), two = b.tab("two");
    one.keep(T, "a", { hook: "Old\nTyped in tab one" }, { hook: "Old" });
    expect(two.waiting()).toBe(0);
    expect(two.unsaved(T, "a")).toBeNull();
    expect(await two.resume()).toEqual({ sent: 0, older: [] });
    expect(one.waiting()).toBe(1);
    b.close("one");
    expect(two.waiting()).toBe(1);
    expect(two.overlay(T, [{ id: "a", hook: "Old" }])[0].hook).toBe("Old\nTyped in tab one");
    expect(two.unsaved(T, "a")?.fields).toEqual({ hook: "Old\nTyped in tab one" });
    expect((await two.resume()).sent).toBe(1);
    expect(b.rows.a.hook).toBe("Old\nTyped in tab one");
    expect(b.store.keys()).toEqual([]);
  });

  it("a box that was open before the other tab closed keeps both texts", async () => {
    const b = browser({ a: { hook: "Old" } });
    const one = b.tab("one"), two = b.tab("two");
    const release = two.busy(T, "a");
    one.keep(T, "a", { hook: "Old\nTyped in tab one" }, { hook: "Old" });
    b.close("one");
    two.overlay(T, [{ id: "a", hook: "Old" }]);
    two.keep(T, "a", { hook: "Typed in tab two\nOld" }, { hook: "Old" });
    await two.push(T, "a", ["hook"]);
    release();
    await two.resume();
    expect(b.rows.a.hook).toBe("Typed in tab two\nOld\nTyped in tab one");
    expect(b.store.keys()).toEqual([]);
  });

  it("text left on the device by the version before this one is still sent", async () => {
    const b = browser({ a: { hook: "Old" } });
    new Outbox(b.store, b.db, () => 1000).keep(T, "a", { hook: "Old\nLeft behind" }, { hook: "Old" });
    const two = b.tab("two");
    expect(two.unsaved(T, "a")?.fields).toEqual({ hook: "Old\nLeft behind" });
    await two.resume();
    expect(b.rows.a.hook).toBe("Old\nLeft behind");
    expect(b.store.keys()).toEqual([]);
  });

  it("a new one begun in a closed tab is made by the next; one still being made elsewhere is left alone", async () => {
    const b = browser({});
    const one = b.tab("one"), two = b.tab("two");
    one.keepNew(T, "new", { title: "Begun in tab one" });
    expect((await two.resume()).sent).toBe(0);
    b.close("one");
    expect((await two.resume()).sent).toBe(1);
    expect(b.rows.new.title).toBe("Begun in tab one");
    expect(b.store.keys()).toEqual([]);
  });

  it("two new forms with no title yet don't share one draft; a closed tab's is offered once", () => {
    const b = browser({});
    const one = b.tab("one"), two = b.tab("two"), three = b.tab("three");
    one.keepDraft(T, { hook: "One's idea" });
    expect(two.draft(T)).toBeNull();
    two.keepDraft(T, { hook: "Two's idea" });
    expect(one.draft(T)).toEqual({ hook: "One's idea" });
    two.keepDraft(T, null);
    expect(one.draft(T)).toEqual({ hook: "One's idea" });
    b.close("one");
    expect(two.draft(T)).toEqual({ hook: "One's idea" });
    expect(three.draft(T)).toBeNull();
    two.keepDraft(T, null);
    expect(b.store.keys()).toEqual([]);
  });

  it("a draft left by the version before this one opens the next new form", () => {
    const b = browser({});
    new Outbox(b.store, b.db).keepDraft(T, { hook: "From before" });
    const two = b.tab("two");
    expect(two.draft(T)).toEqual({ hook: "From before" });
    two.keepDraft(T, null);
    expect(b.store.keys()).toEqual([]);
  });
});
