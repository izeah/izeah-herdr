// Changes: every folder an agent works in, what changed there, and one file's diff. hub/changes.py reads it.
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { home, window, checking } from 'herdr'
import { palette, MONO, icon, iconButton, wordBadge, tone, raise } from './ui.js'
import { agentList, usageEntry } from './data.js'
import { activePanel } from './nav.js'
import { agentTitle } from './lib/board.js'
import { shortPath } from './lib/format.js'
import { wordOf, span } from './lib/work.js'
import { ST, SINCE, splitPath, findFile, version } from './lib/changes.js'
import { parseDiff } from './lib/diff.js'
import { diffRows, diffView } from './diffview.js'
import { hub, items, workers } from './hub.js'

export const stColor = (t, st) => ({ A: t.add, D: t.del, R: t.done, C: t.done, U: t.blocked })[st] ?? t.warn
export const counts = (t, f, size = 11) => h_flex().gap(7).flex_none().font_family(MONO).text_size(size)
  .children(f.add === null ? [div().text_color(t.muted).child('biner')] : [
    ...(f.add ? [div().text_color(t.add).child(`+${f.add}`)] : []), ...(f.del ? [div().text_color(t.del).child(`−${f.del}`)] : [])])

export class Changes {
  constructor(cx) {
    this.data = null
    this.error = null
    this.folded = new Set()
    this.sel = null
    this.diff = null
    if (checking()) return
    // Read only while it is looked at.
    cx.timer.every(700, (cx) => {
      if (window()?.visible === false || activePanel() !== 'changes') return
      if (!this.busy && Date.now() - (this.read ?? 0) > 4000) this.load(cx)
      cx.notify()
    })
  }

  load(cx) {
    if (this.busy) return
    this.busy = true
    cx.spawn(async (cx) => {
      try {
        const list = agentList().filter((a) => !a.helper).map((a) => ({ terminal: a.address, cwd: a.cwd, machine: a.machine ?? null, log: a.kind === 'claude' ? usageEntry(a)?.file ?? null : null }))
        this.data = JSON.parse(await hub('perubahan', JSON.stringify(list)))
        this.error = null
      } catch (e) {
        this.error = String(e?.message ?? e)
      } finally {
        this.busy = false
        this.read = Date.now()
      }
      const now = findFile(this.data?.folders ?? [], this.sel)
      if (now && version(now) !== this.diff?.version) await this.loadDiff(cx, now)
      cx.notify()
    })
  }

  pick(cx, folder, file) {
    this.sel = { root: folder.root, kind: folder.kind, log: folder.log, path: file.path }
    this.diff = null
    cx.notify()
    cx.spawn(async (cx) => { await this.loadDiff(cx, { folder, file }); cx.notify() })
  }

  async loadDiff(_cx, { folder, file }) {
    const sel = this.sel
    const next = { version: version({ folder, file }), rows: [] }
    try {
      const { root, kind, base, log } = folder
      const d = JSON.parse(await hub('diff', JSON.stringify({ root, kind, base, log, path: file.path, from: file.from, full: file.full })))
      next.rows = diffRows(parseDiff(d.text), false)
      next.cut = d.cut
    } catch (e) {
      next.error = String(e?.message ?? e)
    }
    // Another file may have been picked meanwhile.
    if (this.sel === sel) this.diff = next
  }

