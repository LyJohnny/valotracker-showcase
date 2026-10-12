'use client';

import { useEffect, useState } from 'react';
import type { AccessoryView } from '@/lib/view-types';

/** An Accessories item shown large: every picture of it (a card's banner, a spray's animation), or a title's text. */
export default function AccessorySheet({ item, icon, onClose }: {
  item: Omit<AccessoryView, 'price'> & { price: number | null };
  icon: string | null;
  onClose: () => void;
}) {
  const [pick, setPick] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  // A title has no picture: its text is the thing you'd be buying.
  const views = item.views.length ? item.views : item.image ? [{ label: item.kind, image: item.image }] : [];
  const view = views[pick] ?? views[0];

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      {/* Accessories have no edition tier: the neutral colour cards without one use. */}
      <div className="sheet" style={{ '--tier': '#5a6570' } as React.CSSProperties} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={item.name}>
        <div className="sheet-grip" aria-hidden />
        <button className="sheet-close" onClick={onClose} aria-label="Close">✕</button>
        <div className="sheet-head">
          <div>
            <h2 className="display">{item.name}</h2>
            <span className="eyebrow">
              {item.kind}
              {item.quantity && ` ×${item.quantity}`}
              {item.pending && ' · new, no art published yet'}
            </span>
          </div>
        </div>

        <div className="sheet-media acc-media">
          {view
            ? <img key={view.image} src={view.image} alt={`${item.name} — ${view.label}`} />
            : <span className="acc-title-text">{item.name}</span>}
        </div>

        {views.length > 1 && (
          <div className="chips" role="tablist" aria-label="Pictures">
            {views.map((v, i) => (
              <button key={v.image} role="tab" aria-selected={i === pick} className={i === pick ? 'chip active' : 'chip'} onClick={() => setPick(i)}>
                {v.label}
              </button>
            ))}
          </div>
        )}

        {item.price !== null && (
          <span className="price acc-sheet-price">
            {icon && <img src={icon} alt="KC" />}
            {item.price.toLocaleString()}{!icon && ' KC'}
            {item.quantity && <small> for {item.quantity}</small>}
          </span>
        )}
      </div>
    </div>
  );
}
