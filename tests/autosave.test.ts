import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Autosaver, autosaveView, type AutosaveSpec, type KeyStore, type Row, askBeforeClosing, dropLocal, ideaHold, ideaReady, ideaRow, keepLocal, linkHold, resumeLocal } from "../src/lib/autosave.ts";
import type { IdeaDraft } from "../src/lib/types.ts";

type Form = { title: string; hook: string | null };

/** A spec that records what it was asked to save; `patches` and `creates` can be held open or made to fail. */
function recorder(opts: { id?: string | null; ready?: (f: Form) => boolean; hold?: AutosaveSpec<Form>["hold"] } = {}) {
  const calls: { kind: "patch" | "create"; id?: string; fields: Row; base?: Row }[] = [];
  let fail = 0;
  let gate: Promise<void> | null = null;
  const spec: AutosaveSpec<Form> = {
    row: (f) => ({ title: f.title.trim(), hook: f.hook }),
    hold: opts.hold,
    ready: opts.ready,
    create: async (row) => {
      calls.push({ kind: "create", fields: row });
      if (gate) await gate;
      return "new-id";
    },
    patch: async (id, fields, base) => {
      calls.push({ kind: "patch", id, fields, base });
      if (gate) await gate;
      if (fail > 0) { fail--; throw new Error("offline"); }
    },
  };
  return {
    calls, spec,
    failNext: (n = 1) => { fail = n; },
    hold: () => { let open!: () => void; gate = new Promise((r) => { open = r; }); return () => { gate = null; open(); }; },
  };
}

const start = (form: Partial<Form> = {}, id: string | null = "i1") => ({ id, form: { title: "Old", hook: null, ...form } });

