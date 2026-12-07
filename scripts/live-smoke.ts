import { readFileSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import {
  vehicles,
  parseVehicles,
  travelList,
  travelDetail,
  tokensValid,
  businessLogin,
  enrichRideFromDetail,
  normalizeRide,
} from '../src/lib/ninebotApi'

const tokens = JSON.parse(
  readFileSync(join(homedir(), '.config/ninebot/tokens.json'), 'utf8'),
)
const cfg = JSON.parse(
  readFileSync(join(homedir(), '.config/ninebot/config.json'), 'utf8'),
)

console.log('valid', tokensValid(tokens), 'uid', tokens.business_uid)
if (!tokens.business_uid) {
  await businessLogin(tokens, cfg.device_id)
  console.log('biz_uid', tokens.business_uid)
}

const lst = await vehicles(tokens, cfg.device_id)
const vs = parseVehicles(lst)
console.log(
  'vehicles',
  vs.map((v) => `${v.name || '?'} ${v.sn} type=${v.vehicle_type}`).join(' | '),
)
if (!vs.length) throw new Error('no vehicles')

const v = vs.find((x) => /mix/i.test(x.name)) || vs[0]!
const now = new Date()
const ym = String(now.getFullYear() * 100 + (now.getMonth() + 1))
const data = await travelList(tokens, cfg.device_id, v.sn, ym, v.vehicle_type)
const list = (data.list || data.travels || data.records || []) as Record<
  string,
  unknown
>[]
console.log('month', ym, 'sn', v.sn, 'rides', Array.isArray(list) ? list.length : 0)

if (Array.isArray(list) && list.length) {
  const ride = normalizeRide(list[0]!, v.sn, v.name)
  console.log(
    'list_max',
    ride.max_speed_kmh,
    'dist',
    ride.distance_km,
    'id',
    ride.travel_id,
  )
  if (ride.travel_id) {
    const det = await travelDetail(
      tokens,
      cfg.device_id,
      v.sn,
      ride.travel_id,
      v.vehicle_type,
    )
    enrichRideFromDetail(ride, det)
    console.log(
      'detail_max',
      ride.max_speed_kmh,
      'samples',
      ride.speed_samples?.length || 0,
      'track',
      ride.track?.length || 0,
    )
  }
}

console.log('LIVE_OK')
