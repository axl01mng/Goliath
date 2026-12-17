/** Rapporteur : demi-disque gradué, dans le style des autres icônes. */
export function ProtractorIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 18a10 10 0 0 1 20 0Z" />
      <path d="M12 8v2.5M6.3 12.3l1.6 1.6M17.7 12.3l-1.6 1.6M9.5 18a2.5 2.5 0 0 1 5 0" />
    </svg>
  );
}
