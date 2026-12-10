"""Run a real Pi PTY with an isolated working tree, permissions dialog and state.

Default: configured Pi model, read-only question and a session task. PEAR_SMOKE_SHELL=1: no
model usage. PEAR_SMOKE_PACKAGE overrides the built package path. Set
PEAR_SMOKE_INSTALLED=1 to use normal package discovery instead of -e.
"""
import fcntl
import json
import os
from pathlib import Path
import pty
import re
import select
import signal
import struct
import subprocess
import tempfile
import termios
import time

PACKAGE = Path(os.getenv('PEAR_SMOKE_PACKAGE', Path(__file__).resolve().parents[1])).resolve()


def smoke(tmp):
    root, state = tmp / 'work', tmp / 'state'
    root.mkdir()
    subprocess.run(['git', 'init', '-q'], cwd=root, check=True)
    shell_only = bool(os.getenv('PEAR_SMOKE_SHELL'))
    mode = os.getenv('PEAR_SMOKE_TUI', 'fullscreen')
    price = root / 'price.txt'
    if not shell_only:
        price.write_text('2\n')

    gate = tmp / 'fixture-permission.ts'
    gate.write_text(r'''export default function(pi) {
      pi.on('session_start', (_, ctx) => ctx.ui.onTerminalInput(key => {
        if (key !== '\x1b[24~') return;
        void ctx.ui.confirm('Fixture permission', 'Allow this fixture action?');
        return { consume: true };
      }));
      pi.on('tool_call', async (e,ctx) => {
        if (!['edit','write','bash'].includes(e.toolName)) return;
        if (!await ctx.ui.confirm('Fixture permission','Allow this edit?'))
          return {block:true, reason:'Denied'};
      });
    }''')
    env = {**os.environ, 'XDG_CONFIG_HOME': str(tmp/'config'),
           'PEAR_REVIEW_STATE_DIR': str(state), 'TERM': 'xterm-256color'}
    env.pop('TMUX', None)
    prefs = tmp / 'config' / 'pear-review' / 'preferences.json'
    if shell_only:
        prefs.parent.mkdir(parents=True)
        prefs.write_text('{broken config')
    args = ['pi', '--offline', '--approve', '--no-session', '--tui-mode', mode, '--thinking', 'minimal']
    if not os.getenv('PEAR_SMOKE_INSTALLED'):
        args += ['-ne', '-e', str(PACKAGE)]
    args += ['-e', str(gate)]
    if os.getenv('PEAR_SMOKE_MODEL'):
        args += ['--model', os.environ['PEAR_SMOKE_MODEL']]

    master, slave = pty.openpty()
    def resize(cols, rows=32):
        fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))

    resize(120)
    proc = subprocess.Popen(args, stdin=slave, stdout=slave, stderr=slave,
                            cwd=root, env=env, start_new_session=True)
    os.close(slave)
    buf = ''

    def pump(seconds):
        nonlocal buf
        if select.select([master], [], [], seconds)[0]:
            buf = (buf + os.read(master, 65536).decode(errors='replace'))[-100000:]

    def wait(check, label, timeout=120):
        end = time.monotonic() + timeout
        while not check():
            if time.monotonic() > end:
                text = re.sub(r'\x1b\[[0-?]*[ -/]*[@-~]', '', buf.replace('\x1b]8;;\x07', ''))
                raise RuntimeError(label + '\n' + re.sub(r' {2,}|─{5,}', ' ', text)[-3000:])
            pump(.1)

    def send(keys):
        os.write(master, keys.encode())
        # A full PTY output buffer can stall Pi and coalesce a standalone Esc
        # with the next key. Drain during input just like a terminal emulator.
        end = time.monotonic() + .2
        while time.monotonic() < end:
            pump(.02)

    def command(name):
        send('/' + name)
        send('\r')

    def data():
        return next((json.loads(f.read_text()) for f in state.glob('*.json')), {})

    try:
        wait(lambda: 'fixture-permission.ts' in buf, 'Pi startup', 25)
        command('pear')
        wait(lambda: '[F10]' in buf, 'native menu', 20)
        if shell_only and mode == 'fullscreen':
            # Both edges must belong to Pear, not the transcript or Pi footer.
            assert re.search(r'\x1b\[1;1H[^H\n]*?File · View', buf)
            wait(lambda: re.search(r'\x1b\[32;1H[^H\n]*?s sidebar', buf), 'bottom row')
            send('\x1b[<0;2;1M\x1b[<0;2;1m')
            wait(lambda: 'Copy path/location' in buf, 'fullscreen File menu click', 8)
            send('\x1b')
        buf = ''
        resize(100, 24)
        os.kill(proc.pid, signal.SIGWINCH)
        if shell_only:
            if mode == 'fullscreen':
                wait(lambda: re.search(r'\x1b\[24;1H[^H\n]*?s sidebar', buf), 'resized bottom row', 8)
            send('\x1b[24~')
            wait(lambda: 'Allow this fixture action?' in buf, 'host dialog visible above Pear', 8)
            buf = ''
            send('\r')
            wait(lambda: '[F10]' in buf, 'Pear visible after host dialog', 8)
            wait(lambda: data().get('analysis'), 'empty capture')
            send('P')
            wait(lambda: 'Filter:' in buf, 'theme picker', 8)
            send('\x1b')
            send('q')
            buf = ''
            prefs.write_text('{"version":1,"numbers":true}')
            command('pear')
            wait(lambda: '[F10]' in buf, 'warm reopen', 10)
            wait(lambda: '0 pears' in buf, 'warm capture check', 10)
            send('#')
            wait(lambda: json.loads(prefs.read_text()).get('numbers') is False, 'save repaired config', 8)
            send('q')
            buf = ''
            command('reload')
            wait(lambda: 'Reloaded keybindings' in buf, 'Pi reload', 25)
            command('pear')
            wait(lambda: '[F10]' in buf, 'reopen after reload', 10)
            send('D')
            wait(lambda: f'View: viewport overlay · {mode} · rows 1–24 of 24' in buf,
                 'active viewport after reload', 8)
            send('\x1b')
            # A binary change gives Pear a selectable group without a model turn.
            (root / 'asset.bin').write_bytes(b'\0asset')
            send('r')
            wait(lambda: 'Unassigned changes' in buf, 'offline task target', 8)
            send('&Check the asset\x13')
            wait(lambda: 'Task saved' in buf, 'whole-pear task', 8)
            send('q')
            assert not list((state / 'todos').glob('*.md'))
            send('/quit')
            os.write(master, b'\r')
            wait(lambda: any((state / 'todos').glob('*.md')), 'quit-time checklist', 12)
            checklist, = (state / 'todos').glob('*.md')
            assert '- [ ] Check the asset' in checklist.read_text()
            print(f'Native /pear reopened after reload and exported its task on Pi quit ({mode}).')
            return

        wait(lambda: data().get('analysis', {}).get('sections'), 'grouping')
        print('Captured and grouped.', flush=True)
        send('?What is the price?\x13')
        wait(lambda: data().get('batches'), 'Ask dispatch')
        send('q')
        buf = ''
        command('pear')
        wait(lambda: '[F10]' in buf, 'reopen during Ask', 20)
        wait(lambda: any(n.get('answer') for n in data().get('comments', [])), 'correlated Ask')
        assert len(data()['batches']) == 1
        print('Ask settled after reopen.', flush=True)

        send('&Revisit the price\x13')
        wait(lambda: 'Task saved' in buf, 'task saved without dispatch')
        assert len(data()['batches']) == 1
        assert price.read_text() == '2\n'
        assert not list((state / 'todos').glob('*.md'))
        send('?Draft to keep')
        wait(lambda: 'Draft to keep' in buf, 'typed draft')
        send('\x03')
        buf = ''
        command('pear')
        wait(lambda: 'Draft to keep' in buf, 'restored text')
        print('Task saved without dispatch; composer restored.')
    finally:
        proc.terminate()
        try:
            proc.wait(2)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        os.close(master)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp:
        smoke(Path(tmp))
