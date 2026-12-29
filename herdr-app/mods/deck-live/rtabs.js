// The pages' menu, at the right of the top strip: a click shows a page in the main pane, another hides it.
import { div } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { palette, MONO, icon } from './ui.js'
import { PANELS, activePanel, togglePanel } from './nav.js'
import { attention, pulls } from './hub.js'

const count = {
  inbox: () => attention().length,
  pr: () => pulls()?.prs?.filter((p) => !p.isDraft).length ?? 0,
}

/** tight: icons only, their names in the tooltip. */
export function pageMenu(tight) {
  const t = palette()
  const on = activePanel()
  return h_flex().h_full().flex_none().border_l(1).border_color(t.border).children(PANELS.filter((p) => !p.hidden).map((p) => {
    const n = count[p.id]?.() ?? 0
    return h_flex().id(`page-${p.id}`).relative().h_full().px(tight ? 10 : 9).gap(6).flex_none().items_center().border_r(1).border_color(t.border)
      .font_family(MONO).text_size(11).font_medium().text_color(on === p.id ? t.foreground : t.muted).bg(on === p.id ? t.canvas : '#00000000')
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(on === p.id ? `Tutup ${p.name}` : p.name)
      .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { togglePanel(p.id); cx.notify() })
      .child(div().text_color(on === p.id ? t.accent : t.muted).child(icon(p.icon, 14)))
      .when(!tight, (el) => el.child(p.name.toUpperCase()))
      .when(n > 0, (el) => el.child(h_flex().h(16).min_w(16).px(4).items_center().justify_center().rounded_full().text_size(10).font_semibold()
        .bg(p.id === 'inbox' ? t.blocked : t.line2).text_color(p.id === 'inbox' ? t.dangerFg : t.foreground).child(String(n))))
      .when(on === p.id, (el) => el.child(div().absolute().bottom(0).left(0).right(0).h(2).bg(t.accent)))
  }))
}
