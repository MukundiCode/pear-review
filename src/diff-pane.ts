import {
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { Region } from "./git.ts";
import { colors } from "./themes.ts";
import type { Section } from "./analysis.ts";

export const clean = (s: string) =>
  s.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, " ");
export const clip = (s: string, w: number) =>
  truncateToWidth(s, Math.max(1, w), "…");
const palette = (process.env.PEAR_COLORS || "81,215,141,114,209,153")
  .split(",")
  .map(Number)
  .filter((n) => Number.isInteger(n) && n >= 0 && n <= 255);
const mono = () => process.env.NO_COLOR !== undefined;
export const ink = (s: string, i: number) =>
  mono() || (!palette.length && !colors) || i < 0
    ? s
    : colors
      ? `\x1b[38;2;${colors.owners[i % colors.owners.length]}m${s}\x1b[39m`
      : `\x1b[38;5;${palette[i % palette.length]}m${s}\x1b[39m`;
// Reverse only the selected cells; SGR 27 restores their enclosing diff band's background.
export const inv = (s: string) => `\x1b[7m${s}\x1b[27m`;
const dim = (s: string) =>
  colors && !mono()
    ? `\x1b[38;2;${colors.muted}m${s}\x1b[39m`
    : `\x1b[2m${s}\x1b[22m`;

type FileInfo = {
  path: string;
  add: number;
  del: number;
  digits: number;
  total?: number;
  oldTotal?: number;
  deleted: boolean;
  closed?: boolean;
  indicator?: string;
};
export type DiffLine = {
  kind: "file" | "gap" | "hunk" | "code" | "note" | "fold" | "unchanged";
  text: string;
  number: string;
  before?: string;
  reg: Region;
  owner: number;
  file: FileInfo;
};

// The display includes structural rows, but only numbered code rows carry editable anchors.
// Keep the original patch text and signed preimage number intact for change requests.
export function diffLines(
  regions: Region[],
  rows: Section[],
  files?: Map<string, string>,
  expanded?: ReadonlySet<string>,
): DiffLine[] {
  const groups = new Map<string, Region[]>(),
    owners = new Map<string, number>();
  rows.forEach((r, i) => r.primary.forEach((id) => owners.set(id, i)));
  for (const r of regions) {
    if (!groups.has(r.path)) groups.set(r.path, []);
    groups.get(r.path)!.push(r);
  }
  const result: DiffLine[] = [],
    stats: FileInfo[] = [];
  for (const [path, regs] of groups) {
    const content = files?.get(path);
    const file: FileInfo = {
      path,
      add: 0,
      del: 0,
      digits: 3,
      oldTotal: regs[0].oldTotal,
      deleted: regs[0].label.startsWith("D "),
      total:
        content === undefined
          ? undefined
          : (content.match(/\n/g)?.length ?? 0) +
            Number(!!content && !content.endsWith("\n")),
    };
    stats.push(file);
    const push = (
      reg: Region,
      kind: DiffLine["kind"],
      text = "",
      number = "",
      before?: string,
    ) =>
      result.push({
        kind,
        text,
        number,
        before,
        reg,
        file,
        owner: owners.get(reg.id) ?? -1,
      });
    if (result.length) push(regs[0], "gap");
    push(regs[0], "file", path);
    let previousEnd: number | undefined, source: string[] | undefined;
    for (const reg of regs) {
      const m = /@@ -(\d+),\d+ \+(\d+),\d+ @@$/.exec(reg.label);
      if (!m) {
        push(
          reg,
          "note",
          reg.patch === reg.label ? reg.label : `${reg.label} · ${reg.patch}`,
        );
        continue;
      }
      let old = Number(m[1]),
        next = Number(m[2]);
      // Only whole-file mode has all hunks: never label omitted pears as unchanged.
      if (
        expanded &&
        previousEnd !== undefined &&
        next > previousEnd &&
        content !== undefined &&
        !file.deleted
      ) {
        push(
          reg,
          "fold",
          `${next - previousEnd} unchanged lines · [e] ${expanded.has(reg.id) ? "collapse" : "expand"}`,
        );
        if (expanded.has(reg.id)) {
          source ??= content.split("\n");
          for (let n = previousEnd; n < next; n++)
            push(
              reg,
              "unchanged",
              " " + (source[n - 1] ?? ""),
              String(n),
              String(old - (next - n)),
            );
        }
      }
      push(reg, "hunk", m[0]);
      for (const text of reg.patch.split("\n")) {
        if (![" ", "+", "-"].includes(text[0])) {
          push(reg, "note", text);
          continue;
        }
        const remove = text[0] === "-",
          add = text[0] === "+";
        const n = String(remove ? old : next);
        file.digits = Math.max(file.digits, n.length, String(old).length);
        push(
          reg,
          "code",
          text,
          (remove ? "−" : "") + n,
          add ? undefined : String(old),
        );
        if (remove) file.del++;
        else next++;
        if (add) file.add++;
        else old++;
      }
      previousEnd = next;
    }
  }
  // Keep the sign/cursor columns aligned even across files of different lengths.
  const digits = stats.reduce((n, f) => Math.max(n, f.digits), 3);
  for (const f of stats) f.digits = digits;
  return result;
}

