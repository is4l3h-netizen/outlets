"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

export type NavItem = { href: string; label: string; icon: IconName; group: "main" | "grow" | "manage" };

const GROUPS: Record<NavItem["group"], string> = { main: "المتجر", grow: "النمو", manage: "الإدارة" };

function useActive() {
  const path = usePathname();
  return (href: string) => (href === "/admin" ? path === "/admin" : path === href || path.startsWith(`${href}/`));
}

/** Desktop sidebar: grouped sections with icons; the current page is marked. */
export function SideNav({ items }: { items: NavItem[] }) {
  const isActive = useActive();
  return (
    <nav aria-label="أقسام اللوحة" className="grid gap-5">
      {(Object.keys(GROUPS) as NavItem["group"][]).map((g) => {
        const list = items.filter((i) => i.group === g);
        if (list.length === 0) return null;
        return (
          <div key={g} className="grid gap-1">
            <p className="px-3 text-xs font-medium text-stone-500">{GROUPS[g]}</p>
            {list.map((n) => (
              <Link key={n.href} href={n.href} aria-current={isActive(n.href) ? "page" : undefined} className="side-link">
                <Icon name={n.icon} />
                {n.label}
              </Link>
            ))}
          </div>
        );
      })}
    </nav>
  );
}

/**
 * Phone navigation: a bottom bar with the four most used sections and "المزيد",
 * which opens a sheet with the rest plus the store switcher and sign-out (passed as children).
 */
export function BottomNav({ items, children }: { items: NavItem[]; children: React.ReactNode }) {
  const isActive = useActive();
  const sheet = useRef<HTMLDialogElement>(null);
  const path = usePathname();
  useEffect(() => sheet.current?.close(), [path]);
  const primary = items.filter((i) => i.group === "main").slice(0, 4);
  const rest = items.filter((i) => !primary.includes(i));
  const moreActive = rest.some((i) => isActive(i.href));
  return (
    <>
      <nav aria-label="أقسام اللوحة" className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        <ul className="mx-auto grid max-w-lg" style={{ gridTemplateColumns: `repeat(${primary.length + 1}, minmax(0, 1fr))` }}>
          {primary.map((n) => (
            <li key={n.href}>
              <Link href={n.href} aria-current={isActive(n.href) ? "page" : undefined} className="tab-link">
                <Icon name={n.icon} />
                {n.label}
              </Link>
            </li>
          ))}
          <li>
            <button type="button" className="tab-link w-full" aria-current={moreActive ? "page" : undefined} onClick={() => sheet.current?.showModal()}>
              <Icon name="more" />
              المزيد
            </button>
          </li>
        </ul>
      </nav>
      <dialog
        ref={sheet}
        aria-label="المزيد"
        className="sheet"
        onClick={(e) => {
          if (e.target === sheet.current) sheet.current?.close();
        }}
      >
        <div className="grid gap-4 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <div className="mx-auto h-1 w-10 rounded-full bg-stone-300" aria-hidden />
          <div className="grid grid-cols-2 gap-2">
            {rest.map((n) => (
              <Link key={n.href} href={n.href} aria-current={isActive(n.href) ? "page" : undefined} className="sheet-link">
                <Icon name={n.icon} />
                {n.label}
              </Link>
            ))}
          </div>
          {children}
        </div>
      </dialog>
    </>
  );
}

export type IconName = "home" | "box" | "receipt" | "heart" | "search" | "chart" | "users" | "settings" | "log" | "more";

export function Icon({ name, className = "size-5" }: { name: IconName; className?: string }) {
  const d: Record<IconName, React.ReactNode> = {
    home: <path d="M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" strokeLinejoin="round" />,
    box: <><path d="M4 8l8-4 8 4v8l-8 4-8-4z" strokeLinejoin="round" /><path d="M4 8l8 4 8-4M12 12v8" strokeLinejoin="round" /></>,
    receipt: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" strokeLinejoin="round" /><path d="M9 8h6M9 12h6M9 16h3" strokeLinecap="round" /></>,
    heart: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" strokeLinejoin="round" />,
    search: <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" strokeLinecap="round" /></>,
    chart: <path d="M4 20h16M7 16v-5M12 16V7M17 16v-8" strokeLinecap="round" />,
    users: <><circle cx="9" cy="8" r="3.5" /><path d="M3 20c.8-3.4 3.2-5 6-5s5.2 1.6 6 5M16 4.5a3.5 3.5 0 0 1 0 7M18 15c1.6.6 2.6 2.2 3 5" strokeLinecap="round" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" strokeLinecap="round" /></>,
    log: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8M8 16h5" strokeLinecap="round" /></>,
    more: <><circle cx="6" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="18" cy="12" r="1.2" /></>,
  };
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`${className} shrink-0`} fill="none" stroke="currentColor" strokeWidth="1.7">
      {d[name]}
    </svg>
  );
}
