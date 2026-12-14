import { prisma } from "@/lib/prisma";
import { settlePurchases } from "@/lib/settlement";
import type { PaymentWithPurchases } from "@/lib/validations";

// Ödeme oluşturmanın tek yolu (form + API). Alış seçildiyse tutar, seçilenlere
// eskiden yeniye kalan borçları kadar ayrılır; artan kısım genel ödeme sayılır.
export async function createAllocatedPayment({ purchaseIds, ...data }: PaymentWithPurchases) {
  const selected = new Set(purchaseIds);
  if (!selected.size) return prisma.payment.create({ data });

  const [supplier, purchases, payments] = await Promise.all([
    prisma.supplier.findFirst({
      where: { id: data.supplierId, deletedAt: null },
      select: { openingBalance: true },
    }),
    prisma.purchase.findMany({
      where: { supplierId: data.supplierId, deletedAt: null },
      orderBy: [{ date: "asc" }, { id: "asc" }],
      select: { id: true, date: true, vatAmount: true, items: { select: { lineTotal: true } } },
    }),
    prisma.payment.findMany({
      where: { supplierId: data.supplierId, deletedAt: null },
      orderBy: { date: "asc" },
      select: { amount: true, allocations: { select: { purchaseId: true, amount: true } } },
    }),
  ]);
  if (!supplier) throw new Error("Toptancı bulunamadı");

  const settlement = settlePurchases({
    openingBalance: supplier.openingBalance,
    purchases: purchases.map((p) => ({
      id: p.id,
      date: p.date,
      total: p.items.reduce((s, i) => s + i.lineTotal, 0) + p.vatAmount,
    })),
    payments,
  });

  // Ekran açıkken başka bir yerden ödenmiş ya da silinmiş olabilir.
  for (const id of selected) {
    if (!settlement.get(id)?.remaining) {
      throw new Error("Seçilen alış silinmiş ya da zaten ödenmiş. Sayfayı yenileyip tekrar deneyin.");
    }
  }

  let left = data.amount;
  const allocations: { purchaseId: string; amount: number }[] = [];
  for (const p of purchases) {
    if (!selected.has(p.id) || left <= 0) continue;
    const amount = Math.min(left, settlement.get(p.id)!.remaining);
    allocations.push({ purchaseId: p.id, amount });
    left -= amount;
  }
  return prisma.payment.create({ data: { ...data, allocations: { create: allocations } } });
}
