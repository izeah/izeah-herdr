"""What Claude Code used, from its own logs: cost per day and per session, priced at the public API
prices (an estimate, not a bill), and the end of a conversation."""
import glob, json, os, re, time
import hub

PROJECTS = os.environ.get('DECK_PROJECTS') or os.path.expanduser('~/.claude/projects')
CACHE, DAILY = (os.path.join(hub.HUB, n) for n in ('usage-cache.json', 'daily.json'))
# USD per million tokens: input, cache read, output. Cache writes: 1.25x input (5 min), 2x (1 hour).
# https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-29.
PRICES = {
    'fable-5-2': (8, .2, 40), 'fable-5-1': (10, .25, 50), 'fable-5': (10, 1, 50), 'mythos-5-2': (8, .2, 40), 'mythos-5-1': (10, .25, 50), 'mythos-5': (10, 1, 50),
    'opus-5-6': (4, .2, 20), 'opus-5-5': (4, .2, 20), 'opus-5': (5, .5, 25), 'opus-4-8': (5, .5, 25), 'opus-4-7': (5, .5, 25), 'opus-4-6': (5, .5, 25),
    'opus-4-5': (5, .5, 25), 'opus-4-1': (15, 1.5, 75), 'opus-4': (15, 1.5, 75), 'sonnet-5-6': (2, .1, 10), 'sonnet-5-5': (2, .1, 10), 'sonnet-5': (2, .2, 10),
    'sonnet-4-6': (3, .3, 15), 'sonnet-4-5': (3, .3, 15), 'sonnet-4': (3, .3, 15), 'haiku-5-5': (.1, .01, .5), 'haiku-4-5': (1, .1, 5),
}


def cost(model, u):
    """None for a model without a price here."""
    p = PRICES.get(re.sub(r'^claude-|(-\d{8})?(\[.*\])?$', '', model or ''))
    if not p:
        return None
    n = lambda k, d=u: (d or {}).get(k) or 0
    inp, read, write = n('input_tokens'), n('cache_read_input_tokens'), n('cache_creation_input_tokens')
    hour = n('ephemeral_1h_input_tokens', u.get('cache_creation'))
    total = inp * p[0] + read * p[1] + (write - hour) * p[0] * 1.25 + hour * p[0] * 2 + n('output_tokens') * p[2]
    if 'haiku-5-5' in model and inp + read + write > 100_000:
        total *= 5
    if u.get('speed') == 'fast':
        total *= 2
    if u.get('inference_geo') == 'us':
        total *= 1.1
    return total / 1e6 + n('web_search_requests', u.get('server_tool_use')) * .01


def scan(path):
    """ids: message id → [local hour, cost]; a message's later lines repeat its usage."""
    ids, cwd, unknown, title, first = {}, None, 0, None, None
    with open(path, errors='ignore') as f:
        for line in f:
            if '"aiTitle"' in line:
                try:
                    d = json.loads(line)
                    title = hub.clip(d['aiTitle'], 90) if d.get('type') == 'ai-title' else title
                except (ValueError, KeyError, TypeError):
                    pass
                continue
            if '"usage"' not in line or '"assistant"' not in line:
                continue
            try:
                d = json.loads(line)
                if d.get('type') != 'assistant':
                    continue
                m = d['message']
                c = cost(m.get('model'), m.get('usage') or {})
                stamp = time.mktime(time.strptime(d['timestamp'][:19], '%Y-%m-%dT%H:%M:%S')) - time.timezone
                day = time.strftime('%Y-%m-%d %H', time.localtime(stamp))
            except (ValueError, KeyError, TypeError):
                continue
            cwd, first = d.get('cwd') or cwd, first or int(stamp * 1000)
            if c is None:
                unknown += m.get('model') != '<synthetic>'
            elif c >= ids.get(m['id'], [day, 0])[1]:
                ids[m['id']] = [day, round(c, 6)]
    return {'ids': ids, 'cwd': cwd, 'unknown': unknown, 'title': title, 'first': first}


def collect():
    old, new = hub.read(CACHE) or {}, {}
    for p in glob.glob(PROJECTS + '/*/*.jsonl') + glob.glob(PROJECTS + '/*/*/subagents/**/*.jsonl', recursive=True):
        try:
            st = os.stat(p)
            key = [st.st_size, st.st_mtime, 2]  # The last: what scan() keeps.
            new[p] = old[p] if (old.get(p) or {}).get('key') == key else {'key': key, **scan(p)}
        except OSError:
            continue
    if new != old:
        hub.write(CACHE, new)
    return new


def ledger(files):
    """(session, hour, cost, first in this session, first anywhere) per message, the oldest log first: a resumed
    session copies its messages, and a forked sub-agent's log repeats its parent's."""
    seen = set()
    for p, f in sorted(files.items(), key=lambda x: x[1]['key'][1]):
        sid = p.split('/subagents/')[0].rsplit('/', 1)[-1].replace('.jsonl', '')
        for id, (hour, c) in f['ids'].items():
            yield sid, hour, c, (sid, id) not in seen, id not in seen
            seen.update((id, (sid, id)))


def costs(files=None):
    """Days count a message once, also when a resumed session copied it; a session counts all it holds."""
    files, days, sessions = files or collect(), {}, {}
    for sid, hour, c, own, new in ledger(files):
        if own:
            sessions[sid] = sessions.get(sid, 0) + c
        if new:
            days[hour[:10]] = days.get(hour[:10], 0) + c
    # Claude deletes old logs: a day already on file never shrinks.
    kept = (hub.read(DAILY) or {}).get('days') or {}
    days = {d: round(max(days.get(d, 0), kept.get(d, 0)), 4) for d in sorted({*days, *kept})}
    out = {'at': hub.now(), 'today': time.strftime('%Y-%m-%d'), 'days': days, 'sessions': {k: round(v, 4) for k, v in sessions.items()},
           'unknown': sum(f['unknown'] for f in files.values())}
    hub.write(DAILY, out)
    import workers
    for w in workers.all_():
        c = round(sum(sessions.get(s, 0) for s in w.get('sessions') or []), 4)
        if c > (w.get('cost') or 0):
            workers.edit(w['id'], cost=c)
    return out


def talk(ref, n=14):
    """The last messages of a conversation: a session id, or a log inside Claude's own folder."""
    if re.fullmatch(r'[0-9a-f-]{36}', ref):
        ref = next(iter(glob.glob('%s/*/%s.jsonl' % (PROJECTS, ref))), '')
    ref = os.path.realpath(ref)
    if not ref.startswith(os.path.realpath(PROJECTS) + os.sep) or not ref.endswith('.jsonl') or not os.path.exists(ref):
        return []
    # Pictures an agent looked at can fill the end of its log: then look further back.
    return said(ref, 1_500_000)[-n:] or said(ref, 15_000_000)[-n:]


def said(ref, size):
    with open(ref, 'rb') as f:
        f.seek(max(0, os.path.getsize(ref) - size))
        lines = f.read().split(b'\n')
    rows = []
    for line in lines:
        d, bs = hub.blocks(line)
        text = '\n'.join(b.get('text') or '' for b in bs if b.get('type') == 'text').strip()
        if text and not d.get('isMeta') and not d.get('isCompactSummary') and not text.startswith(('<command', '<local-command', '<system-reminder', '<task-notification')):
            rows.append({'who': d['type'], 'at': d.get('timestamp'), 'text': hub.clip(text, 3000)})
    return rows
