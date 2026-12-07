/**
 * 九号出行网易加密层 —— TypeScript 移植（对齐 ninebot_crypto.py）
 */
import forge from 'node-forge'

const CHARSET_KREQ =
  "!\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~"
const CHARSET_KEYDATA4 =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789;-_.,+/'
const CHARSET_HEX = '0123456789abcdef'

export const RSA_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDT3m0c/8y9c13PzaFbATEg+Zwd
kpPcCy0V21VKBBSx16ckVtLERAQ7EH8d6DqgEbyzayAwlQd1gDhUmx27hDWafXr9
/evUZkkBegcsNnKrIlh93lPKccjk+LDXS1TnDIIFiTlSbNnaYwehI/9pUbKCI3h7
yE0pum6hJh/9QtGPlwIDAQAB
-----END PUBLIC KEY-----`

export const WIRE_P = '101'
export const WIRE_T = '0'
export const PLATFORM = 2

function rol32(v: number, n: number): number {
  n %= 32
  return ((v << n) | (v >>> (32 - n))) >>> 0
}

function rol8acc(s: Uint8Array): number {
  let v = 0
  for (let i = 0; i < s.length; i++) {
    v = (rol32(v, 8) ^ s[i]) >>> 0
  }
  return v >>> 0
}

function randInt(bound: number): number {
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  return buf[0]! % bound
}

export function randHex(n: number): string {
  let out = ''
  for (let i = 0; i < n; i++) out += CHARSET_HEX[randInt(16)]
  return out
}

export function randCharset(n: number, charset: string): string {
  let out = ''
  for (let i = 0; i < n; i++) out += charset[randInt(charset.length)]
  return out
}

export function genKreq(): Uint8Array {
  return new TextEncoder().encode(randCharset(16, CHARSET_KREQ))
}

export function genKeyData(): [string, string, string, string] {
  return [randHex(11), randHex(11), randHex(10), randCharset(8, CHARSET_KEYDATA4)]
}

export function genNonce(): string {
  const raw = new Uint8Array(16)
  crypto.getRandomValues(raw)
  const h = Array.from(raw, (b) => b.toString(16).padStart(2, '0')).join('')
  return h.slice(0, 2).toLowerCase() + h.slice(2).toUpperCase()
}

export function deriveKey(a: Uint8Array, b: Uint8Array, c: Uint8Array, d: Uint8Array): Uint8Array {
  const A = rol8acc(a)
  const B = rol8acc(b)
  const C = rol8acc(c)
  const D = rol8acc(d)
  const x = (A ^ C) >>> 0
  const y = (B ^ D) >>> 0
  const fx = (rol32(x, 8) ^ x ^ rol32(x, 24)) >>> 0
  const gy = (rol32(y, 8) ^ y ^ rol32(y, 24)) >>> 0
  const a1 = (A ^ gy) >>> 0
  const b1 = (B ^ fx) >>> 0
  const c1 = (C ^ gy) >>> 0
  const d1 = (D ^ fx) >>> 0
  const out3 = ((c1 & b1) ^ a1) >>> 0
  const tmp = (~(c1 ^ d1 ^ ((c1 | d1) ^ b1))) >>> 0
  const out2 = (out3 ^ tmp) >>> 0
  const out1 = ((tmp | out3) ^ ((c1 | d1) ^ b1)) >>> 0
  const out0 = ((~((c1 | d1) ^ b1) & out2) ^ d1) >>> 0
  const out = new Uint8Array(16)
  const view = new DataView(out.buffer)
  view.setUint32(0, out0, true)
  view.setUint32(4, out1, true)
  view.setUint32(8, out2, true)
  view.setUint32(12, out3, true)
  return out
}

export function androidB64(data: Uint8Array): string {
  if (!data.length) return ''
  let bin = ''
  for (let i = 0; i < data.length; i++) bin += String.fromCharCode(data[i]!)
  const b = btoa(bin)
  const lines: string[] = []
  for (let i = 0; i < b.length; i += 76) lines.push(b.slice(i, i + 76))
  return lines.join('\n') + '\n'
}

function jsonEscape(s: string): string {
  let out = '"'
  for (const ch of s) {
    if (ch === '"') out += '\\"'
    else if (ch === '\\') out += '\\\\'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else out += ch
  }
  return out + '"'
}

export function buildWrapper(
  data: Uint8Array,
  kd1: string,
  kd2: string,
  kd3: string,
  kd4: string,
  platform = PLATFORM,
  timestamp?: number,
  timestampSeconds = true,
): string {
  const ts =
    timestamp ?? (timestampSeconds ? Math.floor(Date.now() / 1000) : Date.now())
  return (
    '{\n' +
    '\t"data" : ' +
    jsonEscape(androidB64(data)) +
    ',\n' +
    '\t"keyDataFour" : "' +
    kd4 +
    '",\n' +
    '\t"keyDataOne" : "' +
    kd1 +
    '",\n' +
    '\t"keyDataThree" : "' +
    kd3 +
    '",\n' +
    '\t"keyDataTwo" : "' +
    kd2 +
    '",\n' +
    '\t"platform" : ' +
    String(platform) +
    ',\n' +
    '\t"timeStamp" : ' +
    String(ts) +
    '\n}\n'
  )
}

type JsonVal = string | number | boolean | null | JsonVal[] | { [k: string]: JsonVal }

function goJsonVal(v: JsonVal): string {
  if (typeof v === 'string') return jsonEscape(v)
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'number') return String(v)
  if (v === null) return 'null'
  if (Array.isArray(v)) return '[' + v.map(goJsonVal).join(',') + ']'
  if (typeof v === 'object') {
    return (
      '{' +
      Object.keys(v)
        .map((k) => jsonEscape(k) + ':' + goJsonVal(v[k]!))
        .join(',') +
      '}'
    )
  }
  return jsonEscape(String(v))
}

function goJsonDumps(d: Record<string, JsonVal>): string {
  return (
    '{' +
    Object.keys(d)
      .map((k) => jsonEscape(k) + ':' + goJsonVal(d[k]!))
      .join(',') +
    '}'
  )
}

export function md5Hex(data: string | Uint8Array): string {
  const md = forge.md.md5.create()
  if (typeof data === 'string') {
    md.update(data, 'utf8')
  } else {
    let bin = ''
    for (let i = 0; i < data.length; i++) bin += String.fromCharCode(data[i]!)
    md.update(bin)
  }
  return md.digest().toHex()
}

export function buildInner(params: Record<string, JsonVal>): string {
  const copy: Record<string, JsonVal> = { ...params }
  const innerNoCc = goJsonDumps(copy)
  copy.checkcode = md5Hex(innerNoCc).toUpperCase()
  return goJsonDumps(copy)
}

function asBufferSource(u8: Uint8Array): ArrayBuffer {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer
}

async function aesCbcEncrypt(key: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    asBufferSource(key),
    { name: 'AES-CBC' },
    false,
    ['encrypt'],
  )
  const iv = new Uint8Array(16)
  const buf = await crypto.subtle.encrypt(
    { name: 'AES-CBC', iv },
    cryptoKey,
    asBufferSource(plaintext),
  )
  return new Uint8Array(buf)
}

async function aesCbcDecrypt(key: Uint8Array, ciphertext: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    asBufferSource(key),
    { name: 'AES-CBC' },
    false,
    ['decrypt'],
  )
  const iv = new Uint8Array(16)
  const buf = await crypto.subtle.decrypt(
    { name: 'AES-CBC', iv },
    cryptoKey,
    asBufferSource(ciphertext),
  )
  return new Uint8Array(buf)
}

function rsaEncrypt(pubPem: string, data: Uint8Array): Uint8Array {
  const pub = forge.pki.publicKeyFromPem(pubPem)
  const bin = String.fromCharCode(...data)
  const enc = pub.encrypt(bin, 'RSAES-PKCS1-V1_5')
  const out = new Uint8Array(enc.length)
  for (let i = 0; i < enc.length; i++) out[i] = enc.charCodeAt(i)
  return out
}

function b64Encode(data: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < data.length; i++) bin += String.fromCharCode(data[i]!)
  return btoa(bin)
}

function b64Decode(s: string): Uint8Array {
  const bin = atob(s.replace(/\s/g, ''))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export type WireSecrets = {
  aes_key: Uint8Array
  kd1: string
  kd2: string
  kd3: string
  kd4: string
}

export type WireBody = { d: string; h: string; k: string; p: string; t: string }

export async function encryptRequest(
  data: Uint8Array,
  aesKey: Uint8Array,
  kd1: string,
  kd2: string,
  kd3: string,
  kd4: string,
  platform = PLATFORM,
  timestamp?: number,
  timestampSeconds = true,
): Promise<WireBody> {
  const wrapper = new TextEncoder().encode(
    buildWrapper(data, kd1, kd2, kd3, kd4, platform, timestamp, timestampSeconds),
  )
  const dRaw = await aesCbcEncrypt(aesKey, wrapper)
  const h = md5Hex(wrapper)
  const kRaw = rsaEncrypt(RSA_PUBLIC_KEY_PEM, aesKey)
  return {
    d: b64Encode(dRaw),
    h,
    k: b64Encode(kRaw),
    p: WIRE_P,
    t: WIRE_T,
  }
}

export async function buildRequest(
  data: Uint8Array,
  platform = PLATFORM,
  timestamp?: number,
  timestampSeconds = true,
): Promise<[WireBody, WireSecrets]> {
  const aes_key = genKreq()
  const [kd1, kd2, kd3, kd4] = genKeyData()
  const body = await encryptRequest(
    data,
    aes_key,
    kd1,
    kd2,
    kd3,
    kd4,
    platform,
    timestamp,
    timestampSeconds,
  )
  return [body, { aes_key, kd1, kd2, kd3, kd4 }]
}

export async function decryptWireResponse(
  respBody: { r: string },
  secrets: WireSecrets,
): Promise<Uint8Array> {
  const r = b64Decode(respBody.r)
  const key = deriveKey(
    new TextEncoder().encode(secrets.kd1),
    new TextEncoder().encode(secrets.kd2),
    new TextEncoder().encode(secrets.kd3),
    new TextEncoder().encode(secrets.kd4),
  )
  const plain = await aesCbcDecrypt(key, r)
  const w = JSON.parse(new TextDecoder().decode(plain)) as { data?: string }
  if (!w || typeof w.data !== 'string') throw new Error("missing 'data' field in wrapper")
  return b64Decode(w.data.trim())
}

/** 自检向量（与 Python unicorn 验证一致） */
export function selfCheckCrypto(): void {
  const tv = deriveKey(
    new TextEncoder().encode('abcdefghijklm'),
    new TextEncoder().encode('0123456789ab'),
    new TextEncoder().encode('XYZ'),
    new TextEncoder().encode('ninebot!'),
  )
  const hex = Array.from(tv, (b) => b.toString(16).padStart(2, '0')).join('')
  if (hex !== '82ffe6a8cbb9a4ffdbf791a74e37176e') {
    throw new Error('deriveKey vector mismatch: ' + hex)
  }
  if (androidB64(new TextEncoder().encode('hello')) !== 'aGVsbG8=\n') {
    throw new Error('androidB64 mismatch')
  }
}
