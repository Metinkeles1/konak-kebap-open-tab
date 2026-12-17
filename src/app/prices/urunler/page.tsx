import { getProductPriceHistory } from "@/lib/analytics";
import { PageHeader } from "@/components/ui";
import { AppScreen } from "@/components/app-screen";
import { PriceTabs } from "../price-tabs";
import { ProductPrices } from "./product-prices";

// Fiyat Takibi › Ürün grafikleri: bir ürünün fiyatının zaman içindeki seyri,
// toptancı bazında; KDV hariç / dahil ve KDV oranıyla birlikte.
// Tüm ürünler bir kez yüklenir; ürün/birim seçimi istemcide anında değişir.
// Zaman bazlı `revalidate` bilerek YOK — kayıt sonrası revalidateAll() tazeler.
export default async function ProductPricesPage() {
  const { products, now } = await getProductPriceHistory();
  return (
    <AppScreen>
      <PageHeader
        title="Fiyat Takibi"
        subtitle="Ürün bazında fiyat seyri · KDV hariç ve dahil"
        action={<PriceTabs />}
        compact
      />
      <ProductPrices products={products} now={now} />
    </AppScreen>
  );
}
