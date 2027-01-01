export const CAMERA_WIDTH = 128;
export const CAMERA_HEIGHT = 112;
export const CAMERA_SLOT_COUNT = 30;

export interface CameraPhoto {
  slot: number;
  deleted: boolean;
  /** 128×112 grayscale pixels (values 0, 85, 170, 255). */
  pixels: Uint8Array;
}

export type CameraPaletteName = 'classic-gray' | 'dmg-green' | 'amber';

export const CAMERA_PALETTES: Record<CameraPaletteName, readonly [string, string, string, string]> = {
  'classic-gray': ['#ffffff', '#aaaaaa', '#555555', '#000000'],
  'dmg-green': ['#e0f8d0', '#88c070', '#346856', '#081820'],
  amber: ['#fff3d1', '#d9a441', '#8a521b', '#2b1605'],
};

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Decode a single 2bpp Game Boy tile-encoded 128×112 image (3,584 bytes)
 * from a Game Boy Pocket Camera `.sav` file.
 */
function decodeCameraTileImage(sav: Uint8Array, byteOffset: number): Uint8Array {
  const out = new Uint8Array(CAMERA_WIDTH * CAMERA_HEIGHT);
  for (let tileY = 0; tileY < 14; tileY++) {
    for (let tileX = 0; tileX < 16; tileX++) {
      const tileIndex = tileY * 16 + tileX;
      const tileBase = byteOffset + tileIndex * 16;
      for (let row = 0; row < 8; row++) {
        const lo = sav[tileBase + row * 2] ?? 0;
        const hi = sav[tileBase + row * 2 + 1] ?? 0;
        const py = tileY * 8 + row;
        for (let col = 0; col < 8; col++) {
          const bit = 7 - col;
          const colorIdx = ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
          const px = tileX * 8 + col;
          out[py * CAMERA_WIDTH + px] = 255 - colorIdx * 85;
        }
      }
    }
  }
  return out;
}

/**
 * Extract all 30 photo slots from a 128 KiB Game Boy Pocket Camera `.sav`.
 * Slot order table lives at 0x11B2 (values 0xFF indicate deleted/empty slots).
 */
export function extractCameraPhotosFromSave(sav: Uint8Array): CameraPhoto[] {
  if (sav.byteLength < 0x10000) return [];
  const photos: CameraPhoto[] = [];
  for (let slot = 0; slot < CAMERA_SLOT_COUNT; slot++) {
    const orderEntry = sav[0x11b2 + slot];
    const deleted = orderEntry === 0xff;
    const offset = 0x2000 + slot * 0x1000;
    if (offset + 3584 > sav.byteLength) break;
    photos.push({
      slot: slot + 1,
      deleted,
      pixels: decodeCameraTileImage(sav, offset),
    });
  }
  return photos;
}

/**
 * Render grayscale 128×112 pixels to a crisp nearest-neighbor upscaled PNG data URL.
 */
export function renderCameraPhotoToPngDataUrl(
  pixels: Uint8Array,
  scale = 4,
  palette: CameraPaletteName = 'classic-gray'
): string {
  const base = document.createElement('canvas');
  base.width = CAMERA_WIDTH;
  base.height = CAMERA_HEIGHT;
  const bctx = base.getContext('2d');
  if (!bctx) return '';

  const imgData = bctx.createImageData(CAMERA_WIDTH, CAMERA_HEIGHT);
  const colors = CAMERA_PALETTES[palette].map(hexToRgb);

  for (let i = 0; i < pixels.length; i++) {
    // pixels are 255 (lightest) -> 0 (darkest)
    const shade = Math.min(3, Math.max(0, Math.round((255 - pixels[i]) / 85)));
    const [r, g, b] = colors[shade];
    const p = i * 4;
    imgData.data[p] = r;
    imgData.data[p + 1] = g;
    imgData.data[p + 2] = b;
    imgData.data[p + 3] = 255;
  }
  bctx.putImageData(imgData, 0, 0);

  if (scale <= 1) return base.toDataURL('image/png');

  const out = document.createElement('canvas');
  out.width = CAMERA_WIDTH * scale;
  out.height = CAMERA_HEIGHT * scale;
  const octx = out.getContext('2d');
  if (!octx) return base.toDataURL('image/png');
  octx.imageSmoothingEnabled = false;
  octx.drawImage(base, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}
