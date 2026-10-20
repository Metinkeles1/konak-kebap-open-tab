"use client";

// WhatsApp cari mutabakat — alış sonrası (kalemler + önceki bakiye → güncel borç)
// ya da genel bakiye (son hareketler ya da seçilen dönemin hesap özeti). Mesaj
// önizlenir, istenirse düzenlenir, tek tuşla toptancının WhatsApp sohbetine gönderilir.
import { useEffect, useState } from "react";
import { loadBalanceReconciliation, loadPurchaseReconciliation } from "@/app/actions";
import { formatKurus } from "@/lib/money";
import { formatDate } from "@/lib/format";
import type {
  BalanceReconciliation,
  PurchaseReconciliation,
  ReconPeriod,
} from "@/lib/reconciliation";
import { Modal } from "@/components/modal";
import { inputClass } from "@/components/ui";
import {
  buildBalanceReconText,
  buildPurchaseReconText,
  periodEndDay,
  waPhone,
  WaIcon,
  WhatsAppButton,
} from "@/components/whatsapp";

export type ReconSource =
  | { type: "purchase"; purchaseId: string }
  | { type: "balance"; supplierId: string };

type Data = PurchaseReconciliation | BalanceReconciliation;

function balanceText(k: number) {
  return k < 0 ? `${formatKurus(-k)} alacak` : formatKurus(k);
}

// --- Dönem seçimi (yalnız genel bakiye mutabakatında) ---
type Preset = "recent" | "thisMonth" | "lastMonth" | "custom";

const PRESETS: { key: Preset; label: string }[] = [
  { key: "recent", label: "Son hareketler" },
  { key: "thisMonth", label: "Bu ay" },
  { key: "lastMonth", label: "Geçen ay" },
  { key: "custom", label: "Tarih seç" },
];

