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
import { execFileSync, spawn } from "node:child_process";
import { createServer, type Socket } from "node:net";
import { stripVTControlCharacters } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { connector } from "../src/connector.ts";
import { receive, request } from "../src/wire.ts";
import { PaneReview } from "../src/pane-review.ts";
import { diffLines } from "../src/diff-pane.ts";
import { capture } from "../src/git.ts";

test("a private pane connection uses the launching session for grouping, scoped questions and selected edits", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "pear-test-")),
    cwd = join(root, "work");
  mkdirSync(cwd);
  const env = process.env.PEAR_REVIEW_STATE_DIR,
    tmux = process.env.TMUX;
  delete process.env.TMUX;
  process.env.PEAR_REVIEW_STATE_DIR = join(root, "state");
  const hooks = new Map(),
    tools = new Map();
  let launch: any,
    path = "",
    calls = 0,
    idle = true;
  t.after(() => {
    hooks.get("session_shutdown")?.();
    rmSync(root, { recursive: true, force: true });
    if (env) process.env.PEAR_REVIEW_STATE_DIR = env;
    else delete process.env.PEAR_REVIEW_STATE_DIR;
    if (tmux) process.env.TMUX = tmux;
  });
  execFileSync("git", ["init", "-q"], { cwd });
  writeFileSync(join(cwd, "price"), "2\n");
  const s = await capture(cwd),
    g = s.regions[0];
  const a = {
    summary: "Price update",
    sections: [
      {
        title: "Set price",
        before: "Absent",
        after: "Two",
        rationale: "Fixture",
        tests: "None",
        question: "",
        primary: [g.id],
        related: [],
        links: [],
      },
    ],
  };
  connector({
    registerCommand: (_: string, c: any) => (launch = c.handler),
    registerTool: (tool: any) => tools.set(tool.name, tool),
    on: (e: string, f: any) => hooks.set(e, f),
    sendMessage: async (m: any) => {
      calls++;
      hooks.get("message_start")({ message: { ...m, role: "custom" } });
      const edit = m.content.includes("Pear Review apply");
      const blocked = hooks.get("tool_call")({ toolName: "edit" });
      assert.equal(!!blocked, !edit);
      let result = "It is two.";
      if (m.content.includes("Pear Review group")) result = JSON.stringify(a);
      if (m.content.includes('"request":"Why?"'))
        assert.ok(
          m.content.includes(
            '"history":[{"question":"What value?","answer":"It is two."}]',
          ),
        );
      if (edit) {
        const ns = JSON.parse(m.content.split("\n").at(-1));
        assert.equal(ns.length, 1);
        assert.equal(ns[0].target.path, "price");
        writeFileSync(join(cwd, "price"), "3\n");
        result = JSON.stringify({ [ns[0].id]: "Changed to three." });
      }
      await tools.get("pear_result").execute("", { id: m.details.id, result });
      hooks.get("agent_settled")({ aborted: false });
    },
  } as unknown as ExtensionAPI);
  await launch("", {
    cwd,
    isIdle: () => idle,
    sessionManager: { getSessionId: () => "session-one" },
    ui: { notify: (m: string) => (path = m.match(/'([^']+\/pi.sock)'/)![1]) },
  });
  assert.equal((await request(path, { kind: "hello" })).session, "session-one");
  const r = new PaneReview(s, "session-one", (m) => request(path, m));
  await r.refresh();
  await r.refresh();
  assert.equal(calls, 1);
  const row = r.rows[0],
    l = diffLines([g], r.rows).at(-1)!;
  assert.equal(l.number, "1");
  assert.equal(l.owner, 0);
  const keep = r.add(row, "Other change", true),
    n = r.add(row, "What value?", false);
  await r.submit([n], false);
  assert.equal(n.answer, "It is two.");
  assert.equal(keep.batch, undefined);
  const follow = r.add(row, "Why?", false, undefined, n.thread);
  await r.submit([follow], false);
  assert.equal(follow.thread, n.thread);
  assert.equal(follow.answer, "It is two.");
  const change = r.add(row, "Set to three", true, {
    path: g.path,
    region: g.id,
    start: "1",
    end: "1",
    excerpt: l.text,
  });
  await r.submit([change], true);
  assert.equal(change.answer, "Changed to three.");
  assert.equal(readFileSync(join(cwd, "price"), "utf8"), "3\n");
  await assert.rejects(r.submit([keep], true), /Stale/);
  idle = false;
  await assert.rejects(request(path, { kind: "ask", prompt: "?" }), /busy/);
  assert.equal(calls, 4);
});

