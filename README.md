# Pear Review

Pear is a keyboard-first Node terminal app for reviewing a local Git comparison by behavior. A **pear** groups related changes across files. Start **`/pear` in Pi**: the review opens inside the same terminal. Grouping, questions, and explicitly authorized edits use the **launching conversation**, not a second agent or a separate model login. Ground truth is the captured diff, not the explanation.

## Install

Requires Git, Node ≥22.19, and interactive **Pi 1.6.0** (the tested version). For a local checkout, run:

```sh
npm ci
npm run build
pi install "$PWD"
```

Start or restart Pi in the **repository to review**, then enter `/pear`. To try without installation, launch `pi -e /absolute/path/to/pear-review` there instead. Pear covers the current terminal viewport, including the chat and Pi footer. It yields to host dialogs and returns automatically when they close. Press **q** outside text entry (or **F10 → File → Close review** while typing) to return to Pi. Open `/pear` again to resume, including a pending answer or authorized Apply. There is no standalone executable, attach command, or socket. This package has not been published to npm. If Pi cannot find `/pear`, check `pi list`, build the checkout, then `/reload`. If grouping fails, verify a model is selected and `pear_result` is enabled; press **r** to retry grouping, not an edit.

**Try a complete review:** change a file, run `/pear`, select a pear, press **?**, type a question and **Ctrl+S**. Browse while the answer arrives. For an edit, press **A**, **n**, describe the change and **Ctrl+S** to save locally. Press **A** again, inspect/check the requests, then **Enter** to authorize only the checked edits. Answer any Pi permission dialog normally. Inspect the refreshed diff, **q** to Pi, then `/pear` to resume.

## Five-minute display walkthrough (`/pear`)

1. Inside Pear, click **View → Themes…** or press **P**. Type `GitHub`, use the arrows to preview, then Enter to save. **Esc** cancels the preview; `✓` marks the accepted palette.
2. Press **,** for Settings. Under **Diff and layout**, toggle **Wrap lines**. Accepted changes save immediately. Under **Navigation**, leave position restoration on.
3. Press **C** to collapse the selected pear to its file index. Open **Files… (F)**, filter by path and press Enter. Only that file opens. Click another disclosure header to expand it too. This is the pear’s captured diff, **not** the whole-file `f` view.
4. On a numbered row press **?** and type an unfinished question. Without sending it, click **View → Collapse all files** (or use **F10** and the arrow keys). Look for `✎` on the file header. Quit with **q**. Reopen `/pear` on the same unchanged comparison. The palette, wrapping preference and folds remain; opening that file restores the question and caret. Only **Ctrl+S** sends it.

| Action | Pane binding |
| --- | --- |
| Open menu, including while typing | F10; arrows and Enter; Esc returns focus |
| Themes / Settings / keybindings / diagnostics | `P` / `,` / `K` / `D` |
| Wrap / numbers / layout / sidebar | `W` / `#` / `d` / `s` |
| Collapse / expand all files **in this pear** | `C` / `E` |
| File picker / toggle focused disclosure | `F` / Enter |
| Previous / next file; previous / next change | `{` / `}`; `[` / `]` |
| Find in captured diff; next / previous match | `/`; `n` / `N` |
| Filter pears by title or path; clear filters | `g`; `G` |
| Copy location / selected code or latest answer from the open Ask card | `Y` / `y` (use **File → Copy** while typing) |
| Unsent compositions / connection status | `U` / `I` |

Pi fullscreen mode routes clicks to Pear; regular mode leaves mouse input to terminal scrollback. Narrow views show one **Menu** button. Use F10, arrows and Enter for every menu. Pi owns the terminal in both modes. Copy uses `pbcopy` (macOS), `wl-copy` (Wayland), or `xclip` (X11); if unavailable, use the terminal’s selection override (often Shift+drag).

### Preferences, themes and resume

