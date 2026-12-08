import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { hash, type Region, type Snapshot } from "./git.ts";

const S = Type.String(),
  ids = Type.Array(S, { uniqueItems: true });
const Description = Type.Object({
  title: S,
  before: S,
  after: S,
  rationale: S,
  tests: S,
  question: S,
  primary: ids,
  related: ids,
  links: Type.Array(Type.Object({ to: Type.Integer({ minimum: 0 }), why: S })),
});
export const AnalysisSchema = Type.Object({
  summary: S,
  sections: Type.Array(Description),
});
export type Analysis = Static<typeof AnalysisSchema>;
export type Section = Analysis["sections"][number] & { id: string };
export const sectionId = (primary: string[]) =>
  hash(JSON.stringify([...primary].sort())).slice(0, 24);
export function validate(raw: unknown, evidence: Region[]): Analysis {
  if (!Value.Check(AnalysisSchema, raw))
    throw Error("Incomplete analysis: unexpected JSON structure");
  const all = new Map(evidence.map((r) => [r.id, r])),
    used = new Set<string>();
  for (const s of raw.sections) {
    if (
      !s.title.trim() ||
      !s.primary.length ||
      s.primary.some(
        (id) =>
          !all.has(id) ||
          all.get(id)!.unsupported ||
          all.get(id)!.context ||
          used.has(id)
      ) ||
      s.related.some((id) => !all.has(id)) ||
      s.links.some((l) => l.to >= raw.sections.length)
    )
      throw Error("Invalid or duplicate evidence reference in model analysis");
    s.primary.forEach((id) => used.add(id));
  }
  return raw;
}
export function sections(snap: Snapshot, analysis: Analysis): Section[] {
  const rows = analysis.sections.map((s) => ({
    ...s,
    id: sectionId(s.primary),
  }));
  const used = new Set(rows.flatMap((s) => s.primary));
  const other = snap.regions
    .filter((r) => !r.context && !used.has(r.id))
    .map((r) => r.id);
  if (other.length)
    rows.push({
      id: "unassigned:" + sectionId(other),
      title: "Unassigned changes",
      before: "",
      after: "Inspect changes without a confident behavioral explanation.",
      rationale: "",
      tests: "",
      question: "",
      primary: other,
      related: [],
      links: [],
    });
  return rows;
}
