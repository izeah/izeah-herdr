"""What agents changed on disk: every folder they work in, its files, and one file's diff.

Repositories are compared with their last commit, or with the commit a worker started from. Nothing is
written to them: new files are put in a throwaway index with a throwaway object folder. Outside a
repository only Claude's own Edit/Write calls are known, from its log.
"""
import collections, glob, json, os, shutil, subprocess, tempfile, time
from concurrent.futures import ThreadPoolExecutor
import hub, workers

NEW, ROWS, TEXT = 2000, 400, 600_000   # untracked files read, files listed, characters of one diff
DIFF = ['--no-ext-diff', '--no-textconv', '--no-color', '--src-prefix=a/', '--dst-prefix=b/']


class Repo:
    """A repository seen through a throwaway index in which its new files count as added."""
    def __init__(self, root):
        self.root, self.tmp = root, tempfile.mkdtemp(prefix='deck-changes-')
        self.env = {**os.environ, 'GIT_OPTIONAL_LOCKS': '0', 'GIT_LITERAL_PATHSPECS': '1', 'LC_ALL': 'C'}

    def __enter__(self):
        try:
            return self.open()
        except BaseException:  # __exit__ doesn't run for a failed start.
            self.__exit__()
            raise

    def open(self):
        index, objects = self.git('rev-parse', '--path-format=absolute', '--git-path', 'index', '--git-path', 'objects').decode().splitlines()
        os.mkdir(os.path.join(self.tmp, 'objects'))
        if os.path.exists(index):
            shutil.copy(index, os.path.join(self.tmp, 'index'))
        self.env.update(GIT_INDEX_FILE=os.path.join(self.tmp, 'index'), GIT_OBJECT_DIRECTORY=os.path.join(self.tmp, 'objects'), GIT_ALTERNATE_OBJECT_DIRECTORIES=objects)
        return self

    def __exit__(self, *_):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def git(self, *args, stdin=None):
        r = subprocess.run(['git', '-c', 'core.quotePath=false', '-c', 'core.fsmonitor=false', '-C', self.root, *args], env=self.env, input=stdin, capture_output=True, timeout=20)
        if r.returncode:
            raise RuntimeError(hub.clip(r.stderr.decode(errors='replace'), 200) or 'git gagal')
        return r.stdout

    def commit(self, ref):
        try:
            return self.git('rev-parse', '-q', '--verify', ref + '^{commit}').decode().strip()
        except RuntimeError:
            return None

    def base(self, sha):
        """(what to compare with, whether that is `sha`)"""
        got = sha and self.commit(sha)
        return got or self.commit('HEAD') or self.git('hash-object', '-t', 'tree', '/dev/null').decode().strip(), bool(got)

    def add_new(self, *paths):
        """Returns how many new files were left out."""
        out = self.git('ls-files', '-o', '--exclude-standard', '-z', '--', *paths).split(b'\0')
        new = [p for p in out if p and not p.endswith(b'/')]
        if new:
            self.git('add', '-N', '--pathspec-from-file=-', '--pathspec-file-nul', stdin=b'\0'.join(new[:NEW]))
        return max(0, len(new) - NEW)


def names(z):
    """git diff --name-status -z → [(status, path, old path)]"""
    t, i, out = z.decode(errors='replace').split('\0'), 0, []
    while i < len(t) and t[i]:
        two = t[i][0] in 'RC'
        out.append((t[i][0], t[i + 2] if two else t[i + 1], t[i + 1] if two else None))
        i += 3 if two else 2
    return out


def numbers(z):
    """git diff --numstat -z → path → (added, removed), None for a binary file"""
    t, i, out = z.decode(errors='replace').split('\0'), 0, {}
    while i < len(t) and t[i]:
        a, d, p = t[i].split('\t', 2)
        out[p or (t[i + 2] if t[i + 2] != '/dev/null' else t[i + 1])] = (None, None) if a == '-' else (int(a), int(d))
        i += 1 if p else 3
    return out


def moved(old, new):
    """('lama', 'baru') for lama/x/f → baru/x/f; None when the file itself was renamed or only went deeper."""
    a, b = old.split('/'), new.split('/')
    if a[-1] != b[-1]:
        return None
    while a and b and a[-1] == b[-1]:
        a.pop(), b.pop()
    return ('/'.join(a), '/'.join(b)) if a and b else None


def stamp(path):
    try:
        return os.lstat(path).st_mtime
    except OSError:
        return None