Global version-1 JSON: `${XDG_CONFIG_HOME:-~/.config}/pear-review/preferences.json`. The default is **Inherit host/terminal**: Pear uses Pi text styling with built-in diff accents. The picker includes all 65 bundled presets in the [Shiki theme catalog](https://shiki.style/themes) for `@shikijs/themes` 4.6.1. Press **P** and filter by display name or catalog ID (for example, `Rosé Pine Dawn` or `rose-pine-dawn`). They style Pear only; `NO_COLOR` keeps disclosure, signs, borders and selection without color. The selected color data ships in the package; neither a highlighter nor the theme collection is needed at runtime. After upgrading the pinned collection, update its upstream notices and run `npm run themes:update` to regenerate the data. Upstream credits and individual license texts are in [THEME-NOTICES](THEME-NOTICES).

Defaults: unified, wrapping and line numbers on, sidebar shown, compact explanations, folded unchanged gaps, initially expanded files, restore position on. Sidebar width is automatic. A narrow split view falls back to unified without saving that fallback. To add shortcuts, include e.g. `"bindings": {"alt+t": "P", "alt+f": "F"}` in the preferences JSON and reopen. Values are menu action keys; extra bindings do not replace the defaults or consume editor text.

**Reset preferences** does not touch reviews or drafts. Invalid config is reported and normal saves are blocked; fix the file and reopen, or explicitly reset to back up the invalid original. Concurrent writes are refused. An unknown theme ID uses Inherit until another theme is accepted.

Per-review `*.json.view` files beside review state hold folds, logical positions and unsent input (private, debounced autosave; also saved on normal close). Compositions keep their original revision: **Agent → Unsent compositions…** can recover text without sending or retargeting it. Read and continue Ask conversations in their original cards with **?**; there is no separate answers screen in `/pear`. The first `/pear` in a session starts in working changes. Reopening during that runtime restores even a committed comparison; after a restart select its base explicitly.

## Reviewing inside Pi

- **j/k** selects a pear. Wide terminals show its explanation and hunks alongside the list; **Enter/Tab** focuses the diff (and opens it in narrow panes). **f** on a hunk shows all captured diff hunks for that file. **Esc** returns to the same line. A colored gutter matches the pear’s list marker; `┃` denotes the active pear, `│` another pear. File headers show `+added −deleted` counts for the displayed hunks; lighter `@@` dividers separate hunks within a file. A one-line breadcrumb keeps the path visible while scrolling. Added code is green (`+`), deleted code red (`−`); the cursor `▶` and inverse line numbers leave those signs intact in monochrome. In whole-file view, press **e** on a folded gap to inspect unchanged lines between hunks. Use **View → Themes…** for color customization. `PEAR_COLORS` only affects inherited ownership swatches.
- **s** hides or restores the pear sidebar. Its `+N −M` counts cover the pear’s primary hunks, not every change in the file. **d** switches between unified (default) and side-by-side: Before on the left, After on the right. In diff focus, **]** and **[** jump between contiguous blocks of added/deleted lines. Even one unchanged line separates two stops inside the same `@@` hunk. After the last block in a file, **]** goes to the first change in the next file shown in the pear (whole-file view stays within one file). At a pear boundary, **]** continues to the first change of the next pear and **[** returns to the last change of the previous pear. Pears without changed lines are skipped. Navigation stops at the ends of the review; whole-file view never leaves its file. Use **←/→** to target either side of a replacement and **j/k** to move through wrapped screen rows. If the diff pane is narrower than 48 columns, Pear temporarily shows unified view; hide the sidebar or widen the terminal for two columns.
- Changed lines have full-width sage/rose bands (per side in split view). The change block under the diff cursor has a brighter tint to distinguish it from surrounding edits. The `▎` stripe marks a change independently of the pear swatch. Long code wraps with `↪`; requesting a change from a continuation still targets the original source line.
- Pear explanations wrap to the pane width and collapse after three lines. **z** expands or collapses the selected explanation; `<` scrolls up and `>` scrolls down when the expanded explanation is longer than the screen. The list’s rightmost glyph is **●** open, **✦** unread answer, **◐** addressed by Pi, or **✓** all threads resolved by the reviewer. Reading an answer in the focused Ask card clears its unread flag; selecting the pear does not.
- In diff focus, **?** opens Ask beneath the cursor (on the focused side in split view). **Enter** inserts a newline, **Ctrl+S** sends the question, and **Esc** cancels without moving the cursor. Ask uses a borderless, cyan-accented card in the selected column. **z** folds/unfolds it when the input is empty (**Ctrl+Z** while typing keeps the draft). A sidebar badge such as `✦1` counts distinct answered Ask threads, even after reading them. After sending an inline question, the card stays on the selected row: read Pi’s answer, type a follow-up, and send again with **Ctrl+S**. With an empty follow-up, `<` and `>` scroll the chat up and down. While typing, they insert literal characters; Page Up/Down still scroll without changing the draft. After sending a question, **Esc** returns keyboard focus to the diff and leaves the chat card attached to its original line, even while Pi is answering. Press **?** back on that line to continue the conversation. Questions still concern the pear; saving an edit request does not apply it.
- From the list, **?** opens **✦ Ask this pear** beneath the summary, above the diff. **Enter** inserts a newline; **Ctrl+S** sends and returns focus to the list. Browse with **j/k**: the original pear shows **◐** while Pi answers and keeps its thread when you return. `<` and `>` scroll the bounded conversation from the list or an empty follow-up, **?** focuses the follow-up input, and **z** folds or expands the card (**Ctrl+Z** preserves text while typing). **Esc** leaves the input and returns to the list, canceling unsent text. In the diff, **?** still asks at the cursor. Grouping and questions are read-only turns. You can browse while Pi works. One request runs at a time; if Pi is already busy, wait and retry. **r** refreshes/retries grouping.
- To request an edit, select a pear or numbered line (use **v** for a range within one hunk), open **Agent → Prepare / apply edits… (A)**, and press **n**. In the edit card, **Enter** inserts a newline and **Ctrl+S** saves the request locally without sending it. Open **A** again, check the requests with Space, then press Enter to explicitly apply them. A `−` line number targets the preimage. Inspect the refreshed diff and Pi transcript for the result. Ask itself remains read-only.
- **b** switches between working changes and a merge-base-to-HEAD comparison. Applied edits never change the pinned commit; choose Working tree to see them. **q** outside the composer or Ctrl-C inside Pear returns to Pi. Closing the review does not cancel an already authorized edit. Check the tree and Pi transcript after an interruption; Pear never replays an uncertain edit.
- The live binding is session-specific; it is never looked up by repository. Saved reviews are local to the worktree, branch and comparison, with conflicting writes refused. Cached grouping is keyed to the revision and Pi session.

If the repository switches branches while Pear is open, close Pear, `/reload` in Pi and run `/pear` for the new branch. **r** refreshes the current comparison, not a different branch.

For an offline native Pi terminal check, run `npm run build && PEAR_SMOKE_SHELL=1 python3 test/pane_smoke.py`. For a real model-backed Ask **and an edit to a disposable fixture**, run `npm run build && python3 test/pane_smoke.py`. Both isolate review data. Set `PEAR_SMOKE_TUI=regular` to test scrollback mode. `npm test` does not require credentials. See [the adapter guide](docs/integrations.md) for boundaries, lifecycle, and package verification.

Opening a changed comparison sends bounded source excerpts to **your selected Pi model** using Pi's configured authentication; model usage is billed as usual. Non-ignored untracked files are in scope. Check `.gitignore` before reviewing private material. There is no separate account, server, or repository index.

## Legacy `/review` workflow

The previous in-Pi UI remains available as `/review`. The following walkthrough and verification notes refer to that UI rather than the primary `/pear` component.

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

### Native `/pear` verification

Tested on macOS with Node 25.2.1 and Pi 1.6.0. A packed, runtime-only installation opened through `pi install` in a clean Pi profile. Fullscreen routed a File-menu click; regular mode used the keyboard. Both survived resize, close, `/reload` and reopen. The same packed code, loaded with `-e` in a configured Pi session, grouped a disposable repo, answered a question after close/reopen, changed a fixture file only after explicit Apply and a host confirmation, refreshed the revision, and restored unsent text. Separate deterministic tests cover routing while navigating, concurrent binding isolation, stale results, interrupted/uncertain delivery and committed comparisons. These were not all exercised with two concurrent live models. No package was published.

### Historical verification of the legacy `/review` interface

- TypeScript checked against Pi 1.6.0. Six local tests cover Git scopes (including an unborn branch), evidence validation, interrupted batches, persistence, regrouping, stale snapshots and narrow/wide navigation.
- A real Pi 1.6.0 terminal and configured model analyzed the two-file fixture, accepted a batch spanning two sections, and returned both correlated answers after navigation. A separate explicit edit changed the fixture during committed review; the original comparison stayed pinned and **u** opened the resulting working-tree review. This also passed from a runtime-only local package installation.
- Narrow-terminal layout and recovery cases were tested deterministically, not with a live model on every path. Busy-session queueing uses Pi's follow-up API; that case was not independently exercised in the live smoke test.

### Limits

- Local Git only. Before the first commit, uncommitted mode compares against the empty tree. No remote PR integration, automatic test execution, or line-by-line comments.
- UTF-8 regular text files up to 512 KiB are inspectable. Special entries, binaries and expensive diffs are listed rather than analyzed. Git metadata commands have a 30 s / 24 MiB limit; failures are reported. Text capture has a 24 MiB budget. The model sees bounded excerpts, including up to six likely unchanged callers/tests found by name. This is not exhaustive dependency analysis.
- Section titles and rationale are model judgments. Structured output and reference membership are checked; those checks cannot prove a behavioral claim. Unavailable models, malformed responses, and source races leave inspectable evidence with a retry notice.
- The session supports investigation in one local worktree, not collaborative or concurrent editing. A batch interrupted before the reply tool runs may have an answer in the Pi transcript but not in its section thread.
