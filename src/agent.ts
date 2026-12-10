import { validate, type Analysis } from "./analysis.ts";
import type { Region } from "./git.ts";
import type { Note } from "./state.ts";

import { Type } from "typebox";
// Retained for reading historical edit reports.
export const OutcomeSchema = Type.Object({
  status: Type.Union([
    Type.Literal("applied"),
    Type.Literal("partially_applied"),
    Type.Literal("not_applied"),
    Type.Literal("failed"),
  ]),
  explanation: Type.String({ pattern: "\\S" }),
});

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
  comparisonMode: "working" | "committed";
} & (
  | { kind: "group"; regions: Region[] }
  | { kind: "ask"; question: Target }
);
export type AgentResult = { id: string; binding: Binding; revision: string } & (
  | { kind: "group"; analysis: Analysis }
  | { kind: "ask"; replies: Record<string, string> }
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
  return { id, binding, revision, kind, replies: { [request.question.id]: raw } };
}
