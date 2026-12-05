// Scans public/data/maps/*/ and writes public/data/index.json (generated, not committed).
// Runs before `dev` and `build`, so a GPX uploaded to a map's tracks/ folder on GitHub appears after the Pages rebuild.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = 'public/data';
const mapsDir = join(root, 'maps');
const maps = [];
const problems = [];

for (const slug of existsSync(mapsDir) ? readdirSync(mapsDir).sort() : []) {
  const dir = join(mapsDir, slug);
  const metaPath = join(dir, 'map.json');
  if (!existsSync(metaPath)) continue;
  let meta;
  try {
    meta = JSON.parse(readFileSync(metaPath, 'utf8'));
  } catch (err) {
    problems.push(`${metaPath}: ${err.message}`);
    continue;
  }
  if (meta.version !== 1 || !meta.image || !existsSync(join(dir, meta.image))) {
    problems.push(`${metaPath}: needs version 1 and an existing image file`);
    continue;
  }
  const tracksDir = join(dir, 'tracks');
  const tracks = existsSync(tracksDir)
    ? readdirSync(tracksDir).filter((f) => f.toLowerCase().endsWith('.gpx')).sort()
    : [];
  maps.push({ slug, name: meta.name ?? slug, date: meta.date ?? null, tracks });
}

maps.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.name.localeCompare(b.name));
writeFileSync(join(root, 'index.json'), JSON.stringify({ version: 1, maps }, null, 2) + '\n');
console.log(`data/index.json: ${maps.length} map(s), ${maps.reduce((n, m) => n + m.tracks.length, 0)} track(s)`);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
