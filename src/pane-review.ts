import { capture, type Snapshot, type Region } from "./git.ts";
import {
  AnalysisSchema,
  sections,
  validate,
  type Analysis,
  type Section,
} from "./analysis.ts";
import { answer, draft, freeze, openState, type Note } from "./state.ts";

import { NotDispatched } from "./wire.ts";

type Send = (message: object) => Promise<{ result: string }>;
export class PaneReview {
  snap: Snapshot;
  store: ReturnType<typeof openState>;
  session: string;
  send: Send;
  analysis: Analysis = { summary: "", sections: [] };
  workRevision = "";
  constructor(snap: Snapshot, session: string, send: Send) {
    this.snap = snap;
    this.store = openState(snap);
    this.session = session;
    this.send = send;
  }
  get data() {
    return this.store.data;
  }
  private cache?: { snap: Snapshot; analysis: Analysis; rows: Section[] };
  get rows() {
    if (this.cache?.snap !== this.snap || this.cache.analysis !== this.analysis)
      this.cache = {
        snap: this.snap,
        analysis: this.analysis,
        rows: sections(this.snap, this.analysis),
      };
    return this.cache.rows;
  }
  async refresh() {
    const s = await capture(this.snap.root, this.snap.base);
    if (s.branch !== this.snap.branch)
      throw Error("Branch changed. Reopen Pear.");
    this.snap = s;
    this.workRevision = s.base ? (await capture(s.root)).revision : s.revision;
    if (
      this.data.analysisSession === this.session &&
      this.data.analysis &&
      this.data.revision === s.revision
    ) {
      this.analysis = validate(this.data.analysis, s.regions);
      return;
    }
    this.analysis = { summary: "", sections: [] };
    const sent: Region[] = [];
    let remaining = 86000;
    for (const r of s.regions.filter((r) => !r.unsupported)) {
      const patch = r.patch.slice(0, 4800);
      if ((remaining -= patch.length + r.label.length + 100) < 0) break;
      sent.push({ ...r, patch });
    }
    const a = sent.some((r) => !r.context)
      ? validate(
          JSON.parse(
            (
              await this.send({
                kind: "group",
                prompt: `Group the captured hunks by behavior across files. Explain before/after; distinguish observed evidence from inferred intent. Each primary ID belongs to one pear; omit uncertain changes. Return JSON matching ${JSON.stringify(AnalysisSchema)} as the result string.\n${JSON.stringify({ comparison: s.comparison, regions: sent })}`,
              })
            ).result,
          ),
          sent,
        )
      : { summary: "No analyzable changes.", sections: [] };
    if ((await capture(s.root, s.base)).revision !== s.revision)
      throw Error("Source changed during grouping. Refresh.");
    this.analysis = this.data.analysis = a;
    this.data.revision = s.revision;
    this.data.analysisSession = this.session;
    this.store.save();
  }
  add(row: Section, text: string, edit: boolean, target?: Note["target"]) {
    const n = draft(this.snap, row, text, edit ? "Edit request" : "Question");
    n.target = target;
    this.data.comments.push(n);
    this.store.save();
    return n;
  }
  async submit(notes: Note[], edit: boolean) {
    if (
      !notes.length ||
      notes.some((n) => n.batch || (n.kind === "Edit request") !== edit)
    )
      throw Error("Invalid selection");
    if (
      edit &&
      (notes.some((n) => n.revision !== this.snap.revision) ||
        (await capture(this.snap.root, this.snap.base)).revision !==
          this.snap.revision)
    )
      throw Error("Stale request; refresh and draft against the current diff.");
    const b = freeze(this.data, this.session, new Set(notes.map((n) => n.id)));
    this.store.save();
    try {
      const payload = notes.map((n) => ({
        id: n.id,
        pear: n.title,
        revision: n.revision,
        evidence: n.evidence,
        target: n.target,
        request: n.text,
      }));
      const { result } = await this.send({
        kind: edit ? "apply" : "ask",
        workRevision: this.workRevision,
        prompt: `Comparison: ${this.snap.comparison}. ${edit ? "Return a JSON object mapping each request ID to its result. Report what changed and tests actually run." : "Answer the question using the evidence and this conversation."}\n${JSON.stringify(payload)}`,
      });
      const replies = edit ? JSON.parse(result) : { [notes[0].id]: result };
      for (const n of notes) answer(this.data, b.id, n.id, replies[n.id]);
      b.status = "completed";
    } catch (e) {
      if (edit && e instanceof NotDispatched) {
        for (const n of notes) delete n.batch;
        this.data.batches = this.data.batches.filter((batch) => batch !== b);
      } else b.status = "interrupted";
      throw e;
    } finally {
      this.store.save();
    }
  }
}
export type DiffLine = {
  text: string;
  number: string;
  reg: Region;
  owner: number;
};
export function diffLines(regions: Region[], rows: Section[]): DiffLine[] {
  return regions.flatMap((reg) => {
    const m = /@@ -(\d+),\d+ \+(\d+),\d+ @@$/.exec(reg.label);
    let old = Number(m?.[1]),
      next = Number(m?.[2]);
    const owner = rows.findIndex((r) => r.primary.includes(reg.id));
    return [
      { text: reg.label, number: "", reg, owner },
      ...reg.patch.split("\n").map((text) => {
        let number = "";
        if (m && !text.startsWith("\\")) {
          number = text.startsWith("-") ? "−" + old : String(next);
          if (!text.startsWith("+")) old++;
          if (!text.startsWith("-")) next++;
        }
        return { text, number, reg, owner };
      }),
    ];
  });
}
