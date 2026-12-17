import type { ReactNode } from "react";

/* Tek ekran sayfa kabı (Fiyat Takibi gibi): sayfa KAYMAZ; kayan ana alanı
   (<main>, layout'ta `relative`) tam olarak kaplar. İçerideki listeler kendi
   kutularında kayar — uygulama gibi.
   Yükseklik ebeveynden değil konumdan gelir (absolute inset-0): içerik ne kadar
   uzun olursa olsun ekranı aşmaz. (Eskiden CSS `:has()` ile kuruluyordu; bazı
   tarayıcılarda çalışmayınca sayfa 148 ürünlük listenin boyuna uzuyordu.)
   Çok kısa ekranda (yatay telefon) en az yükseklik korunur; o zaman ana alan kayar.
   Yatay dolgu layout'taki içerik kabıyla aynı. */
export function AppScreen({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 mx-auto flex min-h-[480px] w-full max-w-425 flex-col px-4 py-4 sm:px-8 sm:py-6 2xl:px-12">
      {children}
    </div>
  );
}
