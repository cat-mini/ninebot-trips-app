import type { Ride } from './ninebotApi'

export type PeriodPreset = 'week' | 'month' | 'year' | 'custom'

export type DateRange = { from: Date; to: Date }

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0)
}

function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999)
}

export function rideTimeMs(t: unknown): number | null {
  if (t == null || t === '') return null
  if (typeof t === 'number' && Number.isFinite(t)) {
    return t < 1e12 ? t * 1000 : t
  }
  const s = String(t).trim()
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s)
    return s.length <= 10 ? n * 1000 : n
  }
  const parsed = Date.parse(s.replace(/-/g, '/'))
  return Number.isNaN(parsed) ? null : parsed
}

export function resolvePeriod(
  preset: PeriodPreset,
  customFrom?: string,
  customTo?: string,
): DateRange {
  const now = new Date()
  const to = endOfDay(now)
  if (preset === 'week') {
    const from = startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6))
    return { from, to }
  }
  if (preset === 'month') {
    const from = startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29))
    return { from, to }
  }
  if (preset === 'year') {
    const from = startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 364))
    return { from, to }
  }
  if (!customFrom || !customTo) {
    throw new Error('请选择自定义起止日期')
  }
  const from = startOfDay(new Date(customFrom.replace(/-/g, '/')))
  const toD = endOfDay(new Date(customTo.replace(/-/g, '/')))
  if (Number.isNaN(from.getTime()) || Number.isNaN(toD.getTime())) {
    throw new Error('日期格式无效')
  }
  if (from.getTime() > toD.getTime()) throw new Error('开始日期不能晚于结束日期')
  return { from, to: toD }
}

export function rangeToYm(range: DateRange): { fromYm: number; toYm: number } {
  const fromYm = range.from.getFullYear() * 100 + (range.from.getMonth() + 1)
  const toYm = range.to.getFullYear() * 100 + (range.to.getMonth() + 1)
  return { fromYm, toYm }
}

export function filterRidesByRange(rides: Ride[], range: DateRange): Ride[] {
  const a = range.from.getTime()
  const b = range.to.getTime()
  return rides.filter((r) => {
    const t = rideTimeMs(r.start_time)
    if (t == null) return false
    return t >= a && t <= b
  })
}

export function toDateInputValue(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function formatRangeLabel(range: DateRange): string {
  return `${toDateInputValue(range.from)} ~ ${toDateInputValue(range.to)}`
}

export function dayKey(t: unknown): string {
  const ms = rideTimeMs(t)
  if (ms == null) return ''
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function monthKeyFromRide(t: unknown): string {
  const ms = rideTimeMs(t)
  if (ms == null) return ''
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}`
}
