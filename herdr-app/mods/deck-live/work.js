// Workers and Kanban: the Worker page of the panel, the full-window board, one card's popup, and a
// new task. Tasks live in hub/workers (hub.js); a card is an agent, with its task when it is a worker.
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { home, notify, openOverlay, closeOverlay, props, window, checking } from 'herdr'
import { palette, MONO, icon, iconButton, label, seg, tile, programForAgent, wordBadge, Field, tone, raise, statCard } from './ui.js'
import { agentList, contextOf, usageEntry, pump, quota } from './data.js'
import { pickAgent, showPanel, activePanel } from './nav.js'
import { agentTitle } from './lib/board.js'
import { shortPath } from './lib/format.js'
import { sessionIdFromPath } from './lib/usage.js'
import { COLUMNS, JENIS, WSTATUS, LIVE, cards, quotaNow, tokens, money, span } from './lib/work.js'
import { KIND, STATUS, when } from './lib/inbox.js'
import { items, workers, cost, pulls, follow, unfollow, attention, hub, loadHub, loadError, sessionState } from './hub.js'
import { Inbox, button, markdown as md, textBox, openInbox, stop } from './inbox.js'

const MOD = 'deck-live'
export const openCard = (c) => openOverlay({ mod: MOD, kind: 'dialog', modal: true, width: 860, height: 860, props: { part: 'card', terminal: c.agent?.address ?? c.worker?.terminal ?? null, worker: c.worker?.id ?? null } })
export const openNewTask = () => openOverlay({ mod: MOD, kind: 'dialog', modal: true, width: 600, height: 560, props: { part: 'newtask' } })

const markdown = (t, id, text) => div().w_full().text_size(13).line_height('19px').text_color(t.fg2).child(md(t, id, text))
const levelColor = (t, level) => ({ penuh: t.del, awas: t.warn }[level] ?? t.accent)
const wordColor = (t, w) => ({ antre: t.warn, putusan: t.blocked, kerja: t.working, beres: t.done }[w] ?? t.dim)

export function bar(t, share, color, h = 5) {
  const p = Math.max(0, Math.min(1, share || 0))
  return h_flex().w_full().h(h).flex_none().rounded(h / 2).bg(t.line2).overflow_hidden()
    .when(p > 0, (el) => el.child(div().h_full().flex_grow(Math.max(p, 0.01) * 1000).bg(color)))
    .when(p < 1, (el) => el.child(div().h_full().flex_grow((1 - p) * 1000)))
}

/** How full an agent's context is: "312rb / 1 juta". */
function gauge(t, a, worker, { wide = false } = {}) {
  const c = a && contextOf(a)
  if (!c?.window) return null
  const share = c.used / c.window
  return v_flex().w_full().gap(5)
    .child(h_flex().gap(8).items_center().font_family(MONO).text_size(wide ? 12 : 10.5).text_color(t.muted)
      .child(div().flex_1().child(wide ? `${Math.round(share * 100)}% terpakai` : 'konteks'))
      .child(div().flex_none().text_color(share >= 0.8 ? t.warn : t.fg2).child(`${tokens(c.used)} / ${tokens(c.window)}`)))
    .child(bar(t, share, share >= 0.8 ? t.warn : t.accent, wide ? 7 : 4))
}

const costOf = (a, worker) => worker?.cost ?? cost()?.sessions[sessionIdFromPath(a && usageEntry(a)?.file)] ?? null
const lastNote = (w) => w?.progress?.[w.progress.length - 1]?.text ?? null

