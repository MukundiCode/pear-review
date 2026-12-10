# Archive: Pear Review technical handoff

Historical snapshot only, including the adjacent PDF and diagrams. Commands, source paths and verification claims below describe an earlier release candidate. For the supported workflow, see the [current README](../../../README.md).

**What ships today:** Pear is a keyboard-first review tool for a local Git worktree. Its unit of review is a *pear*: a set of hunks that implement one behavior, even when they live in different files. A reviewer can read the proposed before/after explanation, inspect the actual diff, ask the launching Pi agent a question in place, then explicitly request an edit. A pear is neither a commit nor a change to the Git index. The grouping is an interpretation; the captured patch is the evidence.

**The packaging distinction that matters:** the terminal renderer runs in its own Node process, but it is **not an independent AI CLI**. `/pear` in an interactive Pi session supplies the repository, session identity, selected model, authentication, conversation and permission context. Shipping the renderer alone would omit the component that answers its requests. A second, older review interface, `/review`, runs inside Pi and still has features the pane does not.

**Scope of this brief:** current working tree based on `b35e01e`, including uncommitted pane, diff, Ask and test changes; package manifest version `0.1.0`. This is an implementation inventory, not a description of a published release. The three figures are working-product screenshots provided by the owner. They illustrate the UI, not the correctness of the example model answers.

## 1. A review from the user's seat

### Choose the comparison and the behavior

Start Pi in the repository and run `/pear`. Inside tmux the extension tries a horizontal split; otherwise it prints the exact command to run in a neighboring terminal. Keep Pi running. The pane initially captures **HEAD → saved working tree** and requests grouping. It can show the changed inventory even if a useful grouping is unavailable. Press `r` to refresh or retry; `b` selects the working tree or a local/remote-tracking base for a committed comparison.

![Pear list with change counts, thread badges, selection and Unassigned changes](images/pear-list.png)

*Figure 1 — The selected row is a behavior, not a file. The counts refer to its primary hunks; the final row retains changes the model did not assign. The colored list marker corresponds to ownership in the diff gutter.*

- `j/k` or the arrows select a pear. Each sidebar card has a colored bar, a title with its status at the far right, and a second line of primary-file and change counts plus review activity. The selected card previews up to two filenames. `✦N` counts distinct answered Ask **threads**, not unread messages; draft badges count unsent edit requests. The title glyph distinguishes open (`●`), addressed (`◐`) and resolved (`✓`); an in-flight whole-pear question also uses `◐`. Selecting a pear alone does not mark its answers read.
- The detail header shows the pear title and its before → after → rationale. Explanations collapse after three lines; `z` expands or collapses the explanation when not controlling an Ask card. `<` and `>` scroll an over-height expanded explanation. There is no claim that the model's rationale proves intent or that a referenced test actually ran.
- Wide terminals (90 columns or more) can show list and detail together. `s` toggles the sidebar; `Enter`/`Tab` switches focus. Narrow panes ordinarily switch between list and detail; whole-pear Ask keeps a short list above the conversation and diff. The TUI redraws on resize and shows key hints for the current focus.

### Inspect the patch without losing ownership or position

| Operation | Behavior in `/pear` |
|---|---|
| Compare layouts | Unified by default; `d` toggles Before/After. The split renderer pairs replacements and pads unequal sides. Below 48 available **diff** columns it falls back to unified. In split view, left/right selects the side being reviewed. |
| Read the hierarchy | File headers give paths and counts for the hunks displayed. `@@` lines divide hunks; a compact breadcrumb keeps the file identifiable when its header scrolls away. The ownership bar is distinct from the change stripe. `┃` vs `│`, signs, cursor and line numbers retain meaning without color. |
| Track a change | Added/deleted lines have full-width shaded bands; the active change block is brighter. Long lines soft-wrap with a continuation marker, but focus, questions and edit targets refer to the logical source row. `j/k` moves through screen rows. |
| Jump between changes | `[` / `]` jumps between contiguous changed blocks, not just hunk headers. One unchanged line separates stops. At boundaries it moves across files and pears in review order, skips empty pears, and stops rather than wrapping. |
| Check a file in context | `f` opens all captured diff hunks for that file, including hunks owned by other pears. `e` toggles folded unchanged gaps; change jumps stay in the file. `Esc` returns to the prior pear position. This is captured evidence, not a live file editor. |
| Customize or exit | `PEAR_COLORS` accepts a comma-separated ANSI-256 palette; `NO_COLOR` disables the color scheme. `q` in review or `Ctrl+C` exits the pane. Closing it does **not** revoke an edit already dispatched to Pi. |

