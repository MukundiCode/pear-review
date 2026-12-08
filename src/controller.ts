import { capture, type Snapshot, type Region } from "./git.ts";
import { sections, validate, type Analysis, type Section } from "./analysis.ts";
import { answer, draft, freeze, openState, type Note } from "./state.ts";

import { randomUUID } from "node:crypto";
import {
  NotDispatched,
  sameBinding,
  type Agent,
  type AgentRequest,
} from "./agent.ts";

export class ReviewController {
  snap: Snapshot;
  store: ReturnType<typeof openState>;
  session: string;
  agent: Agent;
  private async run(request: AgentRequest) {
    const result = await this.agent.run(structuredClone(request));
    if (
      this.agent.status() === "disconnected" ||
      result.id !== request.id ||
      result.revision !== request.revision ||
      !sameBinding(result.binding, request.binding) ||
      result.kind !== request.kind
    )
      throw Error("Unmatched review result");
    return result;
  }
  analysis: Analysis = { summary: "", sections: [] };
  workRevision = "";
  constructor(snap: Snapshot, agent: Agent) {
    this.snap = snap;
    this.store = openState(snap);
    this.session = agent.binding.session;
    this.agent = agent;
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
  async refresh(initial?: Snapshot) {
    const s = initial ?? (await capture(this.snap.root, this.snap.base));
    if (s.branch !== this.snap.branch)
      throw Error(
        "The branch changed. Start a new review runtime before refreshing this comparison.",
      );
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
    let a: Analysis = { summary: "No analyzable changes.", sections: [] };
    if (sent.some((r) => !r.context)) {
      const result = await this.run({
        kind: "group",
        id: randomUUID(),
        binding: this.agent.binding,
        revision: s.revision,
        comparison: s.comparison,
        regions: sent,
      });
      if (result.kind !== "group") throw Error("Expected grouping");
      a = validate(result.analysis, sent);
    }
    if ((await capture(s.root, s.base)).revision !== s.revision)
      throw Error("Source changed during grouping. Refresh.");
    if (this.agent.status() === "disconnected")
      throw Error("Review disconnected");
    this.analysis = this.data.analysis = a;
    this.data.revision = s.revision;
    this.data.analysisSession = this.session;
    this.store.save();
  }
  add(
    row: Section,
    text: string,
    edit: boolean,
    target?: Note["target"],
    thread?: string,
  ) {
    const n = draft(
      this.snap,
      row,
      text,
      edit ? "Edit request" : "Question",
      thread,
    );
    n.target = target;
    this.data.comments.push(n);
    this.store.save();
    return n;
  }
  async submit(notes: Note[], edit: boolean) {
    if (
      !notes.length ||
      (!edit && notes.length !== 1) ||
      new Set(notes).size !== notes.length ||
      notes.some((n) => !this.data.comments.includes(n)) ||
      notes.some((n) => n.batch || (n.kind === "Edit request") !== edit)
    )
      throw Error("Invalid selection");
    if (edit && notes.some((n) => n.revision !== this.snap.revision))
      throw Error("Stale request; refresh and draft against the current diff.");
    const b = freeze(this.data, this.session, new Set(notes.map((n) => n.id)));
    this.store.save();
    try {
      const payload = notes.map((n) => ({
        id: n.id,
        thread: n.thread,
        pear: n.title,
        revision: n.revision,
        evidence: n.evidence,
        target: n.target,
        request: n.text,
        history: edit
          ? undefined
          : this.data.comments
              .filter((p) => p.thread === n.thread && p.id !== n.id && p.answer)
              .slice(-6)
              .map((p) => ({
                question: p.text.slice(0, 2000),
                answer: p.answer!.slice(0, 4000),
              })),
      }));
      const common = {
        id: b.id,
        binding: this.agent.binding,
        revision: this.snap.revision,
        comparison: this.snap.comparison,
      };
      const request: AgentRequest = structuredClone(
        edit
          ? {
              ...common,
              kind: "apply" as const,
              workRevision: this.workRevision,
              edits: payload,
            }
          : { ...common, kind: "ask" as const, question: payload[0] },
      );
      if (edit) {
        const current = await capture(this.snap.root, this.snap.base).catch(
          (e) => {
            throw new NotDispatched(String(e));
          },
        );
        if (current.revision !== request.revision)
          throw new NotDispatched(
            "Stale request; refresh and draft against the current diff.",
          );
      }
      const result = await this.run(request);
      if (result.kind === "group") throw Error("Unexpected grouping result");
      for (const n of notes)
        answer(this.data, b.id, n.id, result.replies[n.id]);
      b.status = "completed";
    } catch (e) {
      if (edit && e instanceof NotDispatched) {
        for (const n of notes) delete n.batch;
        this.data.batches = this.data.batches.filter((batch) => batch !== b);
      } else {
        b.status = "interrupted";
        b.problem = String(e).slice(0, 500);
      }
      throw e;
    } finally {
      this.store.save();
    }
  }
}
