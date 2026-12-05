"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Horizontal navigation that marks the current section and scrolls sideways on phones. */
export function NavLinks({ items, root }: { items: { href: string; label: string }[]; root: string }) {
  const path = usePathname();
  const isActive = (href: string) => (href === root ? path === root : path === href || path.startsWith(`${href}/`));
  return (
    <nav aria-label="الأقسام" className="-mb-px flex gap-1 overflow-x-auto [scrollbar-width:none]">
      {items.map((n) => {
        const active = isActive(n.href);
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium transition-colors ${
              active ? "border-[var(--brand)] text-stone-900" : "border-transparent text-stone-500 hover:text-stone-900"
            }`}
          >
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}
