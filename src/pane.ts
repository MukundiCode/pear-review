#!/usr/bin/env node
import { emitKeypressEvents, type Key } from "node:readline";
import {
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { branches, capture } from "./git.ts";
import { request } from "./wire.ts";
import { PaneReview, diffLines } from "./pane-review.ts";
import { destination, type Note } from "./state.ts";

const out = process.stdout,
  input = process.stdin;
// No code, path, comment, or model output may supply terminal control sequences.
const clean = (s: string) =>
  s.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ");
const clip = (s: string, w: number) => truncateToWidth(s, Math.max(1, w), "…");
const palette = (process.env.PEAR_COLORS || "81,215,141,114,209,153")
  .split(",")
  .map(Number)
  .filter((n) => Number.isInteger(n) && n >= 0 && n <= 255);
const ink = (s: string, i: number) =>
  process.env.NO_COLOR !== undefined || !palette.length || i < 0
    ? s
    : `\x1b[38;5;${palette[i % palette.length]}m${s}\x1b[39m`;
const inv = (s: string) => `\x1b[7m${s}\x1b[27m`;

async function run(path: string) {
  const { cwd, session } = await request(path, { kind: "hello" });
  const load = async (base: string) =>
    new PaneReview(await capture(cwd, base), session, (m) => request(path, m));
  let r = await load(""),
    idx = 0,
    pos = 0,
    detail = false,
    file = "",
    back = 0,
    mark = -1,
    busy = "",
    notice = "",
    ended = false;
  let scroll = 0;
  let mode: "review" | "input" | "drafts" | "discussion" | "bases" = "review",
    entry = "",
    ask = false,
    target: Note["target"],
    menu = 0,
    refs: string[] = [],
    chosen = new Set<string>();
  let composing: ReturnType<typeof row>;
  const row = () => r.rows[idx];
  const drafts = () =>
    r.data.comments.filter((n) => n.kind === "Edit request" && !n.batch);
  let history = false;
  const notes = () =>
    history
      ? r.data.comments
      : r.data.comments.filter((n) => destination(n, r.rows) === row()?.id);
  let lineCache:
    | {
        rows: typeof r.rows;
        idx: number;
        file: string;
        lines: ReturnType<typeof diffLines>;
      }
    | undefined;
  const lines = () => {
    const rows = r.rows;
    if (
      !lineCache ||
      lineCache.rows !== rows ||
      lineCache.idx !== idx ||
      lineCache.file !== file
    ) {
      const primary = new Set(rows[idx]?.primary);
      lineCache = {
        rows,
        idx,
        file,
        lines: diffLines(
          r.snap.regions.filter((g) =>
            file ? g.path === file && !g.context : primary.has(g.id),
          ),
          rows,
        ),
      };
    }
    return lineCache.lines;
  };
  const clamp = (n: number, count: number) =>
    Math.max(0, Math.min(n, count - 1));
  const wide = () => out.columns >= 90;
  const list = (items: string[], height: number, sel: number) => {
    const start = Math.max(0, sel - height + 1);
    return items
      .slice(start, start + height)
      .map((x, i) => (i + start === sel ? inv("› " + x) : "  " + x));
  };
  function render() {
    if (ended) return;
    const w = Math.max(20, out.columns || 80),
      h = Math.max(5, (out.rows || 24) - 3),
      split = wide() && !file ? Math.min(34, Math.floor(w * 0.3)) : 0;
    const wrap = (s: string, width = w) => wrapTextWithAnsi(clean(s), width);
    let body: string[] = [],
      help = "",
      title = "PEAR  " + clean(r.snap.comparison);
    if (mode === "input") {
      title = ask
        ? "ASK · " + clean(composing?.title || "")
        : "DRAFT CHANGE · " +
          clean(
            target
              ? `${target.path}:${target.start}–${target.end}`
              : composing?.title || "",
          );
      body = wrap(entry + "▏").slice(-h);
      help = ask
        ? "Enter ask Pi   Esc cancel"
        : "Enter save draft   Esc cancel";
    } else if (mode === "drafts") {
      title = "APPLY · select requests for Pi";
      body = list(
        drafts().map(
          (n) =>
            `${chosen.has(n.id) ? "[x]" : "[ ]"} ${clean(n.target?.path || n.title)}: ${clean(n.text)}`,
        ),
        Math.max(1, h - 4),
        menu,
      );
      const n = drafts()[menu];
      if (n) body.push("", ...wrap(n.text).slice(0, 3));
      help =
        "Space select   Enter apply checked   d discard highlighted   Esc back";
    } else if (mode === "discussion") {
      title = history
        ? "ALL DISCUSSION"
        : "DISCUSSION · " + clean(row()?.title || "");
      const ns = notes();
      menu = clamp(menu, ns.length);
      const n = ns[menu];
      const content = n
        ? [
            ...wrap(
              `${menu + 1}/${ns.length} · ${n.title} · ${n.revision.slice(0, 8)}`,
            ),
            ...wrap(
              `${r.data.resolved.includes(n.thread) ? "Resolved · " : ""}${n.kind}: ${n.text}`,
            ),
            "",
            ...wrap(
              n.answer ||
                (n.batch
                  ? `Batch ${r.data.batches.find((b) => b.id === n.batch)?.status}`
                  : "Not sent"),
            ),
          ]
        : ["No discussion here."];
      scroll = clamp(scroll, Math.max(1, content.length - h + 1));
      body = content.slice(scroll, scroll + h);
      help = "j/k scroll   [/] thread   x resolve   T all threads   Esc back";
    } else if (mode === "bases") {
      title = "COMPARISON";
      body = list(
        refs.map((x) => clean(x || "Working tree")),
        h,
        menu,
      );
      help = "j/k choose   Enter open   Esc back";
    } else {
      idx = clamp(idx, r.rows.length);
      const p = row(),
        ls = lines();
      pos = clamp(pos, ls.length);
      const names = r.rows.map(
        (s, i) => `${ink("┃", i)} ${i + 1}. ${clean(s.title)}`,
      );
      const left = list(names, h, idx);
      const width = w - (split ? split + 3 : 0);
      if (file) {
        const owner = ls[pos]?.owner ?? -1;
        title = `FILE DIFF · ${clean(file)} · ${ink("┃", owner)} ${clean(r.rows[owner]?.title || "Unassigned")}`;
      }
      const header = file
        ? []
        : [
            ...wrap(p?.title || "No pears", width),
            ...wrap(
              [p?.before, p?.after, p?.rationale].filter(Boolean).join(" → ") ||
                r.analysis.summary ||
                "Inspecting this comparison…",
              width,
            ),
          ].slice(0, Math.max(2, Math.floor(h / 3)));
      const count = Math.max(1, h - header.length),
        start = Math.max(0, pos - count + 1);
      const right = [
        ...header,
        ...ls.slice(start, start + count).map((l, i) => {
          const n = start + i,
            selected =
              detail &&
              (n === pos ||
                (mark >= 0 &&
                  n >= Math.min(pos, mark) &&
                  n <= Math.max(pos, mark)));
          const code = clean(l.text);
          const bar = ink(l.owner === idx ? "┃" : "│", l.owner);
          const text = `${String(l.number).padStart(4)} ${code}`;
          return (
            bar +
            (selected ? inv(clip(text, width - 1)) : clip(text, width - 1))
          );
        }),
      ];
      if (file || (!split && detail)) body = right;
      else if (!split) body = left;
      else
        body = Array.from({ length: h }, (_, i) => {
          const a = clip(left[i] || "", split);
          return (
            a +
            " ".repeat(Math.max(0, split - visibleWidth(a))) +
            " │ " +
            (right[i] || "")
          );
        });
      help = detail
        ? "j/k lines  v range  c change  f file  ? ask  t replies  Esc back"
        : "j/k pears  Enter diff  ? ask  c change  A apply  t replies  b base  r refresh  q quit";
    }
    const status = clean(
      busy || notice || `${r.rows.length} pears · ${drafts().length} drafts`,
    );
    out.write(
      "\x1b[H" +
        [
          inv(clip(title, w)),
          ...Array.from({ length: h }, (_, i) => clip(body[i] || "", w)),
          clip(status, w),
          clip(help, w),
        ]
          .map((x) => x + "\x1b[K")
          .join("\r\n"),
    );
  }
  async function task(label: string, fn: () => Promise<void>) {
    if (busy) {
      notice = "Wait for the current Pi request.";
      return;
    }
    busy = label;
    render();
    try {
      await fn();
    } catch (e) {
      notice = String(e);
    } finally {
      busy = "";
      render();
    }
  }
  function reset() {
    idx = pos = 0;
    file = "";
    mark = -1;
    detail = false;
    mode = "review";
  }
  function close() {
    if (ended) return;
    ended = true;
    input.setRawMode(false);
    out.write("\x1b[0m\x1b[?25h\x1b[?1049l");
    process.exit(0);
  }
  input.setRawMode(true);
  input.resume();
  emitKeypressEvents(input);
  out.write("\x1b[?1049h\x1b[?25l");
  process.once("SIGTERM", close);
  process.once("SIGHUP", close);
  process.once("SIGINT", close);
  process.on("exit", () => {
    if (!ended) {
      input.setRawMode(false);
      out.write("\x1b[0m\x1b[?25h\x1b[?1049l");
    }
  });
  out.on("resize", render);
  input.on("keypress", (ch: string, key: Key) => {
    try {
      if (key.ctrl && key.name === "c") return close();
      const esc = key.name === "escape",
        enter = key.name === "return",
        down = key.name === "down" || ch === "j",
        up = key.name === "up" || ch === "k";
      if (mode === "input") {
        if (esc) mode = "review";
        else if (enter && entry.trim() && composing) {
          const n = r.add(composing, entry.trim(), !ask, target);
          mode = "review";
          mark = -1;
          if (ask)
            void task("Pi is answering · browse while waiting", async () => {
              await r.submit([n], false);
              notice = `Reply on ${n.title} · t to read`;
            });
          else notice = "Draft saved · A to preview and apply";
        } else if (key.name === "backspace")
          entry = Array.from(entry).slice(0, -1).join("");
        else if (ch && !key.ctrl && !key.meta && entry.length < 6000)
          entry += clean(ch);
      } else if (mode === "drafts") {
        const ds = drafts(),
          n = ds[menu];
        if (esc) mode = "review";
        else if (up || down) menu = clamp(menu + (down ? 1 : -1), ds.length);
        else if (ch === " " && n) {
          if (chosen.has(n.id)) chosen.delete(n.id);
          else chosen.add(n.id);
        } else if (ch === "d" && n) {
          r.data.comments = r.data.comments.filter((x) => x !== n);
          r.store.save();
          menu = clamp(menu, ds.length - 1);
        } else if (enter && ds.some((n) => chosen.has(n.id))) {
          mode = "review";
          void task(
            "Pi is applying requests · browse while waiting",
            async () => {
              const send = ds.filter((n) => chosen.has(n.id));
              await r.submit(send, true);
              notice = r.snap.base
                ? "Addressed · b → Working tree to inspect fixes"
                : "Addressed · t to review reply";
              await r.refresh();
            },
          );
        }
      } else if (mode === "discussion") {
        if (esc) mode = "review";
        else if (up || down) scroll += down ? 1 : -1;
        else if (ch === "[" || ch === "]") {
          menu += ch === "]" ? 1 : -1;
          scroll = 0;
        } else if (ch === "T") {
          history = !history;
          menu = scroll = 0;
        } else if (ch === "x") {
          const n = notes()[menu];
          if (n?.answer) {
            r.data.resolved = r.data.resolved.includes(n.thread)
              ? r.data.resolved.filter((x) => x !== n.thread)
              : [...r.data.resolved, n.thread];
            r.store.save();
          }
        }
      } else if (mode === "bases") {
        if (esc) mode = "review";
        else if (up || down) menu = clamp(menu + (down ? 1 : -1), refs.length);
        else if (enter) {
          const base = refs[menu];
          mode = "review";
          void task("Opening comparison…", async () => {
            r = await load(base);
            reset();
            await r.refresh();
          });
        }
      } else if (ch === "q") close();
      else if (esc && file) {
        file = "";
        pos = back;
        mark = -1;
      } else if (esc || key.name === "tab" || enter) {
        detail = esc ? false : !detail;
        mark = -1;
        if (!detail) file = "";
      } else if (
        up ||
        down ||
        key.name === "pagedown" ||
        key.name === "pageup"
      ) {
        const d = down ? 1 : up ? -1 : key.name === "pagedown" ? 12 : -12;
        if (detail) pos = clamp(pos + d, lines().length);
        else {
          idx = clamp(idx + d, r.rows.length);
          pos = 0;
        }
      } else if (ch === "v" && detail) {
        mark = mark === pos ? -1 : pos;
      } else if (ch === "f" && detail && !file) {
        const sel = lines()[pos];
        if (sel) {
          file = sel.reg.path;
          back = pos;
          pos = Math.max(
            0,
            lines().findIndex(
              (l) =>
                l.reg.id === sel.reg.id &&
                l.number === sel.number &&
                l.text === sel.text,
            ),
          );
          mark = -1;
        }
      } else if ((ch === "?" || ch === "c") && row() && !busy) {
        ask = ch === "?";
        entry = "";
        target = undefined;
        composing = row();
        if (!ask && detail) {
          const ls = lines(),
            sel = ls[pos];
          if (!sel?.number)
            throw Error(
              "Select a numbered diff line, or draft on the pear from the list.",
            );
          const s = ls.slice(
            Math.min(pos, mark < 0 ? pos : mark),
            Math.max(pos, mark) + 1,
          );
          if (s.some((l) => l.reg !== sel.reg || !l.number))
            throw Error("Select lines within one hunk.");
          composing = r.rows[sel.owner] || row();
          target = {
            path: sel.reg.path,
            region: sel.reg.id,
            start: s[0].number,
            end: s.at(-1)!.number,
            excerpt: s
              .map((l) => l.text)
              .join("\n")
              .slice(0, 8000),
          };
        }
        mode = "input";
      } else if (ch === "A" && !busy) {
        mode = "drafts";
        menu = 0;
        chosen = new Set(drafts().map((n) => n.id));
      } else if (ch === "t" || ch === "T") {
        mode = "discussion";
        history = ch === "T";
        menu = Math.max(0, notes().length - 1);
        scroll = 0;
      } else if (ch === "r" && !busy)
        void task("Grouping changes with Pi…", async () => {
          await r.refresh();
          notice = "Refreshed";
        });
      else if (ch === "b" && !busy)
        void task("Reading branches…", async () => {
          refs = ["", ...(await branches(cwd))];
          menu = 0;
          mode = "bases";
        });
      render();
    } catch (e) {
      notice = String(e);
      render();
    }
  });
  await task("Grouping changes with your Pi session…", () => r.refresh());
}
const path = process.argv[2] === "--connect" && process.argv[3];
if (!path || !input.isTTY || !out.isTTY) {
  console.log(
    "Launch /pear in Pi, then use the attach command in an interactive pane.",
  );
  process.exitCode = path ? 1 : 0;
} else
  run(path).catch((e) => {
    console.error(clean(String(e)));
    process.exitCode = 1;
  });
