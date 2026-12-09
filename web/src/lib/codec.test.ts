import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decode, decodeEncrypted, encode, encodeEncrypted } from './codec';

const payload = {
  v: 1 as const,
  title: '测试标题',
  html: '<p>你好，世界</p>',
  ts: 1700000000000,
};

describe('codec', () => {
  it('round-trips a plain payload', async () => {
    const encoded = await encode(payload);
    expect(encoded.startsWith('1.')).toBe(true);
    const decoded = await decode(encoded);
    expect('__enc' in decoded).toBe(false);
    if (!('__enc' in decoded)) {
      expect(decoded.title).toBe(payload.title);
      expect(decoded.html).toBe(payload.html);
      expect(decoded.ts).toBe(payload.ts);
    }
  });

  it('round-trips an encrypted payload', async () => {
    const encoded = await encodeEncrypted(payload, 'test123');
    expect(encoded.startsWith('2.')).toBe(true);
    const decoded = await decode(encoded);
    expect('__enc' in decoded).toBe(true);
    if ('__enc' in decoded) {
      const unlocked = await decodeEncrypted(decoded.__enc, 'test123');
      expect(unlocked.title).toBe(payload.title);
      expect(unlocked.html).toBe(payload.html);
    }
  });

  it('rejects a wrong password', async () => {
    const encoded = await encodeEncrypted(payload, 'test123');
    const decoded = await decode(encoded);
    if (!('__enc' in decoded)) throw new Error('expected encrypted payload');
    await expect(decodeEncrypted(decoded.__enc, 'wrong')).rejects.toThrow('密码错误');
  });

  it('rejects malformed links', async () => {
    await expect(decode('not-a-link')).rejects.toThrow('链接格式不正确');
  });

  it('decodes a real legacy share payload', async () => {
    const raw = readFileSync(resolve(process.cwd(), '../shares/n5fa0ca1ef3.json'), 'utf8');
    const json = JSON.parse(raw) as { e: string };
    const decoded = await decode(json.e);
    if ('__enc' in decoded) throw new Error('expected a plaintext legacy payload');
    expect(decoded.v).toBe(1);
    expect(typeof decoded.title).toBe('string');
    expect(typeof decoded.html).toBe('string');
  });
});
