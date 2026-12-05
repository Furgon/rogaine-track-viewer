import 'leaflet/dist/leaflet.css';
import './style.css';
import L from 'leaflet';
import {
  parseCalibrationFile, tiePoints, worldOf, type CalibrationFile, type CalibrationPoint,
} from '../core/calibration';
import { parseControlsCsv, parseControlsGpx, type Control, type ControlPosition } from '../core/controls';
import { parseGpxTrack, type Track } from '../core/gpx';
import { formatZone, parseZone, zoneForLatLon, type UtmZone } from '../core/projection';
import { trackDurationMs, trackLengthMetres, trackToPixels } from '../core/track-geometry';
import {
  describe, fitTransform, invertAffine, MIN_POINTS, residuals, rms,
  type Affine, type Pixel, type TransformKind,
} from '../core/transform';
import JSZip from 'jszip';
import { parsePublishedMap, slugify, type Manifest, type ManifestEntry, type PublishedMapFile } from '../core/published';
import { renderMapWithTracks } from './export-image';
import {
  deleteMap, deleteTrack, getMap, listMaps, newId, putMap, putTrack, requestPersistence,
  type SavedMap, type SavedMapSummary,
} from '../storage/library';

// ---------------------------------------------------------------- state

interface LoadedImage { name: string; url: string; blob: Blob; width: number; height: number }
/** savedId is set when the track is stored in the library under the open map. */
interface LoadedTrack {
  id: number; track: Track; gpx: string; color: string; visible: boolean; savedId: string | null;
  /** Loaded from the published site (data/maps/<slug>/tracks/<file>). */
  publishedFile: string | null;
}
type Mode = { type: 'idle' } | { type: 'control'; code: string } | { type: 'free'; pixel: Pixel | null };

const TRACK_COLORS = ['#e6194b', '#4363d8', '#3cb44b', '#f58231', '#911eb4', '#00a0b0', '#9a6324', '#000075'];

const state = {
  image: null as LoadedImage | null,
  controls: [] as Control[],
  zone: null as UtmZone | null,
  kind: 'helmert' as TransformKind,
  points: [] as CalibrationPoint[],
  mode: { type: 'idle' } as Mode,
  tracks: [] as LoadedTrack[],
  showControls: true,
  nextFreeId: 1,
  nextTrackId: 1,
  /** Library map currently open (null = unsaved work). */
  currentMap: null as { id: string; name: string; createdAt: number } | null,
  /** Georeference as last saved, to show unsaved changes. */
  savedSnapshot: '',
  library: [] as SavedMapSummary[],
  /** Map id whose delete button was pressed once and waits for confirmation. */
  confirmDeleteId: null as string | null,
  /** Maps published with the site (data/index.json). */
  published: [] as ManifestEntry[],
  /** Published map currently open, if any. */
  openPublished: null as { slug: string; name: string; date: string | null } | null,
};

const snapshot = () => JSON.stringify({ zone: state.zone, kind: state.kind, points: state.points, controls: state.controls });
const isDirty = () => state.currentMap !== null && snapshot() !== state.savedSnapshot;

