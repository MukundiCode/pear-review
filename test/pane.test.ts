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
import { type Target } from "../src/agent.ts";
import { ReviewController } from "../src/controller.ts";

test("committed grouping and questions stay pinned to committed evidence", async (t) => {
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
  writeFileSync(path, "dirty-live-only");
  let groups = 0;
  const agent = fakeAgent(async (req) => {
    if (req.kind === "group") {
      groups++;
      assert.equal(req.comparisonMode, "committed");
      assert.match(JSON.stringify(req.regions), /\+2/);
      assert.doesNotMatch(JSON.stringify(req.regions), /dirty-live-only/);
      return JSON.stringify({ summary: "fixture", sections: [] });
    }
    if (req.kind === "ask") {
      assert.equal(req.comparisonMode, "committed");
      assert.match(req.question.evidence, /\+2/);
      assert.doesNotMatch(req.question.evidence, /dirty-live-only/);
      return "pinned";
    }
    throw Error("unexpected agent turn");
  });
  const r = new ReviewController(snap, agent);
  await r.refresh(snap);
  await r.submit(r.add(r.rows[0], "Pinned?"));
  assert.equal(r.data.comments[0].answer, "pinned");
  assert.equal(readFileSync(path, "utf8"), "dirty-live-only");
  const restored = new ReviewController(await capture(cwd, snap.base), agent);
  await restored.refresh();
  assert.equal(restored.snap.revision, snap.revision);
  await assert.rejects(
    restored.submit(restored.data.comments[0]),
    /Invalid/,
  );
  assert.equal(groups, 1);
});
import { capture } from "../src/git.ts";
import { draft } from "../src/state.ts";
import type { ReviewTodo } from "../src/integrations/pi/todos.ts";

