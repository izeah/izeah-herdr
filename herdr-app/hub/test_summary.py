"""python3 test_summary.py: summary.py against made-up events and logs, and the session events its hook writes."""
import json, os, shutil, subprocess, sys, tempfile, time
here = os.path.dirname(os.path.abspath(__file__))
tmp = os.path.realpath(tempfile.mkdtemp())
P = lambda *a: os.path.join(tmp, *a)
os.makedirs(P('hub', 'workers')); os.makedirs(P('projects', 'p')); os.makedirs(P('toko', '.git')); os.makedirs(P('blog', '.git'))
open(P('hc'), 'w').write('#!/bin/sh\ncat %s\n' % P('terms')); os.chmod(P('hc'), 0o700)
def terms(*a): json.dump({'terminals': [{'address': x, 'state': 'live', 'status': 'idle'} for x in a]}, open(P('terms'), 'w'))
env = {k: v for k, v in os.environ.items() if not k.startswith(('CLAUDE', 'HC_'))}
env.update(DECK_HUB=P('hub'), DECK_PROJECTS=P('projects'), DECK_HC=P('hc'), HOME=tmp)
def run(*a, env=env, stdin=None):
    r = subprocess.run([sys.executable, os.path.join(here, 'hub.py'), *a], env=env, capture_output=True, text=True, input=stdin); assert r.returncode == 0, r.stderr; return r.stdout
now = time.time(); lt = time.localtime(now)
noon = lambda ago: time.mktime((lt[0], lt[1], lt[2] - ago, 12, 30, 0, 0, 0, -1))
def said(id, at, cwd, usd): return json.dumps({'type': 'assistant', 'timestamp': time.strftime('%Y-%m-%dT%H:%M:%S.000Z', time.gmtime(at)), 'cwd': P(cwd), 'message': {'id': id, 'model': 'claude-opus-5-6', 'usage': {'input_tokens': usd * 250_000}}}) + '\n'
title = json.dumps({'type': 'ai-title', 'aiTitle': 'Perbaiki kasir'}) + '\n'
A, B = 'a' * 8 + '-1', 'b' * 8 + '-2'
open(P('projects', 'p', A + '.jsonl'), 'w').write(title + said('m1', noon(0), 'toko', 4) + said('m2', noon(3), 'toko', 8) + said('m3', noon(40), 'toko', 100))
os.utime(P('projects', 'p', A + '.jsonl'), (now - 100, now - 100))
open(P('projects', 'p', B + '.jsonl'), 'w').write(said('m1', noon(0), 'toko', 4) + said('m4', noon(10), 'blog', 20))  # m1 was copied from A
json.dump({'days': {time.strftime('%Y-%m-%d', time.localtime(noon(20))): 7}}, open(P('hub', 'daily.json'), 'w'))  # its log is gone
ev = lambda at, ev, id, kind, **k: json.dumps({'at': int(at * 1000), 'ev': ev, 'id': id, 'kind': kind, **k}) + '\n'
open(P('hub', 'events.jsonl'), 'w').write(ev(noon(5), 'worker-masuk', 'w1', 'worker', jenis='bug') + ev(noon(0), 'worker-selesai', 'w1', 'worker', how='selesai')
    + ev(noon(0), 'worker-masuk', 'w2', 'worker', jenis='bug') + ev(noon(0), 'worker-selesai', 'w2', 'worker', how='gagal')
    + ev(noon(2), 'sesi-masuk', 's1', 'sesi', terminal='t1') + ev(noon(1), 'sesi-selesai', 's1', 'sesi') + ev(noon(1), 'sesi-masuk', 's1', 'sesi', terminal='t1')  # went on
    + ev(noon(0), 'masuk', 'i1', 'izin') + ev(noon(0), 'selesai', 'i1', 'izin') + ev(noon(0), 'masuk', 'i2', 'tanya') + ev(noon(0), 'masuk', 'i3', 'kirim') + 'rusak\n')
