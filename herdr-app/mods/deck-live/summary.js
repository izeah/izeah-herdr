// Ringkasan: cost, items, inbox and permissions over today, 7 or 30 days. Wide or narrow, by the room there is.
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { window, checking, exec, home, notify } from 'herdr'
import { palette, MONO, seg, label, tone, raise, statCard } from './ui.js'
import { agentList, usageEntry, contextOf, pump, shownAgent } from './data.js'
import { activePanel, showPanel, here } from './nav.js'
import { agentTitle } from './lib/board.js'
import { wordOf, LIVE, money, span, tokens, cards } from './lib/work.js'
import { when } from './lib/inbox.js'
import { repoOf } from './lib/changes.js'
import { RANGES, sum, top, long, groups } from './lib/summary.js'
import { hub, items, workers, pulls, attention, follow, unfollow } from './hub.js'
import { openInbox, stop, button } from './inbox.js'
import { bar } from './work.js'
import { shortPath } from './lib/format.js'

const H = 116
// The same choice in the panel and in the full window, also after a reload.
const pick = (globalThis[Symbol.for('herdr.deck-live.summary')] ??= { range: 'minggu', table: false })
const usd = (n) => (n >= 10 || Number.isInteger(n) ? `$${Math.round(n)}` : `$${n.toFixed(n < 0.1 ? 2 : 1)}`)

export class Summary {
  constructor(cx) {
    this.full = true // Deck sets it to the room there is.
    follow(cx, this)
    if (checking()) return
    cx.timer.every(1000, (cx) => {
      if (window()?.visible === false || activePanel() !== 'ringkasan') return
      if (Date.now() - (pick.read ?? 0) > 20_000) this.load(cx)
      pump(cx, shownAgent()?.address ?? null)
      this.loadGit(cx)
      cx.notify()
    })
  }

  close() { unfollow(this) }

  load(cx) {
    pick.read = Date.now() // Kept across reloads of the mod.
    cx.spawn(async (cx) => {
      try {
        const list = agentList().filter((a) => !a.helper && !a.machine && a.kind === 'claude').map((a) => ({ terminal: a.address, log: usageEntry(a)?.file ?? null }))
        pick.data = JSON.parse(await hub('ringkasan', JSON.stringify(list)))
        pick.error = null
      } catch (e) {
        pick.error = String(e?.message ?? e)
      }
      cx.notify()
    })
  }

  /** The folder on show: the agent's, else the terminal's. */
  place() {
    const a = shownAgent()
    const h = here()
    return { a, cwd: a?.cwd ?? h.cwd, machine: a ? a.machine ?? null : h.on }
  }

  loadGit(cx) {
    const { cwd, machine } = this.place()
    if (machine || !cwd || this.reading || (this.git?.cwd === cwd && Date.now() - this.git.at < 8000)) return
    this.reading = true
    cx.spawn(async (cx) => {
      let got
      try { got = JSON.parse(await hub('git', JSON.stringify({ cwd }))) } catch (e) { got = { word: 'TIDAK TERBACA', level: 'gagal', facts: [String(e?.message ?? e)] } }
      this.git = { ...got, cwd, at: Date.now() }
      this.reading = false
      cx.notify()
    })
  }

  openFolder(cx, cwd) {
    const os = window()?.platform
    const [cmd, args] = os === 'windows' ? ['explorer', [cwd]] : os === 'linux' ? ['xdg-open', [cwd]] : ['/usr/bin/open', ['-a', 'Finder', cwd]]
    cx.spawn(async () => {
      try {
        const r = await exec(cmd, args)
        // Explorer reports 1 even when it opened the folder.
        if (r.code && os !== 'windows') throw new Error(r.stderr?.trim() || `kode ${r.code}`)
      } catch (e) {
        notify({ title: 'Folder tidak bisa dibuka', body: String(e?.message ?? e), level: 'error' })
      }
    })
  }

