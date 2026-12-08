import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  existsSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { preferences, defaults } from "../src/preferences.ts";
import {
  viewState,
  fileKey,
  projectFiles,
  setFilesOpen,
  editorKey,
  type Editor,
} from "../src/view-state.ts";
import { themeNames } from "@shikijs/themes";
import { themes, colors, useTheme, themedRow } from "../src/themes.ts";
import { themeSelector, terminalInput } from "../src/pane-controls.ts";
import {
  diffLines,
  changeCounts,
  headerShade,
  askCard,
} from "../src/diff-pane.ts";

test("accepted preferences are private, validated and conflict checked; explicit reset preserves the invalid original", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pear-prefs-")),
    old = process.env.XDG_CONFIG_HOME;
  t.after(() => {
    if (old === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = old;
    rmSync(root, { recursive: true, force: true });
  });
  process.env.XDG_CONFIG_HOME = root;
  const repo = join(root, "repo");
  mkdirSync(repo);
  const store = preferences(repo),
    other = preferences(repo);
  assert.deepEqual(store.value, defaults);
  assert.ok(!existsSync(store.file));
  store.save({
    ...defaults,
    theme: "nord",
    layout: "split",
    bindings: { "alt+t": "P" },
  });
  assert.deepEqual(preferences(repo).value, store.value);
  assert.equal(statSync(store.file).mode & 0o777, 0o600);
  assert.throws(() => other.save(defaults), /another session/);
  assert.equal(other.value.theme, "inherit");
  writeFileSync(store.file, '{"version":1,"wrap":7}');
  const invalid = preferences(repo);
  assert.match(invalid.error, /Invalid preference wrap/);
  assert.throws(() => invalid.save(defaults));
  assert.deepEqual(invalid.value, defaults);
  const backup = invalid.reset();
  assert.equal(readFileSync(backup, "utf8"), '{"version":1,"wrap":7}');
  assert.deepEqual(preferences(repo).value, defaults);
  writeFileSync(
    store.file,
    JSON.stringify({
      version: 1,
      theme: "nord",
      bindings: { "alt+r": "t", "alt+p": "P" },
    }),
  );
  const migrated = preferences(repo);
  assert.equal(migrated.error, "");
  assert.equal(migrated.value.theme, "nord");
  assert.deepEqual(migrated.value.bindings, { "alt+p": "P" });
  writeFileSync(store.file, '{"version":1,"bindings":{"?":"q"}}');
  assert.match(preferences(repo).error, /Invalid bindings/);
  process.env.XDG_CONFIG_HOME = repo;
  const inside = preferences(repo);
  assert.throws(() => inside.reset(), /outside/);
  assert.ok(!existsSync(inside.file));
});

test("view storage isolates folds by pear and preserves original revision, signed target, input and caret", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pear-view-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "review.json"),
    v = viewState(file);
  const draft: Editor = {
    revision: "old",
    pear: "first",
    section: "first",
    file: "",
    detail: true,
    ask: true,
    text: "Why this?",
    caret: 4,
    anchor: { path: "both", region: "a", kind: "code", number: "−3" },
    target: {
      path: "both",
      region: "a",
      start: "−3",
      end: "−3",
      excerpt: "-old",
    },
  };
  v.data.folds[fileKey("first", "both")] = false;
  v.data.folds[fileKey("second", "both")] = true;
  v.data.editors[editorKey(draft)] = draft;
  v.save();
  assert.ok(!existsSync(file));
  const again = viewState(file);
  assert.deepEqual(again.data, v.data);
  assert.notEqual(editorKey(draft), editorKey({ ...draft, revision: "new" }));
});

test("collapse projects one header per file; opening files is additive and scoped to the pear", () => {
  const source = diffLines(
    [
      {
        path: "both",
        id: "a",
        label: "M both @@ -4,1 +4,1 @@",
        patch: "-old\n+new",
      },
      {
        path: "image",
        id: "b",
        label: "Binary image",
        patch: "Unsupported binary",
      },
    ],
    [],
  );
  const folds: Record<string, boolean> = {};
  const show = (pear = "p") => projectFiles(source, folds, pear, true).lines;
  setFilesOpen(folds, "p", ["both", "image"], false);
  assert.deepEqual(
    show().map((l) => [l.kind, l.file.path]),
    [
      ["file", "both"],
      ["file", "image"],
    ],
  );
  assert.ok(show("q").some((l) => l.number === "−4"));
  setFilesOpen(folds, "p", ["image"], true);
  assert.ok(show().some((l) => l.text.includes("Unsupported binary")));
  assert.ok(!show().some((l) => l.kind === "code"));
  setFilesOpen(folds, "p", ["both"], true);
  assert.ok(show().some((l) => l.number === "−4"));
  assert.ok(show().some((l) => l.kind === "note"));
});

