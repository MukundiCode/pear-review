export const groups = ["File", "View", "Navigate", "Agent", "Help"];
export const actions = [
    ["File", "Compare against branch…", "b"],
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
    ["Agent", "Add session task…", "&"],
    ["Agent", "Pear threads…", "H"],
    ["Agent", "All review history…", "J"],
    ["Agent", "Unsent compositions…", "U"],
    ["Agent", "Connection status", "I"],
    ["Help", "Keybindings", "K"],
    ["Help", "About / Diagnostics", "D"],
];
export class Picker {
    title;
    items;
    filter;
    query = "";
    index;
    cancel;
    constructor(title, items, filter = false, index = 0, cancel = () => { }) {
        this.title = title;
        this.items = items;
        this.filter = filter;
        this.index = index;
        this.cancel = cancel;
    }
    lastQuery = "";
    filtered;
    get visible() {
        if (!this.query)
            return this.items;
        if (!this.filtered || this.query !== this.lastQuery) {
            const q = this.query.toLowerCase();
            this.filtered = this.items.filter((i) => i.label.toLowerCase().includes(q) ||
                i.alias?.toLowerCase().includes(q));
            this.lastQuery = this.query;
        }
        return this.filtered;
    }
    key(ch, key) {
        if (key.name === "up")
            this.index--;
        else if (key.name === "down")
            this.index++;
        else if (this.filter && key.name === "backspace") {
            this.query = Array.from(this.query).slice(0, -1).join("");
            this.index = 0;
        }
        else if (this.filter &&
            ch &&
            !key.ctrl &&
            !key.meta &&
            !/[\x00-\x1f\x7f]/.test(ch)) {
            this.query += ch;
            this.index = 0;
        }
        const items = this.visible;
        this.index = Math.max(0, Math.min(items.length - 1, this.index));
        items[this.index]?.preview?.();
    }
}
export function themeSelector(themes, saved, preview, accept) {
    const index = Math.max(0, themes.findIndex((t) => t.id === saved));
    return new Picker("Themes", themes.map((t, i) => ({
        label: (i === index ? "✓ " : "  ") + t.name,
        alias: t.id,
        preview: () => preview(t.id),
        run: () => accept(t.id),
    })), true, index, () => preview(themes[index].id));
}
export function settingsSelector(p, themeName, editTheme, save, reset, invalid, index = 1) {
    const flag = (label, k) => ({
        label: `${p[k] ? "[x]" : "[ ]"} ${label}`,
        run: () => save({ [k]: !p[k] }, dialog.index),
    });
    const heading = (label) => ({
        label,
        disabled: "Section heading",
        run: () => { },
    });
    const dialog = new Picker("Settings", [
        heading("Appearance"),
        { label: "Theme: " + themeName, run: editTheme },
        heading("Diff and layout"),
        {
            label: "Layout: " + p.layout,
            run: () => save({ layout: p.layout === "split" ? "unified" : "split" }, dialog.index),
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
    ], false, index);
    return dialog;
}
