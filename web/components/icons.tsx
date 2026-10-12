// Angular icons drawn in the game's UI style — flat shapes, hard corners, no outlines.

export function BellIcon({ muted = false }: { muted?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden focusable="false">
      {/* stem, flared body, base bar and clapper */}
      <path d="M11 2h2v2.4h-2z" fill="currentColor" />
      <path d="M12 4.6 15.4 8.4V15H8.6V8.4z" fill="currentColor" />
      <path d="M6.4 15.6h11.2v2.1H6.4z" fill="currentColor" />
      <path d="M10.3 18.6h3.4L12 21z" fill="currentColor" />
      {muted && (
        <>
          <path d="M4.3 3 21 19.7l-1.6 1.6L2.7 4.6z" fill="var(--bg)" />
          <path d="M5 2.6 20.6 18.2l-1.1 1.1L3.9 3.7z" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

export function BagIcon() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden focusable="false">
      <path d="M4 7h16l-1.6 14H5.6z" fill="currentColor" />
      <path d="M8.6 3h6.8l1.1 2.6H7.5z" fill="currentColor" />
    </svg>
  );
}

export function GridIcon() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden focusable="false">
      <path d="M3 4h8v6.4H3zM13 4h8v6.4h-8zM3 12.6h8V21H3zM13 12.6h8V21h-8z" fill="currentColor" />
    </svg>
  );
}

export function ChartIcon() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden focusable="false">
      <path d="M3 14h4v7H3zM10 8h4v13h-4zM17 3h4v18h-4z" fill="currentColor" />
    </svg>
  );
}

export function PeopleIcon() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden focusable="false">
      <path d="M9 3.5 12.2 6v3.4L9 11.9 5.8 9.4V6z" fill="currentColor" />
      <path d="M2.6 21v-3.6L9 13.7l6.4 3.7V21z" fill="currentColor" />
      <path d="M17.2 5.4 19.8 7.4v2.8l-2.6 2-1.4-1.1V6.5z" fill="currentColor" opacity=".75" />
      <path d="M15.9 14.6 21.4 17.8V21h-4.2v-3.6z" fill="currentColor" opacity=".75" />
    </svg>
  );
}

export function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden focusable="false">
      {/* faceted ring with a square hub — angular rather than the usual round cog */}
      <path d="M12 2.2 16 4.5h4.6l-1.1 4 1.1 4-3 2.3-2 4-3.6-.8-3.6.8-2-4-3-2.3 1.1-4-1.1-4H8z" fill="currentColor" />
      <path d="M9.4 9.4h5.2v5.2H9.4z" fill="var(--bg)" />
    </svg>
  );
}
