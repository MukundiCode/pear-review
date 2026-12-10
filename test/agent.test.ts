import test from "node:test";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerTodoExport, saveTodo } from "../src/integrations/pi/todos.ts";
import assert from "node:assert/strict";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { piAgent } from "../src/integrations/pi/agent.ts";
import {
  NotDispatched,
  type AgentRequest,
} from "../src/agent.ts";

import entry from "../src/index.ts";

test("package entry registers only native command and result tool", () => {
  const commands: string[] = [],
    tools: string[] = [];
  entry({
    on() {},
    registerCommand: (name: string) => commands.push(name),
    registerTool: (t: { name: string }) => tools.push(t.name),
  } as unknown as ExtensionAPI);
  assert.deepEqual(commands, ["pear"]);
  assert.deepEqual(tools, ["pear_result"]);
});

function fixture(session: string) {
  const hooks = new Map<string, Function>();
  let result!: Function, last: any;
  const ctx = {
    sessionManager: { getSessionId: () => session },
    model: {},
    isIdle: () => true,
    hasPendingMessages: () => false,
  } as unknown as ExtensionContext;
  const pi = {
    on: (e: string, f: Function) => hooks.set(e, f),
    registerTool: (t: any) => (result = t.execute),
    getAllTools: () => [{ name: "read", sourceInfo: { path: "builtin:read" } }],
    getActiveTools: () => ["pear_result"],
    sendMessage: (m: any) => {
      last = m;
      emit("message_start", { message: { role: "custom", ...m } });
    },
  };
  const bind = piAgent(pi as unknown as ExtensionAPI),
    agent = bind(ctx);
  function emit(e: string, event: object = {}, c = ctx) {
    return hooks.get(e)?.(event, c);
  }
  const call = (id: string, text: string, c = ctx) =>
    result("", { id, result: text }, null, null, c);
  const ask: AgentRequest = {
    id: "job-" + session,
    kind: "ask",
    revision: "rev",
    comparison: "work",
    comparisonMode: "working",
    binding: agent.binding,
    question: {
      id: "note",
      thread: "thread",
      request: "Why?",
      pear: "p",
      revision: "rev",
      evidence: "patch",
    },
  };
  return { bind, ctx, agent, ask, call, emit, pi, last: () => last };
}
test("two bound conversations: scoped tool guard, result before settlement, duplicate/foreign replies rejected", async () => {
  const a = fixture("first"),
    b = fixture("second");
  await assert.rejects(b.agent.run(a.ask), NotDispatched);
  const result = a.agent.run(a.ask);
  assert.equal(a.agent.status(), "running");
  await assert.rejects(a.agent.run(a.ask), NotDispatched);
  assert.ok(a.emit("tool_call", { toolName: "bash" }).block);
  assert.equal(a.emit("tool_call", { toolName: "read" }), undefined);
  assert.equal(b.emit("tool_call", { toolName: "edit" }), undefined);
  await assert.rejects(a.call(a.ask.id, "answer", b.ctx));
  await assert.rejects(b.call(a.ask.id, "answer"));
  await assert.rejects(a.call(a.ask.id, "  "));
  await a.call(a.ask.id, "answer");
  await assert.rejects(a.call(a.ask.id, "twice"));
  assert.equal(a.agent.status(), "result received");
  a.emit("agent_end");
  a.emit("agent_settled", {}, b.ctx);
  assert.equal(a.agent.status(), "result received");
  a.emit("agent_settled", { aborted: false });
  assert.deepEqual(await result, {
    id: a.ask.id,
    kind: "ask",
    revision: "rev",
    binding: a.agent.binding,
    replies: { note: "answer" },
  });
  assert.equal(a.emit("tool_call", { toolName: "write" }), undefined);
});
test("Group embeds the packaged writing skill before captured evidence in either comparison", async () => {
  const skill = readFileSync(new URL("../skills/pear-explain-changes/SKILL.md", import.meta.url), "utf8");
  for (const comparisonMode of ["working", "committed"] as const) {
    const a = fixture(comparisonMode);
    const req: AgentRequest = { ...a.ask, comparisonMode, kind: "group", regions: [] };
    const result = a.agent.run(req);
    const content = a.last().content;
    assert.ok(content.includes(skill));
    assert.ok(content.indexOf(skill) < content.indexOf(`Call pear_result with id ${req.id}`));
    assert.ok(content.endsWith("Captured regions:\n[]"));
    await a.call(req.id, '{"summary":"","sections":[]}');
    a.emit("agent_settled");
    await result;
  }
});