const isChange = (line?: DiffLine) =>
  line?.kind === "code" &&
  (line.text.startsWith("+") || line.text.startsWith("-"));

// Git can merge several edits into one @@ hunk. Navigate contiguous +/- runs
// in display order, independent of how the diff is wrapped or paired on screen.
export function adjacentChange(
  lines: DiffLine[],
  pos: number,
  direction: -1 | 1,
): number | undefined {
  if (!lines[pos]) return;
  const changed = (i: number) => isChange(lines[i]);
  let i = pos;
  if (direction === 1) {
    while (changed(i)) i++; // Skip the entire current replacement, not just its '-' half.
    while (i < lines.length && !changed(i)) i++;
    return i < lines.length ? i : undefined;
  }
  while (changed(i)) i--;
  while (i >= 0 && !changed(i)) i--;
  if (i < 0) return;
  while (changed(i - 1)) i--;
  return i;
}

// Do not switch pears until the current pear's displayed changes are exhausted.
export function reviewJump(
  getLines: (pear: number) => DiffLine[],
  pear: number,
  count: number,
  pos: number,
  direction: -1 | 1,
  fileOnly: boolean,
) {
  const local = adjacentChange(getLines(pear), pos, direction);
  if (local !== undefined) return { pear, pos: local };
  if (fileOnly) return;
  for (let i = pear + direction; i >= 0 && i < count; i += direction) {
    const candidate = getLines(i);
    let first =
      direction === 1
        ? candidate.findIndex(isChange)
        : candidate.findLastIndex(isChange);
    if (first < 0) continue;
    while (first > 0 && isChange(candidate[first - 1])) first--;
    return { pear: i, pos: first };
  }
}

function change(s: string, add: boolean) {
  if (mono()) return `\x1b[${add ? "1" : "2"}m${s}\x1b[22m`;
  const color =
    (add ? colors?.addedText : colors?.deletedText) ??
    (add ? "174;211;181" : "227;178;184");
  return `\x1b[38;2;${color}m${s}\x1b[39m`;
}
export function changeCounts(added: number, deleted: number) {
  return `${change("+" + added, true)} ${change("−" + deleted, false)}`;
}
function banner(
  f: FileInfo,
  width: number,
  sticky: boolean,
  at?: DiffLine,
  cursor = false,
) {
  const prefix = sticky
      ? "↳ "
      : (cursor ? "▶" : "") +
        (f.closed === undefined ? "━━ " : f.closed ? "▸ " : "▾ ") +
        (f.indicator || ""),
    count = changeCounts(f.add, f.del);
  const num = at?.number.replace(/^−/, "");
  const old = at?.number.startsWith("−");
  const total = old
    ? (f.oldTotal ?? (f.deleted ? f.total : undefined))
    : f.total;
  const where = num
    ? ` · ${old ? "old " : ""}line ${num}${total === undefined ? "" : "/" + total}`
    : "";
  const space = Math.max(1, width - visibleWidth(prefix + count + where) - 2);
  const path = clean(f.path),
    base = path.split("/").at(-1) || path;
  const name =
    visibleWidth(path) <= space
      ? path
      : clip(base !== path ? "…/" + base : base, space);
  const suffix = count + where;
  const text = clip(
    prefix +
      name +
      " ".repeat(Math.max(2, width - visibleWidth(prefix + name + suffix))) +
      suffix,
    width,
  );
  const bar = text + " ".repeat(Math.max(0, width - visibleWidth(text)));
  return mono()
    ? inv(clip(bar, width))
    : `\x1b[${sticky ? "" : "1;"}48;2;${colors?.panel ?? "28;32;40"};38;2;${colors?.text ?? "244;244;245"}m${clip(bar, width)}\x1b[0m`;
}
export type DiffScroll = {
  top?: number;
  layout?: ReturnType<typeof projection>;
  centerNext?: boolean;
};

