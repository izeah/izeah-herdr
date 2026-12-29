// The Inbox: what waits for you on the left, one item in full on the right. An answer
// goes to the waiting hook (hub.js); the item leaves the list as soon as Claude has it.
import { div } from 'gpui-kit'
import { h_flex, v_flex, Input, Textarea, TextView } from 'gpui-base'
import { props, home, notify, openOverlay, closeOverlay, shared, setShared, window } from 'herdr'
import { palette, MONO, icon, seg, label, emptyBox, Field, tone, raise } from './ui.js'
import { agentList } from './data.js'
import { pickAgent, activePanel, showPanel } from './nav.js'
import { agentTitle } from './lib/board.js'
import { ago, shortPath } from './lib/format.js'
import { items, drafts, follow, unfollow, attention, answer, unanswered, hub, loadHub, loadError } from './hub.js'
import { KIND, STATUS, complete, togglePick, noImages, fenced, when } from './lib/inbox.js'

const OPEN = 'deck.inbox.open'
export const openInbox = (id) => { if (id) setShared(OPEN, { id, at: Date.now() }); showPanel('inbox') }
export const openNewItem = (more = {}) => openOverlay({ mod: 'deck-live', kind: 'dialog', width: 580, height: 480, modal: true, props: { part: 'newitem', ...more } })

