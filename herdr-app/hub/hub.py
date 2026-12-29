#!/usr/bin/env python3
"""Deck hub: the Inbox behind the deck-live mod.

  hub.py hook            Claude Code hooks (PermissionRequest, Stop, UserPromptSubmit, SessionStart, SessionEnd)
  hub.py daftar          every inbox item as JSON, after closing the ones whose session is gone
  hub.py baru <json>     new prompt or note: {kind, text, to?, cwd?, urgent?, item?}
  hub.py kirim           deliver queued prompts whose agent can take them now
  hub.py tutup <id> [status]
  hub.py worker [json]   delegate a task: {nama, tugas, folder, jenis} as the argument or on stdin (workers.py)
  hub.py lapor progres|selesai|gagal "isi" [--next "..."]   a worker's own report
  hub.py jalankan | worktree <id> | akhiri <id>              start what may start; the person's choices
  hub.py biaya | pr | obrolan <session>                      cost, open pull requests, a conversation's end (usage.py)

One file per item in inbox/; an answer is answers/<id>.json, written by the mod and used once.
A hook never decides by itself: with no answer, Claude's own dialog keeps waiting.
"""
import json, os, re, signal, subprocess, sys, time, uuid

HUB = os.environ.get('DECK_HUB') or os.path.dirname(os.path.abspath(__file__))
INBOX, ANSWERS = os.path.join(HUB, 'inbox'), os.path.join(HUB, 'answers')
HC = os.environ.get('DECK_HC') or os.path.expanduser('~/.local/bin/hc')
TIMEOUT = 'Agent belum menerima. Mungkin ada ketikanmu yang belum dikirim di terminalnya; dicoba lagi otomatis.'
DELEGATE = ('Di Herdr, "worker" berarti sesi Claude lain di tab sendiri. Kalau user minta mendelegasikan ke worker, pakai skill `delegasi`; '
            'tool Agent (sub-agent) bukan penggantinya. Jangan membuat worker tanpa diminta.')
REPORT = 'Laporan otomatis dari worker'
KEEP = 300              # closed items kept as history
OPEN = ('buka', 'antre', 'aktif')
MODES = ('default', 'acceptEdits', 'auto')
SECRET = re.compile(r'''(sk-[\w-]{12,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|xox[abprs]-[\w-]{10,}|AKIA[0-9A-Z]{16}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+)'''
                    r'''|((?:password|passwd|secret|token|api[_-]?key|authorization)["']?\s*[=:]\s*["']?(?:bearer\s+)?)([^\s"'&|;]{6,})''', re.I)
os.umask(0o077)


def now():
    return int(time.time() * 1000)


def mask(s):
    return SECRET.sub(lambda m: (m.group(2) or '') + '••••', str(s or ''))


def clip(s, n):
    s = mask(s).strip()
    return s if len(s) <= n else s[:n].rstrip() + ' …'