export type InlineComposer = {
  label: string;
  text: string;
  caret: number;
  ask: boolean;
  // A submitted Ask can stay attached to its source row after focus returns to the diff.
  pinned?: { pos: number; continuation: number };
  folded?: boolean;
  wholePear?: { summary: string; focused: boolean };
  answered?: boolean;
  chat?: {
    messages: string[];
    offset: number;
    onWindow?: (offset: number, visible: Set<number>, page: number) => void;
  };
};

function composerRows(editor: InlineComposer, width: number, height: number) {
  const inner = width - 4;
  const rule = (label: string) => {
    const s = clip(label, width - 2);
    return s + "─".repeat(Math.max(0, width - 2 - visibleWidth(s)));
  };
  const edge = (s: string) =>
    mono()
      ? s
      : `\x1b[${colors ? "38;2;" + colors.border : "38;5;110"}m${s}\x1b[39m`;
  const { rows, caretRow } = inputRows(editor, inner);
  const limit = Math.min(5, Math.max(1, height - 2));
  const start = Math.max(0, caretRow - limit + 1);
  return [
    edge("╭" + rule(" " + clean(editor.label) + " ") + "╮"),
    ...rows
      .slice(start, start + limit)
      .map((s) => edge("│") + " " + pad(s, inner) + " " + edge("│")),
    edge("╰" + rule(" ^S save · Esc cancel ") + "╯"),
  ];
}

function inputRows(editor: InlineComposer, inner: number) {
  // Use a private control marker only after sanitizing user input, so it cannot
  // be confused with a cursor-like glyph the reviewer actually typed.
  const safe = (s: string) => s.split("\n").map(clean).join("\n");
  const before = safe(editor.text.slice(0, editor.caret)),
    after = safe(editor.text.slice(editor.caret));
  const rows: string[] = [];
  let current = "",
    used = 0,
    caretRow = 0;
  for (const { segment } of graphemes.segment(before + "\x01" + after)) {
    if (segment === "\n") {
      rows.push(current);
      current = "";
      used = 0;
      continue;
    }
    const caret = segment === "\x01",
      size = caret ? 1 : visibleWidth(segment);
    if (used + size > inner) {
      rows.push(current);
      current = "";
      used = 0;
    }
    if (caret) caretRow = rows.length;
    current += caret
      ? editor.pinned || editor.wholePear?.focused === false
        ? ""
        : inv(" ")
      : segment;
    used += size;
  }
  rows.push(current);
  return { rows, caretRow };
}

const fg = (s: string, color: number) =>
  mono()
    ? s
    : `\x1b[${colors ? "38;2;" + (color === 81 ? colors.accent : colors.text) : "38;5;" + color}m${s}\x1b[39m`;
