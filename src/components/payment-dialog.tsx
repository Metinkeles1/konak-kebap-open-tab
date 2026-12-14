"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { createPayment } from "@/app/actions";
import { formatDate } from "@/lib/format";
import { formatKurus, kurusToInput, tlToKurus } from "@/lib/money";
import { inputClass } from "@/components/ui";

/** Tamamı ödenmemiş alış — ödeme penceresinde seçilebilir. */
export type OpenPurchase = {
  id: string;
  date: string; // ISO
  documentNo: string | null;
  summary: string; // ürün adları
  total: number; // kuruş, KDV dahil
  remaining: number; // kuruş
};

type DialogProps = {
  supplierId: string;
  supplierName: string;
  balance: number; // kuruş
  openPurchases: OpenPurchase[]; // eskiden yeniye
};

const OpenPayment = createContext<(purchaseId?: string) => void>(() => {});

/* Sayfada tek ödeme penceresi: hem başlıktaki "Ödeme ekle" hem ekstredeki her
   alışın "Öde" düğmesi bunu açar (ikincisi o alış seçili olarak). */
export function PaymentProvider({ children, ...props }: DialogProps & { children: ReactNode }) {
  const [opened, setOpened] = useState<{ purchaseId?: string } | null>(null);
  const [open] = useState(() => (purchaseId?: string) => setOpened({ purchaseId }));
  return (
    <OpenPayment.Provider value={open}>
      {children}
      {opened && (
        <PaymentDialog {...props} initialPurchaseId={opened.purchaseId} onClose={() => setOpened(null)} />
      )}
    </OpenPayment.Provider>
  );
}

export function PaymentButton() {
  const open = useContext(OpenPayment);
  return (
    <button
      type="button"
      onClick={() => open()}
      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-ember px-4 py-2.5 text-sm font-medium text-white shadow-card transition-colors hover:bg-ember-bright active:bg-ember-bright sm:py-2"
    >
      <span className="text-base leading-none">+</span> Ödeme ekle
    </button>
  );
}

/** Ekstredeki alış satırı: yalnızca bu alışı ödemek için. */
export function PayPurchaseButton({ purchaseId }: { purchaseId: string }) {
  const open = useContext(OpenPayment);
  return (
    <button
      type="button"
      onClick={() => open(purchaseId)}
      title="Yalnızca bu alış için ödeme gir"
      className="rounded-md border border-ember/40 px-3 py-1.5 text-xs font-medium text-ember transition-colors hover:bg-ember-soft active:bg-ember-soft sm:px-2.5 sm:py-0.5"
    >
      Öde
    </button>
  );
}

/** Yazılan tutar (kuruş); boş ya da okunamıyorsa null. */
function parseAmount(text: string): number | null {
  if (!text.trim()) return null;
  try {
    return tlToKurus(text);
  } catch {
    return null;
  }
}

