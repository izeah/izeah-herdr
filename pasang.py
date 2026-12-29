#!/usr/bin/env python3
"""Tema Herdr "izeah-herdr".

  python3 pasang.py                pasang tema dari repo ini ke Herdr dan Claude Code
  python3 pasang.py ambil          perbarui isi repo ini dari yang sedang terpasang

File lama yang berbeda disalin dulu ke ~/.config/herdr-app-backup/. Data (Inbox, riwayat, biaya) tidak disentuh.
"""
import filecmp, json, os, shutil, subprocess, sys, time

REPO = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.expanduser('~')
APP, CLAUDE = os.path.join(HOME, '.config/herdr-app'), os.path.join(HOME, '.claude')
BACKUP = os.path.join(HOME, '.config/herdr-app-backup', time.strftime('%Y-%m-%d-%H%M%S-pasang'))
PY, GH = '/opt/homebrew/bin/python3', '/opt/homebrew/bin/gh'  # as written in the files

HUB = ['hub.py', 'changes.py', 'pulls.py', 'summary.py', 'usage.py', 'workers.py', 'worker-settings.json',
       'test_changes.py', 'test_git.py', 'test_hub.py', 'test_summary.py', 'test_workers.py', 'test_ui.mjs']
APP_FILES = ['layouts/deck-live.json', 'layouts/izeah-herdr.svg', 'themes/deck.json', 'themes/deck-light.json'] + ['hub/' + f for f in HUB]
MODS = ['mods/deck-live', 'mods/deck-git', 'mods/deck-browser']
CLAUDE_FILES = ['skills/delegasi/SKILL.md', 'hud/usage-live.py', 'hud/statusline.sh', 'deck-statusline.sh', 'deck-statusline-prev.sh']
KEYS = 'layout:deck-live'
# The look settings.json gives where the layout has none.
LOOK = ['appearance', 'zoom', 'font_weight', 'font_ligatures', 'terminal_line_height', 'terminal_cell_width', 'terminal_scroll_speed', 'minimum_contrast', 'terminal_rtl']


def load(path, empty=None):
    if not os.path.exists(path):
        return {} if empty is None else empty
    with open(path) as f:
        return json.load(f)


def files():
    """(path in the repo, path in use)"""
    out = [('herdr-app/' + f, os.path.join(APP, f)) for f in APP_FILES] + [('claude/' + f, os.path.join(CLAUDE, f)) for f in CLAUDE_FILES]
    return [(os.path.join(REPO, a), b) for a, b in out]


def mods():
    return [(os.path.join(REPO, 'herdr-app', m), os.path.join(APP, m)) for m in MODS]


def copy(src, dst, swap):
    with open(src, 'rb') as f:
        data = f.read()
    for a, b in swap:
        data = data.replace(a.encode(), b.encode())
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    tmp = dst + '.baru'
    with open(tmp, 'wb') as f:
        f.write(data)
    shutil.copymode(src, tmp)
    os.replace(tmp, dst)


def tree(src, dst, swap):
    for root, dirs, names in os.walk(src):
        dirs[:] = [d for d in dirs if d != '__pycache__']
        for n in names:
            # Herdr writes the .d.ts and jsconfig.json files itself.
            if n not in ('.DS_Store', 'jsconfig.json') and not n.endswith('.d.ts'):
                copy(os.path.join(root, n), os.path.join(dst, os.path.relpath(os.path.join(root, n), src)), swap)


def write(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + '.baru', 'w') as f:
        f.write(json.dumps(data, indent=2, ensure_ascii=False) + '\n')
    if os.path.exists(path):
        shutil.copymode(path, path + '.baru')
    os.replace(path + '.baru', path)


def keep(path):
    """A copy of what is there now, once."""
    to = os.path.join(BACKUP, os.path.relpath(path, HOME))
    if os.path.exists(path) and not os.path.exists(to):
        os.makedirs(os.path.dirname(to), exist_ok=True)
        (shutil.copytree if os.path.isdir(path) else shutil.copy2)(path, to)


def ours(group):
    return any('hub/hub.py' in h.get('command', '') for h in group.get('hooks', []))