/** Current fit, or null when there are not enough points / no zone. */
function currentTransform(): Affine | null {
  if (!state.zone || state.points.length < MIN_POINTS[state.kind]) return null;
  try {
    return fitTransform(tiePoints(state.points, state.zone), state.kind);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- dom helpers

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function showMessage(text: string, kind: 'info' | 'error' = 'info'): void {
  const box = $('message');
  box.textContent = text;
  box.className = `message${kind === 'error' ? ' error' : ''}`;
  box.hidden = !text;
}

function download(name: string, content: string | Blob, type: string): void {
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const parseXml = (text: string) => new DOMParser().parseFromString(text, 'application/xml');

// ---------------------------------------------------------------- map

// Image pixel (x right, y down) ↔ Leaflet CRS.Simple latLng (lat up).
const toLatLng = (p: Pixel) => L.latLng(-p.y, p.x);
const toPixel = (ll: L.LatLng): Pixel => ({ x: ll.lng, y: -ll.lat });

const map = L.map('map', { crs: L.CRS.Simple, minZoom: -4, maxZoom: 4, zoomSnap: 0.25, attributionControl: false });
map.setView([0, 0], 0);
let imageLayer: L.ImageOverlay | null = null;
const controlsLayer = L.layerGroup().addTo(map);
const tracksLayer = L.layerGroup().addTo(map);
const pointsLayer = L.layerGroup().addTo(map);

/**
 * Text label as a non-interactive divIcon marker. Permanent Leaflet tooltips are not used:
 * they stayed in the DOM after layerGroup.clearLayers() and piled up on every redraw.
 */
function textLabel(p: Pixel, text: string, className: string): L.Marker {
  const icon = L.divIcon({ className: `map-label ${className}`, html: escapeHtml(text), iconSize: undefined });
  return L.marker(toLatLng(p), { icon, interactive: false, keyboard: false });
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

function tieIcon(pending = false): L.DivIcon {
  return L.divIcon({ className: `tie-icon${pending ? ' pending' : ''}`, iconSize: [14, 14] });
}

map.on('click', (e: L.LeafletMouseEvent) => {
  if (!state.image) return;
  const pixel = toPixel(e.latlng);
  if (state.mode.type === 'control') {
    const control = state.controls.find((c) => c.code === (state.mode as { code: string }).code);
    if (!control) return;
    upsertPoint({ id: control.code, pixel, source: control.position });
    selectNextUnplacedControl(control.code);
  } else if (state.mode.type === 'free') {
    state.mode = { type: 'free', pixel };
    renderAll();
    $<HTMLInputElement>('free-point-coords').focus();
  }
});

function renderMap(): void {
  const t = currentTransform();
  map.getContainer().classList.toggle('placing', state.mode.type !== 'idle');

  // Calibration points: draggable markers.
  pointsLayer.clearLayers();
  for (const p of state.points) {
    const marker = L.marker(toLatLng(p.pixel), { icon: tieIcon(), draggable: true, title: p.id });
    const label = textLabel(p.pixel, p.id, 'tie-label');
    marker.on('drag', () => label.setLatLng(marker.getLatLng()));
    pointsLayer.addLayer(label);
    marker.on('dragend', () => {
      upsertPoint({ ...p, pixel: toPixel(marker.getLatLng()) });
    });
    pointsLayer.addLayer(marker);
  }
  if (state.mode.type === 'free' && state.mode.pixel) {
    pointsLayer.addLayer(L.marker(toLatLng(state.mode.pixel), { icon: tieIcon(true), interactive: false }));
  }

  // Controls predicted by the current fit: shows how well the map is tied.
  controlsLayer.clearLayers();
  if (t && state.zone && state.showControls) {
    for (const c of state.controls) {
      const px = invertAffine(t, worldOf(c.position, state.zone));
      L.circleMarker(toLatLng(px), { radius: 11, color: '#c000c0', weight: 2, fill: false, interactive: false })
        .addTo(controlsLayer);
      controlsLayer.addLayer(textLabel(px, c.code, 'control-label'));
    }
  }

  // Tracks.
  tracksLayer.clearLayers();
  if (t && state.zone) {
    for (const lt of state.tracks) {
      if (!lt.visible) continue;
      const latlngs = trackToPixels(lt.track, state.zone, t).map(toLatLng);
      L.polyline(latlngs, { color: lt.color, weight: 3, opacity: 0.85 })
        .bindTooltip(lt.track.name, { sticky: true })
        .addTo(tracksLayer);
    }
  }
}

// ---------------------------------------------------------------- actions

function showImage(blob: Blob, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      if (state.image) URL.revokeObjectURL(state.image.url);
      state.image = { name, url, blob, width: img.naturalWidth, height: img.naturalHeight };
      imageLayer?.remove();
      const bounds = L.latLngBounds(toLatLng({ x: 0, y: img.naturalHeight }), toLatLng({ x: img.naturalWidth, y: 0 }));
      imageLayer = L.imageOverlay(url, bounds).addTo(map);
      imageLayer.bringToBack();
      map.fitBounds(bounds);
      resolve();
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Не удалось открыть картинку ${name}`));
    };
    img.src = url;
  });
}

/** A new image starts a new (unsaved) map; tie points are kept so a calibration file can be loaded first. */
async function setImage(file: File): Promise<void> {
  await showImage(file, file.name);
  state.currentMap = null;
  setOpenPublished(null);
  for (const t of state.tracks) t.savedId = null;
  showMessage('');
  renderAll();
}

function setControls(controls: Control[], fileName: string): void {
  if (!controls.length) {
    showMessage(`В ${fileName} не найдено ни одного КП`, 'error');
    return;
  }
  state.controls = controls;
  const firstLatLon = controls.find((c) => c.position.kind === 'latlon');
  if (!state.zone && firstLatLon && firstLatLon.position.kind === 'latlon') {
    state.zone = zoneForLatLon(firstLatLon.position.latlon);
  }
  const needsZone = !state.zone && controls.some((c) => c.position.kind === 'utm');
  showMessage(
    needsZone
      ? `Загружено КП: ${controls.length}. Координаты в UTM — укажите зону (например, 29N).`
      : `Загружено КП: ${controls.length}.`,
  );
  // Re-bind existing control points to the new coordinates.
  state.points = state.points.map((p) => {
    const c = controls.find((x) => x.code === p.id);
    return c ? { ...p, source: c.position } : p;
  });
  state.mode = { type: 'control', code: controls[0].code };
  selectNextUnplacedControl(null);
}

function upsertPoint(point: CalibrationPoint): void {
  const i = state.points.findIndex((p) => p.id === point.id);
  if (i >= 0) state.points[i] = point;
  else state.points.push(point);
  renderAll();
}

function removePoint(id: string): void {
  state.points = state.points.filter((p) => p.id !== id);
  renderAll();
}

/** After placing a control, move the selection to the next control without a point. */
function selectNextUnplacedControl(afterCode: string | null): void {
  const placed = new Set(state.points.map((p) => p.id));
  const start = afterCode ? state.controls.findIndex((c) => c.code === afterCode) + 1 : 0;
  const ordered = [...state.controls.slice(start), ...state.controls.slice(0, start)];
  const next = ordered.find((c) => !placed.has(c.code));
  state.mode = next ? { type: 'control', code: next.code } : { type: 'idle' };
  renderAll();
}

/** "lat, lon" (degrees) or "easting northing" (UTM metres). */
function parseTypedCoords(text: string): ControlPosition | null {
  const nums = text.split(/[\s,;]+/).filter(Boolean).map(Number);
  if (nums.length !== 2 || nums.some((n) => !Number.isFinite(n))) return null;
  const [x, y] = nums;
  if (Math.abs(x) > 1000 || Math.abs(y) > 1000) return { kind: 'utm', world: { e: x, n: y } };
  if (Math.abs(x) > 90 || Math.abs(y) > 180) return null;
  return { kind: 'latlon', latlon: { lat: x, lon: y } };
}

function addFreePoint(): void {
  if (state.mode.type !== 'free' || !state.mode.pixel) {
    showMessage('Сначала кликните точку на карте.', 'error');
    return;
  }
  const source = parseTypedCoords($<HTMLInputElement>('free-point-coords').value);
  if (!source) {
    showMessage('Не понял координаты. Пример: «39.7712, -7.9311» или «598260 4403052».', 'error');
    return;
  }
  if (source.kind === 'latlon' && !state.zone) state.zone = zoneForLatLon(source.latlon);
  upsertPoint({ id: `P${state.nextFreeId++}`, pixel: state.mode.pixel, source });
  $<HTMLInputElement>('free-point-coords').value = '';
  state.mode = { type: 'idle' };
  showMessage('');
  renderAll();
}

function addTrack(
  gpx: string, fallbackName: string,
  opts: { color?: string; savedId?: string | null; publishedFile?: string | null; name?: string } = {},
): boolean {
  const track = parseGpxTrack(parseXml(gpx), fallbackName);
  if (!track.points.length) return false;
  if (opts.name) track.name = opts.name;
  const color = opts.color ?? TRACK_COLORS[(state.nextTrackId - 1) % TRACK_COLORS.length];
  state.tracks.push({
    id: state.nextTrackId++, track, gpx, color, visible: true,
    savedId: opts.savedId ?? null, publishedFile: opts.publishedFile ?? null,
  });
  if (!state.zone) state.zone = zoneForLatLon(track.points[0]);
  return true;
}

async function addTracks(files: File[]): Promise<void> {
  for (const file of files) {
    if (!addTrack(await file.text(), file.name.replace(/\.gpx$/i, ''))) showMessage(`В ${file.name} нет точек трека`, 'error');
  }
  if (!currentTransform()) showMessage('Треки загружены. Они появятся на карте после привязки.');
  else if (state.currentMap) showMessage('Трек добавлен. Чтобы он остался в карте, нажмите 💾 у трека.');
  renderAll();
}

async function exportImage(): Promise<void> {
  const t = currentTransform();
  const zone = state.zone;
  if (!state.image || !t || !zone) {
    showMessage('Сначала загрузите и привяжите карту.', 'error');
    return;
  }
  const visible = state.tracks.filter((lt) => lt.visible);
  if (!visible.length) {
    showMessage('Нет видимых треков для экспорта.', 'error');
    return;
  }
  const btn = $<HTMLButtonElement>('image-export');
  btn.disabled = true;
  showMessage('Готовлю картинку…');
  try {
    const png = await renderMapWithTracks(state.image.blob, visible.map((lt) => ({
      pixels: trackToPixels(lt.track, zone, t), color: lt.color,
    })));
    const base = (state.currentMap?.name ?? state.image.name.replace(/\.[^.]+$/, '')).replace(/[\\/:*?"<>|]/g, '_');
    download(`${base} — треки.png`, png, 'image/png');
    showMessage(`Сохранено: ${state.image.width}×${state.image.height} px, треков: ${visible.length}.`);
  } finally {
    btn.disabled = false;
  }
}

// ---------------------------------------------------------------- library

async function refreshLibrary(): Promise<void> {
  state.library = await listMaps();
  renderSidebar();
}

async function saveCurrentMap(): Promise<void> {
  if (!state.image) {
    showMessage('Сначала загрузите картинку карты.', 'error');
    return;
  }
  const nameInput = $<HTMLInputElement>('map-name');
  const name = nameInput.value.trim() || state.image.name.replace(/\.[^.]+$/, '');
  const now = Date.now();
  const saved: SavedMap = {
    id: state.currentMap?.id ?? newId(),
    name,
    createdAt: state.currentMap?.createdAt ?? now,
    updatedAt: now,
    image: state.image.blob,
    imageName: state.image.name,
    width: state.image.width,
    height: state.image.height,
    zone: state.zone,
    kind: state.kind,
    points: state.points,
    controls: state.controls,
  };
  await putMap(saved);
  const isNew = !state.currentMap;
  state.currentMap = { id: saved.id, name, createdAt: saved.createdAt };
  state.savedSnapshot = snapshot();
  nameInput.value = name;
  void requestPersistence();
  showMessage(isNew
    ? `Карта «${name}» сохранена. Треки сохраняются кнопкой 💾 у каждого трека.`
    : `Изменения карты «${name}» сохранены.`);
  await refreshLibrary();
  renderAll();
}

async function openMap(id: string): Promise<void> {
  const data = await getMap(id);
  if (!data) {
    showMessage('Карта не найдена в библиотеке.', 'error');
    await refreshLibrary();
    return;
  }
  const { map: m, tracks } = data;
  await showImage(m.image, m.imageName);
  state.currentMap = { id: m.id, name: m.name, createdAt: m.createdAt };
  state.zone = m.zone;
  state.kind = m.kind;
  state.points = m.points;
  state.controls = m.controls;
  state.mode = { type: 'idle' };
  state.nextFreeId = 1 + Math.max(0, ...m.points.map((p) => Number(/^P(\d+)$/.exec(p.id)?.[1] ?? 0)));
  state.tracks = [];
  for (const t of tracks) addTrack(t.gpx, t.name, { color: t.color, savedId: t.id });
  setOpenPublished(null);
  state.savedSnapshot = snapshot();
  state.confirmDeleteId = null;
  $<HTMLInputElement>('map-name').value = m.name;
  showMessage(`Открыта карта «${m.name}».`);
  renderAll();
}

async function removeMap(id: string): Promise<void> {
  if (state.confirmDeleteId !== id) {
    state.confirmDeleteId = id;
    renderSidebar();
    return;
  }
  await deleteMap(id);
  state.confirmDeleteId = null;
  if (state.currentMap?.id === id) {
    state.currentMap = null;
    for (const t of state.tracks) t.savedId = null;
  }
  showMessage('Карта удалена из библиотеки.');
  await refreshLibrary();
  renderAll();
}

function newMap(): void {
  if (state.image) URL.revokeObjectURL(state.image.url);
  imageLayer?.remove();
  imageLayer = null;
  Object.assign(state, {
    image: null, controls: [], zone: null, kind: 'helmert', points: [], mode: { type: 'idle' },
    tracks: [], nextFreeId: 1, currentMap: null, savedSnapshot: '', confirmDeleteId: null,
  });
  setOpenPublished(null);
  $<HTMLInputElement>('map-name').value = '';
  showMessage('');
  renderAll();
}

// ---------------------------------------------------------------- published maps (site data)

function setOpenPublished(entry: { slug: string; name: string; date: string | null } | null): void {
  state.openPublished = entry;
  const url = new URL(location.href);
  if (entry) url.searchParams.set('map', entry.slug);
  else url.searchParams.delete('map');
  history.replaceState(null, '', url);
}

async function loadPublishedList(): Promise<void> {
  try {
    const res = await fetch('data/index.json', { cache: 'no-cache' });
    state.published = res.ok ? ((await res.json()) as Manifest).maps : [];
  } catch {
    state.published = [];
  }
  renderSidebar();
}

async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

async function openPublished(slug: string): Promise<void> {
  const entry = state.published.find((m) => m.slug === slug);
  if (!entry) {
    showMessage(`Карта «${slug}» не найдена на сайте.`, 'error');
    return;
  }
  showMessage(`Загружаю «${entry.name}»…`);
  const base = `data/maps/${encodeURIComponent(slug)}/`;
  const meta = parsePublishedMap(await (await fetchOk(`${base}map.json`)).text());
  const image = await (await fetchOk(base + encodeURIComponent(meta.image))).blob();
  const gpxTexts = await Promise.all(entry.tracks.map(async (f) => (await fetchOk(`${base}tracks/${encodeURIComponent(f)}`)).text()));
  await showImage(image, meta.image);
  Object.assign(state, {
    currentMap: null, savedSnapshot: '', confirmDeleteId: null,
    zone: meta.zone, kind: meta.kind, points: meta.points, controls: meta.controls,
    mode: { type: 'idle' }, tracks: [],
    nextFreeId: 1 + Math.max(0, ...meta.points.map((p) => Number(/^P(\d+)$/.exec(p.id)?.[1] ?? 0))),
  });
  entry.tracks.forEach((file, i) => {
    const conf = meta.tracks?.[file] ?? {};
    addTrack(gpxTexts[i], file.replace(/\.gpx$/i, ''), { color: conf.color, name: conf.name, publishedFile: file });
  });
  setOpenPublished({ slug, name: meta.name, date: meta.date ?? null });
  $<HTMLInputElement>('map-name').value = meta.name;
  showMessage(`Открыта карта с сайта «${meta.name}», треков: ${entry.tracks.length}.`);
  renderAll();
}

/**
 * Zip with a ready folder for the site: <slug>/map.json, the image, tracks/*.gpx.
 * Unpack into public/data/maps/ of the repository and commit.
 */
async function exportForSite(): Promise<void> {
  if (!state.image || !currentTransform()) {
    showMessage('Сначала загрузите и привяжите карту.', 'error');
    return;
  }
  const name = $<HTMLInputElement>('map-name').value.trim()
    || state.openPublished?.name || state.currentMap?.name || state.image.name.replace(/\.[^.]+$/, '');
  const slug = state.openPublished?.slug ?? slugify(name);
  const ext = (/\.[a-z0-9]+$/i.exec(state.image.name)?.[0] ?? '.jpg').toLowerCase();
  const zip = new JSZip();
  const folder = zip.folder(slug)!;
  const used = new Set<string>();
  const trackMeta: NonNullable<PublishedMapFile['tracks']> = {};
  for (const lt of state.tracks) {
    let file = lt.publishedFile ?? `${slugify(lt.track.name, 'track')}.gpx`;
    for (let n = 2; used.has(file); n++) file = `${slugify(lt.track.name, 'track')}-${n}.gpx`;
    used.add(file);
    folder.file(`tracks/${file}`, lt.gpx);
    trackMeta[file] = { name: lt.track.name, color: lt.color };
  }
  const meta: PublishedMapFile = {
    version: 1, name, ...(state.openPublished?.date ? { date: state.openPublished.date } : {}),
    image: `map${ext}`, width: state.image.width, height: state.image.height,
    zone: state.zone, kind: state.kind, points: state.points, controls: state.controls, tracks: trackMeta,
  };
  folder.file('map.json', JSON.stringify(meta, null, 2) + '\n');
  folder.file(`map${ext}`, state.image.blob);
  download(`${slug}.zip`, await zip.generateAsync({ type: 'blob' }), 'application/zip');
  showMessage(`Скачан ${slug}.zip: распакуйте в public/data/maps/ репозитория и закоммитьте (или попросите Claude).`);
}

async function saveTrack(lt: LoadedTrack): Promise<void> {
  if (!state.currentMap) {
    showMessage('Сначала сохраните карту — треки хранятся внутри карты.', 'error');
    return;
  }
  const id = lt.savedId ?? newId();
  await putTrack({ id, mapId: state.currentMap.id, name: lt.track.name, color: lt.color, gpx: lt.gpx, createdAt: Date.now() });
  lt.savedId = id;
  await refreshLibrary();
  renderAll();
}

async function removeTrack(lt: LoadedTrack): Promise<void> {
  if (lt.savedId) await deleteTrack(lt.savedId);
  state.tracks = state.tracks.filter((x) => x !== lt);
  if (lt.savedId) await refreshLibrary();
  renderAll();
}

function exportCalibration(): void {
  if (!state.image || !state.zone || !state.points.length) {
    showMessage('Нечего сохранять: нужна карта, зона и точки привязки.', 'error');
    return;
  }
  const file: CalibrationFile = {
    version: 1,
    image: { name: state.image.name, width: state.image.width, height: state.image.height },
    zone: state.zone,
    kind: state.kind,
    points: state.points,
  };
  download(`${state.image.name.replace(/\.[^.]+$/, '')}.calibration.json`, JSON.stringify(file, null, 2), 'application/json');
}

function importCalibration(text: string): void {
  const data = parseCalibrationFile(text);
  state.zone = data.zone;
  state.kind = data.kind;
  state.points = data.points;
  state.mode = { type: 'idle' };
  state.nextFreeId = 1 + Math.max(0, ...data.points.map((p) => Number(/^P(\d+)$/.exec(p.id)?.[1] ?? 0)));
  const img = state.image;
  if (img && (img.width !== data.image.width || img.height !== data.image.height)) {
    showMessage(
      `Внимание: привязка сделана для картинки ${data.image.width}×${data.image.height}, а загружена ${img.width}×${img.height}.`,
      'error',
    );
  } else {
    showMessage(`Привязка загружена (${data.image.name}).`);
  }
  renderAll();
}

/** ESRI world file: parameters refer to the centre of the top-left pixel. */
function exportWorldFile(): void {
  const t = currentTransform();
  if (!t || !state.image || !state.zone) {
    showMessage('Сначала привяжите карту.', 'error');
    return;
  }
  const lines = [t.a, t.d, t.b, t.f, t.a * 0.5 + t.b * 0.5 + t.c, t.d * 0.5 + t.f * 0.5 + t.g];
  const base = state.image.name.replace(/\.[^.]+$/, '');
  download(`${base}.jgw`, lines.map((v) => v.toFixed(10)).join('\n') + '\n', 'text/plain');
  const epsg = (state.zone.south ? 32700 : 32600) + state.zone.zone;
  showMessage(`Сохранён ${base}.jgw. Система координат: EPSG:${epsg} (WGS 84 / UTM ${formatZone(state.zone)}).`);
}

async function handleFiles(files: File[]): Promise<void> {
  try {
    const tracks: File[] = [];
    for (const f of files) {
      const name = f.name.toLowerCase();
      if (f.type.startsWith('image/')) await setImage(f);
      else if (name.endsWith('.csv') || name.endsWith('.txt')) setControls(parseControlsCsv(await f.text()), f.name);
      else if (name.endsWith('.json')) importCalibration(await f.text());
      else if (name.endsWith('.gpx')) tracks.push(f);
      else showMessage(`Не знаю, что делать с ${f.name}`, 'error');
    }
    if (tracks.length) await addTracks(tracks);
  } catch (err) {
    reportError(err);
  }
}

// ---------------------------------------------------------------- sidebar rendering

function renderLibrary(): void {
  const current = state.currentMap;
  $('current-map').textContent = current
    ? `Открыта: «${current.name}»${isDirty() ? ' — привязка изменена, не сохранена' : ''}`
    : state.openPublished ? `Открыта с сайта: «${state.openPublished.name}»`
    : state.image ? 'Карта не сохранена' : '';
  $('published-list').replaceChildren(
    ...state.published.map((m) => {
      const row = el('div', { className: `item selectable${state.openPublished?.slug === m.slug ? ' selected' : ''}` }, [
        el('span', { className: 'grow', title: m.name }, [m.name]),
        el('span', { className: 'muted small' }, [`${m.tracks.length} тр.${m.date ? ` · ${m.date}` : ''}`]),
      ]);
      row.onclick = () => { void openPublished(m.slug).catch(reportError); };
      return row;
    }),
  );
  $('published-block').hidden = state.published.length === 0;
  $('map-save').textContent = current ? 'Сохранить изменения' : 'Сохранить карту';
  $<HTMLButtonElement>('map-save').disabled = !state.image || (current !== null && !isDirty() && $<HTMLInputElement>('map-name').value.trim() === current.name);
  $('library-list').replaceChildren(
    ...state.library.map((m) => {
      const confirming = state.confirmDeleteId === m.id;
      const del = el('button', { type: 'button', title: 'Удалить карту и её треки', className: confirming ? 'danger' : '' },
        [confirming ? 'Удалить?' : '×']);
      del.onclick = (e) => { e.stopPropagation(); void removeMap(m.id).catch(reportError); };
      const row = el('div', { className: `item selectable${current?.id === m.id ? ' selected' : ''}` }, [
        el('span', { className: 'grow', title: m.name }, [m.name]),
        el('span', { className: 'muted small' }, [`${m.trackCount} тр. · ${new Date(m.updatedAt).toLocaleDateString('ru-RU')}`]),
        del,
      ]);
      row.onclick = () => { void openMap(m.id).catch(reportError); };
      return row;
    }),
  );
  $('library-empty').hidden = state.library.length > 0;
}

function reportError(err: unknown): void {
  showMessage(`Ошибка: ${(err as Error).message}`, 'error');
}

function renderSidebar(): void {
  renderLibrary();
  const img = state.image;
  $('image-info').textContent = img ? `${img.name} — ${img.width}×${img.height} px` : 'Карта не загружена';

  const zoneInput = $<HTMLInputElement>('zone-input');
  if (document.activeElement !== zoneInput) zoneInput.value = state.zone ? formatZone(state.zone) : '';
  $<HTMLSelectElement>('kind-select').value = state.kind;

  // Controls list.
  const placed = new Set(state.points.map((p) => p.id));
  const selected = state.mode.type === 'control' ? state.mode.code : null;
  $('controls-list').replaceChildren(
    ...state.controls.map((c) => {
      const row = el('div', { className: `item selectable${c.code === selected ? ' selected' : ''}` }, [
        el('span', { className: 'grow' }, [c.code]),
        el('span', {}, [placed.has(c.code) ? '✓ привязан' : '—']),
      ]);
      row.onclick = () => {
        state.mode = { type: 'control', code: c.code };
        renderAll();
      };
      return row;
    }),
  );

  $('free-point-form').hidden = state.mode.type !== 'free';

  // Calibration summary + points with residuals.
  const t = currentTransform();
  const res = t && state.zone ? residuals(t, tiePoints(state.points, state.zone)) : [];
  const rmsValue = rms(res.map((r) => r.metres));
  const summary = $('calibration-summary');
  if (t) {
    const d = describe(t);
    const scale = state.kind === 'helmert'
      ? `${d.metresPerPixelX.toFixed(3)} м/px`
      : `${d.metresPerPixelX.toFixed(3)} × ${d.metresPerPixelY.toFixed(3)} м/px`;
    summary.textContent = `Привязано: ${scale}, поворот ${d.rotationDeg.toFixed(2)}°, СКО ${rmsValue.toFixed(1)} м по ${state.points.length} точкам`;
  } else if (state.points.length) {
    summary.textContent = !state.zone
      ? 'Укажите зону UTM.'
      : `Нужно минимум ${MIN_POINTS[state.kind]} точки (сейчас ${state.points.length}). Лучше 6–10 по всей карте.`;
  } else {
    summary.textContent = '';
  }
  const resById = new Map(res.map((r) => [r.id, r.metres]));
  const badLimit = Math.max(15, 3 * rmsValue);
  $('points-list').replaceChildren(
    ...state.points.map((p) => {
      const r = resById.get(p.id);
      const del = el('button', { type: 'button', title: 'Удалить точку' }, ['×']);
      del.onclick = () => removePoint(p.id);
      return el('div', { className: 'item' }, [
        el('span', { className: 'grow' }, [p.id]),
        el('span', { className: r !== undefined && r > badLimit && state.points.length > MIN_POINTS[state.kind] ? 'bad' : '' },
          [r === undefined ? '' : `${r.toFixed(1)} м`]),
        del,
      ]);
    }),
  );

  // Tracks.
  $('tracks-list').replaceChildren(
    ...state.tracks.map((lt) => {
      const visible = el('input', { type: 'checkbox', checked: lt.visible, title: 'Показать/скрыть' });
      visible.onchange = () => { lt.visible = visible.checked; renderAll(); };
      const color = el('input', { type: 'color', value: lt.color, title: 'Цвет' });
      color.oninput = () => { lt.color = color.value; renderMap(); };
      color.onchange = () => { if (lt.savedId) void saveTrack(lt).catch(reportError); };
      const save = lt.publishedFile && !lt.savedId
        ? el('button', { type: 'button', disabled: true, title: `Опубликован на сайте: tracks/${lt.publishedFile}` }, ['🌐'])
        : el('button', {
          type: 'button',
          className: lt.savedId ? 'saved' : '',
          disabled: !!lt.savedId || !state.currentMap,
          title: lt.savedId ? 'Сохранён в карте' : state.currentMap ? 'Сохранить трек в карте' : 'Сначала сохраните карту в браузере',
        }, [lt.savedId ? '✓' : '💾']);
      save.onclick = () => { void saveTrack(lt).catch(reportError); };
      const del = el('button', { type: 'button', title: lt.savedId ? 'Удалить трек из карты' : 'Убрать трек' }, ['×']);
      del.onclick = () => { void removeTrack(lt).catch(reportError); };
      const km = state.zone ? `${(trackLengthMetres(lt.track, state.zone) / 1000).toFixed(1)} км` : '';
      const ms = trackDurationMs(lt.track);
      const dur = ms === null ? '' : `, ${Math.floor(ms / 3600000)}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}`;
      return el('div', { className: 'item' }, [
        visible, color,
        el('span', { className: 'grow', title: lt.track.name }, [lt.track.name]),
        el('span', { className: 'muted small' }, [km + dur]),
        save, del,
      ]);
    }),
  );
}

function renderAll(): void {
  renderSidebar();
  renderMap();
}

// ---------------------------------------------------------------- wiring

const filesOf = (input: HTMLInputElement) => Array.from(input.files ?? []);

$<HTMLInputElement>('image-input').onchange = (e) => {
  const f = filesOf(e.target as HTMLInputElement)[0];
  if (f) void setImage(f).catch(reportError);
};
$('map-save').onclick = () => { void saveCurrentMap().catch(reportError); };
$<HTMLInputElement>('map-name').oninput = () => renderLibrary();
$('map-new').onclick = newMap;
$('site-export').onclick = () => { void exportForSite().catch(reportError); };
$('image-export').onclick = () => { void exportImage().catch(reportError); };
$<HTMLInputElement>('controls-input').onchange = async (e) => {
  const f = filesOf(e.target as HTMLInputElement)[0];
  if (!f) return;
  const text = await f.text();
  setControls(f.name.toLowerCase().endsWith('.gpx') ? parseControlsGpx(parseXml(text)) : parseControlsCsv(text), f.name);
};
$<HTMLInputElement>('tracks-input').onchange = (e) => {
  void handleFiles(filesOf(e.target as HTMLInputElement));
  (e.target as HTMLInputElement).value = '';
};
$<HTMLInputElement>('calibration-input').onchange = async (e) => {
  const f = filesOf(e.target as HTMLInputElement)[0];
  if (f) await handleFiles([f]);
  (e.target as HTMLInputElement).value = '';
};
$<HTMLInputElement>('zone-input').onchange = (e) => {
  const text = (e.target as HTMLInputElement).value;
  const zone = parseZone(text);
  if (!zone && text.trim()) showMessage('Зона в формате «29N» или «33S».', 'error');
  else showMessage('');
  state.zone = zone;
  renderAll();
};
$<HTMLSelectElement>('kind-select').onchange = (e) => {
  state.kind = (e.target as HTMLSelectElement).value as TransformKind;
  renderAll();
};
$('free-point-btn').onclick = () => { state.mode = { type: 'free', pixel: null }; renderAll(); };
$('free-point-add').onclick = addFreePoint;
$<HTMLInputElement>('free-point-coords').onkeydown = (e) => { if (e.key === 'Enter') addFreePoint(); };
$('free-point-cancel').onclick = () => { state.mode = { type: 'idle' }; renderAll(); };
$('calibration-export').onclick = exportCalibration;
$('worldfile-export').onclick = exportWorldFile;
$<HTMLInputElement>('show-controls').onchange = (e) => {
  state.showControls = (e.target as HTMLInputElement).checked;
  renderMap();
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.mode.type !== 'idle') { state.mode = { type: 'idle' }; renderAll(); }
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  void handleFiles(Array.from(e.dataTransfer?.files ?? []));
});

renderAll();
void refreshLibrary().catch(reportError);
void loadPublishedList().then(() => {
  const slug = new URLSearchParams(location.search).get('map');
  if (slug) return openPublished(slug);
}).catch(reportError);
