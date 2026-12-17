"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { formatKurus, formatKurusShort } from "@/lib/money";
import { formatDate } from "@/lib/format";
import {
  summarizeLine,
  SUSPECT_PCT,
  type LineSummary,
  type PriceLine,
} from "@/lib/price-tracking";
import { EmptyState, inputClass } from "@/components/ui";
import { Modal } from "@/components/modal";
import { Sparkline, TrendDelta } from "@/components/charts";
import { Segmented } from "@/components/segmented";

const DAY = 24 * 60 * 60 * 1000;

const PERIODS = [
  { id: "30", label: "30 gün", days: 30 },
  { id: "90", label: "3 ay", days: 90 },
  { id: "180", label: "6 ay", days: 180 },
  { id: "365", label: "1 yıl", days: 365 },
  { id: "all", label: "Tümü", days: null },
] as const;
type PeriodId = (typeof PERIODS)[number]["id"];

const DIRECTIONS = [
  { id: "up", label: "Zamlananlar" },
  { id: "down", label: "İndirimler" },
  { id: "all", label: "Tüm değişenler" },
] as const;
type Direction = (typeof DIRECTIONS)[number]["id"];

const SORTS = [
  { id: "pct", label: "Zam oranı" },
  { id: "extra", label: "Fazla ödenen" },
  { id: "recent", label: "En son değişen" },
  { id: "name", label: "Ürün adı" },
] as const;
type SortId = (typeof SORTS)[number]["id"];

const NO_SUPPLIER = "-";
const lc = (s: string) => s.trim().toLocaleLowerCase("tr");
// İşaret ile tutar arasına kelime birleştirici (U+2060) → dar kartta satır bölünmez.
const fmtSignedKurus = (k: number) =>
  `${k > 0 ? "+" : k < 0 ? "−" : ""}⁠${formatKurus(Math.abs(k))}`;
const fmtPct = (pct: number) =>
  `${pct > 0 ? "+" : pct < 0 ? "−" : ""}%${Math.abs(pct).toLocaleString("tr-TR", { maximumFractionDigits: 1 })}`;

// Fazla ödenen / indirim kazancı — işarete göre renkli.
function ExtraCost({ kurus }: { kurus: number }) {
  if (kurus === 0) return <span className="text-muted">—</span>;
  return (
    <span className={`nums font-medium ${kurus > 0 ? "text-debt" : "text-credit"}`}>
      {kurus > 0 ? "+" : "−"}
      {formatKurus(Math.abs(kurus))}
    </span>
  );
}

