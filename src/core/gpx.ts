import type { LatLon } from './projection';

export interface TrackPoint extends LatLon { time: number | null }
export interface Track { name: string; points: TrackPoint[] }

/** Reads all track segments (and routes) of a GPX document as one track. */
export function parseGpxTrack(doc: Document, fallbackName: string): Track {
  const nodes = [
    ...Array.from(doc.getElementsByTagName('trkpt')),
    ...Array.from(doc.getElementsByTagName('rtept')),
  ];
  const points: TrackPoint[] = [];
  for (const node of nodes) {
    const lat = Number(node.getAttribute('lat'));
    const lon = Number(node.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const timeText = node.getElementsByTagName('time')[0]?.textContent;
    const time = timeText ? Date.parse(timeText) : NaN;
    points.push({ lat, lon, time: Number.isFinite(time) ? time : null });
  }
  const trk = doc.getElementsByTagName('trk')[0];
  const name = trk?.getElementsByTagName('name')[0]?.textContent?.trim() || fallbackName;
  return { name, points };
}
