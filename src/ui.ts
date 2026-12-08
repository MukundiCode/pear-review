import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  truncateToWidth as clip,
  visibleWidth,
  wrapTextWithAnsi as wrap,
  matchesKey,
} from "@earendil-works/pi-tui";
import { basename } from "node:path";
import type { ReviewSession } from "./review.ts";
import type { Section } from "./analysis.ts";
import { destination, draft, type Intent, type Note } from "./state.ts";
import type { Snapshot } from "./git.ts";

// Untrusted file names, model prose and repository text must not control the terminal.
const clean = (v: string) =>
  v
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "�")
    .replace(/\t/g, "    ");
const one = (s: string) => clean(s).replace(/\n/g, " ↵ ");
const range = (n: number, max: number) =>
  Math.min(Math.max(0, max), Math.max(0, n));
const opts = { overlay: true, overlayOptions: { width: "96%" as const } };
export async function pager(
  ctx: ExtensionCommandContext,
  title: string,
  body: string
) {
  await ctx.ui.custom<void>((tui, t, k, done) => {
    let pos = 0,
      max = 0,
      size = 1,
      cw = 0,
      lines: string[] = [];
    return {
      invalidate() {
        cw = 0;
      },
      render(w) {
        size = Math.max(2, tui.terminal.rows - 8);
        if (cw !== w) {
          cw = w;
          lines = clean(body)
            .split("\n")
            .flatMap((l) => wrap(l, Math.max(1, w)));
        }
        max = Math.max(0, lines.length - size);
        pos = range(pos, max);
        return [
          clip(t.fg("accent", one(title)), w),
          ...lines.slice(pos, pos + size),
          clip(
            t.fg(
              "dim",
              `${pos + 1}/${lines.length} · ↑↓ scroll · < > page · Esc back`
            ),
            w
          ),
        ];
      },
      handleInput(d) {
        if (k.matches(d, "tui.select.cancel") || d === "q") return done();
        if (d === ">" || matchesKey(d, "pageDown") || d === " ") pos += size;
        else if (d === "<" || matchesKey(d, "pageUp")) pos -= size;
        else if (k.matches(d, "tui.select.down") || d === "j") pos++;
        else if (k.matches(d, "tui.select.up") || d === "k") pos--;
        else if (matchesKey(d, "home")) pos = 0;
        else if (matchesKey(d, "end")) pos = max;
        tui.requestRender();
      },
    };
  }, opts);
}
export interface Cursor {
  section: string;
  detail: boolean;
  discussion: boolean;
  scroll: number;
}
type Action =
  | "exit"
  | "scope"
  | "work"
  | "refresh"
  | "comment"
  | "send"
  | "inspect"
  | "threads"
  | "link"
  | "mark"
  | "batches";
