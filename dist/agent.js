import { validate } from "./analysis.js";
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
export class NotDispatched extends Error {
}
export function sameBinding(a, b) {
    return a.session === b.session && a.generation === b.generation;
}
export function decodeResult(request, raw) {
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
