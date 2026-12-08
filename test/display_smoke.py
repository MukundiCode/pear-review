"""Offline PTY acceptance flow for the built /pear pane (no Pi login/model)."""

import fcntl, json, os, pathlib, pty, re, select, signal, socket, struct, subprocess, tempfile, termios, threading, time

package = pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
    base = pathlib.Path(tmp)
    root = base / "repo"
    root.mkdir()

    def git(*args):
        subprocess.run(["git", *args], cwd=root, check=True, capture_output=True)

    git("init", "-q")
    shared = root / "shared.txt"
    content = [f"line {i}" for i in range(40)]
    shared.write_text("\n".join(content) + "\n")
    git("add", ".")
    git(
        "-c",
        "user.name=fixture",
        "-c",
        "user.email=f@localhost",
        "commit",
        "-qm",
        "base",
    )
    content[2] = "needle-one"
    content[35] = "needle-two"
    shared.write_text("\n".join(content) + "\n")
    longname = "quite-a-long-path-for-the-review-fixture-and-its-first-pear.txt"
    (root / longname).write_text("first pear only\n")
    (root / "second.txt").write_text("second pear only\n")
    calls = []
    server = socket.socket(socket.AF_UNIX)
    sock = str(base / "pi.sock")
    server.bind(sock)
    server.listen()

    def serve():
        while True:
            conn, _ = server.accept()
            with conn:
                m = json.loads(conn.makefile("rb").readline())
                calls.append(m["kind"])
                if m["kind"] == "hello":
                    reply = {"cwd": str(root), "session": "fixture"}
                elif m["kind"] == "group":
                    gs = json.loads(m["prompt"].split("\n")[-1])["regions"]
                    parts = [[], []]
                    for g in gs:
                        if not g.get("context"):
                            parts[
                                int(
                                    "needle-two" in g["patch"]
                                    or g["path"] == "second.txt"
                                )
                            ].append(g["id"])
                    reply = {
                        "result": json.dumps(
                            {
                                "summary": "Fixture",
                                "sections": [
                                    dict(
                                        title=t,
                                        before="Before",
                                        after="After",
                                        rationale="Fixture",
                                        tests="",
                                        question="",
                                        related=[],
                                        links=[],
                                        primary=p,
                                    )
                                    for t, p in zip(
                                        ["First pear", "Second pear"], parts
                                    )
                                ],
                            }
                        )
                    }
                else:
                    reply = {"error": "Unexpected agent operation"}
                conn.sendall((json.dumps(reply) + "\n").encode())

    threading.Thread(target=serve, daemon=True).start()
    env = {
        **os.environ,
        "XDG_CONFIG_HOME": str(base / "config"),
        "PEAR_REVIEW_STATE_DIR": str(base / "state"),
        "TERM": "xterm-256color",
    }
    env.pop("NO_COLOR", None)

    def resize(cols):
        fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", 32, cols, 0, 0))
        proc.send_signal(signal.SIGWINCH)

    def launch():
        global master, proc, raw
        master, slave = pty.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 110, 0, 0))
        raw = b""
        proc = subprocess.Popen(
            ["node", package / "dist/pane.js", "--connect", sock],
            stdin=slave,
            stdout=slave,
            stderr=slave,
            cwd=root,
            env=env,
        )
        os.close(slave)

    def send(s):
        os.write(master, s.encode())

    def frame(fragment):
        global raw
        end = time.monotonic() + 6
        while time.monotonic() < end:
            if select.select([master], [], [], 0.06)[0]:
                raw = (raw + os.read(master, 65536)).split(b"\x1b[H")[-1]
            text = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", raw.decode(errors="replace"))
            if fragment in text:
                return text
        raise AssertionError(f"Missing {fragment!r}:\n{text}")

    def exited():
        end = time.monotonic() + 5
        while proc.poll() is None and time.monotonic() < end:
            if select.select([master], [], [], 0.05)[0]:
                try:
                    os.read(master, 65536)
                except OSError:
                    pass
        assert proc.wait(1) == 0

    def click(x, y):
        send(f"\x1b[<0;{x};{y}M\x1b[<0;{x};{y}m")

    def prefs():
        return json.loads((base / "config/pear-review/preferences.json").read_text())

    def state():
        return json.loads(next((base / "state").glob("*.view")).read_text())

    launch()
    try:
        frame("2 pears · 0 drafts")
        click(9, 1)
        frame("Themes…")
        click(3, 4)
        frame("Themes · Filter:")
        send("github-light-default")
        frame("GitHub Light Default")
        send("\r")
        frame("Preferences saved")
        assert prefs()["theme"] == "github-light-default"
        send("P")
        frame("✓ GitHub Light Default")
        send("Nord")
        frame("Filter: Nord")
        assert b"48;2;46;52;64m" in raw and prefs()["theme"] == "github-light-default"
        resize(50)
        frame("Menu   [F10]")
        send("\x1b")
        frame("j/k pears")
        assert (
            b"48;2;255;255;255m" in raw and prefs()["theme"] == "github-light-default"
        )
        resize(50)
        frame("Menu   [F10]")
        click(2, 1)
        frame("Enter accept")
        send("\x1b")
        frame("j/k pears")
        resize(110)
        frame("File · View")
        send("W")
        send(",")
        frame("[ ] Wrap lines")
        assert not prefs()["wrap"]
        send("\x1b")
        frame("j/k pears")
        send("C")
        text = frame("▸ shared.txt")
        assert "first pear only" not in text
        header = next(
            (i, s) for i, s in enumerate(text.split("\n"), 1) if "▸ shared.txt" in s
        )
        click(header[1].index("shared.txt") + 1, header[0])
        text = frame("needle-one")
        assert "first pear only" not in text
        send("\r")
        frame("▸ shared.txt")
        send("Fshared\r")
        text = frame("needle-one")
        assert "first pear only" not in text
        send("/needle-one\r?unsent draft")
        frame("unsent draft")
        send("\x1b[D!")
        time.sleep(0.1)  # caret is rendered as a cell
        click(9, 1)
        text = frame("Collapse all files  C")
        y = next(
            i for i, s in enumerate(text.split("\n"), 1) if "Collapse all files  C" in s
        )
        click(3, y)
        frame("✎ shared.txt")
        send("q")
        exited()
        os.close(master)
        v = state()
        draft = next(iter(v["editors"].values()))
        assert (
            draft["text"] == "unsent draf!t"
            and draft["caret"] == 12
            and draft["target"]["path"] == "shared.txt"
        ), draft
        launch()
        frame("✎ shared.txt")
        send("Fshared\r")
        frame("unsent draf!")
        send("\x03")
        exited()
        os.close(master)
        launch()
        frame("unsent draf!")
        send("\x1b")
        frame("[ prev")
        send("C\x1b")
        frame("j/k pears")
        send("j\r")
        text = frame("needle-two")
        assert "needle-one" not in text
        send("C")
        frame("▸ second.txt")
        send("/needle-two\r")
        frame("needle-two")
        text = frame("[ prev")
        assert (
            "needle-two" in text
            and "Second pear" in text
            and "second pear only" not in text
        ), text
        send("q")
        exited()
        v = state()
        assert len({json.loads(k)[0] for k in v["folds"] if "shared.txt" in k}) == 2
        os.close(master)
        config = base / "config/pear-review/preferences.json"
        settings = prefs()
        settings["theme"] = "removed-theme"
        config.write_text(json.dumps(settings))
        # An older pane closed in Discussion. Keep its answer, not its retired screen.
        pos = v["position"]
        pos.update(discussion="old-note", history=True, discussionOffset=1)
        next((base / "state").glob("*.view")).write_text(json.dumps(v))
        review_path = next((base / "state").glob("*.json"))
        review = json.loads(review_path.read_text())
        anchor = pos["anchor"]
        review["comments"].append(dict(id="old-note", thread="old-thread", section=pos["pear"],
            revision=pos["revision"], title="Second pear", comparison="fixture", evidence="fixture",
            kind="Question", text="What changed?", answer="Existing saved answer", unread=True,
            target=dict(region=anchor["region"], path=anchor["path"], start=anchor["number"],
                        end=anchor["number"], excerpt="+needle-two")))
        review_path.write_text(json.dumps(review))
        launch()
        assert "needle-two" in frame("Unavailable theme: removed-theme")
        send("ctT?")
        assert "ASK" in frame("Existing saved answer")
        send("\x1b")
        frame("[ prev")
        lock = config.with_suffix(".json.lock")
        lock.write_text("fixture")
        send("W")
        frame("EEXIST")
        assert prefs() == settings
        lock.unlink()
        send("Prose-pine-dawn\r")
        frame("Preferences saved")
        assert prefs()["theme"] == "rose-pine-dawn"
        send("q")
        exited()
        assert calls.count("group") == 1 and not set(calls) - {"hello", "group"}, calls
        print(
            "PTY passed: clicked wide/narrow menus, accepted light theme, cancelled preview, resized, toggled wrap, folded per pear, recovered inline draft/caret, searched collapsed content. No Ask/Apply dispatched."
        )
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        os.close(master)
