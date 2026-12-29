// Pure helpers for Ringkasan: no Herdr or GPUI imports, so tests run them under Node.
export const RANGES = [{ value: 'hari', label: 'Hari ini' }, { value: 'minggu', label: '7 hari' }, { value: 'bulan', label: '30 hari' }]
export const sum = (list) => list.reduce((n, x) => n + x, 0)

/** The axis's top: a clean number at or over every value; whole numbers for counts. */
export function top(max, whole = false) {
  if (!(max > 0)) return 1
  const e = 10 ** Math.floor(Math.log10(max))
  const got = [1, 2, 4, 6, 8, 10].map((x) => x * e).find((x) => x >= max - 1e-9)
  return whole ? Math.max(1, Math.ceil(got)) : Number(got.toPrecision(2))
}

const DAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
const parts = (key) => { const [d, h] = key.split(' '); const [y, m, n] = d.split('-').map(Number); return { h, n, month: MONTHS[m - 1], day: DAYS[new Date(y, m - 1, n).getDay()] } }

/** A bucket's full name: "14.00-14.59" or "Sel, 29 Des". */
export function long(key) {
  const p = parts(key)
  return p.h ? `${p.h}.00-${p.h}.59` : `${p.day}, ${p.n} ${p.month}`
}

/** Buckets in groups that share one label under the axis. */
export function groups(keys) {
  const step = keys.length === 7 ? 1 : 6
  const out = []
  for (let i = 0; i < keys.length; i += step) {
    const p = parts(keys[i])
    out.push({ from: i, n: Math.min(step, keys.length - i), label: p.h ? `${p.h}.00` : step === 1 ? p.day : `${p.n} ${p.month}` })
  }
  return out
}
