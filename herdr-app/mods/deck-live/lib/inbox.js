// Pure Inbox helpers: no Herdr or GPUI imports, so tests run them under Node.
export const SENT_MS = 5000

export const KIND = { pilihan: 'Pertanyaan', izin: 'Izin', plan: 'Plan', tanya: 'Pertanyaan', terminal: 'Terminal', kirim: 'Prompt', catatan: 'Catatan' }
export const STATUS = {
  buka: 'Menunggu kamu', antre: 'Antre', aktif: 'Aktif', dijawab: 'Dijawab', dibalas: 'Dibalas di terminal', terminal: 'Dijawab di terminal',
  batal: 'Dibatalkan', terkirim: 'Terkirim', gagal: 'Gagal', dihapus: 'Dihapus', diabaikan: 'Diabaikan',
}

/** Open items plus one per agent blocked with nothing in the Inbox for it (a trust dialog, a failed hook, another program). */
export function waiting(items, agents, sent = {}, now = 0) {
  const open = items.filter((i) => i.status === 'buka' && !(now - (sent[i.id] ?? 0) < SENT_MS))
  const covered = (a) => items.some((i) => i.terminal === a.address
    && ((i.status === 'buka' && i.kind !== 'tanya') || (i.closed && now - i.closed < SENT_MS)))
  const bare = agents.filter((a) => a.status === 'blocked' && !(a.since && now - a.since < 3000) && !covered(a)).map((a) => ({
    id: `term-${a.address}`, kind: 'terminal', status: 'buka', title: 'Butuh kamu di terminal', terminal: a.address,
    app: a.program?.name ?? a.app ?? 'Agent', cwd: a.cwd, root: null, project: String(a.cwd ?? '').split('/').filter(Boolean).pop() ?? '~',
    made: a.since ?? now, updated: a.since ?? now, derived: true,
  }))
  return [...bare, ...open].sort((a, b) => b.made - a.made)
}

/** Whether a queued prompt can go now (hub.py checks again before typing); a gone agent settles it too. */
export function canDeliver(i, agents) {
  if (i.kind !== 'kirim' || i.status !== 'antre') return false
  const a = agents.find((x) => x.address === i.terminal)
  return !a || (a.status !== 'blocked' && (Boolean(i.urgent) || a.status !== 'working'))
}

/** Every question of an item has an option or a text. */
export const complete = (questions, d) => questions.every((_q, i) => (d?.picks?.[i]?.length ?? 0) > 0 || Boolean(d?.texts?.[i]?.trim()))

export const togglePick = (picks = [], i, multi) => (picks.includes(i) ? picks.filter((x) => x !== i) : multi ? [...picks, i].sort((a, b) => a - b) : [i])

/** Agent text drawn as Markdown never loads an image by itself. */
export const noImages = (md) => String(md ?? '').replace(/!\[/g, '[')

/** Text as a code block, with a fence longer than any inside it. */
export function fenced(text, lang = '') {
  const longest = Math.max(2, ...(String(text).match(/`+/g) ?? []).map((m) => m.length))
  const f = '`'.repeat(longest + 1)
  return `${f}${lang}\n${text}\n${f}`
}

const p2 = (n) => String(n).padStart(2, '0')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
export function when(ms) {
  if (!ms) return '-'
  const d = new Date(ms)
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${p2(d.getHours())}:${p2(d.getMinutes())}`
}
