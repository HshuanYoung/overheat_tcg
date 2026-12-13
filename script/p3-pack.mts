// Offline staging utility. Activation belongs to the native registry, never to
// the downloader. The caller supplies a trusted Ed25519 public key separately.
import { createHash, sign, verify, type KeyObject } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type Kind = 'rules' | 'units' | 'presentation';
type Metadata = { kind: Kind; version: string; api: number; bytes: number; sha256: string };
export type SignedPack = { manifest: string; signature: Buffer };
// The outer signature covers the boundary and both modules. Parse only after
// receiving and authenticating the complete unit release.
export function unitBundle(resonance: Buffer, support: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write('OHU1', 0, 'ascii');
  for (const [i, source] of [resonance, support].entries()) {
    if (!source.length || source.length > 16384) throw new Error('Invalid unit module size');
    header.writeUInt16BE(source.length, 4 + 2 * i);
  }
  return Buffer.concat([header, resonance, support]);
}
const limits: Record<Kind, number> = { rules: 16384, units: 8 + 2 * 16384, presentation: 64 * 1024 * 1024 };
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
export function describe(kind: Kind, version: string, api: number, payload: Buffer, signer: KeyObject): SignedPack {
  const manifest = JSON.stringify({ kind, version, api, bytes: payload.length, sha256: digest(payload) });
  return { manifest, signature: sign(null, Buffer.from(manifest), signer) };
}

function validate(pack: SignedPack, kind: Kind, key: KeyObject): Metadata {
  if (key.type !== 'public' || key.asymmetricKeyType !== 'ed25519' ||
      pack.manifest.length > 2048 || !verify(null, Buffer.from(pack.manifest), key, pack.signature))
    throw new Error('Untrusted manifest');
  const m: Metadata = JSON.parse(pack.manifest);
  if (m.api !== 1 || m.kind !== kind || typeof m.version !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(m.version) ||
      typeof m.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(m.sha256) ||
      !Number.isSafeInteger(m.bytes) || m.bytes < 1 || m.bytes > limits[kind])
    throw new Error('Incompatible manifest');
  return m;
}

async function existing(file: string): Promise<Buffer | null> {
  try { return await readFile(file); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
}

// One writer per content digest. Interrupted transfers can resume only at the
// current offset. A failed hash never replaces or activates a known good pack.
export async function receive(directory: string, kind: Kind, key: KeyObject, pack: SignedPack,
                              offset: number, chunk: Buffer) {
  const m = validate(pack, kind, key);
  const folder = join(directory, kind);
  await mkdir(folder, { recursive: true });
  const dest = join(folder, m.sha256);
  const partial = dest + '.part';
  const found = await existing(dest);
  if (found) {
    if (found.length !== m.bytes || digest(found) !== m.sha256) throw new Error('Corrupt cache');
    return { ...m, offset: m.bytes, file: dest };
  }
  const bytes = await stat(partial).then(file => file.size, (e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return 0;
    throw e;
  });
  if (offset !== bytes || chunk.length + bytes > m.bytes) throw new Error('Invalid resume offset');
  if (!chunk.length && bytes < m.bytes) return { ...m, offset: bytes, file: null };
  await writeFile(partial, chunk, { flag: bytes ? 'a' : 'wx' });
  const next = bytes + chunk.length;
  if (next < m.bytes) return { ...m, offset: next, file: null };
  const data = await readFile(partial);
  if (data.length !== m.bytes || digest(data) !== m.sha256) {
    await rm(partial);
    throw new Error('Payload hash mismatch');
  }
  await rename(partial, dest);
  return { ...m, offset: next, file: dest };
}
