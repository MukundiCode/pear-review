import test from "node:test";
import assert from "node:assert/strict";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { piAgent } from "../src/integrations/pi/agent.ts";
import {
  decodeResult,
  NotDispatched,
  type AgentRequest,
} from "../src/agent.ts";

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
test("apply result must cover all and only the frozen edit ids before updating any thread", () => {
  const { ask } = fixture("one");
  assert.equal(ask.kind, "ask");
  if (ask.kind !== "ask") throw Error();
  const r: AgentRequest = {
    ...ask,
    kind: "apply",
    edits: [ask.question, { ...ask.question, id: "other" }],
    workRevision: "work",
  };
  for (const raw of [
    "null",
    "[]",
    "{}",
    '{"note":"one"}',
    '{"note":"one","other":2}',
    '{"note":"one","other":"two","extra":"extra"}',
  ])
    assert.throws(() => decodeResult(r, raw));
  assert.equal(decodeResult(r, '{"note":"one","other":"two"}').kind, "apply");
});
