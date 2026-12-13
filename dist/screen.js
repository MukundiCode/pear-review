import { sliceByColumn, visibleWidth, wrapTextWithAnsi, } from "@earendil-works/pi-tui";
import { readFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { actions, groups, Picker, themeSelector, settingsSelector, } from "./pane-controls.js";
import { anchor, matches, fileKey, editorKey, projectFiles, setFilesOpen, viewState, } from "./view-state.js";
import { preferences, defaults } from "./preferences.js";
import { themes, useTheme, themedRow } from "./themes.js";
import { displayOptions } from "./diff-pane.js";
import { branches, capture, initialBase } from "./git.js";
import { NotDispatched } from "./agent.js";
import { ReviewController } from "./controller.js";
import { clean, clip, ink, inv, diffLines, askCard, reviewJump, diffViewport, headerShade, projection, } from "./diff-pane.js";
import { destination } from "./state.js";
import { explanation, pearCard, cardViewport, pearActivity, threadIndex, pearStats, } from "./pear-layout.js";
export async function createScreen(cwd, agent, host, render, onClose) {
    let out = { columns: 80, rows: 24 };
    const load = async (base) => new ReviewController(await capture(cwd, base), agent);
    let r = await load(initialBase), idx = 0, pos = 0, detail = false, file = "", back = 0, mark = -1, busy = "", notice = "", ended = false;
    let prefs = preferences(r.snap.root);
    let mountCwd = cwd, mountEpoch = 0, deferredCheck = false, checking = false, stale = "", wrongScope = false;
    const unavailable = () => (checking ? "Checking capture…" : stale);
    let view = viewState(r.store.file), ready = false, overlay, preview = "", groupFilter = "", search = "", editorId = "", closeFailed = false;
    let hits = [];
    let saveTimer;
    const hit = (x, y, len, click) => hits.push({ x, y, end: x + len, click });
    const availableTheme = () => themes.some((t) => t.id === prefs.value.theme)
        ? prefs.value.theme
        : "inherit";
    notice =
        prefs.error ||
            (availableTheme() !== prefs.value.theme
                ? `Unavailable theme: ${prefs.value.theme}; using Inherit`
                : r.data.batches.at(-1)?.status === "interrupted"
                    ? `Outcome unknown; inspect the worktree/transcript: ${r.data.batches.at(-1)?.problem ?? "no settled result"}`
                    : "");
    let sidebar = prefs.value.sidebar, side = prefs.value.layout === "split", continuation = 0, backContinuation = 0, paneWidth = 80;
    let expandedPear = "", explanationOffset = 0, explanationLimit = 0, explanationPage = 1;
    let mode = "review", entry = "", caret = 0, ask = false, target, menu = 0, refs = [];
    let reading, readOffset = 0, readLimit = 0, historySection;
    const location = (n) => {
        const side = (s) => /^[-−]/.test(s) ? "Before " + s.slice(1) : "After " + s;
        return n.target
            ? `${n.target.path}: ${side(n.target.start)} → ${side(n.target.end)}`
            : `Whole pear: ${n.title}`;
    };
    const original = (n) => [
        location(n),
        `${n.comparison} · revision ${n.revision}`,
        n.text,
        n.target?.excerpt,
        n.evidence,
    ]
        .filter(Boolean)
        .join("\n");
    function openHistory(section) {
        historySection = section;
        reading = undefined;
        const index = threadIndex(r.rows, r.data.comments);
        const threads = section ? [index.get(section)] : [...index.values()];
        picker(section ? "Pear threads · select turn" : "All history · select turn", threads
            .flatMap((group) => [...(group?.values() ?? [])].flat())
            .map((n) => ({
            label: `${r.data.resolved.includes(n.thread) ? "✓" : n.unread ? "✦" : n.answer ? "◐" : "●"} ${n.outcome ? n.outcome.status + " · " : ""}${n.title} · ${location(n)} · ${n.text}`,
            run: () => {
                reading = n;
                readOffset = 0;
            },
        })), true);
    }
    let composing;
    let chatThread, chatOffset = 0, chatFolded = false, chatPending = "", chatError = "";
    let pin;
    const row = () => r.rows[idx];
    const groupCards = new Map();
    // Unlike line threads, a whole-pear conversation has exactly one anchor per revision.
    const groupThread = (section = row()) => `pear:${r.snap.revision}:${section?.id}`;
    let pendingGroup = "";
    function groupCard(create = false) {
        const thread = groupThread();
        let card = groupCards.get(thread);
        if (!card && (create || r.data.comments.some((n) => n.thread === thread))) {
            card = {
                folded: !create,
                offset: -1,
                page: 1,
                text: "",
                caret: 0,
                error: "",
            };
            groupCards.set(thread, card);
        }
        return card;
    }
    let savedTask;
    function visibleTask() {
        const e = savedTask?.editor;
        if (mode !== "review" || !e || e.pear !== row()?.id ||
            e.revision !== r.snap.revision || e.file !== file || e.detail !== detail)
            return;
        const line = detail && lines()[pos];
        if (!detail || (line && matches(line, e.anchor)))
            return savedTask;
    }
    function focusGroup() {
        savedTask = undefined;
        const card = groupCard(true);
        card.folded = false;
        entry = card.text;
        caret = card.caret;
        ask = true;
        target = undefined;
        composing = row();
        mode = "input";
    }
    // Copy from the current Ask card; never switch views to find an answer.
    function cardAnswer() {
        const thread = mode === "input" && ask
            ? detail
                ? chatThread
                : groupThread()
            : mode === "review" && !detail && !visibleTask() && groupCard()?.folded === false
                ? groupThread()
                : undefined;
        if (thread)
            return r.data.comments.findLast((n) => n.thread === thread && n.answer)
                ?.answer;
    }
    const expanded = new Set();
    const diffScroll = {};
    let lineCache;
    const pearCache = new WeakMap();
    const rawLines = (pear = idx) => {
        const rows = r.rows;
        if (!file) {
            let cache = pearCache.get(rows);
            if (!cache) {
                cache = new Map();
                pearCache.set(rows, cache);
            }
            let result = cache.get(pear);
            if (!result) {
                const primary = new Set(rows[pear]?.primary);
                result = diffLines(r.snap.regions.filter((g) => primary.has(g.id)), rows, r.snap.files);
                cache.set(pear, result);
            }
            return result;
        }
        if (!lineCache ||
            lineCache.rows !== rows ||
            lineCache.idx !== pear ||
            lineCache.file !== file) {
            lineCache = {
                rows,
                idx: pear,
                file,
                lines: diffLines(r.snap.regions.filter((g) => g.path === file && !g.context), rows, r.snap.files, file
                    ? prefs.value.foldContext
                        ? expanded
                        : new Set(r.snap.regions
                            .filter((g) => !expanded.has(g.id))
                            .map((g) => g.id))
                    : undefined),
            };
        }
        return lineCache.lines;
    };
    let visibleCache;
    function lines(pear = idx) {
        const source = rawLines(pear);
        if (file)
            return source;
        if (visibleCache?.source !== source)
            visibleCache = projectFiles(source, view.data.folds, r.rows[pear]?.id, prefs.value.filesExpanded);
        return visibleCache.lines;
    }
    const clamp = (n, count) => Math.max(0, Math.min(n, count - 1));
    const wide = () => out.columns >= 90;
    const list = (items, height, sel) => {
        const start = Math.max(0, sel - height + 1);
        return items
            .slice(start, start + height)
            .map((x, i) => (i + start === sel ? inv("› " + x) : "  " + x));
    };
    function frame(columns, rows, hostLine = (s) => s) {
        out = { columns, rows };
        hits = [];
        useTheme(preview || availableTheme());
        displayOptions(prefs.value.wrap, prefs.value.numbers);
        const w = Math.max(1, out.columns || 80), h = Math.max(1, (out.rows || 24) - 4), split = wide() && sidebar && !file ? Math.min(60, Math.floor(w * 0.38)) : 0;
        const wrap = (s, width = w) => wrapTextWithAnsi(clean(s), width);
        let body = [], help = "", title = "PEAR  " + clean(r.snap.comparison);
        const inline = mode === "input" && detail;
        const groupInput = mode === "input" && !detail && ask;
        const groupEdit = mode === "input" && !detail && !ask;
        const wrapped = (s) => s.split("\n").flatMap((line) => wrap(line));
        if (reading) {
            const n = reading, resolved = r.data.resolved.includes(n.thread);
            title = `${clean(n.title)} · ${n.kind} · ${resolved ? "resolved" : "open"}`;
            const interrupted = n.batch &&
                r.data.batches.find((b) => b.id === n.batch)?.status === "interrupted";
            const unknown = "Outcome unknown; inspect the worktree/transcript";
            const report = n.answer
                ? `${n.kind === "Edit request" ? "Agent report · " + (n.outcome?.status ?? "unclassified") : "Answer"}: ${n.answer}${interrupted ? "\n" + unknown : ""}`
                : n.batch
                    ? interrupted
                        ? unknown
                        : "No settled answer"
                    : "Unsent · local only";
            const prefix = wrapped(`${location(n)}\n${n.comparison} · revision ${n.revision}\n${n.text}`);
            const content = [
                ...prefix,
                ...wrapped(report),
                ...wrapped([n.target?.excerpt, n.evidence].filter(Boolean).join("\n")),
            ];
            readLimit = Math.max(0, content.length - h);
            readOffset = Math.min(readLimit, readOffset);
            body = content.slice(readOffset, readOffset + h);
            if (n.answer &&
                n.unread &&
                !checking &&
                !wrongScope &&
                !overlay &&
                readOffset + h > prefix.length &&
                readOffset < prefix.length + wrapped(report).length) {
                delete n.unread;
                try {
                    r.store.save();
                }
                catch (e) {
                    n.unread = true;
                    notice = String(e);
                }
            }
            help = `j/k scroll · y copy · x ${resolved ? "reopen" : "resolve"} thread · Esc index · q close`;
        }
        else if (mode === "bases") {
            title = `Compare ${clean(r.snap.branch)} against…`;
            body = list(refs.map((ref) => clean(ref.replace(/^refs\/(?:heads\/)?/, "") || "Working tree")), h, menu);
            const start = Math.max(0, menu - h + 1);
            body.forEach((_, i) => hit(1, i + 3, w, () => {
                menu = start + i;
                handle("", { name: "return" });
            }));
            help = "j/k choose   Enter open   Esc back";
        }
        else {
            idx = clamp(idx, r.rows.length);
            const p = row(), ls = lines();
            pos = clamp(pos, ls.length);
            const activity = pearActivity(r.rows, r.data.comments, r.data.resolved);
            const receipt = visibleTask();
            const taskCard = groupEdit || (!!receipt && !detail);
            const group = !detail && !file && !taskCard ? groupCard() : undefined;
            // When a side-by-side list won't fit, keep a small navigable list above the card.
            const listRows = (group || taskCard) && !split && sidebar ? Math.min(3, h) : 0;
            const rightHeight = h - listRows;
            const allowed = filteredPears();
            const left = !ready
                ? [clip("◌ Grouping changes…", split || w)]
                : cardViewport(allowed, idx, split || w, listRows || h, (i) => {
                    const section = r.rows[i];
                    return pearCard({
                        ...pearStats(section.primary, r.snap.regions),
                        ...activity[i],
                        status: r.data.comments.some((n) => (pendingGroup === n.thread || chatPending === n.id) &&
                            destination(n, r.rows) === section.id)
                            ? "…"
                            : activity[i].status,
                        title: section.title,
                        index: i,
                        selected: i === idx,
                    }, split || w);
                }, (i, offset) => {
                    if (mode === "review" &&
                        sidebar &&
                        (split || !detail) &&
                        !file &&
                        (!listRows || offset < listRows))
                        hit(1, 3 + offset, split || w, () => openHistory(r.rows[i].id));
                });
            const width = w - (split ? split + 3 : 0);
            paneWidth = width;
            if (file) {
                const owner = ls[pos]?.owner ?? -1;
                title = `FILE DIFF · ${clean(file)} · ${ink("┃", owner)} ${clean(r.rows[owner]?.title || "Unassigned")}`;
            }
            title += side
                ? width >= 48
                    ? " · Before │ After"
                    : " · Unified (narrow)"
                : " · Unified";
            const header = [];
            explanationLimit = 0;
            if (!file) {
                const open = !!p && expandedPear === p.id;
                const text = explanation([p?.before, p?.after, p?.rationale].filter(Boolean).join(" → ") ||
                    r.analysis.summary ||
                    "Inspecting this comparison…", width, open);
                explanationPage = Math.max(1, h - 3); // Keep the title, spacer and at least one diff row.
                explanationLimit = open
                    ? Math.max(0, text.length - explanationPage)
                    : 0;
                explanationOffset = Math.min(explanationOffset, explanationLimit);
                header.push(headerShade(clean(p?.title || "No pears"), width), ...text
                    .slice(explanationOffset, explanationOffset + explanationPage)
                    .map((line) => headerShade(line, width)), "");
            }
            const pinPos = pin &&
                !inline &&
                pin.section === p?.id &&
                pin.revision === r.snap.revision
                ? ls.findIndex((l) => l.reg.id === pin.region &&
                    l.kind === pin.kind &&
                    l.number === pin.number)
                : -1;
            const parked = pinPos >= 0 && !group && !groupEdit && !receipt ? pin : undefined;
            // On very short terminals prioritize the anchored row and editor over the explanation.
            if ((inline && !chatFolded) || (receipt && detail) || (parked && !parked.folded))
                header.splice(Math.max(0, h - (parked || (ask && chatThread) ? 12 : 6)));
            const coord = (s) => s.startsWith("−") ? "L" + s.slice(1) : "R" + s;
            const at = receipt ? receipt.editor.target : target;
            const location = at
                ? `${at.path} ${coord(at.start)}${at.end === at.start ? "" : "–" + coord(at.end)}`
                : composing?.title || "pear";
            const shownThread = parked?.thread ?? (inline && ask ? chatThread : undefined);
            const turns = shownThread
                ? r.data.comments.filter((n) => n.thread === shownThread)
                : [];
            const messages = turns.flatMap((n) => [
                "You: " + n.text,
                n.answer
                    ? `${host.name}: ` + n.answer
                    : n.id === chatPending
                        ? `${host.name}: Thinking…`
                        : `${host.name}: ` + (chatError || "No answer received."),
            ]);
            const seen = [];
            if (taskCard) {
                header.splice(Math.max(1, rightHeight - 5));
                header.push(...askCard({
                    ask: false,
                    label: receipt ? "whole pear" : "Task · whole pear",
                    text: receipt?.editor.text ?? entry,
                    savedTask: receipt,
                    caret,
                }, width, rightHeight - header.length));
            }
            else if (group) {
                const turns = r.data.comments.filter((n) => n.thread === groupThread());
                const count = turns.filter((n) => n.answer).length;
                const latest = turns.at(-1);
                const pending = pendingGroup === groupThread();
                const status = pending
                    ? `◐ ${host.name} is answering…`
                    : latest && !latest.answer
                        ? "No answer received"
                        : count
                            ? `✦${count} ${count === 1 ? "answer" : "answers"} ready`
                            : "Draft";
                // Preserve diff rows even when the explanation, input and answer are all long.
                const reserve = Math.min(5, Math.max(1, rightHeight - 6));
                header.splice(Math.max(1, rightHeight - reserve - (group.folded ? 1 : turns.length ? 5 : 2)));
                if (header.at(-1) === "")
                    header.pop();
                header.push(...askCard({
                    label: "Ask this pear",
                    ask: true,
                    folded: group.folded,
                    wholePear: {
                        focused: groupInput,
                        summary: status + (latest ? ` · “${latest.text}”` : ""),
                    },
                    text: groupInput ? entry : group.text,
                    caret: groupInput ? caret : group.caret,
                    chat: turns.length
                        ? {
                            messages: turns.flatMap((n) => [
                                "You: " + n.text,
                                `${host.name}: ` +
                                    (n.answer ||
                                        (pending && n === latest
                                            ? `◐ ${host.name} is answering…`
                                            : (n === latest && group.error) ||
                                                "No answer received.")),
                            ]),
                            offset: group.offset,
                            onWindow: (offset, visible, page) => {
                                if (!pending || group.offset >= 0)
                                    group.offset = offset;
                                group.page = Math.max(1, page);
                                if (groupInput)
                                    turns.forEach((n, i) => {
                                        if (n.answer && n.unread && visible.has(i * 2 + 1))
                                            seen.push(n);
                                    });
                            },
                        }
                        : undefined,
                }, width, Math.max(1, rightHeight - header.length - reserve)));
            }
            const x0 = split ? split + 4 : 1, y0 = 3 + listRows;
            const showRight = file || !sidebar || split || detail || listRows;
            if (!file && showRight && header.length < h - 1) {
                const controls = width >= 46
                    ? ["Collapse all files", "Expand all files", "Files…"]
                    : ["Collapse", "Expand", "Files…"];
                let x = x0;
                controls.forEach((label, i) => {
                    hit(x, y0 + header.length, label.length, () => activate(["C", "E", "F"][i]));
                    x += label.length + 3;
                });
                header.push(controls.join(" · "));
            }
            for (const l of file ? [] : visibleCache?.headers || [])
                if (l.file.closed) {
                    const path = l.file.path;
                    l.file.indicator = Object.values(view.data.editors).some((e) => e.pear === p?.id &&
                        e.anchor?.path === path &&
                        e.revision === r.snap.revision)
                        ? "✎ "
                        : r.data.comments.some((n) => n.target?.path === path && destination(n, r.rows) === p?.id)
                            ? "✦ "
                            : "";
                }
            const right = [
                ...header,
                ...diffViewport(ls, width, rightHeight - header.length, pos, mark, idx, detail, side, continuation, inline ? { ...diffScroll } : diffScroll, inline || parked || (receipt && detail)
                    ? {
                        pinned: parked
                            ? { pos: pinPos, continuation: parked.continuation }
                            : undefined,
                        label: receipt ? location : `${ask ? "Ask pear" : "Task"} · ${location}`,
                        text: receipt?.editor.text ?? parked?.text ?? entry,
                        savedTask: receipt,
                        caret: parked?.caret ?? caret,
                        ask: !!parked || ask,
                        folded: parked?.folded ?? (ask && chatFolded),
                        responder: host.name,
                        answered: turns.some((n) => !!n.answer),
                        chat: turns.length
                            ? {
                                messages,
                                offset: parked?.offset ?? chatOffset,
                                onWindow: (offset, visible) => {
                                    if (parked)
                                        return; // Don't acknowledge answers while browsing elsewhere.
                                    chatOffset = offset;
                                    turns.forEach((n, i) => {
                                        if (n.answer && n.unread && visible.has(i * 2 + 1))
                                            seen.push(n);
                                    });
                                },
                            }
                            : undefined,
                    }
                    : undefined, !file && showRight
                    ? (y, path) => hit(x0, y0 + header.length + y, width, () => toggleFile(path))
                    : undefined),
            ];
            if (seen.length && !checking && !wrongScope && !overlay) {
                for (const n of seen)
                    delete n.unread;
                try {
                    r.store.save();
                }
                catch (e) {
                    for (const n of seen)
                        n.unread = true;
                    notice = String(e);
                }
            }
            if (file || !sidebar || (!split && detail))
                body = right;
            else if (!split)
                body = listRows ? [...left, ...right] : left;
            else
                body = Array.from({ length: h }, (_, i) => {
                    const a = clip(left[i] || "", split);
                    return (a +
                        " ".repeat(Math.max(0, split - visibleWidth(a))) +
                        " │ " +
                        (right[i] || ""));
                });
            help =
                (detail ? "[ prev  ] next change  " : "") +
                    "s sidebar  d layout  " +
                    (explanationLimit
                        ? "< > scroll explanation   z collapse   j/k navigate"
                        : detail
                            ? "z explanation  j/k lines  v range  f file  ? ask  & task  Esc back"
                            : `j/k pears  Enter diff  ? ask  & task  H threads  b base  r refresh  q return to ${host.name}`);
            if (receipt)
                help = "< > scroll task   Esc dismiss   & new task";
            if (group)
                help = group.folded
                    ? "j/k pears   z expand thread   ? reply   Enter diff"
                    : "j/k pears   < > scroll thread   z fold   ? reply   Enter diff";
        }
        if (inline || groupEdit)
            help = ask
                ? chatFolded
                    ? "z unfold   Esc back to diff"
                    : "Ctrl+S send   < > scroll with empty input   z fold (Ctrl+Z while typing)   Esc back to diff"
                : "Enter newline   Ctrl+S add task   Esc cancel";
        if (groupInput)
            help =
                "Enter newline   Ctrl+S send   < > scroll with empty input   z fold   Esc back to list";
        const status = clean([
            `${host.name} ${agent.status() === "ready" || agent.status() === "completed" ? "connected" : agent.status()}`,
            agent.status() === "uncertain" &&
                "Outcome unknown; inspect the worktree/transcript",
            unavailable(),
            busy ||
                notice ||
                (mode === "input"
                    ? "Waiting for input"
                    : `${r.rows.length} pears`),
            groupFilter && `Filter: ${groupFilter} (G clear)`,
            search && `Search: ${search} (n/N, G clear)`,
        ]
            .filter(Boolean)
            .join(" · "));
        const tabs = w < 60 ? ["Menu"] : [...groups];
        let tabX = 1;
        for (const tab of tabs) {
            if (!reading)
                hit(tabX, 1, tab.length, () => openMenu(tab));
            tabX += tab.length + 3;
        }
        // Overlay only its rectangle so theme previews retain a live surrounding diff.
        const overlayTail = (line, left, width) => sliceByColumn(line, left, width - left, true);
        if (overlay) {
            hits = hits.filter((h) => h.y === 1);
            const o = overlay, items = o.visible, room = Math.max(1, Math.min(12, h - 1)), start = Math.max(0, o.index - room + 1);
            const labels = items
                .slice(start, start + room)
                .map((it, i) => (o.index === start + i ? "› " : "  ") +
                clean(it.label) +
                (it.disabled ? " — " + it.disabled : ""));
            if (!labels.length)
                labels.push("  No matches");
            const box = Math.min(w, Math.max(28, ...[o.title, ...labels].map((s) => visibleWidth(s) + 3)));
            const panel = [
                `${o.title}${o.filter ? " · Filter: " + clean(o.query) : ""}`,
                ...labels,
            ];
            panel.slice(0, h).forEach((s, i) => {
                const text = clip(s, box);
                body[i] =
                    headerShade(i === 1 + o.index - start ? inv(text) : text, box) +
                        (box < w ? " │" : "") +
                        (box + 2 < w ? overlayTail(body[i] || "", box + 2, w) : "");
                if (i && items[start + i - 1])
                    hit(1, i + 3, box, () => choose(items[start + i - 1]));
            });
            help = "↑/↓ navigate   Enter accept   Esc cancel";
        }
        return [
            clip(tabs.map((t) => (overlay?.title === t ? inv(t) : t)).join(" · ") +
                "   [F10]", w),
            inv(clip(title, w)),
            ...Array.from({ length: h }, (_, i) => clip(body[i] || "", w)),
            clip(status, w),
            clip(help, w),
        ]
            .slice(0, Math.max(1, out.rows || 24))
            .map((line) => (preview || availableTheme()) === "inherit"
            ? hostLine(line)
            : themedRow(line + " ".repeat(Math.max(0, w - visibleWidth(line)))));
    }
    async function task(label, fn) {
        if (busy) {
            notice = `Wait for the current ${host.name} request.`;
            return;
        }
        busy = label;
        render();
        try {
            await fn();
        }
        catch (e) {
            notice = "Failed: " + String(e);
        }
        finally {
            busy = "";
            if (deferredCheck && !ended) {
                deferredCheck = false;
                void checkCapture();
            }
            render();
        }
    }
    function beginComposer(readOnly) {
        const ls = lines(), sel = ls[pos];
        let section = row(), selection;
        if (detail && (!readOnly || mark >= 0 || sel?.kind === "code")) {
            if (sel?.kind !== "code")
                throw Error("Select a numbered diff line, or add a task from the pear list.");
            const range = ls.slice(Math.min(pos, mark < 0 ? pos : mark), Math.max(pos, mark) + 1);
            if (range.some((l) => l.reg !== sel.reg || l.kind !== "code"))
                throw Error("Select lines within one hunk.");
            section = r.rows[sel.owner] || row();
            selection = {
                path: sel.reg.path,
                region: sel.reg.id,
                start: range[0].number,
                end: range.at(-1).number,
                excerpt: range
                    .map((l) => l.text)
                    .join("\n")
                    .slice(0, 8000),
            };
        }
        else if (detail && sel?.number) {
            selection = {
                path: sel.reg.path,
                region: sel.reg.id,
                start: sel.number,
                end: sel.number,
                excerpt: sel.text.slice(0, 8000),
            };
        }
        savedTask = undefined;
        ask = readOnly;
        target = selection;
        composing = section;
        entry = "";
        caret = 0;
        chatFolded = false;
        chatOffset = 0;
        chatError = "";
        chatThread = undefined;
        if (ask && detail) {
            chatThread = r.data.comments.findLast((n) => n.kind === "Question" &&
                n.thread !== groupThread() &&
                n.section === section.id &&
                n.revision === r.snap.revision &&
                n.target?.region === selection?.region &&
                n.target?.start === selection?.start &&
                n.target?.end === selection?.end)?.thread;
            if (pin && chatThread === pin.thread) {
                entry = pin.text;
                caret = pin.caret;
                chatOffset = pin.offset;
                pin = undefined;
            }
        }
        mode = "input";
        const e = activeEditor();
        if (e)
            resume(view.data.editors[editorKey(e)]);
    }
    function activeEditor() {
        if (mode !== "input" || !composing || !row())
            return;
        return {
            revision: r.snap.revision,
            pear: row().id,
            section: composing.id,
            file,
            detail,
            anchor: detail ? anchor(lines()[pos]) : undefined,
            ask,
            text: entry,
            caret,
            thread: chatThread,
            target,
        };
    }
    function remember() {
        const e = activeEditor();
        if (e) {
            editorId = editorKey(e);
            view.data.editors[editorId] = e;
        }
    }
    function park() {
        if (mode === "input") {
            remember();
            mode = "review";
            editorId = "";
        }
    }
    function resume(e) {
        if (refreshing)
            return false;
        if (!e ||
            e.revision !== r.snap.revision ||
            e.pear !== row()?.id ||
            file !== e.file)
            return false;
        const section = r.rows.find((s) => s.id === e.section);
        if (!section)
            return false;
        const n = e.detail ? lines().findIndex((l) => matches(l, e.anchor)) : 0;
        if (n < 0)
            return false;
        pos = n;
        detail = e.detail;
        ask = e.ask;
        target = e.target;
        entry = e.text;
        caret = e.caret;
        composing = section;
        chatThread = e.thread;
        chatFolded = false;
        mode = "input";
        editorId = editorKey(e);
        if (!detail && ask)
            groupCard(true).folded = false;
        return true;
    }
    let backAnchor;
    function persist() {
        if (!ready || wrongScope || checking)
            return;
        remember();
        view.data.pin = pin;
        view.data.context = [...expanded];
        const card = groupCard();
        view.data.group = card
            ? { thread: groupThread(), folded: card.folded, offset: card.offset }
            : undefined;
        if (row())
            view.data.position = {
                revision: r.snap.revision,
                pear: row().id,
                file,
                detail,
                anchor: anchor(lines()[pos]),
                editor: mode === "input" ? editorId : undefined,
                back: backAnchor,
            };
        view.save();
    }
    function schedule() {
        if (!ready || ended)
            return;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            try {
                persist();
            }
            catch (e) {
                notice = `View not saved: ${e}`;
                render();
            }
        }, 180);
    }
    function restoreView() {
        expandedPear = prefs.value.explanations ? row()?.id : "";
        const v = view.data.position;
        if (!prefs.value.restore || !v || v.revision !== r.snap.revision)
            return;
        const i = r.rows.findIndex((s) => s.id === v.pear);
        if (i < 0)
            return;
        idx = i;
        expandedPear = prefs.value.explanations ? row().id : "";
        detail = v.detail;
        backAnchor = v.back;
        back = Math.max(0, lines().findIndex((l) => matches(l, backAnchor)));
        file = v.file;
        for (const key of view.data.context || [])
            expanded.add(key);
        lineCache = undefined;
        pin = view.data.pin;
        if (view.data.group?.thread === groupThread()) {
            const c = groupCard(true);
            Object.assign(c, {
                folded: view.data.group.folded,
                offset: view.data.group.offset,
            });
            const draft = Object.values(view.data.editors).find((e) => !e.detail &&
                e.ask &&
                e.pear === row().id &&
                e.revision === r.snap.revision);
            if (draft) {
                c.text = draft.text;
                c.caret = draft.caret;
            }
        }
        pos = Math.max(0, lines().findIndex((l) => matches(l, v.anchor)));
        if (v.editor)
            resume(view.data.editors[v.editor]);
    }
    function filteredPears() {
        if (!groupFilter)
            return r.rows.map((_, i) => i);
        const q = groupFilter.toLowerCase(), paths = new Map(r.snap.regions.map((g) => [g.id, g.path.toLowerCase()]));
        return r.rows.flatMap((s, i) => !q ||
            s.title.toLowerCase().includes(q) ||
            s.primary.some((id) => paths.get(id)?.includes(q))
            ? [i]
            : []);
    }
    function fold(paths, open, reveal = false) {
        if (file || !row())
            return;
        const at = anchor(lines()[pos]);
        park();
        mode = "review";
        setFilesOpen(view.data.folds, row().id, paths, open);
        visibleCache = undefined;
        const ls = lines(), path = reveal ? paths[0] : at?.path;
        pos = !reveal && at ? ls.findIndex((l) => matches(l, at)) : -1;
        if (reveal && open)
            pos = ls.findIndex((l) => l.file.path === path && l.kind === "code" && /^[+-]/.test(l.text));
        if (pos < 0)
            pos = Math.max(0, ls.findIndex((l) => l.file.path === path && l.kind === "file"));
        detail = true;
        mark = -1;
        continuation = 0;
        if (open && path) {
            const draft = Object.values(view.data.editors).findLast((e) => e.detail &&
                e.file === file &&
                e.pear === row().id &&
                e.revision === r.snap.revision &&
                e.anchor?.path === path);
            resume(draft);
        }
    }
    function toggleFile(path) {
        const open = !(view.data.folds[fileKey(row().id, path)] ?? prefs.value.filesExpanded);
        fold([path], open, true);
        if (mode !== "input")
            pos = Math.max(0, lines().findIndex((l) => l.file.path === path && l.kind === "file"));
    }
    function reveal(i, l) {
        park();
        if (i !== idx) {
            expandedPear = prefs.value.explanations ? r.rows[i].id : "";
            explanationOffset = 0;
        }
        idx = i;
        detail = true;
        mode = "review";
        if (groupFilter && !filteredPears().includes(i))
            groupFilter = "";
        if (!file)
            view.data.folds[fileKey(row().id, l.file.path)] = true;
        visibleCache = undefined;
        pos = Math.max(0, lines().findIndex((x) => matches(x, anchor(l))));
        mark = -1;
        continuation = 0;
        diffScroll.centerNext = true;
    }
    function dismiss() {
        overlay?.cancel();
        overlay = undefined;
        preview = "";
    }
    function choose(it) {
        if (!it)
            return;
        if (it.disabled) {
            notice = it.disabled;
            return;
        }
        dismiss();
        it.run();
    }
    function picker(title, items, filter = false, index = 0) {
        overlay = new Picker(title, items, filter, index, () => {
            preview = "";
        });
    }
    function savePref(p) {
        const old = prefs.value, a = anchor(lines()[pos]), oldEditor = activeEditor();
        prefs.save({ ...old, ...p });
        syncDisplay(old, p, a, oldEditor);
        notice = "Preferences saved";
    }
    function syncDisplay(old, p, a, oldEditor) {
        if (p.layout !== undefined)
            side = p.layout === "split";
        if (p.sidebar !== undefined)
            sidebar = p.sidebar;
        if (old.foldContext !== prefs.value.foldContext) {
            expanded.clear();
            lineCache = undefined;
        }
        if (old.filesExpanded !== prefs.value.filesExpanded)
            visibleCache = undefined;
        if (old.explanations !== prefs.value.explanations)
            expandedPear = prefs.value.explanations ? row()?.id : "";
        if (a &&
            (old.foldContext !== prefs.value.foldContext ||
                old.filesExpanded !== prefs.value.filesExpanded)) {
            const n = lines().findIndex((l) => matches(l, a));
            if (n < 0 && oldEditor) {
                view.data.editors[editorKey(oldEditor)] = oldEditor;
                mode = "review";
                editorId = "";
            }
            pos =
                n < 0
                    ? Math.max(0, lines().findIndex((l) => l.kind === "file" && l.file.path === a.path))
                    : n;
        }
        if (p.layout !== undefined ||
            p.wrap !== undefined ||
            p.numbers !== undefined)
            continuation = 0;
    }
    function settings(index = 1) {
        overlay = settingsSelector(prefs.value, themes.find((t) => t.id === availableTheme()).name, () => activate("P"), (delta, i) => {
            savePref(delta);
            settings(i);
        }, () => {
            const backup = prefs.error ? prefs.reset() : "";
            savePref(defaults);
            if (backup)
                notice = "Invalid config backed up: " + backup;
            settings();
        }, !!prefs.error, index);
    }
    function reason(key) {
        if (wrongScope && !["q", "D"].includes(key))
            return stale;
        if ((key === "?" || key === "&") && unavailable())
            return unavailable();
        if (["F", "C", "E", "{", "}"].includes(key) && file)
            return "Return from full-file inspection first";
        if (key === "U" && !Object.values(view.data.editors).some((e) => e.text))
            return "No unsent compositions";
        if (!row() &&
            ![
                "H",
                "J",
                "r",
                "b",
                "P",
                ",",
                "K",
                "D",
                "U",
                "q",
                "I",
                "d",
                "W",
                "#",
                "s",
                "G",
            ].includes(key))
            return "No pear selected";
        if (busy &&
            (key === "b" ||
                (key === "?" && (detail || !(pendingGroup || chatPending)))))
            return `Wait for ${host.name}`;
        if (key === "?" && agent.status() === "disconnected")
            return `${host.name} disconnected`;
        if (mode === "input" &&
            ![
                "P",
                ",",
                "W",
                "#",
                "d",
                "s",
                "K",
                "D",
                "q",
                "y",
                "I",
                "C",
                "E",
                "F",
            ].includes(key))
            return "Finish or park the draft first";
        if (key === "y" &&
            !(cardAnswer() ||
                (mode === "review" && detail && lines()[pos]?.kind === "code")))
            return "Select code or open an answered Ask card";
    }
    const shortcut = (key) => [
        key,
        ...Object.entries(prefs.value.bindings)
            .filter(([, v]) => v === key)
            .map(([k]) => k),
    ].join(" / ");
    function openMenu(tab) {
        dismiss();
        if (tab === "Menu")
            picker("Menu", groups.map((label) => ({ label, run: () => openMenu(label) })));
        else
            picker(tab, actions
                .filter((a) => a[0] === tab)
                .map(([, label, key]) => ({
                label: `${label}  ${shortcut(key)}` +
                    ({
                        d: ": " + prefs.value.layout,
                        s: sidebar ? " ✓" : "",
                        W: prefs.value.wrap ? " ✓" : "",
                        "#": prefs.value.numbers ? " ✓" : "",
                    }[key] || ""),
                disabled: reason(key),
                run: () => activate(key),
            })));
        render();
    }
    function clipboard(text) {
        const cmd = process.platform === "darwin"
            ? "pbcopy"
            : process.env.WAYLAND_DISPLAY
                ? "wl-copy"
                : "xclip";
        const proc = execFile(cmd, cmd === "xclip" ? ["-selection", "clipboard"] : [], (err) => {
            notice = err
                ? `Clipboard unavailable (${cmd}); use terminal selection with Shift+drag`
                : "Copied";
            render();
        });
        proc.stdin?.on("error", () => { });
        proc.stdin?.end(text);
    }
    function activate(key) {
        const why = reason(key);
        if (why) {
            notice = why;
            return;
        }
        const p = prefs.value;
        if (key === "H" || key === "J")
            openHistory(key === "H" ? row()?.id : undefined);
        else if (key === "P") {
            overlay = themeSelector(themes, availableTheme(), (id) => {
                preview = id;
            }, (theme) => savePref({ theme }));
        }
        else if (key === ",")
            settings();
        else if (key === "d") {
            savePref({ layout: side ? "unified" : "split" });
            if (mode === "review" && !wide())
                detail = true;
        }
        else if (key === "W")
            savePref({ wrap: !p.wrap });
        else if (key === "#")
            savePref({ numbers: !p.numbers });
        else if (key === "s") {
            if (mode === "review") {
                handle("s", {}, true);
                const value = sidebar;
                sidebar = p.sidebar;
                savePref({ sidebar: value });
            }
            else
                savePref({ sidebar: !sidebar });
        }
        else if (key === "F" ||
            key === "C" ||
            key === "E" ||
            key === "{" ||
            key === "}") {
            const headers = rawLines().filter((l) => l.kind === "file");
            if (key === "F")
                picker("Files in this pear", headers.map((l) => ({
                    label: `${l.file.path}  +${l.file.add} −${l.file.del}`,
                    run: () => fold([l.file.path], true, true),
                })), true);
            else if (key === "{" || key === "}") {
                const n = headers.findIndex((l) => l.file.path === lines()[pos]?.file.path) +
                    (key === "}" ? 1 : -1);
                if (headers[n])
                    fold([headers[n].file.path], true, true);
                else
                    notice = "No further file";
            }
            else
                fold(headers.map((l) => l.file.path), key === "E");
        }
        else if (key === "[" || key === "]") {
            const raw = rawLines(), here = lines()[pos], next = reviewJump(rawLines, idx, r.rows.length, raw.indexOf(here), key === "]" ? 1 : -1, !!file);
            if (next)
                reveal(next.pear, rawLines(next.pear)[next.pos]);
            else
                notice = "No further change";
        }
        else if (key === "/" || key === "g") {
            const grouping = key === "g";
            const items = [];
            if (grouping) {
                const paths = new Map(r.snap.regions.map((g) => [g.id, g.path]));
                r.rows.forEach((s, i) => {
                    items.push({
                        label: s.title +
                            " · " +
                            [...new Set(s.primary.map((id) => paths.get(id)))].join(", "),
                        run: () => {
                            mode = "review";
                            groupFilter = query;
                            idx = i;
                            pos = 0;
                            detail = false;
                            file = "";
                        },
                    });
                });
            }
            else
                for (const i of file ? [idx] : r.rows.keys())
                    for (const l of rawLines(i))
                        if (l.kind === "code")
                            items.push({
                                label: `${l.file.path}:${l.number} ${l.text.slice(1)}`,
                                run: () => {
                                    search = query;
                                    reveal(i, l);
                                },
                            });
            let query = "";
            picker(grouping ? "Filter pears (G clears)" : "Search captured diff", items, true);
            const o = overlay;
            o.cancel = () => {
                query = o.query;
            };
        }
        else if (key === "G") {
            groupFilter = search = "";
            notice = "Filters cleared";
        }
        else if (key === "n" || key === "N")
            jumpMatch(key === "n");
        else if (key === "Y" || key === "y") {
            const ls = lines(), l = ls[pos], answer = key === "y" ? cardAnswer() : undefined;
            if (key === "Y" && l)
                clipboard(l.file.path + (l.number ? ":" + l.number : ""));
            else if (answer)
                clipboard(answer);
            else
                clipboard(ls
                    .slice(Math.min(mark < 0 ? pos : mark, pos), Math.max(mark, pos) + 1)
                    .filter((l) => l.kind === "code")
                    .map((l) => l.text.slice(1))
                    .join("\n"));
        }
        else if (key === "U")
            picker("Unsent compositions", Object.values(view.data.editors)
                .filter((e) => e.text)
                .map((e) => ({
                label: `${e.ask ? "Ask" : "Task"} · ${e.anchor?.path || "whole pear"} · ${e.revision.slice(0, 8)} · ${e.text}`,
                run: () => {
                    const i = r.rows.findIndex((s) => s.id === e.pear);
                    if (i >= 0 && e.revision === r.snap.revision) {
                        idx = i;
                        file = e.file;
                        if (!file && e.anchor)
                            setFilesOpen(view.data.folds, e.pear, [e.anchor.path], true);
                        visibleCache = undefined;
                        if (resume(e))
                            return;
                    }
                    picker("Earlier draft · original revision " + e.revision.slice(0, 8), [
                        { label: "Copy original text", run: () => clipboard(e.text) },
                        ...wrapTextWithAnsi(clean(e.text), Math.max(4, out.columns - 6)).map((label) => ({ label, run: () => { } })),
                    ]);
                },
            })), true);
        else if (key === "K")
            picker("Keybindings", [
                ...actions.map(([g, l, k]) => ({
                    label: `${shortcut(k)}  ${g} · ${l}`,
                    run: () => activate(k),
                    disabled: reason(k),
                })),
                ...[
                    "F10 · Menu (including while typing)",
                    "Enter/Tab · Focus diff; Enter toggles file header",
                    "j/k · Move; ←/→ · Select side",
                    "v · Mark range; & · Add a task for this session",
                    "f · Inspect whole file; e · Fold context",
                    "r · Refresh comparison",
                    "z · Explanation or Ask card",
                    "Ctrl+S · Send question / add session task",
                ].map((label) => ({ label, run: () => { } })),
            ]);
        else if (key === "D")
            picker("About / Diagnostics", [
                `Pear ${JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version} · ${host.name} ${host.version || "(version unavailable)"}`,
                ...(host.viewInfo ? [host.viewInfo()] : []),
                r.snap.comparison,
                "Config: " + prefs.file,
                "State: " + r.store.file,
                ...(host.todoPath ? ["Session checklist: " + host.todoPath] : []),
            ]
                .flatMap((s) => wrapTextWithAnsi(clean(s), Math.max(5, (out.columns || 80) - 4)))
                .map((label) => ({ label, run: () => { } })));
        else if (key === "I")
            notice = `Live conversation · ${agent.status()}`;
        else if (key === "q")
            close();
        else {
            if (!["review", "input"].includes(mode))
                mode = "review";
            handle(key, {}, true);
        }
    }
    let matchCache;
    function jumpMatch(forward) {
        if (!search) {
            notice = "Use / to search first";
            return;
        }
        if (matchCache?.rows !== r.rows ||
            matchCache.file !== file ||
            matchCache.search !== search) {
            const matches = [], q = search.toLowerCase();
            for (const pear of file ? [idx] : r.rows.keys())
                rawLines(pear).forEach((line, index) => {
                    if (line.kind === "code" &&
                        `${line.file.path}:${line.number} ${line.text.slice(1)}`
                            .toLowerCase()
                            .includes(q))
                        matches.push({ pear, index, line });
                });
            matchCache = { rows: r.rows, file, search, matches };
        }
        const found = matchCache.matches, i = rawLines().indexOf(lines()[pos]);
        const next = forward
            ? (found.find((m) => m.pear > idx || (m.pear === idx && m.index > i)) ??
                found[0])
            : (found.findLast((m) => m.pear < idx || (m.pear === idx && m.index < i)) ?? found.at(-1));
        if (next)
            reveal(next.pear, next.line);
        else
            notice = "No matches in this view";
    }
    let refreshing = false;
    async function refreshAtCursor() {
        park();
        const section = row()?.id, code = anchor(lines()[pos]), selection = anchor(lines()[mark]);
        refreshing = true;
        try {
            await r.refresh();
            stale = "";
        }
        finally {
            refreshing = false;
            const i = r.rows.findIndex((s) => s.id === section);
            idx = i < 0 ? 0 : i;
            if (i < 0) {
                file = "";
                detail = false;
            }
            const ls = lines();
            pos = Math.max(0, ls.findIndex((l) => matches(l, code)));
            mark = ls.findIndex((l) => matches(l, selection));
            continuation = 0;
            diffScroll.centerNext = true;
            schedule();
        }
    }
    function reset() {
        idx = pos = continuation = 0;
        file = "";
        mark = -1;
        detail = false;
        expanded.clear();
        groupCards.clear();
        expandedPear = "";
        explanationOffset = 0;
        mode = "review";
    }
    async function checkCapture() {
        const epoch = ++mountEpoch, controller = r;
        checking = true;
        render();
        try {
            const current = await capture(mountCwd, controller.snap.base);
            if (epoch !== mountEpoch || controller !== r || ended)
                return;
            wrongScope =
                current.root !== r.snap.root || current.branch !== r.snap.branch;
            stale = wrongScope
                ? "Worktree or branch changed · q then /reload and /pear"
                : current.revision !== r.snap.revision
                    ? "Stale capture · press r to refresh"
                    : "";
        }
        catch (e) {
            if (epoch === mountEpoch && !ended) {
                wrongScope = true; // Cannot prove that the retained store belongs to this worktree.
                stale = `Cannot verify comparison · q then /reload and /pear: ${e}`;
            }
        }
        finally {
            if (epoch === mountEpoch && !ended) {
                checking = false;
                render();
            }
        }
    }
    async function remount(currentCwd = cwd) {
        if (ended)
            return;
        mountCwd = currentCwd;
        const old = prefs, a = anchor(lines()[pos]), editor = activeEditor();
        prefs = preferences(r.snap.root);
        if (prefs.error || notice === old.error)
            notice = prefs.error;
        if (JSON.stringify(old.value) !== JSON.stringify(prefs.value))
            syncDisplay(old.value, prefs.value, a, editor);
        if (busy) {
            deferredCheck = true;
            render();
            return;
        }
        await checkCapture();
    }
    function close() {
        if (ended)
            return;
        try {
            persist();
        }
        catch (e) {
            notice = `Not saved: ${e}. Ctrl+C again to close without saving`;
            if (!closeFailed) {
                closeFailed = true;
                render();
                return;
            }
        }
        closeFailed = false;
        clearTimeout(saveTimer);
        mountEpoch++;
        checking = deferredCheck = false;
        onClose();
    }
    function handle(ch, key, fromAction = false) {
        try {
            if (key.ctrl && key.name === "c")
                return close();
            if (wrongScope || checking) {
                if (ch === "q" && mode !== "input")
                    close();
                return;
            }
            if (reading) {
                if (key.name === "escape")
                    openHistory(historySection);
                else if (ch === "q")
                    close();
                else if (ch === "y")
                    clipboard(original(reading) + "\n" + (reading.answer ?? ""));
                else if (ch === "x") {
                    const thread = reading.thread, previous = r.data.resolved;
                    r.data.resolved = r.data.resolved.includes(thread)
                        ? r.data.resolved.filter((id) => id !== thread)
                        : [...r.data.resolved, thread];
                    try {
                        r.store.save();
                    }
                    catch (e) {
                        r.data.resolved = previous;
                        throw e;
                    }
                }
                else {
                    const step = ch === "j" || key.name === "down"
                        ? 1
                        : ch === "k" || key.name === "up"
                            ? -1
                            : key.name === "pagedown"
                                ? out.rows - 4
                                : key.name === "pageup"
                                    ? 4 - out.rows
                                    : 0;
                    readOffset = Math.max(0, Math.min(readLimit, readOffset + step));
                }
                return;
            }
            if (!fromAction) {
                if (key.name === "f10") {
                    if (overlay)
                        dismiss();
                    else
                        openMenu("Menu");
                    return;
                }
                const tab = groups.findIndex((g) => g === overlay?.title);
                if (tab >= 0 && (key.name === "left" || key.name === "right")) {
                    openMenu(groups[(tab + (key.name === "right" ? 1 : -1) + groups.length) %
                        groups.length]);
                    return;
                }
                if (overlay) {
                    if (key.name === "escape")
                        dismiss();
                    else if (key.name === "return")
                        choose(overlay.visible[overlay.index]);
                    else
                        overlay.key(ch, key);
                    return;
                }
                if (mode === "review" &&
                    key.meta &&
                    key.name &&
                    prefs.value.bindings["alt+" + key.name]) {
                    activate(prefs.value.bindings["alt+" + key.name]);
                    return;
                }
                if (mode === "review" &&
                    !key.ctrl &&
                    !key.meta &&
                    actions.some((a) => a[2] === ch)) {
                    activate(ch);
                    return;
                }
            }
            const esc = key.name === "escape", enter = key.name === "return", down = key.name === "down" || ch === "j", up = key.name === "up" || ch === "k";
            const angleStep = ch === "<" ? -1 : ch === ">" ? 1 : 0;
            // In an editor, reserve angle keys only for reading an existing thread
            // with an empty follow-up. Comparisons and markup stay literal in drafts.
            let pageStep = key.name === "pageup" ? -1 : key.name === "pagedown" ? 1 : 0;
            if (angleStep) {
                const emptyFollowUp = ask &&
                    !entry &&
                    (detail
                        ? !!chatThread
                        : r.data.comments.some((n) => n.thread === groupThread()));
                if (mode !== "input" || emptyFollowUp)
                    pageStep = angleStep;
            }
            const receipt = (esc || pageStep) && visibleTask();
            if (receipt) {
                if (esc)
                    savedTask = undefined;
                else
                    receipt.offset = Math.max(0, receipt.offset + pageStep * receipt.page);
            }
            else if (mode === "input") {
                const original = activeEditor();
                const oldId = original && editorKey(original);
                const group = ask && !detail ? groupCard(true) : undefined;
                if (group &&
                    (esc || (ch === "z" && !entry) || (key.ctrl && key.name === "z"))) {
                    group.folded = true;
                    group.text = esc ? "" : entry;
                    group.caret = esc ? 0 : caret;
                    if (esc && !r.data.comments.some((n) => n.thread === groupThread()))
                        groupCards.delete(groupThread());
                    mode = "review";
                }
                else if (group && pageStep) {
                    group.offset = Math.max(0, group.offset + pageStep * group.page);
                }
                else if (esc) {
                    if (detail && ask && chatThread && composing) {
                        const l = lines()[pos];
                        if (l)
                            pin = {
                                thread: chatThread,
                                section: row().id,
                                revision: r.snap.revision,
                                region: l.reg.id,
                                number: l.number,
                                kind: l.kind,
                                continuation,
                                text: entry,
                                caret,
                                folded: chatFolded,
                                offset: chatOffset,
                            };
                    }
                    mode = "review";
                }
                else if (ask &&
                    detail &&
                    ((ch === "z" && (!entry || chatFolded)) ||
                        (key.ctrl && key.name === "z")))
                    chatFolded = !chatFolded;
                else if (ask && detail && chatFolded)
                    return;
                else if (ask && detail && pageStep)
                    chatOffset = Math.max(0, chatOffset - pageStep * 3);
                else if (key.ctrl && key.name === "s" && entry.trim() && composing) {
                    if (unavailable()) {
                        notice = unavailable();
                        return;
                    }
                    if (ask && (busy || agent.status() === "busy")) {
                        notice = `${host.name} is busy; your text is preserved.`;
                        return;
                    }
                    if (!ask) {
                        if (!original)
                            throw Error("No task target selected");
                        if (!host.saveTodo)
                            throw Error("Session task storage unavailable");
                        const path = host.saveTodo({
                            root: r.snap.root,
                            comparison: r.snap.comparison,
                            revision: r.snap.revision,
                            pear: composing.title,
                            text: entry.trim(),
                            location: location({ title: composing.title, target }),
                        });
                        savedTask = {
                            editor: { ...original, text: entry.trim() },
                            offset: 0,
                            page: 1,
                        };
                        if (oldId)
                            delete view.data.editors[oldId];
                        editorId = "";
                        mode = "review";
                        mark = -1;
                        notice = `Task saved · D for checklist path · on Pi quit: ${path}`;
                        return;
                    }
                    const restoreRefused = (error) => {
                        if (!(error instanceof NotDispatched) ||
                            !original ||
                            !oldId ||
                            ended)
                            return;
                        const current = activeEditor();
                        if (current && editorKey(current) === oldId && !entry) {
                            entry = original.text;
                            caret = original.caret;
                        }
                        if (!view.data.editors[oldId]?.text)
                            view.data.editors[oldId] = original;
                        if (group && !group.text) {
                            group.text = original.text;
                            group.caret = original.caret;
                        }
                        schedule();
                    };
                    const inlineAsk = ask && detail;
                    const n = r.add(composing, entry.trim(), target, group ? groupThread() : inlineAsk ? chatThread : undefined);
                    if (group) {
                        mode = "review";
                        pendingGroup = n.thread;
                        group.offset = -1;
                        group.text = group.error = notice = "";
                        group.caret = 0;
                        void task(`${host.name} is answering · browse while waiting`, async () => {
                            try {
                                await r.submit(n);
                                notice = "Answer complete";
                            }
                            catch (e) {
                                restoreRefused(e);
                                group.error = notice = String(e);
                            }
                            finally {
                                pendingGroup = "";
                            }
                        });
                    }
                    else if (inlineAsk) {
                        chatThread = n.thread;
                        chatPending = n.id;
                        chatOffset = 0;
                        chatError = "";
                        entry = "";
                        caret = 0;
                        notice = "";
                        void task(`${host.name} is answering…`, async () => {
                            try {
                                await r.submit(n);
                                notice = "Answer complete";
                            }
                            catch (e) {
                                restoreRefused(e);
                                chatError = notice = "Failed: " + String(e);
                            }
                            finally {
                                chatPending = "";
                            }
                        });
                    }
                }
                else {
                    const previous = caret - (Array.from(entry.slice(0, caret)).pop()?.length ?? 0);
                    const next = caret + (Array.from(entry.slice(caret))[0]?.length ?? 0);
                    if (key.name === "left")
                        caret = previous;
                    else if (key.name === "right")
                        caret = next;
                    else if (key.name === "backspace") {
                        entry = entry.slice(0, previous) + entry.slice(caret);
                        caret = previous;
                    }
                    else if (key.name === "delete")
                        entry = entry.slice(0, caret) + entry.slice(next);
                    else if (key.name === "home")
                        caret = entry.slice(0, caret).lastIndexOf("\n") + 1;
                    else if (key.name === "end") {
                        const end = entry.indexOf("\n", caret);
                        caret = end < 0 ? entry.length : end;
                    }
                    else if (!key.ctrl &&
                        !key.meta &&
                        (enter || (ch && !ch.includes("\x1b")))) {
                        const inserted = (enter ? "\n" : clean(ch)).slice(0, 6000 - entry.length);
                        entry = entry.slice(0, caret) + inserted + entry.slice(caret);
                        caret += inserted.length;
                    }
                }
                if (oldId &&
                    (mode !== "input" || (key.ctrl && key.name === "s" && !entry))) {
                    if (group && !esc && group.text && original)
                        view.data.editors[oldId] = original;
                    else
                        delete view.data.editors[oldId];
                    editorId = "";
                }
            }
            else if (mode === "bases") {
                if (esc)
                    mode = "review";
                else if (up || down)
                    menu = clamp(menu + (down ? 1 : -1), refs.length);
                else if (enter) {
                    persist();
                    const base = refs[menu];
                    mode = "review";
                    void task("Opening comparison…", async () => {
                        const next = await load(base), nextView = viewState(next.store.file);
                        ready = false;
                        stale = "";
                        r = next;
                        view = nextView;
                        groupFilter = search = editorId = "";
                        pin = undefined;
                        backAnchor = undefined;
                        reset();
                        try {
                            await r.refresh();
                            restoreView();
                        }
                        finally {
                            ready = true;
                        }
                    });
                }
            }
            else if (ch === "s") {
                if (file) {
                    file = "";
                    pos = back;
                    continuation = backContinuation;
                    sidebar = true;
                    detail = false;
                }
                else if (wide()) {
                    sidebar = !sidebar;
                    detail = !sidebar;
                }
                else {
                    const wasList = sidebar && !detail;
                    sidebar = !wasList;
                    detail = wasList;
                }
                mark = -1;
            }
            else if (esc && file) {
                file = "";
                pos = back;
                continuation = backContinuation;
                mark = -1;
            }
            else if (ch === "z" &&
                detail &&
                pin?.section === row()?.id &&
                pin &&
                pin.revision === r.snap.revision &&
                lines()[pos]?.reg.id === pin.region &&
                lines()[pos]?.number === pin.number &&
                lines()[pos]?.kind === pin.kind) {
                pin.folded = !pin.folded;
            }
            else if (!detail && row() && (ch === "z" || esc) && groupCard()) {
                const card = groupCard();
                if (ch === "z" && card.folded)
                    focusGroup();
                else
                    card.folded = true;
            }
            else if (!detail && pageStep && groupCard()?.folded === false) {
                const card = groupCard();
                card.offset = Math.max(0, card.offset + pageStep * card.page);
            }
            else if (ch === "z" && !file && row()) {
                expandedPear = expandedPear === row().id ? "" : row().id;
                explanationOffset = 0;
                if (!wide())
                    detail = true;
            }
            else if (!file &&
                expandedPear === row()?.id &&
                explanationLimit &&
                pageStep) {
                explanationOffset = Math.max(0, Math.min(explanationLimit, explanationOffset + pageStep * explanationPage));
            }
            else if (enter && detail && !file && lines()[pos]?.kind === "file") {
                toggleFile(lines()[pos].file.path);
            }
            else if (esc || key.name === "tab" || enter) {
                detail = esc ? false : !detail;
                mark = -1;
                if (!detail) {
                    file = "";
                    // Temporarily reveal the list to allow navigation even with a hidden sidebar.
                    sidebar = true;
                }
                else
                    sidebar = prefs.value.sidebar;
            }
            else if (detail &&
                side &&
                paneWidth >= 48 &&
                (key.name === "left" || key.name === "right")) {
                const next = projection(lines(), paneWidth, true).move(pos, continuation, 0, key.name === "left" ? -1 : 1);
                pos = next.pos;
                continuation = next.k;
            }
            else if (up || down || pageStep) {
                const d = down ? 1 : up ? -1 : pageStep * 12;
                if (detail) {
                    const next = projection(lines(), paneWidth, side).move(pos, continuation, d);
                    pos = next.pos;
                    continuation = next.k;
                }
                else {
                    const allowed = filteredPears();
                    const next = allowed[clamp(allowed.indexOf(idx) + d, allowed.length)] ?? idx;
                    if (next !== idx) {
                        expandedPear = prefs.value.explanations ? r.rows[next].id : "";
                        explanationOffset = 0;
                    }
                    idx = next;
                    pos = continuation = 0;
                }
            }
            else if (ch === "v" && detail) {
                mark = mark === pos ? -1 : pos;
            }
            else if (ch === "e" && detail && file) {
                const ls = lines(), sel = ls[pos];
                if (sel?.kind === "fold" || sel?.kind === "unchanged") {
                    const fold = ls.findIndex((l) => l.kind === "fold" && l.reg.id === sel.reg.id);
                    if (expanded.has(sel.reg.id))
                        expanded.delete(sel.reg.id);
                    else
                        expanded.add(sel.reg.id);
                    lineCache = undefined;
                    pos = fold;
                    continuation = 0;
                    mark = -1;
                }
            }
            else if (ch === "f" && detail && !file) {
                const sel = lines()[pos];
                if (sel) {
                    backAnchor = anchor(sel);
                    file = sel.reg.path;
                    back = pos;
                    backContinuation = continuation;
                    continuation = 0;
                    pos = Math.max(0, lines().findIndex((l) => (sel.kind === "file" || sel.kind === "gap"
                        ? l.kind === "file" && l.file.path === sel.file.path
                        : l.kind === sel.kind && l.reg.id === sel.reg.id) &&
                        l.number === sel.number &&
                        (sel.kind === "gap" || l.text === sel.text)));
                    mark = -1;
                }
            }
            else if (ch === "?" &&
                !detail &&
                row() &&
                (!busy || pendingGroup || chatPending)) {
                focusGroup();
                const e = activeEditor();
                if (e)
                    resume(view.data.editors[editorKey(e)]);
            }
            else if (ch === "?" && row() && !busy) {
                beginComposer(true);
            }
            else if (ch === "&" && row() && !unavailable()) {
                beginComposer(false);
            }
            else if (ch === "r" && !busy)
                void task(`Grouping changes with ${host.name}…`, async () => {
                    await refreshAtCursor();
                    notice = "Refreshed";
                });
            else if (ch === "b" && !busy)
                void task("Reading branches…", async () => {
                    refs = ["", ...(await branches(cwd))];
                    menu = Math.max(0, refs.indexOf(r.snap.base));
                    mode = "bases";
                });
        }
        catch (e) {
            notice = String(e);
        }
        finally {
            schedule();
            render();
        }
    }
    if (agent.status() === "disconnected")
        throw Error("Conversation closed during capture");
    const unsubscribe = agent.subscribe(render);
    void task(`Grouping changes with your ${host.name} session…`, async () => {
        try {
            await r.refresh(r.snap);
        }
        finally {
            restoreView();
            ready = true;
        }
    });
    return {
        frame,
        remount,
        handle,
        close,
        paste(text) {
            if (mode !== "input" || overlay)
                return;
            const safe = text
                .split("\n")
                .map(clean)
                .join("\n")
                .slice(0, 6000 - entry.length);
            entry = entry.slice(0, caret) + safe + entry.slice(caret);
            caret += safe.length;
            schedule();
            render();
        },
        click(x, y) {
            if (wrongScope || checking)
                return false;
            const item = hits.findLast((i) => i.y === y && x >= i.x && x < i.end);
            if (!item)
                return false;
            try {
                item.click();
            }
            catch (e) {
                notice = String(e);
            }
            schedule();
            render();
            return true;
        },
        dispose() {
            if (ended)
                return;
            ended = true;
            clearTimeout(saveTimer);
            unsubscribe();
            persist();
        },
    };
}
