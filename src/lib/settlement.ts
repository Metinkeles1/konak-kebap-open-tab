// Hangi alışın ne kadarı ödendi? Saf hesap — DB'ye dokunmaz, sonuç saklanmaz.
//
// 1) Bir alışa ayrılmış ödemeler (PaymentAllocation) o alıştan düşer.
// 2) Geri kalan her şey (genel ödemeler, artan kısımlar, silinmiş alışa ayrılmış
//    tutarlar, toptancıdan alacaklı açılış) havuza girer; havuz önce devir borcunu,
//    sonra en eski alıştan başlayarak açık alışları kapatır.
//
// Böylece devirden kalan + alışlardan kalan − artan havuz = cari bakiye, her zaman.

export type SettlementInput = {
  openingBalance: number; // kuruş
  purchases: { id: string; date: Date; total: number }[]; // total: KDV dahil, kuruş
  payments: { amount: number; allocations: { purchaseId: string; amount: number }[] }[];
};

export type PurchaseSettlement = { total: number; paid: number; remaining: number };

export function settlePurchases(input: SettlementInput): Map<string, PurchaseSettlement> {
  const ordered = [...input.purchases].sort(
    (a, b) => a.date.getTime() - b.date.getTime() || (a.id < b.id ? -1 : 1),
  );
  const result = new Map<string, PurchaseSettlement>(
    ordered.map((p) => [p.id, { total: p.total, paid: 0, remaining: p.total }]),
  );
  const pay = (s: PurchaseSettlement, available: number) => {
    const used = Math.max(0, Math.min(available, s.remaining));
    s.paid += used;
    s.remaining -= used;
    return used;
  };

  let pool = Math.max(0, -input.openingBalance);
  for (const payment of input.payments) {
    let left = payment.amount;
    for (const a of payment.allocations) {
      const target = result.get(a.purchaseId);
      if (target) left -= pay(target, Math.min(a.amount, left));
    }
    pool += left;
  }

  pool -= Math.min(pool, Math.max(0, input.openingBalance));
  for (const p of ordered) pool -= pay(result.get(p.id)!, pool);

  return result;
}
