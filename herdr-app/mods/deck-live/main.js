// Deck: spaces and agents on the left; in the main pane one agent's terminal, or a page over it. One mod for every part but Git (the deck-git mod); the layout
// says which part each block shows.
import { View, div } from 'gpui-kit'
import { props, settings, checking } from 'herdr'
import { activePanel, showMain } from './nav.js'
import { Tree } from './tree.js'
import { Tabs } from './tabs.js'
import { PaneHead } from './pane.js'
import { Files } from './files.js'
import { Agent } from './agent.js'
import { Menu } from './menu.js'
import { Head, Foot } from './side.js'
import { FileTab } from './preview.js'
import { DeckSettings } from './settings.js'
import { NewMenu } from './newmenu.js'
import { BrowserTab } from './browser.js'
import { ConfirmDialog } from './confirm.js'
import { Inbox, NewItem } from './inbox.js'
import { WorkerPage, Kanban, WorkCard, NewTask } from './work.js'
import { Changes } from './changes.js'
import { Pulls } from './pulls.js'
import { Summary } from './summary.js'

// `browser` keeps tabs opened before the browser became the deck-browser mod; new ones open there.
const PARTS = {
  head: Head, spaces: Tree, foot: Foot, tabs: Tabs, pane: PaneHead, files: Files, agent: Agent,
  file: FileTab, settings: DeckSettings, newmenu: NewMenu, browser: BrowserTab, confirm: ConfirmDialog,
  inbox: Inbox, newitem: NewItem,
  worker: WorkerPage, kanban: Kanban, changes: Changes, pulls: Pulls, summary: Summary, card: WorkCard, newtask: NewTask,
}

export default class Deck extends View {
  init(_props, cx) {
    const p = props() ?? {}
    const Part = p.menu ? Menu : PARTS[p.part]
    this.part = Part ? new Part(cx, p) : null
    // The Git page is another mod's: the strip above keeps the keyboard for it.
    this.page = p.page ?? (p.part === 'tabs' ? 'git' : null)
    if (!this.page) return
    this.focus = cx.focus_handle()
    if (checking()) return
    // A page that opens takes the keyboard: what you type must not reach the terminal under it. Focus asked
    // for while drawing is lost, and a hidden page isn't drawn, so this is watched from here.
    cx.timer.every(200, () => {
      const on = activePanel() === this.page
      if (on && !this.on) this.focus.focus()
      this.on = on
    })
  }

  render(cx) {
    if (!this.part) return div()
    if (!this.page) return this.part.render(cx)
    return div().size_full().track_focus(this.focus)
      .on_key_down((e, cx) => { if (e.key === 'escape' && !this.part.escape?.(cx)) showMain() })
      .on_size_change((size, cx) => {
        const full = size.width / (settings().zoom ?? 1) >= 860
        if (full !== this.part.full) { this.part.full = full; cx.notify() }
      })
      .child(this.part.render(cx))
  }

  async close(cx) {
    await this.part?.close?.(cx)
  }
}
