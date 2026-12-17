// Para tutarları DB'de her zaman kuruş (integer) olarak tutulur.
// Bu dosya kuruş <-> TL dönüşümlerini ve biçimlendirmeyi merkezileştirir.

/** TL (ondalıklı sayı veya "12,50" / "12.50" metni) -> kuruş (integer) */
export function tlToKurus(value: number | string): number {
  if (typeof value === "number") {
    return Math.round(value * 100);
  }
  const normalized = value.trim().replace(/\./g, "").replace(",", ".");
  const parsed = Number(normalized);
  if (Number.isNaN(parsed)) {
    throw new Error(`Geçersiz tutar: ${value}`);
  }
  return Math.round(parsed * 100);
}

/** kuruş (integer) -> TL (ondalıklı sayı) */
export function kurusToTl(kurus: number): number {
  return kurus / 100;
}

/** kuruş -> form kutusuna yazılacak "1234,5" gibi TL metni (tlToKurus ile geri okunur) */
export function kurusToInput(kurus: number): string {
  return kurusToTl(kurus).toString().replace(".", ",");
}

// Biçimlendirici bir kez kurulur: Intl.NumberFormat oluşturmak pahalıdır ve
// formatKurus uzun listelerde (sayım modu, fiyat takibi) her render'da yüzlerce
// kez çağrılır. Her çağrıda yeni nesne kurmak telefonda yazmayı geciktiriyordu.
const tryFormatter = new Intl.NumberFormat("tr-TR", {
  style: "currency",
  currency: "TRY",
});

/** kuruş -> "12,50 ₺" gibi Türkçe biçim */
export function formatKurus(kurus: number): string {
  return tryFormatter.format(kurusToTl(kurus));
}

const tryShortFormatter = new Intl.NumberFormat("tr-TR", {
  style: "currency",
  currency: "TRY",
  // İkisi de verilmeli: TRY'nin varsayılan en az hanesi 2; yalnızca max=0 vermek
  // eski tarayıcılarda (eski Safari/Chrome) RangeError fırlatır.
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/** kuruş -> "1.250 ₺" gibi kuruşsuz kısa biçim (grafik ekseni gibi dar yerler için). */
export function formatKurusShort(kurus: number): string {
  return tryShortFormatter.format(Math.round(kurusToTl(kurus)));
}