def repo(root, starts, dirty):
    """starts: the commits workers began from, oldest first."""
    out = {'root': root, 'kind': 'git', 'branch': None, 'since': 'commit', 'files': [], 'dirs': [], 'total': 0, 'add': 0, 'del': 0, 'note': None}
    try:
        with Repo(root) as r:
            try:
                out['branch'] = r.git('symbolic-ref', '-q', '--short', 'HEAD').decode().strip()
            except RuntimeError:
                pass
            out['base'], ours = r.base(starts[0] if starts else None)
            if starts:
                out.update({'since': 'worker'} if ours else {'note': 'Commit awal worker sudah tidak ada. Dibandingkan dengan commit terakhir.'})
            cut = r.add_new()
            if cut:
                out['note'] = '%d file baru lain tidak dibaca.' % cut
            opts = [*DIFF, '-z', '-M', out['base'], '--']
            rows, count = names(r.git('diff', '--name-status', *opts)), numbers(r.git('diff', '--numstat', *opts))
    except (RuntimeError, OSError, ValueError, subprocess.TimeoutExpired) as e:
        return {**out, 'error': hub.clip(e, 200)}
    dirs = collections.Counter(m for st, p, old in rows if st == 'R' for m in [moved(old, p)] if m and not os.path.isdir(os.path.join(root, m[0])))
    out['dirs'] = [{'from': a, 'to': b, 'n': n} for (a, b), n in dirs.items()]
    for st, p, old in rows:
        a, d = count.get(p, (None, None))
        out['add'] += a or 0
        out['del'] += d or 0
        # The folder's own row stands for files that only moved along with it.
        if st == 'R' and moved(old, p) in dirs and not a and not d:
            continue
        out['files'].append({'path': p, 'st': st, 'from': old, 'add': a, 'del': d, 'at': stamp(os.path.join(root, p)), 'before': p in dirty or old in dirty})
    out['total'] = len(out['files'])
    out['files'] = sorted(out['files'], key=lambda f: f['path'])[:ROWS]
    return out


def dirty(cwd):
    """The files already changed when a worker starts, so they aren't taken for its work."""
    root = hub.project_of(cwd)
    if os.path.exists(os.path.join(root, '.git')):
        try:
            with Repo(root) as r:
                r.add_new()
                return [x for _st, p, old in names(r.git('diff', '--name-status', *DIFF, '-z', '-M', r.base(None)[0], '--')) for x in (p, old) if x][:NEW]
        except (RuntimeError, OSError, ValueError, subprocess.TimeoutExpired):
            pass
    return []


def edits(log):
    """path → {'base': its text before Claude's first edit (None: unknown), 'patches'}, from a session's log and its sub-agents'."""
    log = os.path.realpath(log or '')
    import usage
    if not log.startswith(os.path.realpath(usage.PROJECTS) + os.sep) or not log.endswith('.jsonl'):
        return {}
    rows = []
    for p in [log] + glob.glob(glob.escape(log[:-6]) + '/subagents/**/*.jsonl', recursive=True):
        try:
            with open(p, errors='replace') as f:
                for line in f:
                    if '"structuredPatch"' not in line:
                        continue
                    try:
                        d = json.loads(line)
                    except ValueError:
                        continue
                    r = d.get('toolUseResult')
                    if isinstance(r, dict) and isinstance(r.get('filePath'), str):
                        rows.append((d.get('timestamp') or '', r))
        except OSError:
            continue
    out = {}
    for _at, r in sorted(rows, key=lambda x: x[0]):
        e = out.setdefault(os.path.abspath(r['filePath']), {'base': '' if r.get('type') == 'create' else r.get('originalFile'), 'new': r.get('type') == 'create', 'patches': []})
        e['patches'] += r.get('structuredPatch') or []
    return out