### Ask at the scope of the question

![Whole-pear Ask beneath the behavior summary, with a bounded answer and the next file header still visible](images/whole-pear-ask.png)

*Figure 2 — A whole-pear thread about a REST error-handling change. “Lines 1–7 of 22” refers to the conversation viewport, not source coordinates. The screenshot predates the keybinding change: the current shortcuts are `<` / `>`, not the pictured Ctrl+U/D.*

![Before/After diff with a line-level Ask attached to R90 of build.gradle and aligned blank space opposite it](images/line-ask.png)

*Figure 3 — A question on the After side at R90. The left-side alignment cue prevents the answer from looking like deleted code. The next change and the next file remain part of the same review.*

| | Whole pear | Diff line |
|---|---|---|
| Open | `?` from the list inserts **Ask this pear · whole group · read-only** between summary and diff. | `?` in diff focus inserts the card beneath the cursor, in the focused column if split. A numbered row contributes a path, region, side/line and excerpt. |
| Send and browse | `Ctrl+S` sends and immediately returns focus to the list. `j/k` can move to another pear while Pi answers; returning shows the originating thread. | Sending keeps the conversation on its row for a follow-up. `Esc` after sending returns focus to the diff and parks the card on the original row, even before Pi finishes. Reopen there with `?`. |
| Read without covering the diff | Up to seven wrapped conversation rows, reduced further on short terminals; an overflow indicator shows the visible range. Folding reduces the card to one status row with answering/answer-ready state and a question preview when available. | A bounded thread and follow-up input share the anchored card. Folding replaces it with a one-row line/answer cue. The opposite column remains aligned. |
| Identity | One whole-group thread key per pear ID and captured revision. | A separate question thread can be resumed by section, revision and line target; a whole-pear thread is not reused as a line thread. |

Both cards use the same borderless cyan accent, padded bands for header/question/answer/input, and lightweight inline-code/emphasis rendering. `Enter` inserts a newline, `Ctrl+S` sends, `z` folds with empty input, `Ctrl+Z` folds while preserving typed text. `<` / `>` scroll while reading an existing thread with an empty follow-up; once typing, angle brackets are ordinary text. Page Up/Down are still available while composing. Inline editing supports caret movement, Home/End, Backspace and Delete. `Esc` leaves the editor; in whole-pear Ask it cancels unsent text and returns to the list. Fold/cursor/viewport state is UI state, not a promise to restore an unsent input buffer after process exit.

### Discuss, request an edit, verify the result

1. **Read or triage.** `t` opens the selected pear's discussion; `T` includes all notes, including older/unmatched ones. `[` / `]` steps through entries, `j/k` scrolls, `x` resolves or reopens an answered thread. Seeing an answer in a focused reader can clear unread status. “Answered,” “read,” and “resolved by the reviewer” are separate states.
2. **Draft, without executing.** `c` from the list drafts a whole-pear change (`Enter` saves); `c` from a numbered diff row opens an inline multiline change editor (`Ctrl+S` saves). `v`, move, `c` targets a range within one hunk. Deleted rows retain signed preimage coordinates. A saved request includes the original excerpt and revision. Saving it does not edit any file.
3. **Authorize a specific batch.** `A` opens the draft preview, Space toggles inclusion, `d` discards the highlighted unsent request, and Enter sends the checked requests. Others stay local. Pi receives the selected requests, not blanket permission implied by a question. It is asked to report changes and tests actually run.
4. **Inspect the work.** Replies are correlated to request IDs. The pane refreshes after a successful apply. Even if the reviewer is comparing commits, edits go to the **working tree**, not the pinned commit. Switch back to Working tree to inspect them. There is no automatic commit, push, PR submission or test gate.

## 2. How `/pear` works

```text
Pi process: /pear command + connector + launching conversation
    │ starts a tmux split OR prints a manual attach command
    ▼
Node TTY pane: --connect <private Unix socket>
    ├─ hello → receives cwd and session ID
    ├─ Git capture → immutable-by-convention snapshot → diff + pear list
    ├─ JSON review state outside the repository
    └─ group / ask / apply → connector → custom Pi turn
                               └─ pear_result(job ID) + settled event → pane
```

