import { validate, type Analysis } from "./analysis.ts";
import type { Region } from "./git.ts";
import type { Note } from "./state.ts";

export interface Binding {
  session: string;
  generation: string;
}
export type Target = Pick<
  Note,
  "id" | "revision" | "thread" | "evidence" | "target"
> & {
  pear: string;
  request: string;
  history?: { question: string; answer: string }[];
};
export type AgentRequest = {
  id: string;
  binding: Binding;
  revision: string;
  comparison: string;
} & (
  | { kind: "group"; regions: Region[] }
  | { kind: "ask"; question: Target }
  | { kind: "apply"; edits: Target[]; workRevision: string }
);
export type AgentResult = { id: string; binding: Binding; revision: string } & (
  | { kind: "group"; analysis: Analysis }
  | { kind: "ask" | "apply"; replies: Record<string, string> }
);
export type Phase =
  | "ready"
  | "busy"
  | "dispatching"
  | "running"
  | "waiting for input"
  | "result received"
  | "completed"
  | "refused"
  | "interrupted"
  | "uncertain"
  | "disconnected";
export interface Agent {
  readonly binding: Binding;
  status(): Phase;
  subscribe(listener: () => void): () => void;
  run(request: AgentRequest): Promise<AgentResult>;
}
export class NotDispatched extends Error {}
export function sameBinding(a: Binding, b: Binding) {
  return a.session === b.session && a.generation === b.generation;
}
export function decodeResult(request: AgentRequest, raw: string): AgentResult {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 200000)
    throw Error("Invalid Pear result text");
  const { id, binding, revision, kind } = request;
  if (kind === "group")
    return {
      id,
      binding,
      revision,
      kind,
      analysis: validate(JSON.parse(raw), request.regions),
    };
  if (kind === "ask")
    return {
      id,
      binding,
      revision,
      kind,
      replies: { [request.question.id]: raw },
    };
  const replies = JSON.parse(raw);
  if (
    !replies ||
    Array.isArray(replies) ||
    typeof replies !== "object" ||
    Object.keys(replies).length !== request.edits.length ||
    request.edits.some(
      (n) =>
        !Object.hasOwn(replies, n.id) ||
        typeof replies[n.id] !== "string" ||
        !replies[n.id].trim(),
    )
  )
    throw Error("Apply must answer exactly the selected edit IDs");
  return { id, binding, revision, kind, replies };
}
