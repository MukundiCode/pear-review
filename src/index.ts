import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { branches, capture } from "./git.ts";
import { batchPrompt, ReviewSession } from "./review.ts";
import { answer, freeze } from "./state.ts";
import { screen, choose, compose, threads, pager, type Cursor } from "./ui.ts";

import { registerPear } from './integrations/pi/view.ts';

export default function (pi: ExtensionAPI) {
  registerPear(pi);
  const reviews = new Map<string, ReviewSession>();
  let viewing = false;
  let pending:
    | {
        r: ReviewSession;
        id: string;
        workRev: string;
        edit: boolean;
        active: boolean;
      }
    | undefined;
  const report = (ctx: ExtensionContext, e: unknown) =>
    ctx.ui.notify(String(e), "error");
  pi.registerTool({
    name: "pear_review_reply",
    label: "Review reply",
    description:
      "Attach an evidence-based answer to one submitted review comment by its exact IDs.",
    parameters: Type.Object({
      batch: Type.String(),
      comment: Type.String(),
      answer: Type.String(),
    }),
    async execute(_, p) {
      if (!pending || p.batch !== pending.id)
        throw Error("No matching review batch");
      answer(pending.r.data, p.batch, p.comment, p.answer);
      pending.r.save();
      return {
        content: [{ type: "text", text: p.answer }],
        details: { batch: p.batch, comment: p.comment },
      };
    },
  });
  pi.registerTool({
    name: "pear_review_file",
    label: "Inspect reviewed file",
    description:
      "Read numbered lines from a captured review file, not the mutable working tree.",
    parameters: Type.Object({
      batch: Type.String(),
      path: Type.String(),
      line: Type.Optional(Type.Integer({ minimum: 1 })),
    }),
    async execute(_, p) {
      if (!pending || p.batch !== pending.id) throw Error("No matching batch");
      const file = pending.r.snap.files.get(p.path);
      if (file === undefined) throw Error("Not in captured snapshot");
      const start = (p.line || 1) - 1;
      const lines = file.split("\n");
      const excerpt = lines
        .slice(start, start + 150)
        .map((l, i) => `${start + i + 1}: ${l}`)
        .join("\n");
      const label = `${p.path} · ${pending.r.snap.comparison} · snapshot ${pending.r.snap.revision}`;
      return {
        content: [
          {
            type: "text",
            text: `${label}\n${excerpt.slice(0, 12000)}${
              excerpt.length > 12000 || lines.length > start + 150
                ? "\n[bounded excerpt]"
                : ""
            }`,
          },
        ],
        details: { revision: pending.r.snap.revision },
      };
    },
  });
  pi.on("message_start", (event) => {
    const m = event.message;
    if (!pending) return;
    if (m.role === "user") {
      pending.active = false;
      return;
    }
    if (
      m.role !== "custom" ||
      m.customType !== "pear-review" ||
      (m.details as { batch?: string })?.batch !== pending.id
    )
      return;
    pending.active = true;
    pending.r.data.batches.find((b) => b.id === pending!.id)!.status =
      "running";
    pending.r.save();
  });
  pi.on("tool_call", (event) => {
    if (!pending?.active || pending.edit) return;
    const allowed = pending.r.snap.base
      ? ["pear_review_file", "pear_review_reply"]
      : ["pear_review_file", "pear_review_reply", "read", "grep", "find", "ls"];
    if (!allowed.includes(event.toolName))
      return {
        block: true,
        reason:
          "Read-only review batch. Use captured evidence and pear_review_file, then pear_review_reply.",
      };
  });
  pi.on("agent_settled", async (event, ctx) => {
    const job = pending;
    if (!job) return;
    const { r, id } = job,
      b = r.data.batches.find((x) => x.id === id)!;
    try {
      const notes = r.data.comments.filter((n) => n.batch === id);
      b.status =
        !event.aborted && notes.every((n) => n.answer)
          ? "completed"
          : "interrupted";
      r.save();
      const regroup = notes
        .filter((n) => n.kind === "Regroup" && n.answer)
        .map((n) => `${n.title}: ${n.text}`)
        .join("\n");
      if (job.edit || regroup) {
        await r.refresh(ctx, regroup);
        if (
          job.edit &&
          r.snap.base &&
          (await capture(r.snap.root)).revision !== job.workRev
        ) {
          r.notice +=
            "  Working tree changed during batch; press u to inspect uncommitted fixes.";
        }
      }
      r.notice = `Batch ${b.status}. ${r.notice}`;
      r.repaint();
      ctx.ui.notify(r.notice, b.status === "completed" ? "info" : "warning");
    } catch (e) {
      report(ctx, e);
    } finally {
      if (pending === job) pending = undefined;
    }
  });
  pi.on("session_shutdown", () => {
    for (const r of reviews.values()) r.controller?.abort();
    if (pending) {
      const { r, id } = pending;
      r.data.batches.find((b) => b.id === id)!.status = "interrupted";
      r.save();
      pending = undefined;
    }
    reviews.clear();
  });
  pi.registerCommand("review", {
    description: "Review local Git changes by behavior",
    handler: async (args, ctx) => {
      if (!ctx.hasUI) throw Error("/review requires an interactive terminal.");
      if (ctx.mode !== "tui") {
        ctx.ui.notify("/review requires an interactive terminal.", "warning");
        return;
      }
      if (viewing) return;
      viewing = true;
      try {
        let base = "";
        if (args.trim()) {
          if (args.trim() !== "committed")
            throw Error("Usage: /review [committed]");
          const b = await choose(
            ctx,
            "Compare HEAD against",
            await branches(ctx.cwd),
            (x) => x
          );
          if (!b) return;
          base = b;
        }
        outer: for (;;) {
          const snap = await capture(ctx.cwd, base);
          const key = JSON.stringify([snap.root, snap.branch, base]);
          let r = reviews.get(key);
          if (!r) {
            r = new ReviewSession(snap);
            reviews.set(key, r);
          }
          if (pending?.r !== r) void r.refresh(ctx, "", snap);
          const c: Cursor = {
            section: "",
            detail: false,
            discussion: false,
            scroll: 0,
          };
          for (;;) {
            const { action, row, notes, snap: at } = await screen(ctx, r, c);
            if (row) c.section = row.id;
            try {
              switch (action) {
                case "exit":
                  return;
                case "scope":
                case "work": {
                  if (action === "work") base = "";
                  else {
                    const b = await choose(
                      ctx,
                      "Compare committed HEAD against base",
                      await branches(ctx.cwd),
                      (x) => x
                    );
                    if (!b) break;
                    base = b;
                  }
                  continue outer;
                }
                case "refresh":
                  if (pending?.r === r)
                    throw Error("Wait until this batch finishes.");
                  void r.refresh(ctx);
                  break;
                case "batches":
                  await pager(
                    ctx,
                    "Submitted batches",
                    r.data.batches
                      .map(
                        (b) =>
                          `${b.status} · ${b.id}\n` +
                          r!.data.comments
                            .filter((n) => n.batch === b.id)
                            .map(
                              (n) =>
                                `${n.title}: ${n.text} — ${
                                  n.answer || "No correlated answer"
                                }`
                            )
                            .join("\n")
                      )
                      .join("\n\n") || "No batches yet."
                  );
                  break;
                case "inspect": {
                  if (!row) break;
                  const reg = await choose(
                    ctx,
                    "Evidence at " + at.revision.slice(0, 8),
                    [...row.primary, ...row.related]
                      .map((id) => at.regions.find((x) => x.id === id)!)
                      .filter(Boolean),
                    (x) => x.label
                  );
                  if (!reg) break;
                  const options = [
                    "Diff / context",
                    ...(at.files.has(reg.path) ? ["Full reviewed file"] : []),
                  ];
                  const what = await ctx.ui.select(
                    "Inspect captured content",
                    options
                  );
                  if (what)
                    await pager(
                      ctx,
                      reg.label,
                      what === options[0] ? reg.patch : at.files.get(reg.path)!
                    );
                  break;
                }
                case "mark":
                  if (!row || r.busy || r.stale) break;
                  r.data.examined = r.data.examined.includes(row.id)
                    ? r.data.examined.filter((x) => x !== row.id)
                    : [...r.data.examined, row.id];
                  r.save();
                  break;
                case "link": {
                  if (!row) break;
                  const l = await choose(
                    ctx,
                    "Related behaviors",
                    row.links,
                    (x) => `${r!.analysis.sections[x.to]?.title}: ${x.why}`
                  );
                  if (l && r.rows[l.to]) {
                    c.section = r.rows[l.to].id;
                    c.scroll = 0;
                    c.detail = true;
                  }
                  break;
                }
                case "comment":
                  if (row) await compose(ctx, r, at, row);
                  break;
                case "threads":
                  await threads(ctx, r, notes, at, row);
                  break;
                case "send": {
                  if (pending || r.busy)
                    throw Error("Wait for the current analysis or batch.");
                  const drafts = r.data.comments.filter((n) => !n.batch);
                  if (!drafts.length) break;
                  if (
                    !(await ctx.ui.confirm(
                      `Send ${drafts.length} comment(s) to Pi?`,
                      drafts
                        .map((n) => `${n.kind} · ${n.title}: ${n.text}`)
                        .join("\n")
                    ))
                  )
                    break;
                  const edit = drafts.some((n) => n.kind === "Edit request");
                  const current = await capture(at.root, at.base);
                  if (
                    current.revision !== at.revision ||
                    (edit &&
                      drafts.some(
                        (n) =>
                          n.kind === "Edit request" &&
                          n.revision !== current.revision
                      ))
                  )
                    throw Error(
                      "Comparison or edit request is stale. Refresh and re-draft edits against current evidence."
                    );
                  const workRev =
                    edit && at.base
                      ? (await capture(at.root)).revision
                      : at.revision;
                  const b = freeze(r.data, ctx.sessionManager.getSessionId());
                  r.save();
                  pending = {
                    r,
                    id: b.id,
                    edit,
                    workRev,
                    active: false,
                  };
                  try {
                    pi.sendMessage(
                      {
                        customType: "pear-review",
                        content: batchPrompt(r.data, b.id),
                        display: true,
                        details: { batch: b.id },
                      },
                      { triggerTurn: true, deliverAs: "followUp" }
                    );
                  } catch (e) {
                    b.status = "interrupted";
                    pending = undefined;
                    r.save();
                    throw e;
                  }
                  break;
                }
              }
            } catch (e) {
              report(ctx, e);
              r.notice = String(e);
            }
          }
        }
      } catch (e) {
        report(ctx, e);
      } finally {
        viewing = false;
      }
    },
  });
}
