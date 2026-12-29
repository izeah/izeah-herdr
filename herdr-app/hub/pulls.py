"""Pull requests on GitHub, through gh: the open ones, one in full, and a review the person sends."""
import json, os, re, subprocess, time
from concurrent.futures import ThreadPoolExecutor
import hub

PRS = os.path.join(hub.HUB, 'pr.json')
GH = os.environ.get('DECK_GH') or '/opt/homebrew/bin/gh'
TEXT = 1_500_000
EVENTS = {'approve': 'APPROVE', 'revisi': 'REQUEST_CHANGES', 'komentar': 'COMMENT'}


def gh(args, cwd=None, raw=False):
    """What gh printed; (False, why) when it failed."""
    try:
        r = subprocess.run([GH, *args], cwd=cwd, env={**os.environ, 'GH_PROMPT_DISABLED': '1', 'NO_COLOR': '1'}, capture_output=True, text=True, errors='replace', timeout=25)
        if r.returncode:
            return False, hub.clip(r.stderr or r.stdout, 300) or 'gh gagal'
        return True, r.stdout if raw else json.loads(r.stdout)
    except (subprocess.TimeoutExpired, OSError, ValueError) as e:
        return False, hub.clip(e, 300)


def prs():
    """Open pull requests of the repositories agents worked in, and those that ask for your review."""
    import usage
    since = time.time() - 30 * 86400
    cwds = {f.get('cwd') for f in (hub.read(usage.CACHE) or {}).values() if f['key'][1] > since}
    roots = {hub.project_of(c) for c in cwds if c and os.path.isdir(c)}
    roots = {r for r in roots if os.path.exists(os.path.join(r, '.git'))}

    def repo(root):
        url = subprocess.run(['git', '-C', root, 'remote', '-v'], capture_output=True, text=True).stdout
        if 'github.com' not in url:
            return True, []
        return gh(['pr', 'list', '--state', 'open', '--limit', '50', '--json', 'number,title,url,author,createdAt,updatedAt,headRefName,isDraft,reviewDecision'], root)
    with ThreadPoolExecutor(6) as pool:
        asked = pool.submit(gh, ['search', 'prs', '--review-requested=@me', '--state=open', '--limit', '50', '--json', 'number,title,url,author,createdAt,updatedAt,isDraft'])
        lists = list(zip(roots, pool.map(repo, roots)))
        asked = asked.result()
    out, errors = {}, []
    for root, (ok, rows) in lists + [(None, asked)]:
        if not ok:
            errors.append(hub.clip('%s: %s' % (os.path.basename(root) if root else 'Yang meminta review-mu', rows), 200))
            continue
        for p in rows:
            out.setdefault(p['url'], {**p, 'root': root})
            out[p['url']]['asked'] = out[p['url']].get('asked') or root is None
    # Failed altogether: unknown, not zero.
    got = {'at': hub.now(), 'prs': sorted(out.values(), key=lambda p: p['createdAt']) if len(errors) < len(lists) + 1 else None, 'errors': errors}
    hub.write(PRS, got)
    return got


def parts(url):
    m = re.fullmatch(r'https://github\.com/([\w.-]+)/([\w.-]+)/pull/(\d+)', str(url or ''))
    if not m:
        raise SystemExit('link PR tidak valid')
    return m.groups()


def check(c):
    """GitHub has two shapes: check runs (status, conclusion) and commit statuses (state)."""
    word = (c.get('conclusion') if c.get('status') == 'COMPLETED' else 'PENDING') if 'status' in c else c.get('state')
    state = {'SUCCESS': 'lolos', 'PENDING': 'jalan', 'EXPECTED': 'jalan', 'NEUTRAL': 'dilewati', 'SKIPPED': 'dilewati'}.get(word, 'gagal')
    return {'name': c.get('name') or c.get('context') or 'CI', 'state': state, 'url': c.get('detailsUrl') or c.get('targetUrl')}


def detail(url):
    parts(url)
    fields = 'number,title,url,body,author,state,isDraft,createdAt,updatedAt,baseRefName,headRefName,headRefOid,additions,deletions,changedFiles,files,statusCheckRollup,reviewDecision,mergeable,reviews,comments'
    with ThreadPoolExecutor(3) as pool:
        view, diff, me = pool.submit(gh, ['pr', 'view', url, '--json', fields]), pool.submit(gh, ['pr', 'diff', url, '--color', 'never'], None, True), pool.submit(gh, ['api', 'user', '--jq', '.login'], None, True)
        (ok, d), (got, text), (known, login) = view.result(), diff.result(), me.result()
    if not ok:
        raise SystemExit(d)
    login = login.strip() if known else None
    said = [{'who': (r.get('author') or {}).get('login') or '?', 'at': r.get('submittedAt') or r.get('createdAt'), 'state': r.get('state'), 'text': hub.clip(r.get('body'), 4000)}
            for r in (d.pop('reviews') or []) + (d.pop('comments') or []) if r.get('body') or r.get('state') in ('APPROVED', 'CHANGES_REQUESTED')]
    return {**d, 'at': hub.now(), 'me': login, 'mine': bool(login) and (d.get('author') or {}).get('login') == login, 'checks': [check(c) for c in d.pop('statusCheckRollup') or []],
            'said': sorted(said, key=lambda x: x['at'] or '')[-20:], 'diff': text[:TEXT] if got else None, 'cut': got and len(text) > TEXT, 'diffError': None if got else text}


def review(raw):
    """Only what the person saw: refused when the pull request moved on since."""
    import workers
    workers.person_only()
    d = json.loads(raw)
    owner, repo, n = parts(d.get('url'))
    event, text = EVENTS.get(d.get('aksi')), str(d.get('isi') or '').strip()
    if not event:
        raise SystemExit('aksi tidak valid')
    if event != 'APPROVE' and not text:
        raise SystemExit('tulis isinya dulu')
    ok, now = gh(['pr', 'view', d['url'], '--json', 'headRefOid,state'])
    if not ok:
        raise SystemExit(now)
    if now['state'] != 'OPEN':
        raise SystemExit('PR ini sudah ditutup')
    if not d.get('sha') or now['headRefOid'] != d['sha']:
        raise SystemExit('Ada commit baru sejak kamu membukanya. Muat ulang, lalu cek lagi.')
    ok, r = gh(['api', '-X', 'POST', 'repos/%s/%s/pulls/%s/reviews' % (owner, repo, n), '-f', 'commit_id=' + d['sha'], '-f', 'event=' + event, '-f', 'body=' + text])
    if not ok:
        raise SystemExit(r)
    return {'ok': True}
