import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { capture, initialBase } from "../src/git.ts";
import { validate, sections, sectionId } from "../src/analysis.ts";
import { destination, draft, answer, freeze, openState } from "../src/state.ts";

import { createScreen } from "../src/screen.ts";
import { stripVTControlCharacters } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
import { viewState } from "../src/view-state.ts";
import { fakeAgent } from "./fake-agent.ts";
import { ReviewController } from "../src/controller.ts";

// Frozen v1 wire fields (only the disposable comparison identity is substituted).
test("v1 compatibility: history, unfinished delivery, legacy notes and independent composition", async (t) => {
  const f = fixture(),
    dir = mkdtempSync(join(tmpdir(), "pear-v1-"));
  process.env.PEAR_REVIEW_STATE_DIR = dir;
  t.after(() => {
    delete process.env.PEAR_REVIEW_STATE_DIR;
    f.dispose();
    rmSync(dir, { recursive: true, force: true });
  });
  f.git("branch", "-m", "legacy"); // Open the working comparison holding the v1 history.
  f.put("new", "new");
  const s = await capture(f.dir),
    file = openState(s).file;
  const base = {
    section: "old",
    title: "Old pear",
    revision: "older",
    comparison: "old comparison",
    evidence: "saved evidence",
    kind: "Question",
  };
  const comments = [
    {
      ...base,
      id: "line",
      thread: "line-thread",
      text: "Why line?",
      answer: "Line answer",
      unread: true,
      batch: "done",
      target: {
        path: "a",
        region: "a1",
        start: "-2",
        end: "3",
        excerpt: "-old\n+new",
      },
    },
    {
      ...base,
      id: "whole",
      thread: "pear:older:old",
      text: "Why group?",
      answer: "Whole answer",
      batch: "done",
    },
    {
      ...base,
      id: "edit",
      thread: "e",
      text: "Change later",
      kind: "Edit request",
    },
    {
      ...base,
      id: "old-report",
      thread: "old-edit",
      kind: "Edit request",
      text: "Earlier edit",
      answer: "No detail",
      batch: "done",
    },
    { ...base, id: "legacy", thread: "q", text: "Earlier question" },
    {
      ...base,
      id: "regroup",
      thread: "g",
      text: "Reorganize",
      kind: "Regroup",
      batch: "pending",
    },
  ];
  const old = {
    version: 1,
    root: s.root,
    branch: s.branch,
    base: s.base,
    revision: s.revision,
    analysisSession: "fixture",
    analysis: { summary: "legacy", sections: [] },
    examined: ["old"],
    resolved: ["pear:older:old"],
    comments,
    batches: [
      {
        id: "done",
        comments: ["line", "whole", "old-report"],
        status: "completed",
        session: "legacy",
      },
      {
        id: "pending",
        comments: ["regroup"],
        status: "running",
        session: "legacy",
      },
    ],
  };
  writeFileSync(file, JSON.stringify(old));
  const composition = {
    revision: "older",
    pear: "old",
    section: "old",
    file: "",
    detail: false,
    ask: true,
    text: "still typing",
    caret: 4,
  };
  writeFileSync(
    file + ".view",
    JSON.stringify({ version: 1, editors: { old: composition }, folds: {} }),
  );
  assert.deepEqual(viewState(file).data.editors.old, composition);
  const loaded = openState(s).data;
  assert.deepEqual(loaded.comments, comments);
  assert.deepEqual(loaded.resolved, old.resolved);
  assert.equal(loaded.batches[1].status, "interrupted");
  await assert.rejects(
    new ReviewController(
      s,
      fakeAgent(() => {
        throw Error("fixture refusal");
      }),
    ).refresh(),
    /fixture refusal/,
  );
  assert.equal(readFileSync(file, "utf8"), JSON.stringify(old));
  // Even a native cache from before the writing skill must be regenerated once.
  writeFileSync(file, JSON.stringify({ ...old, analysisProducer: "pear/group-v1" }));
  const agent = fakeAgent(() => '{"summary":"native","sections":[]}');
  await new ReviewController(s, agent).refresh();
  const fresh = new ReviewController(
    s,
    fakeAgent(() => {
      throw Error("cache miss");
    }),
  );
  await fresh.refresh();
  assert.equal(fresh.analysis.summary, "native");
  assert.deepEqual(fresh.data.comments, comments);
  assert.deepEqual(fresh.data.resolved, old.resolved);
  unlinkSync(join(f.dir, "new")); // No current pear, every old turn is unmatched.
  const prev = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = join(dir, "config");
  const screen = await createScreen(
    f.dir,
    fakeAgent(() => {
      assert.fail("unexpected dispatch");
    }),
    { name: "Pi", version: "fixture" },
    () => {},
    () => {},
  );
  try {
    const paint = () =>
      stripVTControlCharacters(screen.frame(70, 22).join("\n"));
    const key = (s: string) => {
      for (const ch of s)
        screen.handle(ch, {
          name:
            ch === "\r"
              ? "return"
              : ch === "\x1b"
                ? "escape"
                : ch.toLowerCase(),
        });
    };
    for (let i = 0; i < 300 && paint().includes("Grouping changes"); i++)
      await wait(10);
    assert.doesNotMatch(paint(), /Grouping changes/);
    key("JWhy line?");
    assert.equal(openState(s).data.comments[0].unread, true);
    key("\r");
    assert.match(paint(), /Answer: Line answer/);
    assert.match(paint(), /Before 2 → After 3/);
    assert.equal(openState(s).data.comments[0].unread, undefined);
    key("\x1bEarlier edit\r");
    assert.match(paint(), /Agent report · unclassified: No detail/);
    key("\x1bEarlier question\r");
    assert.match(paint(), /Unsent · local only/);
    key("\x1bReorganize\r");
    assert.match(paint(), /Outcome unknown/);
    assert.deepEqual(
      openState(s).data.batches.map((b) => b.id),
      ["done", "pending"],
    );
  } finally {
    screen.dispose();
    if (prev === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = prev;
  }
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "pear-git-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" });
  const put = (p: string, v: string | Buffer) => writeFileSync(join(dir, p), v);
  git("init", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@localhost");
  put("price.ts", "export const price = 1;\n");
  put("app.ts", "import {price} from './price';\n");
  put("old.txt", "rename me\n");
  put("delete.txt", "delete me\n");
  put(".gitignore", "ignored\n");
  git("add", ".");
  git("commit", "-m", "initial");
  return {
    dir,
    git,
    put,
    dispose: () => rmSync(dir, { force: true, recursive: true }),
  };
}
test("initial comparison prefers master, then main, without changing explicit working captures", async (t) => {
  const f = fixture();
  t.after(f.dispose);
  f.git("switch", "-c", "feature");
  f.put("price.ts", "committed\n");
  f.git("commit", "-am", "feature change");
  f.put("price.ts", "uncommitted\n");
  const initial = () => capture(f.dir, initialBase);
  const snap = await initial();
  assert.equal(snap.base, "refs/heads/main");
  assert.equal(snap.files.get("price.ts"), "committed\n");
  f.git("update-ref", "refs/remotes/origin/master", "main");
  assert.equal((await initial()).base, "refs/remotes/origin/master");
  f.git("branch", "master", "main");
  assert.equal((await initial()).base, "refs/heads/master");
  assert.equal((await capture(f.dir)).files.get("price.ts"), "uncommitted\n");
  f.git("restore", "price.ts");
  f.git("switch", "--orphan", "unborn");
  assert.equal((await initial()).base, "");
  f.git("commit", "--allow-empty", "-m", "unrelated history");
  assert.equal((await initial()).base, "");
  await assert.rejects(capture(f.dir, "refs/heads/master"), /no common ancestor/);
});

test("unborn branch and index-only changes compare the final saved files", async () => {
  const f = fixture();
  try {
    f.git("rm", "--cached", "price.ts");
    assert.equal((await capture(f.dir)).regions.length, 0);
    f.git("add", "price.ts");
    f.git("switch", "--orphan", "fresh");
    f.put("first.ts", "staged");
    f.git("add", "first.ts");
    f.put("first.ts", "final");
    const s = await capture(f.dir);
    assert.equal(s.head, "unborn");
    assert.equal(s.files.get("first.ts"), "final");
  } finally {
    f.dispose();
  }
});
const desc = (primary: string[]) => ({
  title: "Change price",
  before: "One",
  after: "Two",
  rationale: "Unknown",
  tests: "None identified",
  question: "",
  links: [],
  primary,
  related: [],
});

test("staged + unstaged and untracked on base; committed revision never reads dirty content", async () => {
  const f = fixture();
  try {
    assert.equal((await capture(f.dir)).regions.length, 0);
    f.put("price.ts", "staged");
    f.git("add", "price.ts");
    f.put("price.ts", "final");
    f.put("ignored", "secret");
    f.put("new.bin", Buffer.from([0, 2]));
    f.git("mv", "old.txt", "renamed.txt");
    unlinkSync(join(f.dir, "delete.txt"));
    symlinkSync("/etc/passwd", join(f.dir, "link"));
    const s = await capture(f.dir);
    assert.equal(s.files.get("price.ts"), "final");
    assert.equal(s.files.get("delete.txt"), "delete me\n");
    assert(s.regions.some((r) => r.label.includes("old.txt → renamed.txt")));
    assert(!s.files.has("ignored"));
    assert(!s.files.has("link"));
    assert.equal(s.regions.filter((r) => r.unsupported).length, 2);
    assert(s.regions.some((r) => r.context && r.path === "app.ts"));
    f.git("switch", "-c", "feature");
    f.git("commit", "-m", "staged change");
    const c = await capture(f.dir, "refs/heads/main");
    assert.equal(c.files.get("price.ts"), "staged");
    assert(!c.regions.some((r) => r.path === "new.bin"));
    f.put("app.ts", "dirty caller");
    assert.equal(
      (await capture(f.dir, "refs/heads/main")).revision,
      c.revision,
    );
    assert(
      (await capture(f.dir)).regions.some(
        (r) => r.path === "app.ts" && !r.context,
      ),
    );
  } finally {
    f.dispose();
  }
});
test("validate references, unique primary coverage, linked section bounds and visible leftovers", async () => {
  const f = fixture();
  try {
    f.put("price.ts", "new");
    f.put("other", "other");
    const s = await capture(f.dir),
      ids = s.regions.filter((r) => !r.context).map((r) => r.id),
      a = { summary: "Summary", sections: [desc([ids[0]])] };
    assert.equal(
      sections(s, validate(a, s.regions))[1].title,
      "Unassigned changes",
    );
    const minimal = {
      title: "Minimal",
      before: "old",
      after: "new",
      rationale: "reason",
      primary: ids,
    };
    assert.deepEqual(
      validate({ summary: "", sections: [minimal] }, s.regions).sections[0]
        .related,
      [],
    );
    for (const sections of [
      [desc(["bogus"])],
      [desc([ids[0]]), desc([ids[0]])],
      [{ ...desc(ids), links: [{ to: 4, why: "invalid" }] }],
      [desc([s.regions.find((r) => r.context)!.id])],
    ])
      assert.throws(() => validate({ summary: "", sections }, s.regions));
  } finally {
    f.dispose();
  }
});
test("durable drafts, frozen correlation, interrupted restart, stale state, regroup retention, corrupt state protection", async () => {
  const f = fixture(),
    dir = mkdtempSync(join(tmpdir(), "pear-state-"));
  process.env.PEAR_REVIEW_STATE_DIR = dir;
  try {
    f.put("price.ts", "new");
    f.put("other", "other");
    const s = await capture(f.dir),
      store = openState(s),
      r = store.data;
    const ids = s.regions.filter((v) => !v.context).map((v) => v.id),
      rows = sections(s, {
        summary: "Summary",
        sections: ids.map((id) => desc([id])),
      });
    r.comments.push(
      draft(s, rows[0], "Why?", "Question"),
      draft(s, rows[1], "Change it", "Edit request"),
    );
    store.save();
    assert.deepEqual(openState(s).data.comments, r.comments);
    const selected = new Set(r.comments.map((n) => n.id));
    const b = freeze(r, "session", selected);
    const late = draft(s, rows[0], "Later", "Question");
    r.comments.push(late);
    assert.throws(() => freeze(r, "session", selected));
    assert.throws(() => answer(r, b.id, late.id, "wrong"));
    answer(r, b.id, b.comments[1], "Done");
    answer(r, b.id, b.comments[0], "Because");
    assert.deepEqual(
      r.comments.map((n) => n.answer),
      ["Because", "Done", undefined],
    );
    store.save();
    const reopened = openState(s);
    assert.equal(reopened.data.batches[0].status, "interrupted");
    assert(!reopened.data.comments[2].batch);
    assert(!r.resolved.length);
    const review = new ReviewController(
      s,
      fakeAgent(() =>
        JSON.stringify({ summary: "Regrouped", sections: [desc(ids)] }),
      ),
    );
    await review.refresh();
    assert.equal(review.analysis.sections.length, 1);
    assert.equal(review.rows[0].id === r.comments[0].section, false);
    assert.equal(review.data.comments.length, 3);
    assert.equal(
      destination(review.data.comments[0], review.rows),
      review.rows[0].id,
    );
    assert.equal(
      destination(draft(s, review.rows[0], "Why merge?", "Question"), rows),
      undefined,
    );
    review.data.examined = [review.rows[0].id];
    review.store.save();
    f.put("price.ts", "newer");
    const newer = await capture(f.dir);
    review.agent = fakeAgent(() =>
      JSON.stringify({ summary: "New", sections: [] }),
    );
    await review.refresh();
    assert.deepEqual(review.data.examined, [sectionId(ids)]);
    assert.equal(review.data.revision, newer.revision);
    assert.equal(review.data.comments[0].revision, s.revision);
    writeFileSync(store.file, '{"version":77}');
    assert.throws(() => openState(s));
    assert.throws(() => store.save());
    assert.equal(readFileSync(store.file, "utf8"), '{"version":77}');
  } finally {
    delete process.env.PEAR_REVIEW_STATE_DIR;
    f.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("source mutation while model runs cannot publish analysis as current", async () => {
  const f = fixture(),
    dir = mkdtempSync(join(tmpdir(), "pear-state-"));
  process.env.PEAR_REVIEW_STATE_DIR = dir;
  try {
    f.put("price.ts", "two");
    const view = new ReviewController(
      await capture(f.dir),
      fakeAgent(() => {
        f.put("price.ts", "three");
        return '{"summary":"old","sections":[]}';
      }),
    );
    await assert.rejects(view.refresh(), /changed during grouping/);
    assert.notEqual(view.data.analysis?.summary, "old");
  } finally {
    delete process.env.PEAR_REVIEW_STATE_DIR;
    f.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
