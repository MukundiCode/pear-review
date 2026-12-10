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
  tests: Type.Optional(S),
  question: Type.Optional(S),
  primary: ids,
  related: Type.Optional(ids),
  links: Type.Optional(
    Type.Array(Type.Object({ to: Type.Integer({ minimum: 0 }), why: S })),
  ),
});
export const AnalysisSchema = Type.Object({
  summary: S,
  sections: Type.Array(Description),
});
type Description = Required<Static<typeof Description>>;
export type Analysis = { summary: string; sections: Description[] };
export type Section = Analysis["sections"][number] & { id: string };
export const sectionId = (primary: string[]) =>
  hash(JSON.stringify([...primary].sort())).slice(0, 24);
export function validate(raw: unknown, evidence: Region[]): Analysis {
  if (!Value.Check(AnalysisSchema, raw))
    throw Error("Incomplete analysis: unexpected JSON structure");
  const all = new Map(evidence.map((r) => [r.id, r])),
    used = new Set<string>();
  const normalized = raw.sections.map((s) => ({
    tests: "",
    question: "",
    related: [],
    links: [],
    ...s,
  }));
  for (const s of normalized) {
    if (
      !s.title.trim() ||
      !s.primary.length ||
      s.primary.some(
        (id) =>
          !all.has(id) ||
          all.get(id)!.unsupported ||
          all.get(id)!.context ||
          used.has(id),
      ) ||
      s.related.some((id) => !all.has(id)) ||
      s.links.some((l) => l.to >= raw.sections.length)
    )
      throw Error("Invalid or duplicate evidence reference in model analysis");
    s.primary.forEach((id) => used.add(id));
  }
  return { summary: raw.summary, sections: normalized };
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
