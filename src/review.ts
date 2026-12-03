import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { capture, type Snapshot } from "./git.ts";
import { analyze, sections, validate, type Analysis } from "./analysis.ts";
import { openState } from "./state.ts";

export class ReviewSession {
  snap: Snapshot;
  store: ReturnType<typeof openState>;
  analysis: Analysis = { summary: "Collecting changes…", sections: [] };
  notice = "";
  busy = false;
  stale = false;
  repaint = () => {};
  controller?: AbortController;
  constructor(s: Snapshot) {
    this.snap = s;
    this.store = openState(s);
  }
  get data() {
    return this.store.data;
  }
  get rows() {
    return sections(this.snap, this.analysis);
  }
  save() {
    this.store.save();
    this.repaint();
  }
  async refresh(ctx: ExtensionContext, regroup = "", initial?: Snapshot) {
    this.controller?.abort();
    const controller = (this.controller = new AbortController());
    const active = () =>
      this.controller === controller && !controller.signal.aborted;
    this.busy = true;
    this.notice = "Checking comparison…";
    this.repaint();
    try {
      if (regroup) {
        this.data.regroup = [this.data.regroup, regroup]
          .filter(Boolean)
          .join("\n");
        this.save();
      }
      regroup = this.data.regroup || "";
      const s = initial ?? (await capture(this.snap.root, this.snap.base));
      if (!active()) return;
      if (s.branch !== this.data.branch)
        throw Error("Branch changed. Close and reopen /review.");
      const changed = this.data.revision !== s.revision;
      this.snap = s;
      this.stale = false;
      if (!changed && this.data.analysis) {
        this.analysis = validate(this.data.analysis, s.regions);
        if (!regroup) {
          this.notice = "";
          return;
        }
      } else
        this.analysis = {
          summary: s.regions.length
            ? "Inventory ready. Analysis pending."
            : "No changes. Press b to choose a committed comparison.",
          sections: [],
        };
      this.notice =
        changed && this.data.revision
          ? "Saved analysis is stale. Analyzing current snapshot…"
          : "Analyzing captured snapshot…";
      this.repaint();
      const a = await analyze(
        ctx,
        s,
        controller.signal,
        regroup,
        this.data.analysis
      );
      if (!active()) return;
      if ((await capture(s.root, s.base)).revision !== s.revision)
        throw Error("Source changed during analysis; press r to refresh.");
      if (!active()) return;
      // Conservative invalidation: a changed caller may affect an otherwise identical hunk.
      if (changed || regroup) this.data.examined = [];
      delete this.data.regroup;
      this.data.analysis = this.analysis = a;
      this.data.revision = s.revision;
      this.notice = "";
      this.save();
    } catch (e) {
      if (!active()) return;
      this.stale = true;
      this.notice = `${String(e)} · r to retry`;
      if (!this.analysis.sections.length)
        this.analysis = {
          summary: "Analysis incomplete. Inspect captured evidence below.",
          sections: [],
        };
    } finally {
      if (active()) {
        this.busy = false;
        this.repaint();
      }
    }
  }
}
