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
import { capture } from "../src/git.ts";
import { validate, sections } from "../src/analysis.ts";
import { destination, draft, answer, freeze, openState } from "../src/state.ts";
import { ReviewSession } from "../src/review.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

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
      c.revision
    );
    assert(
      (await capture(f.dir)).regions.some(
        (r) => r.path === "app.ts" && !r.context
      )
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
      "Unassigned changes"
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
      draft(s, rows[1], "Change it", "Edit request")
    );
    store.save();
    assert.deepEqual(openState(s).data.comments, r.comments);
    const b = freeze(r, "session");
    const late = draft(s, rows[0], "Later", "Question");
    r.comments.push(late);
    assert.throws(() => freeze(r, "session"));
    assert.throws(() => answer(r, b.id, late.id, "wrong"));
    answer(r, b.id, b.comments[1], "Done");
    answer(r, b.id, b.comments[0], "Because");
    assert.deepEqual(
      r.comments.map((n) => n.answer),
      ["Because", "Done", undefined]
    );
    store.save();
    const reopened = openState(s);
    assert.equal(reopened.data.batches[0].status, "interrupted");
    assert(!reopened.data.comments[2].batch);
    assert(!r.resolved.length);
    const mock = {
      model: { contextWindow: 64000 },
      modelRegistry: {
        complete: async () => ({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                summary: "Regrouped",
                sections: [desc(ids)],
              }),
            },
          ],
        }),
      },
    } as unknown as ExtensionContext;
    const review = new ReviewSession(s);
    await review.refresh(mock);
    assert.equal(review.analysis.sections.length, 1);
    assert.equal(review.rows[0].id === r.comments[0].section, false);
    assert.equal(review.data.comments.length, 3);
    assert.equal(
      destination(review.data.comments[0], review.rows),
      review.rows[0].id
    );
    assert.equal(
      destination(draft(s, review.rows[0], "Why merge?", "Question"), rows),
      undefined
    );
    review.data.examined = [review.rows[0].id];
    review.save();
    f.put("price.ts", "newer");
    const newer = await capture(f.dir);
    const next = {
      ...mock,
      modelRegistry: {
        complete: async () => ({
          content: [
            {
              type: "text",
              text: JSON.stringify({ summary: "New", sections: [] }),
            },
          ],
        }),
      },
    } as unknown as ExtensionContext;
    await review.refresh(next);
    assert.deepEqual(review.data.examined, []);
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
    const view = new ReviewSession(await capture(f.dir));
    const ctx = {
      model: { contextWindow: 32000 },
      modelRegistry: {
        complete: async () => {
          f.put("price.ts", "three");
          return {
            content: [
              { type: "text", text: '{"summary":"old","sections":[]}' },
            ],
          };
        },
      },
    } as unknown as ExtensionContext;
    await view.refresh(ctx);
    assert(view.stale);
    assert.match(view.notice, /changed during analysis/);
    assert.notEqual(view.data.analysis?.summary, "old");
  } finally {
    delete process.env.PEAR_REVIEW_STATE_DIR;
    f.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