export const stop = (_e, cx) => cx.stop_propagation()
const openLink = (url, cx) => { if (/^https?:\/\//i.test(url)) cx.open_url(url) }

export function button(t, id, text, onClick, { tone = 'plain', disabled = false, h = 32 } = {}) {
  const primary = tone === 'primary'
  return h_flex().id(id).h(h).px(h < 32 ? 11 : 14).flex_none().items_center().justify_center().rounded(7).border_1().text_size(12.5).font_medium()
    .border_color(primary ? t.accent : tone === 'danger' ? t.del + '80' : t.line2)
    .bg(primary ? t.accent : '#00000000').text_color(primary ? t.accent_foreground : tone === 'danger' ? t.del : t.fg2)
    .when(disabled, (el) => el.opacity(0.4))
    .when(!disabled, (el) => el.cursor_pointer().hover((s) => (primary ? s.opacity(0.9) : s.bg(t.hover)))
      .on_click((e, cx) => { cx.stop_propagation(); onClick(cx, e) }))
    .child(text)
}

export const markdown = (t, id, text) => TextView.markdown(id, noImages(text)).selectable(true).raw_html(false).on_link_click(openLink)
export const textBox = (t, field, { line = false } = {}) => div().w_full().px(10).py(line ? 5 : 8).rounded(8).border_1().border_color(t.line2).bg(t.inset)
  .child((line ? Input : Textarea).new(field.state()).w_full().text_size(13).text_color(t.foreground))

/** Where an item comes from: the agent's name in the left list while it lives, else its program. */
function sourceOf(i) {
  const a = i.terminal && agentList().find((x) => x.address === i.terminal)
  return i.app === 'Kamu' ? (a ? `Kamu → ${agentTitle(a)}` : 'Kamu') : a ? agentTitle(a) : i.app
}

export class Inbox {
  constructor(cx, p) {
    this.filter = 'aktif'
    this.page = Boolean(p.page)
    this.sel = null
    this.openedAt = 0
    this.fields = new Map()
    this.error = null
    follow(cx, this, () => this.settle())
    // Ages and agent states move on.
    cx.timer.every(1000, (cx) => {
      if (this.page && (window()?.visible === false || activePanel() !== 'inbox')) return
      this.settle()
      cx.notify()
    })
  }

  close() {
    unfollow(this)
    for (const fs of this.fields.values()) for (const f of fs) f.release()
  }

  list() {
    if (this.filter === 'aktif') return [...attention(), ...items().filter((i) => i.status === 'antre')]
    if (this.filter === 'catatan') return items().filter((i) => i.kind === 'catatan' && i.status === 'aktif')
    return items().filter((i) => i.closed)
  }

  find(id) { return this.list().find((i) => i.id === id) ?? items().find((i) => i.id === id) ?? null }

  /** Something is always selected; an item that closed elsewhere stays on show until you move on. */
  settle() {
    const open = this.page && shared(OPEN)
    if (open && open.at !== this.openedAt) { this.openedAt = open.at; this.filter = 'aktif'; this.select(open.id) }
    if (!this.sel || !this.find(this.sel)) this.select(this.list()[0]?.id ?? null)
    else if (!this.fields.has(this.sel)) this.select(this.sel)
  }

  // Text states can't be made while drawing: they're made when an item is picked.
  select(id) {
    this.sel = id
    this.error = null
    const i = id && this.find(id)
    if (!i || this.fields.has(id)) return
    const d = (drafts()[id] ??= { picks: [], texts: [] })
    const holder = { pilihan: 'Jawaban lain, atau catatan untuk pilihanmu…', izin: 'Alasan menolak, atau arahan lain…', plan: 'Yang perlu direvisi…' }[i.kind] ?? 'Tulis pesan untuk agent ini…'
    this.fields.set(id, Array.from({ length: i.questions?.length || 1 }, (_x, n) => {
      const f = new Field(holder, { area: true })
      f.state().set_auto_grow(2, 10)
      if (d.texts[n]) f.set_value(d.texts[n])
      return f.on('change', (_e, cx) => { d.texts[n] = f.value(); cx.notify() })
    }))
  }

  next(id) {
    delete drafts()[id]
    this.select(this.list().find((i) => i.id !== id)?.id ?? null)
  }

  act(cx, id, job) {
    if (this.busy) return
    this.busy = true
    this.error = null
    cx.spawn(async (cx) => {
      try {
        await job()
        await loadHub()
        this.next(id)
      } catch (e) {
        this.error = String(e?.message ?? e)
      } finally {
        this.busy = false
        cx.notify()
      }
    })
  }

  dismiss() { if (!this.page) closeOverlay(props().overlay) }

  toTerminal(i) {
    const a = agentList().find((x) => x.address === i.terminal)
    if (!a) return
    this.dismiss()
    pickAgent(a)
  }

  send(cx, i, text) {
    const a = agentList().find((x) => x.address === i.terminal)
    this.act(cx, i.id, () => hub('baru', JSON.stringify({ kind: 'kirim', to: i.terminal, cwd: a?.cwd ?? i.cwd, text, urgent: true, item: i.id })))
  }

  row(t, i, now) {
    const on = i.id === this.sel
    const tone = i.status === 'buka' ? t.blocked : i.status === 'antre' ? t.warn : t.dim
    return v_flex().id(`in-${i.id}`).relative().px(14).py(10).gap(5).flex_none().border_b(1).border_color(t.border).cursor_pointer()
      .bg(on ? t.selected : '#00000000').hover((s) => s.bg(on ? t.selected : t.hover))
      .on_click((_e, cx) => { this.select(i.id); cx.notify() })
      .when(on, (el) => el.child(div().absolute().left(0).top(0).bottom(0).w(2).bg(t.accent)))
      .child(h_flex().gap(8).items_center()
        .child(div().size(7).flex_none().rounded_full().bg(tone))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(i.status === 'buka' ? t.foreground : t.fg2).child(i.title))
        .when(Boolean(i.urgent), (el) => el.child(div().flex_none().font_family(MONO).text_size(10.5).text_color(t.blocked).child('urgent')))
        .child(div().flex_none().font_family(MONO).text_size(10.5).text_color(t.dim).child(ago(i.closed ?? i.made, now))))
      .child(h_flex().pl(15).gap(8).items_center().font_family(MONO).text_size(11).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(`${sourceOf(i)} · ${i.cwd ? shortPath(i.cwd, home(), false, 30) : i.project}`))
        .child(div().flex_none().text_color(i.status === 'buka' ? t.blocked : t.muted).child(i.status === 'buka' ? KIND[i.kind] : STATUS[i.status] ?? i.status)))
  }

  options(t, i, q, n) {
    const d = (drafts()[i.id] ??= { picks: [], texts: [] })
    const picks = d.picks[n] ?? []
    return v_flex().gap(6).children(q.options.map((o, k) => {
      const on = picks.includes(k)
      return h_flex().id(`opt-${i.id}-${n}-${k}`).px(12).py(9).gap(10).items_start().rounded(8).border_1().cursor_pointer()
        .border_color(on ? t.accent : t.line2).bg(on ? t.accent + '14' : '#00000000').hover((s) => s.bg(on ? t.accent + '1c' : t.hover))
        .on_click((_e, cx) => { d.picks[n] = togglePick(picks, k, q.multi); cx.notify() })
        .child(h_flex().mt(2).size(14).flex_none().items_center().justify_center().rounded(q.multi ? 4 : 7).border(1.5).border_color(on ? t.accent : t.muted)
          .bg(on ? t.accent : '#00000000').when(on, (el) => el.child(icon('check', 9).text_color(t.accent_foreground))))
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().text_size(13).font_medium().text_color(t.foreground).child(o.label))
          .when(Boolean(o.description), (el) => el.child(div().text_size(12).line_height('17px').text_color(t.muted).child(o.description)))
          .when(Boolean(o.preview), (el) => el.child(markdown(t, `prev-${i.id}-${n}-${k}`, fenced(o.preview)))))
    }))
  }

  /** What you can do with an item, by kind. */
  actions(t, i) {
    const fields = this.fields.get(i.id)
    const d = drafts()[i.id]
    const text = (d?.texts?.[0] ?? '').trim()
    const alive = Boolean(i.terminal) && agentList().some((a) => a.address === i.terminal)
    const box = fields ? textBox(t, fields[0]) : div()
    const reply = (body) => (cx) => this.act(cx, i.id, () => answer(i.id, body()))
    const toTerm = alive ? [button(t, 'in-term', 'Buka terminal', () => this.toTerminal(i))] : []
    const bar = (...els) => h_flex().gap(8).items_center().flex_wrap().children([...els, div().flex_1(), ...toTerm])
    if (i.status === 'antre') return bar(button(t, 'in-cancel', 'Batalkan', (cx) => this.act(cx, i.id, () => hub('tutup', i.id, 'batal')), { tone: 'danger' }))
    if (i.status === 'aktif') return bar(button(t, 'in-del', 'Hapus catatan', (cx) => this.act(cx, i.id, () => hub('tutup', i.id, 'dihapus')), { tone: 'danger' }))
    if (i.status !== 'buka') return bar()
    if (i.kind === 'terminal') {
      return v_flex().gap(10)
        .child(div().text_size(13).line_height('19px').text_color(t.muted).child('Agent ini menunggu di dialog yang tidak bisa dijawab dari Inbox. Buka terminalnya untuk menjawab.'))
        .child(h_flex().children(alive ? [button(t, 'in-term', 'Buka terminal', () => this.toTerminal(i), { tone: 'primary' })] : []))
    }
    if (i.kind === 'pilihan') {
      return v_flex().gap(18)
        .children(i.questions.map((q, n) => v_flex().gap(8)
          .child(div().text_size(14).line_height('20px').font_medium().text_color(t.foreground).child(i.questions.length > 1 ? `${n + 1}. ${q.question}` : q.question))
          .when(q.multi, (el) => el.child(div().text_size(12).text_color(t.muted).child('Boleh pilih lebih dari satu')))
          .child(this.options(t, i, q, n))
          .child(fields?.[n] ? textBox(t, fields[n]) : div())))
        .child(bar(button(t, 'in-submit', 'Submit', reply(() => ({ answers: i.questions.map((_q, n) => ({ picks: d?.picks?.[n] ?? [], text: d?.texts?.[n] ?? '' })) })),
          { tone: 'primary', disabled: this.busy || !complete(i.questions, d) })))
    }
    if (i.kind === 'izin') {
      return v_flex().gap(10).child(box).child(bar(
        button(t, 'in-allow', 'Izinkan sekali', reply(() => ({ action: 'izinkan' })), { tone: 'primary', disabled: this.busy || Boolean(text) }),
        button(t, 'in-deny', text ? 'Tolak + kirim alasan' : 'Tolak', reply(() => ({ action: 'tolak', text })), { tone: 'danger', disabled: this.busy })))
    }
    if (i.kind === 'plan') {
      const ok = (mode) => reply(() => ({ action: 'izinkan', mode }))
      const off = { disabled: this.busy || Boolean(text) }
      return v_flex().gap(10).child(box).child(bar(
        button(t, 'in-ok', 'Setujui, cek tiap edit', ok('default'), { tone: 'primary', ...off }),
        button(t, 'in-ok-edit', 'Setujui, edit otomatis', ok('acceptEdits'), off),
        button(t, 'in-ok-auto', 'Setujui, mode auto', ok('auto'), off),
        button(t, 'in-revise', 'Minta revisi', reply(() => ({ action: 'tolak', text })), { tone: 'danger', disabled: this.busy || !text })))
    }
    return v_flex().gap(10).child(box).child(bar(
      button(t, 'in-send', 'Submit', (cx) => this.send(cx, i, text), { tone: 'primary', disabled: this.busy || !text || !alive }),
      button(t, 'in-skip', 'Abaikan', (cx) => this.act(cx, i.id, () => hub('tutup', i.id, 'diabaikan')), { disabled: this.busy })))
  }

  /** The request itself, when it is more than its title. */
  asked(t, i) {
    return i.kind === 'izin' ? markdown(t, `ask-${i.id}`, fenced(i.tool.text, { Bash: 'bash', Edit: 'diff', MultiEdit: 'diff' }[i.tool.name]))
      : i.kind === 'plan' ? markdown(t, `ask-${i.id}`, i.plan)
        : ['kirim', 'catatan'].includes(i.kind) ? markdown(t, `ask-${i.id}`, fenced(i.text))
          : i.closed && i.questions ? markdown(t, `ask-${i.id}`, i.questions.map((q) => `**${q.question}**\n${q.options.map((o) => `- ${o.label}`).join('\n')}`).join('\n\n')) : null
  }

  detail(t, i, now) {
    const section = (name, el) => v_flex().gap(8).child(label(t, name)).child(el)
    const fact = (k, v) => h_flex().gap(10).items_start().text_size(12.5).line_height('18px')
      .child(div().w(92).flex_none().text_color(t.muted).child(k)).child(div().flex_1().min_w(0).text_color(t.fg2).child(v))
    const same = i.root ? items().filter((x) => x.root === i.root && x.id !== i.id && x.closed).slice(0, 8) : []
    const body = this.asked(t, i)
    const open = i.status === 'buka'
    return v_flex().id(`detail-${i.id}`).size_full().overflow_y_scrollbar().child(v_flex().w_full().max_w(900).px(32).py(26).gap(24)
      .child(div().w_full().child(raise(t, tone(t, { izin: 'amber', plan: 'violet', pilihan: 'blue', terminal: 'pink', catatan: 'teal' }[i.kind]), v_flex().px(18).py(16).gap(10).bg(t.panel2)
        .child(h_flex().gap(8).items_center().font_family(MONO).text_size(11).text_color(t.muted)
          .child(div().text_color(open ? t.blocked : t.muted).child(STATUS[i.status] ?? i.status)).child('·').child(KIND[i.kind]).child('·').child(sourceOf(i)))
        .child(div().text_size(20).line_height('27px').font_semibold().text_color(t.foreground).child(i.title)))))
      .when(Boolean(body), (el) => el.child(section('Yang diminta', body)))
      .child(open && !body && i.kind !== 'terminal' ? section('Yang diminta', this.actions(t, i)) : this.actions(t, i))
      .when(Boolean(this.error || i.error), (el) => el.child(div().text_size(12.5).text_color(t.del).child(this.error || i.error)))
      .when(open && unanswered(i.id), (el) => el.child(div().text_size(12.5).text_color(t.warn).child('Jawaban sudah dikirim, tapi agent belum mengambilnya. Kalau tidak berubah, jawab di terminalnya.')))
      .when(Boolean(i.answer), (el) => el.child(section('Jawaban', div().text_size(13).line_height('19px').text_color(t.fg2).child(i.answer))))
      .when(Boolean(i.context), (el) => el.child(section('Konteks', markdown(t, `ctx-${i.id}`, i.context))))
      .when(Boolean(i.task), (el) => el.child(section('Prompt terakhirmu', div().text_size(13).line_height('19px').text_color(t.fg2).child(i.task))))
      .when(Boolean(i.links?.length), (el) => el.child(section('Link', v_flex().gap(5).children(i.links.map((u, n) => h_flex().id(`lnk-${n}`).gap(7).items_center()
        .text_size(12.5).text_color(t.accent).cursor_pointer().hover((s) => s.opacity(0.8)).on_click((_e, cx) => openLink(u, cx))
        .child(icon('open', 12)).child(div().min_w(0).truncate().child(u)))))))
      .child(section('Detail', v_flex().gap(5)
        .child(fact('Project', i.project)).child(fact('Folder', i.cwd ? shortPath(i.cwd, home(), false, 200) : '-'))
        .child(fact('Dibuat', `${when(i.made)} (${ago(i.made, now)} lalu)`)).child(fact('Diperbarui', when(i.updated)))
        .when(Boolean(i.closed), (el) => el.child(fact('Selesai', when(i.closed))))))
      .when(same.length > 0, (el) => el.child(section(`Riwayat ${i.project}`, v_flex().border_1().border_color(t.border).rounded(8).overflow_hidden()
        .children(same.map((x) => this.past(t, x, now)))))))
  }

  past(t, x, now) {
    return h_flex().id(`past-${x.id}`).px(12).h(34).gap(10).items_center().cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.filter = 'riwayat'; this.select(x.id); cx.notify() })
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.fg2).child(x.title))
      .child(div().flex_none().font_family(MONO).text_size(11).text_color(t.dim).child(`${STATUS[x.status] ?? x.status} · ${ago(x.closed, now)}`))
  }

  render() {
    const t = palette()
    const now = Date.now()
    const list = this.list()
    const i = this.sel ? this.find(this.sel) : null
    const n = attention().length
    const none = { aktif: ['Inbox kosong', 'Tidak ada yang menunggu kamu.'], riwayat: ['Belum ada riwayat', 'Item yang selesai muncul di sini.'], catatan: ['Belum ada catatan', 'Buat lewat tombol Baru, pilih Catatan.'] }[this.filter]
    return v_flex().id('deck-inbox').size_full().bg(t.canvas).text_color(t.foreground).on_mouse_down('left', stop)
      .child(h_flex().h(44).flex_none().pl(14).pr(10).gap(12).items_center().bg(t.chrome).border_b(1).border_color(t.border)
        .child(div().text_size(14).font_semibold().child('Inbox'))
        .child(div().font_family(MONO).text_size(11.5).text_color(n ? t.blocked : t.muted).child(n ? `${n} menunggu` : 'kosong'))
        .child(seg(t, 'in-filter', [{ value: 'aktif', label: 'Aktif' }, { value: 'riwayat', label: 'Riwayat' }, { value: 'catatan', label: 'Catatan' }], this.filter,
          (v, cx) => { this.filter = v; this.select(this.list()[0]?.id ?? null); cx.notify() }))
        .child(div().flex_1())
        .child(button(t, 'in-new', 'Baru', () => openNewItem({ to: i?.terminal ?? null }))))
      .when(Boolean(loadError()), (el) => el.child(div().px(14).py(8).text_size(12.5).text_color(t.del).child(`Inbox tidak bisa dibaca: ${loadError()}`)))
      .child(h_flex().flex_1().min_h(0).items_stretch()
        .child(v_flex().id('in-list').w(400).h_full().flex_none().bg(t.chrome).border_r(1).border_color(t.border).overflow_y_scrollbar()
          .children(list.length ? list.map((x) => this.row(t, x, now)) : [div().px(14).py(16).text_size(12.5).text_color(t.muted).child(none[0])]))
        .child(div().flex_1().min_w(0).h_full().child(i ? this.detail(t, i, now) : emptyBox(t, none[0], none[1]))))
  }
}

