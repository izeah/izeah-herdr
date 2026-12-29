"""python3 test_hub.py: hub.py against a throwaway folder and a fake hc."""
import json, os, subprocess, sys, tempfile, time
here = os.path.dirname(os.path.abspath(__file__))
tmp = tempfile.mkdtemp()
hc = os.path.join(tmp, 'hc')
open(hc, 'w').write('''#!/bin/sh
if [ "$1" = get ]; then echo "{\\"state\\":\\"live\\",\\"status\\":{\\"state\\":\\"$(cat %s/state)\\"}}"; elif [ "$1" = send ]; then echo "$@" >> %s/sent; fi
''' % (tmp, tmp))
os.chmod(hc, 0o700)
env = {**os.environ, 'DECK_HUB': tmp, 'DECK_HC': hc, 'CLAUDE_CODE_ENTRYPOINT': 'cli', 'HC_TERMINAL_ID': 't9'}
HUB = [sys.executable, os.path.join(here, 'hub.py')]
log = os.path.join(tmp, 's.jsonl')

def items(): return json.loads(subprocess.run(HUB + ['daftar'], env=env, capture_output=True, text=True, check=True).stdout)['items']
def state(s): open(os.path.join(tmp, 'state'), 'w').write(s)
def sent():
    p = os.path.join(tmp, 'sent')
    return open(p).read().splitlines() if os.path.exists(p) else []
