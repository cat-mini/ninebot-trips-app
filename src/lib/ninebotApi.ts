/**
 * 九号出行 API —— TypeScript 移植（对齐 ninebot_api.py + trail 解析）
 */
import {
  buildInner,
  buildRequest,
  decryptWireResponse,
  genNonce,
  type WireSecrets,
} from './ninebotCrypto'

export const PASSPORT_BASE = 'https://api-passport-bj.ninebot.com'
export const BIZ_BASE = 'https://api-jhcx-v6-bj.ninebot.com'
export const TRAVEL_BASE = 'https://cn-cbu-gateway.ninebot.com'
export const EBIKE_BASE = 'https://ebike.ninebot.com'

export const CLIENT_VER = '610063322'
export const APP_VERSION = '610063322'
export const OS_VERSION = '13'
export const OS_MODEL = 'Xiaomi'
export const PLATFORM_VER = '13 Xiaomi'
export const RN_VERSION = '743'
export const CLIENT_KEY = 'e177176a-3b3e-1513-e26e-d1123034cb66'

const PATH_PASSPORT_LOGIN = '/v6/user/login'
const PATH_PASSPORT_REFRESH = '/v3/user/refresh'
const PATH_BIZ_LOGIN = '/user/user/login'
const PATH_VEHICLES = '/vehicle/binding/my-vehicle'
const PATH_TRAVEL_LIST = '/app-api/travel/v6/travel-list2'
const PATH_TRAVEL_INFO = '/app-api/travel/v6/travel-info'

const COMMON_PARAMS: [string, string | null][] = [
  ['sys_language', 'zh-hans-cn'],
  ['client_ver', CLIENT_VER],
  ['device_id', null],
  ['regionx', 'bj'],
  ['language', 'zh'],
  ['ostype', 'and'],
  ['lang', 'zh'],
  ['platform_ver', PLATFORM_VER],
  ['platform', 'android'],
  ['login_country', 'CN'],
]

export type Tokens = {
  uuid?: string
  username?: string
  phone?: string
  region?: string
  areaCode?: string
  access_token: string
  refresh_token?: string
  accessTokenValidity?: string
  business_uid?: string
  saved_at?: number
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function passportSign(url: string, params: Record<string, string>): Promise<string> {
  const p: Record<string, string> = { ...params, clientKey: CLIENT_KEY, url }
  const canonical = Object.keys(p)
    .sort()
    .map((k) => `${k}=${p[k]}`)
    .join('&')
  return sha256Hex(canonical)
}

async function maybeGunzip(raw: Uint8Array, encoding: string | null): Promise<string> {
  const isGzip =
    encoding?.toLowerCase() === 'gzip' ||
    (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b)
  if (!isGzip) return new TextDecoder().decode(raw)
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('gzip 响应但当前环境无 DecompressionStream')
  }
  const ds = new DecompressionStream('gzip')
  const stream = new Blob([raw.buffer as ArrayBuffer]).stream().pipeThrough(ds)
  return new Response(stream).text()
}

async function fetchBytes(
  url: string,
  init: RequestInit,
): Promise<{ status: number; encoding: string | null; raw: Uint8Array }> {
  let resp: Response
  try {
    resp = await fetch(url, init)
  } catch (e) {
    const cause = e instanceof Error && 'cause' in e ? String((e as Error & { cause?: unknown }).cause) : ''
    throw new Error(`网络请求失败 ${url}: ${(e as Error).message}${cause ? ` (${cause})` : ''}`)
  }
  const raw = new Uint8Array(await resp.arrayBuffer())
  return { status: resp.status, encoding: resp.headers.get('Content-Encoding'), raw }
}

async function passportPost(
  base: string,
  path: string,
  body: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {
    App_version: APP_VERSION,
    Clientid: 'vehicle_app_prod',
    'Content-Type': 'application/json; charset=UTF-8',
    Os: 'Android',
    Os_language: 'zh-hans-cn',
    Os_version: OS_VERSION,
    'Accept-Encoding': 'identity',
    ...(extraHeaders || {}),
  }
  const url = base.replace(/\/$/, '') + path
  const { status, encoding, raw } = await fetchBytes(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  const text = await maybeGunzip(raw, encoding)
  if (status < 200 || status >= 300) {
    throw new Error(`passport HTTP ${status}: ${text.slice(0, 200)}`)
  }
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new Error(`passport 非 JSON: ${text.slice(0, 200)}`)
  }
}

