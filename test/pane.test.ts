import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { stripVTControlCharacters } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
import { fakeAgent } from "./fake-agent.ts";
import { createScreen } from "../src/screen.ts";
import { NotDispatched, type Target } from "../src/agent.ts";
import { ReviewController } from "../src/controller.ts";

test("committed Apply checks both snapshots, retains refused drafts, never replays uncertain edits", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "pear-pinned-")),
    cwd = join(root, "work");
  mkdirSync(cwd);
  const prev = process.env.PEAR_REVIEW_STATE_DIR;
  process.env.PEAR_REVIEW_STATE_DIR = join(root, "state");
  t.after(() => {
    if (prev === undefined) delete process.env.PEAR_REVIEW_STATE_DIR;
    else process.env.PEAR_REVIEW_STATE_DIR = prev;
    rmSync(root, { recursive: true, force: true });
  });
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.email=test@example.org", "-c", "user.name=Tester", ...args],
      { cwd },
    );
  git("init", "-qb", "main");
  const path = join(cwd, "price");
  writeFileSync(path, "1");
  git("add", ".");
  git("commit", "-qm", "base");
  git("switch", "-qc", "topic");
  writeFileSync(path, "2");
  git("commit", "-qam", "change");
  const snap = await capture(cwd, "refs/heads/main");
  let applies = 0,
    groups = 0;
  const agent = fakeAgent(async (req) => {
    if (req.kind === "group") {
      groups++;
      return JSON.stringify({ summary: "fixture", sections: [] });
    }
    if (req.kind !== "apply") throw Error();
    applies++;
    if ((await capture(cwd)).revision !== req.workRevision)
      throw new NotDispatched("working files changed");
    writeFileSync(path, "3");
    throw Error("uncertain");
  });
  const r = new ReviewController(snap, agent);
  await r.refresh(snap);
  const n = r.add(r.rows[0], "Change to three", true);
  writeFileSync(path, "unexpected");
  await assert.rejects(r.submit([n], true), NotDispatched);
  assert.equal(n.batch, undefined);
  await r.refresh();
  await assert.rejects(r.submit([n], true), /uncertain/);
  assert.equal(r.data.batches.at(-1)?.status, "interrupted");
  assert.equal(readFileSync(path, "utf8"), "3");
  const restored = new ReviewController(await capture(cwd, snap.base), agent);
  await restored.refresh();
  assert.equal(restored.snap.revision, snap.revision);
  await assert.rejects(
    restored.submit(restored.data.comments, true),
    /Invalid/,
  );
  assert.equal(applies, 2);
  assert.equal(groups, 1);
});
import { capture } from "../src/git.ts";
for (const cols of [80, 140])
  test(`whole-pear Ask stays in place and returns focus to the list (${cols} columns)`, async (t) => {
    const root = mkdtempSync(join(tmpdir(), "pear-ask-"));
    const cwd = join(root, "work");
    mkdirSync(cwd);
    execFileSync("git", ["init", "-q"], { cwd });
    writeFileSync(join(cwd, "alpha.txt"), "a\n");
    writeFileSync(join(cwd, "beta.txt"), "b\n");
    const { regions } = await capture(cwd);
    let pending: ((s: string) => void) | undefined, payload!: Target;
    const applied: Target[][] = [];
    const agent = fakeAgent((msg) => {
      if (msg.kind === "ask") {
        payload = msg.question;
        return new Promise<string>((ok) => {
          pending = ok;
        });
      }
      if (msg.kind === "apply") {
        applied.push(msg.edits);
        return JSON.stringify(
          Object.fromEntries(
            msg.edits.map((n) => [n.id, "Fixture edit complete"]),
          ),
        );
      }
      const result = JSON.stringify({
        summary: "Two pears",
        sections: regions.map((g) => ({
          title: g.path,
          primary: [g.id],
          related: [],
          links: [],
          before: "Missing",
          after: "Present",
          rationale: "Fixture",
          tests: "None",
          question: "",
        })),
      });
      return result;
    });
    const prev = { ...process.env };
    process.env.XDG_CONFIG_HOME = join(root, "config");
    process.env.PEAR_REVIEW_STATE_DIR = join(root, "state");
    process.env.NO_COLOR = "1";
    let screen: Awaited<ReturnType<typeof createScreen>> | undefined,
      raw = "";
    const paint = () => {
      if (screen)
        raw = stripVTControlCharacters(screen.frame(cols, 20).join("\n"));
    };
    screen = await createScreen(
      cwd,
      agent,
      { name: "Pi", version: "fixture" },
      paint,
      () => {},
    );
    paint();
    t.after(() => {
      screen?.dispose();
      for (const k of [
        "XDG_CONFIG_HOME",
        "PEAR_REVIEW_STATE_DIR",
        "NO_COLOR",
      ]) {
        if (prev[k] === undefined) delete process.env[k];
        else process.env[k] = prev[k];
      }
      rmSync(root, { recursive: true, force: true });
    });
    const frame = async (pattern: RegExp) => {
      for (let i = 0; i < 500; i++) {
        if (pattern.test(raw)) return raw;
        await wait(10);
      }
      assert.fail(`Missing ${pattern}: ${raw}`);
    };
    const key = (s: string) => {
      for (const ch of s)
        screen!.handle(ch, {
          name:
            ch === "\r"
              ? "return"
              : ch === "\x1b"
                ? "escape"
                : ch === "\x13"
                  ? "s"
                  : ch.toLowerCase(),
          ctrl: ch === "\x13",
        });
    };
    assert.match(raw.split("\n")[2], /^◌ Grouping changes…/);
    await frame(/2 pears · 0 drafts/);
    // Retired review commands must not intercept the next Ask or Apply action.
    key("ctTAn");
    await frame(/Edit request · whole pear/);
    key("Never send\rthis");
    const localEdit = await frame(/▎ +this/);
    assert.match(localEdit, /Never send/);
    key("\x1b");
    await frame(/j\/k pears/);
    key("ctT?Why?\rExplain.");
    const composer = await frame(/Explain\./);
    assert.match(composer, /Ask this pear · whole group · read-only/);
    assert.match(composer, /> 1\. alpha/);
    assert.match(composer.slice(composer.indexOf("Explain.")), /alpha\.txt/);
    key("\x13z");
    await frame(/Ask this pear · ◐ Pi is answering…/);
    key("j");
    const away = await frame(/> 2\. beta/);
    assert.doesNotMatch(away, /Ask this pear/);
    assert.match(away, /1\. alpha.*◐/);
    for (let i = 0; i < 500 && !pending; i++) await wait(10);
    assert.ok(pending);
    assert.equal(payload.request, "Why?\nExplain.");
    assert.equal(payload.target, undefined);
    const answer = Array.from({ length: 25 }, (_, i) => `reason ${i + 1}`).join(
      "\n",
    );
    pending(answer);
    await frame(/1\. alpha[^\n]*\n[^\n]*✦1/);
    key("k");
    await frame(/Ask this pear · ✦1 answer ready/);
    key("z");
    const expanded = await frame(/↕ lines 1–[1-7] of 27/);
    const page = Number(expanded.match(/↕ lines 1–(\d+)/)![1]);
    assert.match(expanded.slice(expanded.indexOf("Follow-up…")), /alpha\.txt/);
    key(">");
    await frame(new RegExp(`↕ lines ${page + 1}–${page * 2} of 27`));
    key("<");
    await frame(new RegExp(`↕ lines 1–${page} of 27`));
    key("What about <T>?\x13");
    await frame(/Pi is answering · browse/);
    for (
      let i = 0;
      i < 500 && String(payload.request) !== "What about <T>?";
      i++
    )
      await wait(10);
    assert.equal(payload.request, "What about <T>?");
    assert.deepEqual(payload.history, [{ question: "Why?\nExplain.", answer }]);
    pending("Done.");
    await frame(/Pi: Done\./);
    key("\x1b");
    await frame(/✦2 answers ready/);
    key("\r]ctT?");
    const line = await frame(/✦ ASK · R1 · read-only/);
    assert.doesNotMatch(line, /whole group|Follow-up…/);
    key("\x1b");
    await frame(/\[ prev/);
    key("AnUpdate alpha\rkeep it small\x13");
    await frame(/Draft saved/);
    key("A");
    await frame(/\[x\] alpha.txt: Update alpha/);
    key(" \r"); // Enter with no selection must not apply anything.
    await frame(/\[ \] alpha.txt: Update alpha/);
    assert.equal(applied.length, 0);
    key(" \r");
    await frame(/Edit complete/);
    assert.equal(applied.length, 1);
    assert.equal(applied[0].length, 1);
    assert.equal(applied[0][0].request, "Update alpha\nkeep it small");
    assert.equal(applied[0][0].target?.path, "alpha.txt");
    assert.equal(applied[0][0].target?.start, "1");
  });