// <input type="date"> değeri (yerel gün, "yyyy-aa-gg").
function ymd(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function dayStart(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

// Sınırlar yerel (telefonun) gün başına göre: [from, to).
// null = dönem yok (son hareketler), undefined = özel aralık eksik/ters.
function presetPeriod(preset: Preset, from: string, to: string): ReconPeriod | null | undefined {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (preset) {
    case "recent":
      return null;
    case "thisMonth":
      return { from: new Date(y, m, 1).toISOString(), to: new Date(y, m + 1, 1).toISOString() };
    case "lastMonth":
      return { from: new Date(y, m - 1, 1).toISOString(), to: new Date(y, m, 1).toISOString() };
    case "custom": {
      const f = dayStart(from);
      const t = dayStart(to);
      if (!f || !t || f > t) return undefined;
      const end = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1);
      return { from: f.toISOString(), to: end.toISOString() };
    }
  }
}

function Figure({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2">
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted">{label}</p>
      <p className={`nums mt-0.5 text-sm ${strong ? "font-semibold text-debt" : "text-ink"}`}>
        {value}
      </p>
    </div>
  );
}

/** Pencere içeriği — hem bağımsız pencerede hem alış detay modalında kullanılır. */
export function ReconciliationPanel({
  source,
  savedNote,
  onClose,
}: {
  source: ReconSource;
  /** Alış yeni kaydedildiyse üstte gösterilen onay satırı. */
  savedNote?: string;
  onClose?: () => void;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [preset, setPreset] = useState<Preset>("recent");
  const [customFrom, setCustomFrom] = useState(() => {
    const n = new Date();
    return ymd(new Date(n.getFullYear(), n.getMonth(), 1));
  });
  const [customTo, setCustomTo] = useState(() => ymd(new Date()));
  const period = source.type === "balance" ? presetPeriod(preset, customFrom, customTo) : null;
  const periodKey =
    period === undefined ? "invalid" : period ? `${period.from}|${period.to}` : "recent";

  // Dönem değişince eski önizleme silinir; yeni veri gelene dek iskelet görünür.
  // (Düzenlenmiş mesaj da yeni döneme göre yeniden üretilir.)
  function changePeriod(apply: () => void) {
    apply();
    setData(null);
    setError(null);
  }

  const sourceKey = source.type === "purchase" ? source.purchaseId : source.supplierId;
  useEffect(() => {
    if (period === undefined) return; // özel aralık eksik/ters — düzeltilmesi beklenir
    let alive = true;
    (async () => {
      try {
        const d =
          source.type === "purchase"
            ? await loadPurchaseReconciliation(source.purchaseId)
            : await loadBalanceReconciliation(source.supplierId, period);
        if (!alive) return;
        if (!d) return setError("Kayıt bulunamadı (silinmiş olabilir).");
        setData(d);
        setText(d.kind === "purchase" ? buildPurchaseReconText(d) : buildBalanceReconText(d));
      } catch {
        if (alive) setError("Mutabakat bilgisi alınamadı. Bağlantıyı kontrol edip tekrar deneyin.");
      }
    })();
    return () => {
      alive = false;
    };
    // source nesnesi her render'da yeni olabilir; kimlik değişince yeniden yükle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.type, sourceKey, periodKey]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Pano izni yoksa kullanıcı metni kutudan elle kopyalayabilir.
    }
  }

  return (
    <div className="space-y-4">
      {savedNote && (
        <p className="rounded-lg border border-credit/20 bg-credit-soft px-3 py-2.5 text-sm font-medium text-credit">
          ✓ {savedNote}
        </p>
      )}

      {source.type === "balance" && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Mutabakat dönemi">
            {PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => p.key !== preset && changePeriod(() => setPreset(p.key))}
                aria-pressed={preset === p.key}
                className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${
                  preset === p.key
                    ? "border-ember bg-ember text-white"
                    : "border-line bg-surface text-ink hover:bg-surface-2"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          {preset === "custom" && (
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[11px] font-medium uppercase tracking-wider text-muted">
                Başlangıç
                <input
                  type="date"
                  value={customFrom}
                  max={customTo || undefined}
                  onChange={(e) => changePeriod(() => setCustomFrom(e.target.value))}
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-medium uppercase tracking-wider text-muted">
                Bitiş
                <input
                  type="date"
                  value={customTo}
                  min={customFrom || undefined}
                  onChange={(e) => changePeriod(() => setCustomTo(e.target.value))}
                  className={inputClass}
                />
              </label>
            </div>
          )}
          {period === undefined && (
            <p className="text-xs text-debt">
              Geçerli bir başlangıç ve bitiş tarihi seç (başlangıç bitişten sonra olamaz).
            </p>
          )}
        </div>
      )}

      {period === undefined ? null : error ? (
        <p className="rounded-lg border border-debt/20 bg-debt-soft px-3 py-2.5 text-sm text-debt">
          {error}
        </p>
      ) : !data ? (
        <div className="space-y-2" aria-busy>
          <div className="h-14 animate-pulse rounded-lg bg-line/70" />
          <div className="h-48 animate-pulse rounded-lg bg-line/70" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {data.kind === "purchase" ? (
              <>
                <Figure label="Önceki bakiye" value={balanceText(data.balanceBefore)} />
                <Figure label="Bu alış" value={`+${formatKurus(data.total)}`} />
                <Figure label="Toplam borç" value={balanceText(data.balanceAfter)} strong />
              </>
            ) : data.period ? (
              <>
                <Figure label="Devir" value={balanceText(data.openingBalance)} />
                <Figure
                  label="Alış / Ödeme"
                  value={`+${formatKurus(data.purchaseTotal)} / −${formatKurus(data.paymentTotal)}`}
                />
                <Figure
                  label={`${formatDate(periodEndDay(data.period.to, data.asOf))} bakiye`}
                  value={balanceText(data.closingBalance)}
                  strong
                />
              </>
            ) : (
              <Figure label="Güncel borç" value={balanceText(data.balanceNow)} strong />
            )}
          </div>

          <label className="flex flex-col gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted">
            Gönderilecek mesaj · istersen düzenle
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={Math.min(18, text.split("\n").length + 1)}
              className="w-full resize-y rounded-lg border border-line bg-surface px-3 py-2.5 font-mono text-[12.5px] normal-case leading-relaxed tracking-normal text-ink outline-none transition focus:border-ember focus:ring-2 focus:ring-ember/15"
            />
          </label>

          {!waPhone(data.supplierPhone) && (
            <p className="text-xs text-muted">
              {data.supplierName} için telefon kayıtlı değil — WhatsApp açılınca kişiyi sen
              seçersin. Toptancılar sayfasından telefon eklersen doğrudan onun sohbeti açılır.
            </p>
          )}

          <div className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-center">
            <WhatsAppButton
              phone={data.supplierPhone}
              text={text}
              disabled={!text.trim()}
              label="WhatsApp ile mutabakat gönder"
            />
            <button
              type="button"
              onClick={copy}
              className="rounded-lg border border-line bg-surface px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-surface-2 sm:py-2"
            >
              {copied ? "Kopyalandı ✓" : "Metni kopyala"}
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-4 py-2.5 text-sm font-medium text-muted transition-colors hover:text-ink sm:ml-auto sm:py-2"
              >
                Kapat
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Bağımsız mutabakat penceresi (alış kaydından sonra / toptancı sayfasından). */
export function ReconciliationDialog({
  source,
  supplierName,
  savedNote,
  onClose,
}: {
  source: ReconSource;
  supplierName?: string;
  savedNote?: string;
  onClose: () => void;
}) {
  return (
    <Modal
      title="Mutabakat gönder"
      subtitle={supplierName}
      onClose={onClose}
      maxWidth="max-w-xl"
    >
      <ReconciliationPanel source={source} savedNote={savedNote} onClose={onClose} />
    </Modal>
  );
}

/** Toptancı sayfası başlığındaki "Mutabakat" düğmesi (genel bakiye mutabakatı). */
export function BalanceReconButton({
  supplierId,
  supplierName,
}: {
  supplierId: string;
  supplierName: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-4 py-2.5 text-sm font-medium text-ink shadow-card transition-colors hover:bg-surface-2 active:bg-surface-2 sm:py-2"
      >
        Mutabakat gönder
      </button>
      {open && (
        <ReconciliationDialog
          source={{ type: "balance", supplierId }}
          supplierName={supplierName}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** Cari ekstredeki alış satırı: dokununca yalnızca o alışın mutabakatı açılır. */
export function PurchaseReconButton({
  purchaseId,
  supplierName,
  label,
}: {
  purchaseId: string;
  supplierName: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Bu alışın mutabakatını WhatsApp'tan gönder"
        className="-mx-1.5 -my-1 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 font-medium text-ink transition-colors hover:bg-[#25D366]/10 hover:text-[#128C7E] active:bg-[#25D366]/10"
      >
        {label}
        <span className="text-[#128C7E]">
          <WaIcon />
        </span>
      </button>
      {open && (
        <ReconciliationDialog
          source={{ type: "purchase", purchaseId }}
          supplierName={supplierName}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
