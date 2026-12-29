// Pure helpers for Changes and pull requests: no Herdr or GPUI imports, so tests run them under Node.
export const ST = { A: 'baru', M: 'berubah', D: 'dihapus', R: 'ganti nama', C: 'salinan', T: 'ganti tipe', U: 'konflik' }
export const SINCE = { worker: 'sejak worker mulai', commit: 'sejak commit terakhir', sesi: 'dari log sesi Claude' }

/** "src/lib/a.js" → ["src/lib/", "a.js"] */
export function splitPath(p) {
  const i = p.lastIndexOf('/') + 1
  return [p.slice(0, i), p.slice(i)]
}

/** The same file as before, or null when it is no longer in the list. */
export const findFile = (folders, sel) => {
  const folder = sel && folders.find((f) => f.root === sel.root && f.kind === sel.kind && f.log === sel.log)
  const file = folder?.files.find((f) => f.path === sel.path)
  return file ? { folder, file } : null
}

/** What makes a file's diff out of date. */
export const version = ({ folder, file }) => JSON.stringify([folder.base, file.st, file.from, file.at, file.add, file.del])

/** CI in one word; no checks at all is not the same as passing. */
export function ciWord(checks) {
  if (!checks?.length) return { word: 'Tidak ada CI', state: 'dilewati' }
  const n = (s) => checks.filter((c) => c.state === s).length
  if (n('gagal')) return { word: `${n('gagal')} CI gagal`, state: 'gagal' }
  if (n('jalan')) return { word: `${n('jalan')} CI masih jalan`, state: 'jalan' }
  return n('lolos') ? { word: 'CI lolos', state: 'lolos' } : { word: 'CI dilewati', state: 'dilewati' }
}

export const DECISION = { APPROVED: 'Disetujui', CHANGES_REQUESTED: 'Minta revisi', REVIEW_REQUIRED: 'Perlu review' }
/** "https://github.com/o/r/pull/7" → "o/r" */
export const repoOf = (url) => String(url).split('/').slice(3, 5).join('/')

/** A GitHub text without the HTML the reader can't draw; code stays as written. */
export const tidy = (md) => md.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((x, i) => (i % 2 ? x : x
  .replace(/<!--[\s\S]*?-->|<picture[\s\S]*?<\/picture>|<img\b[^>]*>/gi, '').replace(/<\/?(details|summary|strong|sub|sup|br|p|div|a)\b[^>]*>/gi, ''))).join('')
