// Moving between the deck's parts: layout nodes, the panel's pages, and hand-offs between parts.
import { layout, run, setShared, shared, focused, panes, agents, spaces, theme, settings } from 'herdr'
import { ACCENT_KEY, isLightTheme, layoutMatchesAccent, withLayoutAccent } from './lib/theme.js'

// Every page opens in the main pane, over the terminals. Those without a menu item open by shortcut.
export const PANELS = [
  { id: 'inbox', node: 'deck-inbox', icon: 'inbox', name: 'Inbox' },
  { id: 'files', node: 'deck-files', icon: 'folder', name: 'Files' },
  { id: 'worker', node: 'deck-worker', icon: 'cpu', name: 'Worker' },
  { id: 'kanban', node: 'deck-kanban', icon: 'board', name: 'Kanban' },
  { id: 'changes', node: 'deck-changes', icon: 'diff', name: 'Changes' },
  { id: 'pr', node: 'deck-pr', icon: 'pull', name: 'PR' },
  { id: 'ringkasan', node: 'deck-ringkasan', icon: 'chart', name: 'Ringkasan' },
  { id: 'git', node: 'deck-git', hidden: true },
  { id: 'agent', node: 'deck-agent', hidden: true },
]

export function findNode(node, id) {
  if (!node || typeof node !== 'object') return null
  if (node.id === id) return node
  for (const child of node.children ?? []) {
    const hit = findNode(child, id)
    if (hit) return hit
  }
  return null
}

export const shown = (id) => {
  const n = findNode(layout(), id)
  return Boolean(n) && !n.hidden
}

/** The page on show in the main pane, or null when it shows the terminals. */
export function activePanel() {
  const stage = findNode(layout(), 'deck-stage')
  if (stage?.active !== 'deck-panel') return null
  const node = findNode(stage, 'deck-panel')?.active
  return PANELS.find((p) => p.node === node)?.id ?? null
}

export function showPanel(id) {
  const p = PANELS.find((x) => x.id === id)
  if (!p) return
  run('layout.select', { stack: 'deck-panel', child: p.node })
  run('layout.select', { stack: 'deck-stage', child: 'deck-panel' })
}

/** Back to the terminals, with the keyboard in the one that had it. */
export function showMain() {
  if (activePanel() === null) return
  run('layout.select', { stack: 'deck-stage', child: 'main' })
  const tab = spaces().find((s) => s.active)?.tabs.find((x) => x.active)
  const mine = panes().filter((p) => p.tab === tab?.id)
  const pane = mine.find((p) => p.focused) ?? mine[0]
  if (pane) run('pane.focus', { pane: pane.pane })
}

/** A menu item shows its page, and hides it again. */
export const togglePanel = (id) => (activePanel() === id ? showMain() : showPanel(id))

export const toggle = (id) => run('layout.toggle', { id })

/** Whether a page covers the terminals. */
export const boardActive = () => activePanel() !== null

/** Focuses a tab in the active space, leaving the Agent board when it is on show. */
export function selectTab(id) {
  showMain()
  run('tab.select', { id })
}

/** Whether the shown layout's colors or focus border need syncing to the active accent and appearance. */
export function needsLayoutAccentSync(id = shared(ACCENT_KEY)) {
  const tree = layout()
  return Boolean(tree) && !layoutMatchesAccent(tree, id, isLightTheme(theme(), settings()))
}

/** Syncs layout colors (accent, cursor, selection) and pane focus border to the active accent and appearance when out of sync. */
export function syncLayoutAccent(id = shared(ACCENT_KEY)) {
  const tree = layout()
  const light = isLightTheme(theme(), settings())
  if (!tree || layoutMatchesAccent(tree, id, light)) return
  const next = withLayoutAccent(tree, id, light)
  if (next) run('layout.set', { layout: next })
}

/** Persists the picked Deck accent and syncs layout colors (cursor, selection, dividers) and pane focus border. */
export function pickAccent(id) {
  setShared(ACCENT_KEY, id)
  syncLayoutAccent(id)
}

/**
 * The agents column's selection: the focused pane's agent, so it follows tabs and panes. A pick in
 * the list wins only for an agent without a pane of its own (a helper, shown by peeking).
 */
export function selectedAgent() {
  const list = agents()
  const f = focused()
  const onFocus = list.find((a) => a.focused || (f?.pane && a.pane === f.pane))
  const picked = list.find((a) => a.address === shared('deck.agent'))
  if (picked && (!picked.pane || !onFocus)) return picked.address
  return onFocus?.address ?? picked?.address ?? list[0]?.address ?? null
}

export function pickAgent(a) {
  setShared('deck.agent', a.address)
  showMain()
  if (a.pane) run('pane.focus', { pane: a.pane })
  else run('terminal.peek', { terminal: a.address })
}

/** Where the focused terminal is: its space, machine and folder. */
export function here() {
  const f = focused()
  const space = spaces().find((s) => s.active) ?? (f?.space ? spaces().find((s) => s.id === f.space) : null)
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null
  return { space: space?.id ?? f?.space ?? null, on: space?.machine ?? null, cwd: pane?.cwd || f?.cwd || space?.folder || null }
}

/** The folder picked in Files for a space, or null: the terminal's folder. Git always shows the terminal's. */
export const pickedRoot = (space) => (space && shared('deck.files.roots')?.[space]) || null

export function pickRoot(space, path) {
  if (!space) return
  const roots = { ...(shared('deck.files.roots') ?? {}) }
  if (path) roots[space] = path
  else delete roots[space]
  setShared('deck.files.roots', roots)
}

/** Ask the Files page to show a file (absolute, on that machine). */
export function requestFile(path, on) {
  setShared('deck.files.request', { path, on: on ?? null, at: Date.now() })
  showPanel('files')
}

/** Types text at the focused terminal's prompt without pressing Enter (through the clipboard). */
export function insertIntoTerminal(cx, text) {
  showMain()
  cx.write_to_clipboard(text)
  const pane = focused()?.pane ?? panes().find((p) => p.focused)?.pane
  if (pane) run('pane.focus', { pane })
  run('terminal.paste')
}