**Process boundary.** `src/connector.ts` owns a server in a private `/tmp/pear-*` directory; `src/wire.ts` exchanges one bounded newline-delimited JSON message per connection (1 MiB receive limit). The connector launches Node via `process.execPath`; it prefers `dist/pane.js` and falls back to the source entry. The pane requires an interactive stdin/stdout TTY. There is no HTTP service, hosted backend, user account or second model login. The attach command is local access to the launching conversation: do not share it. Session shutdown closes sockets and removes the directory.

**Agent boundary.** The pane requests one `group`, `ask` or `apply` job at a time. The connector checks that Pi is idle, stamps a job UUID, sends a custom follow-up message, and accepts a matching nonempty `pear_result` (at most 200,000 characters) from the active turn. A result is returned after settlement, not streamed token by token. A busy/disconnected session is not an offline work queue. During active grouping and Ask turns, the connector allows `read`, `grep`, `ls`, `find` and `pear_result`; it blocks other tools. Thus captured input is bounded and review is read-only, **not** a guarantee that the model has seen only the snapshot. Apply uses normal Pi permissions, **not a sandbox**; “do not commit/push/stash/switch branches” is an agent instruction, not an OS restriction.

### Git evidence and grouping

| Stage | Implemented contract |
|---|---|
| Select endpoints | Working review uses the final saved contents (staged + unstaged effects and non-ignored untracked files), not two independent index/worktree diffs. A staged change restored to its original contents need not appear. Before the first commit, compare with an empty tree. Committed review compares a chosen existing local or remote-tracking ref's merge base with pinned HEAD; no fetch, checkout or dirty-file substitution. |
| Capture | Git raw, NUL-delimited records establish paths, renames and modes; pinned blobs or checked regular files supply content. Deleted files retain their preimage. `diff` produces structured hunks with three context lines. Mode-only changes get inventory entries. Context search uses up to eight filename stems to find up to six likely unchanged callers/tests, preferring test-like paths. This is not a symbol graph. |
| Bound cost | Inspect UTF-8 regular text up to 512 KiB/file. Binary/non-UTF-8, symlinks, submodules, special entries and over-budget/complex diffs are described rather than silently interpreted. Git subprocesses have a 30-second / 24 MiB output limit; there is a roughly 24 MiB text budget and per-diff complexity/time limits. No repository-wide index is built. |
| Identify evidence | Regions have content/location-derived IDs. A revision fingerprint includes canonical root, branch, comparison endpoints and captured signatures, including selected unchanged context. It is **not** just a commit SHA. Files remain in memory for inspection. |
| Group | `PaneReview.refresh` sends eligible region excerpts (up to 4,800 characters each; approximately 86,000 characters total budget). Pi returns structured JSON: overall summary; sections with title, before, after, rationale, test evidence, question, primary and related region IDs, and reasoned links to other sections. Not every schema field is displayed by both UIs. |
| Validate and cache | TypeBox checks the shape; primary IDs must exist, be changed/supported, and belong to at most one pear. Related IDs and link indices must exist. Section identity derives from sorted primary IDs, not generated titles. Leftover changed regions become **Unassigned changes**. Recapture before accepting grouping rejects a source race. `/pear` reuses cached analysis only for the same fingerprint **and** Pi session. Bad output or a failed turn is not proof of an empty diff. |

**Questions and edits are different payloads.** A saved note preserves up to 12,000 characters of section evidence plus an optional target. Pane follow-ups can include the last six answered turns of that thread, with bounded question/answer excerpts. Apply freezes selected note IDs, checks their revisions against a fresh comparison, and the connector independently checks the working-tree fingerprint before dispatch. This reduces stale edits; it does not lock the repository while the model works.

### Storage, privacy and recovery

