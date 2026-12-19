// Build only the public, session-isolated simulator. No development endpoints.
import { build } from 'esbuild';
import { build as vite } from 'vite';
import { execFileSync } from 'node:child_process';
import { mkdirSync, copyFileSync, chmodSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const target = resolve(process.argv[2] || 'dist-hosted');
const runtime = join(target, 'runtime');
mkdirSync(runtime, { recursive: true });
const base = '/relay/';
process.env.VITE_RELAY_HOSTED = '1';
await vite({ base, build: { outDir: join(target, 'site/relay'), emptyOutDir: true } });
await build({
  entryPoints: ['server/hosted.js'], bundle: true, platform: 'node', format: 'cjs',
  target: 'node22', outfile: join(runtime, 'relay.cjs'),
});

if (!process.env.RELAY_MONGODB_URI) {
  const bin = join(runtime, 'mongod');
  const download = mkdtempSync(join(tmpdir(), 'relay-build-'));
  const file = 'mongodb-linux-x86_64-amazon2023-7.0.50';
  const archive = process.env.RELAY_BUILD_ARCHIVE || join(download, file + '.tgz');
  try {
    if (!process.env.RELAY_BUILD_ARCHIVE) {
      execFileSync('curl', ['-fsSL', '--retry', '2', '--max-time', '120',
        'https://fastdl.mongodb.org/linux/' + file + '.tgz', '-o', archive]);
    }
    const sha = createHash('sha256').update(readFileSync(archive)).digest('hex');
    if (sha !== '7de7096df01f95388b32c8c28c24e64e73bcd8bf88abf4ebb97536a374937287') {
      throw new Error('MongoDB archive checksum does not match the pinned distribution.');
    }
    execFileSync('tar', ['-xzf', archive, '-C', download, file + '/bin/mongod']);
    copyFileSync(join(download, file, 'bin/mongod'), bin);
    chmodSync(bin, 0o755);
  } finally {
    rmSync(download, { recursive: true, force: true });
  }
}
