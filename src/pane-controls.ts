import type { Key } from "node:readline";
import type { Preferences } from "./preferences.ts";
export const groups = ["File", "View", "Navigate", "Agent", "Help"] as const;
export type Group = (typeof groups)[number];
export const actions = [
  ["File", "Files…", "F"],
  ["File", "Copy path/location", "Y"],
  ["File", "Copy selected code or answer", "y"],
  ["File", "Close review", "q"],
  ["View", "Themes…", "P"],
  ["View", "Settings…", ","],
  ["View", "Diff layout", "d"],
  ["View", "Wrap lines", "W"],
  ["View", "Line numbers", "#"],
  ["View", "Sidebar", "s"],
  ["View", "Collapse all files", "C"],
  ["View", "Expand all files", "E"],
  ["Navigate", "Previous change", "["],
  ["Navigate", "Next change", "]"],
  ["Navigate", "Previous file", "{"],
  ["Navigate", "Next file", "}"],
  ["Navigate", "Search diff…", "/"],
  ["Navigate", "Next match", "n"],
  ["Navigate", "Previous match", "N"],
  ["Navigate", "Filter pears…", "g"],
  ["Navigate", "Clear filter", "G"],
  ["Agent", "Ask", "?"],
  ["Agent", "Review edit requests", "A"],
  ["Agent", "Read discussion", "t"],
  ["Agent", "Unsent compositions…", "U"],
  ["Agent", "Connection status", "I"],
  ["Help", "Keybindings", "K"],
  ["Help", "About / Diagnostics", "D"],
] as const;
export type Item = {
  label: string;
  run: () => void;
  disabled?: string;
  preview?: () => void;
  alias?: string;
};
export class Picker {
  title: string;
  items: Item[];
  filter: boolean;
  query = "";
  index: number;
  cancel: () => void;
  constructor(
    title: string,
    items: Item[],
    filter = false,
    index = 0,
    cancel = () => {},
  ) {
    this.title = title;
    this.items = items;
    this.filter = filter;
    this.index = index;
    this.cancel = cancel;
  }
  private lastQuery = "";
  private filtered?: Item[];
  get visible() {
    if (!this.query) return this.items;
    if (!this.filtered || this.query !== this.lastQuery) {
      const q = this.query.toLowerCase();
      this.filtered = this.items.filter(
        (i) =>
          i.label.toLowerCase().includes(q) ||
          i.alias?.toLowerCase().includes(q),
      );
      this.lastQuery = this.query;
    }
    return this.filtered;
  }
  key(ch: string, key: Key) {
    if (key.name === "up") this.index--;
    else if (key.name === "down") this.index++;
    else if (this.filter && key.name === "backspace") {
      this.query = Array.from(this.query).slice(0, -1).join("");
      this.index = 0;
    } else if (
      this.filter &&
      ch &&
      !key.ctrl &&
      !key.meta &&
      !/[\x00-\x1f\x7f]/.test(ch)
    ) {
      this.query += ch;
      this.index = 0;
    }
    const items = this.visible;
    this.index = Math.max(0, Math.min(items.length - 1, this.index));
    items[this.index]?.preview?.();
  }
}
export function themeSelector(
  themes: { id: string; name: string }[],
  saved: string,
  preview: (id: string) => void,
  accept: (id: string) => void,
) {
  const index = Math.max(
    0,
    themes.findIndex((t) => t.id === saved),
  );
  return new Picker(
    "Themes",
    themes.map((t, i) => ({
      label: (i === index ? "✓ " : "  ") + t.name,
      alias: t.id,
      preview: () => preview(t.id),
      run: () => accept(t.id),
    })),
    true,
    index,
    () => preview(themes[index].id),
  );
}
export function settingsSelector(
  p: Preferences,
  themeName: string,
  editTheme: () => void,
  save: (delta: Partial<Preferences>, index: number) => void,
  reset: () => void,
  invalid: boolean,
  index = 1,
) {
  const flag = (
    label: string,
    k: keyof Omit<Preferences, "theme" | "layout" | "bindings">,
  ): Item => ({
    label: `${p[k] ? "[x]" : "[ ]"} ${label}`,
    run: () => save({ [k]: !p[k] }, dialog.index),
  });
  const heading = (label: string): Item => ({
    label,
    disabled: "Section heading",
    run: () => {},
  });
  const dialog: Picker = new Picker(
    "Settings",
    [
      heading("Appearance"),
      { label: "Theme: " + themeName, run: editTheme },
      heading("Diff and layout"),
      {
        label: "Layout: " + p.layout,
        run: () =>
          save(
            { layout: p.layout === "split" ? "unified" : "split" },
            dialog.index,
          ),
      },
      flag("Wrap lines", "wrap"),
      flag("Line numbers", "numbers"),
      flag("Show sidebar", "sidebar"),
      flag("Expanded explanations", "explanations"),
      flag("Fold unchanged gaps", "foldContext"),
      heading("Navigation"),
      flag("Start files expanded", "filesExpanded"),
      flag("Restore position", "restore"),
      {
        label: invalid
          ? "Reset preferences (back up invalid file)"
          : "Reset preferences",
        run: reset,
      },
    ],
    false,
    index,
  );
  return dialog;
}
// Keep mouse reports away from readline and editors, even when a PTY splits a report.
export function terminalInput(
  keys: (s: string) => void,
  click: (x: number, y: number) => void,
) {
  let pending = "",
    timer: NodeJS.Timeout;
  return (s: string) => {
    clearTimeout(timer);
    pending += s;
    while (pending) {
      const at = pending.indexOf("\x1b");
      if (at < 0) {
        keys(pending);
        pending = "";
        break;
      }
      if (at) {
        keys(pending.slice(0, at));
        pending = pending.slice(at);
      }
      const m = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(pending);
      if (m) {
        pending = pending.slice(m[0].length);
        if (m[1] === "0" && m[4] === "M") click(+m[2], +m[3]);
        continue;
      }
      if (/^\x1b(?:\[(?:<[\d;]*)?)?$/.test(pending)) {
        timer = setTimeout(() => {
          if (pending === "\x1b" || pending === "\x1b[") keys(pending);
          pending = "";
        }, 60);
        break;
      }
      const end = pending.indexOf("\x1b", 1);
      keys(pending.slice(0, end < 0 ? undefined : end));
      pending = end < 0 ? "" : pending.slice(end);
    }
  };
}