test("comparison switching, historical edit reports and branch change on remount", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "pear-select-")),
    cwd = join(tmp, "work");
  mkdirSync(cwd);
  const prev = { ...process.env };
  process.env.PEAR_REVIEW_STATE_DIR = join(tmp, "state");
  process.env.XDG_CONFIG_HOME = join(tmp, "config");
  t.after(() => {
    for (const k of ["PEAR_REVIEW_STATE_DIR", "XDG_CONFIG_HOME"]) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    rmSync(tmp, { recursive: true, force: true });
  });
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.email=test@example.org", "-c", "user.name=Test", ...args],
      { cwd },
    );
  git("init", "-qb", "main");
  const path = join(cwd, "alpha");
  writeFileSync(path, "before\n");
  git("add", ".");
  git("commit", "-qm", "base");
  git("branch", "release");
  writeFileSync(path, "after\n");
  const snap = await capture(cwd);
  const agent = fakeAgent((msg) => {
    assert.equal(msg.kind, "group");
    return '{"summary":"fixture","sections":[]}';
  });
  const controller = new ReviewController(snap, agent);
  await controller.refresh();
  const old = draft(snap, controller.rows[0], "Fix this", "Edit request");
  old.answer = "only one change";
  old.outcome = { status: "partially_applied", explanation: old.answer };
  controller.data.comments.push(old);
  controller.store.save();
  let raw = "",
    screen: Awaited<ReturnType<typeof createScreen>>;
  const paint = () => {
    if (screen) raw = stripVTControlCharacters(screen.frame(65, 20).join("\n"));
  };
  screen = await createScreen(
    cwd,
    agent,
    { name: "Pi", version: "test" },
    paint,
    () => {},
  );
  t.after(() => screen.dispose());
  const frame = async (pattern: RegExp) => {
    for (let i = 0; i < 300; i++) {
      paint();
      if (pattern.test(raw)) return;
      await wait(10);
    }
    assert.fail(raw);
  };
  const key = (s: string) => {
    for (const ch of s)
      screen.handle(ch, {
        name:
          ch === "\r" ? "return" : ch === "\x1b" ? "escape" : ch.toLowerCase(),
      });
  };
  await frame(/0 pears/);
  assert.match(raw, /PEAR  main \(/);
  screen.handle("", { name: "f10" });
  key("\r"); // File
  await frame(/Compare against branch/);
  key("\r");
  await frame(/› main/);
  const releaseRow = raw.split("\n").findIndex((line) => line.trim() === "release");
  assert.ok(releaseRow >= 0 && screen.click(3, releaseRow + 1));
  await frame(/PEAR  release \(/);
  await frame(/0 pears/);
  key("b");
  await frame(/› release/);
  key("kk\r"); // Working tree
  await frame(/1 pears/);
  git("restore", "alpha");
  key("r");
  await frame(/Refreshed/);
  key("Jpartially_applied\r");
  await frame(/Agent report · partially_applied/);
  key("x");
  await frame(/Edit request · resolved/);
  screen.dispose();
  screen = await createScreen(
    cwd,
    agent,
    { name: "Pi", version: "test" },
    paint,
    () => {},
  );
  await frame(/0 pears/);
  key("b");
  await frame(/› main/);
  key("k\r");
  await frame(/working tree/);
  await frame(/0 pears/);
  key("Jpartially_applied\r");
  await frame(/Edit request · resolved/);
  key("x");
  await frame(/Edit request · open/);
  screen.close();
  git("switch", "-qc", "other");
  await screen.remount();
  await frame(/branch changed · q then \/reload/);
});
for (const cols of [80, 140])
  test(`whole-pear Ask stays in place and returns focus to the list (${cols} columns)`, async (t) => {
    const root = mkdtempSync(join(tmpdir(), "pear-ask-"));
    const cwd = join(root, "work");
    mkdirSync(cwd);
    execFileSync("git", ["init", "-q"], { cwd });
    writeFileSync(join(cwd, "alpha.txt"), "a\n");
    writeFileSync(join(cwd, "beta.txt"), "b\n");
    let pending: ((s: string) => void) | undefined, payload!: Target;
    const tasks: ReviewTodo[] = [];
    const agent = fakeAgent((msg) => {
      if (msg.kind === "ask") {
        payload = msg.question;
        return new Promise<string>((ok) => {
          pending = ok;
        });
      }
      const result = JSON.stringify({
        summary: "Two pears",
        sections: msg.regions.map((g) => ({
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
      { name: "Pi", version: "fixture", saveTodo(task) { tasks.push(task); return "session.md"; } },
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
    await frame(/2 pears/);
    key("ctTA&");
    await frame(/Task · whole pear/);
    key("Never send\rthis");
    const localEdit = await frame(/▎ +this/);
    assert.match(localEdit, /Never send/);
    key("\x1b");
    await frame(/j\/k pears/);
    assert.equal(tasks.length, 0);
    const taskText = ["Review alpha later", ...Array.from({ length: 9 }, (_, i) => `Section ${i + 1}`)].join("\n");
    key("&" + taskText.replaceAll("\n", "\r") + "\x13");
    const savedPear = await frame(/✓ Task saved · whole pear/);
    assert.match(savedPear, /Review alpha later/);
    assert.doesNotMatch(savedPear, /\^S save|Section 9/);
    key(">>>");
    await frame(/Section 9/);
    key("<<<");
    await frame(/Review alpha later/);
    key("\x13j");
    assert.doesNotMatch(await frame(/> 2\. beta/), /Review alpha later/);
    key("k");
    await frame(/Review alpha later/);
    assert.equal(tasks.length, 1);
    assert.match(tasks[0].location, /Whole pear/);
    assert.equal(tasks[0].text, taskText);
    key("ctT?Wy?\rExplain.");
    screen.handle("", { name: "home" });
    screen.handle("", { name: "left" }); // End of first line.
    for (let i = 0; i < 2; i++) screen.handle("", { name: "left" });
    screen.close();
    await screen.remount();
    key("h");
    const composer = await frame(/Explain\./);
    assert.match(composer, /Ask this pear · whole group · read-only/);
    assert.match(composer, /> 1\. alpha/);
    assert.match(composer.slice(composer.indexOf("Explain.")), /alpha\.txt/);
    key("\x13z");
    await frame(/Ask this pear · ◐ Pi is answering…/);
    key("j");
    const away = await frame(/> 2\. beta/);
    assert.doesNotMatch(away, /Ask this pear/);
    assert.match(away, /1\. alpha.*…/);
    screen.close();
    await screen.remount();
    for (let i = 0; i < 500 && !pending; i++) await wait(10);
    assert.ok(pending);
    assert.equal(payload.request, "Why?\nExplain.");
    assert.equal(payload.target, undefined);
    const answer = Array.from({ length: 25 }, (_, i) => `reason ${i + 1}`).join(
      "\n",
    );
    pending(answer);
    await frame(/1\. alpha[^\n]*\n[^\n]*✦1/);
    await frame(/Pi connected · Answer complete/);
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
    key("&Update alpha\rkeep it small\x13");
    const savedLine = await frame(/✓ Task saved · alpha\.txt R1/);
    assert.match(savedLine, /Update alpha/);
    assert.match(savedLine, /keep it small/);
    key("\x1b");
    assert.doesNotMatch(await frame(/\[ prev/), /✓ Task saved/);
    assert.equal(tasks.length, 2);
    assert.equal(tasks[1].text, "Update alpha\nkeep it small");
    assert.equal(tasks[1].location, "alpha.txt: After 1 → After 1");
    assert.equal(readFileSync(join(cwd, "alpha.txt"), "utf8"), "a\n");
    // The capture identity changes even though alpha's hunk does not.
    key("\x1b\x1b");
    writeFileSync(join(cwd, "beta.txt"), "changed beta");
    screen.close();
    await screen.remount();
    await frame(/Stale capture/);
    key("r");
    await frame(/Refreshed/);
    if (cols === 140) {
      assert.ok(screen.click(5, 4));
      await frame(/Pear threads · select turn/);
    } else key("H");
    key("Why?\r");
    await frame(/Answer: reason 1/);
    key("x");
    await frame(/Question · resolved/);
    key("x");
    await frame(/Question · open/);
  });
