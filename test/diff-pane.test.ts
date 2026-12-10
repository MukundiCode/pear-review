import assert from "node:assert/strict";
import test from "node:test";
import { stripVTControlCharacters as plain } from "node:util";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { Section } from "../src/analysis.ts";
import type { Region } from "../src/git.ts";
import {
  adjacentChange,
  reviewJump,
  diffLines,
  diffViewport,
  type DiffScroll,
  projection,
  headerShade,
} from "../src/diff-pane.ts";
import {
  explanation,
  pearCard,
  cardViewport,
  pearActivity,
  pearStats,
} from "../src/pear-layout.ts";
import type { Note } from "../src/state.ts";

const path = "src/middleware/session.ts";
const region = (
  id: string,
  path: string,
  hunk: string,
  patch: string,
): Region => ({ path, id, label: `M ${path} ${hunk}`, patch });
const first = region(
  "a",
  path,
  "@@ -1,2 +1,2 @@",
  " import\n-old log\n+new log",
);
const last = region(
  "b",
  path,
  "@@ -44,1 +44,1 @@",
  "-return unauthorized()\n+return redirect('/signin')",
);
const other = region(
  "c",
  "tests/session.test.ts",
  "@@ -1,0 +1,1 @@",
  "+checkRedirect()",
);
const pear = (id: string, primary: string[]): Section => ({
  id,
  title: id,
  primary,
  related: [],
  links: [],
  before: "",
  after: "",
  rationale: "",
  tests: "",
  question: "",
});
const rows = [pear("login", ["b", "c"]), pear("logging", ["a"])];
const files = new Map([
  [
    path,
    Array.from({ length: 50 }, (_, i) => "line " + (i + 1) + "\n").join(""),
  ],
]);
const lines = diffLines([first, other, last], rows, files);

test("brackets visit separate change blocks within one @@ hunk before crossing files", () => {
  const patch = region(
    "a",
    path,
    "@@ -25,5 +25,5 @@",
    "-old A\n+new A\n unchanged\n-old B\n-old C\n+new B\n+new C\n tail",
  );
  const ls = diffLines([patch, other], rows);
  const a = ls.findIndex((l) => l.text === "-old A"),
    b = ls.findIndex((l) => l.text === "-old B"),
    c = ls.findIndex((l) => l.reg === other && l.kind === "code");
  assert.equal(ls[b].number, "−27");
  assert.equal(adjacentChange(ls, a + 1, 1), b);
  assert.equal(adjacentChange(ls, b + 3, -1), a);
  assert.equal(adjacentChange(ls, b, 1), c);
  assert.equal(adjacentChange(ls, c, -1), b);
  assert.equal(adjacentChange(ls, a + 2, -1), a);
  assert.equal(adjacentChange(ls, a + 2, 1), b);
});

test("brackets jump across logical hunks and files without wrapping at the ends", () => {
  const a = lines.findIndex((l) => l.text === "-old log");
  const b = lines.findIndex((l) => l.text === "-return unauthorized()");
  const c = lines.findIndex((l) => l.text === "+checkRedirect()");
  assert.equal(adjacentChange(lines, 0, 1), a);
  assert.equal(adjacentChange(lines, a + 1, 1), b);
  assert.equal(adjacentChange(lines, b + 1, -1), a);
  assert.equal(adjacentChange(lines, b, 1), c);
  assert.equal(adjacentChange(lines, c, -1), b);
  assert.equal(adjacentChange(lines, c, 1), undefined);
  assert.equal(adjacentChange(lines, a, -1), undefined);
  assert.equal(adjacentChange([], 0, 1), undefined);
  const folded = diffLines([first, last], rows, files, new Set(["b"]));
  const gap = folded.findIndex((l) => l.kind === "unchanged");
  assert.equal(
    folded[adjacentChange(folded, gap, 1)!].text,
    "-return unauthorized()",
  );
  assert.equal(folded[adjacentChange(folded, gap, -1)!].text, "-old log");
});