describe("Autosave", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves a second after the last change, only what changed", async () => {
    const r = recorder();
    const s = new Autosaver(() => r.spec, start());
    s.change({ title: "Old", hook: "a" });
    await vi.advanceTimersByTimeAsync(400);
    s.change({ title: "Old", hook: "ab" });
    await vi.advanceTimersByTimeAsync(900);
    expect(r.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(r.calls).toEqual([{ kind: "patch", id: "i1", fields: { hook: "ab" }, base: { hook: null } }]);
    expect(s.state.status).toBe("saved");
    expect(s.savedAny).toBe(true);
  });

  it("never runs two saves at once; the newest text lands last", async () => {
    const r = recorder();
    const s = new Autosaver(() => r.spec, start());
    const open = r.hold();
    s.change({ title: "Old", hook: "a" });
    const first = s.flush();
    await vi.advanceTimersByTimeAsync(0);
    s.change({ title: "Old", hook: "abc" });
    const second = s.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(r.calls).toHaveLength(1);
    open();
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(r.calls.map((c) => c.fields)).toEqual([{ hook: "a" }, { hook: "abc" }]);
    expect(r.calls[1].base).toEqual({ hook: "a" });
  });

  it("tries again every 5 seconds after a failed save, and flush says whether it is saved", async () => {
    const r = recorder();
    const s = new Autosaver(() => r.spec, start());
    r.failNext();
    s.change({ title: "Old", hook: "a" });
    expect(await s.flush()).toBe(false);
    expect(s.state.status).toBe("failed");
    await vi.advanceTimersByTimeAsync(4_999);
    expect(r.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.calls).toHaveLength(2);
    expect(s.state.status).toBe("saved");
    expect(await s.flush()).toBe(true);
  });

  it("holds back what cannot be saved and saves the rest", async () => {
    const r = recorder({ hold: (row): Record<string, string> => (row.title ? {} : { title: "Your title is empty, so the old one is kept." }) });
    const s = new Autosaver(() => r.spec, start());
    s.change({ title: "  ", hook: "a" });
    expect(await s.flush()).toBe(true);
    expect(r.calls).toEqual([{ kind: "patch", id: "i1", fields: { hook: "a" }, base: { hook: null } }]);
    expect(s.state.held).toBe("Your title is empty, so the old one is kept.");
    s.change({ title: "New", hook: "a" });
    await s.flush();
    expect(r.calls[1].fields).toEqual({ title: "New" });
    expect(s.state.held).toBeNull();
  });

  it("says at once why something is held, even when nothing else waits to be saved", () => {
    const r = recorder({ hold: (row): Record<string, string> => (row.title ? {} : { title: "Your title is empty, so the old one is kept." }) });
    const s = new Autosaver(() => r.spec, start());
    s.change({ title: "", hook: null });
    expect(s.state.held).toBe("Your title is empty, so the old one is kept.");
    s.change({ title: "Old", hook: null });
    expect(s.state.held).toBeNull();
  });

  it("makes a new row once it has what it needs, and only once", async () => {
    const r = recorder({ ready: (f) => f.title.trim() !== "" });
    const s = new Autosaver(() => r.spec, start({ title: "" }, null));
    s.change({ title: "", hook: "a" });
    expect(await s.flush()).toBe(true);
    expect(r.calls).toHaveLength(0);
    const open = r.hold();
    s.change({ title: "M", hook: "a" });
    const a = s.flush();
    await vi.advanceTimersByTimeAsync(0);
    s.change({ title: "My", hook: "a" });
    const b = s.flush();
    s.change({ title: "My idea", hook: "a" });
    const c = s.flush();
    await vi.advanceTimersByTimeAsync(0);
    open();
    await Promise.all([a, b, c]);
    expect(r.calls.filter((x) => x.kind === "create")).toHaveLength(1);
    expect(r.calls[0].fields).toEqual({ title: "M", hook: "a" });
    expect(s.id).toBe("new-id");
    expect(r.calls.slice(1)).toEqual([{ kind: "patch", id: "new-id", fields: { title: "My idea" }, base: { title: "M" } }]);
  });

  it("never makes a row the owner did not touch, even when flushed (a filled-in idea closed as it came)", async () => {
    const r = recorder({ ready: (f) => f.title.trim() !== "" });
    const s = new Autosaver(() => r.spec, start({ title: "Filled in" }, null));
    expect(await s.flush()).toBe(true);
    expect(r.calls).toHaveLength(0);
    s.change({ title: "Filled in", hook: null });
    await s.flush();
    expect(r.calls.map((c) => c.kind)).toEqual(["create"]);
  });

  it("what an editor reads after a save is live, not what it was when the screen was drawn", async () => {
    const r = recorder({ ready: (f) => f.title.trim() !== "" });
    const s = new Autosaver(() => r.spec, start({ title: "" }, null));
    const view = autosaveView(s, s.state);
    s.change({ title: "Typed and closed at once", hook: null });
    await view.flush();
    expect(view.id).toBe("new-id");
    expect(view.savedAny).toBe(true);
    expect(view.touched).toBe(true);
  });

  it("a new form that can't be made yet says nothing is held, even after a save pass (nothing old is kept)", async () => {
    const r = recorder({ ready: (f) => f.title.trim() !== "", hold: (row): Record<string, string> => (row.title ? {} : { title: "Empty, so the old one is kept." }) });
    const s = new Autosaver(() => r.spec, start({ title: "" }, null));
    await s.flush();
    expect(s.state.held).toBeNull();
    s.change({ title: "", hook: "a hook" });
    expect(s.state.held).toBeNull();
  });

  it("says when a new form has writing but cannot be made yet", async () => {
    const r = recorder({ ready: (f) => f.title.trim() !== "" });
    const s = new Autosaver(() => r.spec, start({ title: "" }, null));
    expect(s.blocked).toBe(false);
    s.change({ title: "", hook: "a" });
    expect(s.blocked).toBe(true);
  });

  it("reset swaps in newer saved text only before the owner types", async () => {
    const r = recorder();
    const s = new Autosaver(() => r.spec, start());
    expect(s.reset({ title: "Old", hook: "from the laptop" })).toBe(true);
    s.change({ title: "Old", hook: "from the laptop!" });
    expect(s.reset({ title: "Old", hook: "other" })).toBe(false);
    await s.flush();
    expect(r.calls[0]).toEqual({ kind: "patch", id: "i1", fields: { hook: "from the laptop!" }, base: { hook: "from the laptop" } });
  });
});

/** A Storage stand-in for the tests. */
function memory(): KeyStore & { dump: () => Record<string, unknown> } {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => { m.set(k, v); },
    removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
    dump: () => Object.fromEntries([...m].map(([k, v]) => [k, JSON.parse(v)])),
  };
}