  file(t, folder, f, n) {
    const on = this.sel?.root === folder.root && this.sel.log === folder.log && this.sel.path === f.path
    const [dir, name] = splitPath(f.path)
    return h_flex().id(`cf-${n}-${f.path}`).relative().h(27).pl(32).pr(14).gap(8).flex_none().items_center().cursor_pointer()
      .bg(on ? t.selected : '#00000000').hover((s) => s.bg(on ? t.selected : t.hover)).on_click((_e, cx) => this.pick(cx, folder, f))
      .tooltip([`${ST[f.st] ?? f.st}: ${f.path}`, f.from && `dari ${f.from}`, f.before && 'Sudah berubah sebelum worker mulai'].filter(Boolean).join('\n'))
      .when(on, (el) => el.child(div().absolute().left(0).top(0).bottom(0).w(2).bg(t.accent)))
      .child(div().w(12).flex_none().font_family(MONO).text_size(11).font_semibold().text_color(stColor(t, f.st)).child(f.st))
      .child(h_flex().flex_1().min_w(0).gap(8).items_center().text_size(12.5)
        .child(div().min_w(0).truncate().text_color(f.st === 'D' ? t.muted : t.fg2).child(name + (f.from ? `  ← ${splitPath(f.from)[1] === name ? f.from : splitPath(f.from)[1]}` : '')))
        .when(Boolean(dir), (el) => el.child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(10.5).text_color(t.dim).child(dir))))
      .when(Boolean(f.before), (el) => el.child(div().flex_none().text_size(10.5).text_color(t.warn).child('sebelumnya')))
      .child(counts(t, f))
  }

  folder(t, f, n, now) {
    const key = `${f.root}|${f.log ?? ''}`
    const folded = this.folded.has(key)
    const list = agentList()
    const who = f.agents.map((id) => list.find((a) => a.address === id)).filter(Boolean)
    const left = f.workers.map((id) => workers().find((w) => w.id === id)).filter((w) => w && !who.some((a) => a.address === w.terminal))
    const line = (text, color = t.muted) => div().pl(32).pr(14).pb(9).text_size(12).line_height('17px').text_color(color).child(text)
    return v_flex().bg(t.panel2).overflow_hidden()
      .child(v_flex().id(`cd-${n}`).px(12).py(10).gap(7).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { if (folded) this.folded.delete(key); else this.folded.add(key); cx.notify() })
        .child(h_flex().gap(8).items_center()
          .child(icon(folded ? 'chevron' : 'chevron-down', 12).text_color(t.dim))
          .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(t.foreground).child(shortPath(f.root, home(), false, 44)))
          .child(counts(t, f)))
        .child(h_flex().pl(20).gap(8).font_family(MONO).text_size(10.5).text_color(t.muted)
          .child(div().flex_1().min_w(0).truncate().child([f.branch, f.total || f.dirs.length ? `${f.total} file` : null, SINCE[f.since]].filter(Boolean).join(' · '))))
        .children(who.map((a) => h_flex().pl(20).gap(8).items_center().text_size(12).text_color(t.fg2)
          .child(div().min_w(0).truncate().child(agentTitle(a))).child(wordBadge(t, wordOf(a, items(), now)))))
        .children(left.map((w) => div().pl(20).truncate().text_size(12).text_color(t.muted).child(`${w.name} (worker, tab sudah ditutup)`))))
      .when(!folded, (el) => el
        .children(f.dirs.map((d) => h_flex().h(27).pl(32).pr(14).gap(8).items_center().text_size(12.5).text_color(t.fg2)
          .child(div().w(12).flex_none().font_family(MONO).text_size(11).font_semibold().text_color(t.done).child('R'))
          .child(icon('folder', 12).text_color(t.dim)).child(div().flex_1().min_w(0).truncate().child(`${d.from}/ → ${d.to}/`))
          .child(div().flex_none().font_family(MONO).text_size(11).text_color(t.muted).child(`${d.n} file`))))
        .children(f.files.map((x) => this.file(t, f, x, n)))
        .children([f.error && line(f.error, t.del), f.note && line(f.note, t.warn), !f.error && !f.total && !f.dirs.length && line('Belum ada perubahan.'),
          f.total > f.files.length && line(`${f.total - f.files.length} file lain tidak ditampilkan.`),
          f.kind === 'log' && line('Bukan repo git, jadi hanya edit lewat tool Edit dan Write yang terlihat. Perubahan lewat perintah shell tidak.')].filter(Boolean))
        .child(div().h(6)))
  }

  detail(t) {
    const got = findFile(this.data?.folders ?? [], this.sel)
    const d = this.diff
    const [dir, name] = splitPath(this.sel.path)
    const say = (s, c = t.muted) => div().p(14).text_size(12.5).text_color(c).child(s)
    return v_flex().flex_1().min_h(0).border_t(1).border_color(t.border).bg(t.canvas)
      .child(h_flex().h(38).pl(14).pr(6).gap(9).flex_none().items_center().bg(t.panel2).border_b(1).border_color(t.border)
        .child(div().flex_none().max_w(260).truncate().text_size(12.5).font_medium().child(name))
        .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(10.5).text_color(t.dim).child(dir))
        .children(got ? [counts(t, got.file)] : [])
        .child(iconButton(t, 'cd-close', 'x', 'Tutup diff', (_e, cx) => { this.sel = null; this.diff = null; cx.notify() })))
      .child(div().flex_1().min_h(0).child(!got ? say('File ini tidak lagi berubah.') : !d ? say('Memuat diff…') : d.error ? say(d.error, t.del)
        : d.rows.length ? diffView(t, 'cd', d.rows, { split: false, wrap: d.rows.length <= 1500 }) : say('Isinya tidak berubah.')))
      .when(Boolean(got && d?.cut), (el) => el.child(div().flex_none().px(14).py(7).text_size(12).text_color(t.warn).child('Diff ini terlalu panjang, hanya bagian awalnya yang tampil.')))
  }

  render() {
    const t = palette()
    const now = Date.now()
    const d = this.data
    const list = agentList()
    const side = this.full !== false
    return v_flex().id('deck-changes').size_full().bg(t.chrome).text_color(t.foreground)
      .child(h_flex().h(38).pl(14).pr(8).gap(8).flex_none().items_center().border_b(1).border_color(t.border).font_family(MONO).text_size(11).text_color(t.muted)
        .child(div().flex_1().min_w(0).truncate().child(d ? `${d.folders.length} folder · dicek ${span(now - d.at)} lalu` : 'Membaca perubahan…'))
        .child(iconButton(t, 'ch-now', 'refresh', 'Cek sekarang', (_e, cx) => this.load(cx))))
      .when(Boolean(this.error), (el) => el.child(div().px(14).py(9).text_size(12.5).text_color(t.del).child(`Perubahan tidak terbaca: ${this.error}`)))
      .child((side ? h_flex().items_stretch() : v_flex()).flex_1().min_h(0).child((side ? v_flex().id('ch-list').w(420).h_full().flex_none().border_r(1).border_color(t.border) : v_flex().id('ch-list').flex_1().min_h(0)).overflow_y_scrollbar()
        .when(Boolean(d) && !d.folders.length && !d.away.length, (el) => el.child(div().p(14).text_size(12.5).text_color(t.muted).child('Belum ada agent yang jalan.')))
        .children((d?.folders ?? []).map((f, n) => div().flex_none().px(10).pt(10).child(raise(t, tone(t, f.error ? 'pink' : f.kind === 'log' ? 'teal' : 'accent'), this.folder(t, f, n, now)))))
        .children((d?.away ?? []).map((a) => v_flex().px(14).py(10).gap(5).border_b(1).border_color(t.border)
          .child(div().truncate().text_size(13).font_medium().child(a.cwd ?? '~'))
          .child(div().text_size(12).text_color(t.muted).child(`${agentTitle(list.find((x) => x.address === a.terminal) ?? {}) ?? 'Agent'} di ${a.machine}. Perubahan di mesin lain belum dibaca.`)))))
        .children(this.sel ? [this.detail(t).when(side, (el) => el.min_w(0).h_full())] : side ? [div().flex_1().p(20).text_size(12.5).text_color(t.muted).child('Pilih file untuk melihat perubahannya.')] : []))
  }
}