def write(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = '%s.%s.tmp' % (path, uuid.uuid4().hex[:6])
    with open(tmp, 'w') as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(tmp, path)


def read(path):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def item_path(id):
    if not re.fullmatch(r'[a-z0-9-]{6,40}', id or ''):
        raise SystemExit('id tidak valid')
    return os.path.join(INBOX, id + '.json')


def items():
    try:
        names = os.listdir(INBOX)
    except OSError:
        return []
    out = [read(os.path.join(INBOX, n)) for n in names if n.endswith('.json')]
    return sorted((i for i in out if i and i.get('id')), key=lambda i: i.get('made', 0), reverse=True)


def event(kind, item, **more):
    """One line for the charts: never the text of a request."""
    os.makedirs(HUB, exist_ok=True)
    row = {'at': now(), 'ev': kind, 'id': item['id'], 'kind': item['kind'], 'project': item.get('project'), 'session': item.get('session'), **more}
    with open(os.path.join(HUB, 'events.jsonl'), 'a') as f:
        f.write(json.dumps(row, ensure_ascii=False) + '\n')


def save(item, new=False):
    item['updated'] = now()
    write(item_path(item['id']), item)
    if new:
        event('masuk', item)


def close(item, status, answer=None):
    cur = read(item_path(item['id']))
    if not cur or cur['status'] not in OPEN:
        return
    cur.update(status=status, closed=now())
    if answer:
        cur['answer'] = clip(answer, 2000)
    save(cur)
    event('selesai', cur, how=status)
    for old in [i for i in items() if i['status'] not in OPEN][KEEP:]:
        os.unlink(item_path(old['id']))


def project_of(cwd):
    """The repository's root, else the folder itself."""
    d = cwd = os.path.abspath(cwd or os.path.expanduser('~'))
    while d != os.path.dirname(d):
        if os.path.exists(os.path.join(d, '.git')):
            return d
        d = os.path.dirname(d)
    return cwd


def alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except (PermissionError, TypeError):
        return True


# ---- Claude's transcript

def blocks(line):
    try:
        d = json.loads(line)
    except ValueError:
        return None, []
    # Only real turns: other records quote old blocks.
    if not isinstance(d, dict) or d.get('type') not in ('user', 'assistant'):
        return None, []
    c = (d.get('message') or {}).get('content')
    if isinstance(c, str):
        c = [{'type': 'text', 'text': c}]
    return d, [b for b in c or [] if isinstance(b, dict)]


class Transcript:
    """Follows one tool call: says when its result shows up (answered in the terminal)."""

    def __init__(self, path, tool, tool_input):
        self.path, self.pos, self.rest, self.done = path, 0, b'', False
        self.context, self.task, self.screen, self.logged = '', '', '', False
        try:
            self.pos = max(0, os.path.getsize(path) - 2_000_000)
        except (OSError, TypeError):
            pass
        self.want = (tool, tool_input)
        self.results, self.calls = set(), []
        self.old = set()
        self.poll()
        self.old = set(self.results)  # Calls that had ended before ours.
        self.done = False

    def poll(self):
        try:
            with open(self.path, 'rb') as f:
                f.seek(self.pos)
                data = f.read()
                self.pos = f.tell()
        except (OSError, TypeError):
            return self.done
        *lines, self.rest = (self.rest + data).split(b'\n')
        for line in lines:
            d, bs = blocks(line)
            for b in bs:
                kind = b.get('type')
                if kind == 'tool_use' and b.get('name') == self.want[0]:
                    self.calls.append((b.get('id'), b.get('input') == self.want[1]))
                elif kind == 'tool_result':
                    self.results.add(b.get('tool_use_id'))
                elif kind == 'text':
                    text = (b.get('text') or '').strip()
                    if d['type'] == 'assistant':
                        self.context = text
                    elif text and not d.get('isMeta') and not text.startswith('<'):
                        self.task, self.context = text, ''
        # The logged input can differ from the hook's (a default filled in): then it's the last such call.
        mine = [c for c in self.calls if c[0] not in self.old]
        self.logged = any(c[1] for c in mine)
        mine = [c for c in mine if c[1]] or mine
        self.done = bool(mine) and mine[-1][0] in self.results
        return self.done


def said_on(screen):
    """Claude's last words above the dialog on its screen: its log only gets them once the dialog is answered."""
    lines = screen.replace('\r', '').split('\n')
    rule = [n for n, l in enumerate(lines) if re.match(r'\s*[─▔]{20,}', l)]
    lines = lines[:rule[0]] if rule else []
    start = next((n for n in range(len(lines) - 1, -1, -1) if lines[n].startswith(('⏺ ', '❯ ')) and not re.match(r'⏺ [\w-]+\(', lines[n])), None)
    if start is None or lines[start].startswith('❯'):
        return ''
    said = []
    for l in lines[start:]:
        if l.lstrip().startswith(('⎿', '✻', '∷')) or (said and l.startswith('⏺')):
            break
        said.append(l[2:].rstrip())
    return '\n'.join(said).strip()


def transcript_path(inp):
    p, agent = inp.get('transcript_path'), inp.get('agent_id')
    if p and agent:
        sub = os.path.join(p[:-len('.jsonl')], 'subagents', 'agent-%s.jsonl' % agent)
        if os.path.exists(sub):
            return sub
    return p


# ---- Items from hooks

def links(*texts):
    out = []
    for t in texts:
        for u in re.findall(r'https?://[^\s<>"\'`)\]}]+', t or ''):
            u = u.rstrip('.,;:!?*')
            if u not in out:
                out.append(u)
    return out[:8]


def tool_text(name, ti):
    if name == 'Bash':
        return ti.get('command', '')
    if name in ('Write', 'NotebookEdit'):
        return '%s\n\n%s' % (ti.get('file_path') or ti.get('notebook_path', ''), ti.get('content') or ti.get('new_source', ''))
    if name in ('Edit', 'MultiEdit'):
        rows = [ti.get('file_path', '')]
        for e in ti.get('edits') or [ti]:
            rows += [''] + ['- ' + l for l in str(e.get('old_string', '')).split('\n')] + ['+ ' + l for l in str(e.get('new_string', '')).split('\n')]
        return '\n'.join(rows)
    return json.dumps(ti, ensure_ascii=False, indent=2)


def base(inp, kind, title):
    root = project_of(inp.get('cwd'))
    return {
        'id': '%x-%s' % (now(), uuid.uuid4().hex[:6]), 'kind': kind, 'status': 'buka', 'title': clip(title, 200) or 'Tanpa judul',
        'session': inp.get('session_id'), 'terminal': os.environ.get('HC_TERMINAL_ID'), 'pid': os.getppid(), 'app': 'Claude Code',
        'cwd': inp.get('cwd'), 'root': root, 'project': os.path.basename(root) or '/', 'mode': inp.get('permission_mode'),
        'made': now(),
    }


def request_item(inp, tr):
    name, ti = inp.get('tool_name', ''), inp.get('tool_input') or {}
    if name == 'AskUserQuestion':
        qs = ti.get('questions') or []
        it = base(inp, 'pilihan', qs[0].get('question') if qs else 'Pertanyaan')
        it['questions'] = [{'question': clip(q.get('question'), 2000), 'header': clip(q.get('header'), 80), 'multi': bool(q.get('multiSelect')),
                            'options': [{'label': clip(o.get('label'), 300), 'description': clip(o.get('description'), 1000), 'preview': clip(o.get('preview'), 4000)}
                                        for o in q.get('options') or []]} for q in qs]
        ask = '\n'.join(q['question'] for q in it['questions'])
    elif name == 'ExitPlanMode':
        plan = ti.get('plan') or ''
        heads = [l.strip('#* ') for l in plan.split('\n') if l.strip('#* ')]
        head = next((h for h in heads if h.lower().strip(':') not in ('context', 'konteks', 'plan')), 'Plan')
        it = base(inp, 'plan', 'Setujui plan: ' + head)
        it['plan'] = clip(plan, 60000)
        ask = plan
    else:
        what = ti.get('description') or ti.get('file_path') or ti.get('command') or ti.get('url') or ''
        it = base(inp, 'izin', 'Izin %s: %s' % (name, str(what).split('\n')[0]) if what else 'Izin ' + name)
        it['tool'] = {'name': name, 'text': clip(tool_text(name, ti), 20000)}
        ask = it['tool']['text']
    it['asked'] = links(mask(ask))
    add_context(it, tr)
    return it


def add_context(it, tr):
    """What Claude said before asking. Its log can land just after the hook starts; True when this changed the item."""
    was = it.get('context'), it.get('task')
    it['context'], it['task'] = clip(tr.context if tr.logged else tr.screen or tr.context, 6000), clip(tr.task, 2000)
    it['links'] = list(dict.fromkeys(it['asked'] + links(it['context'])))[:8]
    return was != (it['context'], it['task'])


def decide(inp, item, ans):
    """The hook's decision for an answer from the Inbox, and how to remember it. None: not an answer."""
    ti = inp.get('tool_input') or {}
    note = str(ans.get('text') or '').strip()
    if item['kind'] == 'pilihan':
        out, qs = {}, ti.get('questions') or []
        given = ans.get('answers') or []
        for i, q in enumerate(qs):
            a = given[i] if i < len(given) and isinstance(given[i], dict) else {}
            opts = q.get('options') or []
            labels = [opts[p]['label'] for p in a.get('picks') or [] if isinstance(p, int) and 0 <= p < len(opts)]
            if not q.get('multiSelect'):
                labels = labels[:1]
            extra = str(a.get('text') or '').strip()
            value = ', '.join(labels) + ((' (catatan: %s)' % extra) if labels and extra else extra)
            if not value:
                return None
            out[q['question']] = value
        if not out:
            return None
        return {'behavior': 'allow', 'updatedInput': {**ti, 'answers': out}}, ' · '.join(out.values())
    if ans.get('action') == 'tolak':
        fallback = 'Plan belum disetujui. Tunggu arahan.' if item['kind'] == 'plan' else 'Ditolak lewat Inbox. Jangan ulangi; tunggu arahan.'
        return {'behavior': 'deny', 'message': note or fallback}, ('Revisi: ' if item['kind'] == 'plan' else 'Ditolak: ') + (note or 'tanpa catatan')
    if ans.get('action') == 'izinkan':
        d = {'behavior': 'allow', 'updatedInput': ti}
        if item['kind'] == 'plan' and ans.get('mode') in MODES:
            d['updatedPermissions'] = [{'type': 'setMode', 'mode': ans['mode'], 'destination': 'session'}]
            return d, 'Disetujui, mode ' + ans['mode']
        if item['kind'] == 'izin':
            return {'behavior': 'allow'}, 'Diizinkan sekali'
        return d, 'Disetujui'
    return None


def take_answer(id):
    path = os.path.join(ANSWERS, id + '.json')
    if not os.path.exists(path):
        return None
    ans = read(path)
    try:
        os.unlink(path)
    except OSError:
        pass
    return ans if isinstance(ans, dict) and ans.get('id') == id else None


def on_request(inp):
    tr = Transcript(transcript_path(inp), inp.get('tool_name'), inp.get('tool_input'))
    item, parent = request_item(inp, tr), os.getppid()
    save(item, new=True)

    def stopped(*_):
        close(item, 'batal')
        os._exit(0)
    for s in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(s, stopped)
    tick = 0
    while True:
        if tick == 3 and not inp.get('agent_id'):
            tr.screen = said_on(hc('read', item['terminal'], '--lines', '0').stdout)
        ans = take_answer(item['id'])
        got = ans and decide(inp, item, ans)
        if got:
            print(json.dumps({'hookSpecificOutput': {'hookEventName': 'PermissionRequest', 'decision': got[0]}}, ensure_ascii=False), flush=True)
            return close(item, 'dijawab', got[1])
        if tick % 3 == 0:
            if os.getppid() != parent:
                return close(item, 'batal')
            if tr.poll():
                return close(item, 'terminal')
            cur = read(item_path(item['id']))
            if not cur or cur['status'] not in OPEN:
                return
            if add_context(item, tr):
                save(item)
        tick += 1
        time.sleep(0.3)


def close_session(session, kinds, status):
    for i in items():
        if i.get('session') == session and i['status'] == 'buka' and i['kind'] in kinds:
            close(i, status)


def asks(text):
    """A finished message that ends in a question. A guess: the last line must end with '?'."""
    lines = [l.strip(' *_`>') for l in (text or '').strip().split('\n') if l.strip()]
    return lines[-1] if lines and lines[-1].endswith('?') else None


def on_stop(inp):
    close_session(inp.get('session_id'), ('tanya',), 'batal')
    text = inp.get('last_assistant_message') or ''
    q = asks(text)
    if not q or inp.get('stop_hook_active'):
        return
    it = base(inp, 'tanya', q)
    it['question'], it['context'] = clip(q, 2000), clip(text, 12000)
    it['task'] = clip(Transcript(inp.get('transcript_path'), None, None).task, 2000)
    it['links'] = links(it['context'])
    save(it, new=True)


def notes_for(cwd):
    root = project_of(cwd)
    rows = [i for i in items() if i['kind'] == 'catatan' and i['status'] == 'aktif' and i.get('root') in (None, root)]
    return '\n'.join('- ' + i['text'] for i in reversed(rows))


def hook():
    # Headless Claude (claude -p: the Telegram bot) and other hosts never touch the Inbox.
    if os.environ.get('CLAUDE_CODE_ENTRYPOINT') != 'cli' or not os.environ.get('HC_TERMINAL_ID'):
        return
    inp = json.load(sys.stdin)
    ev = inp.get('hook_event_name')
    if ev in ('SessionStart', 'Stop'):
        import workers
        workers.on_hook(ev, inp)
    if ev == 'PermissionRequest':
        on_request(inp)
    elif ev == 'Stop':
        on_stop(inp)
    elif ev == 'UserPromptSubmit' and not str(inp.get('prompt') or '').startswith(('<hc ', REPORT)):  # Another agent's words don't answer for the person.
        close_session(inp.get('session_id'), ('tanya',), 'dibalas')
    elif ev == 'SessionEnd':
        close_session(inp.get('session_id'), ('tanya', 'izin', 'pilihan', 'plan'), 'batal')
    elif ev == 'SessionStart':
        notes = notes_for(inp.get('cwd'))
        text = [] if workers.of_terminal(os.environ['HC_TERMINAL_ID']) else [DELEGATE]
        if notes:
            text.append('Catatan dari user untuk project ini (ditulis di Inbox Herdr):\n' + notes[-9000:])
        if text:
            text = '\n\n'.join(text)
            print(json.dumps({'hookSpecificOutput': {'hookEventName': 'SessionStart', 'additionalContext': text}}, ensure_ascii=False))
    if ev in ('UserPromptSubmit', 'SessionEnd'):  # Last: a chart's error must not keep the Inbox from closing its items.
        import summary
        summary.session(ev, inp, os.environ['HC_TERMINAL_ID'])


# ---- Prompts and notes from the Inbox

def hc(*args):
    # Without our own terminal's identity: the prompt is the person's, not another agent's.
    env = {k: v for k, v in os.environ.items() if not k.startswith('HC_')}
    try:
        return subprocess.run([HC, *args], capture_output=True, text=True, timeout=float(os.environ.get('DECK_HC_TIMEOUT') or 25), env=env)
    except subprocess.TimeoutExpired:
        return subprocess.CompletedProcess(args, 1, '', TIMEOUT)


def state_of(terminal):
    """blocked | working | idle | done | None: the agent can't be reached."""
    r = hc('get', terminal, '--json')
    if r.stderr == TIMEOUT:
        return 'blocked'  # Unknown for now: keep the prompt queued.
    try:
        d = json.loads(r.stdout)
    except ValueError:
        return None
    if d.get('state') != 'live' or not d.get('status'):
        return None
    st = d['status']
    return st.get('state') if isinstance(st, dict) else st


def new(raw):
    d = json.loads(raw)
    text = str(d.get('text') or '').strip()
    if not text:
        raise SystemExit('isi masih kosong')
    kind = 'catatan' if d.get('kind') == 'catatan' else 'kirim'
    if kind == 'kirim' and not re.fullmatch(r'(?:[\w.-]+/)?t[0-9a-z]+', str(d.get('to') or '')):
        raise SystemExit('pilih agent tujuan')
    it = base({'cwd': d.get('cwd')}, kind, text.split('\n')[0])
    it.update(text=text, pid=None, terminal=d.get('to') if kind == 'kirim' else None, app='Kamu', urgent=bool(d.get('urgent')),
              status='antre' if kind == 'kirim' else 'aktif')
    if kind == 'catatan' and not d.get('cwd'):
        it.update(root=None, project='semua project', cwd=None)
    save(it, new=True)
    if kind == 'kirim':
        if d.get('item'):
            src = read(item_path(d['item']))
            if src and src['kind'] == 'tanya':
                close(src, 'dijawab', text)
        # On its own: a slow terminal must not make the popup report a failure for a prompt that is saved.
        subprocess.Popen([sys.executable, os.path.abspath(__file__), 'kirim'], start_new_session=True,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(json.dumps({'id': it['id']}))


def deliver():
    """Urgent goes in while the agent works; the rest waits for its turn to end. Neither types into a dialog."""
    lock = os.path.join(HUB, '.kirim.lock')
    try:
        if time.time() - os.path.getmtime(lock) > 60:
            os.unlink(lock)
    except OSError:
        pass
    try:
        os.close(os.open(lock, os.O_CREAT | os.O_EXCL))
    except FileExistsError:
        return
    try:
        sent = set()
        waiting = [i for i in items() if i['kind'] == 'kirim' and i['status'] == 'antre']
        for i in sorted(waiting, key=lambda i: (not i.get('urgent'), i['made'])):
            t = i['terminal']
            if t in sent:
                continue
            st = state_of(t)
            if st is None:
                close(i, 'gagal', 'Agent tujuan sudah tidak ada')
                continue
            if st == 'blocked' or (st == 'working' and not i.get('urgent')):
                continue
            sent.add(t)
            r = hc('send', '--json', t, '--', i['text'])
            if r.returncode == 0:
                close(i, 'terkirim')
            else:
                i['error'] = clip(r.stderr or r.stdout, 300)
                save(i)
    finally:
        os.unlink(lock)


def listing():
    for i in items():
        if i['status'] == 'buka' and i.get('pid') and not alive(i['pid']):
            close(i, 'batal')
    import workers
    workers.sweep()
    print(json.dumps({'at': now(), 'items': items(), 'workers': [{**{k: v for k, v in w.items() if k != 'dirty'}, 'task': mask(w['task'])} for w in workers.all_()]}, ensure_ascii=False))


def main(argv):
    cmd = argv[0] if argv else ''
    if cmd == 'hook':
        try:
            hook()
        except Exception as e:  # The Inbox must never get in Claude's way: its own dialog still works.
            with open(os.path.join(HUB, 'hook-error.log'), 'a') as f:
                f.write('%s %s: %s\n' % (time.strftime('%F %T'), type(e).__name__, clip(e, 300)))
    elif cmd == 'daftar':
        listing()
    elif cmd == 'baru' and len(argv) == 2:
        new(argv[1])
    elif cmd == 'kirim':
        deliver()
    elif cmd == 'tutup' and len(argv) in (2, 3):
        status = argv[2] if len(argv) == 3 else 'batal'
        if status not in ('batal', 'dihapus', 'diabaikan'):
            raise SystemExit('status tidak valid')
        close({'id': argv[1]}, status)
    elif cmd in ('worker', 'jalankan', 'lapor', 'worktree', 'akhiri'):
        import workers
        workers.main(cmd, argv[1:])
    elif cmd == 'pr' or cmd in ('pr-isi', 'pr-review') and len(argv) == 2:
        import pulls
        print(json.dumps(pulls.prs() if cmd == 'pr' else (pulls.detail if cmd == 'pr-isi' else pulls.review)(argv[1]), ensure_ascii=False))
    elif cmd == 'sesi' and len(argv) == 2:
        import summary
        print(json.dumps(summary.mark(argv[1]), ensure_ascii=False))
    elif cmd == 'ringkasan' and len(argv) == 2:
        import summary
        print(json.dumps(summary.summary(argv[1]), ensure_ascii=False))
    elif cmd in ('perubahan', 'diff', 'git') and len(argv) == 2:
        import changes
        print(json.dumps({'perubahan': changes.listing, 'diff': changes.diff, 'git': changes.git}[cmd](argv[1]), ensure_ascii=False))
    elif cmd == 'biaya' or cmd == 'obrolan' and len(argv) == 2:
        import usage
        print(json.dumps(usage.costs() if cmd == 'biaya' else usage.talk(argv[1]), ensure_ascii=False))
    else:
        raise SystemExit(__doc__)


if __name__ == '__main__':
    main(sys.argv[1:])