export async function screen(
  ctx: ExtensionCommandContext,
  r: ReviewSession,
  c: Cursor
) {
  return ctx.ui.custom<{
    action: Action;
    row?: Section;
    notes: Note[];
    snap: Snapshot;
  }>((tui, t, k, done) => {
    r.repaint = () => tui.requestRender();
    let wide = false,
      max = 0,
      height = 0;
    function model() {
      const rows = r.rows;
      const destinations = new Map(
        r.data.comments.map((n) => [n.id, destination(n, rows)])
      );
      const history = r.data.comments.filter((n) => !destinations.get(n.id));
      const list = rows.map((row) => ({
        id: row.id,
        title: row.title,
        row,
        notes: r.data.comments.filter((n) => destinations.get(n.id) === row.id),
      }));
      const entries: {
        id: string;
        title: string;
        row?: Section;
        notes: Note[];
      }[] = list;
      if (history.length)
        entries.push({
          id: "earlier",
          title: "Earlier / unmatched discussion",
          notes: history,
        });
      const i = Math.max(
        0,
        entries.findIndex((e) => e.id === c.section)
      );
      return { entries, i, e: entries[i] };
    }
    return {
      invalidate() {},
      dispose() {
        r.repaint = () => {};
      },
      render(w) {
        const { entries, i, e } = model();
        wide = w >= 92;
        const left = wide ? Math.min(38, Math.floor(w * 0.34)) : 0,
          dw = Math.max(1, w - left - (wide ? 3 : 0));
        const s = e?.row,
          discussion = c.discussion || e?.id === "earlier",
          ns = e?.notes || [],
          unsent = r.data.comments.filter((n) => !n.batch).length,
          b = r.data.batches.at(-1);
        const head = [
          t.fg(
            "accent",
            `/review  ${one(basename(r.snap.root))} · ${one(r.snap.branch)}`
          ),
          t.fg(
            "muted",
            `${r.snap.base ? "Committed" : "Uncommitted"} · ${one(
              r.snap.comparison
            )}`
          ),
          ...wrap(one(r.analysis.summary), w).slice(0, 3),
        ];
        if (r.notice) head.push(t.fg("warning", one(r.notice)));
        head.push(
          t.fg(
            "accent",
            `s Send comments (${unsent})${b ? "   B Batch: " + b.status : ""}`
          )
        );
        const footer = [
          "↑↓ sections · Enter inspect · Tab discussion · [ ] scroll",
          "c draft · t threads · m examined · l links · b base · u uncommitted · r refresh · Esc back",
        ];
        const foot = footer.flatMap((l) => wrap(t.fg("dim", l), w));
        height = Math.max(3, tui.terminal.rows - head.length - foot.length - 5);
        const details = (
          !e
            ? ["No changes. Press b to review a branch against its base."]
            : [
                e.title,
                discussion ? "Discussion" : "Change details",
                "",
                ...(discussion
                  ? ns.flatMap((n) => [
                      `${n.batch ? "Sent" : "Draft"} · ${n.kind} · ${
                        r.data.resolved.includes(n.thread) ? "resolved" : "open"
                      } · ${n.revision.slice(0, 8)}`,
                      n.text,
                      ...(n.answer ? ["Pi: " + n.answer] : []),
                      "",
                    ])
                  : s
                  ? [
                      s.before && `Before: ${s.before}`,
                      s.after && `Now: ${s.after}`,
                      s.rationale && `Rationale: ${s.rationale}`,
                      `Test evidence (not run by review): ${
                        s.tests || "None identified."
                      }`,
                      s.question && `Check: ${s.question}`,
                      "Code to inspect (Enter)",
                      ...[...s.primary, ...s.related].map(
                        (id) =>
                          r.snap.regions.find((g) => g.id === id)?.label || id
                      ),
                      ...s.links.map(
                        (l) =>
                          `Related: ${r.analysis.sections[l.to]?.title} — ${
                            l.why
                          }`
                      ),
                    ].filter(Boolean)
                  : []),
                ...(discussion && !ns.length
                  ? ["No comments yet. Press c to draft one."]
                  : []),
              ]
        ).flatMap((l) =>
          clean(l)
            .split("\n")
            .flatMap((v) => wrap(v, dw))
        );
        max = Math.max(0, details.length - height);
        c.scroll = range(c.scroll, max);
        const start = range(
            i - Math.floor(height / 2),
            entries.length - height
          ),
          list = entries.slice(start, start + height).map((v, j) => {
            const mark =
              r.data.revision === r.snap.revision &&
              r.data.examined.includes(v.id)
                ? "✓"
                : "·";
            const draftCount = v.notes.filter((n) => !n.batch).length,
              answers = v.notes.filter((n) => n.answer).length;
            const text = `${j + start === i ? "›" : " "} ${mark} ${
              draftCount ? "✎" + draftCount + " " : ""
            }${answers ? "↩" + answers + " " : ""}${one(v.title)}`;
            return j + start === i ? t.fg("accent", text) : text;
          });
        const right = details.slice(c.scroll, c.scroll + height),
          body = wide
            ? Array.from(
                { length: Math.max(list.length, right.length) },
                (_, j) => {
                  const a = clip(list[j] || "", left);
                  return (
                    a +
                    " ".repeat(Math.max(0, left - visibleWidth(a))) +
                    t.fg("dim", " │ ") +
                    (right[j] || "")
                  );
                }
              )
            : c.detail
            ? right
            : list.length
            ? list
            : right;
        return [...head, ...body, ...foot].map((l) => clip(l, w));
      },
      handleInput(d) {
        const { entries, i, e } = model();
        const act = (action: Action) =>
          done({ action, row: e?.row, notes: e?.notes || [], snap: r.snap });
        if (k.matches(d, "tui.select.cancel") || d === "q") {
          if (c.detail && !wide) {
            c.detail = false;
            c.scroll = 0;
          } else return act("exit");
        } else if (k.matches(d, "tui.select.confirm")) {
          if (!wide && !c.detail) c.detail = true;
          else return act(c.discussion || !e?.row ? "threads" : "inspect");
        } else if (d === "\t") {
          c.discussion = !c.discussion;
          c.detail = true;
          c.scroll = 0;
        } else if (d === "[" || d === "]")
          c.scroll = range(
            c.scroll + (d === "]" ? 1 : -1) * Math.max(1, height - 1),
            max
          );
        else if (
          k.matches(d, "tui.select.down") ||
          k.matches(d, "tui.select.up") ||
          d === "j" ||
          d === "k"
        ) {
          const delta = k.matches(d, "tui.select.down") || d === "j" ? 1 : -1;
          if (c.detail && !wide) c.scroll = range(c.scroll + delta, max);
          else {
            c.section = entries[range(i + delta, entries.length - 1)]?.id || "";
            c.scroll = 0;
          }
        } else {
          const action: Record<string, Action> = {
            b: "scope",
            u: "work",
            r: "refresh",
            c: "comment",
            s: "send",
            t: "threads",
            m: "mark",
            l: "link",
            B: "batches",
          };
          if (action[d]) return act(action[d]);
        }
        tui.requestRender();
      },
    };
  }, opts);
}
export async function choose<T>(
  ctx: ExtensionCommandContext,
  title: string,
  items: T[],
  label: (x: T) => string
) {
  if (!items.length) {
    ctx.ui.notify("Nothing to select.", "info");
    return;
  }
  const labels = items.map(
      (x, i) => `${i + 1}. ${one(label(x)).slice(0, 220)}`
    ),
    sel = await ctx.ui.select(title, labels);
  return sel === undefined ? undefined : items[labels.indexOf(sel)];
}
export async function compose(
  ctx: ExtensionCommandContext,
  r: ReviewSession,
  snap: Snapshot,
  row: Section,
  thread?: string
) {
  const kind = (await ctx.ui.select("What should Pi do?", [
    "Question",
    "Edit request",
    "Regroup",
  ])) as Intent | undefined;
  if (!kind) return;
  const text = await ctx.ui.editor("Draft — save locally, not sent");
  if (text?.trim()) {
    r.data.comments.push(draft(snap, row, text, kind, thread));
    r.save();
  }
}
export async function threads(
  ctx: ExtensionCommandContext,
  r: ReviewSession,
  notes: Note[],
  snap: Snapshot,
  row?: Section
) {
  const n = await choose(
    ctx,
    "Comment history",
    notes,
    (n) => `${n.batch ? "Sent" : "Draft"} · ${n.title} · ${n.text}`
  );
  if (!n) return;
  const resolved = r.data.resolved.includes(n.thread),
    action = await ctx.ui.select("Thread · " + n.revision.slice(0, 8), [
      "Read thread",
      "Draft reply",
      resolved ? "Reopen" : "Resolve",
      ...(!n.batch ? ["Edit draft", "Remove draft"] : []),
    ]);
  if (action === "Read thread")
    return pager(
      ctx,
      n.title,
      r.data.comments
        .filter((c) => c.thread === n.thread)
        .map(
          (c) =>
            `[${c.revision.slice(0, 8)} · ${c.comparison}] ${
              c.batch ? "Submitted" : "Draft"
            }\nYou: ${c.text}\n${c.answer ? "Pi: " + c.answer : ""}`
        )
        .join("\n\n")
    );
  if (action === "Draft reply") {
    if (row) return compose(ctx, r, snap, row, n.thread);
    const text = await ctx.ui.editor(
      "Reply to earlier revision (read-only question)"
    );
    if (text?.trim())
      r.data.comments.push({
        ...n,
        id: crypto.randomUUID(),
        kind: "Question",
        text,
        batch: undefined,
        answer: undefined,
      });
  }
  if (action === "Edit draft" && !n.batch) {
    const text = await ctx.ui.editor("Edit unsent draft", n.text);
    if (text?.trim()) n.text = text;
  }
  if (
    action === "Remove draft" &&
    !n.batch &&
    (await ctx.ui.confirm("Remove draft?", n.text))
  )
    r.data.comments = r.data.comments.filter((c) => c !== n);
  if (action === "Reopen")
    r.data.resolved = r.data.resolved.filter((t) => t !== n.thread);
  if (action === "Resolve") r.data.resolved.push(n.thread);
  r.save();
}
