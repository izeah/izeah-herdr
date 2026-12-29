"""python3 test_git.py: changes.git against throwaway repositories."""
import json, os, shutil, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import changes
tmp = os.path.realpath(tempfile.mkdtemp())
env = {**os.environ, 'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_CONFIG_SYSTEM': '/dev/null'}
A, B = os.path.join(tmp, 'a'), os.path.join(tmp, 'b')

def g(d, *a, ok=True):
    subprocess.run(['git', '-c', 'user.name=x', '-c', 'user.email=x@x', '-C', d, *a], check=ok, capture_output=True, env=env)
def put(d, name, text):
    with open(os.path.join(d, name), 'w') as f: f.write(text)
def commit(d, name, text):
    put(d, name, text); g(d, 'add', name); g(d, 'commit', '-m', 'ubah ' + name)
def want(word, *facts, d=A):
    got = changes.git(json.dumps({'cwd': d}))
    assert got['word'] == word and all(f in got['facts'] for f in facts), (word, facts, got)
    return got
try:
    want('FOLDER TIDAK ADA')
    os.mkdir(A); want('BELUM DI-INIT')
    g(A, 'init', '-b', 'main'); want('BELUM ADA COMMIT')
    commit(A, 'f', '1'); assert want('BELUM ADA REMOTE', 'tidak ada perubahan lokal')['last']['subject'] == 'ubah f'
    subprocess.run(['git', 'init', '--bare', '-b', 'main', os.path.join(tmp, 'r.git')], check=True, capture_output=True, env=env)
    g(A, 'remote', 'add', 'origin', os.path.join(tmp, 'r.git')); want('BELUM ADA UPSTREAM', '1 commit belum di-push')
    g(A, 'push', '-u', 'origin', 'main'); got = want('SUDAH DI-PUSH'); assert (got['branch'], got['upstream'], got['level']) == ('main', 'origin/main', 'aman')
    put(A, 'f', '2'); put(A, 'baru', ''); want('BELUM DI-COMMIT', '1 diubah', '1 baru')
    g(A, 'add', 'f'); want('BELUM DI-COMMIT', '1 staged')
    g(A, 'stash'); want('BELUM DI-COMMIT', '1 stash', '1 baru'); os.remove(os.path.join(A, 'baru'))
    g(tmp, 'clone', 'r.git', 'b'); commit(B, 'f', 'b'); want('BELUM DI-PUSH', '1 commit belum di-push', d=B)
    g(B, 'push'); g(A, 'fetch'); want('PERLU DI-PULL', '1 commit belum di-pull')
    commit(A, 'f', 'a'); want('BERCABANG')
    g(A, 'merge', 'origin/main', ok=False); want('ADA KONFLIK', '1 konflik')
    put(A, 'f', 'c'); g(A, 'add', 'f'); want('SEDANG MERGE')
    g(A, 'merge', '--abort'); g(A, 'checkout', '--detach'); assert want('DETACHED HEAD')['branch'] is None
    print('ok git')
finally:
    shutil.rmtree(tmp)
