// The Inbox's data: hub/hub.py keeps one file per item, written by Claude's hooks. One store for
// every copy of the mod; each part that shows it follows the folder, so changes land at once.
import { exec, appHome, home, watchFolder, writeTextFile, checking, notify, window, shared, setShared } from 'herdr'
import { agentList, quota, tickQuota } from './data.js'
import { quotaNow } from './lib/work.js'
import { waiting, canDeliver } from './lib/inbox.js'

function store() {
  const s = (globalThis[Symbol.for('herdr.deck-live.hub')] ??= {})
  s.items ??= []
  s.workers ??= []
  s.drafts ??= {} // item id → { picks: [[index]], texts: [text] }, or 'new' → the new item's form
  s.sent ??= {} // item id → when its answer was written: hidden at once, back if nobody took it
  return s
}

const PYTHON = '/opt/homebrew/bin/python3'
const dir = () => `${appHome()}/hub`

/** Runs hub.py; its error is thrown in plain words. */
export async function hub(...args) {
  const r = await exec(PYTHON, [`${dir()}/hub.py`, ...args], { cwd: home() })
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split('\n').pop() || 'hub.py gagal')
  return r.stdout
}

export const items = () => store().items
export const workers = () => store().workers
/** Claude's cost per day ({ today, days, sessions }), and the open pull requests; null until read. */
export const cost = () => store().cost ?? null
export const pulls = () => store().pulls ?? null
export const loadPulls = async () => { store().pulls = JSON.parse(await hub('pr')) }
export const sessionState = async (o) => JSON.parse(await hub('sesi', JSON.stringify(o)))
export const drafts = () => store().drafts
export const loadError = () => store().error ?? null

export function loadHub() {
  const s = store()
  s.again = true
  // A reload of the mod can end a load halfway: this store outlives it, so its mark can't be trusted for long.
  if (Date.now() - (s.loadingAt ?? 0) > 20_000) s.loading = null
  if (s.loading) return s.loading
  s.loadingAt = Date.now()
  const mine = (async () => {
    try {
      while (s.again) {
        s.again = false
        const d = JSON.parse(await hub('daftar'))
        s.items = d.items
        s.workers = d.workers
      }
      s.error = null
    } catch (e) {
      s.error = String(e?.message ?? e)
    } finally {
      if (s.loading === mine) s.loading = null
    }
  })()
  s.loading = mine
  return mine
}

/** Keeps `view` current with the inbox folder until its close(). `after` runs on each load, outside render. */
export function follow(cx, view, after) {
  if (checking()) return
  view.hubWatch = {}
  for (const name of ['inbox', 'workers']) cx.spawn(async (cx) => {
    while (!view.hubClosed) {
      await loadHub()
      after?.(cx)
      cx.notify()
      if (view.hubClosed) return
      try {
        await (view.hubWatch[name] = watchFolder(`${dir()}/${name}`))
      } catch {
        await cx.sleep(5000)
      }
    }
  })
  // A missed event, a closed session and a queued prompt whose agent is free again.
  cx.timer.every(2500, (cx) => {
    const s = store()
    const list = agentList()
    if (s.items.some((i) => canDeliver(i, list)) && !(Date.now() - (s.kicked ?? 0) < 4000)) {
      s.kicked = Date.now()
      hub('kirim').catch((e) => notify({ title: 'Prompt belum terkirim', body: String(e.message), level: 'error' }))
    }
    if (Date.now() - (view.hubPolled ?? 0) > 15_000) {
      view.hubPolled = Date.now()
      cx.spawn(async (cx) => { await loadHub(); after?.(cx); cx.notify() })
    }
  })
}

export function unfollow(view) {
  view.hubClosed = true
  for (const w of Object.values(view.hubWatch ?? {})) w.cancel()
}

/** What needs the person now: open items, and agents waiting at a dialog no hook told us about. */
/** What runs on its own while Herdr is open: the queue of tasks, the quota and its warning, cost and pull requests. One copy: the tab strip's. */
export function tick(cx) {
  if (checking()) return
  const s = store()
  const every = (key, ms, job) => {
    s.at ??= {}
    if (Date.now() - (s.at[key] ?? 0) < ms) return
    s.at[key] = Date.now()
    cx.spawn(async (cx) => {
      try { await job() } catch (e) { s.tickError = `${key}: ${e?.message ?? e}` } finally { s.at[key] = Date.now() }
      cx.notify()
    })
  }
  cx.timer.every(3000, (cx) => {
    if (s.workers.some((w) => w.status === 'antre' || w.kabar)) every('jalankan', 8000, () => hub('jalankan'))
    tickQuota(cx)
    warn()
    if (window()?.visible === false) return
    every('biaya', 60_000, async () => { s.cost = JSON.parse(await hub('biaya')) })
    if (s.cost) every('pr', 300_000, loadPulls)
  })
}

/** Once per quota window: it passed 80%. */
function warn() {
  for (const w of quotaNow(quota().windows, Date.now())) {
    if (w.level === 'aman') continue
    const key = `${w.short}:${Math.round(w.resetsAt / 600_000)}`
    const told = shared('deck.quota.warned') ?? {}
    if (told[w.short] === key) continue
    setShared('deck.quota.warned', { ...told, [w.short]: key })
    notify({ title: `Kuota Claude ${w.name.toLowerCase()} sudah ${w.pct}%`, body: 'Worker baru ditahan mulai 95%.', level: 'warning' })
  }
}

export const attention = () => waiting(store().items, agentList(), store().sent, Date.now())

export async function answer(id, body) {
  const s = store()
  await writeTextFile(`${dir()}/answers/${id}.json`, JSON.stringify({ id, ...body }), null)
  s.sent[id] = Date.now()
}

export const unanswered = (id) => { const at = store().sent[id]; return Boolean(at) && Date.now() - at > 5000 }
