import { useMemo, useState } from 'react';
import { Camera, Download, Sparkles } from 'lucide-react';
import {
  extractCameraPhotosFromSave,
  renderCameraPhotoToPngDataUrl,
} from '../lib/operator';
import type { CameraPaletteName } from '../lib/operator';

interface CameraPanelProps {
  saveBytes: Uint8Array | null;
  busy: boolean;
  canExtractFromCart: boolean;
  onReadCameraSave: () => void;
}

export function CameraPanel({
  saveBytes,
  busy,
  canExtractFromCart,
  onReadCameraSave,
}: CameraPanelProps) {
  const [palette, setPalette] = useState<CameraPaletteName>('classic-gray');
  const [scale, setScale] = useState<number>(4);
  const [showDeleted, setShowDeleted] = useState(false);

  const photos = useMemo(() => {
    if (!saveBytes) return [];
    return extractCameraPhotosFromSave(saveBytes);
  }, [saveBytes]);

  const visiblePhotos = photos.filter((p) => showDeleted || !p.deleted);

  const rendered = useMemo(
    () =>
      visiblePhotos.map((p) => ({
        ...p,
        dataUrl: renderCameraPhotoToPngDataUrl(p.pixels, scale, palette),
      })),
    [visiblePhotos, scale, palette]
  );

  const downloadPng = (slot: number, dataUrl: string) => {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `gb_camera_slot_${String(slot).padStart(2, '0')}_${scale}x.png`;
    a.click();
  };

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title">
          <Camera size={16} />
          Game Boy Pocket Camera Gallery
        </h2>
        <div className="row">
          <select
            value={palette}
            onChange={(e) => setPalette(e.target.value as CameraPaletteName)}
            aria-label="Camera palette"
          >
            <option value="classic-gray">Classic Gray</option>
            <option value="dmg-green">DMG Green</option>
            <option value="amber">Pocket Amber</option>
          </select>
          <select
            value={scale}
            onChange={(e) => setScale(Number(e.target.value))}
            aria-label="PNG upscale factor"
          >
            <option value={2}>2× (256×224)</option>
            <option value={4}>4× (512×448)</option>
            <option value={8}>8× (1024×896)</option>
          </select>
          <label className="row muted" style={{ fontSize: '0.8rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={showDeleted}
              onChange={(e) => setShowDeleted(e.target.checked)}
            />
            Show deleted slots
          </label>
          <button className="primary" onClick={onReadCameraSave} disabled={busy || !canExtractFromCart}>
            <Sparkles size={14} />
            Extract Photos
          </button>
        </div>
      </div>

      {rendered.length === 0 ? (
        <div className="muted">
          No Pocket Camera photos loaded yet. Insert a Game Boy Camera cartridge (or select{' '}
          <strong>Sim: Pocket Camera</strong>) and click <strong>Extract Photos</strong>.
        </div>
      ) : (
        <div className="photo-grid">
          {rendered.map((photo) => (
            <div className="photo-card" key={photo.slot}>
              <img src={photo.dataUrl} alt={`Game Boy Camera Slot ${photo.slot}`} />
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="mono muted" style={{ fontSize: '0.75rem' }}>
                  Slot {String(photo.slot).padStart(2, '0')}
                  {photo.deleted ? ' (del)' : ''}
                </span>
                <button
                  style={{ padding: '0.25rem 0.45rem', fontSize: '0.75rem' }}
                  onClick={() => downloadPng(photo.slot, photo.dataUrl)}
                  title="Download crisp upscaled PNG"
                >
                  <Download size={12} /> PNG
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
