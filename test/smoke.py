"""Opt-in interactive Pi smoke test. Uses configured model, temporary repository and state.
Run python3 test/smoke.py. Set PEAR_SMOKE_MODEL to override Pi's default model.
"""
import os, time, select, re, json, pty, fcntl, termios, struct, tempfile, subprocess, pathlib, sys

package = pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as tmp:
    root = pathlib.Path(tmp) / 'fixture'; root.mkdir(); state = pathlib.Path(tmp) / 'state'
    def git(*args): subprocess.run(['git', *args], cwd=root, check=True, capture_output=True)
    git('init', '-b', 'main'); (root/'prices.py').write_text('def price():\n    return 1\n'); (root/'greet.py').write_text('def hello():\n    return "Hi"\n'); git('add', '.'); git('-c','user.email=test@localhost','-c','user.name=Test','commit','-m','base'); (root/'prices.py').write_text('def price():\n    return 2\n'); (root/'greet.py').write_text('def hello():\n    return "Welcome"\n')
    master, slave = pty.openpty(); fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',36,110,0,0))
    args=['pi','--offline','--no-session','-ne','-e',str(package),'--thinking','minimal']; model=os.getenv('PEAR_SMOKE_MODEL'); args+=['--model',model] if model else []
    p=subprocess.Popen(args,stdin=slave,stdout=slave,stderr=slave,cwd=root,env={**os.environ,'PEAR_REVIEW_STATE_DIR':str(state),'TERM':'xterm-256color'},start_new_session=True); os.close(slave); buf=''
    def pump(seconds=.2):
        global buf
        if select.select([master],[],[],seconds)[0]:
            chunk=os.read(master,65536);buf+=chunk.decode(errors='replace');buf=buf[-100000:]
        if p.poll() is not None: raise RuntimeError('Pi exited')
    def send(s):
        os.write(master,s.encode()); end=time.monotonic()+.45
        while time.monotonic()<end: pump(.03)
    committed=False; branch='main'
    def readstate():
        for path in state.glob('*.json'):
            data=json.loads(path.read_text())
            if bool(data['base'])==committed and data['branch']==branch: return data
        return {}
    def wait(pred,msg,seconds=90):
        end=time.monotonic()+seconds
        while not pred():
            if time.monotonic()>end: raise TimeoutError(msg+'\n'+re.sub(r'\x1b\[[0-?]*[ -/]*[@-~]','',buf)[-3500:])
            pump()
    try:
        for _ in range(15): pump()
        send('/review');send('\r');wait(lambda:readstate().get('analysis'),'analysis did not complete'); print('Pi analyzed fixture',flush=True)
        if len(readstate()['analysis']['sections'])<2: raise RuntimeError('Model grouped the two distinct behaviors together; rerun smoke test.')
        def note(text,edit=False):
            global buf
            buf='';send('c');wait(lambda:'What should Pi do?' in buf,'intent selector',10)
            if edit: send('\x1b[B')
            send('\r');wait(lambda:'save locally' in buf,'draft editor',10);send(text);send('\r');wait(lambda:any(n['text']==text for n in readstate()['comments']),'draft was not saved',10)
        note('What observable behavior changed here?');send('j');note('What is the new value in this section?');send('s');send('\r');wait(lambda:readstate().get('batches'),'batch not submitted',10);send('k');
        wait(lambda:readstate()['batches'][0]['status'] in ('completed','interrupted'),'batch did not settle',150)
        data=readstate(); assert data['batches'][0]['status']=='completed',data['batches']; assert len({n['thread'] for n in data['comments'] if n.get('answer')})==2; print('Two drafts submitted; both threads answered after navigation.',flush=True)
        assert (root/'prices.py').read_text().endswith('return 2\n') and (root/'greet.py').read_text().endswith('return "Welcome"\n')
        if os.getenv('PEAR_SMOKE_EDITS'):
            git('switch','-c','topic');git('add','.');git('-c','user.email=test@localhost','-c','user.name=Test','commit','-m','two behaviors');committed=True;branch='topic'
            send('b');send('\r');wait(lambda:readstate().get('analysis'),'committed analysis'); rev=readstate()['revision'];note('Please change prices.py so price() returns 3. Leave everything else unchanged.',True);send('s');send('\r');wait(lambda:readstate()['batches'] and readstate()['batches'][0]['status']=='completed','edit batch not completed',150);wait(lambda:'uncommitted fixes' in buf,'no scope-preserving refresh notice',30)
            assert readstate()['revision']==rev and (root/'prices.py').read_text().endswith('return 3\n');send('u');committed=False;wait(lambda:readstate().get('analysis'),'uncommitted navigation',30);print('Explicit edit applied; committed comparison retained.',flush=True)
    finally:
        p.terminate()
        try: p.wait(4)
        except subprocess.TimeoutExpired: p.kill();p.wait()
        os.close(master)
