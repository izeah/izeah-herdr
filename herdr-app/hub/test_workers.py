"""python3 test_workers.py: workers.py and usage.py against a throwaway folder, a fake hc and a fake herdr-app."""
import json, os, subprocess, sys, tempfile, time
here = os.path.dirname(os.path.abspath(__file__))
tmp = tempfile.mkdtemp()
P = lambda *a: os.path.join(tmp, *a)
# terms: "t1 working" per line. herdr-app opens t<n>, unless `broken` exists.
open(P('hc'), 'w').write('''#!%s
import sys, os, json
T = %r
rows = [l.split() for l in open(T + '/terms').read().split('\\n') if l]
if sys.argv[1] == 'ls': print(json.dumps({'terminals': [{'address': a, 'state': 'live', 'status': s} for a, s in rows]}))
elif sys.argv[1] == 'get': print(json.dumps({'state': 'live', 'status': dict(rows)[sys.argv[2]]}) if sys.argv[2] in dict(rows) else '{}')
elif sys.argv[1] == 'send': open(T + '/sent', 'a').write(json.dumps([os.environ.get('HC_TERMINAL_ID'), *sys.argv[2:]]) + '\\n')
''' % (sys.executable, tmp))
open(P('app'), 'w').write('''#!%s
import sys, os, json, time
T = %r
if sys.argv[1] == 'ls': print(json.dumps({'spaces': [{'id': 'spA', 'tabs': [{'terminals': [{'terminal': 't1'}]}]}]})); sys.exit()
open(T + '/opened', 'a').write(json.dumps(sys.argv[1:]) + '\\n')
if os.path.exists(T + '/broken'): sys.exit('rusak')
time.sleep(.2)
n = 't%%d' %% (100 + len(open(T + '/opened').readlines()))
open(T + '/terms', 'a').write(n + ' working\\n')
print(json.dumps({'space': 'spA', 'tab': 'tab' + n, 'terminal': n}))
''' % (sys.executable, tmp))
for n in ('hc', 'app'): os.chmod(P(n), 0o700)
def quota(five, resets=3600): json.dump({'fetchedAt': time.time(), 'five_hour': {'used_percentage': five, 'resets_at': time.time() + resets}}, open(P('q'), 'w'))
quota(20)
base = {k: v for k, v in os.environ.items() if not k.startswith(('CLAUDE', 'HC_'))}
base.update(DECK_HUB=tmp, DECK_HC=P('hc'), DECK_APP=P('app'), DECK_QUOTA=P('q'), DECK_PROJECTS=P('projects'))
agent = {**base, 'CLAUDECODE': '1', 'CLAUDE_CODE_ENTRYPOINT': 'cli', 'HC_TERMINAL_ID': 't1', 'CLAUDE_CODE_SESSION_ID': 's-parent'}
HUB = [sys.executable, os.path.join(here, 'hub.py')]
def run(*a, env=base, stdin=None): return subprocess.run(HUB + list(a), env=env, capture_output=True, text=True, input=stdin)
def ws(): return {w['name']: w for w in json.loads(run('daftar').stdout)['workers']}
def terms(*rows): open(P('terms'), 'w').write('\n'.join(rows) + '\n')
def opened(): return [json.loads(l) for l in open(P('opened'))] if os.path.exists(P('opened')) else []
def task(name, folder, **k): return json.dumps({'nama': name, 'tugas': 'kerjakan ' + name, 'folder': P(folder), **k})
def git(d, *a): subprocess.run(['git', '-C', P(d), '-c', 'user.name=x', '-c', 'user.email=x@x', *a], check=True, capture_output=True)
for d in ('a', 'b', 'c', 'd'):
    os.makedirs(P(d, 'sub')); git(d, 'init', '-q'); open(P(d, 'sub', 'f'), 'w').close(); git(d, 'add', '.'); git(d, 'commit', '-qm', 'x')
terms('t1 idle')