/** One card, on the board and on the Worker page. */
function card(t, c, now) {
  const { agent: a, worker: w } = c
  const open = attention().filter((i) => a && i.terminal === a.address)
  const line = c.column === 'putusan' && open[0] ? open[0].title : c.column === 'antre' ? w.why ?? 'Segera mulai' : lastNote(w)
  const spent = costOf(a, w)
  return v_flex().id(`card-${c.id}`).w_full().flex_none().px(13).py(11).gap(9).rounded(8).border_1().border_color(t.border).bg(t.panel2).cursor_pointer()
    .hover((s) => s.border_color(wordColor(t, c.column)).bg(t.hover))
    .on_mouse_down('left', stop).on_click(() => openCard(c))
    .child(h_flex().gap(8).items_center()
      .when(Boolean(a), (el) => el.child(tile(t, programForAgent(a), 16)))
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(t.foreground).child(a ? agentTitle(a) : w.name))
      .child(wordBadge(t, c.column)))
    .when(Boolean(line), (el) => el.child(div().max_h(36).overflow_hidden().text_size(12).line_height('18px').text_color(c.column === 'putusan' ? t.fg2 : t.muted).child(line.split('\n')[0])))
    .child(h_flex().gap(8).items_center().font_family(MONO).text_size(10.5).text_color(t.muted)
      .child(div().flex_1().min_w(0).truncate().child(shortPath(a?.cwd ?? w?.cwd ?? '', home(), Boolean(a?.machine), 34)))
      .when(c.helpers > 0, (el) => el.child(`${c.helpers} helper`))
      .when(Boolean(w), (el) => el.child(w.jenis))
      .when(spent !== null, (el) => el.child(money(spent)))
      .child(a?.since || w ? span(now - (a?.since ?? w.made)) : ''))
    .when(Boolean(a), (el) => el.children([gauge(t, a, w)].filter(Boolean)))
}

/** The quota, small, for the row that is always there. */
export function quotaMini(t) {
  const q = quota()
  const ws = quotaNow(q.windows, Date.now())
  if (!ws.length) return null
  return h_flex().id('hub-quota').gap(12).flex_none().items_center().font_family(MONO).text_size(11).text_color(t.muted)
    .tooltip(`Kuota Claude · data ${q.at ? `${span(Date.now() - q.at)} lalu` : 'belum ada'}`)
    .children(ws.map((w) => h_flex().gap(5).items_center().child(w.short)
      .child(div().text_color(w.level === 'aman' ? t.fg2 : levelColor(t, w.level)).child(`${w.pct}%`))))
}

/** The agents' usage is read bit by bit; these pages show all of it. */
function live(cx, view, page) {
  follow(cx, view)
  if (checking()) return
  cx.timer.every(1000, (cx) => {
    if (window()?.visible === false || activePanel() !== page) return
    pump(cx, null)
    cx.notify()
  })
}

export class WorkerPage {
  constructor(cx) { live(cx, this, 'worker') }
  close() { unfollow(this) }

  quota(t, now) {
    const q = quota()
    const ws = quotaNow(q.windows, now)
    const old = q.at ? now - q.at : null
    const worst = ws.find((w) => w.level === 'penuh') ?? ws.find((w) => w.level === 'awas')
    return raise(t, tone(t, 'teal'), v_flex().p(14).gap(12).bg(t.panel2)
      .child(h_flex().items_center().child(label(t, 'Kuota Claude')).child(div().flex_1())
        .child(div().font_family(MONO).text_size(10.5).text_color(old === null || old > 180_000 ? t.warn : t.dim).child(old === null ? 'belum terbaca' : `data ${span(old)} lalu`)))
      .children(ws.map((w) => v_flex().gap(6)
        .child(h_flex().gap(8).items_center().text_size(12.5)
          .child(div().w(70).text_color(t.fg2).child(w.name))
          .child(div().flex_1().font_family(MONO).text_size(11).text_color(t.muted).child(w.over ? 'sudah reset' : w.resetsAt ? `reset ${span(w.resetsAt - now)} lagi` : ''))
          .child(div().font_family(MONO).font_medium().text_color(w.level === 'aman' ? t.foreground : levelColor(t, w.level)).child(`${w.pct}%`)))
        .child(bar(t, w.pct / 100, levelColor(t, w.level), 6))))
      .when(Boolean(worst), (el) => el.child(div().text_size(12).line_height('17px').text_color(levelColor(t, worst.level))
        .child(worst.level === 'penuh' ? `Kuota ${worst.name.toLowerCase()} hampir habis. Worker baru ditahan sampai reset.` : `Kuota ${worst.name.toLowerCase()} sudah lewat 80%.`))))
  }

