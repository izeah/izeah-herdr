// Pure helpers for workers, Kanban and quota: no Herdr or GPUI imports, so tests run them under Node.
import { statusWord } from './board.js'

export const COLUMNS = [
  { id: 'antre', name: 'ANTRE', none: 'Tidak ada tugas menunggu' },
  { id: 'putusan', name: 'PUTUSAN', none: 'Tidak ada yang menunggu kamu' },
  { id: 'kerja', name: 'KERJA', none: 'Tidak ada yang sedang jalan' },
  { id: 'beres', name: 'BERES', none: 'Belum ada yang baru selesai' },
  { id: 'gabut', name: 'GABUT', none: 'Tidak ada agent menganggur' },
]
export const JENIS = ['fitur', 'bug', 'refactor', 'riset', 'konten', 'review', 'lainnya']
export const WSTATUS = { antre: 'ANTRE', mulai: 'MEMBUKA TAB', jalan: 'BERJALAN', selesai: 'SELESAI', gagal: 'GAGAL', berhenti: 'TERMINAL DITUTUP', batal: 'DIBATALKAN' }
export const LIVE = ['mulai', 'jalan']
export const WARN = 80
export const HOLD = 95

/** An agent's status word, counting a question it left in the Inbox as waiting for you. */
export function wordOf(a, items, now) {
  const w = statusWord(a, now)
  return w !== 'kerja' && items.some((i) => i.status === 'buka' && i.terminal === a.address) ? 'putusan' : w
}

/** Every top-level agent, with its worker task if it has one, and every task that hasn't started. */
export function cards(agents, workers, items, now) {
  const mine = (a) => workers.find((w) => w.terminal === a.address && w.status !== 'antre') ?? null
  const live = agents.filter((a) => !a.helper).map((a) => ({
    id: a.address, agent: a, worker: mine(a), column: wordOf(a, items, now), helpers: agents.filter((h) => h.helper && h.parent === a.address).length,
  }))
  return [...workers.filter((w) => w.status === 'antre').reverse().map((w) => ({ id: w.id, agent: null, worker: w, column: 'antre', helpers: 0 })), ...live]
}

/** Each quota window as it stands now: a window that has reset starts from zero again. */
export function quotaNow(windows, now) {
  return (windows ?? []).map((w) => {
    const over = Boolean(w.resetsAt) && w.resetsAt <= now
    const pct = over ? 0 : w.pct
    return { ...w, pct, over, name: w.label.startsWith('5') ? '5 jam' : 'Mingguan', short: w.label.startsWith('5') ? '5 jam' : 'mgg', level: pct >= HOLD ? 'penuh' : pct >= WARN ? 'awas' : 'aman' }
  })
}

const id = (n, digits) => n.toFixed(digits).replace('.', ',').replace(/,0$/, '')
export const tokens = (n) => (n >= 999_500 ? `${id(n / 1e6, 1)} juta` : n >= 1000 ? `${Math.round(n / 1000)}rb` : String(Math.round(n ?? 0)))
export const money = (n) => (n === null || n === undefined ? '-' : `$${n.toFixed(2)}`)

/** "2 jam 05 mnt" for a length of time. */
export function span(ms) {
  const m = Math.max(0, Math.floor(ms / 60_000))
  if (m < 1) return `${Math.max(0, Math.floor(ms / 1000))} dtk`
  if (m < 60) return `${m} mnt`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h} jam ${String(m % 60).padStart(2, '0')} mnt` : `${Math.floor(h / 24)} hari ${h % 24} jam`
}

const NEXT = /(berikutnya|selanjutnya|langkah|tinggal|sisanya|next step|next,|lanjut)/i
const plain = (s) => s.replace(/```[\s\S]*?```/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*(?:#+|[-*>]|\d+\.)\s+/gm, '').replace(/[*_`]/g, '')
const sentences = (s) => plain(s).split(/\n+|(?<=[.!?:])\s+(?=[\p{Lu}"0-9])/u).map((x) => x.trim()).filter(Boolean)

/** What comes next for an agent: what waits for you, a worker's own word, else what its last message says. */
export function nextStep({ word, item, worker, said }) {
  if (item) return `Butuh kamu: ${item.title}`
  if (worker?.next) return sentences(worker.next)[0] ?? null
  const all = sentences(said ?? '')
  // At work, a message ends with what it is about to do.
  if (word === 'kerja') return all[all.length - 1] ?? 'Sedang mengerjakan prompt terakhirmu'
  const last = all[all.length - 1]
  return (last?.endsWith('?') ? last : all.filter((x) => NEXT.test(x)).pop()) ?? 'Menunggu prompt darimu'
}
