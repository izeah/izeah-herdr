// The left column's head and footer: Herdr's icon and search, the app's settings and the deck's own.
// The list between them is tree.js.
import { div, svg } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { run, openOverlay, updates, keys, window } from 'herdr'
import { palette, MONO, icon, iconButton, lightsRoom, tr } from './ui.js'
import { deckSettingsSpec } from './settings.js'

function shortcut(binding, mac) {
  if (!binding) return null
  const first = binding.split(/\s+/)[0]
  const parts = first.split('-')
  const key = parts.pop()
  const mods = { cmd: '⌘', super: '⌘', secondary: mac ? '⌘' : 'Ctrl+', ctrl: mac ? '⌃' : 'Ctrl+', alt: mac ? '⌥' : 'Alt+', shift: mac ? '⇧' : 'Shift+' }
  return parts.map((m) => mods[m.toLowerCase()] ?? m).join('') + key.toUpperCase()
}

// The deck's four panels as a 2×2 grid: left, top, accent pulse period (out of phase, like status lights).
const MARK_CELLS = [[4, 4, 1300], [14, 4, 1700], [4, 14, 2100], [14, 14, 2600]]

/** Herdr emblem: a 2×2 panel grid whose cells breathe in the accent out of phase, with a > prompt in the first. */
function herdrMark(t) {
  const cell = ([left, top, period]) => div().absolute().top(top).left(left).size(8).rounded(2)
    .border_1().border_color(t.markCellBorder).bg(t.markCellBg)
    .child(div().absolute().inset_0().rounded(2).bg(t.accent + 'd9').loop('opacity', { from: 0.2, to: 1, period }))
  return div().id('head-mark').size(28).flex_none().rounded(8).border_1().border_color(t.accent + (t.light ? '59' : '4d'))
    .bg(t.markBg).overflow_hidden().tooltip('Herdr')
    .child(div().relative().size_full()
      .children(MARK_CELLS.map(cell))
      .child(svg('mods/deck-live/icons/mark-prompt.svg').absolute().top(4).left(4).size(8).text_color(t.markPrompt)))
}

/** Top of the left column: Herdr's emblem and the search box (the command palette). */
export class Head {
  render() {
    const t = palette()
    const hint = shortcut(keys().find((k) => k.action === 'app.palette')?.keys, window()?.platform === 'macos')
    return h_flex().id('deck-head').size_full().pl(lightsRoom() || 10).pr(8).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(herdrMark(t))
      .child(h_flex().id('head-search').flex_1().min_w(0).h(28).px(8).gap(6).items_center().rounded(6).border_1().border_color(t.line2).bg(t.panel2)
        .text_size(12).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .tooltip(tr('Command palette'))
        .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
        .on_click(() => run('app.palette'))
        .child(icon('search', 13))
        .child(div().flex_1().min_w(0).truncate().child(tr('Search')))
        .when(Boolean(hint), (el) => el.child(div().px(5).py(3).flex_none().rounded(4).border_1().border_color(t.line2).bg(t.panel2)
          .font_family(MONO).text_size(10.5).font_medium().text_color(t.muted).child(hint))))
  }
}

/** Bottom of the left column: Herdr's Settings, and the deck's own. */
export class Foot {
  render() {
    const t = palette()
    const ready = Boolean(updates().app.ready)
    return h_flex().id('deck-foot').size_full().pl(8).pr(8).gap(6).items_center().bg(t.chrome).border_t(1).border_color(t.border)
      .child(div().relative()
        .child(iconButton(t, 'foot-settings', 'settings', ready ? tr('Settings · an update is ready') : tr('Settings'), () => run('app.settings'), { size: 28, glyph: 15 }))
        .when(ready, (el) => el.child(div().absolute().top(4).right(4).size(5).rounded_full().bg(t.accent))))
      .child(iconButton(t, 'foot-deck', 'sliders', tr('Deck settings'), () => openOverlay(deckSettingsSpec()), { size: 28, glyph: 15 }))
  }
}