function jwtExpMs(accessToken: string): string {
  try {
    const payload = accessToken.split('.')[1]!
    const pad = '='.repeat((4 - (payload.length % 4)) % 4)
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/') + pad)) as {
      exp?: number
    }
    if (json.exp) return String(json.exp * 1000)
  } catch {
    /* ignore */
  }
  return ''
}

export async function passportLogin(
  username: string,
  password: string,
  areaCode = '86',
  base = PASSPORT_BASE,
): Promise<Tokens> {
  const ts = Date.now()
  const body = { areaCode, device: 'ANDROID', password, username }
  const signParams = {
    app_version: APP_VERSION,
    areaCode,
    device: 'ANDROID',
    os: 'Android',
    os_language: 'zh-hans-cn',
    os_version: OS_VERSION,
    password,
    timestamp: String(ts),
    url: PATH_PASSPORT_LOGIN,
    username,
  }
  const headers = {
    Timestamp: String(ts),
    Sign: await passportSign(PATH_PASSPORT_LOGIN, signParams),
  }
  const resp = await passportPost(base, PATH_PASSPORT_LOGIN, body, headers)
  const ok =
    resp.code === 0 || ['0', '90000'].includes(String(resp.resultCode ?? ''))
  if (!ok) {
    throw new Error(
      `passport login failed: code=${resp.code} resultCode=${resp.resultCode} msg=${resp.msg || resp.resultDesc}`,
    )
  }
  const data = (resp.data || {}) as Record<string, unknown>
  if (!data.access_token) throw new Error('passport login: missing access_token')
  let validity = String(
    data.accessTokenValidity || data.access_token_validity || '',
  )
  if (!validity) validity = jwtExpMs(String(data.access_token))
  return {
    uuid: String(data.uuid || ''),
    username,
    phone: String(data.phone || ''),
    region: String(data.region || ''),
    areaCode,
    access_token: String(data.access_token),
    refresh_token: String(data.refresh_token || ''),
    accessTokenValidity: validity,
  }
}

export async function passportRefresh(
  tokens: Tokens,
  base = PASSPORT_BASE,
): Promise<Tokens> {
  const ts = Date.now()
  const body = {
    access_token: tokens.access_token,
    device: 'ANDROID',
    refresh_token: tokens.refresh_token || '',
  }
  const signParams = {
    access_token: body.access_token,
    app_version: APP_VERSION,
    device: 'ANDROID',
    os: 'Android',
    os_language: 'zh-hans-cn',
    os_version: OS_VERSION,
    refresh_token: body.refresh_token,
    timestamp: String(ts),
    url: PATH_PASSPORT_REFRESH,
  }
  const headers = {
    Timestamp: String(ts),
    Sign: await passportSign(PATH_PASSPORT_REFRESH, signParams),
  }
  const resp = await passportPost(base, PATH_PASSPORT_REFRESH, body, headers)
  const ok =
    resp.code === 0 || ['0', '90000'].includes(String(resp.resultCode ?? ''))
  if (!ok) {
    throw new Error(
      `passport refresh failed: code=${resp.code} resultCode=${resp.resultCode}`,
    )
  }
  const data = (resp.data || {}) as Record<string, unknown>
  const next = { ...tokens }
  if (data.access_token) next.access_token = String(data.access_token)
  if (data.refresh_token) next.refresh_token = String(data.refresh_token)
  if (data.accessTokenValidity) {
    next.accessTokenValidity = String(data.accessTokenValidity)
  } else if (data.access_token) {
    next.accessTokenValidity = jwtExpMs(String(data.access_token))
  }
  return next
}

export function tokensValid(tokens: Tokens | null | undefined): boolean {
  if (!tokens?.access_token) return false
  const expiry = parseInt(tokens.accessTokenValidity || '0', 10)
  if (!expiry) return false
  return expiry / 1000 > Date.now() / 1000 + 60
}

function randomHex(nBytes: number): string {
  const a = new Uint8Array(nBytes)
  crypto.getRandomValues(a)
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('')
}

