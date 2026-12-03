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
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { connector } from "../src/connector.ts";
import { request } from "../src/wire.ts";
import { PaneReview, diffLines } from "../src/pane-review.ts";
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
  assert.equal(calls, 3);
});
