// node test_ui.mjs: the deck's pure helpers.
import assert from 'node:assert'
import { agentTitle, statusWord } from '../mods/deck-live/lib/board.js'
import { shortPath } from '../mods/deck-live/lib/format.js'
const now = 1e12, m = 60_000
const w = (status, turn, ago) => statusWord({ status, turn, since: ago === null ? null : now - ago * m }, now)
assert.equal(w('blocked', 1, 1), 'putusan')
assert.equal(w('working', 1, 1), 'kerja')
assert.equal(w('done', 1, 1), 'beres')
assert.equal(w('idle', 1, 29), 'beres')
assert.equal(w('idle', 1, 31), 'gabut')
assert.equal(w('idle', 0, 1), 'gabut')
assert.equal(w('idle', 1, null), 'gabut')
assert.equal(statusWord({ status: 'idle', turn: 1, since: null, helper: true }, now), 'beres')
assert.equal(statusWord({ status: 'idle', turn: 0, since: null, helper: true }, now), 'gabut')
const p = { name: 'Claude Code' }
assert.equal(agentTitle({ tab_name: 'fix login', title: '✳ judul sesi', program: p }), 'fix login')
assert.equal(agentTitle({ tab_name: '2', title: '✳ judul sesi', program: p }), 'judul sesi')
assert.equal(agentTitle({ tab_name: '2', title: 'Claude Code', program: p }), 'Sesi baru')
assert.equal(shortPath('/Users/a', '/Users/a'), '~')
assert.equal(shortPath('/root/x', '/Users/a', true), '~/x')
assert.equal(shortPath('/Users/a/satu/dua/tiga/empat', '/Users/a', false, 16), '~/…/tiga/empat')
console.log('ok')
{
  const { waiting, canDeliver, complete, togglePick, fenced } = await import('../mods/deck-live/lib/inbox.js')
  const T = 1e6
  const it = { id: 'a', kind: 'izin', status: 'buka', terminal: 't1', made: 1 }
  const bl = { address: 't1', status: 'blocked', since: 1, cwd: '/x/y' }
  assert.deepEqual(waiting([it], [bl], {}, T).map((i) => i.id), ['a'])
  assert.deepEqual(waiting([], [bl], {}, T).map((i) => i.id), ['term-t1']) // no hook item: still shown
  assert.deepEqual(waiting([{ ...it, kind: 'tanya' }], [bl], {}, T).length, 2) // an old question doesn't cover a dialog
  assert.deepEqual(waiting([it], [bl], { a: T - 100 }, T), []) // just answered
  assert.deepEqual(waiting([it], [bl], { a: T - 9000 }, T).length, 1) // nobody took it: back
  assert.deepEqual(waiting([], [{ ...bl, since: T - 1000 }], {}, T), []) // the hook may still be writing
  const q = { kind: 'kirim', status: 'antre', terminal: 't1' }
  assert.equal(canDeliver(q, [bl]), false)
  assert.equal(canDeliver(q, [{ ...bl, status: 'working' }]), false)
  assert.equal(canDeliver({ ...q, urgent: true }, [{ ...bl, status: 'working' }]), true)
  assert.equal(canDeliver(q, []), true)
  assert.equal(complete([1, 2], { picks: [[0]], texts: ['', 'x'] }), true)
  assert.equal(complete([1, 2], { picks: [[0]], texts: ['', ' '] }), false)
  assert.deepEqual([togglePick([0], 1, false), togglePick([1], 0, true), togglePick([1], 1, true)], [[1], [0, 1], []])
  assert.ok(fenced('a ``` b').startsWith('````\n'))
  console.log('ok inbox')
}
{
  const { wordOf, cards, quotaNow, tokens, span } = await import('../mods/deck-live/lib/work.js')
  const T = 1e9
  const a = { address: 't1', status: 'idle', turn: 1, since: T - 60_000 }
  const q = [{ status: 'buka', kind: 'tanya', terminal: 't1' }]
  assert.equal(wordOf(a, q, T), 'putusan') // an open question waits for you, though Herdr says idle
  assert.equal(wordOf({ ...a, status: 'working' }, q, T), 'kerja')
  assert.equal(wordOf(a, [], T), 'beres')
  const ws = [{ id: 'w2', status: 'antre' }, { id: 'w1', status: 'antre' }, { id: 'w0', status: 'jalan', terminal: 't1' }]
  const c = cards([a, { address: 't2', helper: true, parent: 't1' }], ws, [], T)
  assert.deepEqual(c.map((x) => [x.id, x.column, x.helpers]), [['w1', 'antre', 0], ['w2', 'antre', 0], ['t1', 'beres', 1]])
  assert.equal(c[2].worker.id, 'w0')
  const lv = (pct, resetsAt) => quotaNow([{ label: '5h session', pct, resetsAt }], T)[0]
  assert.deepEqual([79, 80, 95].map((p) => lv(p, T + 1).level), ['aman', 'awas', 'penuh'])
  assert.deepEqual([lv(99, T - 1).pct, lv(99, T - 1).level], [0, 'aman']) // already reset
  assert.deepEqual([312_400, 1e6, 1_250_000, 999_600, 640, 200_000].map(tokens), ['312rb', '1 juta', '1,3 juta', '1 juta', '640', '200rb'])
  assert.deepEqual([5000, 125 * 60_000, 50 * 3600_000].map(span), ['5 dtk', '2 jam 05 mnt', '2 hari 2 jam'])
  console.log('ok work')
}
{
  const { findFile, version, ciWord, splitPath, repoOf } = await import('../mods/deck-live/lib/changes.js')
  const { parseDiff } = await import('../mods/deck-live/lib/diff.js')
  const f = { root: '/r', kind: 'git', log: undefined, base: 'a', files: [{ path: 'x/y.js', st: 'M', at: 1 }] }
  const hit = findFile([f], { root: '/r', kind: 'git', path: 'x/y.js' })
  assert.equal(hit.file.st, 'M')
  assert.equal(findFile([f], { root: '/r', kind: 'git', path: 'z' }), null)
  assert.notEqual(version(hit), version({ folder: f, file: { ...hit.file, at: 2 } })) // saved again: the diff is read again
  const ci = (...s) => ciWord(s.map((state) => ({ state }))).word
  assert.deepEqual([ci(), ci('lolos', 'dilewati'), ci('lolos', 'jalan'), ci('lolos', 'jalan', 'gagal'), ci('dilewati')], ['Tidak ada CI', 'CI lolos', '1 CI masih jalan', '1 CI gagal', 'CI dilewati'])
  assert.deepEqual([splitPath('a/b/c'), splitPath('c'), repoOf('https://github.com/o/r/pull/7')], [['a/b/', 'c'], ['', 'c'], 'o/r'])
  const [d] = parseDiff('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n a\n--- lama\n+++ baru\n')
  assert.deepEqual([d.add, d.del, d.to], [1, 1, 'x']) // code that looks like a header
  console.log('ok changes ui')
}
{
  const { top, long, groups } = await import('../mods/deck-live/lib/summary.js')
  assert.deepEqual([0, 0.3, 1, 3, 7, 31.2, 88.9, 100].map((n) => top(n)), [1, 0.4, 1, 4, 8, 40, 100, 100])
  assert.deepEqual([0, 1, 3, 11].map((n) => top(n, true)), [1, 1, 4, 20])
  assert.deepEqual([long('2026-12-29'), long('2026-12-29 07')], ['Sel, 29 Des', '07.00-07.59'])
  const days = Array.from({ length: 30 }, (_x, i) => `2026-12-${String(i + 1).padStart(2, '0')}`)
  assert.deepEqual(groups(days).map((g) => g.label), ['1 Des', '7 Des', '13 Des', '19 Des', '25 Des'])
  assert.deepEqual(groups(days.slice(0, 7)).length, 7)
  console.log('ok summary ui')
}
{
  const { tidy } = await import('../mods/deck-live/lib/changes.js')
  assert.equal(tidy('<!-- x -->A <details open><summary><strong>B</strong></summary> `<br>` <picture><img src="a"></picture>C</details>'), 'A B `<br>` C')
}
{
  const { nextStep } = await import('../mods/deck-live/lib/work.js')
  assert.equal(nextStep({ word: 'putusan', item: { title: 'Bash: ls' } }), 'Butuh kamu: Bash: ls')
  assert.equal(nextStep({ word: 'kerja', worker: { next: '- Tulis **tes**\n- Rapikan' } }), 'Tulis tes')
  assert.equal(nextStep({ word: 'kerja', said: 'Ketemu bug-nya. Kuperbaiki `a.js`, lalu tes ulang.' }), 'Kuperbaiki a.js, lalu tes ulang.')
  assert.equal(nextStep({ word: 'beres', said: 'Selesai.\n\nBerikutnya Fase 5.\n\nItu saja.' }), 'Berikutnya Fase 5.')
  assert.equal(nextStep({ word: 'beres', said: 'Selesai. Boleh lanjut?' }), 'Boleh lanjut?')
  assert.equal(nextStep({ word: 'gabut', said: '' }), 'Menunggu prompt darimu')
  console.log('ok next step')
}
{
  const { dragOver, landing } = await import('../mods/deck-live/lib/order.js')
  assert.deepEqual(dragOver(['a', 'b', 'c'], 'a', 'b', true), ['b', 'a', 'c'])
  assert.equal(dragOver(['a', 'b', 'c'], 'a', 'b', false), null) // not past its middle yet
  // Lands where it was dropped, past a tab the list doesn't show ("x"), whichever way it went.
  const move = (all, id, index) => { const r = all.filter((y) => y !== id); r.splice(index - 1, 0, id); return r.filter((y) => y !== 'x') }
  const all = ['a', 'x', 'b', 'c']
  for (const [id, order] of [['a', ['b', 'a', 'c']], ['a', ['b', 'c', 'a']], ['c', ['c', 'a', 'b']], ['c', ['a', 'c', 'b']], ['b', ['b', 'a', 'c']]]) assert.deepEqual(move(all, id, landing(all, order, id)), order)
  assert.deepEqual(move(['a', 'c'], 'c', landing(['a', 'c'], ['c', 'b', 'a'], 'c')), ['c', 'a']) // "b" closed meanwhile
  assert.equal(landing(['a'], ['b', 'a'], 'b'), 0)
}
