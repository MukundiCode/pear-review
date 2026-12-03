# Pear Review

Pear is a keyboard-first Node terminal app for reviewing a local Git comparison by behavior. A **pear** groups related changes across files. Start **`/pear` in Pi**: the connector opens a separate terminal UI, but grouping, questions, and explicitly authorized edits use the **launching conversation**, not a second agent or a separate model login. Ground truth is the captured diff, not the explanation.

## Install

Requires Git, Node ≥22.19, and interactive **Pi 1.6.0** (the tested version). For a local checkout, run:

```sh
npm ci
npm run build
pi install "$PWD"
```

Start or restart Pi in the **repository to review**, then enter `/pear`. To try without installation, launch `pi -e /absolute/path/to/pear-review` there instead. In tmux, `/pear` requests a horizontal split. In other terminals (or if splitting fails), run the exact attach command Pi displays in a second pane. Keep Pi open. No global `pear-review` binary is required. The connector currently requires a Unix-like OS. This package has not been published to npm.

## Reviewing in the connected pane

- **j/k** selects a pear. Wide terminals show its explanation and hunks alongside the list; **Enter/Tab** focuses the diff (and opens it in narrow panes). **f** on a hunk shows all captured diff hunks for that file. **Esc** returns to the same line. A colored gutter matches the pear’s list marker; `┃` denotes the active pear, `│` another pear. `+` and `-` describe the change independently. Customize the ANSI-256 palette with `PEAR_COLORS=81,215,141,114` or set `NO_COLOR` in the pane environment.
- **?** asks about the selected pear immediately. **t** reads its discussion; **T** includes older or unmatched threads. Grouping and questions are read-only turns. You can browse while Pi works. One request runs at a time; if Pi is already busy, wait and retry. **r** refreshes/retries grouping.
- **c** from the list drafts a whole-pear change. From the diff, **c** targets the current numbered line; use **v**, move within the hunk, then **c** for a range. Minus-prefixed line numbers refer to the preimage. **A** previews drafts; Space toggles inclusion and Enter explicitly applies the checked requests. Pi edits the working tree under its normal permissions. Inspect the refreshed diff and the correlated replies. In discussion use **[ / ]** to choose a thread and **x** to resolve/reopen it. A reply does not automatically resolve feedback.
- **b** switches between working changes and a merge-base-to-HEAD comparison. Applied edits never change the pinned commit; choose Working tree to see them. **q** or Ctrl-C exits the pane. Closing the pane does not cancel an already authorized edit in Pi. Check the tree and Pi transcript after an interruption; Pear never replays an uncertain edit.
- The connector uses a private local socket and closes it on session shutdown. Do not share the attach command or use multiple panes to modify the same review simultaneously. Cached grouping is keyed to the revision and Pi session.

For an opt-in, model-backed two-terminal test, run `npm run build && PEAR_SMOKE_EDITS=1 python3 test/pane_smoke.py`. It creates its own temporary repo and review state. `npm test` does not require credentials.

Opening a changed comparison sends bounded source excerpts to **your selected Pi model** using Pi's configured authentication; model usage is billed as usual. Non-ignored untracked files are in scope. Check `.gitignore` before reviewing private material. There is no separate account, server, or repository index.

## Legacy `/review` workflow

The previous in-Pi UI remains available as `/review`. The following walkthrough and verification notes refer to that UI rather than the standalone `/pear` pane.

1. `/review` compares **HEAD → saved working tree**, including staged, unstaged and non-ignored untracked content. `b` (or `/review committed`) selects a local or remote-tracking base ref. That review compares **merge base → HEAD**. No fetch or checkout takes place.
2. Use **↑/↓** or **j/k** to select a section. **Enter** opens its evidence picker (on a narrow terminal, the first Enter opens detail). Inspect a hunk, unchanged context, or the full captured file. Deleted files show their preimage. **[ / ]** page through detail; **Esc** goes back. **l** follows a related section. Unsupported, omitted and unclassified changes are visible under **Unassigned changes**.
3. **m** toggles examined status. **Tab** switches between details and discussion. **c** creates a draft: **Question** also covers observations, **Edit request** authorizes the requested code change, and **Regroup** changes only the organization of the review. Use **t** to read a thread, reply, edit/remove an unsent draft, or resolve/reopen the thread. Leaving the editor with Escape cancels that edit.
4. **s** previews and explicitly sends all unsent comments as one batch to this Pi session. Continue navigating or drafting while Pi works. One batch may be outstanding per session; **B** shows batch history. Answers route by batch and comment ID, not selection. Prior replies and evidence are labeled by revision. Read-only batches restrict the agent to inspection/reply tools. Edits use normal Pi tools and permissions, not a sandbox.
5. After an editing batch settles, the comparison refreshes. In committed mode the committed comparison stays selected: **u** opens the uncommitted changes. **r** checks for external edits or retries failed analysis. The extension never commits, pushes, stashes, or switches branches. Close with **Esc** from the overview (or the wide view).