function businessHeaders(
  accessToken: string | null,
  businessType = 0,
  deviceId: string,
): Record<string, string> {
  const h: Record<string, string> = {
    'User-Agent': 'okhttp/4.9.1',
    'Accept-Encoding': 'identity',
    'Business-Type': String(businessType),
    'Cache-Control': 'no-cache',
    'Client-Ver': CLIENT_VER,
    'Content-Type': 'text/html;charset=UTF-8',
    Debug: '0',
    'Device-Id': deviceId,
    Language: 'zh',
    'Login-Country': 'CN',
    Need_decrypt: '1',
    'Ninebot-Version': '2',
    Platform: 'Android',
    'Platform-Ver': OS_VERSION,
    Regionx: 'bj',
    'Request-Id': randomHex(16),
    'Service-Time': String(Date.now()),
    'Sys-Language': 'zh-hans-cn',
  }
  if (accessToken) {
    h.Access_token = accessToken
    h.Accept = 'application/json'
    h['Rn-Module'] = 'Track'
    h['Rn-Ver'] = RN_VERSION
    h['Rn-Version'] = '0'
  }
  return h
}

function commonParams(deviceId: string): Record<string, string | number> {
  const out: Record<string, string | number> = {}
  for (const [k, v] of COMMON_PARAMS) {
    out[k] = v === null ? deviceId : v
  }
  return out
}

async function sendEncrypted(
  host: string,
  path: string,
  innerParams: Record<string, string | number>,
  deviceId: string,
  accessToken: string | null = null,
  businessType = 0,
): Promise<Record<string, unknown>> {
  const inner = buildInner(innerParams as Record<string, string | number | boolean | null>)
  const [body, sec] = await buildRequest(new TextEncoder().encode(inner))
  const headers = businessHeaders(accessToken, businessType, deviceId)
  const url = host.replace(/\/$/, '') + path
  const { status, encoding, raw } = await fetchBytes(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  const text = await maybeGunzip(raw, encoding)
  if (status < 200 || status >= 300) {
    throw new Error(`business ${path}: HTTP ${status}: ${text.slice(0, 200)}`)
  }
  let outer: { r?: string }
  try {
    outer = JSON.parse(text) as { r?: string }
  } catch {
    throw new Error(`business ${path}: 非 JSON 响应: ${text.slice(0, 200)}`)
  }
  if (!outer?.r) throw new Error(`business ${path}: 响应缺少 r 字段`)
  const plain = await decryptWireResponse(outer as { r: string }, sec as WireSecrets)
  return JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>
}

export function bizOk(resp: Record<string, unknown>): boolean {
  if (!resp || typeof resp !== 'object') return false
  const code = resp.code
  if (code === 0) return true
  if (code === 1 && resp.data != null) return true
  const desc = String(resp.desc || resp.message || '')
  return code === 1 && (desc.includes('成功') || ['ok', 'success', ''].includes(desc.toLowerCase()))
}

export async function businessLogin(
  tokens: Tokens,
  deviceId: string,
  base = BIZ_BASE,
  region = 'bj',
): Promise<string> {
  const params = {
    ...commonParams(deviceId),
    access_token: tokens.access_token,
    uuid: tokens.uuid || '',
    token: tokens.access_token,
    refresh_token: tokens.refresh_token || '',
    region,
    serviceTime: Date.now(),
    nonce: genNonce(),
  }
  const resp = await sendEncrypted(base, PATH_BIZ_LOGIN, params, deviceId, null, 0)
  if (!bizOk(resp)) {
    throw new Error(
      `business_login: code=${resp.code} message=${resp.message} desc=${resp.desc}`,
    )
  }
  const data = resp.data as Record<string, unknown> | undefined
  if (!data || typeof data !== 'object') throw new Error('business_login: missing data')
  const uid = data.uid
  if (!uid) throw new Error('business_login: missing uid')
  tokens.business_uid = String(uid)
  return String(uid)
}

export async function vehicles(
  tokens: Tokens,
  deviceId: string,
  base = EBIKE_BASE,
  vehicleType = '64',
): Promise<Record<string, unknown>[]> {
  const params = {
    ...commonParams(deviceId),
    access_token: tokens.access_token,
    uid: tokens.business_uid || '',
    vehicle_type: vehicleType,
    serviceTime: Date.now(),
    nonce: genNonce(),
  }
  const resp = await sendEncrypted(
    base,
    PATH_VEHICLES,
    params,
    deviceId,
    tokens.access_token,
    2,
  )
  if (!bizOk(resp)) {
    throw new Error(`vehicles: code=${resp.code} message=${resp.message} desc=${resp.desc}`)
  }
  const data = resp.data
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const d = data as Record<string, unknown>
    const lst = d.vehicles || d.list || []
    return Array.isArray(lst) ? (lst as Record<string, unknown>[]) : []
  }
  if (Array.isArray(data)) return data as Record<string, unknown>[]
  return []
}

