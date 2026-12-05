import type { CalibrationPoint } from './calibration';
import type { Control } from './controls';
import type { UtmZone } from './projection';
import type { TransformKind } from './transform';

/**
 * Published map folder `data/maps/<slug>/`:
 *   map.json, the image named in it, tracks/*.gpx.
 * `data/index.json` is generated from the folders by scripts/build-manifest.mjs.
 */
export interface PublishedMapFile {
  version: 1;
  name: string;
  date?: string;
  image: string;
  width: number;
  height: number;
  zone: UtmZone | null;
  kind: TransformKind;
  points: CalibrationPoint[];
  controls: Control[];
  /** Optional per-file display settings; files without an entry use the GPX name and a palette colour. */
  tracks?: Record<string, { name?: string; color?: string }>;
}

export interface ManifestEntry { slug: string; name: string; date: string | null; tracks: string[] }
export interface Manifest { version: 1; maps: ManifestEntry[] }

export function parsePublishedMap(text: string): PublishedMapFile {
  const data = JSON.parse(text) as PublishedMapFile;
  if (data.version !== 1 || !data.image || !Array.isArray(data.points)) {
    throw new Error('map.json: unsupported format (expected version 1)');
  }
  return data;
}

/** Folder/file-safe latin slug; Cyrillic is transliterated. */
export function slugify(text: string, fallback = 'map'): string {
  const tr: Record<string, string> = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
    н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
    ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  };
  const slug = text
    .toLowerCase()
    .split('')
    .map((ch) => tr[ch] ?? ch)
    .join('')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
}
