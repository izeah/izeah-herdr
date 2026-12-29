"""python3 test_changes.py: changes.py and pulls.py against throwaway repositories, a fake log and a fake gh."""
import json, os, shutil, subprocess, sys, tempfile
here = os.path.dirname(os.path.abspath(__file__))
tmp = os.path.realpath(tempfile.mkdtemp())
P = lambda *a: os.path.join(tmp, *a)
open(P('gh'), 'w').write('''#!%s
import sys, json
a = sys.argv[1:]
open(%r, 'a').write(json.dumps(a) + '\\n')
if a[:2] == ['pr', 'view']:
    print(json.dumps({'state': 'OPEN', 'headRefOid': 'aaa', 'title': 'T', 'author': {'login': 'aku'}, 'reviews': [], 'comments': None, 'statusCheckRollup': [
        {'name': 'tes', 'status': 'COMPLETED', 'conclusion': 'SUCCESS'}, {'name': 'x', 'status': 'IN_PROGRESS', 'conclusion': ''}, {'context': 'lama', 'state': 'FAILURE'}]}))
elif a[:2] == ['pr', 'diff']: sys.exit('terlalu besar')
elif a[:2] == ['api', 'user']: print('aku')
else: print('{}')
''' % (sys.executable, P('gh-log')))
os.chmod(P('gh'), 0o700)
env = {k: v for k, v in os.environ.items() if not k.startswith(('CLAUDE', 'HC_', 'GIT_'))}
env.update(DECK_HUB=P('hub'), DECK_PROJECTS=P('projects'), DECK_GH=P('gh'), HOME=tmp)
os.makedirs(P('hub', 'workers')); os.makedirs(P('projects', 'p'))
# Settings that would break a parser that trusts the person's own diff format.
open(P('.gitconfig'), 'w').write('[diff]\n noprefix = true\n external = false\n mnemonicPrefix = true\n[color]\n ui = always\n[user]\n name = u\n email = u@u\n')
def run(*a, env=env):
    r = subprocess.run([sys.executable, os.path.join(here, 'hub.py'), *a], env=env, capture_output=True, text=True); assert r.returncode == 0, r.stderr; return json.loads(r.stdout)
def git(d, *a): return subprocess.run(['git', '-C', P(d), *a], env=env, check=True, capture_output=True, text=True).stdout.strip()
def put(path, text):
    os.makedirs(os.path.dirname(P(path)), exist_ok=True); open(P(path), 'w').write(text)
def look(*agents): return {f['root']: f for f in run('perubahan', json.dumps(agents))['folders']}
def rows(f): return {(x['st'], x['path'], x['from']) for x in f['files']}
def state(d): return open(P(d, '.git', 'index'), 'rb').read(), sorted(os.path.join(a, n) for a, _d, fs in os.walk(P(d, '.git', 'objects')) for n in fs)
lines = lambda n: ''.join('baris %d\n' % i for i in range(n))

# Changed, new, deleted, a renamed file and a renamed folder, none of it staged; ignored files and a nested repository stay out.
for i in range(3): put('r/lama/dalam/f%d' % i, lines(30 + i))
put('r/ubah.txt', lines(20)); put('r/hapus.txt', 'x\n'); put('r/nama tua.txt', lines(40).replace('baris', 'kata')); put('r/.gitignore', 'abai\n')
git('.', 'init', '-q', 'r'); git('r', 'add', '-A'); git('r', 'commit', '-qm', 'a'); start = git('r', 'rev-parse', 'HEAD')
put('r/ubah.txt', lines(21)); os.unlink(P('r/hapus.txt')); os.rename(P('r/nama tua.txt'), P('r/nama barú.txt')); os.rename(P('r/lama'), P('r/baru')); put('r/tes [1].txt', 'a\nb\n'); put('r/abai', 'x')
git('.', 'init', '-q', 'r/sarang'); put('r/sarang/z', 'z'); put('r/baru/dalam/f1', lines(31) + 'akhir\n')
was = state('r')
f = look({'terminal': 't1', 'cwd': P('r/baru')})[P('r')]
assert rows(f) == {('M', 'ubah.txt', None), ('D', 'hapus.txt', None), ('R', 'nama barú.txt', 'nama tua.txt'), ('A', 'tes [1].txt', None), ('R', 'baru/dalam/f1', 'lama/dalam/f1')}, f
assert f['dirs'] == [{'from': 'lama', 'to': 'baru', 'n': 3}] and f['agents'] == ['t1'] and f['since'] == 'commit' and (f['add'], f['del']) == (4, 1), f
d = lambda x, f=f: run('diff', json.dumps({**{k: f.get(k) for k in ('root', 'kind', 'base', 'log')}, **x}))['text']
t = d({'path': 'tes [1].txt'}); assert t.startswith('diff --git a/tes [1].txt b/tes [1].txt') and '+a\n+b' in t and '\x1b' not in t, t
assert 'rename from nama tua.txt' in d({'path': 'nama barú.txt', 'from': 'nama tua.txt'}) and '-x' in d({'path': 'hapus.txt'})
assert state('r') == was, 'the repository was written to'

