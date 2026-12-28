import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Autosaver, autosaveView, type AutosaveSpec, type Row, type SaveState, askBeforeClosing, caretAfter, checkWaits, ideaHold, ideaReady, ideaRow, linkHold } from "../src/lib/autosave.ts";
import { placeOfTap } from "../src/lib/notes.ts";
import type { IdeaDraft } from "../src/lib/types.ts";

type Form = { title: string; hook: string | null };

/** A spec that records what it was asked to save; `patches` and `creates` can be held open or made to fail. */
function recorder(opts: { id?: string | null; ready?: (f: Form) => boolean; hold?: AutosaveSpec<Form>["hold"] } = {}) {
  const calls: { kind: "patch" | "create"; id?: string; fields: Row; base?: Row }[] = [];
  const kept: { id: string; fields: Row | null; base: Row | null }[] = [];
  const drafts: (Form | null)[] = [];
  let answer: Row | null = null;
  let fail = 0;
  let gate: Promise<void> | null = null;
  const spec: AutosaveSpec<Form> = {
    row: (f) => ({ title: f.title.trim(), hook: f.hook }),
    hold: opts.hold,
    ready: opts.ready,
    create: async (id, row) => {
      calls.push({ kind: "create", id, fields: row });
      if (gate) await gate;
      if (fail > 0) { fail--; throw new Error("offline"); }
    },
    patch: async (id, fields, base) => {
      calls.push({ kind: "patch", id, fields, base });
      if (gate) await gate;
      if (fail > 0) { fail--; throw new Error("offline"); }
      if (answer) { const saved = answer; answer = null; return { sent: fields, saved: { ...fields, ...saved } }; }
    },
    keep: (id, fields, base) => { kept.push({ id, fields, base }); },
    keepNew: (id, row) => { kept.push({ id, fields: row, base: null }); },
    keepDraft: (form) => { drafts.push(form); },
    needs: "Give it a title to save it.",
  };
  return {
    calls, spec, kept, drafts,
    /** The next save comes back with another device's text kept too. */
    answerWith: (saved: Row) => { answer = saved; },
    failNext: (n = 1) => { fail = n; },
    hold: () => { let open!: () => void; gate = new Promise((r) => { open = r; }); return () => { gate = null; open(); }; },
  };
}

const start = (form: Partial<Form> = {}, id: string | null = "i1") => ({ id, form: { title: "Old", hook: null, ...form } as Form });
const named = { newId: () => "new-id" };

describe("The cursor when another device's text comes into the box", () => {
  /** The cursor is the | in each text. */
  const moves = (before: string, after: string) => {
    const at = before.indexOf("|");
    const to = after.indexOf("|");
    const text = after.replace("|", "");
    expect(caretAfter(before.replace("|", ""), at, text)).toBe(to);
  };
  it("stays where the owner is typing", () => {
    moves("one goes|\ntwo", "one goes|\ntwo\nthree");
    moves("one\ntwo|", "zero\none\ntwo|");
    moves("one\ntw|o", "one\ntw|o");
    moves("|", "|new");
  });
  it("stays in its line when text came in both above and below", () => {
    moves("one\ntwo th|at\nthree", "zero\none\ntwo th|at\nthree\nfour");
  });
  it("goes no further than the text when its line is gone", () => {
    expect(caretAfter("one two", 7, "x")).toBe(1);
  });
});

describe("The cursor when a page is tapped to write on it", () => {
  /** What the page shows (bullets and boxes are drawn, not written) up to the tap, and where that is in the text (the |). */
  const lands = (text: string, shown: string, startOfLine = false) => {
    const at = placeOfTap(text.replace("|", ""), shown, startOfLine);
    expect(`${text.replace("|", "").slice(0, at)}|${text.replace("|", "").slice(at)}`).toBe(text);
  };
  it("lands where it was tapped, whatever the page leaves out", () => {
    lands("Beat one\nBeat t|wo\nBeat three", "Beat oneBeat t");
    lands("- [x] Buy the game\n- [ ] Film the b|oss\n  - no hits", "Buy the gameFilm the b");
    lands("Intro\n\n\n- Fir|st", "IntroFir");
  });
  it("past the end of a line is the end of that line, and on its first letter is its start", () => {
    lands("Beat one|\nBeat two", "Beat one");
    lands("Beat one\n|Beat two", "Beat one", true);
    lands("- one\n- |two", "one", true);
    lands("|Beat one", "", true);
  });
  it("is never past the end of the writing", () => {
    lands("Beat one|", "Beat one and more that is not there");
  });
});