export async function travelList(
  tokens: Tokens,
  deviceId: string,
  wnumber: string,
  month: string,
  vehicleType = '112',
  page = '1',
  base = TRAVEL_BASE,
): Promise<Record<string, unknown>> {
  const params = {
    ...commonParams(deviceId),
    access_token: tokens.access_token,
    uid: tokens.business_uid || '',
    wnumber,
    rnVersion: RN_VERSION,
    vehicle_type: vehicleType,
    month,
    page,
    current_version: CLIENT_VER,
    serviceTime: Date.now(),
    nonce: genNonce(),
  }
  const resp = await sendEncrypted(
    base,
    PATH_TRAVEL_LIST,
    params,
    deviceId,
    tokens.access_token,
    2,
  )
  if (!bizOk(resp)) {
    throw new Error(`travel: code=${resp.code} message=${resp.message} desc=${resp.desc}`)
  }
  const data = resp.data
  return data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
}

export async function travelDetail(
  tokens: Tokens,
  deviceId: string,
  wnumber: string,
  travelId: string,
  vehicleType = '112',
  base = TRAVEL_BASE,
): Promise<Record<string, unknown>> {
  const params = {
    ...commonParams(deviceId),
    access_token: tokens.access_token,
    uid: tokens.business_uid || '',
    wnumber,
    rnVersion: RN_VERSION,
    vehicle_type: vehicleType,
    travel_id: travelId,
    current_version: CLIENT_VER,
    serviceTime: Date.now(),
    nonce: genNonce(),
  }
  const resp = await sendEncrypted(
    base,
    PATH_TRAVEL_INFO,
    params,
    deviceId,
    tokens.access_token,
    2,
  )
  if (!bizOk(resp)) {
    throw new Error(
      `travel detail: code=${resp.code} message=${resp.message} desc=${resp.desc}`,
    )
  }
  const data = resp.data
  return data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
}

export type Ride = {
  travel_id?: string
  sn?: string
  vehicle_name?: string
  start_time?: string | null
  end_time?: string | null
  distance_km?: number | null
  duration_s?: number | null
  battery_used_pct?: number | null
  max_speed_kmh?: number | null
  avg_speed_kmh?: number | null
  speed_samples?: number[]
  track?: Array<{ lon: number; lat: number; speed: number } | unknown>
  detail?: Record<string, unknown>
}

const KEY_ID = ['travel_id', 'id', 'travelId']
const KEY_START = [
  'start_time_format',
  'start_time',
  'startTime',
  'begin_time',
  'beginTime',
  'time',
]
const KEY_END = ['end_time_format', 'end_time', 'endTime', 'finish_time', 'finishTime']
const KEY_DIST = ['mileages', 'mileage', 'distance', 'total_mileage', 'mileage_km']
const KEY_DUR = [
  'duration',
  'duration_s',
  'ride_time',
  'rideTime',
  'total_seconds',
  'seconds',
  'time_span',
]
const KEY_USED = [
  'used_electricity',
  'electricity',
  'power_used',
  'battery_used',
  'used_power',
]
const KEY_MAXSPEED = [
  'speed',
  'max_speed',
  'maxSpeed',
  'top_speed',
  'topSpeed',
  'highest_speed',
  'speed_max',
  'max',
]
const KEY_SPEEDS = [
  'speed_nodes',
  'speed_list',
  'speeds',
  'speed_samples',
  'speedList',
  'tamp_speed_nodes',
]
const KEY_TRACK = [
  'trail',
  'track',
  'points',
  'gps',
  'route',
  'track_points',
  'locations',
  'lat_lng',
]

function firstKey(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) if (obj[k] != null && obj[k] !== '') return k
  return null
}

