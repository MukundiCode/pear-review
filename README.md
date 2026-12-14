# Pear Review

Pear helps developers review changes written by coding agents. It groups related changes across files into a *pear*: one explanation of what changed, alongside the diff that supports it. You can ask about either without leaving your Pi session.

## Demo (1:21)

https://github.com/user-attachments/assets/73a619f2-1d9c-42be-a086-4125938aa32c

## Install and open your first review

You'll need Git, Node.js 22.19 or later, npm, and interactive Pi with a model configured.

### Install a tagged release from GitHub

To install Pear Review pinned to `v0.2.0`, run this in your terminal:

```sh
pi install git:github.com/MukundiCode/pear-review@v0.2.0
```

For a different version, choose a [published release tag](https://github.com/MukundiCode/pear-review/tags) and replace `v0.2.0` in the command with that tag.

### Install from a local checkout

Clone [`MukundiCode/pear-review`](https://github.com/MukundiCode/pear-review), then run these commands from the root of the checkout:

```sh
npm ci
npm run build
pi install "$PWD"
```

Keep the local checkout in place; Pi loads it from that directory.

### Open a review

Start `pi` in the Git repository **you want to review**. If Pi was already running there when you installed Pear, run `/reload` in that session to load the extension. Then run:

```text
/pear
```

The first review shows committed changes from the common ancestor with `master` (or `main` if there's no `master`) to `HEAD`. If there's no default base, common ancestor, or first commit, Pear opens **Working tree** instead. Press `b` to choose another branch or switch to **Working tree** for saved, uncommitted changes, including non-ignored untracked files.

## Using Pear

Select a pear to read its explanation. Press `Enter` to inspect the diff, then `?` on a line to ask why it changed. Use `?` in the list for a question about the whole pear. Questions are read-only; asking for a fix in a question doesn't authorize one.

To leave a task for later, press `&` on a pear, line, or selected range. Type what needs to change and press `Ctrl+S`. The saved task stays in a read-only card on that pear or line. Use `<` and `>` to scroll through it, or `Esc` to dismiss the card without removing the task. Pear records it in the Pi session without asking the model or editing any files. When you quit Pi (not when you close Pear or run `/reload`), Pear writes that session’s tasks to a Markdown checklist. Press `D` to see the full checklist path, under `todos/` in the Pear state directory (normally `~/.local/state/pear-review`).

## Keyboard shortcuts

These are the defaults. Letter case matters. Menu actions can also have custom `Alt`+letter aliases in review mode.

### Browsing

| Key | Action |
| --- | --- |
| `j` / `k` or `↓` / `↑` | Move down/up through pears or diff rows, depending on focus. |
| `Enter` / `Tab` | Switch between list and diff. On a file header, `Enter` collapses or expands that file. |
| `Esc` | Leave full-file inspection, then return from the diff to the list. |
| `z` | Expand or collapse the pear's explanation; acts on an Ask card instead when one has focus. |
| `<` / `>` or `Page Up` / `Page Down` | Page through a long explanation or open discussion, otherwise move through the list or diff. |
| `[` / `]` | Jump to the previous/next change, across files and pears. |
| `F`, `{` / `}` | Pick a file in this pear, or jump to its previous/next file. |
| `C` / `E` | Collapse/expand all files in this pear. |
| `f`, `e` | In the diff, inspect all captured hunks in the current file. On an unchanged gap there, `e` unfolds or refolds it. |
| `v` | Mark a range endpoint, then move within the hunk to select lines. |
| `/`, `n` / `N` | Search the captured diff; jump to the next/previous match. |
| `g` / `G` | Filter pears by title or path / clear the filter and diff search. |
| `b`, `r` | Choose a comparison / refresh the current comparison. |
| `d`, `←` / `→` | Toggle unified/split diff. In split view, move between Before and After. |
| `s`, `W`, `#` | Toggle the sidebar, line wrapping, or line numbers, respectively. |
| `y` / `Y` | Copy selected code or the open answer / copy a file path with line number when available. |

### Questions, tasks, and history

| Where | Key | Action |
| --- | --- | --- |
| List or diff | `?` / `&` | Ask a question or write a task about this pear, line, or range. |
| Question or task editor | `Enter`, `Ctrl+S` | Insert a newline / send the question or add the task to the session checklist. |
| Ask card | `z` / `Ctrl+Z` | Fold or unfold with empty input; use `Ctrl+Z` while typing to keep the text. |
| Ask card | `<` / `>` | Scroll an existing thread with empty follow-up input; otherwise these are ordinary text while typing. |
| Editor | `Esc` | Leave without sending. Clears a new question, whole-pear reply, or unsaved task; an existing line thread keeps its follow-up pinned. |
| Review | `U` | Recover unsent text; older revisions can be inspected and copied rather than applied to a new target. |
| Review | `H` / `J` | Browse this pear's discussions / all history for the comparison, including historical edit reports. Filter the list and press `Enter` to read a turn. |
| Saved turn | `j` / `k`, `↓` / `↑`, `Page Up` / `Page Down` | Scroll the original request, evidence, and response. |
| Saved turn | `y`, `x`, `Esc` | Copy the turn, resolve/reopen its thread, or return to the index. |

### Menus and session

| Key | Action |
| --- | --- |
| `F10` | Open the menu, including while typing, or dismiss an open picker. While typing, use **File → Copy selected code or answer** to copy an answer. |
| `↑` / `↓`, `Enter`, `Esc` | Select, accept, or cancel in pickers. Type to filter searchable lists. `←` / `→` switches menu categories. |
| `P`, `,` | Preview themes (`Enter` saves, `Esc` cancels) / open settings. |
| `K`, `I`, `D` | Show keybindings, connection status, or diagnostics. |
| `q` / `Ctrl+C` | Return to Pi. `q` works while browsing or reading a saved turn; use `Ctrl+C` to close even from an editor and retain unsent text. |

## Practical details

Pear runs inside interactive Pi (tested with 1.6.0), not as a standalone app. It sends source excerpts to the current session's model using Pi's authentication. Committed reviews use captured source; working-tree questions can also use Pi's built-in read-only tools. Large or binary files may lack an explanation.

Pear saves grouping, discussions, folds, position, and unfinished input locally per worktree, branch, and comparison. Theme, layout, display and navigation preferences, and key aliases are global. `D` shows the actual state and settings paths.

Report problems to the maintainer who supplied the checkout; include the versions shown in `D` and steps to reproduce. This checkout declares no project license. Bundled Shiki theme colors retain their [third-party licenses and credits](THEME-NOTICES).
