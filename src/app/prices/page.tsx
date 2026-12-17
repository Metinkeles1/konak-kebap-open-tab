import { getPriceTracking } from "@/lib/analytics";
import { PageHeader } from "@/components/ui";
import { AppScreen } from "@/components/app-screen";
import { PriceTracker } from "./price-tracker";
import { PriceTabs } from "./price-tabs";

// Fiyat Takibi: hangi ürüne, hangi toptancıdan, ne kadar zam geldiğini toplu gösterir.
// Tüm hatlar bir kez yüklenir; dönem/filtre değişimi istemcide anında hesaplanır.
// Dönem sınırı (`now`) sayfa üretilirken sabitlenir (her kayıttan sonra yenilenir).
// Zaman bazlı `revalidate` bilerek YOK — bkz. src/app/page.tsx notu.
export default async function PricesPage() {
  const { lines, now } = await getPriceTracking();

  return (
    <AppScreen>
      <PageHeader
        title="Fiyat Takibi"
        subtitle="Ürünlere gelen zamlar ve indirimler · toptancı bazında"
        action={<PriceTabs />}
        compact
      />
      <PriceTracker lines={lines} now={now} />
    </AppScreen>
  );
}
