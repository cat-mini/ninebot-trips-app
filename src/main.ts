import './style.css'
import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import { selfCheckCrypto } from './lib/ninebotCrypto'
import {
  dayKey,
  filterRidesByRange,
  formatRangeLabel,
  monthKeyFromRide,
  resolvePeriod,
  toDateInputValue,
  type DateRange,
  type PeriodPreset,
} from './lib/period'
import { clearTokens } from './lib/store'
import {
  ensureSession,
  loadBoardData,
  loginAndPersist,
  syncTrips,
  type SyncProgress,
} from './lib/sync'
import type { Ride } from './lib/ninebotApi'
import { wgs84ToGcj02 } from './lib/coord'

type BoardData = { rides: Ride[]; generated_at: string | null }

let DATA: BoardData = { rides: [], generated_at: null }
let SORT: { k: string; dir: number } = { k: 'start_time', dir: -1 }
let PRESET: PeriodPreset = 'week'
let RANGE: DateRange = resolvePeriod('week')

const app = document.querySelector<HTMLDivElement>('#app')!

function esc(s: unknown): string {
  return String(s ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )
}

function fmtDur(s: number): string {
  s = +s || 0
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h}h${String(m).padStart(2, '0')}m` : `${m}m`
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function fmtDT(t: unknown): string {
  if (t == null || t === '') return '—'
  let d: Date | null = null
  if (typeof t === 'number' && Number.isFinite(t)) {
    d = new Date(t < 1e12 ? t * 1000 : t)
  } else {
    const s = String(t).trim()
    if (/^\d{10,13}$/.test(s)) {
      const n = Number(s)
      d = new Date(s.length <= 10 ? n * 1000 : n)
    } else {
      const parsed = Date.parse(s.replace(/-/g, '/'))
      if (!Number.isNaN(parsed)) d = new Date(parsed)
      else if (s.length >= 19) return s.slice(0, 19).replace('T', ' ')
      else return s
    }
  }
  if (!d || Number.isNaN(d.getTime())) return String(t)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

function toast(msg: string, ok = false): void {
  let el = document.querySelector<HTMLDivElement>('#toast')
  if (!el) {
    el = document.createElement('div')
    el.id = 'toast'
    document.body.appendChild(el)
  }
  el.textContent = msg
  el.style.display = 'block'
  el.style.background = ok ? '#238636' : '#f85149'
  clearTimeout((el as HTMLDivElement & { _t?: number })._t)
  ;(el as HTMLDivElement & { _t?: number })._t = window.setTimeout(() => {
    el!.style.display = 'none'
  }, 4000)
}

try {
  selfCheckCrypto()
} catch (e) {
  console.error(e)
  toast('加密自检失败: ' + (e as Error).message)
}

function currentRangeFromUi(): DateRange {
  if (PRESET === 'custom') {
    const from = (document.querySelector('#rFrom') as HTMLInputElement | null)?.value
    const to = (document.querySelector('#rTo') as HTMLInputElement | null)?.value
    return resolvePeriod('custom', from || undefined, to || undefined)
  }
  return resolvePeriod(PRESET)
}

function viewRides(): Ride[] {
  return filterRidesByRange(DATA.rides || [], RANGE)
}

function renderLogin(): void {
  app.innerHTML = `
    <div class="login-wrap">
      <div class="disclaimer">仅自用工具 · 非正式官方 App · 不修改九号出行客户端</div>
      <h1>九号行程看板</h1>
      <p class="hint">登录后默认同步最近一周行程。密码仅存本机。</p>
      <div class="field"><label>手机号</label><input id="u" type="tel" autocomplete="username" placeholder="11 位手机号"></div>
      <div class="field"><label>密码</label><input id="p" type="password" autocomplete="current-password"></div>
      <button class="btn" id="btnLogin">登录并同步近一周</button>
      <div class="progress" id="prog"></div>
    </div>
    <div id="toast"></div>
  `
  document.querySelector('#btnLogin')!.addEventListener('click', onLogin)
}

async function onLogin(): Promise<void> {
  const u = (document.querySelector('#u') as HTMLInputElement).value.trim()
  const p = (document.querySelector('#p') as HTMLInputElement).value
  const prog = document.querySelector('#prog')!
  const btn = document.querySelector('#btnLogin') as HTMLButtonElement
  if (!u || !p) {
    toast('请输入账号密码')
    return
  }
  btn.disabled = true
  prog.textContent = '登录中…'
  try {
    const { tokens, deviceId } = await loginAndPersist(u, p)
    PRESET = 'week'
    RANGE = resolvePeriod('week')
    prog.textContent = '登录成功，同步最近一周…'
    const rides = await syncTrips(tokens, deviceId, (sp: SyncProgress) => {
      prog.textContent = `${sp.detail}${sp.total ? ` (${sp.done}/${sp.total})` : ''}`
    }, { range: RANGE })
    DATA = { rides, generated_at: new Date().toISOString() }
    toast('同步完成', true)
    renderBoard()
  } catch (e) {
    console.error(e)
    const err = e as Error & { cause?: unknown }
    const msg = err.message || String(e)
    toast(msg)
    prog.textContent = '失败：' + msg + (err.cause ? ` · ${String(err.cause)}` : '')
  } finally {
    btn.disabled = false
  }
}

function renderBoard(): void {
  const now = new Date()
  const defFrom = toDateInputValue(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6))
  const defTo = toDateInputValue(now)
  app.innerHTML = `
    <div class="disclaimer">仅自用 · 非正式官方 App · 统计随所选时间区间变化</div>
    <header>
      <h1>九号行程看板</h1>
      <span class="sub" id="sub"></span>
    </header>
    <div class="panel period-panel">
      <div class="section-label">时间范围</div>
      <div class="period-tabs" id="periodTabs">
        <button type="button" class="period-btn" data-p="week">最近一周</button>
        <button type="button" class="period-btn" data-p="month">最近一月</button>
        <button type="button" class="period-btn" data-p="year">最近一年</button>
        <button type="button" class="period-btn" data-p="custom">自定义</button>
      </div>
      <div class="custom-range" id="customRange" style="display:none">
        <label>起</label><input type="date" id="rFrom" value="${defFrom}">
        <label>止</label><input type="date" id="rTo" value="${defTo}">
      </div>
      <div class="action-bar">
        <button type="button" class="btn-action btn-sync" id="btnSync">同步本区间</button>
        <button type="button" class="btn-action btn-logout" id="btnLogout">退出登录</button>
      </div>
      <div class="progress" id="prog" style="display:none;margin-top:8px"></div>
    </div>
    <div class="stats" id="stats"></div>
    <div class="panel chart-wrap">
      <div style="color:var(--dim);font-size:12px;margin-bottom:6px">里程分布
        <span style="float:right" id="chartHint"></span></div>
      <canvas id="monthChart"></canvas>
    </div>
    <div class="panel">
      <div class="filters">
        <label>车辆</label><select id="fVehicle"><option value="">全部</option></select>
        <label>搜索</label><input type="text" id="fSearch" placeholder="日期/ID" style="width:140px;flex:1">
        <label><input type="checkbox" id="fOnlyDetail" checked> 有数据</label>
      </div>
    </div>
    <div class="panel" style="padding:0;overflow-x:auto">
      <table id="tbl">
        <thead><tr>
          <th data-k="start_time">时间</th>
          <th data-k="vehicle_name">车辆</th>
          <th data-k="distance_km">里程</th>
          <th data-k="duration_s">时长</th>
          <th data-k="max_speed_kmh">最高速</th>
          <th data-k="avg_speed_kmh">平均速</th>
          <th data-k="battery_used_pct">耗电</th>
          <th></th>
        </tr></thead>
        <tbody id="tbody"></tbody>
      </table>
      <div class="empty" id="empty" style="display:none">没有匹配的行程</div>
    </div>
    <div id="toast"></div>
  `

  document.querySelector('#btnSync')!.addEventListener('click', () => onResync(true))
  document.querySelector('#btnLogout')!.addEventListener('click', async () => {
    await clearTokens()
    renderLogin()
  })
  document.querySelectorAll('#periodTabs .period-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = (btn as HTMLElement).dataset.p as PeriodPreset
      applyPreset(p)
    })
  })
  ;['rFrom', 'rTo'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', () => {
      if (PRESET !== 'custom') return
      try {
        RANGE = currentRangeFromUi()
        paintBoard()
      } catch (e) {
        toast((e as Error).message)
      }
    })
  })
  document.querySelectorAll('#tbl th').forEach((th) => {
    th.addEventListener('click', () => {
      const k = (th as HTMLElement).dataset.k
      if (!k) return
      if (SORT.k === k) SORT.dir *= -1
      else {
        SORT.k = k
        SORT.dir = -1
      }
      renderTable()
    })
  })
  ;['fVehicle', 'fSearch', 'fOnlyDetail'].forEach((id) => {
    document.getElementById(id)!.addEventListener('input', () => {
      renderStats(viewRides())
      renderChart(viewRides())
      renderTable()
    })
  })

  syncPeriodUi()
  paintBoard()
}

function applyPreset(p: PeriodPreset): void {
  PRESET = p
  const customEl = document.querySelector('#customRange') as HTMLElement
  customEl.style.display = p === 'custom' ? 'flex' : 'none'
  if (p !== 'custom') {
    RANGE = resolvePeriod(p)
  } else {
    try {
      RANGE = currentRangeFromUi()
    } catch {
      /* keep */
    }
  }
  syncPeriodUi()
  paintBoard()
}

function syncPeriodUi(): void {
  document.querySelectorAll('#periodTabs .period-btn').forEach((btn) => {
    btn.classList.toggle('active', (btn as HTMLElement).dataset.p === PRESET)
  })
  const customEl = document.querySelector('#customRange') as HTMLElement | null
  if (customEl) customEl.style.display = PRESET === 'custom' ? 'flex' : 'none'
}

async function onResync(forceRefresh: boolean): Promise<void> {
  const session = await ensureSession()
  if (!session) {
    toast('登录已过期，请重新登录')
    renderLogin()
    return
  }
  try {
    RANGE = currentRangeFromUi()
  } catch (e) {
    toast((e as Error).message)
    return
  }
  const prog = document.querySelector('#prog') as HTMLElement
  const btn = document.querySelector('#btnSync') as HTMLButtonElement
  prog.style.display = 'block'
  btn.disabled = true
  try {
    const rides = await syncTrips(
      session.tokens,
      session.deviceId,
      (sp) => {
        prog.textContent = `${sp.detail}${sp.total ? ` (${sp.done}/${sp.total})` : ''}`
      },
      { range: RANGE, forceRefresh },
    )
    DATA = { rides, generated_at: new Date().toISOString() }
    paintBoard()
    toast(`同步完成 · ${formatRangeLabel(RANGE)}`, true)
  } catch (e) {
    toast((e as Error).message || String(e))
  } finally {
    btn.disabled = false
    prog.style.display = 'none'
  }
}

function paintBoard(): void {
  const rides = viewRides()
  const sub = document.querySelector('#sub')
  if (sub) {
    sub.textContent = `${formatRangeLabel(RANGE)} · ${rides.length} 条 · 缓存共 ${(DATA.rides || []).length} 条`
  }

  const vs = [...new Set((DATA.rides || []).map((r) => r.sn || ''))].filter(Boolean).sort()
  const sel = document.querySelector('#fVehicle') as HTMLSelectElement | null
  if (sel) {
    const keep = sel.value
    sel.innerHTML =
      '<option value="">全部</option>' + vs.map((v) => `<option>${esc(v)}</option>`).join('')
    if (keep && vs.includes(keep)) sel.value = keep
  }

  renderStats(rides)
  renderChart(rides)
  renderTable()
}

function renderStats(rides: Ride[]): void {
  const n = rides.length
  const dist = rides.filter((r) => r.distance_km)
  const dur = rides.reduce((a, r) => a + (+r.duration_s! || 0), 0)
  const mx = rides.filter((r) => r.max_speed_kmh != null).map((r) => r.max_speed_kmh!)
  const avgSp = dist.length
    ? dist.reduce((a, r) => a + r.distance_km!, 0) / (dur / 3600 || 1)
    : 0
  const bestAvg = Math.max(
    0,
    ...rides.filter((r) => r.avg_speed_kmh != null).map((r) => r.avg_speed_kmh!),
    0,
  )
  const cards: [string, string, string, string][] = [
    ['骑行次数', String(n), '', ''],
    ['总里程', dist.reduce((a, r) => a + r.distance_km!, 0).toFixed(1), 'km', 'acc'],
    ['总时长', fmtDur(dur), '', ''],
    ['区间最高速', (mx.length ? Math.max(...mx) : 0).toFixed(1), 'km/h', 'red'],
    ['整体平均速', avgSp.toFixed(1), 'km/h', 'grn'],
    ['单次最佳均速', bestAvg.toFixed(1), 'km/h', 'grn'],
  ]
  const el = document.querySelector('#stats')
  if (!el) return
  el.innerHTML = cards
    .map(
      (c) =>
        `<div class="card"><div class="k">${c[0]}</div><div class="v ${c[3]}">${c[1]} <small>${c[2]}</small></div></div>`,
    )
    .join('')
}

function renderChart(rides: Ride[]): void {
  const cv = document.querySelector('#monthChart') as HTMLCanvasElement | null
  if (!cv) return
  const ctx = cv.getContext('2d')!
  const dpr = devicePixelRatio || 1
  const W = cv.clientWidth || 800
  const H = cv.clientHeight || 180
  cv.width = W * dpr
  cv.height = H * dpr
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, W, H)

  const spanDays =
    (RANGE.to.getTime() - RANGE.from.getTime()) / (24 * 3600 * 1000)
  const useDay = spanDays <= 45
  const by: Record<string, number> = {}
  rides.forEach((r) => {
    if (!r.distance_km) return
    const k = useDay ? dayKey(r.start_time) : monthKeyFromRide(r.start_time)
    if (!k) return
    by[k] = (by[k] || 0) + r.distance_km
  })
  const keys = Object.keys(by).sort()
  if (!keys.length) {
    const hint = document.querySelector('#chartHint')
    if (hint) hint.textContent = '暂无数据，点「同步本区间」'
    return
  }
  const max = Math.max(...Object.values(by))
  const padL = 40
  const padR = 8
  const padT = 10
  const padB = 22
  const cw = (W - padL - padR) / keys.length
  ctx.font = '10px sans-serif'
  ctx.strokeStyle = '#2d333b'
  ctx.fillStyle = '#8b949e'
  for (let i = 0; i <= 3; i++) {
    const y = padT + ((H - padT - padB) * i) / 3
    ctx.beginPath()
    ctx.moveTo(padL, y)
    ctx.lineTo(W - padR, y)
    ctx.stroke()
    ctx.fillText((max * (1 - i / 3)).toFixed(0), 6, y + 3)
  }
  keys.forEach((m, i) => {
    const v = by[m]!
    const h = ((H - padT - padB) * v) / max
    const x = padL + i * cw + cw * 0.18
    const w = cw * 0.64
    const y = H - padB - h
    ctx.fillStyle = v === max ? '#f85149' : '#58a6ff'
    ctx.fillRect(x, y, w, h)
    if (i % Math.max(1, Math.floor(keys.length / 8)) === 0 || keys.length < 10) {
      ctx.fillStyle = '#8b949e'
      ctx.fillText(useDay ? m.slice(5) : m.slice(2), x - 4, H - 6)
    }
  })
  const hint = document.querySelector('#chartHint')
  if (hint) {
    hint.textContent = `${keys.length} ${useDay ? '天' : '个月'} · 峰值 ${max.toFixed(1)} km`
  }
}

function filtered(): Ride[] {
  const v = (document.querySelector('#fVehicle') as HTMLSelectElement | null)?.value || ''
  const q = (
    (document.querySelector('#fSearch') as HTMLInputElement | null)?.value || ''
  ).toLowerCase()
  const only =
    (document.querySelector('#fOnlyDetail') as HTMLInputElement | null)?.checked ?? true
  return viewRides().filter((r) => {
    if (v && r.sn !== v) return false
    if (
      q &&
      !JSON.stringify([r.start_time, r.travel_id, r.vehicle_name, r.sn])
        .toLowerCase()
        .includes(q)
    )
      return false
    if (only && r.distance_km == null && r.max_speed_kmh == null) return false
    return true
  })
}

function renderTable(): void {
  const rows = filtered()
  rows.sort((a, b) => {
    const ar = a as unknown as Record<string, unknown>
    const br = b as unknown as Record<string, unknown>
    const av = ar[SORT.k]
    const bv = br[SORT.k]
    if (av == null) return 1
    if (bv == null) return -1
    return (
      ((av as string | number) < (bv as string | number)
        ? -1
        : (av as string | number) > (bv as string | number)
          ? 1
          : 0) * SORT.dir
    )
  })
  const tb = document.querySelector('#tbody')
  if (!tb) return
  tb.innerHTML = ''
  const empty = document.querySelector('#empty') as HTMLElement | null
  if (empty) empty.style.display = rows.length ? 'none' : 'block'
  rows.forEach((r) => {
    const tr = document.createElement('tr')
    tr.innerHTML = `<td>${esc(fmtDT(r.start_time))}</td>
      <td>${esc(r.vehicle_name || r.sn || '—')}</td>
      <td>${r.distance_km != null ? (+r.distance_km).toFixed(1) : '—'}</td>
      <td>${r.duration_s ? fmtDur(r.duration_s) : '—'}</td>
      <td class="${(r.max_speed_kmh ?? 0) >= 40 ? 'red' : (r.max_speed_kmh ?? 0) >= 25 ? 'warn' : ''}">${r.max_speed_kmh != null ? (+r.max_speed_kmh).toFixed(1) : '—'}</td>
      <td class="grn">${r.avg_speed_kmh != null ? (+r.avg_speed_kmh).toFixed(1) : '—'}</td>
      <td>${r.battery_used_pct != null ? r.battery_used_pct : '—'}</td>
      <td><span class="badge">${r.track || r.speed_samples || r.detail ? '详情' : '空'}</span></td>`
    tr.onclick = () => toggleDetail(tr, r)
    tb.appendChild(tr)
  })
  document.querySelectorAll('#tbl th').forEach((th) => {
    const k = (th as HTMLElement).dataset.k
    if (!k) return
    th.textContent = th.textContent!.replace(/ [▲▼]$/, '')
    if (k === SORT.k) th.textContent += SORT.dir > 0 ? ' ▲' : ' ▼'
  })
}

function toggleDetail(tr: HTMLTableRowElement, r: Ride): void {
  const next = tr.nextElementSibling
  if (next?.classList.contains('detail-row')) {
    next.remove()
    return
  }
  const row = document.createElement('tr')
  row.className = 'detail-row'
  const hasTrack = Array.isArray(r.track) && r.track.length
  const hasSpeed = Array.isArray(r.speed_samples) && r.speed_samples.length
  const id = esc(r.travel_id || 'x')
  row.innerHTML = `<td colspan="8"><div class="detail-box">
    <div><div class="map" id="map_${id}"></div>
      <canvas class="speed" id="spd_${id}" style="display:${hasSpeed ? 'block' : 'none'}"></canvas></div>
    <div class="info">
      <b>行程 ${esc(r.travel_id || '—')}</b><br>
      起：${esc(fmtDT(r.start_time))}<br>止：${esc(fmtDT(r.end_time))}<br>
      里程：<b>${r.distance_km != null ? (+r.distance_km).toFixed(2) : '—'}</b> km　时长：<b>${r.duration_s ? fmtDur(r.duration_s) : '—'}</b><br>
      最高速：<b class="${(r.max_speed_kmh ?? 0) >= 40 ? 'red' : ''}">${r.max_speed_kmh != null ? (+r.max_speed_kmh).toFixed(1) : '—'}</b> km/h　平均速：<b class="grn">${r.avg_speed_kmh != null ? (+r.avg_speed_kmh).toFixed(1) : '—'}</b> km/h<br>
      耗电：${r.battery_used_pct != null ? r.battery_used_pct + '%' : '—'}${r.speed_samples ? `　采样点：${r.speed_samples.length}` : ''}
    </div>
  </div></td>`
  tr.after(row)
  if (hasSpeed) drawSpeed(`spd_${r.travel_id || 'x'}`, r.speed_samples!)
  if (hasTrack) drawMap(`map_${r.travel_id || 'x'}`, r.track!)
  else {
    const el = document.getElementById(`map_${r.travel_id || 'x'}`)
    if (el) el.style.display = 'none'
  }
}

function drawSpeed(id: string, samples: number[]): void {
  const cv = document.getElementById(id) as HTMLCanvasElement | null
  if (!cv) return
  const dpr = devicePixelRatio || 1
  const W = cv.clientWidth || 600
  const H = cv.clientHeight || 120
  cv.width = W * dpr
  cv.height = H * dpr
  const ctx = cv.getContext('2d')!
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, W, H)
  const max = Math.max(...samples) * 1.1 || 1
  const padL = 30
  const padB = 18
  const padT = 6
  const padR = 6
  const n = samples.length
  const cw = (W - padL - padR) / (n - 1 || 1)
  ctx.font = '9px sans-serif'
  ctx.strokeStyle = '#2d333b'
  ctx.fillStyle = '#8b949e'
  for (let i = 0; i <= 3; i++) {
    const y = padT + ((H - padT - padB) * i) / 3
    ctx.beginPath()
    ctx.moveTo(padL, y)
    ctx.lineTo(W - padR, y)
    ctx.stroke()
    ctx.fillText((max * (1 - i / 3)).toFixed(0), 4, y + 3)
  }
  ctx.beginPath()
  samples.forEach((s, i) => {
    const x = padL + i * cw
    const y = H - padB - ((H - padT - padB) * s) / max
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)
  })
  ctx.strokeStyle = '#3fb950'
  ctx.lineWidth = 1.5
  ctx.stroke()
}

function drawMap(id: string, track: unknown[]): void {
  const el = document.getElementById(id)
  if (!el) return
  // Leaflet 禁止重复 init；展开详情时先清空
  el.innerHTML = ''
  const pts = track
    .map((p) => {
      if (Array.isArray(p)) return [Number(p[0]), Number(p[1])] as [number, number]
      const o = p as Record<string, number>
      if (o.lat != null && o.lng != null) return [o.lat, o.lng] as [number, number]
      if (o.lat != null && o.lon != null) return [o.lat, o.lon] as [number, number]
      return null
    })
    .filter((x): x is [number, number] => !!x && Number.isFinite(x[0]) && Number.isFinite(x[1]))
  if (!pts.length) {
    el.style.display = 'none'
    return
  }
  el.style.display = 'block'
  // 九号 trail 多为 WGS-84；高德底图是 GCJ-02，不转换会整段错位
  const gcjPts = pts.map(([lat, lon]) => wgs84ToGcj02(lat, lon))
  const map = L.map(el, { zoomControl: true, attributionControl: true })
  L.tileLayer(
    'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
    {
      subdomains: ['1', '2', '3', '4'],
      maxZoom: 18,
      attribution: '高德',
    },
  ).addTo(map)
  const line = L.polyline(gcjPts, { color: '#58a6ff', weight: 4, opacity: 0.9 }).addTo(map)
  L.circleMarker(gcjPts[0]!, { radius: 5, color: '#3fb950', fillOpacity: 1 }).addTo(map)
  L.circleMarker(gcjPts[gcjPts.length - 1]!, {
    radius: 5,
    color: '#f85149',
    fillOpacity: 1,
  }).addTo(map)
  map.fitBounds(line.getBounds().pad(0.15))
  setTimeout(() => map.invalidateSize(), 80)
  setTimeout(() => map.invalidateSize(), 300)
}

async function boot(): Promise<void> {
  const session = await ensureSession()
  if (!session) {
    renderLogin()
    return
  }
  DATA = await loadBoardData()
  PRESET = 'week'
  RANGE = resolvePeriod('week')
  renderBoard()
  // 打开时强制拉一次本区间，避免沿用过期月份缓存漏掉新行程
  try {
    await onResync(true)
  } catch (e) {
    toast((e as Error).message || String(e))
  }
}

boot()
