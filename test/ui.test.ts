import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { screen, type Cursor } from "../src/ui.ts";
import { sections } from "../src/analysis.ts";
import type { ReviewSession } from "../src/review.ts";
import type { Snapshot } from "../src/git.ts";

test("narrow overview → detail → back; wide split fits columns and neutralizes control codes", async () => {
  const snap: Snapshot = {
    root: "/tmp/fixture",
    branch: "main",
    base: "",
    head: "aa",
    from: "aa",
    revision: "rev",
    comparison: "HEAD → working tree",
    regions: [{ id: "1", path: "hello", label: "hello:1", patch: "+hello" }],
    files: new Map(),
  };
  const analysis = {
    summary: "Example",
    sections: [
      {
        title: "世界 \u001b]52;bad\u0007",
        before: "OLD behavior",
        after: "NEW behavior",
        rationale: "Inferred",
        question: "",
        tests: "",
        primary: ["1"],
        related: [],
        links: [],
      },
    ],
  };
  const review = {
    snap,
    analysis,
    rows: sections(snap, analysis),
    notice: "",
    data: {
      comments: [],
      batches: [],
      examined: [],
      resolved: [],
      revision: "rev",
    },
  } as unknown as ReviewSession;
  type Component = {
    render(w: number): string[];
    handleInput(d: string): void;
  };
  let component!: Component;
  const ctx = {
    ui: {
      custom: (make: Function) =>
        new Promise((resolve) => {
          component = make(
            { terminal: { rows: 28 }, requestRender() {} },
            { fg: (_: string, s: string) => s },
            {
              matches: (d: string, k: string) =>
                k === "tui.select.confirm"
                  ? d === "\r"
                  : k === "tui.select.cancel" && d === "\x1b",
            },
            resolve
          );
        }),
    },
  } as unknown as ExtensionCommandContext;
  const c: Cursor = {
      section: "",
      detail: false,
      discussion: false,
      scroll: 0,
    },
    p = screen(ctx, review, c);
  for (const w of [28, 61, 96, 110]) {
    const lines = component.render(w);
    assert(lines.every((l) => visibleWidth(l) <= w && !l.includes("\x1b]52")));
    assert.equal(
      lines.some((l) => l.includes("OLD behavior")),
      w >= 92
    );
  }
  component.render(48);
  component.handleInput("\r");
  assert(component.render(48).some((l) => l.includes("OLD behavior")));
  component.handleInput("\x1b");
  assert(!component.render(48).some((l) => l.includes("OLD behavior")));
  component.handleInput("\x1b");
  assert.equal((await p).action, "exit");
});
