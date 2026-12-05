// Generates synthetic GPX tracks through PN26 controls (samples/ is not committed).
// Usage: node scripts/make-sample-gpx.mjs samples/coords_PN26_utm29n.csv samples
import { readFileSync, writeFileSync } from 'node:fs';
import proj4 from 'proj4';

const [csvPath, outDir] = process.argv.slice(2);
const utm = '+proj=utm +zone=29 +datum=WGS84 +units=m +no_defs';
const coords = Object.fromEntries(
  readFileSync(csvPath, 'utf8').trim().split(/\r?\n/).map((l) => {
    const [code, e, n] = l.split(',');
    return [code, [Number(e), Number(n)]];
  }),
);

function track(name, codes, startIso, paceSecPerKm) {
  const pts = codes.map((c) => coords[c]);
  let t = Date.parse(startIso);
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [e1, n1] = pts[i];
    const [e2, n2] = pts[i + 1];
    const dist = Math.hypot(e2 - e1, n2 - n1);
    const steps = Math.max(1, Math.round(dist / 40));
    for (let s = 0; s < steps; s++) {
      const k = s / steps;
      const wobble = Math.sin(k * Math.PI) * 60; // curved leg, like a real route choice
      const nx = -(n2 - n1) / dist, ny = (e2 - e1) / dist;
      const [lon, lat] = proj4(utm, 'WGS84', [e1 + (e2 - e1) * k + nx * wobble, n1 + (n2 - n1) * k + ny * wobble]);
      out.push(`<trkpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}"><time>${new Date(t).toISOString()}</time></trkpt>`);
      t += (dist / steps / 1000) * paceSecPerKm * 1000;
    }
  }
  const [lon, lat] = proj4(utm, 'WGS84', pts.at(-1));
  out.push(`<trkpt lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}"><time>${new Date(t).toISOString()}</time></trkpt>`);
  return `<?xml version="1.0"?>\n<gpx version="1.1" creator="sample"><trk><name>${name}</name><trkseg>\n${out.join('\n')}\n</trkseg></trk></gpx>\n`;
}

writeFileSync(`${outDir}/sample-a.gpx`, track('Sample A', ['start', '121', '111', '101', '102', 'start'], '2026-12-01T10:45:00Z', 480));
writeFileSync(`${outDir}/sample-b.gpx`, track('Sample B', ['start', '102', '101', '111', '121', 'start'], '2026-12-01T10:45:00Z', 420));
console.log('written sample-a.gpx, sample-b.gpx');
