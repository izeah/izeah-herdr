// The top strip: the agent on show with its status and next step, a new one, and the pages' menu.
import { div } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { spaces, panes, machines, shared, run, openOverlay, nextCommand, checking, window, home, notify, settings } from 'herdr'
import { palette, MONO, icon, tile, programForAgent, wordBadge, spinner, lightsRoom, windowButtons, tr } from './ui.js'
import { PANELS, activePanel, here, needsLayoutAccentSync, shown, showMain, showPanel, syncLayoutAccent, toggle, togglePanel } from './nav.js'
import { pageMenu } from './rtabs.js'
import { newMenuSpec } from './newmenu.js'
import { openAgentMenu } from './menu.js'
import { openBrowserTab } from './browser.js'
import { reconcileNewTabs } from './lib/order.js'
import { shortPath } from './lib/format.js'
import { agentTitle } from './lib/board.js'
import { wordOf, nextStep, LIVE } from './lib/work.js'
import { openNewItem } from './inbox.js'
import { follow, unfollow, tick, items, workers, attention, hub } from './hub.js'
import { openNewTask, quotaMini } from './work.js'
import { shownAgent, usageEntry } from './data.js'

// Strong colors per sheet-side swatch, readable under a white letter.
const STRONG = { ansi6: '#1b8a7e', ansi3: '#c8653a', ansi4: '#3f74d9', ansi5: '#7461e0', ansi2: '#2f8f55', ansi1: '#c24f84' }
const ORDER = Object.values(STRONG)

