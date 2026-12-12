import { generateKeyPairSync } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { describe, receive } from './p3-pack.mts';

const build = resolve(process.argv[2] ?? 'build/p1-native');
const executable = join(build, 'overheat_pack_swap' + (process.platform === 'win32' ? '.exe' : ''));
const original = await readFile(join(build, 'lua/p1.lua'));
const candidate = Buffer.from(original.toString()
  .replace('"p2.1"', '"p2.1-test"')
  .replace('"PickItem", 0, 1', '"PickItem", 1, 1'));
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const unrelated = generateKeyPairSync('ed25519').publicKey;
const base = describe('rules', 'p2.1', 1, original, privateKey);
const update = describe('rules', 'p2.1-test', 1, candidate, privateKey);
const directory = await mkdtemp(join(build, 'local-staging-'));
try {
  const installed = await receive(directory, 'rules', publicKey, base, 0, original);
  assert.ok(installed.file);
  await assert.rejects(receive(directory, 'rules', unrelated, base, 0, original), /Untrusted/);
  await assert.rejects(receive(directory, 'rules', publicKey,
    { ...base, manifest: base.manifest.replace('p2.1', 'p2.2') }, 0, original), /Untrusted/);
  await assert.rejects(receive(directory, 'rules', publicKey,
    describe('rules', 'future', 2, original, privateKey), 0, original), /Incompatible/);
  const damaged = Buffer.from(candidate);
  damaged[0] ^= 42;
  await assert.rejects(receive(directory, 'rules', publicKey, update, 0, damaged), /hash mismatch/);
  const pending = await receive(directory, 'rules', publicKey, update, 0, candidate.subarray(0, 113));
  assert.equal(pending.file, null);
  assert.equal(pending.offset, 113);
  await assert.rejects(receive(directory, 'rules', publicKey, update, 0, candidate), /offset/);
  const finished = await receive(directory, 'rules', publicKey, update, 113, candidate.subarray(113));
  assert.ok(finished.file);
  assert.deepEqual(await readFile(installed.file), original);
  assert.deepEqual(await readFile(finished.file), candidate);
  // The native executable consumes the actual staged bytes and simulates an
  // update between item selection and reordering. No test keys leave this process.
  console.log(execFileSync(executable, [installed.file, finished.file], { encoding: 'utf8', windowsHide: true }).trim());
  const cues = Buffer.from(JSON.stringify({ card: '205110041:U', event: 'interrupt', quality: 'low', durationMs: 160 }));
  const visual = describe('presentation', 'test-effects-1', 1, cues, privateKey);
  await assert.rejects(receive(directory, 'rules', publicKey, visual, 0, cues), /Incompatible/);
  const separate = await receive(directory, 'presentation', publicKey, visual, 0, cues);
  assert.ok(separate.file && separate.file !== finished.file);
  await writeFile(separate.file, 'damaged');
  await assert.rejects(receive(directory, 'presentation', publicKey, visual, 0, cues), /Corrupt cache/);
  assert.deepEqual(await readFile(installed.file), original);
  console.log('PASS local signing fixture, wrong key, metadata tamper, incompatible API, corruption, offset resume, isolated presentation cache');
  console.log('Built-in rules SHA256', installed.sha256);
} finally {
  await rm(directory, { recursive: true, force: true });
}
