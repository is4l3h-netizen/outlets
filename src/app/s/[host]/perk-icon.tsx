export type PerkName = "truck" | "download" | "card" | "cash" | "receipt";

export function PerkIcon({ name }: { name: PerkName }) {
  const paths: Record<PerkName, React.ReactNode> = {
    truck: <><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7" strokeLinejoin="round" /><circle cx="7" cy="17.5" r="1.8" /><circle cx="17" cy="17.5" r="1.8" /></>,
    download: <><path d="M12 4v11m-4-4 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" /><path d="M5 19h14" strokeLinecap="round" /></>,
    card: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18M7 15h3" strokeLinecap="round" /></>,
    cash: <><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></>,
    receipt: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" strokeLinejoin="round" /><path d="M9 8h6M9 12h6" strokeLinecap="round" /></>,
  };
  return (
    <span aria-hidden className="perk-icon">
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.7">{paths[name]}</svg>
    </span>
  );
}