test("committed Group and Ask block all live inspection until settlement", async () => {
  for (const kind of ["group", "ask"] as const) {
    const a = fixture(kind);
    const request = { ...a.ask, comparisonMode: "committed" as const };
    const result = a.agent.run(
      kind === "ask" ? request : { ...request, kind, regions: [] },
    );
    for (const toolName of [
      "read",
      "grep",
      "find",
      "ls",
      "bash",
      "edit",
      "write",
    ])
      assert.ok(a.emit("tool_call", { toolName }).block);
    assert.equal(a.emit("tool_call", { toolName: "pear_result" }), undefined);
    await a.call(
      a.ask.id,
      kind === "ask" ? "answer" : '{"summary":"","sections":[]}',
    );
    a.emit("agent_settled");
    await result;
  }
});

test("tree/reload, abort and ambiguous dispatch do not replay or deliver late results", async () => {
  const a = fixture("first");
  const f = a.agent.run(a.ask);
  a.emit("session_tree");
  await assert.rejects(f, /interrupted/);
  await assert.rejects(a.call(a.ask.id, "late"));
  const replacement = a.bind(a.ctx);
  assert.notEqual(replacement.binding.generation, a.agent.binding.generation);
  await assert.rejects(replacement.run(a.ask), NotDispatched);
  const req = { ...a.ask, id: "second", binding: replacement.binding };
  const g = replacement.run(req);
  a.emit("agent_settled", { aborted: true });
  await assert.rejects(g, /stopped/);
  assert.equal(replacement.status(), "interrupted");
  a.pi.sendMessage = () => {
    throw Error("unknown host failure");
  };
  await assert.rejects(replacement.run({ ...req, id: "third" }), /uncertain/);
  assert.equal(replacement.status(), "uncertain");
  await assert.rejects(replacement.run(req), NotDispatched);
  a.emit("session_shutdown");
  assert.equal(replacement.status(), "disconnected");
});
test("export only this session's tasks on quit, including after a reload", (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "pear-todos-")), root = join(tmp, "work");
  mkdirSync(root);
  const previous = process.env.PEAR_REVIEW_STATE_DIR;
  process.env.PEAR_REVIEW_STATE_DIR = join(tmp, "state");
  t.after(() => {
    if (previous === undefined) delete process.env.PEAR_REVIEW_STATE_DIR;
    else process.env.PEAR_REVIEW_STATE_DIR = previous;
    rmSync(tmp, { recursive: true, force: true });
  });
  const entries: unknown[] = [];
  let shutdown!: Function, session = "first";
  const ctx = { sessionManager: { getSessionId: () => session, getEntries: () => entries } } as unknown as ExtensionContext;
  const pi = {
    on: (_: string, fn: Function) => { shutdown = fn; },
    appendEntry: (customType: string, data: unknown) => entries.push({ type: "custom", customType, data, id: String(entries.length) }),
  } as unknown as ExtensionAPI;
  registerTodoExport(pi);
  const task = { root, revision: "revision", comparison: "main", pear: "Pricing", location: "price.ts: 1 → 3", text: "Fix rounding" };
  const path = saveTodo(pi, ctx, task);
  shutdown({ reason: "reload" }, ctx);
  assert.equal(existsSync(path), false);
  registerTodoExport(pi);
  session = "fork";
  shutdown({ reason: "quit" }, ctx);
  assert.equal(existsSync(path), false);
  session = "first";
  shutdown({ reason: "quit" }, ctx);
  const md = readFileSync(path, "utf8");
  assert.match(md, /- \[ \] Fix rounding/);
  assert.match(md, /price\.ts: 1 → 3 · Pricing/);
  writeFileSync(path, md.replace("[ ]", "[x]"));
  saveTodo(pi, ctx, { ...task, text: "Check taxes", location: "Whole pear" });
  shutdown({ reason: "quit" }, ctx);
  const updated = readFileSync(path, "utf8");
  assert.match(updated, /- \[x\] Fix rounding/);
  assert.match(updated, /- \[ \] Check taxes/);
  assert.equal(updated.split("Fix rounding").length, 2);
});
