'use client';

import { useEffect, useRef, useState } from 'react';
import type { SkinView } from '@/lib/view-types';
import type { Settings } from '@/lib/settings';

type Pick = { kind: 'level' | 'chroma'; index: number };

/** Detail sheet: chroma swatches, upgrade levels and the in-game preview videos. */
export default function SkinSheet({ skin, starred, owned, settings, onToggleStar, onClose }: {
  skin: SkinView;
  starred: boolean;
  owned: boolean;
  settings: Settings;
  onToggleStar: () => void;
  onClose: () => void;
}) {
  // Open on the highest level that has a preview video (the "fully upgraded" look).
  const [pick, setPick] = useState<Pick>(() => ({ kind: 'level', index: Math.max(skin.levels.findLastIndex(l => l.video), 0) }));

  const videoRef = useRef<HTMLVideoElement>(null);
  const [mutedByBrowser, setMutedByBrowser] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  // Start unmuted when the setting says so. Browsers only allow that after a real
  // interaction, and opening this sheet was one — if they still refuse, fall back to muted.
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    setMutedByBrowser(false);
    el.muted = !settings.videoSound;
    if (!settings.autoplayVideo) return;
    el.play().catch(() => {
      if (el.muted) return;
      el.muted = true;
      setMutedByBrowser(true);
      el.play().catch(() => {});
    });
  }, [pick, settings.videoSound, settings.autoplayVideo]);

  // Each selection shows its own media: its video if it has one, otherwise its render.
  // Never fall back to another selection's video, or the picker looks like it did nothing.
  const chroma = pick.kind === 'chroma' ? skin.chromas[pick.index] : skin.chromas[0];
  const video = pick.kind === 'chroma' ? chroma?.video : skin.levels[pick.index]?.video;
  const image = chroma?.image ?? skin.image;
  const caption = pick.kind === 'chroma'
    ? `${chroma?.name ?? ''}${chroma?.video ? '' : ' · no preview video'}`
    : `${skin.levels[pick.index]?.name ?? ''}${video ? '' : ' · no preview video'}`;

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" style={{ '--tier': skin.tier?.color ?? '#5a6570' } as React.CSSProperties} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={skin.name}>
        <div className="sheet-grip" aria-hidden />
        <button className="sheet-close" onClick={onClose} aria-label="Close">✕</button>
        <div className="sheet-head">
          {skin.tier && <img src={skin.tier.icon} alt="" />}
          <div>
            <h2 className="display">{skin.name}</h2>
            <span className="eyebrow">
              {skin.tier ? `${skin.tier.name} Edition` : 'Standard'}
              {owned && ' · Owned'}
            </span>
          </div>
          <button
            className={starred ? 'star on sheet-star' : 'star sheet-star'}
            onClick={onToggleStar}
            aria-pressed={starred}
            aria-label={starred ? 'Remove from wishlist' : 'Add to wishlist — ping me when it is in the shop'}
          >
            {starred ? '★' : '☆'}
          </button>
        </div>

        <div className="sheet-media">
          {video
            ? <video
                key={video}
                ref={videoRef}
                src={video}
                autoPlay={settings.autoplayVideo}
                loop
                playsInline
                controls
                preload="metadata"
                poster={image ?? undefined}
              />
            : image && <img key={image} src={image} alt={chroma?.name ?? skin.name} />}
        </div>
        <span className="sheet-caption">
          {caption}
          {mutedByBrowser && ' · your browser blocked sound — unmute on the player'}
        </span>

        {skin.chromas.length > 1 && (
          <div className="sheet-row">
            <span className="eyebrow">Variants</span>
            <div className="swatches">
              {skin.chromas.map((ch, i) => (
                <button
                  key={i}
                  className={pick.kind === 'chroma' && pick.index === i ? 'active' : ''}
                  onClick={() => setPick({ kind: 'chroma', index: i })}
                  title={ch.name}
                  aria-label={ch.name}
                >
                  {ch.swatch ? <img src={ch.swatch} alt="" /> : <span>{i + 1}</span>}
                </button>
              ))}
            </div>
          </div>
        )}

        {skin.levels.length > 1 && (
          <div className="sheet-row">
            <span className="eyebrow">Levels</span>
            <div className="levels">
              {skin.levels.map((l, i) => (
                <button key={i} className={pick.kind === 'level' && pick.index === i ? 'active' : ''} onClick={() => setPick({ kind: 'level', index: i })}>
                  <strong>Lv {i + 1}</strong>
                  <small>{i === 0 ? 'Base' : l.label ?? ''}</small>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
