// Browser smoke test on the built app (run `npm run build` first).
// Needs samples/: map.jpg, coords_PN26_utm29n.csv, sample-a.gpx, sample-b.gpx (see docs/STATUS.md).
// Uses the locally installed Google Chrome through playwright-core.
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const S = 'samples';
const PN26 = { start: [598260.59, 4403052.95], startPx: [369, 839], mpp: (16362 * 0.0254) / 100, angle: 0.56 };
const coords = Object.fromEntries(readFileSync(`${S}/coords_PN26_utm29n.csv`, 'utf8').trim().split(/\r?\n/)
  .map((l) => { const [c, e, n] = l.split(','); return [c, [Number(e), Number(n)]]; }));

// Independent reference: RogainingRoutes UTM → pixel.
function rrPixel([e, n]) {
  const px = (e - PN26.start[0]) / PN26.mpp + PN26.startPx[0];
  const py = -(n - PN26.start[1]) / PN26.mpp + PN26.startPx[1];
  const a = (PN26.angle * Math.PI) / 180, dx = px - PN26.startPx[0], dy = py - PN26.startPx[1];
  return [PN26.startPx[0] + Math.cos(a) * dx - Math.sin(a) * dy, PN26.startPx[1] + Math.sin(a) * dx + Math.cos(a) * dy];
}

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };

const server = await preview({ preview: { port: 4179, strictPort: true }, logLevel: 'silent' });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 2000, height: 1300 }, acceptDownloads: true });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });

async function loadMap() {
  await page.goto('http://localhost:4179/');
  await page.setInputFiles('#image-input', `${S}/map.jpg`);
  await page.waitForSelector('img.leaflet-image-layer');
  await page.waitForTimeout(500);
}
async function clickImagePixel([x, y]) {
  const box = await page.locator('img.leaflet-image-layer').boundingBox();
  await page.mouse.click(box.x + (x * box.width) / 2324, box.y + (y * box.height) / 1577);
}
const summary = () => page.locator('#calibration-summary').textContent();
function parseSummary(text) {
  const m = /([\d.]+) м\/px, поворот (-?[\d.]+)°, СКО ([\d.]+) м по (\d+)/.exec(text ?? '');
  return m && { mpp: +m[1], rot: +m[2], rms: +m[3], n: +m[4] };
}

await loadMap();
check('map image loaded', (await page.locator('#image-info').textContent()).includes('2324×1577'));

await page.setInputFiles('#controls-input', `${S}/coords_PN26_utm29n.csv`);
await page.fill('#zone-input', '29N');
await page.press('#zone-input', 'Tab');
check('controls listed', (await page.locator('#controls-list .item').count()) === 40);

const codes = ['start', '121', '101', '102', '111'].concat(Object.keys(coords).filter((c) => !['start', '121', '101', '102', '111'].includes(c)).slice(0, 5));
for (const code of codes) {
  await page.locator('#controls-list .item').filter({ has: page.locator('span.grow', { hasText: new RegExp(`^${code}$`) }) }).click();
  await clickImagePixel(rrPixel(coords[code]));
}
const fit = parseSummary(await summary());
check('helmert fit matches PN26 reference', !!fit && Math.abs(fit.mpp - PN26.mpp) / PN26.mpp < 0.01 && Math.abs(fit.rot - PN26.angle) < 0.2 && fit.rms < 10 && fit.n === codes.length,
  JSON.stringify(fit));
const labelCount = await page.locator('.control-label').count();
check('all controls drawn from the fit', labelCount === 40, `labels: ${labelCount}`);

await page.setInputFiles('#tracks-input', [`${S}/sample-a.gpx`, `${S}/sample-b.gpx`]);
await page.waitForTimeout(300);
check('two tracks listed', (await page.locator('#tracks-list .item').count()) === 2,
  (await page.locator('#tracks-list').innerText()).replace(/\s+/g, ' '));
check('two track lines drawn', (await page.locator('path.leaflet-interactive').count()) === 2);
await page.screenshot({ path: `${S}/smoke-tracks.png` });

await page.locator('#tracks-list .item').first().locator('input[type=checkbox]').uncheck();
check('track can be hidden', (await page.locator('path.leaflet-interactive').count()) === 1);

// ---- PNG export: native size, map pixels untouched except under the visible track
const [png] = await Promise.all([page.waitForEvent('download'), page.click('#image-export')]);
await png.saveAs(`${S}/smoke-export.png`);
const cmp = await page.evaluate(async ([pngB64, jpgB64]) => {
  const pixels = async (b64, type) => {
    const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    return { w: bmp.width, h: bmp.height, data: ctx.getImageData(0, 0, bmp.width, bmp.height).data };
  };
  const a = await pixels(pngB64, 'image/png');
  const b = await pixels(jpgB64, 'image/jpeg');
  let diff = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) diff++;
  }
  return { w: a.w, h: a.h, diffShare: diff / (a.w * a.h) };
}, [readFileSync(`${S}/smoke-export.png`).toString('base64'), readFileSync(`${S}/map.jpg`).toString('base64')]);
check('export keeps native size', cmp.w === 2324 && cmp.h === 1577, `${cmp.w}×${cmp.h}`);
check('export changes only track pixels', cmp.diffShare > 0.0005 && cmp.diffShare < 0.02, `${(cmp.diffShare * 100).toFixed(2)}% pixels changed`);

const [download] = await Promise.all([page.waitForEvent('download'), page.click('#calibration-export')]);
const calPath = `${S}/smoke.calibration.json`;
await download.saveAs(calPath);
const [wf] = await Promise.all([page.waitForEvent('download'), page.click('#worldfile-export')]);
await wf.saveAs(`${S}/smoke.jgw`);

