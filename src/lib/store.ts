import { Preferences } from '@capacitor/preferences'
import type { Ride, Tokens } from './ninebotApi'

const KEY_TOKENS = 'ninebot_tokens'
const KEY_DEVICE = 'ninebot_device_id'
const DB_NAME = 'ninebot-trips'
const DB_VER = 1

export async function saveTokens(tokens: Tokens): Promise<void> {
  tokens.saved_at = Math.floor(Date.now() / 1000)
  await Preferences.set({ key: KEY_TOKENS, value: JSON.stringify(tokens) })
}

export async function loadTokens(): Promise<Tokens | null> {
  const { value } = await Preferences.get({ key: KEY_TOKENS })
  if (!value) return null
  try {
    return JSON.parse(value) as Tokens
  } catch {
    return null
  }
}

export async function clearTokens(): Promise<void> {
  await Preferences.remove({ key: KEY_TOKENS })
}

export async function getOrCreateDeviceId(factory: () => string): Promise<string> {
  const { value } = await Preferences.get({ key: KEY_DEVICE })
  if (value) return value
  const id = factory()
  await Preferences.set({ key: KEY_DEVICE, value: id })
  return id
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('months')) {
        db.createObjectStore('months', { keyPath: 'key' })
      }
      if (!db.objectStoreNames.contains('rides')) {
        db.createObjectStore('rides', { keyPath: 'travel_id' })
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function cacheMonth(
  sn: string,
  ym: number,
  data: unknown,
): Promise<void> {
  const db = await openDb()
  const tx = db.transaction('months', 'readwrite')
  await idbReq(tx.objectStore('months').put({ key: `${sn}:${ym}`, sn, ym, data, at: Date.now() }))
  db.close()
}

export async function getCachedMonth(
  sn: string,
  ym: number,
): Promise<unknown | null> {
  const db = await openDb()
  const tx = db.transaction('months', 'readonly')
  const row = await idbReq<{ data: unknown } | undefined>(
    tx.objectStore('months').get(`${sn}:${ym}`),
  )
  db.close()
  return row?.data ?? null
}

export async function saveRide(ride: Ride): Promise<void> {
  if (!ride.travel_id) return
  const db = await openDb()
  const tx = db.transaction('rides', 'readwrite')
  await idbReq(tx.objectStore('rides').put(ride))
  db.close()
}

export async function saveRides(rides: Ride[]): Promise<void> {
  const db = await openDb()
  const tx = db.transaction('rides', 'readwrite')
  const store = tx.objectStore('rides')
  for (const r of rides) {
    if (r.travel_id) store.put(r)
  }
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
}

export async function loadAllRides(): Promise<Ride[]> {
  const db = await openDb()
  const tx = db.transaction('rides', 'readonly')
  const all = await idbReq<Ride[]>(tx.objectStore('rides').getAll())
  db.close()
  return all || []
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await openDb()
  const tx = db.transaction('meta', 'readwrite')
  await idbReq(tx.objectStore('meta').put({ key, value }))
  db.close()
}

export async function getMeta<T = unknown>(key: string): Promise<T | null> {
  const db = await openDb()
  const tx = db.transaction('meta', 'readonly')
  const row = await idbReq<{ value: T } | undefined>(tx.objectStore('meta').get(key))
  db.close()
  return row?.value ?? null
}
