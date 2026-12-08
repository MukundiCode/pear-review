"""Opt-in two-terminal Pi smoke test; uses the configured model on a disposable repo."""
import fcntl, json, os, pathlib, pty, re, select, struct, subprocess, tempfile, termios, time

PACKAGE = pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as tmp:
    root = pathlib.Path(tmp) / 'work'; root.mkdir()
    subprocess.run(['git', 'init', '-q'], cwd=root, check=True)
    (root/'price.txt').write_text('2\n')
    state = pathlib.Path(tmp) / 'state'
    env = {**os.environ, 'XDG_CONFIG_HOME': str(pathlib.Path(tmp)/'config'), 'PEAR_REVIEW_STATE_DIR': str(state), 'TERM': 'xterm-256color'}
    env.pop('TMUX', None)
    children = {}; output = {}
    def launch(args, cols):
        m, s = pty.openpty(); fcntl.ioctl(s, termios.TIOCSWINSZ, struct.pack('HHHH', 32, cols, 0, 0))
        children[m] = subprocess.Popen(args, stdin=s, stdout=s, stderr=s, cwd=root, env=env, start_new_session=True)
        os.close(s); output[m] = ''; return m
    def pump():
        for m in select.select(list(children), [], [], .15)[0]:
            output[m] = (output[m] + os.read(m, 65536).decode(errors='replace'))[-60000:]
    def wait(check, label, timeout=120):
        end = time.monotonic() + timeout
        while not check():
            if time.monotonic() > end: raise RuntimeError(label + '\n' + '\n'.join(re.sub(r'\033\[[0-?]*[ -/]*[@-~]', '', t)[-1200:] for t in output.values()))
            pump()
    def data():
        return next((json.loads(p.read_text()) for p in state.glob('*.json')), {})
    try:
        args = ['pi', '--offline', '--no-session', '-ne', '-e', str(PACKAGE)]
        if os.getenv('PEAR_SMOKE_MODEL'): args += ['--model', os.environ['PEAR_SMOKE_MODEL']]
        pi = launch(args, 160)
        for _ in range(25): pump()
        os.write(pi, b'/pear'); time.sleep(.3); os.write(pi,b'\r')
        pattern = r'/tmp/pear-[a-zA-Z0-9]+/pi.sock'
        wait(lambda: re.search(pattern, output[pi]), 'No attach command', 25)
        pane = launch(['node', str(PACKAGE/'dist/pane.js'), '--connect', re.search(pattern, output[pi])[0]], 64)
        wait(lambda: data().get('analysis', {}).get('sections'), 'Grouping failed')
        print('Connected and grouped in active Pi session.', flush=True)
        os.write(pane, b'\r]AnDo not save this.')
        wait(lambda:'Do not save this.' in output[pane], 'Draft not typed'); output[pane]=''
        os.write(pane,b'\x1b'); wait(lambda:'[ prev' in output[pane], 'Draft did not close')
        os.write(pane, b'?What value is in price.txt?\rAnswer briefly.\x13')
        wait(lambda: any(n.get('answer') for n in data().get('comments', [])), 'No answer')
        assert len(data()['comments']) == 1 and data()['comments'][0]['text'] == 'What value is in price.txt?\nAnswer briefly.'
        wait(lambda: 'Pi: ' in output[pane] and '^S send' in output[pane], 'Inline chat not visible')
        os.write(pane,b'z'); wait(lambda:'Pi answered After :1' in output[pane], 'Thread did not fold'); output[pane]=''
        os.write(pane,b'z'); wait(lambda:'^S send' in output[pane], 'Thread did not unfold')
        os.write(pane,b'Why?\x13')
        wait(lambda: len(data().get('comments',[]))==2 and data()['comments'][1].get('answer'), 'Inline follow-up unanswered')
        assert len({n['thread'] for n in data()['comments']})==1
        print('Inline question and follow-up answered in the same thread.', flush=True)
        output[pane]=''; os.write(pane,b'\x1b'); wait(lambda:'[ prev' in output[pane] and '? reply' in output[pane] and 'Pi: ' in output[pane], 'Esc did not return focus with chat still pinned')
        if os.getenv('PEAR_SMOKE_EDITS'):
            os.write(pane, b'AnChange price.txt to contain 3 rather than 2.\x13A\r')
            wait(lambda: any(n.get('answer') and n['kind']=='Edit request' for n in data().get('comments',[])), 'No edit result')
            assert (root/'price.txt').read_text().strip()=='3'; print('Explicit apply edited fixture.', flush=True)
    finally:
        for p in children.values(): p.terminate()
        for m,p in children.items():
            try: p.wait(4)
            except subprocess.TimeoutExpired: p.kill(); p.wait()
            os.close(m)
