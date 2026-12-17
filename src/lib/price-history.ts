// Ürün bazında fiyat geçmişi (grafik) — saf tipler ve yardımcılar, prisma içermez.
// Veri sunucuda (src/lib/analytics.ts → getProductPriceHistory) hazırlanır,
// istemcide (Fiyat Takibi › Ürün grafikleri) çizilir. Tüm tutarlar kuruş.
//
// Fiyat (`net`) KDV HARİÇ birim (paket) fiyatıdır — alış kalemindeki unitPrice gibi.
// KDV dahil fiyat yalnızca src/lib/vat.ts üzerinden hesaplanır.

import { lineVat } from "@/lib/vat";

/** Bir fiyat noktası: o tarihten itibaren geçerli fiyat. t = epoch ms. */
export type HistoryPoint = {
  t: number;
  /** KDV hariç birim fiyat (kuruş). */
  net: number;
  /** O fiyattaki KDV oranı (%): alıştan geldiyse alış kalemine dondurulan oran. */
  vat: number;
  source: "PURCHASE" | "MANUAL";
};

/** Bir birim × toptancı fiyat hattı. */
export type HistoryLine = {
  key: string;
  supplierId: string | null;
  supplierName: string | null;
  /** Tarihe göre artan; ardışık aynı fiyatlar birleştirilmiş. */
  points: HistoryPoint[];
};

export type HistoryUnit = {
  id: string;
  name: string;
  quantityInBase: number;
  lines: HistoryLine[];
};

export type ProductHistory = {
  id: string;
  name: string;
  baseUnit: string;
  /** Ürünün güncel (varsayılan) KDV oranı (%). */
  vatRate: number;
  units: HistoryUnit[];
};

/** KDV dahil fiyat (kuruş). */
export function grossOf(net: number, vat: number): number {
  return net + lineVat(net, vat);
}

/** Bir hattın en son noktası. */
export function lastPoint(line: HistoryLine): HistoryPoint | undefined {
  return line.points[line.points.length - 1];
}

/** Bir birimin tüm hatlarındaki en son fiyat noktası (hangi toptancıdan olursa olsun). */
export function latestOfUnit(unit: HistoryUnit): (HistoryPoint & { line: HistoryLine }) | null {
  let best: (HistoryPoint & { line: HistoryLine }) | null = null;
  for (const line of unit.lines) {
    const p = lastPoint(line);
    if (p && (!best || p.t > best.t)) best = { ...p, line };
  }
  return best;
}

/** Ürünün ana birimi: en çok fiyat kaydı olan birim (liste ve önizleme için). */
export function mainUnit(product: ProductHistory): HistoryUnit | null {
  let best: HistoryUnit | null = null;
  let bestCount = -1;
  for (const u of product.units) {
    const c = u.lines.reduce((s, l) => s + l.points.length, 0);
    if (c > bestCount) {
      best = u;
      bestCount = c;
    }
  }
  return best;
}

/** `t` anında hatta geçerli olan nokta (öncesinde fiyat yoksa null). */
export function pointAt(line: HistoryLine, t: number): HistoryPoint | null {
  let found: HistoryPoint | null = null;
  for (const p of line.points) {
    if (p.t <= t) found = p;
    else break;
  }
  return found;
}