for (const cols of [80, 140])
  test(`whole-pear Ask stays in place and returns focus to the list (${cols} columns)`, async (t) => {
    const root = mkdtempSync(join(tmpdir(), "pear-ask-"));
    const cwd = join(root, "work"),
      sock = join(root, "pi.sock");
    mkdirSync(cwd);
    execFileSync("git", ["init", "-q"], { cwd });
    writeFileSync(join(cwd, "alpha.txt"), "a\n");
    writeFileSync(join(cwd, "beta.txt"), "b\n");
    const { regions } = await capture(cwd);
    let pending: Socket | undefined, payload: any;
    const applied: {
      id: string;
      request: string;
      target?: { path: string; start: string };
    }[][] = [];
    const server = createServer(async (socket) => {
      const msg = await receive(socket);
      if (msg.kind === "ask") {
        pending = socket;
        payload = JSON.parse(msg.prompt.split("\n").at(-1))[0];
        return;
      }
      if (msg.kind === "apply") {
        const edits = JSON.parse(msg.prompt.split("\n").at(-1));
        applied.push(edits);
        socket.end(
          JSON.stringify({
            result: JSON.stringify(
              Object.fromEntries(
                edits.map(({ id }: { id: string }) => [
                  id,
                  "Fixture edit complete",
                ]),
              ),
            ),
          }) + "\n",
        );
        return;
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
      socket.end(
        JSON.stringify(
          msg.kind === "hello" ? { cwd, session: "fixture" } : { result },
        ) + "\n",
      );
    });
    await new Promise<void>((resolve) => server.listen(sock, resolve));
    // Exercise the real keypress handler and renderer without a model or a platform-specific PTY.
    const tty = `Object.assign(process.stdin,{isTTY:true,setRawMode(){}});Object.assign(process.stdout,{isTTY:true,columns:${cols},rows:20});`;
    const pane = spawn(
      process.execPath,
      [
        "--import",
        "data:text/javascript," + encodeURIComponent(tty),
        "src/pane.ts",
        "--connect",
        sock,
      ],
      {
        env: {
          ...process.env,
          NO_COLOR: "1",
          XDG_CONFIG_HOME: join(root, "config"),
          PEAR_REVIEW_STATE_DIR: join(root, "state"),
        },
      },
    );
    t.after(async () => {
      const exited = new Promise((resolve) => pane.once("exit", resolve));
      if (pane.exitCode === null && pane.signalCode === null) {
        pane.kill();
        await exited;
      }
      pending?.destroy();
      server.close();
      rmSync(root, { recursive: true, force: true });
    });
    let raw = "",
      error = "";
    pane.stdout.setEncoding("utf8").on("data", (chunk) => {
      raw = (raw + chunk).split("\x1b[H").at(-1)!;
    });
    pane.stderr.on("data", (chunk) => {
      error += chunk;
    });
    const frame = async (pattern: RegExp) => {
      for (let i = 0; i < 500; i++) {
        const text = stripVTControlCharacters(raw);
        if (pattern.test(text)) return text;
        if (pane.exitCode !== null) break;
        await wait(10);
      }
      assert.fail(`Missing ${pattern}: ${error}\n${raw}`);
    };
    const key = (s: string) => pane.stdin.write(s);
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
    assert.match(composer, /2\. beta/);
    assert.match(composer.slice(composer.indexOf("Explain.")), /alpha\.txt/);
    key("\x13z");
    await frame(/Ask this pear · ◐ Pi is answering…/);
    key("j");
    const away = await frame(/› .*2\. beta/);
    assert.doesNotMatch(away, /Ask this pear/);
    assert.match(away, /1\. alpha.*◐/);
    for (let i = 0; i < 500 && !pending; i++) await wait(10);
    assert.ok(pending);
    assert.equal(payload.request, "Why?\nExplain.");
    assert.equal(payload.target, undefined);
    const answer = Array.from({ length: 25 }, (_, i) => `reason ${i + 1}`).join(
      "\n",
    );
    pending.end(JSON.stringify({ result: answer }) + "\n");
    await frame(/1\. alpha.*✦1/);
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
    for (let i = 0; i < 500 && payload.request !== "What about <T>?"; i++)
      await wait(10);
    assert.equal(payload.request, "What about <T>?");
    assert.deepEqual(payload.history, [{ question: "Why?\nExplain.", answer }]);
    pending.end(JSON.stringify({ result: "Done." }) + "\n");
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
