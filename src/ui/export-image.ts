import type { Pixel } from '../core/transform';

export interface DrawnTrack { pixels: Pixel[]; color: string }

/**
 * Renders the original map image at its native resolution with tracks on top and encodes it as PNG
 * (lossless: map pixels away from the tracks stay exactly as decoded from the source).
 */
export async function renderMapWithTracks(image: Blob, tracks: DrawnTrack[]): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d is not available');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  // Line width grows with the image so tracks stay readable on large scans.
  ctx.lineWidth = Math.max(3, Math.round(Math.max(canvas.width, canvas.height) / 700));
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.85;
  for (const t of tracks) {
    if (t.pixels.length < 2) continue;
    ctx.strokeStyle = t.color;
    ctx.beginPath();
    ctx.moveTo(t.pixels[0].x, t.pixels[0].y);
    for (const p of t.pixels.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('image is too large to export'))), 'image/png');
  });
}