terms('t1')
d = json.loads(run('ringkasan', json.dumps([{'terminal': 't1', 'log': P('projects', 'p', B + '.jsonl')}])))
sums = lambda r: {k: round(sum(v), 2) for k, v in d[r].items() if k in ('cost', 'itemIn', 'itemDone', 'boxIn', 'boxDone', 'allow')}
assert sums('hari') == {'cost': 4, 'itemIn': 1, 'itemDone': 1, 'boxIn': 2, 'boxDone': 1, 'allow': 1}, sums('hari')
assert d['hari']['cost'][12] == 4 and len(d['hari']['keys']) == 24 and len(d['minggu']['keys']) == 7 and len(d['bulan']['keys']) == 30
assert sums('minggu')['cost'] == 12 and sums('minggu')['itemIn'] == 3 and sums('minggu')['itemDone'] == 1 and d['minggu']['kinds'] == [['bug', 2], ['lainnya', 1]], d['minggu']
assert sums('bulan')['cost'] == 39 and d['bulan']['cost'][-1] == 4 and d['bulan']['cost'][9] == 7, d['bulan']
assert [(x['project'], x['cost']) for x in d['bulan']['top']] == [('blog', 20), ('toko', 12)] and d['bulan']['top'][1]['name'] == 'Perbaiki kasir', d['bulan']['top']
assert d['open'] == [{'terminal': 't1', 'since': int(noon(0)) * 1000}], d['open']
# A worker's worktree counts as its repository.
sys.path.insert(0, here); os.environ.update(env); import hub, summary
json.dump({'id': 'wX', 'root': P('toko')}, open(P('hub', 'workers', 'wX.json'), 'w')); wt = lambda i: summary.name_of(summary.root_of(P('hub', 'worktrees', i, 'src')))
assert (wt('wX'), wt('wY')) == ('toko', 'worktree worker lama'); os.unlink(P('hub', 'workers', 'wX.json'))
# A sub-agent's log outlives its session's, and a worker's two sessions are one item.
os.makedirs(P('projects', 'p', 'hilang', 'subagents')); open(P('projects', 'p', 'hilang', 'subagents', 'x.jsonl'), 'w').write(said('m8', noon(0), 'toko', 1))
json.dump({'id': 'w1a2b3c4d-bbbb', 'name': 'Tugas Z', 'made': 1, 'status': 'selesai', 'cwd': P('toko'), 'root': P('toko'), 'sessions': ['z1', 'z2'], 'task': ''}, open(P('hub', 'workers', 'w1a2b3c4d-bbbb.json'), 'w'))
for s, m in (('z1', 'm6'), ('z2', 'm7')): open(P('projects', 'p', s + '.jsonl'), 'w').write(said(m, noon(0), 'toko', 30))
top = json.loads(run('ringkasan', '[]'))['hari']['top']; assert [(x['name'][:7], x['cost']) for x in top] == [('Tugas Z', 60), ('Perbaik', 4), ('Sesi ta', 1)], top
# Killed without a word: finished once, however often it is looked at.
terms(); run('ringkasan', '[]'); d = json.loads(run('ringkasan', '[]')); assert sum(d['hari']['itemDone']) == 2
assert open(P('hub', 'events.jsonl')).read().count('sesi-selesai') == 2
# The hook: one line at the first prompt, one at the end, none for a session without a prompt or a worker's.
cli = {**env, 'CLAUDE_CODE_ENTRYPOINT': 'cli', 'HC_TERMINAL_ID': 't5'}; terms('t5')
def fire(e, sid, env=cli): run('hook', env=env, stdin=json.dumps({'hook_event_name': e, 'session_id': sid, 'cwd': P('toko'), 'prompt': 'rahasia'}))
for e in ('UserPromptSubmit', 'UserPromptSubmit', 'SessionEnd', 'SessionEnd'): fire(e, 'S')
fire('SessionEnd', 'kosong')
json.dump({'id': 'w1a2b3c4d-aaaa', 'made': 1, 'status': 'jalan', 'terminal': 't6', 'cwd': P('toko'), 'sessions': ['W'], 'task': ''}, open(P('hub', 'workers', 'w1a2b3c4d-aaaa.json'), 'w')); fire('UserPromptSubmit', 'W', {**cli, 'HC_TERMINAL_ID': 't6'})
text = open(P('hub', 'events.jsonl')).read(); rows = [json.loads(l) for l in text.split('\n') if '"toko"' in l]
assert [(r['ev'], r['id']) for r in rows] == [('sesi-masuk', 'S'), ('sesi-selesai', 'S')] and 'rahasia' not in text and not os.path.exists(P('hub', 'hook-error.log')), rows
# The person marks a session finished or gives it a type; an agent can't, and the next prompt opens it again.
mark = lambda env=env, **k: subprocess.run([sys.executable, os.path.join(here, 'hub.py'), 'sesi', json.dumps(k)], env=env, capture_output=True, text=True)
assert mark(id='L', cwd=P('toko'), jenis='riset').returncode == 0 and json.loads(mark(id='L').stdout) == {'last': 'sesi-masuk', 'jenis': 'riset'}
assert json.loads(mark(id='L', cwd=P('toko'), selesai=True).stdout)['last'] == 'sesi-selesai' and mark(id='L', jenis='x').returncode and mark(env={**cli, 'CLAUDECODE': '1'}, id='L', selesai=True).returncode
fire('UserPromptSubmit', 'L'); assert json.loads(mark(id='L').stdout) == {'last': 'sesi-masuk', 'jenis': 'riset'}
shutil.rmtree(tmp)
print('ok summary')
