import {
  decodeResult,
  NotDispatched,
  sameBinding,
  type Agent,
  type AgentRequest,
  type Phase,
} from "../src/agent.ts";
/** Deterministic session, no Pi imports. Tests control the result/settlement boundary. */
export function fakeAgent(
  reply: (r: AgentRequest) => Promise<string> | string,
): Agent {
  let phase: Phase = "ready";
  const listeners = new Set<() => void>();
  const change = (next: Phase) => {
    phase = next;
    listeners.forEach((f) => f());
  };
  return {
    binding: { session: "fixture", generation: "1" },
    status: () => phase,
    subscribe(f) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    async run(r) {
      if (!sameBinding(this.binding, r.binding) || phase === "running")
        throw new NotDispatched("busy or stale");
      change("running");
      try {
        const result = decodeResult(r, await reply(r));
        change("completed");
        return result;
      } catch (e) {
        change("interrupted");
        throw e;
      }
    },
  };
}