describe("Autosave: copies kept on the device", () => {
  it("keeps the first base, and is dropped once that text is saved", () => {
    const st = memory();
    keepLocal(st, "yt_ideas", "i1", { hook: "a" }, { hook: null }, 1000);
    keepLocal(st, "yt_ideas", "i1", { hook: "ab" }, { hook: "a" }, 2000);
    expect(st.dump()).toEqual({ "yt-unsaved:yt_ideas:i1:hook": { v: "ab", base: null, at: 2000 } });
    dropLocal(st, "yt_ideas", "i1", { hook: "a" });
    expect(st.length).toBe(1);
    dropLocal(st, "yt_ideas", "i1", { hook: "ab" });
    expect(st.length).toBe(0);
  });

  it("goes up only when nothing newer was saved, and stays while the write fails", async () => {
    const st = memory();
    const day = 86_400_000;
    const now = 100 * day;
    keepLocal(st, "yt_ideas", "i1", { hook: "mine" }, { hook: "was" }, now);
    keepLocal(st, "yt_ideas", "i2", { hook: "mine" }, { hook: "was" }, now);
    keepLocal(st, "yt_notes", "n1", { text: "line" }, { text: "old" }, now);
    keepLocal(st, "yt_scripts", "s1", { body: "ancient" }, { body: "x" }, now - 31 * day);
    keepLocal(st, "yt_goals", "g1", { plan: "p" }, { plan: null }, now);
    const writes: [string, string, Row][] = [];
    const db = {
      read: async (_table: string, id: string) => (
        id === "i1" ? "was" : id === "i2" ? "newer from the laptop" : id === "n1" ? "old" : id === "g1" ? null : "x"
      ),
      write: async (table: string, id: string, fields: Row) => {
        if (!table) throw new Error("no table");
        if (id === "n1") throw new Error("offline");
        writes.push([table, id, fields]);
      },
    };
    expect(await resumeLocal(st, db, now)).toBe(2);
    expect(writes).toEqual([["yt_ideas", "i1", { hook: "mine" }], ["yt_goals", "g1", { plan: "p" }]]);
    expect(Object.keys(st.dump())).toEqual(["yt-unsaved:yt_notes:n1:text"]);
  });

  it("drops a copy whose row is gone", async () => {
    const st = memory();
    keepLocal(st, "yt_ideas", "gone", { hook: "a" }, { hook: null });
    expect(await resumeLocal(st, { read: async () => undefined, write: async () => { throw new Error("no"); } })).toBe(0);
    expect(st.length).toBe(0);
  });
});

describe("Autosave: what each editor saves", () => {
  it("an idea's row is its own fields, cleaned", () => {
    const form = {
      id: "x", title: " A ", title_options: [" B ", " "], hook: null, template_check: null, title_check: null, pending_refs: [], pending_drafts: [],
      in_suggested: false, suggestion: null, created_at: "2026-12-01", updated_at: "2026-12-02",
    } as unknown as IdeaDraft;
    expect(ideaRow(form)).toEqual({ title: "A", title_options: ["B"], hook: null });
  });
});

describe("Autosave: the idea editor", () => {
  it("a new idea is made only once it has a title", () => {
    expect(ideaReady({ title: "  " })).toBe(false);
    expect(ideaReady({ title: "Elden Ring using only summons" })).toBe(true);
  });
  it("an emptied title is held, the rest still saves", () => {
    expect(ideaHold({ title: "", hook: "a" })).toEqual({ title: "Your title can't be empty, so the old one is kept." });
    expect(ideaHold({ title: "A", hook: "a" })).toEqual({});
  });
});

describe("Autosave: goals, tests, lines, templates, scripts", () => {
  it("a link is held until it starts with https", () => {
    expect(linkHold("htt")).toBe("The link should start with https://, so it isn't saved yet.");
    expect(linkHold("https://a")).toBeNull();
    expect(linkHold("http://a")).toBeNull();
    expect(linkHold("")).toBeNull();
    expect(linkHold(null)).toBeNull();
  });
});

describe("Autosave: closing an editor", () => {
  const idle = { status: "saved" as const, held: null };
  it("asks before dropping a new one that can't be made yet", () => {
    expect(askBeforeClosing({ id: null, blocked: true, state: idle }, "Give the idea a title to keep it.")).toBe("Give the idea a title to keep it. Close without keeping it?");
  });
  it("asks before closing on something held back, so a half-typed link is not lost unseen", () => {
    expect(askBeforeClosing({ id: "a", blocked: false, state: { status: "saved", held: "The link should start with https://, so it isn't saved yet." } }, ""))
      .toBe("The link should start with https://, so it isn't saved yet. Close anyway?");
  });
  it("closes without asking when everything is saved", () => {
    expect(askBeforeClosing({ id: "a", blocked: false, state: idle }, "")).toBeNull();
    expect(askBeforeClosing({ id: null, blocked: false, state: { status: "idle", held: null } }, "x")).toBeNull();
  });
});

describe("Autosave: the notebook", () => {
  it("a note part is written back into the whole line, and an emptied line is held", async () => {
    const { noteSave } = await import("../src/lib/notebook.ts");
    expect(noteSave("Podcast\nold point\n\nVideo\nkeep this", 0, "new point")).toBe("Podcast\nnew point\n\nVideo\nkeep this");
    expect(noteSave("just one line", null, "  ")).toBeNull();
    expect(noteSave("Podcast\nold\n\nVideo\nkeep", 0, "")).toBe("Podcast\n\nVideo\nkeep");
  });
});
