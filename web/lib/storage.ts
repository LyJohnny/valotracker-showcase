// Key/value JSON storage.
// - Local (default): files under web/.data (gitignored).
// - Cloud: Supabase, when SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY + VSHOP_DB_SECRET are set.
//   Tables are unreachable with the publishable key; access goes through two SECURITY DEFINER
//   functions that check VSHOP_DB_SECRET (see supabase/migration.sql).
// Secret values (the Riot cookie jar) are AES-256-GCM encrypted when VSHOP_ENCRYPTION_KEY is set.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = path.join(process.cwd(), '.data');
const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, VSHOP_DB_SECRET, VSHOP_ENCRYPTION_KEY } = process.env;
const remote = Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY && VSHOP_DB_SECRET);

async function rpc(fn: string, args: Record<string, unknown>) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY!, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_secret: VSHOP_DB_SECRET, ...args }),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Storage ${fn} failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export async function readJson<T>(name: string): Promise<T | null> {
  if (remote) return (await rpc('vshop_get', { p_key: name })) as T | null;
  try {
    return JSON.parse(await fs.readFile(path.join(DATA_DIR, name), 'utf8')) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

export async function writeJson(name: string, data: unknown) {
  if (remote) {
    await rpc('vshop_put', { p_key: name, p_value: data });
    return;
  }
  const file = path.join(DATA_DIR, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  // Write-then-rename so a crash mid-write can't corrupt the session cookies. The temp name is
  // unique because two requests can write the same key at once, and one would rename the other's away.
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2));
  await fs.rename(tmp, file);
}

interface Sealed { v: 1; iv: string; tag: string; data: string }
const key = () => Buffer.from(VSHOP_ENCRYPTION_KEY!, 'base64');

export async function readSecret<T>(name: string): Promise<T | null> {
  const stored = await readJson<T | Sealed>(name);
  if (!stored || !(typeof stored === 'object' && 'v' in stored && 'iv' in stored)) return stored as T | null;
  if (!VSHOP_ENCRYPTION_KEY) throw new Error(`${name} is encrypted but VSHOP_ENCRYPTION_KEY is not set`);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(stored.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(stored.tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(stored.data, 'base64')), decipher.final()]);
  return JSON.parse(plain.toString('utf8')) as T;
}

export async function writeSecret(name: string, data: unknown) {
  if (!VSHOP_ENCRYPTION_KEY) return writeJson(name, data);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  const sealed: Sealed = { v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: enc.toString('base64') };
  return writeJson(name, sealed);
}
