// The left column's one list: every space, folding, with the agents of its tabs inside (helpers under
// the agent that started them). Spaces drag within their machine, tabs (an agent with its helpers) within
// their space. A machine shows only when there is something to do about it: it's offline, or has no space yet.
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { spaces, machines, panes, run, exec, home, openOverlay, setAgentOrder, window, checking } from 'herdr'
import { palette, MONO, icon, iconButton, label, tile, programForAgent, programFor, wordBadge, machineTag, machineOnline, load, save, tr } from './ui.js'
import { spaceMark } from './tabs.js'
import { agentList, contextOf, pump, rev, shownAgent } from './data.js'
import { pickAgent, selectedAgent, showMain, toggle } from './nav.js'
import { openAgentMenu } from './menu.js'
import { items } from './hub.js'
import { wordOf } from './lib/work.js'
import { agentTitle, agentElapsed, groupHelpers } from './lib/board.js'
import { osKind, shortPath } from './lib/format.js'
import { dragOver, landing } from './lib/order.js'

const PLAIN_BRANCHES = new Set(['main', 'master'])

const spaceMenu = (id) => openOverlay({ mod: 'sheet-side', kind: 'popup', width: 216, height: 260, props: { menu: 'space', space: id } })
const machineMenu = () => openOverlay({ mod: 'sheet-side', kind: 'popup', width: 220, height: 320, props: { menu: 'machines' } })

export class Tree {
  constructor(cx) {
    this.folded = load('tree.folded', {})
    this.os = load('spaces.os', {})
    this.asked = new Set()
    this.drag = null
    this.dropped = false
    this.seen = rev()
    if (checking()) return
    pump(cx, selectedAgent())
    cx.timer.every(2500, (cx) => {
      pump(cx, selectedAgent())
      if (rev() !== this.seen) { this.seen = rev(); cx.notify() }
    })
    // Working times, and beres turning gabut, move on.
    cx.timer.every(5000, (cx) => { if (window()?.visible !== false) cx.notify() })
  }

  /** The OS of a machine, for its mark: `uname -s`, asked once. */
  osOf(m, cx) {
    if (!(m in this.os) && !this.asked.has(m) && machineOnline(m) && !checking()) {
      this.asked.add(m)
      cx.spawn(async (cx) => {
        const r = await exec('uname', ['-s'], { on: m }).catch(() => null)
        if (r?.code !== 0) return
        this.os = { ...this.os, [m]: r.stdout.trim() }
        save('spaces.os', this.os)
        cx.notify()
      })
    }
    return this.os[m] ?? ''
  }

  fold(id, folded, cx) {
    this.folded = { ...this.folded, [id]: folded }
    save('tree.folded', this.folded)
    cx.notify()
  }

  // Drag a space within its machine, or a tab within its space (`group`). It moves past another once
  // the pointer crosses that one's middle; dropping keeps the order.

  /** The button went down on a row: maybe a drag. `space` is a tab's; a space has none. */
  grab(id, group, space = null) {
    this.drag = { id, group, space, order: null, at: null, started: false }
    this.dropped = false
  }

  /** The pointer moved anywhere: a drag starts past a few px, and ends if the button was let go outside. */
  moved(e, cx) {
    const d = this.drag
    if (!d) return
    if (e.pressed_button !== 'left') { this.drag = null; return cx.notify() }
    if (d.started) return
    d.at ??= e.position
    if (Math.abs(e.position.x - d.at.x) + Math.abs(e.position.y - d.at.y) > 3) { d.started = true; cx.notify() }
  }

  over(target, group, ids, e, cx) {
    const d = this.drag
    if (!d?.started || d.group !== group) return
    const next = dragOver(d.order ?? ids, d.id, target, e.local_position.y > e.bounds.height / 2)
    if (next) { d.order = next; cx.notify() }
  }

  drop(cx) {
    const d = this.drag
    this.drag = null
    if (!d) return
    this.dropped = Boolean(d.order)
    if (d.order) {
      const all = d.space ? spaces().find((s) => s.id === d.space)?.tabs ?? [] : spaces()
      const index = landing(all.map((x) => x.id), d.order, d.id)
      if (index) run(d.space ? 'tab.move' : 'space.move', { id: d.id, index })
    }
    cx.notify()
  }