describe("Why a check has to wait for a save", () => {
  const state = (status: SaveState["status"]): SaveState => ({ status, held: null, needs: null });
  it("says saving only while it is saving, and says so when it didn't go through", () => {
    expect(checkWaits("a", state("saved"))).toBeNull();
    expect(checkWaits("a", state("idle"))).toBeNull();
    expect(checkWaits("a", state("waiting"))).toBe("Saving your changes first…");
    expect(checkWaits("a", state("saving"))).toBe("Saving your changes first…");
    expect(checkWaits("a", state("failed"))).toBe("Your last changes aren't saved yet, so it can't be checked. You can once it says Saved.");
    expect(checkWaits(null, state("idle"))).toBe("Give the idea a title first, then check it.");
  });
});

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
    const s = new Autosaver(() => r.spec, start({ title: "" }, null), named);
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
    const s = new Autosaver(() => r.spec, start({ title: "Filled in" }, null), named);
    expect(await s.flush()).toBe(true);
    expect(r.calls).toHaveLength(0);
    s.change({ title: "Filled in", hook: null });
    await s.flush();
    expect(r.calls.map((c) => c.kind)).toEqual(["create"]);
  });

  it("what an editor reads after a save is live, not what it was when the screen was drawn", async () => {
    const r = recorder({ ready: (f) => f.title.trim() !== "" });
    const s = new Autosaver(() => r.spec, start({ title: "" }, null), named);
    const view = autosaveView(s, s.state);
    s.change({ title: "Typed and closed at once", hook: null });
    await view.flush();
    expect(view.id).toBe("new-id");
    expect(view.savedAny).toBe(true);
    expect(view.touched).toBe(true);
  });

  it("a new form with writing that can't be made yet says what it needs, and nothing is called held", async () => {
    const r = recorder({ ready: (f) => f.title.trim() !== "", hold: (row): Record<string, string> => (row.title ? {} : { title: "Empty, so the old one is kept." }) });
    const s = new Autosaver(() => r.spec, start({ title: "" }, null), named);
    await s.flush();
    expect(s.state).toEqual({ status: "idle", held: null, needs: null });
    s.change({ title: "", hook: "a hook" });
    expect(s.state).toEqual({ status: "idle", held: null, needs: "Give it a title to save it." });
    await s.flush();
    expect(s.state.needs).toBe("Give it a title to save it.");
    s.change({ title: "T", hook: "a hook" });
    expect(s.state.needs).toBeNull();
  });

  it("says when a new form has writing but cannot be made yet", async () => {
    const r = recorder({ ready: (f) => f.title.trim() !== "" });
    const s = new Autosaver(() => r.spec, start({ title: "" }, null), named);
    expect(s.blocked).toBe(false);
    s.change({ title: "", hook: "a" });
    expect(s.blocked).toBe(true);
  });

  it("newer saved text is swapped in while nothing here is unsaved, even after an earlier save", async () => {
    const r = recorder();
    const puts: Row[] = [];
    const s = new Autosaver(() => r.spec, start(), { onPut: (p) => puts.push(p) });
    s.change({ title: "Old", hook: "from the phone" });
    await s.flush();
    s.absorb({ title: "Old", hook: "from the laptop" });
    expect(s.value).toEqual({ title: "Old", hook: "from the laptop" });
    expect(puts).toEqual([{ hook: "from the laptop" }]);
    s.change({ title: "Old", hook: "from the laptop!" });
    await s.flush();
    expect(r.calls[1]).toEqual({ kind: "patch", id: "i1", fields: { hook: "from the laptop!" }, base: { hook: "from the laptop" } });
  });

  it("newer saved text that arrives after typing began is added to, never written over", async () => {
    const r = recorder();
    const s = new Autosaver(() => r.spec, start());
    s.change({ title: "Old", hook: "typed here" });
    s.absorb({ title: "Old", hook: "saved there" });
    expect(s.value.hook).toBe("saved there\ntyped here");
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.calls).toEqual([{ kind: "patch", id: "i1", fields: { hook: "saved there\ntyped here" }, base: { hook: "saved there" } }]);
  });

  it("when a save keeps another device's lines too, the box shows them, under what was typed since", async () => {
    const r = recorder();
    const s = new Autosaver(() => r.spec, start());
    r.answerWith({ hook: "theirs\nmine" });
    const open = r.hold();
    s.change({ title: "Old", hook: "mine" });
    const first = s.flush();
    await vi.advanceTimersByTimeAsync(0);
    s.change({ title: "Old", hook: "mine\nand more" });
    open();
    await first;
    expect(s.value.hook).toBe("theirs\nmine\nand more");
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.calls[1]).toMatchObject({ fields: { hook: "theirs\nmine\nand more" }, base: { hook: "theirs\nmine" } });
  });

  it("text undone while a save runs is saved too, without another key", async () => {
    const r = recorder();
    const s = new Autosaver(() => r.spec, start({ hook: "a" }));
    const open = r.hold();
    s.change({ title: "Old", hook: "ab" });
    void s.flush();
    await vi.advanceTimersByTimeAsync(0);
    s.change({ title: "Old", hook: "a" });
    open();
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.calls.map((c) => c.fields)).toEqual([{ hook: "ab" }, { hook: "a" }]);
    expect(s.state.status).toBe("saved");
  });

  it("text undone after a failed save is sent again: the failed one may have landed", async () => {
    const r = recorder();
    const s = new Autosaver(() => r.spec, start({ hook: "a" }));
    r.failNext();
    s.change({ title: "Old", hook: "ab" });
    await s.flush();
    s.change({ title: "Old", hook: "a" });
    expect(r.kept.at(-1)).toEqual({ id: "i1", fields: { hook: "a" }, base: { hook: "a" } });
    await s.flush();
    expect(r.calls[1].fields).toEqual({ hook: "a" });
    expect(s.state.status).toBe("saved");
  });

  it("keeps every key on the device at once, before any save goes, but never what is held", () => {
    const r = recorder({ hold: (row): Record<string, string> => (row.title ? {} : { title: "Empty." }) });
    const s = new Autosaver(() => r.spec, start());
    s.change({ title: "", hook: "a" });
    expect(r.calls).toHaveLength(0);
    expect(r.kept).toEqual([{ id: "i1", fields: { hook: "a" }, base: { hook: null } }]);
  });

  it("a new one is kept on the device too: as a draft until it can be made, then as the row to make", async () => {
    const r = recorder({ ready: (f) => f.title.trim() !== "" });
    const s = new Autosaver(() => r.spec, start({ title: "" }, null), named);
    s.change({ title: "", hook: "a" });
    expect(r.drafts.at(-1)).toEqual({ title: "", hook: "a" });
    s.change({ title: "T", hook: "a" });
    expect(r.drafts.at(-1)).toBeNull();
    expect(r.kept.at(-1)).toEqual({ id: "new-id", fields: { title: "T", hook: "a" }, base: null });
    s.change({ title: "", hook: "a" });
    expect(r.kept.at(-1)).toEqual({ id: "new-id", fields: null, base: null });
    expect(r.drafts.at(-1)).toEqual({ title: "", hook: "a" });
    s.discard();
    expect(r.drafts.at(-1)).toBeNull();
    expect(s.blocked).toBe(false);
  });

  it("leaves alone a draft it never opened: something else made meanwhile does not clear it", async () => {
    const r = recorder({ ready: (f) => f.title.trim() !== "" });
    const s = new Autosaver(() => r.spec, start({ title: "From Research" }, null), named);
    s.change({ title: "From Research!", hook: null });
    await s.flush();
    expect(s.id).toBe("new-id");
    expect(r.drafts).toEqual([]);
  });

  it("a row whose first answer was lost is asked for again under the same id", async () => {
    const r = recorder({ ready: (f) => f.title.trim() !== "" });
    const s = new Autosaver(() => r.spec, start({ title: "" }, null), named);
    r.failNext();
    s.change({ title: "T", hook: null });
    expect(await s.flush()).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.calls.map((c) => [c.kind, c.id])).toEqual([["create", "new-id"], ["create", "new-id"]]);
    expect(s.id).toBe("new-id");
  });

  it("opens on what this device still had to save, and sends it", async () => {
    const r = recorder();
    r.spec.unsaved = () => ({ fields: { hook: "typed offline" }, base: { hook: "saved" } });
    const s = new Autosaver(() => r.spec, start({ hook: "saved" }));
    expect(s.value.hook).toBe("typed offline");
    await s.flush();
    expect(r.calls).toEqual([{ kind: "patch", id: "i1", fields: { hook: "typed offline" }, base: { hook: "saved" } }]);
  });

  it("a new form opens on the draft left behind, and asks before it is closed", () => {
    const r = recorder({ ready: (f) => f.title.trim() !== "" });
    r.spec.draft = () => ({ title: "", hook: "left behind" });
    const s = new Autosaver(() => r.spec, start({ title: "" }, null), named);
    expect(s.value.hook).toBe("left behind");
    expect(s.blocked).toBe(true);
    expect(askBeforeClosing(s)).toBe("Give it a title to save it. Close without keeping it?");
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
    expect(ideaHold({ title: "A", inspiration_url: "you" })).toEqual({ inspiration_url: "The link should start with https://, so it isn't saved yet." });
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
  const idle = { status: "saved" as const, held: null, needs: null };
  it("asks before dropping a new one that can't be made yet", () => {
    expect(askBeforeClosing({ id: null, blocked: true, state: { ...idle, status: "idle", needs: "Give the idea a title to save it." } })).toBe("Give the idea a title to save it. Close without keeping it?");
  });
  it("asks before closing on something held back, so a half-typed link is not lost unseen", () => {
    expect(askBeforeClosing({ id: "a", blocked: false, state: { ...idle, held: "The link should start with https://, so it isn't saved yet." } }))
      .toBe("The link should start with https://, so it isn't saved yet. Close anyway?");
  });
  it("closes without asking when everything is saved", () => {
    expect(askBeforeClosing({ id: "a", blocked: false, state: idle })).toBeNull();
    expect(askBeforeClosing({ id: null, blocked: false, state: { ...idle, status: "idle" } })).toBeNull();
  });
});