/** New item: a prompt for an agent, or a note a project's sessions always start with. */
export class NewItem {
  constructor(_cx, p) {
    const d = (drafts().new ??= { text: '', kind: 'kirim', urgent: false })
    this.d = d
    this.error = null
    const targets = this.agents()
    if (!targets.some((a) => a.address === d.to)) d.to = targets.some((a) => a.address === p.to) ? p.to : targets.length === 1 ? targets[0].address : null
    this.field = new Field('Tulis prompt atau catatan…', { area: true })
    this.field.state().set_rows(7)
    if (d.text) this.field.set_value(d.text)
    this.field.on('change', (_e, cx) => { d.text = this.field.value(); cx.notify() })
    this.field.on('submit', (e, cx) => { if (!this.newline) this.submit(cx, Boolean(e?.shift) || d.urgent) })
    this.field.focus()
  }

  close() { this.field.release() }
  dismiss() { closeOverlay(props().overlay) }
  agents() { return agentList().filter((a) => a.kind === 'claude' && !a.machine) }

  submit(cx, urgent) {
    const d = this.d
    const text = this.field.value().trim()
    if (this.busy || !text) return
    if (d.kind === 'kirim' && !d.to) { this.error = 'Pilih agent tujuan dulu.'; return cx.notify() }
    this.busy = true
    const cwd = d.kind === 'kirim' ? this.agents().find((a) => a.address === d.to)?.cwd : d.cwd
    cx.spawn(async (cx) => {
      try {
        await hub('baru', JSON.stringify({ kind: d.kind, text, to: d.to, cwd: cwd ?? null, urgent: d.kind === 'kirim' && urgent }))
        delete drafts().new
        this.dismiss()
        notify({ title: d.kind === 'catatan' ? 'Catatan disimpan' : urgent ? 'Dikirim sebagai urgent' : 'Masuk antrean agent', body: text.split('\n')[0].slice(0, 80), level: 'success' })
      } catch (e) {
        this.error = String(e?.message ?? e)
        this.busy = false
        cx.notify()
      }
    })
  }