const bands = {
  heading: ["selection", "24;34;42"],
  input: ["input", "16;21;27"],
  question: ["panel", "34;44;54"],
  answer: ["card", "27;35;44"],
  footer: ["input", "18;24;30"],
  alignment: ["panel", "18;22;28"],
} as const;
const shade = (s: string, role: keyof typeof bands) => {
  if (mono()) return s;
  const [field, fallback] = bands[role],
    bg = colors?.[field] ?? fallback;
  // Inherit may run in a light terminal; always pair fixed dark card bands with readable text.
  const fg = `\x1b[38;2;${colors?.text ?? "222;226;230"}m`;
  return (
    `\x1b[48;2;${bg}m` + fg + s.replaceAll("\x1b[39m", fg) + "\x1b[39m\x1b[49m"
  );
};
// Parse only inline code and strong emphasis. Code is opaque to Markdown.
function answerStyles(text: string): string {
  const code = (s: string) =>
    s.replace(/`([^`]+)`/g, (_, body: string) => fg(body, 222));
  return text.replace(
    /`([^`]+)`|\*\*((?:`[^`]+`|[^*`]|\*(?!\*))+?)\*\*/g,
    (_, literal: string | undefined, strong: string) =>
      literal !== undefined
        ? fg(literal, 222)
        : `\x1b[1m${code(strong)}\x1b[22m`,
  );
}
export function askCard(
  e: InlineComposer,
  w: number,
  h: number,
  ref = "",
  aligned = "",
) {
  // Budget terminal cells, not code units: accent + inner left/right padding.
  const inner = w - 3;
  const band = (s: string, bg: keyof typeof bands) =>
    shade(fg("▎", 81) + " " + pad(clip(s, inner), inner) + " ", bg);
  const justify = (s: string, hint: string) =>
    pad(clip(s, inner - visibleWidth(hint) - 1), inner - visibleWidth(hint)) +
    dim(hint);
  if (e.folded)
    return [
      band(
        justify(
          e.wholePear
            ? `✦ Ask this pear · ${clean(e.wholePear.summary)}`
            : `✦ ${e.answered ? "Pi answered" : e.chat ? "Ask thread" : "Ask draft"} ${aligned}`,
          e.wholePear ? "[z] expand" : "[z]",
        ),
        "heading",
      ),
    ];
  const hint = inner >= 36 ? "[z] fold [Esc]" : "[z]";
  const header = band(
    justify(
      fg(
        e.wholePear
          ? "✦ Ask this pear · whole group · read-only"
          : `✦ ASK · ${ref} · read-only`,
        81,
      ),
      hint,
    ),
    "heading",
  );
  const inactive = e.pinned || e.wholePear?.focused === false;
  const send = inactive
    ? "? reply"
    : inner >= 30
      ? "^S send · Esc"
      : "^S · Esc";
  const inputWidth = Math.max(2, inner - 3 - visibleWidth(send));
  const { rows, caretRow } = inputRows(e, inputWidth);
  const limit = Math.min(4, Math.max(1, h - (e.chat ? 3 : 1)), rows.length);
  const first = Math.max(0, caretRow - limit + 1);
  const input = rows.slice(first, first + limit).map((s, i) => {
    const value = !e.text
      ? (inactive ? " " : inv(" ")) +
        dim(clip(e.chat ? "Follow-up…" : "Ask…", inputWidth - 1))
      : s;
    const text = (i ? "  " : fg("> ", 81)) + value;
    return band(i === 0 ? justify(text, send) : text, "input");
  });
  const chat = e.chat;
  const log = (chat?.messages || []).flatMap((msg, id) => {
    const question = msg.startsWith("You: ");
    const lines = msg
      .replace(/\r\n?/g, "\n")
      .replace(/\n(?:[ \t]*\n)+/g, "\n\n")
      .split("\n");
    return lines.flatMap((line) => {
      const safe = clean(line);
      const styled = question ? safe : answerStyles(safe);
      return wrapTextWithAnsi(styled, inner).map((text) => ({
        text,
        id,
        question,
      }));
    });
  });
  const room = Math.max(0, h - 1 - input.length);
  const indicator = e.wholePear && room > 1 && log.length > Math.min(7, room);
  const capacity = Math.min(e.wholePear ? 7 : 12, room - Number(!!indicator));
  const max = Math.max(0, log.length - capacity);
  // Line threads scroll back from the tail. Whole-pear answers open at the
  // latest question, so reading continues downward even for a long reply.
  const requested = chat?.offset ?? 0;
  const offset = Math.min(
    max,
    requested < 0 && chat
      ? Math.max(
          0,
          log.findIndex((item) => item.id === chat.messages.length - 2),
        )
      : requested,
  );
  const start = e.wholePear ? offset : max - offset;
  const shown = log.slice(start, start + capacity);
  chat?.onWindow?.(offset, new Set(shown.map((item) => item.id)), capacity);
  return [
    header,
    ...shown.map((row) =>
      band(
        fg(row.text, row.question ? 255 : 253),
        row.question ? "question" : "answer",
      ),
    ),
    ...(indicator
      ? [
          band(
            dim(
              `↕ lines ${start + 1}–${start + shown.length} of ${log.length} · < > scroll`,
            ),
            "footer",
          ),
        ]
      : []),
    ...input,
  ].slice(0, h);
}