# Two at the same moment, in two repositories: both start, once each.
ps = [subprocess.Popen(HUB + ['worker', task(n, n, jenis='bug')], env=agent, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for n in ('a', 'b')]
for p in ps: assert p.wait(10) == 0, p.stderr.read()
w = ws(); assert {w[n]['status'] for n in 'ab'} == {'jalan'} and len(opened()) == 2, w
cmd = opened()[0]; assert cmd[cmd.index('--space') + 1] == 'spA' and cmd[cmd.index('--focus') + 1] == 'false'
argv = json.loads(cmd[cmd.index('--argv') + 1]); assert argv[argv.index('--permission-mode') + 1] == 'auto' and argv[-1].startswith('Tugas: kerjakan')
assert 'dirty' not in w['a'] and json.load(open(P('workers', w['a']['id'] + '.json')))['dirty'] == [] and len(w['a']['sha']) == 40 and w['a']['jenis'] == 'bug' and w['a']['by'] == {'terminal': 't1', 'session': 's-parent'}
# No third slot, whatever the repository; its reason is told.
assert run('worker', stdin=task('c', 'c')).returncode == 0; assert ws()['c']['status'] == 'antre' and 'slot' in ws()['c']['why']
# Who may delegate: not a headless Claude, one outside Herdr, or a worker. Only the person allows a worktree.
A = w['a']['terminal']
for env in ({**agent, 'CLAUDE_CODE_ENTRYPOINT': 'sdk-cli'}, {k: v for k, v in agent.items() if k != 'HC_TERMINAL_ID'}, {**agent, 'HC_TERMINAL_ID': A}):
    assert run('worker', task('x', 'd'), env=env).returncode != 0
assert run('worktree', ws()['c']['id'], env=agent).returncode != 0 and run('akhiri', ws()['c']['id'], env=agent).returncode != 0
assert run('worker', task('x', 'tidak-ada')).returncode != 0 and 'x' not in ws()
# Reports: progress, then the result, told to the agent that delegated from the worker's own terminal. The slot goes to c.
wa = {**agent, 'HC_TERMINAL_ID': A}
assert run('lapor', 'progres', 'baca kode', env=wa).returncode == 0
assert run('lapor', 'selesai', 'beres token=rahasia123', '--next', 'cek', 'UI', env=wa).returncode == 0
terms('t1 idle', A + ' idle', w['b']['terminal'] + ' working')
a = ws()['a']; assert a['status'] == 'selesai' and a['next'] == 'cek UI' and 'rahasia123' not in json.dumps(a) and [p['kind'] for p in a['progress']] == ['progres', 'selesai']
sent = [json.loads(l) for l in open(P('sent'))]; assert len(sent) == 1 and sent[0][0] == A and sent[0][1] == 't1' and 'bukan pesan dari user' in sent[0][3]
assert run('lapor', 'progres', 'x', env=agent).returncode != 0
for _ in range(30):
    run('jalankan')
    if ws()['c']['status'] == 'jalan': break
    time.sleep(.1)
assert ws()['c']['status'] == 'jalan'
# An idle worker frees its slot but keeps its repository until it reports; a subfolder is the same repository.
C, B = ws()['c']['terminal'], w['b']['terminal']
old = json.load(open(P('workers', w['b']['id'] + '.json'))); old['started'] -= 60_000; json.dump(old, open(P('workers', w['b']['id'] + '.json'), 'w'))
terms('t1 idle', B + ' idle', C + ' working')
run('worker', task('b2', 'b/sub')); b2 = ws()['b2']; assert b2['status'] == 'antre' and '"b"' in b2['why'] and b2['clash'], b2
# The person allows a worktree: its own folder and branch, the repository untouched.
assert run('worktree', b2['id']).returncode == 0; b2 = ws()['b2']
assert b2['status'] == 'jalan' and b2['cwd'].endswith('/sub') and b2['cwd'].startswith(os.path.realpath(P('worktrees'))) or b2['cwd'].startswith(P('worktrees')), b2
# Forgot to report: its last words are kept, and it isn't done until someone says so.
hook = lambda ev, env, **k: subprocess.run(HUB + ['hook'], env=env, input=json.dumps({'hook_event_name': ev, 'cwd': tmp, **k}), capture_output=True, text=True, check=True)
wb = {**agent, 'HC_TERMINAL_ID': B}
hook('SessionStart', wb, session_id='s-baru'); hook('Stop', wb, session_id='s-baru', last_assistant_message='sudah kuubah')
b = ws()['b']; assert b['last'] == 'sudah kuubah' and b['status'] == 'jalan' and b['session'] == 's-baru' and len(b['sessions']) == 2
assert run('akhiri', b['id']).returncode == 0 and ws()['b']['status'] == 'selesai'
# The person's own words reach the worker whole; only what is listed is masked.
assert 'password: string' not in run('daftar').stdout
# An agent at a dialog hears of it later, once; also when a worker's terminal was closed.
n = len(open(P('sent')).readlines()); terms('t1 blocked'); assert ws()['c']['status'] == 'berhenti'
run('jalankan'); assert len(open(P('sent')).readlines()) == n
terms('t1 idle'); run('jalankan'); run('jalankan'); got = [json.loads(l) for l in open(P('sent'))][n:]
assert len(got) == 0 and not ws()['c'].get('kabar'), got  # c was the person's own task: nobody to tell
quota(20); run('worker', task('g', 'd', tugas='ubah password: string'), env=agent); g = ws()['g']
assert 'password: string' in json.loads(opened()[-1][opened()[-1].index('--argv') + 1])[-1] and 'password: string' not in g['task']
terms('t1 blocked'); assert ws()['g']['status'] == 'berhenti'; run('jalankan'); assert len(open(P('sent')).readlines()) == n
terms('t1 idle'); run('jalankan'); run('jalankan'); got = [json.loads(l) for l in open(P('sent'))][n:]
assert len(got) == 1 and '"g"' in got[0][3] and 'ditutup' in got[0][3], got
# Quota: held at 95%, not once that window has reset.
terms('t1 idle'); assert ws()['c']['status'] == 'berhenti' and ws()['a']['status'] == 'selesai'
quota(96); run('worker', task('d', 'd')); assert ws()['d']['status'] == 'antre' and 'kuota' in ws()['d']['why']
quota(96, -5); run('jalankan'); assert ws()['d']['status'] == 'jalan'
# A tab that can't open fails once instead of opening again and again.
terms('t1 idle'); ws(); open(P('broken'), 'w').close(); n = len(opened())
run('worker', task('e', 'a')); run('jalankan'); run('jalankan'); assert ws()['e']['status'] == 'gagal' and len(opened()) == n + 1
# An unreachable Herdr stops nobody.
os.unlink(P('broken')); run('worker', task('f', 'a')); os.unlink(P('terms')); assert ws()['f']['status'] == 'jalan'
evs = [json.loads(l)['ev'] for l in open(P('events.jsonl'))]; assert evs.count('worker-masuk') == 8 and evs.count('worker-mulai') == 7, evs

# Cost: repeated lines once, a resumed copy once per day, cache writes by their lifetime, dated model names.
os.makedirs(P('projects', 'p')); u = {'input_tokens': 1_000_000, 'output_tokens': 0}
row = lambda id, model, usage: json.dumps({'type': 'assistant', 'timestamp': '2026-12-29T05:00:00.000Z', 'cwd': tmp, 'message': {'id': id, 'model': model, 'usage': usage}}, separators=(',', ':')) + '\n'
one = row('m1', 'claude-opus-5-6', u) * 3 + row('m2', 'claude-opus-5-6', {'cache_creation_input_tokens': 2_000_000, 'cache_creation': {'ephemeral_1h_input_tokens': 1_000_000}, 'cache_read_input_tokens': 1_000_000})
one += row('m3', 'claude-haiku-4-5-20251001', u) + row('m4', 'claude-haiku-5-5', u) + row('m5', 'claude-entah', u)
open(P('projects', 'p', 'satu.jsonl'), 'w').write(one); open(P('projects', 'p', 'dua.jsonl'), 'w').write(one)
os.makedirs(P('projects', 'p', 'dua', 'subagents')); open(P('projects', 'p', 'dua', 'subagents', 'agent-x.jsonl'), 'w').write(one)
d = json.loads(run('biaya').stdout); want = 4 + (5 + 8 + .2) + 1 + .5
assert abs(sum(d['days'].values()) - want) < .001 and abs(d['sessions']['dua'] - want) < .001 and d['unknown'] == 3, d
# Claude deleted its logs: the day stays. A conversation is only read from Claude's own folder.
os.unlink(P('projects', 'p', 'dua', 'subagents', 'agent-x.jsonl')); os.unlink(P('projects', 'p', 'satu.jsonl')); os.unlink(P('projects', 'p', 'dua.jsonl')); assert abs(sum(json.loads(run('biaya').stdout)['days'].values()) - want) < .001
open(P('luar.jsonl'), 'w').write(json.dumps({'type': 'user', 'message': {'content': 'x'}})); assert json.loads(run('obrolan', P('luar.jsonl')).stdout) == []
print('ok workers')