test("offline catalog and upstream notices cover every pinned Shiki theme", () => {
  assert.deepEqual(
    themes.map((t) => t.id),
    ["inherit", ...themeNames],
  );
  const notices = readFileSync(
    new URL("../THEME-NOTICES", import.meta.url),
    "utf8",
  );
  const files = new Set(
    [...notices.matchAll(/^Files: +(.+)$/gm)].flatMap((m) => m[1].split(", ")),
  );
  for (const id of themeNames)
    assert.ok(files.has(id + ".json"), `Missing notice for ${id}`);
  useTheme("vitesse-black");
  assert.equal(colors?.background, "0;0;0"); // The upstream asset uses #000 shorthand.
  useTheme("inherit");
});

test("selector preview does not accept; filtering and cancelling restore the saved palette", () => {
  let saved = "github-light-default";
  useTheme(saved);
  const before = colors;
  const picker = themeSelector(themes, saved, useTheme, (id) => {
    saved = id;
  });
  assert.match(picker.visible[picker.index].label, /✓ GitHub Light Default/);
  picker.key("rose-pine-dawn", {});
  assert.equal(picker.visible.length, 1);
  assert.match(picker.visible[0].label, /Rosé Pine Dawn/);
  assert.notEqual(colors, before);
  assert.equal(saved, "github-light-default");
  picker.cancel();
  assert.equal(colors, before);
  useTheme("inherit");
});

test("light and dark editor palettes maintain readable text on every row band; monochrome keeps signs", (t) => {
  const no = process.env.NO_COLOR;
  delete process.env.NO_COLOR;
  t.after(() => {
    if (no !== undefined) process.env.NO_COLOR = no;
    else delete process.env.NO_COLOR;
    useTheme("inherit");
  });
  const lum = (s: string) =>
    s
      .split(";")
      .map(Number)
      .map((n) =>
        (n /= 255) <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4,
      )
      .reduce((v, n, i) => v + n * [0.2126, 0.7152, 0.0722][i], 0);
  for (const id of themeNames) {
    useTheme(id);
    const c = colors!;
    for (const [bg, fg] of [
      [c.panel, c.text],
      [c.selection, c.text],
      [c.selection, c.accent],
      [c.card, c.text],
      [c.add, c.addedText],
      [c.focusAdd, c.addedText],
      [c.del, c.deletedText],
      [c.focusDel, c.deletedText],
    ]) {
      const vals = [lum(bg), lum(fg)].sort((a, b) => a - b);
      assert.ok(
        (vals[1] + 0.05) / (vals[0] + 0.05) >= 4.5,
        `${id}: ${bg}/${fg}`,
      );
    }
    assert.notEqual(c.add, c.del);
    assert.notEqual(c.focusAdd, c.add);
    assert.ok(themedRow(headerShade("Menu", 16)).includes(c.panel));
    assert.ok(
      askCard({ ask: true, text: "test", label: "Ask", caret: 1 }, 50, 8)
        .join("")
        .includes(c.input),
    );
  }
  process.env.NO_COLOR = "";
  assert.doesNotMatch(
    themedRow(headerShade("Menu", 16)) + changeCounts(2, 3),
    /\x1b\[(?:38|48);/,
  );
  assert.match(changeCounts(2, 3), /\+2.*−3/);
});

test("fragmented SGR clicks never leak coordinates into typed text", () => {
  let typed = "",
    clicks: number[][] = [];
  const send = terminalInput(
    (s) => (typed += s),
    (x, y) => clicks.push([x, y]),
  );
  for (const part of ["a\x1b", "[<0;", "14;2M", "\x1b[<0;14;2m", "b"])
    send(part);
  assert.equal(typed, "ab");
  assert.deepEqual(clicks, [[14, 2]]);
});
