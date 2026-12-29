"""The Ringkasan page: cost from Claude's logs, everything else from events.jsonl, for today (by hour), 7 and 30 days."""
import collections, json, os, time
import hub, usage, workers

EVENTS = os.path.join(hub.HUB, 'events.jsonl')


def events():
    out = []
    try:
        with open(EVENTS) as f:
            for line in f:
                try:
                    out.append(json.loads(line))
                except ValueError:
                    continue
    except OSError:
        pass
    return out


def session(ev, inp, terminal):
    """An agent's own session is an item from its first prompt until it ends; a worker's is its task's."""
    sid = inp.get('session_id')
    if not sid or workers.of_terminal(terminal):
        return
    last = state(sid)['last']
    kind = 'sesi-masuk' if ev == 'UserPromptSubmit' else 'sesi-selesai'
    if last != kind and (last or kind == 'sesi-masuk'):
        put(kind, sid, inp.get('cwd'), terminal=terminal)


def put(kind, sid, cwd, **more):
    hub.event(kind, {'id': sid, 'kind': 'sesi', 'project': os.path.basename(hub.project_of(cwd)) or '/', 'session': sid}, **more)


def state(sid):
    mine = [e for e in events() if e.get('kind') == 'sesi' and e['id'] == sid]
    return {'last': next((e['ev'] for e in reversed(mine) if e['ev'] != 'sesi-jenis'), None),
            'jenis': next((e['jenis'] for e in reversed(mine) if e['ev'] == 'sesi-jenis'), 'lainnya')}


def mark(raw):
    """{id} reads a session's state; with jenis or selesai the person sets it. Its next prompt opens it again."""
    d = json.loads(raw)
    sid = str(d['id'])
    if d.get('jenis') or d.get('selesai'):
        workers.person_only()
        if d.get('jenis') and d['jenis'] not in workers.JENIS:
            raise ValueError('Jenis tidak dikenal.')
        if not state(sid)['last']:  # It began before this was recorded.
            put('sesi-masuk', sid, d.get('cwd'), terminal=d.get('terminal'))
        if d.get('jenis'):
            put('sesi-jenis', sid, d.get('cwd'), jenis=d['jenis'])
        elif state(sid)['last'] != 'sesi-selesai':
            put('sesi-selesai', sid, d.get('cwd'), terminal=d.get('terminal'))
    return state(sid)


def gone(evs):
    """Sessions whose terminal vanished without a word (killed) have ended too."""
    last = {e['id']: e for e in evs if e.get('kind') == 'sesi' and e['ev'] != 'sesi-jenis'}
    left = [e for e in last.values() if e['ev'] == 'sesi-masuk']
    live = workers.terminals() if left else None
    if live is None:
        return evs
    for e in left:
        if e.get('terminal') not in live:
            hub.event('sesi-selesai', e, terminal=e.get('terminal'))
    return events()


def items(evs):
    """([when each item came in, its type], [when each was finished]). A session that went on after it ended is one item, still open."""
    came, done, first, last, sort = [], [], {}, {}, {}
    for e in evs:
        if e['ev'] == 'worker-masuk':
            came.append((e['at'], e.get('jenis') or 'lainnya'))
        elif e['ev'] == 'worker-selesai' and e.get('how') == 'selesai':
            done.append(e['at'])
        elif e['ev'] == 'sesi-jenis':
            sort[e['id']] = e['jenis']
        elif e.get('kind') == 'sesi':
            first.setdefault(e['id'], e['at'])
            last[e['id']] = e
    came += [(at, sort.get(id, 'lainnya')) for id, at in first.items()]
    return came, done + [e['at'] for e in last.values() if e['ev'] == 'sesi-selesai']


def root_of(cwd):
    """A worker's worktree counts as the repository it came from."""
    trees = os.path.join(hub.HUB, 'worktrees') + os.sep
    if (cwd or '').startswith(trees):
        w = hub.read(os.path.join(workers.DIR, cwd[len(trees):].split(os.sep)[0] + '.json'))
        return w['root'] if w else 'worktree worker lama'
    return hub.project_of(cwd)


def began(f):
    t = time.localtime(f['first'] / 1000) if f and f.get('first') else None
    return 'Sesi %d %s, %02d.%02d' % (t.tm_mday, 'Jan Feb Mar Apr Mei Jun Jul Agu Sep Okt Nov Des'.split()[t.tm_mon - 1], t.tm_hour, t.tm_min) if t else 'Sesi tanpa judul'