- Both surfaces use version-1 JSON keyed by canonical worktree path, branch (or detached identity) and comparison target. Default: `${XDG_STATE_HOME:-~/.local/state}/pear-review`; override: `PEAR_REVIEW_STATE_DIR`, outside the reviewed tree. The file includes analysis, original evidence, targets, drafts, answers, resolution/examined state, and batch/session correlations. It is private local plaintext, not encrypted storage. There is also the ordinary Pi transcript.
- Notes keep their revision and original primary hunk IDs. For discussion lookup, an exact pear ID wins; otherwise a unique new pear containing **all** original anchors can inherit the discussion. A partial or ambiguous split does not silently attach feedback to unrelated code. Revision-specific inline cards are not a replacement for historical discussion.
- Saves use a private temp file, exclusive PID lock, previous-content comparison and atomic rename. Invalid/incompatible data is left untouched; concurrent conflicting writes fail rather than merge. Back up incompatible state before moving it aside. Remove a stale lock only after closing users of the review and verifying its owner is no longer active.
- Batches can be queued, running, completed or interrupted. On reopen, unfinished work is treated as interrupted, retaining any correlated replies. A **known pre-dispatch refusal** can restore an edit to the draft list; an uncertain dispatch is **never automatically replayed**. Check the worktree and Pi transcript before retrying. One reviewer in one worktree is the supported mental model, not collaborative editing.
- Local capture does **not** mean local inference. Opening a changed comparison can send source excerpts to the user's configured Pi model, with its normal authentication, billing and provider policies. Non-ignored untracked files may contain secrets. Review ignore rules, model access and local state retention before using this on a private repository.

## 3. The other shipped interface: `/review`

Do not advertise the union of the two interfaces as if every feature were accessible from `/pear`. `/review` uses Pi overlays, pickers and editors rather than the separate pane. It shares capture, evidence validation and state structures; its grouping calls the configured model registry directly, whereas its submitted comment batches use the Pi conversation.

| Legacy capability | How it differs from the connected pane |
|---|---|
| Scope and navigation | `/review` opens working changes; `/review committed` or `b` chooses a base; `u` returns to uncommitted. Wide overview shows list/detail; narrow view drills down. `j/k` or arrows navigate, `[` / `]` page detail, `Tab` toggles discussion, `Esc` backs out. |
| Inspect and link | Enter opens an evidence picker: primary/related hunk, unchanged context or full captured file when available, including deleted preimages. The pager supports single-line scroll, `<`/`>` or page keys, Space forward, Home/End. Detail exposes test evidence, check questions and cross-section links; `l` follows a link. |
| Track coverage | `m` toggles **examined** independently of thread resolution. Changed source or regrouping conservatively clears examined marks. The list shows draft and answer counts. |
| Draft and reorganize | `c` chooses Question (including observations), Edit request or **Regroup**. `t` reads revision-labeled history, drafts a reply, edits/removes unsent drafts, or resolves/reopens a thread. Earlier/unmatched discussion remains accessible, including read-only follow-ups. Regroup feedback requests a new organization; it is not a code change. |
| Dispatch and inspect history | `s` previews and confirms **all unsent** notes as one batch; `B` shows submitted batches. Browsing/drafting can continue. `pear_review_reply(batch, comment, answer)` routes each answer; `pear_review_file` reads bounded numbered lines from the captured file. A committed read-only batch permits only these two tools. A batch containing edit requests uses normal Pi tools. |
| Refresh and recover | `r` refreshes/retries. Grouping is abortable; stale output is rejected. Following edits or answered regroup requests, the extension refreshes. During committed review it keeps the pinned comparison and points to `u` to inspect worktree fixes. Prior evidence and interrupted batches survive reopening the same scope. |

## 4. What a release artifact must contain

**Current manifest, not a proposed architecture:** ESM npm package `pear-review@0.1.0`, keyword `pi-package`. `pi.extensions` points at **`./src/index.ts`**; `bin.pear-review` points at **`dist/pane.js`**. The `bin` is the attach client, not a substitute for `/pear`. `tsc -p tsconfig.build.json` emits JS under `dist` and rewrites relative TypeScript import extensions. `prepack` builds before packing. Runtime dependencies are `diff@8.0.4`, `typebox@1.3.27` and `@earendil-works/pi-tui@1.6.0`. The coding-agent host is a `*` peer; the development/test version is `1.6.0`. A wildcard peer is not evidence of compatibility with every Pi release.