  /** The agent on show: what it does, its context, its repository and its folder. */
  agent(t, d, now) {
    const { a, cwd, machine } = this.place()
    const all = agentList()
    const word = a ? wordOf(a, items(), now) : null
    const wtone = { kerja: 'accent', putusan: 'pink', beres: 'blue' }[word] ?? 'grey'
    const opened = d?.open.find((o) => o.terminal === a?.address)?.since
    const n = {}
    for (const c of cards(all, workers(), items(), now)) if (c.agent) n[c.column] = (n[c.column] ?? 0) + 1
    const c = a && contextOf(a)
    const share = c?.window ? c.used / c.window : null
    const ctone = tone(t, share >= 0.8 ? 'amber' : 'green')
    const g = machine ? { word: 'DI MESIN LAIN', level: 'kosong', facts: [`Git di ${machine} tidak dibaca`] } : this.git?.cwd === cwd ? this.git : { word: '…', level: 'kosong', facts: ['Membaca git'] }
    const gtone = tone(t, { aman: 'green', awas: 'amber', gagal: 'pink' }[g.level] ?? 'grey')
    const line = (s, color = t.fg2) => div().truncate().font_family(MONO).text_size(11).text_color(color).child(s)
    const finder = { windows: 'File Explorer', linux: 'pengelola file' }[window()?.platform] ?? 'Finder'
    const list = [
      statCard(t, 'ag-act', { name: 'Aktivitas', value: word ? word.toUpperCase() : 'TIDAK ADA AGENT', color: tone(t, wtone), more: [
        line([a?.since && `${span(now - a.since)} di status ini`, opened && `dibuka ${span(now - opened)}`].filter(Boolean).join(' · ') || 'Buka agent dari panel kiri'),
        line(`Semua agent: ${['putusan', 'kerja', 'beres', 'gabut'].filter((k) => n[k]).map((k) => `${n[k]} ${k.toUpperCase()}`).join(', ') || 'tidak ada'}`, t.muted)] }),
      statCard(t, 'ag-ctx', { name: 'Konteks', value: share === null ? '-' : `${(share * 100).toFixed(1)}%`, color: ctone, more: [
        bar(t, share ?? 0, ctone, 10), line(share === null ? 'Belum terbaca' : `${tokens(c.used)} / ${tokens(c.window)}${share >= 0.8 ? ' · hampir penuh' : ''}`)] }),
      statCard(t, 'ag-git', { name: 'Git', value: g.word, color: gtone, size: 19, more: [
        ...(g.branch ? [line(g.upstream ? `${g.branch} → ${g.upstream}` : g.branch)] : []), line(g.facts.join(' · ')),
        ...(g.last ? [line(`${span(now - g.last.at)} lalu: ${g.last.subject}`, t.muted)] : [])] }),
      statCard(t, 'ag-dir', { name: 'Folder', value: cwd ? shortPath(cwd, home(), Boolean(machine), 34) : '-', color: tone(t, 'teal'), size: 16, more: [
        line(cwd ? (machine ? `${machine}: ${cwd}` : cwd) : 'Folder tidak diketahui', t.muted),
        h_flex().pt(2).gap(8).flex_wrap()
          .child(button(t, 'ag-open', 'Buka folder', (cx) => this.openFolder(cx, cwd), { h: 28, disabled: !cwd || Boolean(machine) }).tooltip(machine ? 'Folder ini ada di mesin lain' : `Buka di ${finder}`))
          .child(button(t, 'ag-copy', 'Salin path', (cx) => { cx.write_to_clipboard(cwd); notify({ title: 'Path disalin', body: cwd, level: 'success' }) }, { h: 28, disabled: !cwd }))] }),
    ]
    return v_flex().w_full().gap(10)
      .child(h_flex().gap(8).items_center().child(label(t, 'Agent aktif')).child(div().min_w(0).truncate().text_size(12.5).text_color(t.fg2).child(a ? agentTitle(a) : 'tidak ada')))
      .child(this.grid(list, this.full ? 4 : 2))
  }

  /** Cards in rows of equal width. */
  grid(list, per) {
    return v_flex().w_full().gap(12).children(Array.from({ length: Math.ceil(list.length / per) }, (_x, r) => h_flex().w_full().gap(12).items_stretch()
      .children(list.slice(r * per, (r + 1) * per).map((e) => div().flex_1().min_w(0).child(e)))))
  }