describe("Autosave: the notebook", () => {
  describe("a line written in parts", () => {
    const text = "Podcast\nold point\n\nVideo\nkeep this\n\nLast\n- one";
    it("saves the same part however often it is typed in, blank lines and all", async () => {
      const { openPart } = await import("../src/lib/notebook.ts");
      const p = openPart(text, 1);
      expect(p.body).toBe("keep this");
      expect(p.whole("keep this\n\na new thought")).toBe("Podcast\nold point\n\nVideo\nkeep this\n\na new thought\n\nLast\n- one");
      expect(p.whole("keep this\n\na new thought\n\nand another")).toBe("Podcast\nold point\n\nVideo\nkeep this\n\na new thought\n\nand another\n\nLast\n- one");
      expect(p.whole("")).toBe("Podcast\nold point\n\nVideo\n\nLast\n- one");
      expect(p.whole("back")).toBe("Podcast\nold point\n\nVideo\nback\n\nLast\n- one");
    });
    it("untouched, gives the text back exactly as it was", async () => {
      const { openPart } = await import("../src/lib/notebook.ts");
      for (const [t, part] of [["A\n  - x\n\n\nB\n", 0], ["A\n\n\n  B\n - y\n", 1], ["  one line \n", null], ["A\n\nB", 1]] as [string, number | null][]) {
        const p = openPart(t, part);
        expect(p.whole(p.body)).toBe(t);
      }
    });
    it("takes in what another device changed in another part, and keeps writing this one", async () => {
      const { openPart } = await import("../src/lib/notebook.ts");
      const p = openPart(text, 1);
      p.whole("keep this too");
      expect(p.take("Podcast\nnew point\n\nVideo\nkeep this too\n\nLast\n- one\n- two")).toBe("keep this too");
      expect(p.whole("done")).toBe("Podcast\nnew point\n\nVideo\ndone\n\nLast\n- one\n- two");
    });
    it("takes in what another device changed in this part", async () => {
      const { openPart } = await import("../src/lib/notebook.ts");
      const p = openPart(text, 1);
      expect(p.take("Podcast\nold point\n\nVideo\nkeep this\nfrom the laptop\n\nLast\n- one")).toBe("keep this\nfrom the laptop");
      expect(p.whole("keep this\nfrom the laptop!")).toBe("Podcast\nold point\n\nVideo\nkeep this\nfrom the laptop!\n\nLast\n- one");
    });
    it("when the line was rewritten beyond recognition, the box shows all of it", async () => {
      const { openPart } = await import("../src/lib/notebook.ts");
      const p = openPart(text, 1);
      expect(p.take("something else entirely")).toBe("something else entirely");
      expect(p.whole("something else entirely!")).toBe("something else entirely!");
    });
    it("a page that is gone after the line was rewritten falls back to that line's first page", async () => {
      const { findPage } = await import("../src/lib/notebook.ts");
      expect(findPage([{ key: "idea-a-plan" }, { key: "note-n1-0" }], "note-n1-2")).toBe(1);
    });
  });
});
