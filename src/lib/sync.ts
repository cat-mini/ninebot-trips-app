import {
  businessLogin,
  enrichRideFromDetail,
  monthRange,
  newDeviceId,
  normalizeRide,
  parseVehicles,
  passportLogin,
  tokensValid,
  travelDetail,
  travelList,
  vehicles,
  type Ride,
  type Tokens,
  type VehicleInfo,
} from './ninebotApi'
import {
  filterRidesByRange,
  rangeToYm,
  resolvePeriod,
  type DateRange,
  type PeriodPreset,
} from './period'
import {
  cacheMonth,
  getCachedMonth,
  getMeta,
  getOrCreateDeviceId,
  loadAllRides,
  loadTokens,
  saveRide,
  saveRides,
  saveTokens,
  setMeta,
} from './store'

export type SyncProgress = {
  phase: string
  detail: string
  done: number
  total: number
}

export async function loginAndPersist(
  username: string,
  password: string,
): Promise<{ tokens: Tokens; deviceId: string }> {
  const deviceId = await getOrCreateDeviceId(newDeviceId)
  const tokens = await passportLogin(username, password)
  await businessLogin(tokens, deviceId)
  await saveTokens(tokens)
  return { tokens, deviceId }
}

export async function ensureSession(): Promise<{
  tokens: Tokens
  deviceId: string
} | null> {
  const tokens = await loadTokens()
  if (!tokens || !tokensValid(tokens)) return null
  const deviceId = await getOrCreateDeviceId(newDeviceId)
  if (!tokens.business_uid) {
    await businessLogin(tokens, deviceId)
    await saveTokens(tokens)
  }
  return { tokens, deviceId }
}

function listFromMonthData(data: Record<string, unknown>): Record<string, unknown>[] {
  const lst = data.list || data.travels || data.records || data.items
  return Array.isArray(lst) ? (lst as Record<string, unknown>[]) : []
}

export async function syncTrips(
  tokens: Tokens,
  deviceId: string,
  onProgress?: (p: SyncProgress) => void,
  opts?: {
    range?: DateRange
    preset?: PeriodPreset
    customFrom?: string
    customTo?: string
    forceRefresh?: boolean
  },
): Promise<Ride[]> {
  const report = (phase: string, detail: string, done = 0, total = 0) => {
    onProgress?.({ phase, detail, done, total })
  }

  const range =
    opts?.range ??
    resolvePeriod(opts?.preset ?? 'week', opts?.customFrom, opts?.customTo)
  const { fromYm, toYm } = rangeToYm(range)

  report('vehicles', '拉取车辆列表…')
  const rawVeh = await vehicles(tokens, deviceId)
  const vehList: VehicleInfo[] = parseVehicles(rawVeh)
  if (!vehList.length) throw new Error('未找到绑定车辆')
  await setMeta('vehicles', vehList)

  const months = monthRange(fromYm, toYm)
  const fetched: Ride[] = []
  // 当月/上月始终重新拉；手动同步 forceRefresh 时全量重拉（否则旧月份缓存会挡住新行程）
  const now = new Date()
  const curYm = now.getFullYear() * 100 + (now.getMonth() + 1)
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const prevYm = prev.getFullYear() * 100 + (prev.getMonth() + 1)
  const forceAll = opts?.forceRefresh !== false

  for (const v of vehList) {
    for (let i = 0; i < months.length; i++) {
      const ym = months[i]!
      report('list', `${v.name || v.sn} · ${ym}`, i + 1, months.length)
      const mustRefresh = forceAll || ym === curYm || ym === prevYm
      let data = mustRefresh
        ? null
        : ((await getCachedMonth(v.sn, ym)) as Record<string, unknown> | null)
      if (!data) {
        data = await travelList(tokens, deviceId, v.sn, String(ym), v.vehicle_type)
        await cacheMonth(v.sn, ym, data)
      }
      const items = listFromMonthData(data || {})
      for (const item of items) {
        fetched.push(normalizeRide(item, v.sn, v.name))
      }
    }
  }

  // 只对区间内的行程补详情
  const inRange = filterRidesByRange(fetched, range)
  const needDetail = inRange.filter((r) => r.travel_id && !r.speed_samples?.length)
  for (let i = 0; i < needDetail.length; i++) {
    const ride = needDetail[i]!
    const v = vehList.find((x) => x.sn === ride.sn)
    const vt = v?.vehicle_type || '112'
    report('detail', `详情 ${ride.travel_id}`, i + 1, needDetail.length)
    try {
      const det = await travelDetail(tokens, deviceId, ride.sn!, ride.travel_id!, vt)
      enrichRideFromDetail(ride, det)
      await saveRide(ride)
    } catch (e) {
      console.warn('detail fail', ride.travel_id, e)
    }
  }

  // 合并写入本地缓存（保留其它区间历史）
  await saveRides(fetched)
  await setMeta('generated_at', new Date().toISOString())
  await setMeta('last_sync_range', {
    from: range.from.toISOString(),
    to: range.to.toISOString(),
  })
  report('done', `本区间 ${inRange.length} 条`, inRange.length, inRange.length)

  const all = await loadAllRides()
  return all
}

export async function loadBoardData(): Promise<{
  rides: Ride[]
  generated_at: string | null
}> {
  const rides = await loadAllRides()
  const ga = await getMeta<string>('generated_at')
  return { rides, generated_at: ga }
}

export { resolvePeriod, filterRidesByRange, type DateRange, type PeriodPreset }
