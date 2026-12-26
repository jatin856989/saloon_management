// Compresses built files once, at the highest level, so servers never spend time on it.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
for (const f of readdirSync('dist', { recursive: true })) {
  if (!/\.(js|css|svg|json)$/.test(f)) continue;
  const p = join('dist', f), data = readFileSync(p);
  if (data.length < 1024) continue;
  writeFileSync(`${p}.br`, brotliCompressSync(data));
  writeFileSync(`${p}.gz`, gzipSync(data, { level: 9 }));
}