  stats(t, all, now) {
    const open = attention()
    const allow = open.filter((i) => ['izin', 'plan'].includes(i.kind)).length
    const ctx = all.map((c) => c.agent && contextOf(c.agent)).filter((c) => c?.window)
    const sum = (f) => ctx.reduce((n, c) => n + f(c), 0)
    const p = pulls()
    const at = (id) => () => openInbox(id)
    const rows = [
      ['Worker jalan', String(all.filter((c) => c.worker && ['kerja', 'putusan'].includes(c.column)).length), 'maksimal 2', 'accent'],
      ['Sedang dikerjakan', String(all.filter((c) => c.column === 'kerja').length), 'semua agent', 'green'],
      ['Butuh izin', String(allow), 'izin dan plan', 'amber', at(open.find((i) => ['izin', 'plan'].includes(i.kind))?.id)],
      ['Perlu dijawab', String(open.length - allow), 'pertanyaan', 'pink', at(open.find((i) => !['izin', 'plan'].includes(i.kind))?.id)],
      ['Inbox', String(open.length), 'menunggu kamu', 'blue', at()],
      ['PR perlu review', p?.prs ? String(p.prs.filter((x) => !x.isDraft).length) : '-', p?.prs ? 'yang masih open' : p ? 'GitHub tidak terbaca' : 'sedang dibaca', 'violet', () => showPanel('pr')],
      ['Biaya hari ini', money(cost() ? cost().days[cost().today] ?? 0 : null), 'setara harga API', 'pink'],
      ['Konteks', ctx.length ? tokens(sum((c) => c.used)) : '-', ctx.length ? `dari ${tokens(sum((c) => c.window))}, ${ctx.length} agent` : 'belum terbaca', 'green'],
    ]
    return v_flex().gap(12).children([0, 2, 4, 6].map((i) => h_flex().gap(12).items_stretch().children(rows.slice(i, i + 2)
      .map(([name, value, sub, color, click], k) => div().flex_1().min_w(0).child(statCard(t, `st-${i + k}`, { name, value, sub, click, color: tone(t, color) }))))))
  }

  past(t, w, now) {
    const tone = w.status === 'selesai' ? t.done : w.status === 'gagal' ? t.del : t.dim
    return h_flex().id(`old-${w.id}`).px(14).py(9).gap(10).items_center().border_b(1).border_color(t.border).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click(() => openCard({ worker: w }))
      .child(div().size(7).flex_none().rounded_full().bg(tone))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(div().truncate().text_size(12.5).text_color(t.fg2).child(w.name))
        .child(div().truncate().text_size(11.5).text_color(t.muted).child((w.report ?? w.last ?? WSTATUS[w.status]).split('\n')[0])))
      .child(v_flex().flex_none().items_end().gap(3).font_family(MONO).text_size(10.5).text_color(t.muted)
        .child(`${money(w.cost)} · ${w.started ? span((w.ended ?? now) - w.started) : '-'}`)
        .child(`${span(now - (w.ended ?? w.made))} lalu`))
  }

  render() {
    const t = palette()
    const now = Date.now()
    const all = cards(agentList(), workers(), items(), now)
    const mine = all.filter((c) => c.worker && (c.column === 'antre' || LIVE.includes(c.worker.status) || ['kerja', 'putusan'].includes(c.column)))
    const shown = new Set(mine.map((c) => c.worker.id))
    const old = workers().filter((w) => !shown.has(w.id))
    const head = (name, n, ...els) => h_flex().h(38).px(14).gap(8).flex_none().items_center().child(label(t, name)).child(label(t, String(n), undefined, t.dim)).child(div().flex_1()).children(els)
    const facts = [v_flex().flex_none().p(14).gap(12).child(this.quota(t, now)).child(this.stats(t, all, now))]
    const list = [
      head('Worker', mine.length, button(t, 'wk-new', 'Tugas baru', () => openNewTask(), { h: 26 })),
      v_flex().px(12).pb(12).gap(8).flex_none().children(mine.length ? mine.map((c) => div().flex_none().child(raise(t, wordColor(t, c.column), card(t, c, now))))
        : [div().px(2).text_size(12.5).line_height('18px').text_color(t.muted).child('Belum ada worker. Buat tugas baru, atau minta agent mana pun: "delegasikan ini ke worker".')]),
      div().h(1).flex_none().bg(t.border),
      head('Riwayat worker', old.length),
      old.length ? v_flex().flex_none().border_t(1).border_color(t.border).children(old.map((w) => this.past(t, w, now)))
        : div().px(14).pb(14).text_size(12.5).text_color(t.muted).child('Worker yang selesai muncul di sini.'),
    ]
    return v_flex().id('deck-worker').size_full().bg(t.chrome).text_color(t.foreground)
      .when(Boolean(loadError()), (el) => el.child(div().px(14).py(8).text_size(12.5).text_color(t.del).child(`Data hub tidak terbaca: ${loadError()}`)))
      .child(this.full === false ? v_flex().id('wk-all').flex_1().min_h(0).overflow_y_scrollbar().children([...facts, ...list])
        : h_flex().flex_1().min_h(0).items_stretch()
          .child(v_flex().id('wk-list').flex_1().min_w(0).h_full().overflow_y_scrollbar().children(list))
          .child(v_flex().id('wk-facts').w(400).h_full().flex_none().border_l(1).border_color(t.border).overflow_y_scrollbar().children(facts)))
  }
}