/* Ödeme penceresi (telefonda alttan çekmece) */
function PaymentDialog({
  supplierId,
  supplierName,
  balance,
  openPurchases,
  initialPurchaseId,
  onClose,
}: DialogProps & { initialPurchaseId?: string; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const amountId = useId();

  const sumOf = (ids: string[]) =>
    openPurchases.reduce((s, p) => (ids.includes(p.id) ? s + p.remaining : s), 0);

  const [selected, setSelected] = useState<string[]>(initialPurchaseId ? [initialPurchaseId] : []);
  const [amount, setAmount] = useState(() =>
    initialPurchaseId ? kurusToInput(sumOf([initialPurchaseId])) : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    amountRef.current?.focus();
  }, []);

  // Seçim değişince tutar, seçilenlerin kalan borcu olur (sonra elle değiştirilebilir).
  function select(ids: string[]) {
    setSelected(ids);
    setAmount(ids.length ? kurusToInput(sumOf(ids)) : "");
    setError(null);
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    // <form action> yerine onSubmit: React, action bitince formu sıfırlıyor; hatada
    // yazılan not ve seçilen yöntem kaybolurdu.
    e.preventDefault();
    const kurus = parseAmount(amount);
    if (kurus == null || kurus <= 0) {
      setError("Geçerli bir tutar yazın — örnek: 1500 veya 1500,50");
      return;
    }
    const fd = new FormData(e.currentTarget);
    for (const id of selected) fd.append("purchaseIds", id);
    setError(null);
    startTransition(async () => {
      try {
        // Beklenen hatalar değer olarak döner (bkz. actions.ts ActionResult).
        const res = await createPayment(fd);
        if (res.ok) onClose();
        else setError(res.error);
      } catch {
        setError("Ödeme kaydedilemedi. Bağlantıyı kontrol edip tekrar deneyin.");
      }
    });
  }

  const target = sumOf(selected);
  const kurus = parseAmount(amount);
  const one = selected.length === 1;
  let hint: string;
  if (!selected.length) {
    hint = "Alış seçmezseniz ödeme en eski borçtan başlayarak düşer.";
  } else if (kurus == null || kurus <= 0) {
    hint = `Seçilen alışların kalan borcu ${formatKurus(target)}.`;
  } else if (kurus < target) {
    hint = `Kısmi ödeme: seçilen ${one ? "alışta" : "alışlarda"} ${formatKurus(target - kurus)} borç kalır.`;
  } else if (kurus > target) {
    hint = `Seçilen ${one ? "alış" : "alışlar"} kapanır; fazla olan ${formatKurus(kurus - target)} en eski borçtan düşer.`;
  } else {
    hint = one ? "Bu alış tamamen kapanır." : `${selected.length} alış tamamen kapanır.`;
  }

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      // Arka plana tıklayınca kapat
      onClick={(e) => e.target === dialogRef.current && onClose()}
      aria-label="Ödeme ekle"
      className="m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-card border border-line bg-surface p-0 text-ink shadow-pop backdrop:bg-espresso/40 backdrop:backdrop-blur-[2px] sm:m-auto sm:max-w-md sm:rounded-card"
    >
      <form onSubmit={submit}>
        <input type="hidden" name="supplierId" value={supplierId} />

        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-[15px] font-semibold tracking-tight">Ödeme ekle</h2>
            <p className="mt-0.5 text-xs text-muted">{supplierName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="rounded-md px-2 py-1 text-lg leading-none text-muted hover:bg-surface-2 hover:text-ink"
          >
            ×
          </button>
        </header>

        <div className="space-y-4 px-5 py-5">
          <div className="flex items-center justify-between rounded-lg bg-surface-2 px-4 py-3 text-sm">
            <span className="text-muted">Toplam kalan borç</span>
            <span className={`nums font-semibold ${balance > 0 ? "text-debt" : "text-credit"}`}>
              {formatKurus(balance)}
            </span>
          </div>

          {openPurchases.length > 0 && (
            <fieldset>
              <legend className="mb-1.5 text-xs font-medium text-ink-soft">
                Hangi alış için? <span className="font-normal text-muted">(isteğe bağlı)</span>
              </legend>
              <ul className="max-h-56 divide-y divide-line overflow-y-auto rounded-lg border border-line">
                {/* En yeni üstte — ekstreyle aynı sıra */}
                {[...openPurchases].reverse().map((p) => {
                  const checked = selected.includes(p.id);
                  return (
                    <li key={p.id}>
                      <label
                        className={`flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors ${
                          checked ? "bg-ember-soft" : "hover:bg-surface-2"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            select(checked ? selected.filter((id) => id !== p.id) : [...selected, p.id])
                          }
                          className="h-4 w-4 shrink-0 accent-ember"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="nums block text-sm font-medium text-ink">
                            {formatDate(p.date)}
                            {p.documentNo && (
                              <span className="ml-2 text-xs font-normal text-muted">{p.documentNo}</span>
                            )}
                          </span>
                          <span className="block truncate text-xs text-muted">{p.summary}</span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="nums block text-sm font-semibold text-debt">
                            {formatKurus(p.remaining)}
                          </span>
                          {p.remaining < p.total && (
                            <span className="nums block text-[11px] text-muted">
                              toplam {formatKurus(p.total)}
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          )}

          {/* label yalnızca metni sarar; içine düğme koyarsak label o düğmeye bağlanır */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-ink-soft">
              <label htmlFor={amountId}>Tutar (TL) *</label>
              {balance > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    select([]);
                    setAmount(kurusToInput(balance));
                  }}
                  className="font-medium text-ember hover:text-ember-bright"
                >
                  Borcun tamamı
                </button>
              )}
            </div>
            <input
              ref={amountRef}
              id={amountId}
              name="amount"
              required
              inputMode="decimal"
              placeholder="0,00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className={`${inputClass} nums py-3 text-lg`}
            />
            {openPurchases.length > 0 && (
              <p aria-live="polite" className="mt-1.5 text-xs text-muted">
                {hint}
              </p>
            )}
          </div>

          <fieldset>
            <legend className="mb-1.5 text-xs font-medium text-ink-soft">Ödeme yöntemi</legend>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {[
                ["NAKIT", "Nakit"],
                ["HAVALE", "Havale"],
                ["KART", "Kart"],
                ["CEK", "Çek"],
                ["DIGER", "Diğer"],
              ].map(([value, label]) => (
                <label key={value} className="cursor-pointer">
                  <input
                    type="radio"
                    name="method"
                    value={value}
                    defaultChecked={value === "NAKIT"}
                    className="peer sr-only"
                  />
                  <span className="block rounded-lg border border-line px-2 py-2 text-center text-sm text-ink-soft transition-colors hover:bg-surface-2 peer-checked:border-ember peer-checked:bg-ember-soft peer-checked:font-medium peer-checked:text-ember peer-focus-visible:ring-2 peer-focus-visible:ring-ember/30">
                    {label}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-ink-soft">Not</span>
            <input name="note" placeholder="İsteğe bağlı" className={inputClass} />
          </label>

          {error && (
            <p role="alert" className="rounded-lg bg-debt-soft px-3 py-2 text-sm text-debt">
              {error}
            </p>
          )}
        </div>

        <footer className="sticky bottom-0 flex gap-3 border-t border-line bg-surface px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink hover:bg-surface-2"
          >
            Vazgeç
          </button>
          <button
            type="submit"
            disabled={pending}
            className="inline-flex flex-2 items-center justify-center gap-1.5 rounded-lg bg-ember px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-ember-bright disabled:cursor-not-allowed disabled:bg-ember/60"
          >
            {pending && (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent" />
            )}
            {pending ? "Kaydediliyor…" : "Ödemeyi kaydet"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
