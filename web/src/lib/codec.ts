import type { LegacyEnc, SharePayload } from '../types';

const te = new TextEncoder();
const td = new TextDecoder();

function b64u(bytes: Uint8Array): string {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CH)));
  }
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64u(str: string): Uint8Array {
  let s = str.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hasCompression(): boolean {
  return typeof CompressionStream !== 'undefined' && typeof Response !== 'undefined';
}

function asBufferSource(bytes: Uint8Array): BufferSource {
  return bytes as unknown as BufferSource;
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (!hasCompression()) return null;
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  writer.write(asBufferSource(bytes));
  writer.close();
  const ab = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(ab);
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (!hasCompression()) return null;
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(asBufferSource(bytes));
  writer.close();
  const ab = new Response(ds.readable).arrayBuffer();
  return new Uint8Array(await ab);
}

export async function encode(obj: SharePayload | Record<string, unknown>): Promise<string> {
  const bytes = te.encode(JSON.stringify(obj));
  const compressed = await deflate(bytes);
  if (compressed && compressed.length < bytes.length) return '1.d.' + b64u(compressed);
  return '1.r.' + b64u(bytes);
}

export async function decode(str: string): Promise<SharePayload | LegacyEnc> {
  if (str.indexOf('1.') === 0) {
    const kind = str.charAt(2);
    const bytes = unb64u(str.slice(4));
    if (kind === 'd') {
      const raw = await inflate(bytes);
      if (!raw) throw new Error('本浏览器不支持解压，请用 Chrome/Edge 打开');
      return JSON.parse(td.decode(raw)) as SharePayload;
    }
    return JSON.parse(td.decode(bytes)) as SharePayload;
  }
  if (str.indexOf('2.') === 0) return { __enc: unb64u(str.slice(2)) };
  throw new Error('链接格式不正确');
}

async function deriveKey(pw: string, salt: Uint8Array): Promise<CryptoKey> {
  const km = await crypto.subtle.importKey('raw', asBufferSource(te.encode(pw)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: asBufferSource(salt), iterations: 150000, hash: 'SHA-256' },
    km,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encodeEncrypted(obj: SharePayload | Record<string, unknown>, pw: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pw, salt);
  const plain = te.encode(JSON.stringify(obj));
  let payload: Uint8Array = plain;
  if (hasCompression()) {
    const compressed = await deflate(plain);
    if (compressed && compressed.length < plain.length) payload = compressed;
  }
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: asBufferSource(iv) }, key, asBufferSource(payload)),
  );
  const all = new Uint8Array(16 + 12 + ct.length);
  all.set(salt, 0);
  all.set(iv, 16);
  all.set(ct, 28);
  return '2.' + b64u(all);
}

export async function decodeEncrypted(buf: Uint8Array, pw: string): Promise<SharePayload> {
  if (buf.length < 28) throw new Error('链接不完整');
  const salt = buf.subarray(0, 16);
  const iv = buf.subarray(16, 28);
  const ct = buf.subarray(28);
  const key = await deriveKey(pw, salt);
  let plain: Uint8Array;
  try {
    plain = new Uint8Array(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv: asBufferSource(iv) }, key, asBufferSource(ct)),
    );
  } catch {
    throw new Error('密码错误');
  }
  if (plain.length && plain[0] !== 0x7b) {
    const inflated = await inflate(plain);
    if (inflated) plain = inflated;
  }
  return JSON.parse(td.decode(plain)) as SharePayload;
}

export const codec = { encode, decode, encodeEncrypted, decodeEncrypted, b64u, unb64u };