export class Kanban {
  constructor(cx) { live(cx, this, 'kanban') }
  close() { unfollow(this) }

  render() {
    const t = palette()
    const now = Date.now()
    const all = cards(agentList(), workers(), items(), now)
    return v_flex().id('deck-kanban').size_full().bg(t.canvas).text_color(t.foreground).on_mouse_down('left', stop)
      .child(h_flex().h(44).flex_none().pl(14).pr(10).gap(14).items_center().bg(t.chrome).border_b(1).border_color(t.border)
        .child(div().text_size(14).font_semibold().child('Kanban'))
        .child(div().font_family(MONO).text_size(11.5).text_color(t.muted).child(`${all.length} kartu`))
        .child(div().flex_1())
        .child(button(t, 'kb-new', 'Tugas baru', () => openNewTask(), { h: 28 })))
      .child(h_flex().id('kb-cols').flex_1().min_h(0).p(14).gap(12).items_stretch().overflow_x_scroll()
        .children(COLUMNS.map((col) => {
          const mine = all.filter((c) => c.column === col.id)
          return div().flex_1().min_w(230).h_full().child(raise(t, wordColor(t, col.id), v_flex().id(`col-${col.id}`).bg(t.chrome).overflow_hidden()
            .child(h_flex().h(40).px(13).gap(8).flex_none().items_center().border_b(1).border_color(t.border)
              .child(div().size(8).flex_none().rounded_full().bg(wordColor(t, col.id)))
              .child(div().flex_1().text_size(13).font_medium().child(col.name))
              .child(div().font_family(MONO).text_size(11.5).text_color(t.muted).child(String(mine.length))))
            .child(v_flex().id(`col-body-${col.id}`).flex_1().min_h(0).p(9).gap(8).overflow_y_scrollbar()
              .children(mine.length ? mine.map((c) => card(t, c, now)) : [div().px(4).py(6).text_size(12.5).text_color(t.muted).child(col.none)]))))
        })))
  }
}

/** One card in full. It answers like the Inbox does, for this agent's items only. */
export class WorkCard extends Inbox {
  constructor(cx, p) {
    super(cx, {})
    this.p = p
    this.talk = null
    this.prompt = new Field('Tulis prompt untuk agent ini…', { area: true })
    this.prompt.state().set_auto_grow(2, 8)
    this.prompt.on('change', (_e, cx) => cx.notify())
    if (checking()) return
    this.read(cx)
    cx.timer.every(1500, (cx) => { if (window()?.visible !== false) pump(cx, this.p.terminal) })
    cx.timer.every(4000, (cx) => { if (window()?.visible !== false) this.read(cx) })
  }