export function diffViewport(
  lines: DiffLine[],
  width: number,
  height: number,
  pos: number,
  mark: number,
  active: number,
  focused: boolean,
  side = false,
  continuation = 0,
  scroll?: DiffScroll,
  editor?: InlineComposer,
  fileHit?: (screenRow: number, path: string) => void,
): string[] {
  if (!lines.length || height < 1) return [];
  const layout = projection(lines, width, side),
    here = layout.anchor(pos, continuation);
  const editorPos = editor?.pinned?.pos ?? pos;
  const boxAt = editor?.pinned
    ? layout.anchor(editorPos, editor.pinned.continuation)
    : here;
  const anchor = layout.rows[boxAt];
  const rightBox = layout.side && anchor.b?.i === editorPos;
  const boxWidth =
    layout.side && anchor.part === "code"
      ? rightBox
        ? layout.right
        : layout.left
      : width;
  const inset = boxWidth < width && rightBox ? layout.left + 1 : 0;
  const line = lines[editorPos];
  const before =
    layout.side && anchor.part === "code"
      ? !rightBox
      : line.number.startsWith("−");
  const n = (before ? line.before : undefined) || line.number.replace(/^−/, "");
  const aligned = n ? `${before ? "Before" : "After"} :${n}` : "pear";
  const box = !editor
    ? []
    : !editor.ask
      ? composerRows(editor, boxWidth, Math.max(3, height - 2)).map(
          (s) => " ".repeat(inset) + s,
        )
      : askCard(
          editor,
          boxWidth,
          Math.max(3, height - 1),
          n ? (before ? "L" : "R") + n : "pear",
          aligned,
        ).map((s, i, card) => {
          if (boxWidth === width) return s;
          const other = width - boxWidth - 1;
          const cue =
            i === Math.floor(card.length / 2)
              ? clip(`(aligned to ${aligned})`, other)
              : "";
          const filler = shade(
            pad(
              " ".repeat(Math.floor((other - visibleWidth(cue)) / 2)) +
                dim(cue),
              other,
            ),
            "alignment",
          );
          return rightBox ? filler + dim("│") + s : s + dim("│") + filler;
        });
  // Reserve space for the editor before scrolling, keeping the anchor visible even at EOF.
  const reserveBox = boxAt <= here && here - boxAt < height;
  const codeHeight = Math.max(1, height - (reserveBox ? box.length : 0));
  let start = Math.max(0, here - codeHeight + 1);
  if (scroll) {
    if (scroll.centerNext) {
      // Center the first changed *screen row*, even if the patch is wrapped or paired.
      // Allow trailing blank space at EOF rather than pinning the last change to the bottom.
      start = Math.max(0, here - Math.floor(codeHeight / 2));
    } else if (scroll.layout === layout && scroll.top !== undefined) {
      const margin = Math.min(2, Math.floor((codeHeight - 1) / 2));
      start = Math.max(
        0,
        here - codeHeight + 1 + margin,
        Math.min(scroll.top, here - margin),
      );
    }
    scroll.layout = layout;
    scroll.top = start;
    scroll.centerNext = false;
  }
  const body: string[] = [];
  const top = layout.rows[start];
  if (
    start !== here &&
    (!editor || start !== boxAt) &&
    ((height > 1 &&
      start > layout.anchor(top.index, 0) &&
      top.part === "rule") ||
      (height > 1 &&
        start > 0 &&
        (top.part === "code" ||
          (top.part === "label" &&
            !["file", "gap"].includes(lines[top.index].kind)))))
  ) {
    const l = lines[top.index];
    body.push(
      banner(
        l.file,
        width,
        true,
        lines[pos].file === l.file && lines[pos].number ? lines[pos] : l,
      ),
    );
    start++;
  }
  // Emphasize the navigated change as a unit, including both sides of a replacement.
  let blockStart = pos,
    blockEnd = pos;
  if (focused && isChange(lines[pos])) {
    while (isChange(lines[blockStart - 1])) blockStart--;
    while (isChange(lines[blockEnd + 1])) blockEnd++;
  }
  const cell = (
    c: Cell | undefined,
    w: number,
    left: boolean,
    selected: boolean,
  ) => {
    if (!c) return " ".repeat(w);
    const l = lines[c.i],
      sign = l.text[0],
      changed = sign === "+" || sign === "-",
      cur = focused && selected && pos === c.i;
    const sel =
      focused &&
      mark >= 0 &&
      c.i >= Math.min(pos, mark) &&
      c.i <= Math.max(pos, mark);
    const digits = (
      c.k ? "↪" : left && l.before ? l.before : l.number.replace(/^−/, "")
    ).padStart(l.file.digits);
    const bar =
      l.kind === "unchanged"
        ? " "
        : ink(l.owner === active ? "┃" : "│", l.owner);
    const stripe = changed ? change("▎", sign === "+") : " ";
    const code = (c.k ? " " : sign === "-" ? "−" : sign) + " " + c.code;
    const text =
      bar +
      stripe +
      (numbers ? (cur || sel ? inv(digits) : dim(digits)) : "") +
      (cur ? "▶" : sel ? "▏" : " ") +
      (changed ? change(code, sign === "+") : code);
    const full = pad(text, w);
    if (!changed || mono()) return full;
    const highlighted =
      sel || (focused && c.i >= blockStart && c.i <= blockEnd);
    const bg =
      sign === "+"
        ? highlighted
          ? "54;76;60"
          : "41;55;46"
        : highlighted
          ? "79;54;62"
          : "59;44;50";
    return `\x1b[48;2;${colors ? (sign === "+" ? (highlighted ? colors.focusAdd : colors.add) : highlighted ? colors.focusDel : colors.del) : bg}m${full}\x1b[49m`;
  };
  for (let i = start; i < layout.rows.length && body.length < height; i++) {
    const v = layout.rows[i],
      l = lines[v.index],
      cur = focused && i === here;
    if (v.part === "rule") {
      const lower = layout.side && i > layout.anchor(v.index, 0);
      body.push(
        dim(
          lower
            ? "─ Before " +
                "─".repeat(layout.left - 9) +
                "┼─ After " +
                "─".repeat(layout.right - 8)
            : "─".repeat(width),
        ),
      );
    } else if (v.part === "code")
      body.push(
        layout.side
          ? cell(v.a, layout.left, true, cur && v.a?.i !== v.b?.i) +
              dim("│") +
              cell(v.b, layout.right, false, cur)
          : cell(v.a, width, false, cur),
      );
    else if (l.kind === "file") {
      fileHit?.(body.length, l.file.path);
      body.push(banner(l.file, width, false, undefined, cur));
    } else
      body.push(
        clip(
          (cur ? "▶" : " ") + (l.kind === "gap" ? "" : dim(clean(l.text))),
          width,
        ),
      );
    if (i === boxAt && box.length)
      body.push(...box.slice(0, height - body.length));
  }
  return body;
}