def rec(role, content): open(log, 'a').write(json.dumps({'type': role, 'message': {'content': content}}) + '\n')
def start(tool, ti, env=env):
    p = subprocess.Popen(HUB + ['hook'], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    p.stdin.write(json.dumps({'hook_event_name': 'PermissionRequest', 'session_id': 's1', 'cwd': tmp, 'transcript_path': log, 'tool_name': tool, 'tool_input': ti})); p.stdin.close()
    return p
def opened():
    for _ in range(50):
        o = [i for i in items() if i['status'] == 'buka']
        if o: return o[0]
        time.sleep(.05)
    raise AssertionError('item tidak muncul')
def answer(i, **a):
    os.makedirs(tmp + '/answers', exist_ok=True)
    json.dump({'id': i['id'], **a}, open(tmp + '/answers/%s.json' % i['id'], 'w'))
def out(p): p.wait(5); s = p.stdout.read(); return json.loads(s)['hookSpecificOutput']['decision'] if s else None
def fire(ev, **k):
    r = subprocess.run(HUB + ['hook'], env=env, input=json.dumps({'hook_event_name': ev, 'session_id': 's1', 'cwd': tmp, 'transcript_path': log, **k}), capture_output=True, text=True, check=True)
    return r.stdout

rec('user', 'Bikin tombol'); rec('assistant', [{'type': 'text', 'text': 'Lihat https://contoh.id/a.'}])
qs = {'questions': [{'question': 'Warna?', 'header': 'W', 'options': [{'label': 'Merah'}, {'label': 'Biru'}]},
                    {'question': 'Fitur?', 'header': 'F', 'multiSelect': True, 'options': [{'label': 'A'}, {'label': 'B'}]}]}
# Options, several at once, free text, and an incomplete answer that must not go through.
p = start('AskUserQuestion', qs); i = opened()
assert (i['task'], i['links'], i['kind']) == ('Bikin tombol', ['https://contoh.id/a'], 'pilihan'), i
answer(i, answers=[{'picks': [0]}]); time.sleep(.8); assert p.poll() is None, 'jawaban tak lengkap diterima'
answer(i, answers=[{'text': 'Hijau'}, {'picks': [0, 1], 'text': 'A dulu'}])
assert out(p)['updatedInput']['answers'] == {'Warna?': 'Hijau', 'Fitur?': 'A, B (catatan: A dulu)'}
assert items()[0]['status'] == 'dijawab'
# Permission: secrets masked in the item, untouched in the decision; deny carries the reason.
cmd = {'command': 'curl -H "Authorization: Bearer abcdef123456" x'}
p = start('Bash', cmd); i = opened(); assert 'abcdef' not in json.dumps(i)
answer(i, action='izinkan'); assert out(p) == {'behavior': 'allow'}
p = start('Bash', cmd); answer(opened(), action='tolak', text='jangan'); assert out(p) == {'behavior': 'deny', 'message': 'jangan'}
p = start('ExitPlanMode', {'plan': '# Rencana\nisi'}); i = opened(); assert i['title'] == 'Setujui plan: Rencana'
answer(i, action='izinkan', mode='acceptEdits'); assert out(p)['updatedPermissions'][0]['mode'] == 'acceptEdits'
# Answered in the terminal: the hook ends without a decision.
rec('assistant', [{'type': 'tool_use', 'id': 'u1', 'name': 'Bash', 'input': {'command': 'ls'}}])
p = start('Bash', {'command': 'ls'}); opened(); rec('user', [{'type': 'tool_result', 'tool_use_id': 'u1'}])
assert out(p) is None and items()[0]['status'] == 'terminal'
# The same call again: the old one's result is not this one's, and a late log still brings its context.
p = start('Bash', {'command': 'ls'}); i = opened(); time.sleep(1.2); assert p.poll() is None
rec('assistant', [{'type': 'text', 'text': 'Sekali lagi'}]); rec('assistant', [{'type': 'tool_use', 'id': 'u2', 'name': 'Bash', 'input': {'command': 'ls'}}])
time.sleep(1.2); assert opened()['context'] == 'Sekali lagi'
rec('user', [{'type': 'tool_result', 'tool_use_id': 'u2'}]); assert out(p) is None and items()[0]['status'] == 'terminal'
# The log says it a little differently (a default filled in), and an unrelated call ends first.
rec('assistant', [{'type': 'tool_use', 'id': 'r1', 'name': 'Read', 'input': {}}])
p = start('Edit', {'file_path': 'a', 'old_string': 'x', 'new_string': 'y'}); opened()
rec('user', [{'type': 'tool_result', 'tool_use_id': 'r1'}]); time.sleep(1.2); assert p.poll() is None
rec('assistant', [{'type': 'tool_use', 'id': 'e1', 'name': 'Edit', 'input': {'file_path': 'a', 'old_string': 'x', 'new_string': 'y', 'replace_all': False}}])
rec('user', [{'type': 'tool_result', 'tool_use_id': 'e1'}]); assert out(p) is None and items()[0]['status'] == 'terminal'
# Killed by Claude (its timeout), and headless Claude.
p = start('Bash', {'command': 'x'}); opened(); p.terminate(); assert out(p) is None and items()[0]['status'] == 'batal'
n = len(items()); assert out(start('Bash', cmd, {**env, 'CLAUDE_CODE_ENTRYPOINT': 'sdk-cli'})) is None and len(items()) == n
# A finished message that asks, closed by the person's next prompt.
fire('Stop', last_assistant_message='Sudah selesai.'); assert len(items()) == n
fire('Stop', last_assistant_message='Beres.\n\n**Lanjut fase 2?**'); assert items()[0]['title'] == 'Lanjut fase 2?'
fire('UserPromptSubmit'); assert items()[0]['status'] == 'dibalas'
# Queue: never into a dialog, normal waits for the turn, urgent doesn't.
def new(**k): return subprocess.run(HUB + ['baru', json.dumps(k)], env=env, capture_output=True, text=True)
kirim = lambda: subprocess.run(HUB + ['kirim'], env=env, check=True)
state('blocked'); new(text='biasa', to='t9'); new(text='-darurat', to='t9', urgent=True); time.sleep(.5); assert sent() == []
state('working'); kirim(); assert sent() == ['send --json t9 -- -darurat'], sent()
kirim(); assert len(sent()) == 1
state('idle'); kirim(); assert sent()[-1].endswith('biasa') and items()[0]['status'] == 'terkirim'
assert new(text='x', to='t9; rm').returncode and new(text=' ').returncode
# A terminal that doesn't answer: the prompt is saved once, stays queued, and is sent once later.
normal = open(hc).read(); open(hc, 'w').write('#!/bin/sh\nsleep 5\n'); env['DECK_HC_TIMEOUT'] = '0.3'; n = len(sent())
t0 = time.time(); assert new(text='lambat', to='t9').returncode == 0 and time.time() - t0 < 1
time.sleep(.8); kirim(); assert [i['status'] for i in items() if i.get('text') == 'lambat'] == ['antre']
open(hc, 'w').write(normal); del env['DECK_HC_TIMEOUT']; kirim(); kirim(); assert len(sent()) == n + 1
# What Claude said, read from its screen: past tool lines, not past the person's prompt.
sys.path.insert(0, here); import hub
R = '─' * 40
assert hub.said_on('❯ hai\n⏺ Butuh warna.\n  Ya.\n⏺ Write(a.txt)\n' + R + '\n Ask') == 'Butuh warna.\nYa.'
assert hub.said_on('⏺ lama\n❯ hai\n⏺ Write(a.txt)\n' + R + '\n Ask') == '' and hub.said_on('⏺ tanpa dialog') == ''
# Notes reach only their own project, or all.
new(text='pakai pnpm', kind='catatan', cwd=tmp); new(text='jawab singkat', kind='catatan'); new(text='lain', kind='catatan', cwd='/usr')
c = json.loads(fire('SessionStart'))['hookSpecificOutput']['additionalContext']
assert 'pakai pnpm' in c and 'jawab singkat' in c and 'lain' not in c.split('\n', 1)[1]
assert not os.path.exists(tmp + '/hook-error.log'), open(tmp + '/hook-error.log').read()
print('ok')