  close() { super.close(); this.prompt.release() }
  worker() { return workers().find((w) => (this.p?.worker ? w.id === this.p.worker : w.terminal && w.terminal === this.p?.terminal)) ?? null }
  terminal() { return this.p?.terminal ?? this.worker()?.terminal ?? null }
  agent() { return agentList().find((a) => a.address === this.terminal()) ?? null }
  // Only what is open now: an item answered elsewhere must give its place to the next.
  find(id) { return this.list().find((i) => i.id === id) ?? null }
  list() { return attention().filter((i) => this.terminal() && i.terminal === this.terminal()) }

  toTerminal() {
    const a = this.agent()
    if (!a) return
    this.dismiss()
    pickAgent(a)
  }

  read(cx) {
    const a = this.agent()
    const ref = (a && usageEntry(a)?.file) || this.worker()?.session
    if (!ref || this.reading) return
    this.reading = true
    const sid = this.session()
    cx.spawn(async (cx) => {
      if (sid) try { this.state = await sessionState({ id: sid }) } catch { /* only its type and mark are missing */ }
      try { this.talk = JSON.parse(await hub('obrolan', ref)) } catch { /* the last one stays */ } finally { this.reading = false }
      cx.notify()
    })
  }

  /** An agent's own Claude session; a worker's belongs to its task. */
  session() {
    const a = this.agent()
    return a && !a.machine && a.kind === 'claude' && !this.worker() ? sessionIdFromPath(usageEntry(a)?.file) || null : null
  }

  mark(cx, what) {
    const a = this.agent()
    this.busy = true
    cx.spawn(async (cx) => {
      try { this.state = await sessionState({ id: this.session(), cwd: a.cwd, terminal: a.address, ...what }); this.error = null } catch (e) { this.error = String(e?.message ?? e) }
      this.busy = false
      cx.notify()
    })
  }

  submit(cx, text, title) {
    if (this.busy || !text.trim()) return
    const a = this.agent()
    this.busy = true
    this.error = null
    cx.spawn(async (cx) => {
      try {
        await hub('baru', JSON.stringify({ kind: 'kirim', to: a.address, cwd: a.cwd, text, urgent: true }))
        if (!title) this.prompt.set_value('')
        notify({ title: title ?? 'Prompt dikirim', body: agentTitle(a), level: 'success' })
      } catch (e) {
        this.error = String(e?.message ?? e)
      }
      this.busy = false
      cx.notify()
    })
  }

  choose(cx, cmd, w, done) {
    this.busy = true
    cx.spawn(async (cx) => {
      try { await hub(cmd, w.id); await loadHub(); if (done) this.dismiss() } catch (e) { this.error = String(e?.message ?? e) }
      this.busy = false
      cx.notify()
    })
  }

  foot(t, a, w) {
    const text = this.prompt.value()
    const off = { disabled: this.busy }
    const ended = this.state?.last === 'sesi-selesai'
    const own = !w ? (this.session() && this.state ? [button(t, 'wc-end', ended ? 'Sudah selesai' : 'Tandai selesai', (cx) => this.mark(cx, { selesai: true }), { disabled: this.busy || ended })] : []) : w.status === 'antre'
      ? [...(w.clash && !w.worktree ? [button(t, 'wc-tree', 'Izinkan pakai worktree', (cx) => this.choose(cx, 'worktree', w), { tone: 'primary', ...off })] : []),
        button(t, 'wc-cancel', 'Batalkan tugas', (cx) => this.choose(cx, 'akhiri', w, true), { tone: 'danger', ...off })]
      : LIVE.includes(w.status) ? [button(t, 'wc-end', 'Tandai selesai', (cx) => this.choose(cx, 'akhiri', w), off)] : []
    if (!a && !own.length) return null
    return v_flex().flex_none().px(22).py(14).gap(10).border_t(1).border_color(t.border).bg(t.panel2)
      .when(Boolean(a), (el) => el.child(textBox(t, this.prompt)))
      .child(h_flex().gap(8).items_center().flex_wrap()
        .when(Boolean(a), (el) => el
          .child(button(t, 'wc-send', 'Submit', (cx) => this.submit(cx, this.prompt.value()), { tone: 'primary', disabled: this.busy || !text.trim() }))
          .when(!w || LIVE.includes(w.status), (e) => e.child(button(t, 'wc-ask', 'Minta progres', (cx) => this.submit(cx, w
            ? 'Laporkan progresmu sekarang lewat `hub.py lapor progres`: yang sudah selesai, yang sedang dikerjakan, dan sisanya. Lalu lanjutkan tugasmu.'
            : 'Laporkan progresmu secara singkat: yang sudah selesai, yang sedang dikerjakan, dan sisanya. Lalu lanjutkan.', 'Progres diminta'), off))))
        .children(own).child(div().flex_1())
        .when(Boolean(a), (el) => el.child(button(t, 'wc-term', 'Buka terminal', () => this.toTerminal()))))
  }

