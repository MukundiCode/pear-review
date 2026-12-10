import { capture } from "./git.js";
import { sections, validate } from "./analysis.js";
import { answer, draft, freeze, openState } from "./state.js";
import { randomUUID } from "node:crypto";
import { sameBinding, } from "./agent.js";
// v2 explanations use the bundled pear-explain-changes skill.
const GROUP_PRODUCER = "pear/group-v2";
export class ReviewController {
    snap;
    store;
    session;
    agent;
    async run(request) {
        const result = await this.agent.run(structuredClone(request));
        if (this.agent.status() === "disconnected" ||
            result.id !== request.id ||
            result.revision !== request.revision ||
            !sameBinding(result.binding, request.binding) ||
            result.kind !== request.kind)
            throw Error("Unmatched review result");
        return result;
    }
    analysis = { summary: "", sections: [] };
    constructor(snap, agent) {
        this.snap = snap;
        this.store = openState(snap);
        this.session = agent.binding.session;
        this.agent = agent;
    }
    get data() {
        return this.store.data;
    }
    cache;
    get rows() {
        if (this.cache?.snap !== this.snap || this.cache.analysis !== this.analysis)
            this.cache = {
                snap: this.snap,
                analysis: this.analysis,
                rows: sections(this.snap, this.analysis),
            };
        return this.cache.rows;
    }
    async refresh(initial) {
        const s = initial ?? (await capture(this.snap.root, this.snap.base));
        if (s.root !== this.snap.root || s.branch !== this.snap.branch)
            throw Error("The branch changed. Start a new review runtime before refreshing this comparison.");
        this.snap = s;
        if (this.data.analysisProducer === GROUP_PRODUCER &&
            this.data.analysisSession === this.session &&
            this.data.analysis &&
            this.data.revision === s.revision) {
            this.analysis = validate(this.data.analysis, s.regions);
            return;
        }
        this.analysis = { summary: "", sections: [] };
        const sent = [];
        let remaining = 86000;
        for (const r of s.regions.filter((r) => !r.unsupported)) {
            const patch = r.patch.slice(0, 4800);
            if ((remaining -= patch.length + r.label.length + 100) < 0)
                break;
            sent.push({ ...r, patch });
        }
        let a = { summary: "No analyzable changes.", sections: [] };
        if (sent.some((r) => !r.context)) {
            const result = await this.run({
                kind: "group",
                id: randomUUID(),
                binding: this.agent.binding,
                revision: s.revision,
                comparison: s.comparison,
                comparisonMode: s.base ? "committed" : "working",
                regions: sent,
            });
            if (result.kind !== "group")
                throw Error("Expected grouping");
            a = validate(result.analysis, sent);
        }
        if ((await capture(s.root, s.base)).revision !== s.revision)
            throw Error("Source changed during grouping. Refresh.");
        if (this.agent.status() === "disconnected")
            throw Error("Review disconnected");
        this.analysis = this.data.analysis = a;
        this.data.revision = s.revision;
        this.data.analysisProducer = GROUP_PRODUCER;
        this.data.analysisSession = this.session;
        this.store.save();
    }
    add(row, text, target, thread) {
        const n = draft(this.snap, row, text, "Question", thread);
        n.target = target;
        this.data.comments.push(n);
        this.store.save();
        return n;
    }
    async submit(n) {
        if (!this.data.comments.includes(n) || n.batch || n.kind !== "Question")
            throw Error("Invalid question");
        if (n.revision !== this.snap.revision || n.comparison !== this.snap.comparison)
            throw Error("Stale question; refresh and ask against the current diff.");
        const b = freeze(this.data, this.session, new Set([n.id]));
        this.store.save();
        try {
            const question = {
                id: n.id,
                thread: n.thread,
                pear: n.title,
                revision: n.revision,
                evidence: n.evidence,
                target: n.target,
                request: n.text,
                history: this.data.comments
                    .filter((p) => p.thread === n.thread && p.id !== n.id && p.answer)
                    .slice(-6)
                    .map((p) => ({
                    question: p.text.slice(0, 2000),
                    answer: p.answer.slice(0, 4000),
                })),
            };
            const result = await this.run({
                kind: "ask",
                question,
                id: b.id,
                binding: this.agent.binding,
                revision: this.snap.revision,
                comparison: this.snap.comparison,
                comparisonMode: this.snap.base ? "committed" : "working",
            });
            if (result.kind !== "ask")
                throw Error("Unexpected grouping result");
            answer(this.data, b.id, n.id, result.replies[n.id]);
            b.status = "completed";
        }
        catch (e) {
            b.status = "interrupted";
            b.problem = String(e).slice(0, 500);
            throw e;
        }
        finally {
            this.store.save();
        }
    }
}
