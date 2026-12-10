import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { devNull } from "node:os";
import { lstat, open, readlink, realpath } from "node:fs/promises";
import { join, dirname, basename, extname } from "node:path";
import { structuredPatch } from "diff";

const exec = promisify(execFile);
export const hash = (s: string | Buffer) =>
  createHash("sha256").update(s).digest("hex");
async function git(cwd: string, ...args: string[]) {
  return (
    await exec(
      "git",
      ["--no-optional-locks", "--literal-pathspecs", "-C", cwd, ...args],
      { encoding: "buffer", maxBuffer: 24 << 20, timeout: 30000 }
    )
  ).stdout;
}
const parts = (b: Buffer) => b.toString().split("\0").slice(0, -1);
export const branches = async (cwd: string) =>
  (
    await git(
      cwd,
      "for-each-ref",
      "--format=%(refname)",
      "refs/heads",
      "refs/remotes"
    )
  )
    .toString()
    .trim()
    .split("\n")
    .filter(Boolean);
export interface Region {
  id: string;
  path: string;
  label: string;
  patch: string;
  unsupported?: boolean;
  context?: boolean;
  oldTotal?: number;
}
export interface Snapshot {
  root: string;
  branch: string;
  base: string;
  head: string;
  from: string;
  revision: string;
  regions: Region[];
  files: Map<string, string>;
  comparison: string;
}
type Content = { sig: string; text?: string; skip?: string; mode?: string };
const maxFile = 512 * 1024;
function decode(b: Buffer): Content {
  const sig = hash(b);
  try {
    if (!b.includes(0))
      return {
        sig,
        text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
          b
        ),
      };
  } catch {
    /* non-text */
  }
  return { sig, skip: "Binary or non-UTF-8" };
}
async function blob(root: string, oid: string, mode: string): Promise<Content> {
  if (/^0+$/.test(oid)) return { sig: "absent", text: "" };
  if (!mode.startsWith("100"))
    return { sig: oid, skip: "Symlink, submodule or special entry" };
  if (Number((await git(root, "cat-file", "-s", oid)).toString()) > maxFile)
    return { sig: oid, skip: "File larger than 512 KiB" };
  return decode(await git(root, "cat-file", "blob", oid));
}
async function working(root: string, path: string): Promise<Content> {
  const p = join(root, path);
  try {
    if ((await realpath(dirname(p))) !== dirname(p))
      return { sig: "link-parent", skip: "Symlinked parent directory" };
    const st = await lstat(p);
    if (st.isSymbolicLink())
      return {
        sig: hash(await readlink(p)),
        skip: "Symbolic link (not followed)",
      };
    if (!st.isFile() || st.size > maxFile)
      return {
        sig: `${st.mode}:${st.size}:${st.mtimeMs}`,
        skip: "Special entry or file larger than 512 KiB",
      };
    const fd = await open(
      p,
      constants.O_RDONLY |
        (constants.O_NOFOLLOW || 0) |
        (constants.O_NONBLOCK || 0)
    );
    try {
      const current = await fd.stat();
      if (!current.isFile() || current.size > maxFile)
        throw Error(`File changed during capture: ${path}`);
      const buf = Buffer.alloc(current.size + 1);
      let size = 0;
      while (size < buf.length) {
        const { bytesRead } = await fd.read(buf, size, buf.length - size, null);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size !== current.size)
        throw Error(`File changed during capture: ${path}`);
      return {
        ...decode(buf.subarray(0, size)),
        mode: current.mode & 0o111 ? "100755" : "100644",
      };
    } finally {
      await fd.close();
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT")
      return { sig: "absent", text: "" };
    throw e;
  }
}

// Prefer local branches, then origin, then other remote-tracking branches of the same name.
function preferredBase(refs: string[]) {
  for (const name of ["master", "main"]) {
    for (const ref of [`refs/heads/${name}`, `refs/remotes/origin/${name}`])
      if (refs.includes(ref)) return ref;
    const remotePattern = new RegExp(`^refs/remotes/[^/]+/${name}$`);
    const remote = refs.find((ref) => remotePattern.test(ref));
    if (remote) return remote;
  }
  return "";
}

/** Only a new review auto-selects a base. An empty string always means working tree. */
export const initialBase = Symbol("initial comparison");
export async function capture(cwd: string, selection: string | typeof initialBase = ""): Promise<Snapshot> {
  const root = await realpath(
    (await git(cwd, "rev-parse", "--show-toplevel")).toString().trimEnd()
  );
  let head: string;
  try {
    head = (await git(root, "rev-parse", "--verify", "-q", "HEAD^{commit}"))
      .toString()
      .trim();
  } catch (error) {
    if ((error as { code?: number }).code !== 1) throw error;
    if (selection !== initialBase && selection)
      throw Error("No commits on this branch yet. Use uncommitted review.");
    head = "unborn";
  }
  const branch =
    (await git(root, "branch", "--show-current")).toString().trim() ||
    `detached:${head}`;
  const refs = selection && head !== "unborn" ? await branches(root) : [];
  let base = selection === initialBase ? preferredBase(refs) : selection;
  if (base && !refs.includes(base))
    throw Error("Choose an existing local or remote-tracking branch.");
  let from = head;
  if (base) {
    try {
      from = (await git(root, "merge-base", head, base)).toString().trim();
    } catch (error) {
      if ((error as { code?: number }).code !== 1) throw error;
      if (selection !== initialBase) throw Error("These branches have no common ancestor.");
      base = "";
    }
  } else if (head === "unborn") {
    from = (await git(root, "hash-object", "-t", "tree", devNull)).toString().trim();
  }
  const raw = parts(
    await git(
      root,
      "diff",
      "--raw",
      "--no-abbrev",
      "-z",
      "-M",
      "--no-ext-diff",
      "--no-textconv",
      "--ignore-submodules=none",
      from,
      ...(base ? [head] : []),
      "--"
    )
  );
  const files = new Map<string, string>(),
    regions: Region[] = [],
    signatures: string[][] = [];
  const records: {
    a: string;
    b: string;
    am: string;
    bm: string;
    status: string;
    old: string;
    path: string;
  }[] = [];
  for (let i = 0; i < raw.length; ) {
    const [am, bm, a, b, status] = raw[i++].slice(1).split(" "),
      old = raw[i++],
      path = /^[RC]/.test(status) ? raw[i++] : old;
    records.push({ a, b, am, bm, status, old, path });
  }
  if (!base) {
    const seen = new Set(records.map((r) => r.path));
    for (const path of parts(
      await git(root, "ls-files", "--others", "--exclude-standard", "-z")
    ))
      if (!seen.has(path))
        records.push({
          a: "0",
          b: "0",
          am: "000000",
          bm: "100644",
          status: "?",
          old: path,
          path,
        });
  }
  let budget = 24 << 20;
  for (const record of records) {
    const { a, b, am, old, path } = record;
    let { status, bm } = record;
    const before = await blob(root, a, am),
      after = base ? await blob(root, b, bm) : await working(root, path);
    // A staged deletion may be recreated as an untracked path. Show the final effect, not two changes.
    if (!base && (status === "D" || status === "?") && after.mode) {
      bm = after.mode;
      if (status === "D") status = "M";
    }
    if (!base && old === path && am === bm && before.sig === after.sig)
      continue;
    signatures.push([path, old, status, am, bm, before.sig, after.sig]);
    const label = `${status} ${old === path ? path : `${old} → ${path}`}`;
    let oldTotal: number | undefined;
    const region = (patch: string, where: string, unsupported = false) =>
      regions.push({
        id: hash(JSON.stringify([path, old, where, patch])).slice(0, 20),
        path,
        label: `${label}${where ? " " + where : ""}`,
        patch,
        unsupported,
        oldTotal,
      });
    const reason =
      before.skip ||
      after.skip ||
      (budget < 0 ? "Snapshot text budget reached" : "");
    if (reason) {
      region(reason, "", true);
      continue;
    }
    const x = before.text!,
      y = after.text!;
    oldTotal = (x.match(/\n/g)?.length ?? 0) + Number(!!x && !x.endsWith('\n'));
    budget -= x.length + y.length;
    files.set(path, after.sig === "absent" ? x : y);
    const patch = structuredPatch(old, path, x, y, undefined, undefined, {
      context: 3,
      maxEditLength: 12000,
      timeout: 350,
    });
    if (!patch) {
      region("Diff exceeds complexity limit", "", true);
      continue;
    }
    if (!patch.hunks.length) region(`${label}; mode ${am} → ${bm}`, "");
    for (const h of patch.hunks)
      region(
        h.lines.join("\n"),
        `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`
      );
  }
  // Read a few likely unchanged callers/tests; no worktree reads in committed mode.
  const stems = [
    ...new Set(
      regions
        .map((r) => basename(r.path, extname(r.path)))
        .filter((n) => /^[\w-]{3,64}$/.test(n))
    ),
  ].slice(0, 8);
  if (stems.length) {
    let hits: string[] = [];
    try {
      hits = parts(
        await git(
          root,
          "grep",
          "-I",
          "-l",
          "-z",
          "-F",
          ...stems.flatMap((s) => ["-e", s]),
          ...(base ? [head] : []),
          "--"
        )
      ).map((p) => (base ? p.slice(head.length + 1) : p));
    } catch (e) {
      if ((e as { code?: number }).code !== 1) throw e;
    }
    const changed = new Set(records.map((r) => r.path));
    for (const path of hits
      .filter((p) => !changed.has(p))
      .sort(
        (a, b) => Number(/test|spec/i.test(b)) - Number(/test|spec/i.test(a))
      )
      .slice(0, 6)) {
      let c: Content;
      if (base) {
        const [meta] = (await git(root, "ls-tree", head, "--", path))
          .toString()
          .split("\t");
        const [mode, , oid] = meta.split(" ");
        c = await blob(root, oid, mode);
      } else c = await working(root, path);
      if (!c.text) continue;
      const lines = c.text.split("\n"),
        idx = lines.findIndex((l) => stems.some((s) => l.includes(s)));
      if (idx < 0) continue;
      const start = Math.max(0, idx - 4),
        patch = lines.slice(start, idx + 7).join("\n");
      files.set(path, c.text);
      signatures.push(["context", path, c.sig]);
      regions.push({
        id: hash(JSON.stringify([path, start, patch])).slice(0, 20),
        path,
        label: `Unchanged · ${path}:${start + 1}–${Math.min(
          idx + 7,
          lines.length
        )}`,
        patch,
        context: true,
      });
    }
  }
  return {
    root,
    branch,
    head,
    from,
    base,
    regions,
    files,
    revision: hash(
      JSON.stringify([root, branch, head, base, from, signatures])
    ),
    comparison: base
      ? `${base.replace(/^refs\/heads\//, "")} (${from.slice(
          0,
          8
        )}) → HEAD ${head.slice(0, 8)}`
      : head === "unborn"
      ? "Empty tree → working tree (no HEAD yet)"
      : `HEAD ${head.slice(0, 8)} → working tree`,
  };
}
