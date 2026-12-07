import { selfCheckCrypto } from '../src/lib/ninebotCrypto'
import {
  passportSign,
  parseTrailString,
  normalizeRide,
  enrichRideFromDetail,
} from '../src/lib/ninebotApi'

selfCheckCrypto()

const sig = await passportSign('/v6/user/login', {
  app_version: '610063322',
  areaCode: '86',
  device: 'ANDROID',
  os: 'Android',
  os_language: 'zh-hans-cn',
  os_version: '13',
  password: 'endtoendpw1',
  timestamp: '1786095783403',
  username: 'e2etest',
})
const expect = '04c80df86771240724e875c511ef0d0af7511d74dea5d929d356c5a0302761a6'
if (sig !== expect) throw new Error('passport_sign mismatch: ' + sig)

const trail = '113.1,23.2,25.5,90;113.2,23.3,30.1,91'
const { track, speeds } = parseTrailString(trail)
if (track.length !== 2 || speeds[1] !== 30.1) throw new Error('trail parse fail')

const ride = normalizeRide(
  {
    travel_id: 't1',
    start_time_format: '2026-12-01 10:00:00',
    mileages: 3.2,
    duration: 600,
    speed: 28,
  },
  'SN1',
  'Nz MIX',
)
enrichRideFromDetail(ride, { trail })
if (!ride.speed_samples?.length || !ride.track?.length) {
  throw new Error('enrich trail failed')
}

console.log('SELF_OK')
