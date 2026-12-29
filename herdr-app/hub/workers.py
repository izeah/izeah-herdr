"""Deck workers: Claude agents in tabs of their own, started for another agent or for the person.

One file per worker in workers/. Every task is saved as `antre` first; jalankan() is the only place
that starts one: at most MAX at work, one per repository, and only while the Claude quota allows.
"""
import contextlib, fcntl, json, os, re, shutil, subprocess, sys, time, uuid
import hub

DIR = os.path.join(hub.HUB, 'workers')
APP = os.environ.get('DECK_APP') or os.path.expanduser('~/.local/bin/herdr-app')
QUOTA = os.environ.get('DECK_QUOTA') or os.path.expanduser('~/.claude/hud/cache/live-usage.json')
QUOTA_FETCH = os.path.expanduser('~/.claude/hud/usage-live.py')
SETTINGS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'worker-settings.json')
MAX, HOLD = 2, 95
LIVE = ('mulai', 'jalan')
WORDS = {'berhenti': 'terminalnya ditutup sebelum lapor', 'batal': 'dibatalkan user sebelum mulai'}
JENIS = ('fitur', 'bug', 'refactor', 'riset', 'konten', 'review', 'lainnya')
LAPOR = '/opt/homebrew/bin/python3 %s lapor' % os.path.join(os.path.dirname(os.path.abspath(__file__)), 'hub.py')
RULES = '''Kamu adalah worker: agent mandiri di tab sendiri, mengerjakan satu tugas yang didelegasikan.

Lapor lewat Bash, satu perintah biasa, tanpa digabung dengan perintah lain:
  %(l)s progres "yang baru selesai, singkat"
  %(l)s selesai "hasil: apa yang berubah, file mana, cara mengeceknya" --next "langkah berikutnya, kalau ada"
  %(l)s gagal "kenapa, dan apa yang sudah dicoba"
Kirim progres di awal (rencanamu) dan tiap tahap penting selesai. Tutup dengan tepat satu `selesai` atau `gagal`.

Batas:
- Hanya kerjakan tugas ini, di folder ini.
- Jangan git add/commit/merge/rebase/cherry-pick/push, jangan hapus file atau folder, jangan pasang dependency, jangan jalankan dev server, kecuali user mengizinkan. Kalau perlu, tanya.
- GitHub hanya untuk dibaca (`gh pr view`, `gh pr diff`, `gh issue view`). Jangan `gh pr checkout`, dan jangan kirim komentar, review, PR, atau issue tanpa izin user.
- Jangan tulis API key atau password di kode maupun laporan.
- Kalau butuh keputusan user, pakai AskUserQuestion: pertanyaannya masuk ke Inbox user.
- Jangan membuat worker lain.''' % {'l': LAPOR}


@contextlib.contextmanager
def lock(name):
    os.makedirs(DIR, exist_ok=True)
    with open(os.path.join(hub.HUB, '.%s.lock' % name), 'w') as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        yield


def path(id):
    if not re.fullmatch(r'w[a-z0-9-]{6,40}', id or ''):
        raise SystemExit('id worker tidak valid')
    return os.path.join(DIR, id + '.json')


def all_():
    try:
        names = os.listdir(DIR)
    except OSError:
        return []
    out = [hub.read(os.path.join(DIR, n)) for n in names if n.endswith('.json')]
    return sorted((w for w in out if w and w.get('id')), key=lambda w: w['made'], reverse=True)


def edit(id, **change):
    """One change at a time: the worker, the app and the hooks all write here."""
    with lock('workers'):
        w = hub.read(path(id))
        if not w:
            raise SystemExit('worker tidak ada')
        new = {**w, **{k: (v(w) if callable(v) else v) for k, v in change.items()}}
        if new != w:
            new['updated'] = hub.now()
            hub.write(path(id), new)
        return new


def event(kind, w, **more):
    hub.event(kind, {'id': w['id'], 'kind': 'worker', 'project': w['project'], 'session': w.get('session')}, jenis=w['jenis'], **more)