export function spaceColor(space) {
  const pick = shared('space.colors')?.[space.id]
  if (typeof pick === 'string' && /^#[0-9a-f]{6}$/i.test(pick)) return pick
  if (STRONG[pick]) return STRONG[pick]
  let h = 0
  for (const ch of space.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return ORDER[h % ORDER.length]
}

export function spaceMark(space, size = 16) {
  return h_flex().size(size).flex_none().items_center().justify_center().rounded(4).bg(spaceColor(space))
    .font_family(MONO).text_size(size * 0.62).font_bold().text_color('#ffffff')
    .child(([...(space.name ?? '?')][0] ?? '?').toUpperCase())
}

export class Tabs {
  constructor(cx) {
    this.syncingAccent = false
    this.tabOrder = checking() ? null : reconcileNewTabs(null, spaces(), machines()).state
    this.pendingTabMoves = []
    // This strip is always on show, so it also sends queued prompts.
    follow(cx, this)
    tick(cx)
    this.flushingTabMoves = false
    this.lastTab = null
    this.said = null
    if (checking()) return
    // Keep layout-level colors (cursor, selection, dividers, focus border) aligned with saved accent after reloads/reinstalls.
    cx.spawn(async () => syncLayoutAccent())
    cx.timer.every(3000, (cx) => this.listen(cx))
    // Palette entries and key bindings ("deck:files") arrive here: this strip is always shown.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand()
        if (PANELS.some((p) => p.id === c)) togglePanel(c)
        else if (c === 'browser') openBrowserTab()
        else if (c === 'left') toggle('deck-left')
        else if (c === 'right') { if (activePanel()) showMain(); else showPanel(this.lastPage ?? 'inbox') }
        else if (c === 'inbox-new') openNewItem()
        else if (c === 'task-new') openNewTask()
        cx.notify()
      }
    })
  }

  close() { unfollow(this) }

  /** Defers layout accent/appearance sync out of render() when Herdr switches between dark and light themes. */
  scheduleSyncAccent(cx) {
    if (this.syncingAccent) return
    this.syncingAccent = true
    cx.spawn(async () => {
      this.syncingAccent = false
      syncLayoutAccent()
    })
  }

  /** Defers moving newly created tabs to the end of their space out of render(). */
  scheduleTabMoves(moves, cx) {
    if (!moves.length) return
    this.pendingTabMoves.push(...moves)
    if (this.flushingTabMoves) return
    this.flushingTabMoves = true
    cx.spawn(async () => {
      this.flushingTabMoves = false
      const batch = this.pendingTabMoves.splice(0)
      const bySpace = new Map(spaces().map((s) => [s.id, s]))
      const countBySpace = new Map()
      for (const m of batch) countBySpace.set(m.spaceId, (countBySpace.get(m.spaceId) ?? 0) + 1)
      for (const m of batch) {
        const tabs = bySpace.get(m.spaceId)?.tabs
        if (!tabs?.length || !tabs.some((tb) => tb.id === m.id)) continue
        if (countBySpace.get(m.spaceId) === 1 && tabs[tabs.length - 1]?.id === m.id) continue
        run('tab.move', { id: m.id, index: tabs.length })
      }
    })
  }

  /** Reads the shown agent's last message, for its next step. */
  listen(cx) {
    if (window()?.visible === false || this.listening) return
    const a = shownAgent()
    const file = a && !a.machine && a.kind === 'claude' && usageEntry(a)?.file
    if (!file) { this.said = null; return cx.notify() }
    // Between turns nothing new is said.
    const key = `${file}|${a.status}|${a.turn}`
    if (a.status !== 'working' && this.said?.key === key) return
    this.listening = true
    cx.spawn(async (cx) => {
      try {
        const rows = JSON.parse(await hub('obrolan', file))
        const last = rows[rows.length - 1]
        // Large tool results can fill the part of the log that is read: the last message known stays.
        const text = last ? (last.who === 'assistant' ? last.text : '') : this.said?.terminal === a.address ? this.said.text : ''
        this.said = { key, terminal: a.address, text }
      } catch { /* the last one stays */ } finally { this.listening = false }
      cx.notify()
    })
  }

  /** The one tab on show: its name, status and next step. The others are in the left list. */
  tab(t, tab) {
    const a = shownAgent(tab)
    const mine = panes().filter((p) => p.tab === tab.id)
    const pane = mine.find((p) => p.focused) ?? mine[0]
    const now = Date.now()
    const word = a ? wordOf(a, items(), now) : null
    const w = a && workers().find((x) => x.terminal === a.address && LIVE.includes(x.status))
    const next = a && nextStep({ word, worker: w, said: this.said?.terminal === a.address ? this.said.text : '',
      item: word === 'putusan' ? attention().find((i) => i.terminal === a.address) : null })
    const name = a ? agentTitle(a) : tab.named ? tab.name : pane?.mod ? pane.title ?? tab.name : pane?.program?.name ?? 'Terminal'
    return h_flex().id(`tab-${tab.id}`).relative().h_full().flex_1().min_w(0).px(14).gap(10).items_center().bg(t.canvas).cursor_pointer()
      .tooltip([name, next && `→ ${next}`].filter(Boolean).join('\n'))
      .on_mouse_down('left', (e, cx) => { cx.stop_propagation(); if (e.click_count === 2) run('tab.rename', { id: tab.id }) })
      .on_click(() => showMain())
      .on_mouse_down('right', (_e, cx) => {
        cx.stop_propagation()
        openAgentMenu({ name, tab: tab.id, pane: a?.pane ?? pane?.pane, alone: mine.length <= 1 && !a?.pane_name, busy: ['kerja', 'putusan'].includes(word), agent: Boolean(a) })
      })
      .child(div().absolute().top(0).left(0).right(0).h(2).bg(t.accent))
      .child(a ? tile(t, programForAgent(a), 16) : icon(pane?.mod ? 'file' : 'terminal', 13).text_color(t.muted))
      .child(div().flex_none().max_w(260).truncate().text_size(12.5).font_medium().text_color(t.foreground).child(name))
      .when(Boolean(word), (el) => el.child(wordBadge(t, word)))
      .when(mine.length > 1, (el) => el.child(div().flex_none().font_family(MONO).text_size(10.5).text_color(t.dim).child(`${mine.length} pane`)))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(word === 'putusan' ? t.fg2 : t.muted).child(next ? `→ ${next}` : ''))
      .when(word === 'kerja', (el) => el.child(div().flex_none().child(spinner(t, 14))))
  }

  render(cx) {
    const t = palette()
    if (!checking() && needsLayoutAccentSync()) {
      this.scheduleSyncAccent(cx)
    }
    const allSpaces = spaces()
    if (!checking()) {
      const reconciled = reconcileNewTabs(this.tabOrder, allSpaces, machines())
      this.tabOrder = reconciled.state
      if (reconciled.moves.length) this.scheduleTabMoves(reconciled.moves, cx)
    }
    const space = allSpaces.find((s) => s.active)
    const tab = space?.tabs.find((x) => x.active) ?? null
    const page = activePanel()
    if (page) this.lastPage = page
    // Another tab came to the front (a shortcut, a file opened in a tab): it shouldn't stay hidden under a page.
    if (!checking() && tab && tab.id !== this.lastTab) {
      if (this.lastTab && page) cx.spawn(async () => showMain())
      this.lastTab = tab.id
    }
    const stop = (_e, cx) => cx.stop_propagation()
    // The folder the focused terminal's program is in now.
    const where = here()
    const pwd = (tab && shownAgent(tab)?.cwd) ?? where.cwd
    const showLeft = !shown('deck-left')
    const width = this.width ?? 1500
    return h_flex().id('deck-tabs').size_full().items_center().bg(t.chrome).border_b(1).border_color(t.border).overflow_hidden()
      .on_size_change((size, cx) => { this.width = size.width / (settings().zoom ?? 1); cx.notify() })
      .when(showLeft, (el) => el.pl(lightsRoom()).child(h_flex().id('tabs-show-left').h_full().px(14).flex_none().items_center().border_r(1).border_color(t.border)
        .text_color(t.accent).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(tr('Show sidebar')).on_mouse_down('left', stop).on_click(() => toggle('deck-left'))
        .child(icon('panel-left', 13))))
      .child(tab ? this.tab(t, tab) : div().flex_1())
      .child(h_flex().id('tab-new').h_full().px(12).flex_none().items_center().border_l(1).border_color(t.border)
        .text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip('Agent atau terminal baru, muncul di panel kiri')
        .on_mouse_down('left', stop)
        .on_click(() => openOverlay(newMenuSpec()))
        .child(icon('plus', 13)))
      .when(Boolean(pwd) && width >= 1100, (el) => el.child(h_flex().id('tabs-pwd').h_full().px(10).gap(7).flex_none().max_w(230).items_center()
        .font_family(MONO).text_size(11.5).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .tooltip(`${where.on ? `${where.on}: ` : ''}${pwd}\nKlik untuk menyalin`)
        .on_mouse_down('left', stop)
        .on_click((_e, cx) => { cx.write_to_clipboard(pwd); notify({ title: 'Path disalin', body: pwd, level: 'success' }) })
        .child(icon('folder', 13).text_color(t.dim))
        .child(div().min_w(0).truncate().child(shortPath(pwd, home(), Boolean(where.on), 28)))))
      .when(width >= 900, (el) => el.children([quotaMini(t)].filter(Boolean).map((q) => h_flex().h_full().px(10).flex_none().items_center().child(q))))
      .child(pageMenu(width < 1300))
      .when(Boolean(window()?.buttons), (el) => el.child(windowButtons(t)))
  }
}
