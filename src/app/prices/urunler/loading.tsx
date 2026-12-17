import { PageHeaderSkeleton, StatGridSkeleton, CardSkeleton } from "@/components/skeleton";

// Ürün grafikleri yükleme iskeleti (ürün listesi + özet + grafik).
export default function Loading() {
  return (
    <>
      <PageHeaderSkeleton />
      <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[340px_minmax(0,1fr)]">
        <CardSkeleton rows={8} />
        <div className="hidden space-y-6 lg:block">
          <StatGridSkeleton />
          <CardSkeleton rows={6} />
        </div>
      </div>
    </>
  );
}