  pick(t, id, text, on, onClick) {
    return h_flex().id(id).h(28).px(10).max_w_full().flex_none().items_center().rounded(7).border_1().cursor_pointer().text_size(12.5)
      .border_color(on ? t.accent : t.line2).bg(on ? t.accent + '1c' : '#00000000').text_color(on ? t.foreground : t.muted).hover((s) => s.bg(on ? t.accent + '1c' : t.hover))
      .on_click((_e, cx) => { onClick(); this.error = null; cx.notify() }).child(div().truncate().child(text))
  }

  render() {
    const t = palette()
    const d = this.d
    const note = d.kind === 'catatan'
    const list = this.agents()
    const folders = [...new Set(list.map((a) => a.cwd).filter(Boolean))]
    const line = (name, ...els) => h_flex().gap(12).items_start().child(div().w(64).pt(6).flex_none().text_size(12.5).text_color(t.muted).child(name)).child(h_flex().flex_1().min_w(0).gap(6).flex_wrap().children(els))
    return v_flex().id('deck-newitem').size_full().bg(t.surface).text_color(t.foreground).overflow_hidden()
      .child(div().px(18).pt(16).pb(12).text_size(14.5).font_semibold().child('Inbox baru'))
      .child(v_flex().id('new-body').flex_1().min_h(0).px(18).pb(14).gap(14).overflow_y_scrollbar()
        // Alt+Enter is a line break: Enter itself sends.
        .child(div().on_key_down((e, cx) => {
          this.newline = e.key === 'enter' && Boolean(e.modifiers?.alt)
          if (this.newline) { cx.stop_propagation(); this.field.state().replace('\n') }
        }).child(textBox(t, this.field)))
        .child(line('Jenis', this.pick(t, 'new-prompt', 'Prompt', !note, () => { d.kind = 'kirim' }), this.pick(t, 'new-note', 'Catatan yang selalu diingat', note, () => { d.kind = 'catatan' })))
        .child(note
          ? line('Project', this.pick(t, 'new-all', 'Semua project', !d.cwd, () => { d.cwd = null }), ...folders.map((f, n) => this.pick(t, `new-f-${n}`, shortPath(f, home(), false, 34), d.cwd === f, () => { d.cwd = f })))
          : line('Untuk', ...(list.length ? list.map((a) => this.pick(t, `new-to-${a.address}`, agentTitle(a), d.to === a.address, () => { d.to = a.address }))
            : [div().pt(6).text_size(12.5).text_color(t.muted).child('Belum ada agent Claude yang jalan.')])))
        .when(!note, (el) => el.child(line('Urgent', this.pick(t, 'new-urgent', d.urgent ? 'Ya, langsung masuk walau agent sedang kerja' : 'Tidak, tunggu agent selesai', d.urgent, () => { d.urgent = !d.urgent }))))
        .when(Boolean(this.error), (el) => el.child(div().text_size(12.5).text_color(t.del).child(this.error))))
      .child(h_flex().px(18).py(12).gap(8).items_center().border_t(1).border_color(t.border).bg(t.panel2)
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(note ? 'Enter simpan · Alt+Enter baris baru' : 'Enter kirim · Shift+Enter urgent · Alt+Enter baris baru'))
        .child(button(t, 'new-cancel', 'Batal', () => this.dismiss()))
        .child(button(t, 'new-send', note ? 'Simpan' : 'Kirim', (cx) => this.submit(cx, d.urgent), { tone: 'primary', disabled: this.busy || !this.d.text.trim() })))
  }
}