  render() {
    const t = palette()
    const now = Date.now()
    const w = this.worker()
    const a = this.agent()
    if (!w && !a) return v_flex().size_full().p(22).bg(t.surface).child(div().text_size(13).text_color(t.muted).child('Agent ini sudah ditutup.'))
    const c = a ? cards(agentList(), workers(), items(), now).find((x) => x.id === a.address) : null
    const i = this.list().find((x) => x.id === this.sel) ?? this.list()[0] ?? null
    const section = (name, el) => v_flex().gap(8).child(label(t, name)).child(el)
    const plain = (s) => div().text_size(13).line_height('19px').text_color(t.fg2).child(s)
    const none = (s) => div().text_size(12.5).text_color(t.muted).child(s)
    const fact = (k, v) => h_flex().gap(10).items_start().text_size(12.5).line_height('18px').child(div().w(104).flex_none().text_color(t.muted).child(k)).child(div().flex_1().min_w(0).text_color(t.fg2).child(v))
    const said = this.talk?.filter((m) => m.who === 'assistant') ?? []
    const rep = w?.report ?? w?.last ?? said[said.length - 1]?.text ?? null
    const parent = w?.by?.terminal && agentList().find((x) => x.address === w.by.terminal)
    const log = [...(w?.progress ?? [])].reverse()
    const box = items().filter((x) => x.closed && x.terminal && x.terminal === this.terminal() && x.kind !== 'catatan').slice(0, 10)
    const sid = w?.session ?? (a && sessionIdFromPath(usageEntry(a)?.file))
    const more = this.list().length - 1
    const lines = (rows) => v_flex().gap(9).children(rows)
    return v_flex().id('deck-card').size_full().bg(t.surface).text_color(t.foreground).overflow_hidden()
      .child(h_flex().px(22).pt(18).pb(14).gap(10).flex_none().items_center().border_b(1).border_color(t.border)
        .child(v_flex().flex_1().min_w(0).gap(5)
          .child(div().truncate().text_size(16).font_semibold().child(a ? agentTitle(a) : w.name))
          .child(div().truncate().font_family(MONO).text_size(11).text_color(t.muted).child([w ? `Worker · ${w.jenis} · ${WSTATUS[w.status]}` : 'Agent', shortPath(a?.cwd ?? w.cwd, home(), Boolean(a?.machine), 60)].join(' · '))))
        .when(Boolean(c), (el) => el.child(wordBadge(t, c.column)))
        .child(iconButton(t, 'wc-close', 'x', 'Tutup (Esc)', () => this.dismiss())))
      .child(v_flex().id('wc-body').flex_1().min_h(0).overflow_y_scrollbar().child(v_flex().w_full().px(22).py(18).gap(22)
        .when(Boolean(i), (el) => el.child(v_flex().p(14).gap(12).rounded(9).border_1().border_color(t.blocked + '66').bg(t.canvas)
          .child(h_flex().child(label(t, `Butuh kamu: ${KIND[i.kind].toLowerCase()}`)).child(div().flex_1()).when(more > 0, (e) => e.child(none(`+${more} lagi di Inbox`))))
          .when(i.kind !== 'pilihan', (e) => e.child(div().text_size(14).line_height('20px').font_medium().child(i.title)))
          .children([this.asked(t, i)].filter(Boolean))
          .child(this.actions(t, i))))
        .when(Boolean(this.error), (el) => el.child(div().text_size(12.5).text_color(t.del).child(this.error)))
        .when(w?.status === 'antre', (el) => el.child(section('Belum mulai', plain(w.why ?? 'Segera mulai.'))))
        .when(w?.status !== 'antre', (el) => el.child(section('Laporan terakhir', rep ? markdown(t, 'wc-rep', rep) : none('Belum ada laporan.'))))
        .when(Boolean(w?.started), (el) => el.child(section('Langkah berikutnya', w.next ? markdown(t, 'wc-next', w.next) : none('Belum disebut.'))))
        .when(Boolean(a), (el) => el.children([gauge(t, a, w, { wide: true })].filter(Boolean).map((g) => section('Konteks', g))))
        .when(Boolean(w?.started), (el) => el.child(section('Progres', log.length ? lines(log.map((p, n) => h_flex().gap(12).items_start()
          .child(div().w(104).flex_none().pt(2).font_family(MONO).text_size(11).text_color(t.muted).child(`${span(now - p.at)} lalu`))
          .child(div().flex_1().min_w(0).text_size(12.5).line_height('18px').text_color(n === 0 ? t.foreground : t.fg2).child(p.text)))) : none('Belum ada progres.'))))
        .when(Boolean(this.session() && this.state), (el) => el.child(section('Jenis', h_flex().child(seg(t, 'wc-jenis', JENIS.map((x) => ({ value: x, label: x })), this.state.jenis, (x, cx) => this.mark(cx, { jenis: x }))))))
        .when(Boolean(w), (el) => el.child(section('Tugas', markdown(t, 'wc-task', w.task))))
        .child(section('Sesi', v_flex().gap(5)
          .child(fact('Folder', shortPath(a?.cwd ?? w.cwd, home(), Boolean(a?.machine), 200)))
          .child(fact('Terminal', this.terminal() ? `${this.terminal()}${a ? '' : ' (sudah ditutup)'}` : '-'))
          .child(fact('Sesi Claude', sid || '-'))
          .when(Boolean(w), (el) => el.child(fact('Didelegasikan', w.by ? (parent ? agentTitle(parent) : `agent ${w.by.terminal}`) : 'kamu')))
          .when(Boolean(w?.started), (el) => el.child(fact('Mulai', when(w.started))).child(fact('Durasi', span((w.ended ?? now) - w.started))))
          .child(fact('Biaya', `${money(costOf(a, w))} (setara harga API)`))))
        .when(w?.status !== 'antre', (el) => el.child(section('Percakapan terakhir', this.talk?.length ? v_flex().gap(12).children(this.talk.slice(-8).map((m, n) => v_flex().gap(4)
          .child(div().text_size(11.5).font_medium().text_color(m.who === 'user' ? t.accent : t.muted).child(m.who !== 'user' ? 'Claude' : m.text.startsWith('<hc ') ? 'Agent lain' : 'Kamu'))
          .child(markdown(t, `wc-talk-${n}`, m.text)))) : none('Belum ada percakapan yang bisa dibaca.'))))
        .when(box.length > 0, (el) => el.child(section('Riwayat Inbox', lines(box.map((x) => h_flex().gap(12).items_center()
          .child(div().w(104).flex_none().font_family(MONO).text_size(11).text_color(t.muted).child(`${span(now - x.closed)} lalu`))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.fg2).child(x.title))
          .child(div().max_w(220).truncate().flex_none().text_size(11.5).text_color(t.muted).child(x.answer ?? STATUS[x.status] ?? x.status)))))))))
      .children([this.foot(t, a, w)].filter(Boolean))
  }
}