def name_of(root):
    return '~' if root == os.path.expanduser('~') else os.path.basename(root) or '/'


def summary(raw):
    """raw: [{terminal, log}], the agents Herdr shows."""
    files = usage.collect()
    money = usage.costs(files)
    evs = gone(events())
    came, done = items(evs)
    box = [e for e in evs if e.get('kind') in ('pilihan', 'izin', 'plan', 'tanya')]
    by_session = {s: w for w in workers.all_() for s in w.get('sessions') or []}
    owner = lambda s: by_session[s]['id'] if s in by_session else s
    main = {os.path.basename(p)[:-6]: f for p, f in files.items() if '/subagents/' not in p}
    spent = collections.defaultdict(lambda: collections.defaultdict(float))  # session → hour → cost
    for sid, hour, c, _own, new in usage.ledger(files):
        if new:
            spent[sid][hour] += c
    noon = time.mktime((*time.localtime()[:3], 12, 0, 0, 0, 0, -1))
    days = [time.strftime('%Y-%m-%d', time.localtime(noon - i * 86400)) for i in range(29, -1, -1)]
    today = days[-1]

    def view(keys, size):
        """size: how much of 'YYYY-MM-DD HH' names a bucket."""
        spot, zero = {k: i for i, k in enumerate(keys)}, lambda: [0] * len(keys)
        def count(ats):
            out = zero()
            for at in ats:
                i = spot.get(time.strftime('%Y-%m-%d %H', time.localtime(at / 1000))[:size])
                if i is not None:
                    out[i] += 1
            return out
        inside = lambda at: time.strftime('%Y-%m-%d %H', time.localtime(at / 1000))[:size] in spot
        cost = zero()
        per, repos = {}, collections.defaultdict(lambda: [0, 0.0])
        for sid, hours in spent.items():
            mine = [(spot[h[:size]], c) for h, c in hours.items() if h[:size] in spot]
            if not mine:
                continue
            total = sum(c for _i, c in mine)
            for i, c in mine:
                cost[i] += c
            where = root_of((main.get(sid) or {}).get('cwd'))
            if '/tmp/claude-' not in where:  # Claude's own scratch folder: its cost counts, but it is no work of yours.
                repos[where][0] += 1
                repos[where][1] += total
                item = per.setdefault(owner(sid), [sid, 0.0])  # A worker's sessions are one item.
                item[1] += total
        if size == 10:  # Days whose logs Claude already deleted keep what was on file.
            cost = [max(c, money['days'].get(k, 0)) for k, c in zip(keys, cost)]
        kinds = collections.Counter(k for at, k in came if inside(at))
        top = sorted(per.values(), key=lambda x: -x[1])[:5]
        return {'keys': keys, 'cost': [round(c, 4) for c in cost], 'itemIn': count(at for at, _k in came), 'itemDone': count(done),
                'boxIn': count(e['at'] for e in box if e['ev'] == 'masuk'), 'boxDone': count(e['at'] for e in box if e['ev'] == 'selesai'),
                'allow': count(e['at'] for e in box if e['ev'] == 'masuk' and e['kind'] == 'izin'), 'kinds': kinds.most_common(),
                'top': [{'name': (by_session.get(s) or {}).get('name') or (main.get(s) or {}).get('title') or began(main.get(s)), 'worker': s in by_session,
                         'project': name_of(root_of((main.get(s) or {}).get('cwd'))), 'cost': round(c, 4)} for s, c in top if c > 0],
                'repos': [{'name': name_of(n), 'sessions': k, 'cost': round(c, 4)} for n, (k, c) in sorted(repos.items(), key=lambda x: (-x[1][0], -x[1][1]))[:3]]}
    opened = [{'terminal': a['terminal'], 'since': (files.get(os.path.realpath(a['log'])) or files.get(a['log']) or {}).get('first')} for a in json.loads(raw) if a.get('log')]
    return {'at': hub.now(), 'since': min((e['at'] for e in evs), default=None), 'unknown': money['unknown'],
            'hari': view(['%s %02d' % (today, h) for h in range(24)], 13), 'minggu': view(days[-7:], 10), 'bulan': view(days, 10),
            'open': sorted((o for o in opened if o['since']), key=lambda o: o['since'])[:3]}
