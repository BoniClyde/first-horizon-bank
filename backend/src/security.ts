import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const token = () => randomBytes(32).toString('hex');
const derive = (password: string, salt: string) => new Promise<Buffer>((resolve, reject) => {
  scrypt(password, salt, 64, { N: 16384, r: 8, p: 5, maxmem: 64 * 1024 * 1024 },
    (error, key) => error ? reject(error) : resolve(key));
});
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return 'scrypt-v1$' + salt + '$' + (await derive(password, salt)).toString('hex');
}
export async function verifyPassword(password: string, stored: string) {
  const [version, salt, expected] = stored.split('$');
  if (version !== 'scrypt-v1' || !salt || !expected) return false;
  const actual = await derive(password, salt);
  const decoded = Buffer.from(expected, 'hex');
  return actual.length === decoded.length && timingSafeEqual(actual, decoded);
}
export function amountCents(value: unknown, maxCents = 10000000) {
  if (typeof value !== 'string' || value.length > 32 || !/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(value)) return null;
  const [whole, decimals = ''] = value.split('.');
  const exact = BigInt(whole) * 100n + BigInt(decimals.padEnd(2, '0'));
  if (exact < 1n || exact > BigInt(Number.MAX_SAFE_INTEGER) || exact > BigInt(maxCents)) return null;
  return Number(exact);
}
