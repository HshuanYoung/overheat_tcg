import { build } from 'esbuild';

await build({
  entryPoints: ['server/client_auth.ts'],
  outfile: 'build/p4/auth.cjs',
  bundle: true,
  external: ['./card_loader'],
  packages: 'external',
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  logLevel: 'info',
});