def take():
    for m, _ in mods():
        shutil.rmtree(m, ignore_errors=True)
    for repo, live in mods():
        tree(live, repo, [(HOME, '__HOME__')])
    for repo, live in files():
        copy(live, repo, [(HOME, '__HOME__')])
    settings, claude = load(os.path.join(APP, 'settings.json')), load(os.path.join(CLAUDE, 'settings.json'))
    write(os.path.join(REPO, 'gabung/herdr-keys.json'), {KEYS: load(os.path.join(APP, 'keys.json'))[KEYS]})
    write(os.path.join(REPO, 'gabung/herdr-settings.json'), {k: settings[k] for k in LOOK if k in settings})
    hooks = {e: [g for g in gs if ours(g)] for e, gs in claude.get('hooks', {}).items()}
    write(os.path.join(REPO, 'gabung/claude-hooks.json'), {e: gs for e, gs in hooks.items() if gs})
    print('Repo diperbarui dari yang terpasang.')
    dragged = {k: v for k, v in load(os.path.join(APP, 'layouts/.state/deck-live.json')).items() if k != 'file' and v}
    if dragged:
        print('Belum ikut, karena Herdr menyimpannya terpisah. Tulis ke layouts/deck-live.json dulu: %s' % json.dumps(dragged))


def install():
    if not os.path.exists(os.path.join(APP, 'keys.json')):
        sys.exit('%s/keys.json belum ada. Pasang Herdr dan buka sekali dulu.' % APP)
    if sys.version_info < (3, 9):
        sys.exit('Butuh Python 3.9 ke atas.')
    py = PY if os.path.exists(PY) else shutil.which('python3') or sys.executable
    gh = GH if os.path.exists(GH) else shutil.which('gh') or GH
    swap = [('__HOME__', HOME), (PY, py), (GH, gh)]
    # Read every file to merge into first: a broken one stops this before anything changes.
    keys_at, set_at, claude_at = os.path.join(APP, 'keys.json'), os.path.join(APP, 'settings.json'), os.path.join(CLAUDE, 'settings.json')
    keys, settings, claude = load(keys_at), load(set_at), load(claude_at)
    merge = lambda name: load(os.path.join(REPO, 'gabung', name))

    for repo, live in mods():
        keep(live)
        shutil.rmtree(live, ignore_errors=True)
        tree(repo, live, swap)
    for repo, live in files():
        # A status line of your own stays: Deck's calls it.
        if live.endswith('deck-statusline-prev.sh') and os.path.exists(live):
            continue
        if os.path.exists(live) and not filecmp.cmp(repo, live, False):
            keep(live)
        copy(repo, live, swap)
    # Sizes you dragged in an older copy would win over the layout's.
    state = os.path.join(APP, 'layouts/.state/deck-live.json')
    if os.path.exists(state):
        keep(state)
        os.remove(state)
    os.makedirs(os.path.join(CLAUDE, 'hud/cache'), exist_ok=True)

    for f in (keys_at, set_at, claude_at):
        keep(f)
    write(keys_at, {**keys, **merge('herdr-keys.json')})
    write(set_at, {**settings, **merge('herdr-settings.json')})
    hooks = claude.setdefault('hooks', {})
    for event, groups in json.loads(json.dumps(merge('claude-hooks.json')).replace(PY, py)).items():
        hooks[event] = [g for g in hooks.get(event, []) if not ours(g)] + groups
    line = claude.get('statusLine')
    if not line:
        claude['statusLine'] = {'type': 'command', 'command': os.path.join(CLAUDE, 'deck-statusline.sh')}
    write(claude_at, claude)

    print('Terpasang.' + (' File lama ada di %s' % BACKUP if os.path.isdir(BACKUP) else ''))
    if line and 'deck-statusline.sh' not in line.get('command', ''):
        print('Status line Claude milikmu dibiarkan. Untuk angka konteks yang tepat, aktifkan lewat halaman Agent (Cmd+Alt+3).')
    for name, path, why in (('claude', shutil.which('claude'), 'agent dan worker'), ('gh', shutil.which('gh'), 'halaman PR'), ('hc', os.path.join(HOME, '.local/bin/hc'), 'Inbox dan worker'), ('git', shutil.which('git'), 'Changes dan kartu Git')):
        if not path or not os.path.exists(path):
            print('Belum ada: %s (dipakai %s)' % (name, why))
    app = shutil.which('herdr-app') or os.path.join(HOME, '.local/bin/herdr-app')
    if os.path.exists(app) and '--tanpa-buka' not in sys.argv:
        r = subprocess.run([app, 'do', 'layout.switch', '{"name":"deck-live"}'], capture_output=True, text=True)
        if r.returncode == 0:
            print('Tema izeah-herdr sekarang aktif.')
            return
    print('Buka Herdr, lalu pilih "izeah-herdr" di Settings > Look.')


if __name__ == '__main__':
    take() if sys.argv[1:2] == ['ambil'] else install()
