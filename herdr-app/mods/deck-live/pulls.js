// Pull requests: the open ones; one in full, its files and a review. Side by side with room for it, else one at a time.
// Instructions go to an agent or a new worker; a review goes to GitHub only after a second click.
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { home, notify, checking, window } from 'herdr'
import { activePanel } from './nav.js'
import { palette, MONO, icon, iconButton, seg, label, emptyBox, Field, tone, raise } from './ui.js'
import { agentList } from './data.js'
import { agentTitle } from './lib/board.js'
import { shortPath } from './lib/format.js'
import { span } from './lib/work.js'
import { when } from './lib/inbox.js'
import { splitPath, ciWord, DECISION, repoOf, tidy } from './lib/changes.js'
import { parseDiff } from './lib/diff.js'
import { diffRows, diffView } from './diffview.js'
import { counts } from './changes.js'
import { hub, pulls, loadPulls, loadHub, drafts } from './hub.js'
import { button, markdown, textBox, stop } from './inbox.js'

const openLink = (url, cx) => { if (/^https:\/\//i.test(url ?? '')) cx.open_url(url) }
const ACTS = {
  approve: { ask: 'Approve PR ini di GitHub?', yes: 'Ya, approve', done: 'PR di-approve' },
  revisi: { ask: 'Kirim "Request changes" ke GitHub?', yes: 'Ya, minta revisi', done: 'Permintaan revisi terkirim' },
  komentar: { ask: 'Kirim komentar ini ke GitHub?', yes: 'Ya, kirim komentar', done: 'Komentar terkirim' },
}

export class Pulls {
  constructor(cx) {
    this.full = true // Deck sets it to the room there is.
    this.sel = null
    this.page = 'isi'
    this.got = new Map() // url → { d, files } or { error }
    this.to = null
    this.sure = null
    this.error = null
    this.text = new Field('Tulis instruksi review untuk agent, atau komentar untuk GitHub…', { area: true })
    this.text.state().set_auto_grow(2, 8)
    this.text.on('change', (_e, cx) => { if (this.sel) drafts()[`pr:${this.sel}`] = this.text.value(); this.sure = null; cx.notify() })
    if (checking()) return
    this.settle(cx)
    cx.timer.every(1000, (cx) => {
      if (window()?.visible === false || activePanel() !== 'pr') return
      this.settle(cx)
      cx.notify()
    })
  }

  close() { this.text.release() }
  list() { return pulls()?.prs ?? [] }
  settle(cx) {
    // Written, or sent, in the other view.
    const draft = this.sel ? drafts()[`pr:${this.sel}`] ?? '' : ''
    if (this.sel && !this.busy && this.text.value() !== draft) this.text.set_value(draft)
    if (this.full && !this.list().some((p) => p.url === this.sel) && this.list()[0] && !this.busy) this.select(cx, this.list()[0].url)
  }

  select(cx, url) {
    this.sel = url
    this.page = 'isi'
    this.file = null
    this.sure = null
    this.error = null
    this.to = null
    this.text.set_value(drafts()[`pr:${url}`] ?? '')
    if (!this.got.get(url)?.d) this.load(cx, url)
  }

  load(cx, url) {
    this.sure = null
    this.got.set(url, { ...this.got.get(url), loading: true, error: null })
    cx.spawn(async (cx) => {
      try {
        const d = JSON.parse(await hub('pr-isi', url))
        this.got.set(url, { d, files: d.diff === null ? null : parseDiff(d.diff).map((f) => ({ ...f, name: f.to === '/dev/null' ? f.from : f.to })) })
      } catch (e) {
        this.got.set(url, { ...this.got.get(url), loading: false, error: String(e?.message ?? e) })
      }
      cx.notify()
    })
  }

  refresh(cx) {
    if (this.refreshing) return
    this.refreshing = true
    this.error = null
    cx.spawn(async (cx) => {
      try { await loadPulls() } catch (e) { this.error = String(e?.message ?? e) }
      this.refreshing = false
      if (this.sel) this.load(cx, this.sel)
      cx.notify()
    })
  }

  /** Who can take a review: agents in this repository first, or a new worker when its folder is here. */
  targets(p) {
    const near = (a) => Boolean(p.root) && `${a.cwd ?? ''}/`.startsWith(`${p.root}/`)
    const list = agentList().filter((a) => a.kind === 'claude' && !a.machine && !a.helper).sort((a, b) => near(b) - near(a))
    return [...list.map((a) => ({ id: a.address, name: agentTitle(a), agent: a, near: near(a) })), ...(p.root ? [{ id: 'worker', name: 'Worker baru', near: true }] : [])]
  }

  run(cx, job) {
    if (this.busy) return
    const url = this.sel
    this.busy = true
    this.error = null
    cx.spawn(async (cx) => {
      try {
        const title = await job()
        delete drafts()[`pr:${url}`]
        if (this.sel === url) { this.text.set_value(''); this.sure = null }
        notify({ title, level: 'success' })
      } catch (e) {
        this.error = String(e?.message ?? e)
      }
      this.busy = false
      cx.notify()
    })
  }

  toAgent(cx, p, to) {
    // Only your words and the link: what the pull request says was written by others.
    const text = `Review PR #${p.number} di ${repoOf(p.url)}: ${p.url}\n\n${this.text.value().trim()}\n\nBaca lewat \`gh pr view\` dan \`gh pr diff\`, lalu laporkan hasilnya di sini. Jangan checkout branch-nya, dan jangan kirim review, komentar, atau perubahan apa pun ke GitHub.`
    this.run(cx, async () => {
      if (to.agent) await hub('baru', JSON.stringify({ kind: 'kirim', to: to.id, cwd: to.agent.cwd, text, urgent: false }))
      else {
        const r = JSON.parse(await hub('worker', JSON.stringify({ nama: `Review PR #${p.number}`, tugas: text, folder: p.root, jenis: 'review' })))
        if (r.status === 'gagal') throw new Error('Worker gagal dibuka. Lihat Riwayat worker.')
      }
      loadHub()
      return to.agent ? `Dikirim ke ${to.name}` : 'Masuk antrean worker'
    })
  }

  toGithub(cx, d, act) {
    this.run(cx, async () => {
      await hub('pr-review', JSON.stringify({ url: d.url, sha: d.headRefOid, aksi: act, isi: this.text.value() }))
      this.load(cx, d.url)
      return ACTS[act].done
    })
  }

  row(t, p, now) {
    const on = p.url === this.sel
    const state = p.isDraft ? 'draft' : DECISION[p.reviewDecision] ?? (p.asked ? 'Minta review-mu' : 'Open')
    return v_flex().id(`pr-${p.url}`).relative().px(14).py(10).gap(5).flex_none().border_b(1).border_color(t.border).cursor_pointer()
      .bg(on ? t.selected : '#00000000').hover((s) => s.bg(on ? t.selected : t.hover)).on_click((_e, cx) => { this.select(cx, p.url); cx.notify() })
      .when(on, (el) => el.child(div().absolute().left(0).top(0).bottom(0).w(2).bg(t.accent)))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(p.isDraft ? t.muted : t.foreground).child(p.title))
        .child(div().flex_none().font_family(MONO).text_size(10.5).text_color(t.dim).child(span(now - Date.parse(p.createdAt)))))
      .child(h_flex().gap(8).items_center().font_family(MONO).text_size(11).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(`${repoOf(p.url)} #${p.number} · ${p.author?.login ?? '?'}`))
        .child(div().flex_none().text_color(p.asked ? t.warn : t.muted).child(state)))
  }

  summary(t, p, d, now) {
    const section = (name, el, color) => div().w_full().child(raise(t, tone(t, color), v_flex().p(14).gap(10).bg(t.panel2).child(label(t, name)).child(el)))
    const none = (s) => div().text_size(12.5).text_color(t.muted).child(s)
    const ciTone = { lolos: t.add, gagal: t.del, jalan: t.warn, dilewati: t.muted }
    const fact = (k, v) => h_flex().gap(10).items_start().text_size(12.5).line_height('18px').child(div().w(92).flex_none().text_color(t.muted).child(k)).child(div().flex_1().min_w(0).text_color(t.fg2).child(v))
    return v_flex().id(`pi-${p.url}`).size_full().overflow_y_scrollbar().child(v_flex().w_full().max_w(900).px(this.full ? 32 : 14).py(this.full ? 24 : 16).gap(24)
      .child(section('Deskripsi', d.body?.trim() ? markdown(t, `pb-${d.url}`, tidy(d.body)) : none('Tidak ada deskripsi.'), 'accent'))
      .child(section('CI', d.checks.length ? v_flex().gap(6).children(d.checks.map((c, n) => h_flex().id(`ck-${n}`).gap(9).items_center().text_size(12.5)
        .when(Boolean(c.url), (el) => el.cursor_pointer().hover((s) => s.opacity(0.8)).on_click((_e, cx) => openLink(c.url, cx)))
        .child(div().size(7).flex_none().rounded_full().bg(ciTone[c.state])).child(div().flex_1().min_w(0).truncate().text_color(t.fg2).child(c.name)).child(div().flex_none().text_color(ciTone[c.state]).child(c.state)))) : none('Repo ini tidak punya CI untuk PR ini.'), 'blue'))
      .child(section('Detail', v_flex().gap(5)
        .child(fact('Branch', `${d.headRefName} → ${d.baseRefName}`)).child(fact('Pembuat', d.author?.login ?? '?'))
        .child(fact('Dibuat', `${when(Date.parse(d.createdAt))} (${span(now - Date.parse(d.createdAt))} lalu)`)).child(fact('Diperbarui', when(Date.parse(d.updatedAt))))
        .child(fact('Merge', { MERGEABLE: 'Bisa di-merge', CONFLICTING: 'Ada konflik' }[d.mergeable] ?? 'Belum diketahui'))
        .child(fact('Folder', p.root ? shortPath(p.root, home(), false, 90) : 'Tidak ada di Mac ini')), 'teal'))
      .when(d.said.length > 0, (el) => el.child(section('Review dan komentar', v_flex().gap(14).children(d.said.map((s, n) => v_flex().gap(4)
        .child(div().text_size(11.5).text_color(t.muted).child([s.who, DECISION[s.state], when(Date.parse(s.at))].filter(Boolean).join(' · ')))
        .children(s.text ? [markdown(t, `ps-${d.url}-${n}`, tidy(s.text))] : []))), 'violet'))))
  }

  files(t, d, files) {
    if (!files) return emptyBox(t, 'Diff tidak bisa dimuat', d.diffError ?? '')
    const f = files.find((x) => x.name === this.file) ?? files[0]
    if (!f) return emptyBox(t, 'Tidak ada file', 'PR ini tidak mengubah file.')
    if (this.rowsFor !== f) { this.rowsFor = f; this.rows = diffRows([f], false) }
    const box = this.full ? h_flex().items_stretch() : v_flex()
    const side = v_flex().id('pf-list').flex_none().py(6)
    return box.size_full()
      .child((this.full ? side.w(290).h_full().border_r(1) : side.w_full().max_h(170).border_b(1)).border_color(t.border).overflow_y_scrollbar()
        .children(files.map((x, n) => {
          const [dir, name] = splitPath(x.name)
          return v_flex().id(`pf-${n}`).px(14).py(6).gap(2).flex_none().cursor_pointer().bg(x === f ? t.selected : '#00000000').hover((s) => s.bg(x === f ? t.selected : t.hover))
            .on_click((_e, cx) => { this.file = x.name; cx.notify() })
            .child(h_flex().gap(8).items_center().child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.fg2).child(name)).child(counts(t, x.binary ? { add: null } : x)))
            .when(Boolean(dir), (el) => el.child(div().truncate().font_family(MONO).text_size(10.5).text_color(t.dim).child(dir)))
        }))
        .when(Boolean(d.cut), (el) => el.child(div().px(14).py(8).text_size(12).text_color(t.warn).child('Diff terlalu besar, sisanya lihat di GitHub.'))))
      .child(v_flex().flex_1().min_w(0).min_h(0).when(this.full, (el) => el.h_full())
        .child(div().flex_none().px(14).py(9).border_b(1).border_color(t.border).truncate().font_family(MONO).text_size(11.5).text_color(t.muted).child(f.name))
        .child(div().flex_1().min_h(0).child(this.rows.length ? diffView(t, `pd-${f.name}`, this.rows, { split: false, wrap: this.rows.length <= 1500 }) : div())))
  }

  foot(t, p, d) {
    const text = this.text.value().trim()
    const list = this.targets(p)
    const to = list.find((x) => x.id === this.to) ?? list.find((x) => x.near)
    const pick = (x) => h_flex().id(`pt-${x.id}`).h(26).px(10).max_w(230).flex_none().items_center().rounded(7).border_1().cursor_pointer().text_size(12.5)
      .border_color(x === to ? t.accent : t.line2).bg(x === to ? t.accent + '1c' : '#00000000').text_color(x === to ? t.foreground : t.muted)
      .on_click((_e, cx) => { this.to = x.id; cx.notify() }).child(div().truncate().child(x.name))
    const act = (id, name, { needs = true, ...more } = {}) => button(t, `pa-${id}`, name, (cx) => { this.sure = id; this.sureAt = Date.now(); this.error = null; cx.notify() }, { disabled: this.busy || !d || (needs && !text), ...more })
    const row = () => h_flex().gap(8).items_center().flex_wrap()
    return v_flex().flex_none().px(this.full ? 20 : 14).py(13).gap(10).border_t(1).border_color(t.border).bg(t.panel2)
      .child(textBox(t, this.text))
      .when(Boolean(this.error), (el) => el.child(div().text_size(12.5).text_color(t.del).child(this.error)))
      .child(this.sure ? row().child(div().text_size(13).font_medium().child(ACTS[this.sure].ask + (this.sure === 'approve' && text ? ' Teks di atas ikut terkirim.' : '')))
        // It can land where the button that led here was: a double click can't confirm.
        .child(button(t, 'pa-yes', ACTS[this.sure].yes, (cx) => { if (Date.now() - this.sureAt > 1000) this.toGithub(cx, d, this.sure) }, { tone: this.sure === 'revisi' ? 'danger' : 'primary', disabled: this.busy }))
        .child(button(t, 'pa-no', 'Batal', (cx) => { this.sure = null; cx.notify() }))
        : row().child(div().text_size(12.5).text_color(t.muted).child('Untuk')).children(list.length ? list.map(pick) : [div().text_size(12.5).text_color(t.muted).child('belum ada agent Claude yang jalan')])
          .child(button(t, 'pa-agent', 'Kirim ke agent', (cx) => this.toAgent(cx, p, to), { tone: 'primary', disabled: this.busy || !text || !to }))
          .child(div().flex_1())
          .child(act('komentar', 'Komentar'))
          // GitHub takes neither from the author.
          .when(Boolean(d) && !d.mine, (el) => el.child(act('revisi', 'Request changes', { tone: 'danger' })).child(act('approve', 'Approve', { needs: false }))))
  }

  detail(t, p, now) {
    const { d, files, error, loading } = this.got.get(p.url) ?? {}
    const ci = d && ciWord(d.checks)
    return v_flex().size_full()
      .child(v_flex().flex_none().px(this.full ? 32 : 14).pt(this.full ? 20 : 14).pb(14).gap(9).border_b(1).border_color(t.border)
        .child(h_flex().gap(8).items_center().font_family(MONO).text_size(11).text_color(t.muted)
          .child(`${repoOf(p.url)} #${p.number}`).when(Boolean(d), (el) => el.child('·').child(d.isDraft ? 'draft' : DECISION[d.reviewDecision] ?? 'Open').child('·')
            .child(div().text_color({ gagal: t.del, jalan: t.warn, lolos: t.add }[ci.state] ?? t.muted).child(ci.word)))
          .when(Boolean(loading), (el) => el.child('· memuat…')))
        .child(div().text_size(this.full ? 19 : 15).line_height(this.full ? '26px' : '21px').font_semibold().child(p.title))
        .child(h_flex().gap(this.full ? 14 : 10).items_center().flex_wrap()
          .child(seg(t, 'pr-page', [{ value: 'isi', label: 'Ringkasan' }, { value: 'file', label: d ? `File ${d.changedFiles}` : 'File' }], this.page, (v, cx) => { this.page = v; cx.notify() }))
          .children(d ? [counts(t, { add: d.additions, del: d.deletions }, 12)] : [])
          .child(h_flex().id('pr-link').gap(6).items_center().text_size(12.5).text_color(t.accent).cursor_pointer().hover((s) => s.opacity(0.8)).on_click((_e, cx) => openLink(p.url, cx)).child(icon('open', 12)).child('Buka di GitHub'))
          .when(Boolean(d?.mine), (el) => el.child(div().text_size(12).text_color(t.muted).child('PR-mu sendiri, jadi tidak bisa kamu approve.')))))
      .when(Boolean(d && error), (el) => el.child(div().flex_none().px(this.full ? 32 : 14).py(9).text_size(12.5).text_color(t.del).child(`Gagal memuat ulang, ini data ${span(now - d.at)} lalu: ${error}`)))
      .child(div().flex_1().min_h(0).child(d ? (this.page === 'isi' ? this.summary(t, p, d, now) : this.files(t, d, files))
        : error ? emptyBox(t, 'PR tidak bisa dimuat', error) : div().p(this.full ? 32 : 14).text_size(12.5).text_color(t.muted).child('Memuat PR…')))
      .child(this.foot(t, p, d))
  }

  /** Without room for both: the list, or one pull request with a way back. */
  page_(t, p, list, now, { none, partly, checked, all }) {
    return v_flex().id('deck-pulls-page').size_full().bg(t.chrome).text_color(t.foreground)
      .child(h_flex().h(42).pl(p ? 6 : 14).pr(8).gap(6).flex_none().items_center().border_b(1).border_color(t.border)
        .children(p ? [iconButton(t, 'pp-back', 'back', 'Kembali ke daftar', (_e, cx) => { this.sel = null; cx.notify() })] : [])
        .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(11).text_color(t.muted).child(p ? 'Semua PR' : `${all?.prs ? `${list.length} open · ` : ''}${checked}`))
        .child(button(t, 'pp-refresh', 'Refresh', (cx) => this.refresh(cx), { h: 26, disabled: this.refreshing })))
      .children(partly)
      .child(p ? div().flex_1().min_h(0).child(this.detail(t, p, now))
        : list.length ? v_flex().id('pp-list').flex_1().min_h(0).overflow_y_scrollbar().children(list.map((x) => this.row(t, x, now)))
          : div().flex_1().min_h(0).child(v_flex().p(14).gap(6).children([div().text_size(13).text_color(t.fg2).child(none[0]), div().text_size(12.5).line_height('18px').text_color(t.muted).child(this.error ?? none[1])])))
  }

  render() {
    const t = palette()
    const now = Date.now()
    const all = pulls()
    const list = this.list()
    const p = list.find((x) => x.url === this.sel)
    const failed = Boolean(all) && !all.prs
    const none = !all ? ['Membaca GitHub…', ''] : failed ? ['GitHub tidak terbaca', all.errors[0] ?? ''] : ['Tidak ada PR open', 'PR dari repo yang dikerjakan agent dan yang meminta review-mu muncul di sini.']
    const empty = () => emptyBox(t, none[0], this.error ?? none[1])
    const partly = all?.prs && all.errors.length ? [div().flex_none().px(14).py(8).text_size(12.5).text_color(t.warn).child(`Sebagian repo tidak terbaca: ${all.errors.join('; ')}`)] : []
    const checked = this.refreshing ? 'mengecek…' : all ? `dicek ${span(now - all.at)} lalu` : 'belum dicek'
    if (!this.full) return this.page_(t, p, list, now, { none, partly, checked, all })
    return v_flex().id('deck-pulls').size_full().bg(t.canvas).text_color(t.foreground).on_mouse_down('left', stop)
      .child(h_flex().h(44).flex_none().pl(14).pr(10).gap(12).items_center().bg(t.chrome).border_b(1).border_color(t.border)
        .child(div().text_size(14).font_semibold().child('Pull request'))
        .child(div().font_family(MONO).text_size(11.5).text_color(t.muted).child(all?.prs ? `${list.length} open` : '-'))
        .child(div().flex_1())
        .child(div().font_family(MONO).text_size(11).text_color(t.muted).child(checked))
        .child(button(t, 'pr-refresh', 'Refresh', (cx) => this.refresh(cx), { h: 28, disabled: this.refreshing })))
      .children(partly)
      .child(h_flex().flex_1().min_h(0).items_stretch()
        .child(v_flex().id('pr-list').w(380).h_full().flex_none().bg(t.chrome).border_r(1).border_color(t.border).overflow_y_scrollbar()
          .children(list.length ? list.map((x) => this.row(t, x, now)) : [div().px(14).py(16).text_size(12.5).text_color(t.muted).child(none[0])]))
        .child(div().flex_1().min_w(0).h_full().child(p ? this.detail(t, p, now) : empty())))
  }
}
