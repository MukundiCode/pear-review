import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import type { DiffLine } from "./diff-pane.ts";
import { atomicFile } from "./storage.ts";
const S = Type.String(),
  N = Type.Integer(),
  B = Type.Boolean();
const Anchor = Type.Object({ path: S, region: S, kind: S, number: S });
const Editor = Type.Object({
  revision: S,
  pear: S,
  section: S,
  file: S,
  anchor: Type.Optional(Anchor),
  detail: B,
  ask: B,
  text: S,
  caret: N,
  thread: Type.Optional(S),
  target: Type.Optional(
    Type.Object({ path: S, region: S, start: S, end: S, excerpt: S }),
  ),
});
export type Editor = Static<typeof Editor>;
const Pin = Type.Object({
  thread: S,
  section: S,
  revision: S,
  region: S,
  number: S,
  kind: S,
  continuation: N,
  text: S,
  caret: N,
  folded: B,
  offset: N,
});
const schema = Type.Object({
  pin: Type.Optional(Pin),
  group: Type.Optional(Type.Object({ thread: S, folded: B, offset: N })),
  context: Type.Optional(Type.Array(S)),
  version: Type.Literal(1),
  folds: Type.Record(S, B),
  editors: Type.Record(S, Editor),
  position: Type.Optional(
    Type.Object({
      revision: S,
      pear: S,
      file: S,
      detail: B,
      anchor: Type.Optional(Anchor),
      editor: Type.Optional(S),
      discussion: Type.Optional(S),
      history: Type.Optional(B),
      discussionOffset: Type.Optional(N),
      back: Type.Optional(Anchor),
    }),
  ),
});
export function viewState(stateFile: string) {
  const disk = atomicFile(stateFile + ".view"),
    data: Static<typeof schema> =
      disk.raw === undefined
        ? { version: 1, folds: {}, editors: {} }
        : JSON.parse(disk.raw);
  if (!Value.Check(schema, data))
    throw Error(`Invalid viewing state; left untouched: ${stateFile}.view`);
  let last = disk.raw;
  return {
    data,
    save() {
      const next = JSON.stringify(data);
      if (next !== last) {
        disk.write(next);
        last = next;
      }
    },
  };
}
export const fileKey = (pear: string, path: string) =>
  JSON.stringify([pear, path]);
export function setFilesOpen(
  folds: Record<string, boolean>,
  pear: string,
  paths: readonly string[],
  open: boolean,
) {
  for (const path of paths) folds[fileKey(pear, path)] = open;
}
// Hide presentation rows only. Navigation and evidence always retain the complete source list.
export function projectFiles(
  source: DiffLine[],
  folds: Record<string, boolean>,
  pear: string,
  initiallyOpen: boolean,
) {
  const headers = source.filter((l) => l.kind === "file");
  for (const h of headers)
    h.file.closed = !(folds[fileKey(pear, h.file.path)] ?? initiallyOpen);
  return {
    source,
    headers,
    lines: source.filter((l) => l.kind === "file" || !l.file.closed),
  };
}
export const anchor = (l?: DiffLine): Static<typeof Anchor> | undefined =>
  l && { path: l.file.path, region: l.reg.id, kind: l.kind, number: l.number };
export const matches = (l: DiffLine, a?: Static<typeof Anchor>) =>
  !!a &&
  l.file.path === a.path &&
  l.reg.id === a.region &&
  l.kind === a.kind &&
  l.number === a.number;
export const editorKey = (e: Editor) =>
  JSON.stringify([
    e.revision,
    e.pear,
    e.file,
    e.detail,
    e.detail && e.anchor,
    e.ask,
    e.target?.start,
    e.target?.end,
  ]);