def end(w, status, **more):
    if hub.read(path(w['id']))['status'] in LIVE + ('antre',):
        # `kabar`: the agent that delegated still has to hear of it.
        w = edit(w['id'], status=status, ended=hub.now(), kabar=bool((w.get('by') or {}).get('terminal')), **more)
        event('worker-selesai', w, how=status)
    return w


def git(cwd, *args):
    r = subprocess.run(['git', '-C', cwd, *args], capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else None


def repo_of(cwd):
    """What two workers must not share: the repository (its worktrees count as it), else the folder."""
    return git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir') or os.path.realpath(cwd)


def clash(a, b):
    return a == b or a.startswith(b.rstrip('/') + '/') or b.startswith(a.rstrip('/') + '/')


def app(*args):
    env = {k: v for k, v in os.environ.items() if not k.startswith(('HC_', 'CLAUDE'))}
    try:
        return subprocess.run([APP, *args], capture_output=True, text=True, timeout=30, env=env)
    except (subprocess.TimeoutExpired, OSError) as e:
        return subprocess.CompletedProcess(args, 1, '', str(e))


def terminals():
    """address → status of every live terminal; None when Herdr can't say, so nobody is taken for dead."""
    r = hub.hc('ls', '--json')
    try:
        return {t['address']: t.get('status') for t in json.loads(r.stdout)['terminals'] if t.get('state') == 'live'}
    except (ValueError, KeyError, TypeError):
        return None


def quota_full():
    """'5 jam 96%' when a limit is at HOLD or more. Numbers from a window that has reset don't count."""
    d = hub.read(QUOTA) or {}
    if time.time() - (d.get('fetchedAt') or 0) > 120 and not os.environ.get('DECK_QUOTA'):
        try:
            subprocess.run([sys.executable, '-I', QUOTA_FETCH], capture_output=True, timeout=15)
        except (subprocess.TimeoutExpired, OSError):
            pass
        d = hub.read(QUOTA) or {}
    for key, name in (('five_hour', '5 jam'), ('seven_day', 'mingguan')):
        w = d.get(key) or {}
        if (w.get('used_percentage') or 0) >= HOLD and (w.get('resets_at') or 0) > time.time():
            return '%s %d%%' % (name, w['used_percentage'])


def by_agent():
    return bool(os.environ.get('CLAUDECODE'))


def of_terminal(terminal):
    return next((w for w in all_() if terminal and w.get('terminal') == terminal and w['status'] != 'antre'), None)


def add(raw):
    d = json.loads(raw)
    me = os.environ.get('HC_TERMINAL_ID')
    if by_agent():
        if os.environ.get('CLAUDE_CODE_ENTRYPOINT') != 'cli' or not me:
            raise SystemExit('delegasi hanya dari sesi Claude interaktif di Herdr')
        if of_terminal(me):
            raise SystemExit('worker tidak boleh membuat worker lain')
    task, cwd = str(d.get('tugas') or '').strip(), os.path.abspath(os.path.expanduser(str(d.get('folder') or '')))
    if not task:
        raise SystemExit('tugas masih kosong')
    if not d.get('folder') or not os.path.isdir(cwd):
        raise SystemExit('folder tidak ada: %s' % (d.get('folder') or '-'))
    root = hub.project_of(cwd)
    w = {'id': 'w%x-%s' % (hub.now(), uuid.uuid4().hex[:4]), 'status': 'antre', 'made': hub.now(), 'updated': hub.now(),
         'name': hub.clip(d.get('nama') or task.split('\n')[0], 60), 'jenis': d.get('jenis') if d.get('jenis') in JENIS else 'lainnya',
         'task': task, 'cwd': cwd, 'root': root, 'project': os.path.basename(root) or '/', 'repo': repo_of(cwd),
         'by': {'terminal': me, 'session': os.environ.get('CLAUDE_CODE_SESSION_ID')} if by_agent() else None,
         'sessions': [], 'progress': []}
    os.makedirs(DIR, exist_ok=True)
    hub.write(path(w['id']), w)
    event('worker-masuk', w)
    start()
    w = hub.read(path(w['id']))
    print(json.dumps({'id': w['id'], 'status': w['status'], 'alasan': w.get('why'), 'terminal': w.get('terminal')}, ensure_ascii=False))


def sweep(live=None):
    """Workers whose terminal is gone have stopped."""
    ws = [w for w in all_() if w['status'] in LIVE]
    if ws:
        live = live if live is not None else terminals()
        for w in ws:
            old = hub.now() - (w.get('started') or 0) > 60_000
            if live is not None and (w['terminal'] not in live if w.get('terminal') else old):
                end(w, 'berhenti')


def start():
    """Starts what may start now and says why the rest waits."""
    tell()
    with lock('jalankan'):
        if not any(w['status'] == 'antre' for w in all_()):
            return
        live = terminals()
        if live is None:
            return
        sweep(live)
        full = quota_full()
        waits = {i.get('terminal') for i in hub.items() if i['status'] == 'buka'}
        fresh = lambda w: hub.now() - (w.get('started') or 0) < 30_000
        active = lambda w: w.get('terminal') in live and (live[w['terminal']] in ('working', 'blocked') or w['terminal'] in waits or (w['status'] in LIVE and fresh(w)))
        for w in reversed(all_()):  # Oldest first.
            if w['status'] != 'antre':
                continue
            others = [o for o in all_() if o['id'] != w['id'] and o['status'] != 'antre']
            busy = [o for o in others if active(o)]
            same = next((o for o in others if (o['status'] in LIVE or o in busy) and clash(o['repo'], w['repo'])), None)
            if len(busy) >= MAX:
                why = 'Menunggu slot: %d worker sedang jalan' % len(busy)
            elif full:
                why = 'Ditahan: kuota Claude ' + full
            elif same and not w.get('worktree'):
                why = 'Repo sedang dipakai worker "%s"' % same['name']
            else:
                launch(w)
                live = terminals() or live
                continue
            edit(w['id'], why=why, clash=bool(same) and not w.get('worktree'))


def space_of(terminal):
    try:
        for s in json.loads(app('ls').stdout)['spaces']:
            if any(x['terminal'] == terminal for t in s['tabs'] for x in t['terminals']):
                return s['id']
    except (ValueError, KeyError, TypeError):
        pass


def launch(w):
    session, folder = str(uuid.uuid4()), w['cwd']
    # Marked before the tab opens: a failure must not leave it queued, or a tab would open every few seconds.
    w = edit(w['id'], status='mulai', started=hub.now(), session=session, sessions=[session], why=None, clash=False)
    if w.get('worktree'):
        top = git(folder, 'rev-parse', '--show-toplevel')
        tree = os.path.join(hub.HUB, 'worktrees', w['id'])
        r = subprocess.run(['git', '-C', folder, 'worktree', 'add', '-q', '-b', 'worker/' + w['id'], tree], capture_output=True, text=True)
        if not top or r.returncode:
            return end(w, 'gagal', report='Worktree tidak bisa dibuat: ' + hub.clip(r.stderr or 'bukan repo git', 400))
        folder = os.path.normpath(os.path.join(tree, os.path.relpath(os.path.realpath(folder), os.path.realpath(top))))
        w = edit(w['id'], tree=tree, cwd=folder)
    import changes
    w = edit(w['id'], sha=git(folder, 'rev-parse', 'HEAD'), dirty=changes.dirty(folder))
    argv = [os.environ.get('DECK_CLAUDE') or shutil.which('claude') or os.path.expanduser('~/.local/bin/claude'),
            '--session-id', session, '--model', os.environ.get('DECK_MODEL') or 'sonnet', '--permission-mode', 'auto',
            '--settings', SETTINGS, '--append-system-prompt', RULES, 'Tugas: ' + w['task']]
    by = (w.get('by') or {}).get('terminal')
    space = by and space_of(by)
    r = app('do', 'tab.new', '--name', w['name'], '--folder', folder, '--focus', 'false', *(['--space', space] if space else []), '--argv', json.dumps(argv))
    try:
        got = json.loads(r.stdout)
        w = edit(w['id'], status='jalan', terminal=got['terminal'], tab=got['tab'])
        event('worker-mulai', w)
    except (ValueError, KeyError, TypeError):
        end(w, 'gagal', report='Tab tidak bisa dibuka: ' + hub.clip(r.stderr or r.stdout, 400))


def report(argv):
    nxt = None
    if '--next' in argv:
        n = argv.index('--next')
        nxt, argv = ' '.join(argv[n + 1:]), argv[:n]
    kind, text = (argv + [''])[0], hub.clip(' '.join(argv[1:]), 8000)
    if kind not in ('progres', 'selesai', 'gagal') or not text:
        raise SystemExit('pakai: lapor progres|selesai|gagal "isi" [--next "langkah berikutnya"]')
    w = of_terminal(os.environ.get('HC_TERMINAL_ID'))
    if not w:
        raise SystemExit('terminal ini bukan worker')
    log = lambda w: (w.get('progress') or [])[-199:] + [{'at': hub.now(), 'kind': kind, 'text': text}]
    if kind == 'progres':
        edit(w['id'], progress=log, status='jalan', ended=None, **({'next': hub.clip(nxt, 2000)} if nxt else {}))
    else:
        was = w['status']
        w = edit(w['id'], progress=log, report=text, next=hub.clip(nxt, 2000) or None)
        if was in LIVE:
            w = end(w, kind)
            tell(w['id'])
            subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'hub.py'), 'jalankan'], start_new_session=True,
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print('Laporan tersimpan.')