### Two-minute walkthrough

In a small Git repo with at least one commit, change two unrelated return values in separate functions. Open `/review`, inspect each explanation, and draft “What does the caller see now?” in each section. Send the batch, then move to a different section. Open **t** in each original section to read the answer. Mark just one section examined, leave another unsent draft, quit Pi, and reopen the same repository, branch and comparison. The draft and review state should still be there. For a real automated version using a disposable repo, see `test/smoke.py`.

## Storage and recovery

State is versioned JSON in `${XDG_STATE_HOME:-~/.local/state}/pear-review`, keyed by canonical worktree path, branch and comparison target. Set `PEAR_REVIEW_STATE_DIR` to override (must be outside the reviewed tree). Files are private to the OS user and contain drafts, answers and selected source excerpts. Cached analysis is reused only when the captured content fingerprint matches. Full files stay in memory, not in a second transcript. Select the same base to reopen a committed review.

Drafts keep their original evidence. On a clear merge they can follow the combined section; ambiguous splits or removed sections go under **Earlier / unmatched discussion**. Source or grouping changes conservatively clear examined marks. Resolving a thread is always manual.

An interrupted batch stays in history with its frozen comments and any answers received. **It is not replayed.** Inspect the working tree and transcript before drafting a new request. Invalid state is not overwritten: back up the indicated file and move it aside to start fresh. Avoid editing the same review in two Pi processes; conflicting saves are refused. If a crash leaves a `.lock`, close all Pi processes using that review and remove just that lock after verifying the owner PID is no longer active.

## Development and checks

```sh
npm ci
npm run check
npm test
# Optional: real Pi + configured model, using a temporary Git repo and review-state dir.
python3 test/smoke.py
PEAR_SMOKE_EDITS=1 python3 test/smoke.py   # also request an edit during committed review
```

Set `PEAR_SMOKE_MODEL=provider/model` to override the smoke test model. The PTY smoke test uses Unix/Python 3 and incurs model usage. Unit tests use temporary Git repositories and deterministic model responses, not network access. `src/git.ts` captures and fingerprints evidence, `analysis.ts` validates model output, `state.ts` manages threads and atomic storage, `review.ts` handles refresh, and `index.ts` connects the TUI to the session lifecycle.

### What was verified

- TypeScript checked against Pi 1.6.0. Six local tests cover Git scopes (including an unborn branch), evidence validation, interrupted batches, persistence, regrouping, stale snapshots and narrow/wide navigation.
- A real Pi 1.6.0 terminal and configured model analyzed the two-file fixture, accepted a batch spanning two sections, and returned both correlated answers after navigation. A separate explicit edit changed the fixture during committed review; the original comparison stayed pinned and **u** opened the resulting working-tree review. This also passed from a runtime-only local package installation.
- Narrow-terminal layout and recovery cases were tested deterministically, not with a live model on every path. Busy-session queueing uses Pi's follow-up API; that case was not independently exercised in the live smoke test.

### Limits

- Local Git only. Before the first commit, uncommitted mode compares against the empty tree. No remote PR integration, automatic test execution, or line-by-line comments.
- UTF-8 regular text files up to 512 KiB are inspectable. Special entries, binaries and expensive diffs are listed rather than analyzed. Git metadata commands have a 30 s / 24 MiB limit; failures are reported. Text capture has a 24 MiB budget. The model sees bounded excerpts, including up to six likely unchanged callers/tests found by name. This is not exhaustive dependency analysis.
- Section titles and rationale are model judgments. Structured output and reference membership are checked; those checks cannot prove a behavioral claim. Unavailable models, malformed responses, and source races leave inspectable evidence with a retry notice.
- The session supports investigation in one local worktree, not collaborative or concurrent editing. A batch interrupted before the reply tool runs may have an answer in the Pi transcript but not in its section thread.