/** A task for a new worker: saved to the queue, started as soon as a slot is free. */
export class NewTask {
  constructor() {
    this.jenis = 'lainnya'
    this.error = null
    this.name = new Field('Judul, boleh kosong')
    this.folder = new Field('/path/ke/project')
    this.task = new Field('Tujuan, file terkait, dan cara tahu kalau sudah selesai…', { area: true })
    this.task.state().set_rows(6)
    for (const f of [this.name, this.folder, this.task]) f.on('change', (_e, cx) => { this.error = null; cx.notify() })
    const first = this.folders()[0]
    if (first) this.folder.set_value(first)
    this.task.focus()
  }

  close() { for (const f of [this.name, this.folder, this.task]) f.release() }
  dismiss() { closeOverlay(props().overlay) }
  folders() {
    const seen = [...agentList().filter((a) => !a.machine).map((a) => a.cwd), ...workers().map((w) => w.root), ...items().map((i) => i.root)]
    return [...new Set(seen.filter((f) => f && f !== home() && f !== '/'))].slice(0, 6)
  }

  submit(cx) {
    if (this.busy) return
    this.busy = true
    cx.spawn(async (cx) => {
      try {
        const got = JSON.parse(await hub('worker', JSON.stringify({ nama: this.name.value().trim(), tugas: this.task.value(), folder: this.folder.value().trim(), jenis: this.jenis })))
        this.dismiss()
        loadHub()
        notify({ title: got.status === 'antre' ? 'Masuk antrean' : got.status === 'gagal' ? 'Worker gagal dibuka' : 'Worker mulai', body: got.alasan ?? this.task.value().split('\n')[0].slice(0, 80), level: got.status === 'gagal' ? 'error' : 'success' })
      } catch (e) {
        this.error = String(e?.message ?? e)
        this.busy = false
        cx.notify()
      }
    })
  }