def tell(only=None):
    """The agent that delegated hears how it ended, once; at a dialog or behind a draft, on a later try."""
    with lock('kabar'):
        for w in all_():
            if not w.get('kabar') or (only and w['id'] != only):
                continue
            to, how = w['by']['terminal'], WORDS.get(w['status'], w['status'])
            st = hub.state_of(to)
            if st == 'blocked':
                continue
            if st:
                text = w.get('report') or (w.get('last') and 'Tanpa laporan resmi. Pesan terakhirnya:\n' + w['last']) or 'Tidak ada laporan.'
                msg = '%s "%s" (%s), bukan pesan dari user.\n\n%s%s' % (hub.REPORT, w['name'], how, text, '\n\nLangkah berikutnya: ' + w['next'] if w.get('next') else '')
                try:
                    r = subprocess.run([hub.HC, 'send', to, '--', msg], capture_output=True, timeout=float(os.environ.get('DECK_HC_TIMEOUT') or 25))
                except subprocess.TimeoutExpired:
                    continue
                if r.returncode:
                    continue
            edit(w['id'], kabar=False)


def on_hook(ev, inp):
    """Keeps a worker's sessions (a /clear starts another) and its last words, should it forget to report."""
    w = of_terminal(os.environ.get('HC_TERMINAL_ID'))
    if not w:
        return
    if ev == 'SessionStart' and inp.get('session_id') and inp['session_id'] not in w['sessions']:
        edit(w['id'], session=inp['session_id'], sessions=lambda w: w['sessions'] + [inp['session_id']])
    elif ev == 'Stop' and inp.get('last_assistant_message'):
        edit(w['id'], last=hub.clip(inp['last_assistant_message'], 8000))


def person_only():
    if by_agent():
        raise SystemExit('hanya user yang bisa melakukan ini, lewat Herdr')


def main(cmd, argv):
    if cmd == 'worker' and len(argv) <= 1:
        add(argv[0] if argv else sys.stdin.read())
    elif cmd == 'jalankan':
        start()
    elif cmd == 'lapor':
        report(argv)
    elif cmd == 'worktree' and len(argv) == 1:
        person_only()
        edit(argv[0], worktree=True)
        start()
    elif cmd == 'akhiri' and len(argv) == 1:
        # Off the queue, or done without a report. Its tab stays open.
        person_only()
        w = hub.read(path(argv[0])) or {}
        if w.get('status') in LIVE + ('antre',):
            end(w, 'batal' if w['status'] == 'antre' else 'selesai', why=None)
        start()
    else:
        raise SystemExit(hub.__doc__)