  /** Columns over time. series: [{ name, color, values }]; hovering anywhere over a bucket names its values. */
  columns(t, id, keys, series, { fmt = String, whole = true } = {}) {
    const max = top(Math.max(...series.flatMap((s) => s.values)), whole)
    const half = !whole || max % 2 === 0
    const tick = (v, y) => div().absolute().right(8).top(y - 7).font_family(MONO).text_size(10).text_color(t.muted).child(fmt(v))
    const line = (y, c = t.border) => div().absolute().left(0).right(0).top(y).h(1).bg(c)
    const gs = groups(keys)
    return v_flex().w_full().gap(5)
      .child(h_flex().w_full().h(H + 14).pt(7).items_start()
        .child(div().relative().w(40).h(H).flex_none().child(tick(max, 0)).children(half ? [tick(max / 2, H / 2)] : []).child(tick(0, H)))
        .child(div().relative().flex_1().h(H + 1).child(line(0)).children(half ? [line(H / 2)] : []).child(line(H, t.line2))
          .child(h_flex().absolute().inset_0().items_stretch().children(keys.map((k, i) => h_flex().id(`${id}-${i}`).flex_1().min_w(0).px(1).pb(1).gap(2).items_end().justify_center()
            .hover((s) => s.bg(t.hover)).tooltip([long(k), ...series.map((s) => `${s.name}: ${fmt(s.values[i])}`)].join('\n'))
            .children(series.map((s) => div().flex_1().max_w(series.length > 1 ? 14 : 24).rounded_t(Math.min(4, keys.length > 20 ? 2 : 4)).bg(s.color)
              .h(s.values[i] > 0 ? Math.max(2, (s.values[i] / max) * H) : 0)))))))
      )
      .child(h_flex().pl(40).w_full().children(gs.map((g) => div().flex_grow(g.n).flex_basis(0).min_w(0).whitespace_nowrap().font_family(MONO).text_size(10).text_color(t.muted)
        .when(g.n === 1, (el) => el.text_center()).child(g.label))))
  }

  /** Bars by name, their number at the end. */
  rows(t, list, fmt = String) {
    const max = Math.max(1, ...list.map(([, n]) => n))
    return v_flex().gap(8).children(list.map(([name, n]) => h_flex().gap(10).items_center().text_size(12.5)
      .child(div().w(86).flex_none().truncate().text_color(t.fg2).child(name))
      .child(h_flex().flex_1().gap(8).items_center()
        .child(div().h(12).rounded_r(4).bg(t.accent).flex_grow(n).flex_basis(0))
        .child(div().flex_none().font_family(MONO).text_size(11.5).text_color(t.fg2).child(fmt(n)))
        .when(n < max, (el) => el.child(div().flex_grow(max - n).flex_basis(0))))))
  }

  chart(t, color, title, value, el, legend = []) {
    return raise(t, color, v_flex().p(14).gap(12).bg(t.chrome)
      .child(h_flex().gap(12).items_center().child(div().text_size(13).font_medium().child(title)).child(div().flex_1())
        .children(legend.map((s) => h_flex().gap(6).items_center().text_size(11.5).text_color(t.muted).child(div().size(8).rounded(2).bg(s.color)).child(`${s.name} ${sum(s.values)}`)))
        .when(Boolean(value), (x) => x.child(div().font_family(MONO).text_size(12).text_color(t.fg2).child(value))))
      .child(el))
  }