def loose(paths, found, text=False):
    """Files outside any repository: before Claude's first edit against the disk now. Rows, or one file's diff."""
    out = []
    with tempfile.TemporaryDirectory(prefix='deck-changes-') as tmp:
        for side in 'ab':
            os.mkdir(os.path.join(tmp, side))
        for n, p in enumerate(paths):
            e, now = found[p], os.path.isfile(p)
            if e['base'] is None:
                continue
            if not e['new']:
                with open(os.path.join(tmp, 'a', str(n)), 'w', errors='surrogateescape', newline='') as f:
                    f.write(e['base'])
            if now:
                shutil.copyfile(p, os.path.join(tmp, 'b', str(n)))
        def git(*a):
            return subprocess.run(['git', 'diff', '--no-index', '--no-renames', *DIFF, *a, 'a', 'b'], cwd=tmp, capture_output=True, timeout=20).stdout
        count = {os.path.basename(k): v for k, v in numbers(git('--numstat', '-z')).items()} if not text else {}
        for n, p in enumerate(paths):
            e, now = found[p], os.path.isfile(p)
            hunks = [l for h in e['patches'] for l in ['@@ -%d,%d +%d,%d @@' % (h['oldStart'], h['oldLines'], h['newStart'], h['newLines']), *h['lines']]]
            if text:
                return git().decode(errors='replace') if e['base'] is not None else '\n'.join(['--- a/f', '+++ b/f', *hunks])
            if e['base'] is None:
                a, d = sum(l.startswith('+') for l in hunks), sum(l.startswith('-') for l in hunks)
            elif str(n) in count:
                a, d = count[str(n)]
            elif e['new'] == now:  # An empty file came or went.
                a = d = 0
            else:
                continue  # Back to what it was, or made and gone again.
            out.append({'path': p, 'st': 'D' if not now else 'A' if e['new'] else 'M', 'from': None, 'add': a, 'del': d, 'at': stamp(p), 'before': False})
    return out


def git(raw):
    """Where a folder stands with git, in a word and a few facts. Read only; what the remote has is as of the last fetch."""
    cwd = json.loads(raw)['cwd']
    env = {**os.environ, 'GIT_OPTIONAL_LOCKS': '0', 'LC_ALL': 'C'}
    run = lambda *a: subprocess.run(['git', '-c', 'core.fsmonitor=false', '-C', cwd, *a], env=env, capture_output=True, text=True, errors='replace', timeout=10)
    say = lambda word, level, facts=(), **more: {'word': word, 'level': level, 'facts': list(facts), **more}
    if not os.path.isdir(cwd):
        return say('FOLDER TIDAK ADA', 'gagal')
    top = run('rev-parse', '--show-toplevel', '--absolute-git-dir')
    if top.returncode:
        if 'not a git repository' in top.stderr:
            return say('BELUM DI-INIT', 'kosong', ['Folder ini bukan repo git'])
        return say('TIDAK TERBACA', 'gagal', [hub.clip(top.stderr, 160)])
    root, gitdir = top.stdout.splitlines()[:2]
    st = run('status', '--porcelain=v2', '--branch', '--show-stash')
    if st.returncode:
        return say('TIDAK TERBACA', 'gagal', [hub.clip(st.stderr, 160)], root=root)
    head, n = {}, collections.Counter()
    for line in st.stdout.splitlines():
        if line.startswith('# '):
            k, _, v = line[2:].partition(' ')
            head[k] = v
        elif line[0] in '12':
            n['staged'] += line[2] != '.'
            n['diubah'] += line[3] != '.'
        elif line[0] in 'u?':
            n[line[0]] += 1
    branch, up = head.get('branch.head'), head.get('branch.upstream')
    first, detached = head.get('branch.oid') == '(initial)', branch == '(detached)'
    ahead, behind = (abs(int(x)) for x in head.get('branch.ab', '+0 -0').split())
    remote = bool(run('remote').stdout.strip())
    # Without an upstream: commits no remote has.
    alone = 0 if first or up or not remote else int(run('rev-list', '--count', 'HEAD', '--not', '--remotes').stdout.strip() or 0)
    doing = next((w for f, w in (('rebase-merge', 'REBASE'), ('rebase-apply', 'REBASE'), ('MERGE_HEAD', 'MERGE'), ('CHERRY_PICK_HEAD', 'CHERRY-PICK'), ('REVERT_HEAD', 'REVERT'), ('BISECT_LOG', 'BISECT'))
                  if os.path.exists(os.path.join(gitdir, f))), None)
    local = n['staged'] + n['diubah'] + n['?'] + n['u']
    word, level = next(x for c, *x in (
        (n['u'], 'ADA KONFLIK', 'gagal'), (doing, 'SEDANG %s' % doing, 'awas'), (first, 'BELUM ADA COMMIT', 'awas'), (detached, 'DETACHED HEAD', 'awas'),
        (not remote, 'BELUM ADA REMOTE', 'awas'), (not up, 'BELUM ADA UPSTREAM', 'awas'), ('branch.ab' not in head, 'UPSTREAM HILANG', 'awas'),
        (ahead and behind, 'BERCABANG', 'awas'), (ahead, 'BELUM DI-PUSH', 'awas'), (behind, 'PERLU DI-PULL', 'awas'), (local, 'BELUM DI-COMMIT', 'awas'), (True, 'SUDAH DI-PUSH', 'aman')) if c)
    facts = [t % c for c, t in ((n['u'], '%d konflik'), (ahead or alone, '%d commit belum di-push'), (behind, '%d commit belum di-pull'), (n['staged'], '%d staged'),
                                (n['diubah'], '%d diubah'), (n['?'], '%d baru'), (int(head.get('stash', 0)), '%d stash')) if c]
    if not local:
        facts.append('tidak ada perubahan lokal')
    at, _, subject = ('' if first else run('log', '-1', '--format=%ct%x00%s').stdout.strip()).partition('\0')
    return say(word, level, facts, root=root, branch=None if detached else branch, upstream=up, last={'at': int(at) * 1000, 'subject': hub.clip(subject, 120)} if at else None)