function pad(s: string, width: number) {
  return s + " ".repeat(Math.max(0, width - visibleWidth(s)));
}
export function headerShade(s: string, width: number) {
  const text = pad(clip(s, width), width);
  return mono()
    ? text
    : `\x1b[48;2;${colors?.panel ?? "30;34;40"};38;2;${colors?.text ?? "223;225;228"}m${text}\x1b[0m`;
}

type Cell = { i: number; k: number; code: string };
type Visual = {
  index: number;
  part: "rule" | "label" | "code";
  a?: Cell;
  b?: Cell;
};
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function chunks(s: string, w: number) {
  if (!wrapping) return [clip(s, w)];
  if (visibleWidth(s) <= w) return [s];
  const out: string[] = [];
  if (/^[ -~]*$/.test(s)) {
    for (let i = 0; i < s.length; i += w) out.push(s.slice(i, i + w));
    return out;
  }
  let part = "",
    used = 0;
  for (const { segment } of graphemes.segment(s)) {
    const size = visibleWidth(segment);
    if (used && used + size > w) {
      out.push(part);
      part = "";
      used = 0;
    }
    part += segment;
    used += size;
  }
  out.push(part);
  return out;
}
// Project physical screen rows onto original patch indices. Resizing or switching layouts
// never mutates the logical line/range used by draft(), full-file return or the Pi prompt.
function buildProjection(lines: DiffLine[], width: number, side: boolean) {
  const rows: Visual[] = [],
    at: number[] = [],
    length: number[] = [];
  const left = side ? Math.floor((width - 1) / 2) : width,
    right = width - left - 1;
  const cells = (i: number | undefined, w: number) => {
    if (i === undefined) return [];
    const line = lines[i];
    const parts = chunks(
      clean(line.text.slice(1).replace(/\t/g, "    ")),
      Math.max(2, w - (numbers ? line.file.digits : 0) - 5),
    );
    at[i] = rows.length;
    length[i] = parts.length;
    return parts.map((code, k) => ({ i, k, code }));
  };
  const emit = (a?: number, b?: number) => {
    const aa = cells(a, left),
      bb = cells(b, right);
    for (let k = 0; k < Math.max(aa.length, bb.length); k++)
      rows.push({
        part: "code",
        index: (aa[k] ?? bb[k]).i,
        a: aa[k],
        b: bb[k],
      });
  };
  for (let i = 0; i < lines.length; ) {
    const l = lines[i];
    if (l.kind !== "code" && l.kind !== "unchanged") {
      if (l.kind === "file" && !l.file.closed)
        rows.push({ index: i, part: "rule" });
      at[i] = rows.length;
      length[i] = 1;
      rows.push({ index: i, part: "label" });
      if (l.kind === "file" && !l.file.closed)
        rows.push({ index: i, part: "rule" });
      i++;
      continue;
    }
    if (!side) {
      emit(i++);
      continue;
    }
    if (l.text[0] === " ") {
      emit(i, i);
      i++;
      continue;
    }
    const removed: number[] = [],
      added: number[] = [];
    while (
      i < lines.length &&
      lines[i].reg === l.reg &&
      lines[i].kind === "code" &&
      lines[i].text[0] === "-"
    )
      removed.push(i++);
    while (
      i < lines.length &&
      lines[i].reg === l.reg &&
      lines[i].kind === "code" &&
      lines[i].text[0] === "+"
    )
      added.push(i++);
    for (let k = 0; k < Math.max(removed.length, added.length); k++)
      emit(removed[k], added[k]);
  }
  const anchor = (pos: number, k: number) =>
    (at[pos] ?? 0) + Math.min(k, (length[pos] ?? 1) - 1);
  function move(pos: number, k: number, delta: number, horizontal = 0) {
    let y = anchor(pos, k),
      old = rows[y];
    if (!old) return { pos, k: 0 };
    const preferLeft = horizontal
      ? horizontal < 0
      : old.a?.i === pos && old.b?.i !== pos;
    if (!horizontal) {
      y = Math.min(rows.length - 1, Math.max(0, y + delta));
      while (rows[y]?.part === "rule") {
        const next = y + Math.sign(delta);
        if (!rows[next]) {
          y = at[rows[y].index];
          break;
        }
        y = next;
      }
    }
    const v = rows[y];
    if (!v) return { pos, k };
    const c = preferLeft ? (v.a ?? v.b) : (v.b ?? v.a);
    return { pos: c?.i ?? v.index, k: c?.k ?? 0 };
  }
  return { rows, anchor, left, right, side, move };
}
let wrapping = true,
  numbers = true;
export function displayOptions(wrap: boolean, lineNumbers: boolean) {
  if (wrapping !== wrap || numbers !== lineNumbers) layouts = new WeakMap();
  wrapping = wrap;
  numbers = lineNumbers;
}
let layouts = new WeakMap<
  DiffLine[],
  { width: number; value: ReturnType<typeof buildProjection> }
>();
export function projection(lines: DiffLine[], width: number, split: boolean) {
  const side = split && width >= 48;
  let cache = layouts.get(lines);
  if (!cache || cache.width !== width || cache.value.side !== side) {
    cache = { width, value: buildProjection(lines, width, side) };
    layouts.set(lines, cache);
  }
  return cache.value;
}