  tiles(t, v) {
    const all = agentList()
    const now = Date.now()
    const run = workers().filter((w) => LIVE.includes(w.status) || (w.terminal && all.some((a) => a.address === w.terminal && ['kerja', 'putusan'].includes(wordOf(a, items(), now)))))
    const ask = attention()
    const mine = new Set(workers().map((w) => w.terminal).filter(Boolean))
    const p = pulls()
    const go = (id) => () => showPanel(id)
    const wait = ask.filter((i) => i.kind === 'izin' && mine.has(i.terminal)).length
    const list = [
      ['Biaya', money(sum(v.cost)), 'setara harga API', 'pink'],
      ['Item selesai', String(sum(v.itemDone)), `dari ${sum(v.itemIn)} yang masuk`, 'green'],
      ['Worker berjalan', String(run.length), 'sekarang, maksimal 2', 'accent', go('worker')],
      ['Izin worker', String(wait), 'menunggu sekarang', 'amber', () => openInbox(ask.find((i) => i.kind === 'izin' && mine.has(i.terminal))?.id)],
      ['Inbox selesai', String(sum(v.boxDone)), `dari ${sum(v.boxIn)} yang masuk`, 'blue', () => openInbox()],
      ['PR perlu review', p?.prs ? String(p.prs.filter((x) => !x.isDraft).length) : '-', p && !p.prs ? 'GitHub tidak terbaca' : 'sekarang', 'violet', go('pr')],
    ]
    return this.grid(list.map(([name, value, sub, color, click], i) => statCard(t, `su-${i}`, { name, value, sub, click, color: tone(t, color) })), this.full ? 6 : 2)
  }

  table(t, v) {
    const cols = [['Biaya', v.cost, money], ['Item masuk', v.itemIn], ['Item selesai', v.itemDone], ['Inbox masuk', v.boxIn], ['Inbox selesai', v.boxDone], ['Izin', v.allow]]
    const row = (name, cells, head) => h_flex().px(14).py(6).gap(6).items_end().border_b(1).border_color(t.border).text_size(11.5).text_color(head ? t.muted : t.fg2)
      .child(div().w(92).flex_none().child(name)).children(cells.map((c) => div().flex_1().min_w(62).text_right().when(!head, (el) => el.font_family(MONO)).child(c)))
    return div().id('su-table').w_full().overflow_x_scrollbar().child(v_flex().w_full().min_w(540).child(row('Waktu', cols.map((c) => c[0]), true))
      .children(v.keys.map((k, i) => row(long(k), cols.map(([, list, f = String]) => f(list[i]))))).child(row('Jumlah', cols.map(([, list, f = String]) => f(sum(list))))))
  }