| Concern | Current answer |
|---|---|
| Run from a checkout | Git, Node ≥22.19 per manifest, interactive Pi with a configured model, Unix-like socket support. `npm ci && npm run build`, then `pi install "$PWD"`; alternatively start Pi with `-e /absolute/path/to/pear-review`. Run `/pear` **in the repository to review**, not necessarily the extension checkout. tmux is optional; a second interactive terminal is needed for manual attach. |
| What goes in the tarball? | `files` includes `src`, `dist`, `README.md`, plus npm's manifest inclusion. A local `npm pack --dry-run --json` reported 26 entries: 12 `.ts`, 12 `.js`, README and manifest; ~78 KB packed, ~276 KB unpacked, no bundled dependencies. No test fixtures, review state, screenshots, or handoff docs. This measured the working tree, not a registry artifact. |
| What does not exist here? | No remote PR integration, server deployment, standalone authentication/provider configuration, repository hosting, multi-user synchronization, automatic test suite execution, or native Windows connector. No license file or manifest license, repository or issue-tracker fields were present in the inspected checkout. The project README describes it as unpublished; registry name availability has not been checked. |
| What can a release engineer verify? | `npm run check`, `npm test`, `npm run build`, `npm pack --dry-run --json`. For this brief, type-check and all **25 deterministic tests** passed on Node 25.2.1; prepack built successfully. Tests cover Git scopes, validation, persistence/staleness, connector routing and permissions, diff rendering/navigation, inline editors, and whole-pear background navigation at 80 and 140 columns. These are not fresh-install, minimum-Node or cross-OS certifications. |
| What needs a real model? | `test/pane_smoke.py` exercises a real two-terminal Pi flow; `test/smoke.py` exercises legacy `/review`. They create disposable repositories/state, require Python 3 + a Unix PTY and configured Pi, and incur model usage. `PEAR_SMOKE_MODEL` selects a model; `PEAR_SMOKE_EDITS=1` additionally authorizes a fixture edit. Neither live smoke was rerun for this handoff. |

**Source map for the next agent** (paths relative to repository root):

| Area | Where to look |
|---|---|
| Package discovery, build and export | `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.build.json` |
| Session hooks, command registration, result tools | `src/index.ts` (both commands registered; legacy batch lifecycle), `src/connector.ts` (pane server, launch, job and tool gating), `src/wire.ts` (IPC) |
| Evidence and identity | `src/git.ts` (capture, snapshots, context heuristic); `src/analysis.ts` (schema, validation, section IDs and legacy grouping); `src/state.ts` (storage, anchors, history and batches) |
| Connected pane | `src/pane-review.ts` (group/ask/apply orchestration); `src/pane.ts` (TTY lifecycle, keyboard focus, cards and menus); `src/diff-pane.ts` (projection, wrapping, pairing, aligned editors and rendering); `src/pear-layout.ts` (summaries, counts, badges) |
| Legacy and verification | `src/review.ts`, `src/ui.ts`; `test/{review,ui,pane,diff-pane}.test.ts`; the two Python smoke scripts above. See also the root `README.md` and `docs/design-decisions.md`. |

## 5. Decisions to put to the packaging agent

1. **Who installs v1?** If the audience already uses Pi, the smallest change is one Pi-discoverable npm package carrying extension **and** pane, using the manifest that already exists. If the audience is any Git user, specify how a standalone product would obtain an agent session, credentials, permissions and transcript before choosing a binary packager. A bundled Node executable alone does not solve those problems.
2. **What compatibility is promised?** Pick and test a Node/Pi version range and OS/terminal matrix. Exercise tmux success *and* manual attach, narrow terminals, Unicode/monochrome, package paths with spaces, stale sockets and state upgrades. Decide whether Windows is out of scope or requires an IPC/launcher adaptation. Decide whether `/review` is supported, deprecated, or retained until its unique features have equivalents.
3. **Can a pristine consumer install the exact bits being released?** The inspected worktree had untracked renderer/layout source and a renderer test. Capture the intended source in version control before making a tag. Build from a clean checkout, pack an actual tarball, install it **outside the checkout without dev dependencies**, and exercise discovery, both commands, attach, Ask, explicit apply and reopen. A dry run or a test that imports `src` does not establish that consumer path. Verify the bin behavior, artifacts and README links from the tarball.
4. **What must be clear before distribution?** Choose package name/scope, license, ownership, support/issue links, and version/release policy. Document what reaches the model, what remains on disk, what authorizes edits, and how to recover or delete state. Check disclosure permission for the example repository, code and screenshots; the images are suitable for this internal handoff, not automatically cleared for a public listing. Reshoot the stale scroll hint for public docs, and host or package images deliberately if the published README uses them.

**Suggested opening prompt for the next agent:** “Given this implementation, compare a Pi-first npm release, a source-checkout distribution, and an independent CLI. For each, say exactly what the reviewer installs and launches, which existing component handles inference and edits, what would have to change, and how we could prove a clean install works. Recommend the smallest first release that preserves the read-only Ask / explicit Apply distinction. Separate decisions we must make now from features we can defer.”
