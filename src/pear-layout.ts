import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { clean, clip, ink, changeCounts, inv } from "./diff-pane.ts";
import { colors } from './themes.ts';
import { destination, type Note } from "./state.ts";
import type { Region } from "./git.ts";
import type { Section } from "./analysis.ts";

export function explanation(text: string, width: number, expanded: boolean) {
  const lines = wrapTextWithAnsi(
    clean(text).replace(/\s+/gu, " ").trim(),
    width,
  );
  if (expanded || lines.length <= 3) return lines;
  const marker = "… [z] more";
  const words = lines[2].trim().split(" ");
  while (words.length && visibleWidth(words.join(" ") + " " + marker) > width)
    words.pop();
  return [lines[0], lines[1], [...words, marker].join(" ")];
}

export function pearStatuses(
  rows: Section[],
  comments: Note[],
  resolved: string[],
) {
  const threads = new Map<string, Note[]>(),
    done = new Set(resolved);
  for (const n of comments) {
    const key = destination(n, rows);
    if (!key) continue;
    if (!threads.has(key)) threads.set(key, []);
    threads.get(key)!.push(n);
  }
  return rows.map((row) => {
    const notes = threads.get(row.id) ?? [];
    if (notes.some((n) => n.kind === "Question" && n.answer && n.unread)) return "✦";
    if (notes.length && notes.every((n) => done.has(n.thread))) return "✓";
    if (notes.some((n) => n.answer && !done.has(n.thread))) return "◐";
    return "●";
  });
}

export function answeredThreads(rows: Section[], comments: Note[]) {
  const groups = new Map<string, Set<string>>();
  for (const n of comments) {
    if (n.kind !== "Question" || !n.answer) continue;
    const id = destination(n, rows);
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, new Set());
    groups.get(id)!.add(n.thread);
  }
  return rows.map((row) => groups.get(row.id)?.size ?? 0);
}

const countCache = new WeakMap<Region[], Map<string, [number, number]>>();
export function pearCounts(ids: string[], regions: Region[]): [number, number] {
  let map = countCache.get(regions);
  if (!map) {
    map = new Map();
    for (const r of regions) {
      if (!r.context && !r.unsupported && /@@$/.test(r.label))
        map.set(r.id, [
          r.patch.match(/^\+/gm)?.length ?? 0,
          r.patch.match(/^-/gm)?.length ?? 0,
        ]);
    }
    countCache.set(regions, map);
  }
  let add = 0,
    del = 0;
  for (const id of ids) {
    const count = map.get(id);
    if (count) {
      add += count[0];
      del += count[1];
    }
  }
  return [add, del];
}
const monoBadge = (n: number) =>
  process.env.NO_COLOR !== undefined ? `✦${n}` : `\x1b[${colors ? '38;2;'+colors.status : '38;5;81'}m✦${n}\x1b[39m`;
// Caller reserves two cells for the list cursor. The status cannot be clipped by a long title.
export function pearLabel(
  title: string,
  index: number,
  status: string,
  width: number,
  counts?: [number, number],
  answered = 0,
  selected = false,
) {
  const badge = answered ? `${monoBadge(answered)} ` : "";
  const tail = (counts ? changeCounts(...counts) + " " : "") + badge + status;
  const label = clip(
    `${ink("┃", index)} ${index + 1}. ${clean(title)}`,
    width - visibleWidth(tail) - 1,
  );
  return (
    (selected ? inv(label) : label) +
    " ".repeat(Math.max(1, width - visibleWidth(label) - visibleWidth(tail))) +
    tail
  );
}