def is_repo(root):
    return os.path.exists(os.path.join(root, '.git'))


def listing(raw):
    """raw: [{terminal, cwd, log, machine}], the agents Herdr shows."""
    agents, ws = json.loads(raw), workers.all_()
    repos, others, away = {}, [], []
    def join(root, who):
        repos.setdefault(root, [])
        if who and who not in repos[root]:
            repos[root].append(who)
    for a in agents:
        if a.get('machine'):
            away.append({'terminal': a['terminal'], 'cwd': a.get('cwd'), 'machine': a['machine']})
            continue
        cwd = os.path.realpath(a.get('cwd') or os.path.expanduser('~'))
        found, mine = edits(a.get('log')), {'in': [], 'out': []}
        if is_repo(hub.project_of(cwd)):
            join(hub.project_of(cwd), a['terminal'])
        for p in found:
            real = os.path.realpath(p)
            root = hub.project_of(os.path.dirname(real))
            if is_repo(root):
                join(root, a['terminal'])
            elif '/tmp/claude-' not in real:  # Claude's own scratch folder.
                mine['in' if real.startswith(cwd.rstrip('/') + '/') else 'out'].append(p)
        got = [(v, loose(v, found)) for v in mine.values() if v]
        for paths, rows in got:
            if rows:
                top = os.path.commonpath([os.path.dirname(r['path']) for r in rows])
                files = [{**r, 'full': r['path'], 'path': os.path.relpath(r['path'], top)} for r in rows]
                others.append({'root': top, 'kind': 'log', 'log': a['log'], 'agents': [a['terminal']], 'workers': [], 'since': 'sesi', 'dirs': [], 'note': None, 'files': sorted(files, key=lambda f: f['path'])[:ROWS],
                               'total': len(files), 'add': sum(f['add'] or 0 for f in files), 'del': sum(f['del'] or 0 for f in files)})
        if not is_repo(hub.project_of(cwd)) and not any(rows for _p, rows in got):
            others.append({'root': cwd, 'kind': 'log', 'log': a.get('log'), 'agents': [a['terminal']], 'workers': [], 'since': 'sesi', 'dirs': [], 'note': None, 'files': [], 'total': 0, 'add': 0, 'del': 0})
    # A worker's worktree stays after its tab closes: so does its result.
    for w in ws:
        if w.get('tree') and os.path.isdir(w['tree']):
            join(os.path.realpath(w['tree']), w.get('terminal') if any(a['terminal'] == w.get('terminal') for a in agents) else None)

    def one(item):
        root, who = item
        mine = [w for w in reversed(ws) if w.get('sha') and os.path.realpath(hub.project_of(w['cwd'])) == root and (w.get('terminal') in who or w.get('tree'))]
        return {**repo(root, [w['sha'] for w in mine], set(mine[0].get('dirty') or []) if mine else set()), 'agents': who, 'workers': [w['id'] for w in mine]}
    with ThreadPoolExecutor(6) as pool:
        out = list(pool.map(one, repos.items()))
    return {'at': hub.now(), 'folders': sorted(out + others, key=lambda f: (not f['total'] and not f['dirs'], f['root'])), 'away': away}


def diff(raw):
    """raw: {root, kind, base, path, from} of a repository's file, or {kind: 'log', log, full}."""
    d = json.loads(raw)
    if d.get('kind') == 'log':
        found = edits(d.get('log'))
        if d.get('full') not in found:
            raise SystemExit('file ini tidak ada di log')
        text = loose([d['full']], found, text=True)
    else:
        if not is_repo(d['root']):
            raise SystemExit('bukan repo git')
        paths = [p for p in (d.get('from'), d['path']) if p]
        with Repo(d['root']) as r:
            r.add_new(*paths)
            base = r.commit(d['base']) or r.base(None)[0]
            text = r.git('diff', *DIFF, '-M', base, '--', *paths).decode(errors='replace')
    return {'text': text[:TEXT], 'cut': len(text) > TEXT}