# A worker's own commits stay visible, what was dirty before it is marked, and a lost start says so.
w = {'id': 'w1a2b3c4d-aaaa', 'made': 1, 'status': 'jalan', 'terminal': 't1', 'cwd': P('r'), 'sha': start, 'dirty': ['ubah.txt'], 'sessions': []}
put('hub/workers/%s.json' % w['id'], json.dumps(w)); git('r', 'add', 'ubah.txt', 'tes [1].txt'); git('r', 'commit', '-qm', 'b')
f = look({'terminal': 't1', 'cwd': P('r')})[P('r')]
assert f['since'] == 'worker' and {x['path']: x['before'] for x in f['files'] if x['path'] in ('ubah.txt', 'tes [1].txt')} == {'ubah.txt': True, 'tes [1].txt': False}, f
put('hub/workers/%s.json' % w['id'], json.dumps({**w, 'sha': 'f' * 40})); f = look({'terminal': 't1', 'cwd': P('r')})[P('r')]
assert f['since'] == 'commit' and f['note'] and not any(x['path'] == 'ubah.txt' for x in f['files']), f
# A worktree is its own folder, and stays after its worker's tab has closed.
git('r', 'worktree', 'add', '-q', '-b', 'w', P('pohon')); put('pohon/baru.txt', 'x\n')
put('hub/workers/%s.json' % w['id'], json.dumps({**w, 'cwd': P('pohon'), 'tree': P('pohon'), 'terminal': 't9', 'sha': git('r', 'rev-parse', 'HEAD')}))
f = look()[P('pohon')]; assert rows(f) == {('A', 'baru.txt', None)} and f['agents'] == [] and f['workers'] == [w['id']] and f['branch'] == 'w', f
os.unlink(P('hub/workers/%s.json' % w['id']))
# A broken repository says so and leaves nothing behind.
put('rusak/.git', 'gitdir: /tidak/ada\n'); t0 = P('t0'); os.mkdir(t0); f = run('perubahan', json.dumps([{'terminal': 't1', 'cwd': P('rusak')}]), env={**env, 'TMPDIR': t0})['folders'][0]
assert f['error'] and os.listdir(t0) == [], (f, os.listdir(t0))
# No commit yet.
git('.', 'init', '-q', 'kosong'); put('kosong/a', 'x\n'); assert rows(look({'terminal': 't1', 'cwd': P('kosong')})[P('kosong')]) == {('A', 'a', None)}

# Outside a repository: Claude's log, before its first edit against the disk. An edit inside one shows that repository.
def said(path, at, **r): return json.dumps({'timestamp': at, 'toolUseResult': {'filePath': P(path), 'structuredPatch': [], **r}}) + '\n'
hunk = [{'oldStart': 1, 'oldLines': 1, 'newStart': 1, 'newLines': 1, 'lines': ['-a', '+b']}]
put('biasa/m', 'satu\nDUA\ntiga\n'); put('biasa/dalam/n', 'x\n'); put('biasa/sama', 's\n'); put('biasa/tanpa', 'b\n')
put('projects/p/s.jsonl', said('biasa/m', '2', originalFile='satu\nX\n', structuredPatch=hunk) + said('biasa/m', '1', originalFile='satu\ndua\n') + said('biasa/dalam/n', '3', type='create', originalFile=None)
    + said('biasa/sama', '3', originalFile='s\n') + said('biasa/tanpa', '3', originalFile=None, structuredPatch=hunk) + said('biasa/gone', '3', originalFile='g\n') + said('biasa/lewat', '3', type='create') + said('kosong/a', '4', type='create'))
put('projects/p/s/subagents/a.jsonl', said('biasa/sub', '5', type='create')); put('biasa/sub', 'x\n')
g = look({'terminal': 't2', 'cwd': tmp, 'log': P('projects/p/s.jsonl')}); f = g[P('biasa')]
assert {x['path']: (x['st'], x['add'], x['del']) for x in f['files']} == {'m': ('M', 2, 1), 'dalam/n': ('A', 1, 0), 'tanpa': ('M', 1, 1), 'gone': ('D', 0, 1), 'sub': ('A', 1, 0)}, f
assert g[P('kosong')]['agents'] == ['t2'] and '+DUA' in d({'full': P('biasa/m')}, f) and '-dua' in d({'full': P('biasa/m')}, f) and '+b' in d({'full': P('biasa/tanpa')}, f)
assert run('perubahan', json.dumps([{'terminal': 't3', 'cwd': '/root', 'machine': 'vps', 'log': '/etc/passwd'}]))['away'] == [{'terminal': 't3', 'cwd': '/root', 'machine': 'vps'}]

# Pull requests: both shapes of CI, a diff GitHub won't give, and a review only of what was seen, only from the person.
url = 'https://github.com/o/r/pull/7'; pr = run('pr-isi', url)
assert [c['state'] for c in pr['checks']] == ['lolos', 'jalan', 'gagal'] and pr['mine'] and pr['diff'] is None and 'besar' in pr['diffError'], pr
def send(env=env, **k): return subprocess.run([sys.executable, os.path.join(here, 'hub.py'), 'pr-review', json.dumps({'url': url, 'sha': 'aaa', 'aksi': 'approve', **k})], env=env, capture_output=True, text=True)
posts = lambda: [a for a in map(json.loads, open(P('gh-log'))) if 'POST' in a]
assert send(env={**env, 'CLAUDECODE': '1'}).returncode and send(sha='bbb').returncode and send(aksi='komentar').returncode and send(aksi='merge').returncode and send(url='https://github.com/o/r/pull/7/../x').returncode and not posts()
assert send(aksi='revisi', isi='@perbaiki ini').returncode == 0
assert posts() == [['api', '-X', 'POST', 'repos/o/r/pulls/7/reviews', '-f', 'commit_id=aaa', '-f', 'event=REQUEST_CHANGES', '-f', 'body=@perbaiki ini']], posts()
shutil.rmtree(tmp)
print('ok changes')