await loadMap();
await page.setInputFiles('#calibration-input', calPath);
const again = parseSummary(await summary());
check('calibration restores after reload', !!again && again.mpp === fit.mpp && again.rot === fit.rot && again.n === fit.n, JSON.stringify(again));

// ---- library: save map, save one of two tracks, reload, reopen, delete
const libraryRows = () => page.locator('#library-list .item');
check('library starts empty', (await libraryRows().count()) === 0);
await page.fill('#map-name', 'PN26 test');
await page.click('#map-save');
await page.waitForFunction(() => document.querySelectorAll('#library-list .item').length === 1);
check('map saved to library', (await page.locator('#current-map').textContent()).includes('PN26 test'));
await page.setInputFiles('#tracks-input', [`${S}/sample-a.gpx`, `${S}/sample-b.gpx`]);
await page.waitForTimeout(300);
await page.locator('#tracks-list .item').first().locator('button', { hasText: '💾' }).click();
await page.waitForFunction(() => document.querySelector('#library-list .item')?.textContent?.includes('1 тр.'));
check('one track saved', true);

await page.reload();
await page.waitForFunction(() => document.querySelectorAll('#library-list .item').length === 1);
check('library survives reload', (await libraryRows().first().textContent()).includes('PN26 test'));
await libraryRows().first().click();
await page.waitForSelector('img.leaflet-image-layer');
await page.waitForTimeout(300);
const reopened = parseSummary(await summary());
check('reopened map keeps georeference', !!reopened && reopened.mpp === fit.mpp && reopened.n === fit.n, JSON.stringify(reopened));
check('reopened map has only the saved track', (await page.locator('#tracks-list .item').count()) === 1
  && (await page.locator('path.leaflet-interactive').count()) === 1);
check('save button idle when nothing changed', await page.locator('#map-save').isDisabled());

await page.locator('#points-list .item').first().locator('button').click();
check('edit marks map as changed', (await page.locator('#current-map').textContent()).includes('не сохранена'));
await page.click('#map-save');
await page.waitForFunction(() => !document.querySelector('#current-map')?.textContent?.includes('не сохранена'));

await page.locator('#tracks-list .item').first().locator('button', { hasText: '×' }).click();
await page.waitForFunction(() => document.querySelector('#library-list .item')?.textContent?.includes('0 тр.'));
await page.reload();
await page.waitForFunction(() => document.querySelectorAll('#library-list .item').length === 1);
await libraryRows().first().click();
await page.waitForSelector('img.leaflet-image-layer');
await page.waitForTimeout(300);
check('deleted track stays deleted', (await page.locator('#tracks-list .item').count()) === 0);
check('saved edit persisted', parseSummary(await summary())?.n === fit.n - 1);

await libraryRows().first().locator('button').click();
check('delete asks for confirmation', (await libraryRows().count()) === 1
  && (await libraryRows().first().locator('button').textContent()) === 'Удалить?');
await libraryRows().first().locator('button').click();
await page.waitForFunction(() => document.querySelectorAll('#library-list .item').length === 0);
check('map deleted', !(await page.locator('#library-empty').isHidden()));
await page.click('#map-new');
check('new map clears the workspace', (await page.locator('img.leaflet-image-layer').count()) === 0
  && (await page.locator('#points-list .item').count()) === 0);

// ---- published maps (public/data, built into dist/data)
await page.goto('http://localhost:4179/');
await page.waitForFunction(() => document.querySelectorAll('#published-list .item').length > 0);
const pubRow = page.locator('#published-list .item').filter({ hasText: 'Proença-a-Nova' });
check('published map listed', (await pubRow.count()) === 1, (await pubRow.first().innerText()).replace(/\s+/g, ' '));
await pubRow.click();
await page.waitForFunction(() => document.querySelector('#current-map')?.textContent?.includes('с сайта'));
await page.waitForTimeout(300);
check('published map opens with georeference', parseSummary(await summary())?.n === 40);
check('published track drawn', (await page.locator('#tracks-list .item').count()) === 1
  && (await page.locator('path.leaflet-interactive').count()) === 1);
check('URL points to the map', page.url().includes('?map=proenca-a-nova-2026'), page.url());

await page.goto('http://localhost:4179/?map=proenca-a-nova-2026');
await page.waitForFunction(() => document.querySelectorAll('#tracks-list .item').length === 1);
check('deep link opens the map', parseSummary(await summary())?.n === 40);

await page.setInputFiles('#tracks-input', [`${S}/sample-a.gpx`]);
await page.waitForTimeout(300);
const [zipDl] = await Promise.all([page.waitForEvent('download'), page.click('#site-export')]);
await zipDl.saveAs(`${S}/smoke-site.zip`);
const zip = await JSZip.loadAsync(readFileSync(`${S}/smoke-site.zip`));
const names = Object.keys(zip.files).filter((n) => !n.endsWith('/')).sort();
const meta = JSON.parse(await zip.file('proenca-a-nova-2026/map.json').async('string'));
check('site export has map folder with both tracks',
  JSON.stringify(names) === JSON.stringify([
    'proenca-a-nova-2026/map.jpg', 'proenca-a-nova-2026/map.json',
    'proenca-a-nova-2026/tracks/rogaine-de-proenca-a-nova.gpx', 'proenca-a-nova-2026/tracks/sample-a.gpx',
  ]) && meta.points.length === 40 && Object.keys(meta.tracks).length === 2, names.join(', '));

check('no console errors', errors.length === 0, errors.join(' | '));

await browser.close();
await new Promise((r) => server.httpServer.close(r));
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
