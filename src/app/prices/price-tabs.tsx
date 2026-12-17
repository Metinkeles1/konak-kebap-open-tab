"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Fiyat Takibi alt sekmeleri: zam listesi ↔ ürün bazında grafik.
const TABS = [
  { href: "/prices", label: "Zamlar & indirimler" },
  { href: "/prices/urunler", label: "Ürün grafikleri" },
];

export function PriceTabs() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Fiyat Takibi görünümü"
      className="flex w-full gap-1 rounded-lg border border-line bg-surface-2 p-1 sm:inline-flex sm:w-auto"
    >
      {TABS.map((t) => {
        const active = pathname === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 text-center text-xs font-medium transition-colors sm:flex-none sm:py-1.5 ${
              active ? "bg-surface text-ink shadow-sm ring-1 ring-line" : "text-muted hover:text-ink"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