  render() {
    const t = palette()
    const line = (name, ...els) => v_flex().gap(7).child(div().text_size(12.5).text_color(t.muted).child(name)).children(els)
    const pick = (id, text, on, onClick) => h_flex().id(id).h(27).px(10).max_w(270).flex_none().items_center().rounded(7).border_1().cursor_pointer().text_size(12.5)
      .border_color(on ? t.accent : t.line2).bg(on ? t.accent + '1c' : '#00000000').text_color(on ? t.foreground : t.muted).hover((s) => s.bg(on ? t.accent + '1c' : t.hover))
      .on_click((_e, cx) => { onClick(); this.error = null; cx.notify() }).child(div().truncate().child(text))
    const folders = this.folders()
    const ready = this.task.value().trim() && this.folder.value().trim()
    return v_flex().id('deck-newtask').size_full().bg(t.surface).text_color(t.foreground).overflow_hidden()
      .child(div().px(20).pt(17).pb(12).text_size(15).font_semibold().child('Tugas untuk worker'))
      .child(v_flex().id('nt-body').flex_1().min_h(0).px(20).pb(16).gap(16).overflow_y_scrollbar()
        .child(line('Tugas', textBox(t, this.task)))
        .child(line('Judul', textBox(t, this.name, { line: true })))
        .child(line('Folder', textBox(t, this.folder, { line: true }), ...(folders.length ? [h_flex().gap(6).flex_wrap().children(folders.map((f, n) => pick(`nt-f-${n}`, shortPath(f, home(), false, 36), this.folder.value() === f, () => this.folder.set_value(f))))] : [])))
        .child(line('Jenis', h_flex().gap(6).flex_wrap().children(JENIS.map((j) => pick(`nt-j-${j}`, j, this.jenis === j, () => { this.jenis = j })))))
        .when(Boolean(this.error), (el) => el.child(div().text_size(12.5).text_color(t.del).child(this.error))))
      .child(h_flex().px(20).py(12).gap(8).items_center().border_t(1).border_color(t.border).bg(t.panel2)
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child('Sonnet, mode auto. Mulai sendiri begitu ada slot.'))
        .child(button(t, 'nt-cancel', 'Batal', () => this.dismiss()))
        .child(button(t, 'nt-send', 'Delegasikan', (cx) => this.submit(cx), { tone: 'primary', disabled: this.busy || !ready })))
  }
}
