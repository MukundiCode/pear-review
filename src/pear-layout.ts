import {
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { clean, ink, changeCounts, dim } from "./diff-pane.ts";
import { colors } from "./themes.ts";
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

export function threadIndex(rows: Section[], comments: Note[]) {
  const byPear = new Map<string | undefined, Map<string, Note[]>>();
  for (const n of comments) {
    const dest = destination(n, rows);
    if (!byPear.has(dest)) byPear.set(dest, new Map());
    const threads = byPear.get(dest)!;
    if (!threads.has(n.thread)) threads.set(n.thread, []);
    threads.get(n.thread)!.push(n);
  }
  return byPear;
}

export function pearActivity(
  rows: Section[],
  comments: Note[],
  resolved: string[],
) {
  const byPear = threadIndex(rows, comments),
    done = new Set(resolved);
  return rows.map(({ id }) => {
    const notes = [...(byPear.get(id)?.values() ?? [])].flat();
    return {
      status:
        notes.length && notes.every((n) => done.has(n.thread))
          ? "✓"
          : notes.some((n) => n.unread)
            ? "✦"
            : notes.some((n) => n.answer && !done.has(n.thread))
              ? "◐"
              : "●",
      answered: new Set(
        notes
          .filter((n) => n.kind === "Question" && n.answer)
          .map((n) => n.thread),
      ).size,
      drafts: notes.filter((n) => n.kind === "Edit request" && !n.batch).length,
    };
  });
}

const regionCache = new WeakMap<
  Region[],
  Map<string, { path: string; add: number; del: number }>
>();
export function pearStats(ids: string[], regions: Region[]) {
  let map = regionCache.get(regions);
  if (!map) {
    map = new Map();
    for (const r of regions) {
      const patch =
        !r.context && !r.unsupported && /@@$/.test(r.label) ? r.patch : "";
      map.set(r.id, {
        path: r.path,
        add: patch.match(/^\+/gm)?.length ?? 0,
        del: patch.match(/^-/gm)?.length ?? 0,
      });
    }
    regionCache.set(regions, map);
  }
  const paths = new Set<string>();
  let add = 0,
    del = 0;
  for (const id of ids) {
    const region = map.get(id);
    if (!region) continue;
    paths.add(region.path);
    add += region.add;
    del += region.del;
  }
  return { files: [...paths], add, del };
}

type Card = ReturnType<typeof pearStats> &
  ReturnType<typeof pearActivity>[number] & {
    title: string;
    index: number;
    selected: boolean;
  };
const fg = (text: string, code: string) =>
  process.env.NO_COLOR === undefined ? `\x1b[${code}m${text}\x1b[39m` : text;

export function pearCard(card: Card, width: number) {
  const { title, index, selected, files, add, del, answered, drafts, status } =
    card;
  const inner = Math.max(0, width - 2); // bar and gutter
  function aligned(left: string, right = "") {
    const tail = truncateToWidth(right, inner, "…");
    const room = inner - visibleWidth(tail);
    const gap = tail && room > 0 ? " " : "";
    return truncateToWidth(left, room - gap.length, "…", true) + gap + tail;
  }
  const meta =
    dim(`${files.length} file${files.length === 1 ? "" : "s"} · `) +
    changeCounts(add, del);
  const cyan = colors ? `38;2;${colors.status}` : "38;5;81";
  const answers = answered ? `✦${answered}` : "";
  const draft = drafts
    ? fg(`${drafts} draft${drafts === 1 ? "" : "s"}`, "38;5;215")
    : "";
  let badge =
    [
      answers &&
        fg(
          answers + (drafts ? "" : answered === 1 ? " answer" : " answers"),
          cyan,
        ),
      draft,
    ]
      .filter(Boolean)
      .join(" · ") || dim("open");
  if (answered && visibleWidth(meta + " " + badge) > inner)
    badge = [fg(answers, cyan), draft].filter(Boolean).join(" ");
  const rows = [
    aligned(`${selected ? "> " : ""}${index + 1}. ${clean(title)}`, status),
    aligned(meta, badge),
  ];
  if (selected) {
    const preview = files
      .slice(0, 2)
      .map((path) => clean(path.split("/").at(-1)!));
    if (files.length > 2) preview.push(`+${files.length - 2}`);
    rows.push(dim(aligned("▸ " + preview.join(", "))));
  }
  return rows.map((row) => {
    const line = ink("┃", index) + (width > 1 ? " " : "") + row;
    if (!selected || process.env.NO_COLOR !== undefined) return line;
    const bg = `\x1b[48;2;${colors?.card ?? "35;40;52"}m`;
    // Inherit may be a light terminal: pair the fallback dark fill with light text.
    const text = `\x1b[38;2;${colors?.text ?? "225;230;238"}m`;
    return (
      bg +
      text +
      line
        .replaceAll("\x1b[39m", text)
        .replaceAll("\x1b[0m", "\x1b[0m" + bg + text) +
      "\x1b[39m\x1b[49m"
    );
  });
}

// Each preceding card consumes two lines plus its divider. Leave three lines for selection.
export function cardViewport(
  indices: number[],
  selected: number,
  width: number,
  height: number,
  render: (index: number) => string[],
  onBadge?: (index: number, offset: number) => void,
) {
  const first = Math.max(
    0,
    indices.indexOf(selected) - Math.max(0, Math.floor((height - 3) / 3)),
  );
  const lines: string[] = [];
  for (let i = first; i < indices.length && lines.length < height; i++) {
    if (i !== first) lines.push(dim("─".repeat(width)));
    if (lines.length + 1 < height) onBadge?.(indices[i], lines.length + 1);
    lines.push(...render(indices[i]));
  }
  return lines.slice(0, height);
}