function toFloat(v: unknown): number | null {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export function normalizeRide(
  item: Record<string, unknown>,
  sn: string,
  vehicleName = '',
): Ride {
  const ride: Ride = { sn, vehicle_name: vehicleName }
  const idk = firstKey(item, KEY_ID)
  ride.travel_id = idk ? String(item[idk]) : undefined
  const sk = firstKey(item, KEY_START)
  ride.start_time = sk ? String(item[sk]) : null
  const ek = firstKey(item, KEY_END)
  ride.end_time = ek ? String(item[ek]) : null
  const dk = firstKey(item, KEY_DIST)
  ride.distance_km = dk ? toFloat(item[dk]) : null
  const durk = firstKey(item, KEY_DUR)
  ride.duration_s = durk ? toFloat(item[durk]) : null
  const uk = firstKey(item, KEY_USED)
  ride.battery_used_pct = uk ? toFloat(item[uk]) : null
  const mk = firstKey(item, KEY_MAXSPEED)
  ride.max_speed_kmh = mk ? toFloat(item[mk]) : null
  ride.avg_speed_kmh = null
  if (ride.distance_km && ride.duration_s && ride.duration_s > 0) {
    ride.avg_speed_kmh = Math.round((ride.distance_km / (ride.duration_s / 3600)) * 100) / 100
  }
  const spk = firstKey(item, KEY_SPEEDS)
  if (spk && Array.isArray(item[spk]) && (item[spk] as unknown[]).length) {
    const speeds = (item[spk] as unknown[])
      .map(toFloat)
      .filter((x): x is number => x != null)
    if (speeds.length) {
      ride.max_speed_kmh = Math.round(Math.max(...speeds) * 100) / 100
      ride.avg_speed_kmh =
        Math.round((speeds.reduce((a, b) => a + b, 0) / speeds.length) * 100) / 100
      ride.speed_samples = speeds
    }
  }
  return ride
}

/** 解析现网 trail: "lon,lat,speed,heading;..." */
export function parseTrailString(v: string): {
  track: Array<{ lon: number; lat: number; speed: number }>
  speeds: number[]
} {
  const pts: Array<{ lon: number; lat: number; speed: number }> = []
  const speeds: number[] = []
  for (const seg of v.split(';')) {
    const parts = seg.split(',').map((p) => p.trim())
    if (parts.length < 3) continue
    const lon = Number(parts[0])
    const lat = Number(parts[1])
    const spd = Number(parts[2])
    if (![lon, lat, spd].every(Number.isFinite)) continue
    pts.push({ lon, lat, speed: spd })
    speeds.push(spd)
  }
  return { track: pts, speeds }
}

export function enrichRideFromDetail(ride: Ride, det: Record<string, unknown>): void {
  let d = det
  if (det.data && typeof det.data === 'object') d = det.data as Record<string, unknown>
  ride.detail = d
  for (const key of KEY_MAXSPEED) {
    const v = toFloat(d[key])
    if (v != null) {
      ride.max_speed_kmh = v
      break
    }
  }
  for (const key of KEY_SPEEDS) {
    const v = d[key]
    if (Array.isArray(v) && v.length) {
      const speeds = v.map(toFloat).filter((x): x is number => x != null)
      if (speeds.length) {
        ride.max_speed_kmh = Math.round(Math.max(...speeds) * 100) / 100
        ride.avg_speed_kmh =
          Math.round((speeds.reduce((a, b) => a + b, 0) / speeds.length) * 100) / 100
        ride.speed_samples = speeds
      }
      break
    }
  }
  for (const key of KEY_TRACK) {
    const v = d[key]
    if (Array.isArray(v) && v.length) {
      ride.track = v
      break
    }
    if (typeof v === 'string' && v.includes(',')) {
      const { track, speeds } = parseTrailString(v)
      if (track.length) ride.track = track
      if (speeds.length) {
        ride.speed_samples = speeds
        ride.max_speed_kmh = Math.round(Math.max(...speeds) * 100) / 100
        ride.avg_speed_kmh =
          Math.round((speeds.reduce((a, b) => a + b, 0) / speeds.length) * 100) / 100
      }
      break
    }
  }
}

export type VehicleInfo = { sn: string; name: string; vehicle_type: string }

export function parseVehicles(lst: Record<string, unknown>[]): VehicleInfo[] {
  const out: VehicleInfo[] = []
  for (const v of lst) {
    const sn = String(v.wnumber || v.sn || v.serial || '').trim()
    if (!sn) continue
    const vt = v.vehicle_type
    out.push({
      sn,
      name: String(v.vehicle_name || v.name || ''),
      vehicle_type: vt != null ? String(vt) : '112',
    })
  }
  return out
}

export function monthRange(fromYm: number, toYm: number): number[] {
  let y = Math.floor(fromYm / 100)
  let m = fromYm % 100
  const y1 = Math.floor(toYm / 100)
  const m1 = toYm % 100
  const months: number[] = []
  while (y < y1 || (y === y1 && m <= m1)) {
    months.push(y * 100 + m)
    m++
    if (m === 13) {
      m = 1
      y++
    }
  }
  return months
}

export function newDeviceId(): string {
  return randomHex(16)
}