  /** A click that moved a row isn't one; a click with an unsteady hand is. */
  clicked() {
    return !this.dropped && !this.drag?.order
  }

  spaceRow(t, s, ids, { count, waiting, folded }) {
    const branch = s.branch && !PLAIN_BRANCHES.has(s.branch) ? s.branch : null
    const machine = s.machine ?? null
    const group = `machine:${machine ?? ''}`
    return h_flex().id(`sp-${s.id}`).h(30).mx(6).pl(4).pr(8).gap(8).flex_none().items_center().rounded(6).cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .when(this.drag?.started && this.drag.id === s.id, (el) => el.opacity(0.4))
      .tooltip(s.folder || s.name)
      .on_mouse_down('left', () => this.grab(s.id, group))
      .on_mouse_move((e, cx) => this.over(s.id, group, ids, e, cx))
      .on_click((e, cx) => {
        if (!this.clicked()) return
        if (e.click_count === 2) return run('space.rename', { id: s.id })
        // The shown space folds and unfolds; another is shown first.
        if (s.active) return this.fold(s.id, !folded, cx)
        if (folded) this.fold(s.id, false, cx)
        showMain()
        run('space.select', { id: s.id })
      })
      .on_mouse_down('right', () => spaceMenu(s.id))
      .child(h_flex().id(`sp-fold-${s.id}`).size(18).flex_none().items_center().justify_center().rounded(4)
        .text_color(t.dim).hover((st) => st.text_color(t.foreground).bg(t.raised))
        .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.fold(s.id, !folded, cx) })
        .child(icon(folded ? 'chevron' : 'chevron-down', 10)))
      .child(spaceMark(s, 16))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().text_color(s.active ? t.foreground : t.fg2).child(s.name))
      .when(Boolean(machine), (el) => el.child(machineTag(t, machine)))
      .when(Boolean(branch), (el) => el.child(div().max_w(96).truncate().font_family(MONO).text_size(10.5).text_color(t.dim).child(branch)))
      // Folded, a space still says that something in it waits for you.
      .when(folded && waiting > 0, (el) => el.child(wordBadge(t, 'putusan')))
      .child(div().flex_none().font_family(MONO).text_size(10.5).text_color(t.dim).child(String(count)))
  }

  agentRow(t, a, { selected, now, lines = [] }) {
    const ctx = contextOf(a)
    const pct = ctx ? Math.min(100, (ctx.used / ctx.window) * 100) : null
    const title = agentTitle(a)
    return h_flex().id(`agent-${a.address}`).relative().mx(6).pr(8).py(6).gap(9).items_start().rounded(7).flex_none()
      .pl(26 + 16 * lines.length)
      .bg(selected ? t.selected : '#00000000').hover((s) => s.bg(selected ? t.selected : t.hover)).cursor_pointer()
      .tooltip(`${title}\n${a.cwd ?? ''}\n${a.address}`)
      .on_click((_e, cx) => { if (!this.clicked()) return; pickAgent(a); cx.notify() })
      .when(Boolean(a.pane), (el) => el.on_mouse_down('right', (_e, cx) => {
        cx.stop_propagation()
        openAgentMenu({ name: title, tab: a.tab, pane: a.pane, alone: !a.pane_name && panes().filter((p) => p.tab === a.tab).length === 1, busy: ['kerja', 'putusan'].includes(wordOf(a, items(), Date.now())) })
      }))
      .when(selected, (el) => el.child(div().absolute().left(-6).top(6).bottom(6).w(2).rounded(2).bg(t.accent)))
      .children(lines.map((l, i) => div().absolute().top(-2).left(33 + 16 * i).w(9).h(l === '│' ? 46 : 20)
        .when(Boolean(l), (el) => el.border_l(1).border_color(t.line2))
        .when(l === '└' || l === '├', (el) => el.border_b(1).rounded_bl(5))))
      .child(tile(t, programForAgent(a), 18))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(a.status === 'idle' && !selected ? t.fg2 : t.foreground).child(title))
          .child(wordBadge(t, wordOf(a, items(), now))))
        .child(h_flex().gap(8).items_center().font_family(MONO).text_size(11).text_color(t.dim)
          .child(div().flex_1().min_w(0).truncate().child(shortPath(a.cwd, home(), Boolean(a.machine))))
          .when(pct !== null, (el) => el.child(div().id(`ctx-${a.address}`).w(38).h(3).flex_none().rounded(2).bg(t.line2).overflow_hidden()
            .tooltip(tr('context {pct}%', { pct: Math.round(pct) }))
            .child(div().h_full().w(`${pct}%`).rounded(2).bg(pct > 75 ? t.warn : t.muted))))
          .when(Boolean(a.since), (el) => el.child(div().flex_none().child(agentElapsed(a, now))))))
  }

  /** A tab with no agent in it: its shell or panel, still one click away. */
  tabRow(t, s, tab, pane) {
    const prog = pane?.terminal ? programFor(s.machine ?? null, pane.program, pane.app) : null
    const name = tab.named ? tab.name : (prog && !prog.shell ? prog.name : pane?.mod ? pane.title : 'Terminal')
    const on = s.active && tab.active
    return h_flex().id(`tree-tab-${tab.id}`).relative().h(28).mx(6).pl(26).pr(8).gap(9).flex_none().items_center().rounded(7).cursor_pointer()
      .bg(on ? t.selected : '#00000000').hover((st) => st.bg(on ? t.selected : t.hover))
      .tooltip(pane?.cwd ?? name)
      .on_click(() => { if (!this.clicked()) return; showMain(); if (pane) run('pane.focus', { pane: pane.pane }) })
      .on_mouse_down('right', (_e, cx) => { cx.stop_propagation(); openAgentMenu({ name, tab: tab.id, alone: true, agent: false }) })
      .when(on, (el) => el.child(div().absolute().left(-6).top(5).bottom(5).w(2).rounded(2).bg(t.accent)))
      .child(h_flex().size(18).flex_none().items_center().justify_center().text_color(t.dim).child(icon(pane?.mod ? 'file' : 'terminal', 13)))
      .child(div().flex_none().max_w(160).truncate().text_size(12.5).text_color(on ? t.foreground : t.fg2).child(name))
      .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(11).text_color(t.dim).child(shortPath(pane?.cwd, home(), Boolean(s.machine), 32)))
  }

  /** A tab's rows as one piece to drag: its agents with their helpers, or its shell. */
  tabUnit(s, id, ids, rows) {
    return v_flex().id(`tree-unit-${id}`).flex_none()
      .when(this.drag?.started && this.drag.id === id, (el) => el.opacity(0.4))
      .on_mouse_down('left', () => this.grab(id, s.id, s.id))
      .on_mouse_move((e, cx) => this.over(id, s.id, ids, e, cx))
      .children(rows)
  }

  machineRow(t, m, cx) {
    const online = machineOnline(m)
    return h_flex().id(`sp-m-${m}`).h(28).mx(6).pl(8).pr(4).gap(8).flex_none().items_center().rounded(6)
      .font_family(MONO).text_size(11).text_color(t.muted)
      .on_mouse_down('right', () => machineMenu())
      .child(icon(osKind(this.osOf(m, cx)), 12))
      .child(div().flex_1().min_w(0).truncate().child(m))
      .when(!online, (el) => el.child(div().flex_none().text_color(t.warn).child('offline')))
      .child(online
        ? iconButton(t, `sp-new-${m}`, 'plus', tr('New space on {machine}', { machine: m }), () => run('space.new', { machine: m }), { size: 22, glyph: 12 })
        : iconButton(t, `sp-fix-${m}`, 'settings', tr('Reconnect {machine}', { machine: m }), () => run('app.settings', { section: 'machines' }), { size: 22, glyph: 12 }))
  }

  render(cx) {
    const t = palette()
    const now = Date.now()
    const all = spaces()
    const every = agentList()
    const paneList = panes()
    const kids = groupHelpers(every)
    const known = new Set(every.map((a) => a.address))
    // A plain terminal on show is its own row's: no agent is marked then.
    const sel = shownAgent() ? selectedAgent() : null
    const d = this.drag
    const hosts = [...new Set([null, ...machines().map((m) => m.name), ...all.map((s) => s.machine ?? null)])]
    const order = []
    const body = []

    const helpers = (a, lead, depth) => {
      const hs = kids.get(a.address) ?? []
      return hs.flatMap((h, i) => {
        const last = i === hs.length - 1
        order.push(h.address)
        return [
          this.agentRow(t, h, { selected: h.address === sel, now, lines: [...lead, last ? '└' : '├'] }),
          ...(depth < 4 ? helpers(h, [...lead, last ? '' : '│'], depth + 1) : []),
        ]
      })
    }
    const blockedUnder = (a, depth = 0) => (wordOf(a, items(), now) === 'putusan' ? 1 : 0)
      + (depth < 5 ? (kids.get(a.address) ?? []).reduce((n, h) => n + blockedUnder(h, depth + 1), 0) : 0)

    for (const m of hosts) {
      const ids = all.filter((s) => (s.machine ?? null) === m).map((s) => s.id)
      if (m && (!machineOnline(m) || !ids.length)) body.push(this.machineRow(t, m, cx))
      const shownIds = d?.group === `machine:${m ?? ''}` && d.order ? d.order : ids
      for (const s of shownIds.map((id) => all.find((x) => x.id === id)).filter(Boolean)) {
        // A helper whose parent is gone, or one kept in a tab of its own elsewhere, still belongs under its parent if that lives.
        const mine = every.filter((a) => a.space === s.id && !(a.parent && known.has(a.parent)))
        const folded = Boolean(this.folded[s.id])
        body.push(this.spaceRow(t, s, ids, { count: mine.length, waiting: mine.reduce((n, a) => n + blockedUnder(a), 0), folded }))
        // A tab with only a helper in it has no place of its own: the helper is under its parent.
        const tabs = s.tabs.filter((tab) => mine.some((a) => a.tab === tab.id) || !every.some((a) => a.tab === tab.id))
        const tabIds = tabs.map((tab) => tab.id)
        const placed = d?.group === s.id && d.order ? d.order.map((id) => tabs.find((x) => x.id === id)).filter(Boolean) : tabs
        for (const tab of placed) {
          const here = mine.filter((a) => a.tab === tab.id)
          if (folded) { order.push(...here.map((a) => a.address)); continue }
          const rows = here.flatMap((a) => {
            order.push(a.address)
            return [this.agentRow(t, a, { selected: a.address === sel, now }), ...helpers(a, [], 0)]
          })
          if (!here.length) {
            const inTab = paneList.filter((p) => p.tab === tab.id)
            rows.push(this.tabRow(t, s, tab, inTab.find((p) => p.focused) ?? inTab[0]))
          }
          body.push(this.tabUnit(s, tab.id, tabIds, rows))
        }
        if (!folded) body.push(div().h(6).flex_none())
      }
    }
    if (!checking()) setAgentOrder(order)

    return v_flex().id('deck-spaces').size_full().min_h(0).bg(t.chrome).text_color(t.foreground)
      .on_window_mouse_move((e, cx) => this.moved(e, cx))
      .on_window_mouse_up('left', (_e, cx) => this.drop(cx))
      .child(h_flex().h(40).flex_none().pl(14).pr(8).gap(8).items_center().border_b(1).border_color(t.border)
        .child(label(t, 'Space'))
        .child(label(t, String(all.length), undefined, t.dim))
        .child(div().flex_1())
        .child(iconButton(t, 'sp-new', 'plus', tr('New space'), () => run('space.new', { machine: '' }), { size: 24, glyph: 14 }))
        .child(iconButton(t, 'sp-hide', 'panel-left', tr('Hide sidebar'), () => toggle('deck-left'), { on: true })))
      .child(v_flex().id('spaces-scroll').flex_1().min_h(0).py(6).overflow_y_scrollbar().children(body))
  }
}