  lists(t, d, v, now) {
    const agents = agentList()
    const line = (name, sub, value) => h_flex().gap(10).items_center()
      .child(v_flex().flex_1().min_w(0).gap(2).child(div().truncate().text_size(12.5).text_color(t.fg2).child(name)).children(sub ? [div().truncate().text_size(11).text_color(t.muted).child(sub)] : []))
      .child(div().flex_none().font_family(MONO).text_size(12).text_color(t.foreground).child(value))
    const none = (s) => [div().text_size(12.5).text_color(t.muted).child(s)]
    const box = (color, name, rows) => raise(t, tone(t, color), v_flex().p(14).gap(11).bg(t.chrome).child(label(t, name)).children(rows))
    const open = d.open.map((o) => ({ ...o, a: agents.find((a) => a.address === o.terminal) })).filter((o) => o.a)
    const pr = pulls()?.prs?.filter((p) => !p.isDraft) ?? []
    const oldest = [...pr].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0]
    return [
      box('pink', 'Item termahal', v.top.length ? v.top.map((x) => line(x.name, `${x.worker ? 'Worker' : 'Sesi'} · ${x.project}`, money(x.cost))) : none('Belum ada biaya di rentang ini.')),
      v_flex().w_full().gap(12).children([
        box('teal', 'Paling lama dibuka', open.length ? open.map((o) => line(agentTitle(o.a), null, span(now - o.since))) : none('Tidak ada sesi yang terbuka.')),
        box('violet', 'PR terlama menunggu review', oldest ? [line(oldest.title, `${repoOf(oldest.url)} #${oldest.number}`, span(now - Date.parse(oldest.createdAt)))] : none(pulls() && !pulls().prs ? 'GitHub tidak terbaca.' : 'Tidak ada PR yang menunggu.')),
        box('green', 'Repo tersibuk', v.repos.length ? v.repos.map((x) => line(x.name, `${x.sessions} sesi`, money(x.cost))) : none('Belum ada sesi di rentang ini.')),
      ]),
    ]
  }

  render() {
    const t = palette()
    const now = Date.now()
    const d = pick.data
    const v = d?.[pick.range]
    const came = t.light ? '#b57208' : '#bd8420'
    const done = t.light ? '#1d6fd8' : '#3d8fe0'
    const two = (a, b) => [{ name: 'Masuk', color: came, values: a }, { name: 'Selesai', color: done, values: b }]
    const pair = (...els) => (this.full ? this.grid(els, 2) : v_flex().w_full().gap(12).children(els))
    const per = pick.range === 'hari' ? 'per jam' : 'per hari'
    const item = v && two(v.itemIn, v.itemDone)
    const box = v && two(v.boxIn, v.boxDone)
    const noKinds = div().text_size(12.5).text_color(t.muted).child('Belum ada kerjaan yang tercatat di rentang ini.')
    const lists = v && this.lists(t, d, v, now)
    return v_flex().id('deck-summary').size_full().bg(this.full ? t.canvas : t.chrome).text_color(t.foreground).when(this.full, (el) => el.on_mouse_down('left', stop))
      .child(h_flex().min_h(this.full ? 44 : 42).py(6).flex_none().flex_wrap().pl(14).pr(8).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border)
        .children(this.full ? [div().pr(6).text_size(14).font_semibold().child('Ringkasan')] : [])
        .child(seg(t, 'su-range', RANGES, pick.range, (x, cx) => { pick.range = x; cx.notify() })).child(div().flex_1())
        .child(h_flex().gap(6).items_center().child(seg(t, 'su-view', [{ value: 'grafik', label: 'Grafik' }, { value: 'tabel', label: 'Tabel' }], pick.table ? 'tabel' : 'grafik', (x, cx) => { pick.table = x === 'tabel'; cx.notify() }))
        ))
      .when(Boolean(pick.error), (el) => el.child(div().px(14).py(9).text_size(12.5).text_color(t.del).child(`Ringkasan tidak terbaca: ${pick.error}`)))
      .child(!v ? div().p(14).text_size(12.5).text_color(t.muted).child('Menghitung…')
        : v_flex().id('su-body').flex_1().min_h(0).overflow_y_scrollbar()
          .child(v_flex().w_full().px(14).pt(14).gap(14).child(this.agent(t, d, now)).child(this.tiles(t, v)))
          .child(pick.table ? div().pt(14).child(this.table(t, v)) : v_flex().w_full().p(14).gap(12)
            .child(pair(this.chart(t, tone(t, 'accent'), `Biaya ${per}`, money(sum(v.cost)), this.columns(t, 'cost', v.keys, [{ name: 'Biaya', color: t.accent, values: v.cost }], { fmt: usd, whole: false })),
              this.chart(t, tone(t, 'amber'), 'Item masuk dan selesai', null, this.columns(t, 'item', v.keys, item), item)))
            .child(pair(this.chart(t, tone(t, 'blue'), 'Inbox masuk dan selesai', null, this.columns(t, 'box', v.keys, box), box),
              this.chart(t, tone(t, 'accent'), `Izin ${per}`, `${sum(v.allow)} izin`, this.columns(t, 'allow', v.keys, [{ name: 'Izin', color: t.accent, values: v.allow }]))))
            .child(this.chart(t, tone(t, 'violet'), 'Kerjaan per jenis', null, v.kinds.length ? this.rows(t, v.kinds) : noKinds))
            .child(pair(...lists)))
          .child(div().px(14).py(12).text_size(11.5).line_height('17px').text_color(t.muted).child([
            'Item adalah satu tugas worker atau satu sesi agent.', d.since && `Item, inbox, dan izin baru dicatat sejak ${when(d.since)}.`, 'Biaya adalah estimasi dari log Claude, bukan tagihan.',
            d.unknown > 0 && `${d.unknown} balasan dari model tanpa harga tidak ikut dihitung.`, `Dihitung ${span(now - d.at)} lalu.`].filter(Boolean).join(' '))))
  }
}