export function PriceTracker({ lines, now }: { lines: PriceLine[]; now: number }) {
  const [period, setPeriod] = useState<PeriodId>("180");
  const [direction, setDirection] = useState<Direction>("up");
  const [sort, setSort] = useState<SortId>("pct");
  const [supplier, setSupplier] = useState<string>("");
  const [q, setQ] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  // "Kontrol et" çipi: yalnızca olası hatalı girişleri listele (yön filtresi yerine).
  const [suspectOnly, setSuspectOnly] = useState(false);

  const days = PERIODS.find((p) => p.id === period)!.days;
  const since = days == null ? null : now - days * DAY;

  // Dönem değişince tüm hatlar yeniden özetlenir (istemcide, anında).
  const summaries = useMemo(
    () => lines.map((l) => summarizeLine(l, since)).filter((s): s is LineSummary => !!s),
    [lines, since],
  );
  const changed = useMemo(() => summaries.filter((s) => s.changes.length > 0), [summaries]);

  // Özet metrikler
  // Olası hatalı girişler (tek adımda ≥%60) toplamları bozmasın diye hariç tutulur;
  // listede "kontrol et" rozetiyle görünmeye devam eder.
  const stats = useMemo(() => {
    const reliable = changed.filter((s) => !s.suspect);
    const up = reliable.filter((s) => s.pct > 0);
    const down = reliable.filter((s) => s.pct < 0);
    // Alışlara yansıyan zam = aynı alışlar dönem başı fiyatlarıyla yapılsaydı
    // ne tutardı, ona göre fark (harcama ağırlıklı; fiyatı değişmeyenler de dahil).
    let spend = 0;
    let baseCost = 0;
    for (const s of summaries) {
      if (s.suspect) continue;
      spend += s.spend;
      baseCost += s.baseCost;
    }
    const top = up.reduce<LineSummary | null>((m, s) => (!m || s.pct > m.pct ? s : m), null);
    return {
      upCount: up.length,
      downCount: down.length,
      extra: spend - baseCost,
      weightedPct: baseCost > 0 ? ((spend - baseCost) / baseCost) * 100 : 0,
      hasBuys: baseCost > 0,
      top,
      suspectCount: changed.length - reliable.length,
    };
  }, [changed, summaries]);

  // Toptancı bazında zam özeti
  const bySupplier = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; up: number; down: number; pctSum: number; extra: number }
    >();
    for (const s of changed) {
      if (s.suspect || s.pct === 0) continue;
      const id = s.line.supplierId ?? NO_SUPPLIER;
      const cur = map.get(id) ?? {
        id,
        name: s.line.supplierName ?? "Toptancı belirtilmemiş",
        up: 0,
        down: 0,
        pctSum: 0,
        extra: 0,
      };
      if (s.pct > 0) cur.up++;
      if (s.pct < 0) cur.down++;
      cur.pctSum += s.pct;
      cur.extra += s.extraCost;
      map.set(id, cur);
    }
    return [...map.values()]
      .map((r) => ({ ...r, avgPct: r.pctSum / (r.up + r.down || 1) }))
      .sort((a, b) => b.extra - a.extra || b.avgPct - a.avgPct);
  }, [changed]);

  const supplierOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of lines) {
      map.set(l.supplierId ?? NO_SUPPLIER, l.supplierName ?? "Toptancı belirtilmemiş");
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], "tr"));
  }, [lines]);

  const rows = useMemo(() => {
    const needle = lc(q);
    const list = changed.filter((s) => {
      if (suspectOnly) {
        if (!s.suspect) return false;
      } else {
        if (direction === "up" && s.pct <= 0) return false;
        if (direction === "down" && s.pct >= 0) return false;
      }
      if (supplier && (s.line.supplierId ?? NO_SUPPLIER) !== supplier) return false;
      if (
        needle &&
        !lc(s.line.productName).includes(needle) &&
        !lc(s.line.packageName).includes(needle)
      )
        return false;
      return true;
    });
    const byName = (a: LineSummary, b: LineSummary) =>
      a.line.productName.localeCompare(b.line.productName, "tr") ||
      a.line.packageName.localeCompare(b.line.packageName, "tr");
    return list.sort((a, b) => {
      switch (sort) {
        case "pct":
          // İndirim görünümünde en büyük indirim üstte.
          return direction === "down" ? a.pct - b.pct : b.pct - a.pct;
        case "extra":
          return direction === "down" ? a.extraCost - b.extraCost : b.extraCost - a.extraCost;
        case "recent":
          return (b.lastChange ?? 0) - (a.lastChange ?? 0);
        default:
          return byName(a, b);
      }
    });
  }, [changed, direction, suspectOnly, supplier, q, sort]);

  // Açık pencere: dönem/filtre değişse de aynı hattın güncel özeti gösterilir.
  const openRow = openKey ? summaries.find((s) => s.line.key === openKey) ?? null : null;
  const closeSheet = useCallback(() => setOpenKey(null), []);

  const periodLabel = days == null ? "tüm zamanlar" : `son ${PERIODS.find((p) => p.id === period)!.label}`;

  if (lines.length === 0) {
    return (
      <div className="rounded-card border border-line bg-surface shadow-card">
        <EmptyState
          title="Henüz fiyat kaydı yok."
          hint="Alış girdikçe ya da ürün fiyatlarını güncelledikçe zamlar burada görünür."
          cta={{ href: "/purchases", label: "Alış gir" }}
        />
      </div>
    );
  }

  return (
    // Tek ekran: sayfa kaymaz; yalnızca kalem listesi (ve geniş ekranda toptancı
    // paneli) kendi kutusunda kayar. Bkz. components/app-screen.tsx.
    <div className="flex min-h-0 flex-1 flex-col gap-3 sm:gap-4">
      {/* Dönem seçimi */}
      <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <Segmented options={PERIODS} value={period} onChange={setPeriod} />
        <p className="hidden text-xs text-muted sm:block">
          {since != null ? `${formatDate(since)} → bugün` : "İlk kayıttan bugüne"} · aynı
          toptancının aynı birim fiyatı karşılaştırılır
        </p>
      </div>

      {/* Özet — tek satır, küçük kutular (telefonda da 4'ü yan yana). */}
      <div className="grid shrink-0 grid-cols-4 gap-2 sm:gap-3">
        <MiniStat
          label="Zamlanan"
          value={String(stats.upCount)}
          tone={stats.upCount > 0 ? "text-debt" : "text-ink"}
          hint={`${stats.downCount} indirim · ${periodLabel}`}
        />
        <MiniStat
          label="Yansıyan"
          value={stats.hasBuys ? fmtPct(stats.weightedPct) : "—"}
          tone={stats.weightedPct > 0 ? "text-debt" : stats.weightedPct < 0 ? "text-credit" : "text-ink"}
          hint={stats.hasBuys ? "Harcamaya göre ağırlıklı" : "Bu dönemde alış yok"}
        />
        <MiniStat
          label="Zam farkı"
          value={`${stats.extra > 0 ? "+" : stats.extra < 0 ? "−" : ""}${formatKurusShort(Math.abs(stats.extra))}`}
          tone={stats.extra > 0 ? "text-debt" : stats.extra < 0 ? "text-credit" : "text-ink"}
          hint={`${fmtSignedKurus(stats.extra)} · eski fiyata göre`}
        />
        <MiniStat
          label="En yüksek"
          value={stats.top ? fmtPct(stats.top.pct) : "—"}
          tone={stats.top ? "text-ember" : "text-ink"}
          hint={stats.top ? `${stats.top.line.productName} · ${stats.top.line.packageName}` : "Zam yok"}
        />
      </div>

      <div className="flex min-h-0 flex-1 gap-4">
        {/* Kalem listesi — kalan yüksekliği doldurur, içi kayar. */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card">
          <div className="shrink-0 space-y-2.5 border-b border-line p-3 sm:p-4">
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1 sm:max-w-72">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">
                  ⌕
                </span>
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Ürün ara…"
                  className={`${inputClass} pl-9`}
                />
              </div>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as SortId)}
                className={`${inputClass} w-auto! max-w-40 shrink-0 truncate`}
                aria-label="Sıralama"
              >
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    ↕ {s.label}
                  </option>
                ))}
              </select>
              <select
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                className={`${inputClass} hidden w-44! shrink-0 truncate md:block 2xl:hidden`}
                aria-label="Toptancı"
              >
                <option value="">Tüm toptancılar</option>
                {supplierOptions.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div className="no-scrollbar -mx-3 flex items-center gap-1.5 overflow-x-auto px-3 sm:-mx-4 sm:px-4">
              {DIRECTIONS.map((d) => (
                <Chip
                  key={d.id}
                  active={!suspectOnly && direction === d.id}
                  onClick={() => {
                    setSuspectOnly(false);
                    setDirection(d.id);
                  }}
                >
                  {d.label}
                  <span className="nums ml-1 opacity-70">
                    {d.id === "up" ? stats.upCount : d.id === "down" ? stats.downCount : changed.length}
                  </span>
                </Chip>
              ))}
              {stats.suspectCount > 0 && (
                <Chip
                  active={suspectOnly}
                  onClick={() => setSuspectOnly(!suspectOnly)}
                  className={suspectOnly ? "" : "border-ember/30! bg-ember-soft! text-ember!"}
                  title={`Fiyatı tek seferde %${SUSPECT_PCT}'tan fazla değişmiş; büyük olasılıkla yanlış giriş (ör. koli yerine adet fiyatı). Toplamlara katılmadı.`}
                >
                  ⚠ Kontrol et <span className="nums ml-0.5">{stats.suspectCount}</span>
                </Chip>
              )}
              {bySupplier.length > 0 && <span className="mx-1 h-5 w-px shrink-0 bg-line md:hidden" />}
              {bySupplier.map((r) => (
                <Chip
                  key={r.id}
                  active={supplier === r.id}
                  onClick={() => setSupplier(supplier === r.id ? "" : r.id)}
                  className="md:hidden"
                >
                  {r.name}
                  {r.up > 0 && <span className="nums ml-1 text-debt">▲{r.up}</span>}
                </Chip>
              ))}
            </div>
          </div>

          {rows.length === 0 ? (
            <p className="px-5 py-12 text-center text-sm text-muted">
              {changed.length === 0
                ? `Bu dönemde (${periodLabel}) fiyatı değişen kalem yok.`
                : "Bu filtreye uyan kalem yok."}
            </p>
          ) : (
            <>
              <div className="hidden shrink-0 grid-cols-[minmax(0,1fr)_170px_80px_110px] gap-4 border-b border-line px-5 py-2.5 text-[11px] uppercase tracking-wider text-muted md:grid lg:grid-cols-[minmax(0,1fr)_120px_190px_80px_120px]">
                <span className="truncate">Ürün · toptancı · {rows.length} kalem</span>
                <span className="hidden lg:block">Seyir</span>
                <span className="text-right">Dönem başı → güncel</span>
                <span className="text-right">Değişim</span>
                <span className="text-right">Fazla ödenen</span>
              </div>
              <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain">
                {rows.map((s) => (
                  <PriceRow
                    key={s.line.key}
                    s={s}
                    open={openKey === s.line.key}
                    onToggle={() => setOpenKey(s.line.key)}
                  />
                ))}
              </ul>
            </>
          )}
        </section>

        {/* Toptancı bazında — çok geniş ekranda sağ panel (dar ekranda açılır menü); dokununca listeyi filtreler. */}
        {bySupplier.length > 0 && (
          <aside className="hidden min-h-0 w-80 shrink-0 flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card 2xl:flex">
            <header className="shrink-0 border-b border-line px-5 py-3.5">
              <h2 className="text-[13px] font-semibold tracking-tight text-ink">Toptancı bazında</h2>
              <p className="mt-0.5 text-[11px] text-muted">Seçince liste o toptancıya filtrelenir</p>
            </header>
            <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain">
              {bySupplier.map((r) => {
                const active = supplier === r.id;
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => setSupplier(active ? "" : r.id)}
                      aria-pressed={active}
                      className={`relative flex w-full items-center justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-surface-2 ${
                        active ? "bg-ember-soft/50" : ""
                      }`}
                    >
                      {active && <span className="absolute inset-y-2 left-0 w-0.75 rounded-r-full bg-ember" />}
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-ink">{r.name}</span>
                        <span className="text-xs text-muted">
                          {r.up} zam{r.down > 0 ? ` · ${r.down} indirim` : ""} · ort.{" "}
                          <span className={r.avgPct > 0 ? "text-debt" : r.avgPct < 0 ? "text-credit" : ""}>
                            {fmtPct(r.avgPct)}
                          </span>
                        </span>
                      </span>
                      <span className="text-right text-sm">
                        <ExtraCost kurus={r.extra} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>
        )}
      </div>

      {openRow && <PriceSheet s={openRow} periodLabel={periodLabel} onClose={closeSheet} />}
    </div>
  );
}

function PriceRow({
  s,
  open,
  onToggle,
}: {
  s: LineSummary;
  open: boolean;
  onToggle: () => void;
}) {
  const { line } = s;
  return (
    <li className="cv-row">
      <button
        type="button"
        onClick={onToggle}
        aria-haspopup="dialog"
        className={`group grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2.5 md:py-3 text-left transition-colors hover:bg-surface-2 active:bg-surface-2 md:gap-x-4 md:px-5 md:grid-cols-[minmax(0,1fr)_170px_80px_110px] lg:grid-cols-[minmax(0,1fr)_120px_190px_80px_120px] ${
          open ? "bg-surface-2" : ""
        }`}
      >
        <span className="col-start-1 row-start-1 min-w-0 md:col-start-auto md:row-start-auto">
          <span className="block truncate text-sm font-medium text-ink group-hover:text-ember">
            {/* Uyarı adın başında: uzun adlar kırpılsa da görünür kalır. */}
            {s.suspect && (
              <span
                title="Fiyat tek seferde çok büyük değişmiş; yanlış giriş olabilir. Toplamlara katılmadı."
                className="mr-1.5 inline-block whitespace-nowrap rounded-full border border-ember/25 bg-ember-soft px-1.5 py-px align-middle text-[10px] font-medium text-ember"
              >
                ⚠<span className="hidden md:inline"> kontrol et</span>
              </span>
            )}
            {line.productName} <span className="font-normal text-muted">· {line.packageName}</span>
          </span>
          <span className="block truncate text-xs text-muted">
            {line.supplierName ?? "Toptancı belirtilmemiş"}
            <span className="hidden md:inline">
              {" "}
              · <span className="nums">{s.changes.length}</span> değişim
            </span>{" "}
            · son <span className="nums">{s.lastChange ? formatDate(s.lastChange) : "—"}</span>
          </span>
        </span>

        <span className="hidden lg:block">
          <Sparkline points={s.series} tone={s.pct > 0 ? "debt" : "credit"} width={110} height={30} />
        </span>

        <span className="nums col-start-1 row-start-2 text-sm text-muted md:col-start-auto md:row-start-auto md:text-right">
          {formatKurus(s.basePrice)} →{" "}
          <span className="font-medium text-ink">{formatKurus(s.currentPrice)}</span>
        </span>

        <span className="col-start-2 row-start-1 text-right md:col-start-auto md:row-start-auto">
          <TrendDelta pct={s.pct} />
          <span
            className={`nums block text-[11px] ${s.diff > 0 ? "text-debt" : s.diff < 0 ? "text-credit" : "text-muted"}`}
          >
            {s.diff > 0 ? "+" : s.diff < 0 ? "−" : ""}
            {formatKurus(Math.abs(s.diff))}
          </span>
        </span>

        <span className="col-start-2 row-start-2 text-right text-sm md:col-start-auto md:row-start-auto">
          <span className="mr-1 text-[11px] text-muted md:hidden">Fazla ödenen:</span>
          <ExtraCost kurus={s.extraCost} />
        </span>
      </button>

    </li>
  );
}

// Liste başlığındaki yön / toptancı çipi.
function Chip({
  active,
  onClick,
  children,
  className = "",
  title,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      aria-pressed={active}
      className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
        active
          ? "border-ink bg-ink text-surface"
          : "border-line bg-surface text-ink-soft hover:border-line-strong active:bg-surface-2"
      } ${className}`}
    >
      {children}
    </button>
  );
}

// Bir kalemin ayrıntısı — telefonda alttan açılan pencere, geniş ekranda ortada kart.
function PriceSheet({
  s,
  periodLabel,
  onClose,
}: {
  s: LineSummary;
  periodLabel: string;
  onClose: () => void;
}) {
  const { line } = s;
  const tone = s.pct > 0 ? "text-debt" : s.pct < 0 ? "text-credit" : "text-ink";
  return (
    <Modal
      onClose={onClose}
      maxWidth="max-w-lg"
      title={line.productName}
      subtitle={
        <>
          {line.packageName} · {line.supplierName ?? "Toptancı belirtilmemiş"} · {periodLabel}
        </>
      }
    >
      <div className="space-y-5">
        {/* Dönem başı → güncel */}
        <div className="rounded-xl border border-line bg-surface p-4 shadow-card">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-muted">Güncel fiyat</p>
              <p className="nums mt-1 font-display text-3xl font-semibold leading-none text-ink">
                {formatKurus(s.currentPrice)}
              </p>
              <p className="nums mt-1.5 text-xs text-muted">
                dönem başı {formatKurus(s.basePrice)}
              </p>
            </div>
            <div className="text-right">
              <p className={`nums font-display text-2xl font-semibold leading-none ${tone}`}>{fmtPct(s.pct)}</p>
              <p className={`nums mt-1.5 text-xs ${tone}`}>{fmtSignedKurus(s.diff)}</p>
            </div>
          </div>
          <div className="mt-4">
            <Sparkline points={s.series} tone={s.pct > 0 ? "debt" : "credit"} width={400} height={56} fluid />
          </div>
          {s.suspect && (
            <p className="mt-3 rounded-lg bg-ember-soft px-3 py-2 text-xs text-ember">
              ⚠ Fiyat tek seferde %{SUSPECT_PCT}&apos;tan fazla değişmiş — yanlış giriş olabilir; toplamlara
              katılmadı.
            </p>
          )}
        </div>

        <div>
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted">
            Fiyat değişimleri ({s.changes.length})
          </p>
          <ol className="divide-y divide-line rounded-xl border border-line bg-surface">
            {[...s.changes].reverse().map((c, i) => (
              <li key={i} className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm">
                <span className="whitespace-nowrap text-xs text-muted sm:text-sm">
                  <span className="nums">{formatDate(c.t)}</span>
                  <span className="ml-2 rounded-full border border-line bg-surface-2 px-1.5 py-px text-[10px]">
                    {c.source === "PURCHASE" ? "alış" : "elle"}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="nums whitespace-nowrap text-xs text-muted sm:text-sm">
                    {formatKurus(c.from)} → <span className="font-medium text-ink">{formatKurus(c.to)}</span>
                  </span>
                  <span className="w-14 text-right">
                    <TrendDelta pct={c.pct} />
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </div>

        <p className="rounded-xl bg-surface-2 px-3.5 py-3 text-xs text-muted">
          {s.spend > 0 ? (
            <>
              Bu dönemde bu kalemden <span className="nums font-medium text-ink">{formatKurus(s.spend)}</span>{" "}
              alış yapıldı; dönem başı fiyatıyla <span className="nums">{formatKurus(s.baseCost)}</span> tutardı
              {s.extraCost !== 0 && (
                <>
                  {" "}
                  → <ExtraCost kurus={s.extraCost} />
                </>
              )}
              .
            </>
          ) : (
            "Bu dönemde bu kalemden alış yapılmadı (yalnızca fiyat güncellendi)."
          )}
        </p>

        <Link
          href={`/prices/urunler?urun=${line.productId}`}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-ink px-4 py-3 text-sm font-medium text-surface transition-opacity hover:opacity-90"
        >
          Fiyat grafiğini aç · KDV hariç / dahil →
        </Link>
      </div>
    </Modal>
  );
}

// Küçük özet kutusu — tek ekran düzeninde dört tanesi telefonda da yan yana sığar.
// Açıklama (hint) yalnızca geniş ekranda.
function MiniStat({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: string;
  tone: string;
  hint?: string;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-surface px-2.5 py-2 shadow-card sm:px-4 sm:py-3" title={hint}>
      <p className="truncate text-[9.5px] font-medium uppercase tracking-wider text-muted sm:text-[11px]">{label}</p>
      <p className={`nums mt-1 truncate font-display text-[15px] font-semibold leading-tight sm:text-2xl ${tone}`}>
        {value}
      </p>
      {/* Açıklama yalnızca geniş VE yeterince uzun ekranda (kısa laptop ekranında listeye yer kalsın). */}
      {hint && <p className="mt-1 hidden truncate text-xs text-muted sm:[@media(min-height:800px)]:block">{hint}</p>}
    </div>
  );
}