test("bracket traversal crosses pears in sidebar order, skips empty pears, and respects whole-file scope", () => {
  const views = [diffLines([first, last], rows), [], diffLines([other], rows)];
  const get = (i: number) => views[i];
  const a = get(0).findIndex((l) => l.text === "-old log"),
    b = get(0).findIndex((l) => l.text === "-return unauthorized()"),
    c = get(2).findIndex((l) => l.text === "+checkRedirect()");
  assert.deepEqual(reviewJump(get, 0, 3, a, 1, false), { pear: 0, pos: b });
  assert.deepEqual(reviewJump(get, 0, 3, b + 1, 1, false), { pear: 2, pos: c });
  assert.deepEqual(reviewJump(get, 2, 3, c, -1, false), { pear: 0, pos: b });
  assert.equal(reviewJump(get, 0, 3, b, 1, true), undefined);
  assert.equal(reviewJump(get, 2, 3, c, 1, false), undefined);
});

test("file and hunk hierarchy, aligned replacements, independent ownership and selection", (t) => {
  const prev = process.env.NO_COLOR;
  delete process.env.NO_COLOR;
  t.after(() => {
    if (prev !== undefined) process.env.NO_COLOR = prev;
  });
  const pos = lines.findIndex((l) => l.number === "44");
  const screen = diffViewport(lines, 80, 36, pos, pos - 1, 0, true),
    text = screen.map(plain);
  assert.equal(text.filter((s) => s.startsWith("━━")).length, 2);
  assert.match(text[0], /^─{80}$/);
  assert.match(text[1], /━━ src\/middleware\/session.ts +\+2 −2$/);
  assert.equal(text.filter((s) => s.trimStart().startsWith("@@")).length, 3);
  const testHeader = text.findIndex((s) => s.startsWith("━━ tests/"));
  assert.match(text[testHeader - 1], /^─+$/);
  assert.match(text[testHeader + 1], /^─+$/);
  const y = projection(lines, 80, false).anchor(pos, 0);
  assert.equal(text[y - 1].trimEnd(), "┃▎ 44▏− return unauthorized()");
  assert.equal(text[y].trimEnd(), "┃▎ 44▶+ return redirect('/signin')");
  assert.equal(visibleWidth(screen[y]), 80);
  assert.match(screen[y - 1], /^\x1b\[48;2;79;54;62m.* +\x1b\[49m$/);
  assert.match(screen[y], /^\x1b\[48;2;54;76;60m.* +\x1b\[49m$/);
  const split = diffViewport(lines, 80, 36, pos, -1, 0, true, true);
  const pair = split.find((s) => s.includes("unauthorized()"))!;
  assert.match(pair, /48;2;79;54;62/);
  assert.match(pair, /48;2;54;76;60/);
  assert.match(
    split.find((s) => s.includes("new log"))!,
    /48;2;41;55;46/,
  );
  assert.match(screen[y - 1], /\x1b\[7m 44\x1b\[27m/);
  assert.ok(
    text.some((s) => s.startsWith("│▎") && s.trimEnd().endsWith("new log")),
  );
  assert.equal(visibleWidth(screen[0]), 80);
  assert.match(screen[1], /48;2;28;32;40/);
  assert.equal(lines[pos - 1].number, "−44");
  assert.equal(lines[pos - 1].text, "-return unauthorized()");
});
test("jump centers the changed line in the available diff rows and keeps nearby movement steady", () => {
  const patch = region(
    "b",
    path,
    "@@ -1,4 +1,4 @@",
    "-old\n+" + "long".repeat(130) + "\n context\n-old again\n+new again",
  );
  const ls = diffLines([patch], rows);
  const target = ls.findIndex((l) => l.text === "-old again");
  for (const side of [false, true]) {
    const scroll: DiffScroll = { centerNext: true };
    const draw = (p: number) =>
      diffViewport(ls, 60, 9, p, -1, 0, true, side, 0, scroll).map(plain);
    const view = draw(target);
    assert.match(view[4], /▶− old again/);
    assert.deepEqual(draw(target), view);
    if (!side) assert.match(draw(target + 1)[5], /▶\+ new again/);
    scroll.centerNext = true;
    assert.ok(
      draw(ls.findIndex((l) => l.text === "-old")).findIndex((s) =>
        s.includes("▶− old"),
      ) > 0,
    );
  }
});

test("inline composer stays under the focused row and leaves following code visible", () => {
  const pos = lines.findIndex((l) => l.number === "44");
  const input = {
    label: "Edit request · session.ts R44",
    text: "line one\nline two",
    caret: 8,
    ask: false,
  };
  for (const side of [false, true]) {
    const screen = diffViewport(
      lines,
      100,
      28,
      pos,
      -1,
      0,
      true,
      side,
      0,
      {},
      input,
    ).map(plain);
    const cursor = screen.findIndex((s) => s.includes("▶+"));
    assert.ok(cursor >= 0);
    assert.match(screen[cursor + 1], /Edit request · session\.ts R44.*not sent/);
    assert.equal(screen[cursor + 1].indexOf("▎"), side ? 50 : 0);
    assert.match(screen[cursor + 2], /line one/);
    assert.match(screen[cursor + 3], /line two/);
    assert.match(screen[cursor + 2], /\^S save/);
    assert.ok(
      screen.slice(cursor + 5).some((s) => s.includes("checkRedirect")),
    );
    assert.ok(screen.every((s) => visibleWidth(s) <= 100));
  }
  const long = {
    ...input,
    ask: true,
    text: "first\nsecond\nthird\nfourth\nlast",
    caret: "first\nsecond\nthird\nfourth\nlast".length,
  };
  const compact = diffViewport(
    lines,
    45,
    5,
    pos,
    -1,
    0,
    true,
    false,
    0,
    { centerNext: true },
    long,
  ).map(plain);
  assert.ok(compact.length <= 5);
  assert.ok(compact.some((s) => s.includes("▶+")));
  assert.ok(compact.some((s) => s.includes("last")));
  assert.ok(compact.some((s) => s.includes("^S send")));
});

test("inline chat shows question, Pi answer and follow-up input under the same anchor", () => {
  const pos = lines.findIndex((l) => l.number === "44");
  const draw = (messages: string[], offset = 0) =>
    diffViewport(
      lines,
      80,
      18,
      pos,
      -1,
      0,
      true,
      false,
      0,
      {},
      {
        label: "Ask pear · session.ts R44",
        text: "Why?",
        caret: 4,
        ask: true,
        chat: { messages, offset },
      },
    ).map(plain);
  const pending = draw(["You: What changed?", "Pi: Thinking…"]);
  assert.ok(pending.some((s) => s.includes("Pi: Thinking…")));
  const answer = draw(["You: What changed?", "Pi: It redirects now."]);
  const at = answer.findIndex((s) => s.includes("▶+"));
  assert.match(answer[at + 2], /You: What changed/);
  assert.match(answer[at + 3], /Pi: It redirects/);
  assert.match(answer[at + 4], /Why\?/);
  const history = Array.from({ length: 20 }, (_, i) => `Pi: answer ${i}`);
  assert.ok(draw(history, 30).some((s) => s.includes("Pi: answer 0")));
  assert.ok(draw(history).some((s) => s.includes("Pi: answer 19")));
});

test("Ask card scopes and shades its four bands, styles code, and folds without changing columns", (t) => {
  const saved = process.env.NO_COLOR;
  delete process.env.NO_COLOR;
  t.after(() => {
    if (saved !== undefined) process.env.NO_COLOR = saved;
  });
  const e = {
    label: "Ask",
    ask: true,
    text: "",
    caret: 0,
    answered: true,
    chat: {
      offset: 0,
      messages: [
        "You: Why here?",
        "Pi: Because `price()` returns two.\n\n\nCheck the fixture.",
      ],
    },
  };
  for (const before of [true, false]) {
    const pos = lines.findIndex((l) => l.number === (before ? "−44" : "44"));
    const draw = (folded: boolean) =>
      diffViewport(
        lines,
        121,
        30,
        pos,
        -1,
        0,
        true,
        true,
        0,
        {},
        { ...e, folded },
      );
    const out = draw(false),
      header = out.findIndex((s) => s.includes("✦ ASK"));
    assert.ok(header >= 0);
    const card = out.slice(header, header + 6);
    for (const row of card) {
      assert.equal(visibleWidth(row), 121);
      assert.equal(plain(row).indexOf("▎"), before ? 0 : 61);
      assert.ok(!plain(row).includes("╭"));
    }
    assert.match(
      plain(card[0]),
      new RegExp(
        `✦ ASK · ${before ? "L" : "R"}44 · read-only +\\[z\\] fold \\[Esc\\]`,
      ),
    );
    assert.match(card[2], /38;5;222mprice\(\)/);
    assert.ok(!plain(card[2]).includes("`"));
    assert.match(
      plain(card[3]),
      new RegExp(`aligned to ${before ? "Before" : "After"} :44`),
    );
    assert.match(plain(card[5]), /Follow-up… +\^S send · Esc/);
    const folded = draw(true).map(plain);
    assert.ok(
      folded.some((s) =>
        s.includes(`✦ Agent answered ${before ? "Before" : "After"} :44`),
      ),
    );
    assert.ok(!folded.some((s) => s.includes("Follow-up…")));
  }
});

test("parked Ask stays at the original change; padded bands fit odd and even split widths", () => {
  const original = lines.findIndex((l) => l.number === "44");
  const focus = lines.findIndex((l) => l.text === "+checkRedirect()");
  for (const width of [85, 86, 109, 110]) {
    const card = {
      label: "Ask",
      text: "",
      caret: 0,
      ask: true,
      pinned: { pos: original, continuation: 0 },
      chat: {
        messages: [
          "You: Why?",
          "Pi: **Bold** and `**code**` plus 梨".repeat(2),
        ],
        offset: 0,
      },
    };
    const screen = diffViewport(
      lines,
      width,
      36,
      focus,
      -1,
      0,
      true,
      true,
      0,
      {},
      card,
    );
    const header = screen.findIndex((s) => plain(s).includes("✦ ASK"));
    assert.ok(plain(screen[header - 1]).includes("redirect"));
    assert.ok(
      screen
        .slice(header + 1)
        .some((s) => plain(s).includes("▶+ checkRedirect")),
    );
    const cardRows = screen.slice(
      header,
      screen.findIndex((s) => plain(s).includes("? reply")) + 1,
    );
    assert.match(plain(cardRows[0]), /▎ ✦ ASK.*\[Esc\] $/);
    for (const s of cardRows) {
      assert.equal(visibleWidth(s), width);
      assert.ok(plain(s).includes("▎ "));
    }
    assert.match(cardRows.join(""), /\x1b\[1mBold\x1b\[22m/);
    assert.ok(plain(cardRows.join("")).includes("**code**"));
  }
});

test("compact monochrome breadcrumb retains the file, line and cursor when scrolling", (t) => {
  const prev = process.env.NO_COLOR;
  process.env.NO_COLOR = "1";
  t.after(() => {
    if (prev === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = prev;
  });
  const pos = lines.findIndex((l) => l.number === "44");
  const screen = diffViewport(lines, 64, 4, pos, -1, 0, true);
  assert.match(
    plain(screen[0]),
    /^↳ src\/middleware\/session.ts +\+2 −2 · line 44\/50/,
  );
  assert.ok(
    screen.every((s) => visibleWidth(s) <= 64 && !/\x1b\[(38|48);/.test(s)),
  );
  assert.match(plain(screen.at(-1)!), /44▶\+ return redirect/);
});
test("breadcrumb follows the scrolled file without duplicating a visible header", () => {
  const s = diffLines(
    [first, last, other],
    rows,
    new Map([...files, [other.path, "checkRedirect()\n"]]),
  );
  const header = s.findIndex(
    (l) => l.kind === "file" && l.file.path === other.path,
  );
  const visible = diffViewport(s, 64, 3, header + 1, -1, 0, true).map(plain);
  assert.ok(visible[0].startsWith("━━ tests/"));
  const pinned = diffViewport(s, 64, 2, header + 2, -1, 0, true).map(plain);
  assert.match(pinned[0], /^↳ tests\/session.test.ts +\+1 −0 · line 1\/1/);
  assert.match(pinned[1], /▶\+/);
});

test("collapsed explanations reserve a whole-word more hint, expanded text is complete", () => {
  const text =
    "This pear changes the price of a basket and adds a regression test to cover the change in amount.";
  const full = explanation(text, 22, true),
    short = explanation(text, 22, false);
  assert.equal(short.length, 3);
  assert.match(short[2], /… \[z\] more$/);
  assert.ok([...full, ...short].every((s) => visibleWidth(s) <= 22));
  assert.ok(text.startsWith(short.join(" ").replace(/\s*… \[z\] more$/, "")));
  assert.equal(full.join(" "), text);
  assert.deepEqual(explanation("Short explanation.", 20, false), [
    "Short explanation.",
  ]);
});

test("sidebar counts retain green/red foreground on selected and unselected pears", (t) => {
  const saved = process.env.NO_COLOR;
  delete process.env.NO_COLOR;
  t.after(() => {
    if (saved === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = saved;
  });
  const card = {
    title: "Review the longer title",
    index: 0,
    files: ["dir/a", "b", "c"],
    add: 24,
    del: 6,
    answered: 2,
    drafts: 1,
    status: "◐",
  };
  for (const selected of [false, true]) {
    const lines = pearCard({ ...card, selected }, 38);
    assert.equal(lines.length, selected ? 3 : 2);
    assert.ok(
      lines.every((s) => visibleWidth(s) === 38 && plain(s).startsWith("┃ ")),
    );
    assert.match(plain(lines[0]), /1\. Review the longer title +◐$/);
    if (selected) {
      assert.match(plain(lines[0]), /^┃ > /);
      assert.match(plain(lines[2]), /^┃ ▸ a, b, \+1/);
      assert.ok(lines.every((s) => s.includes("\x1b[48;2;35;40;52m")));
    }
    const label = lines[1];
    assert.match(label, /\x1b\[38;2;174;211;181m\+24/);
    assert.match(label, /\x1b\[38;2;227;178;184m−6/);
    assert.match(plain(label), /3 files · \+24 −6 +✦2 · 1 draft$/);
  }
  process.env.NO_COLOR = "1";
  const mono = pearCard({ ...card, selected: true, drafts: 0 }, 38).join("\n");
  assert.doesNotMatch(mono, /\x1b\[38/);
  assert.match(plain(mono), /\+24 −6 +✦2 answers/);
});

test("right-aligned statuses project saved replies and reviewer resolution, not mere selection", () => {
  const n: Note = {
    id: "1",
    thread: "thread",
    section: "login",
    title: "",
    revision: "",
    comparison: "",
    evidence: "",
    kind: "Question",
    text: "?",
  };
  const activity = (done: string[] = []) => pearActivity(rows, [n], done)[0];
  assert.deepEqual(activity(), { status: "●", answered: 0, drafts: 0 });
  assert.deepEqual(
    pearActivity(
      rows,
      [
        { ...n, answer: "yes" },
        { ...n, id: "followup", answer: "indeed" },
      ],
      [],
    ).map((a) => a.answered),
    [1, 0],
  );
  n.unread = true;
  n.answer = "Answer";
  assert.equal(activity().status, "✦");
  delete n.unread;
  assert.equal(activity().status, "◐");
  assert.equal(activity(["thread"]).status, "✓");
  const [title] = pearCard(
    {
      ...activity(),
      title: "A very long 梨 title that cannot fit",
      index: 0,
      files: [],
      add: 0,
      del: 0,
      selected: true,
    },
    20,
  );
  assert.equal(visibleWidth(title), 20);
  assert.match(plain(title), /… ◐$/);
});

test("filtered card view keeps all three selected lines on screen", () => {
  const indices = [2, 4, 7, 9];
  for (const selected of indices)
    for (const height of [3, 4, 5, 6, 10]) {
      const lines = cardViewport(indices, selected, 12, height, (i) =>
        i === selected ? ["title", "meta", "preview"] : [String(i), "meta"],
      );
      assert.ok(lines.length <= height);
      assert.deepEqual(
        lines.slice(lines.indexOf("title"), lines.indexOf("title") + 3),
        ["title", "meta", "preview"],
      );
    }
});

test("soft wrap preserves Unicode source and logical anchors, side layout pairs edits without crossing hunks", () => {
  const content = "梨".repeat(19) + "  " + "🙂".repeat(32) + "end";
  const reg = region(
    "b",
    path,
    "@@ -3,2 +3,3 @@",
    "-old\n+" + content + "\n+extra\n tail",
  );
  const data = diffLines([reg], rows);
  const pos = data.findIndex((l) => l.text === "+" + content);
  for (const side of [false, true]) {
    const view = projection(data, 65, side),
      pieces = view.rows
        .flatMap((v) => [side ? v.b : v.a])
        .filter((c) => c?.i === pos);
    assert.equal(pieces.map((c) => c?.code).join(""), content);
    const screen = diffViewport(data, 65, 30, pos, -1, 0, true, side, 1).map(
      plain,
    );
    assert.ok(screen.every((s) => visibleWidth(s) <= 65));
    assert.ok(screen.some((s) => s.includes("↪▶")));
    assert.deepEqual(view.move(pos, 0, 1), { pos, k: 1 });
    if (side) {
      assert.equal(view.anchor(pos, 0), view.anchor(pos - 1, 0));
      assert.deepEqual(view.move(pos, 0, 0, -1), { pos: pos - 1, k: 0 });
      assert.ok(screen.some((s) => s.includes("old") && s.includes("梨")));
    }
  }
  assert.deepEqual(pearStats(["b"], [reg]), { files: [path], add: 2, del: 1 });
  assert.equal(visibleWidth(headerShade("Summary", 65)), 65);
});

test("only full-file mode folds captured unchanged lines; control codes and metadata are not diffs", () => {
  const closed = diffLines([first, last], rows, files, new Set());
  assert.equal(
    closed.find((l) => l.kind === "fold")?.text,
    "41 unchanged lines · [e] expand",
  );
  assert.ok(!lines.some((l) => l.kind === "fold"));
  const opened = diffLines([first, last], rows, files, new Set(["b"]));
  const context = opened.filter((l) => l.kind === "unchanged");
  assert.equal(context.length, 41);
  assert.equal(context[0].text, " line 3");
  assert.equal(context.at(-1)?.number, "43");
  const odd = region("d", "\x1b[2Jwide/漢字.ts", "", "+Binary or non-UTF-8");
  const meta = diffLines([odd], rows);
  assert.equal(meta[0].file.add, 0);
  assert.equal(meta[1].number, "");
  assert.ok(
    diffViewport(meta, 20, 3, 1, -1, 0, true).every(
      (s) => !s.includes("\x1b[2J") && visibleWidth(s) <= 20,
    ),
  );
});
