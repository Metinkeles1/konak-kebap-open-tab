"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { formatKurus } from "@/lib/money";
import { formatDate } from "@/lib/format";
import { lineVat } from "@/lib/vat";
import { pctChange } from "@/lib/price-tracking";
import {
  grossOf,
  latestOfUnit,
  mainUnit,
  pointAt,
  type HistoryLine,
  type HistoryPoint,
  type HistoryUnit,
  type ProductHistory,
} from "@/lib/price-history";
import { EmptyState, inputClass } from "@/components/ui";
import { Segmented } from "@/components/segmented";
import { Sparkline, TrendDelta } from "@/components/charts";
import { PriceHistoryChart, type ChartMode } from "@/components/price-history-chart";

// Fiyat Takibi › Ürün grafikleri — TEK EKRAN: sayfa kaymaz; ürün listesi, geçmiş
// ve toptancı listesi kendi kutularında kayar, grafik kalan yüksekliği doldurur.

// Toptancı renkleri — sabit sırayla atanır (renk toptancıya bağlı kalır; gizlenen
// toptancı diğerlerinin rengini değiştirmez). Renk körlüğüne göre doğrulanmış sıra.
const SERIES_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const OTHER_COLOR = "#8f8678";
const DAY = 24 * 60 * 60 * 1000;

const MODES = [
  { id: "net", label: "KDV hariç" },
  { id: "gross", label: "KDV dahil" },
  { id: "both", label: "İkisi" },
] as const;

const VIEWS = [
  { id: "chart", label: "Grafik" },
  { id: "history", label: "Geçmiş" },
  { id: "suppliers", label: "Toptancılar" },
] as const;
type ViewId = (typeof VIEWS)[number]["id"];

const RANGES = [
  { id: "1a", label: "1A", long: "son 1 ay", days: 30 },
  { id: "3a", label: "3A", long: "son 3 ay", days: 90 },
  { id: "6a", label: "6A", long: "son 6 ay", days: 180 },
  { id: "1y", label: "1Y", long: "son 1 yıl", days: 365 },
  { id: "all", label: "Tümü", long: "ilk kayıttan beri", days: null },
] as const;
type RangeId = (typeof RANGES)[number]["id"];

const SORTS = [
  { id: "name", label: "A–Z" },
  { id: "recent", label: "Son değişen" },
  { id: "up", label: "En çok zamlanan" },
] as const;
type SortId = (typeof SORTS)[number]["id"];

const lc = (s: string) => s.trim().toLocaleLowerCase("tr");
const supplierLabel = (l: HistoryLine) => l.supplierName ?? "Toptancı belirtilmemiş";
const fmtPct = (pct: number) =>
  `${pct > 0 ? "+" : pct < 0 ? "−" : ""}%${Math.abs(pct).toLocaleString("tr-TR", { maximumFractionDigits: 1 })}`;
const fmtSigned = (k: number) => `${k > 0 ? "+" : k < 0 ? "−" : ""}${formatKurus(Math.abs(k))}`;
const toneOf = (n: number) => (n > 0 ? "text-debt" : n < 0 ? "text-credit" : "text-muted");

/** Ürün listesindeki bir satırın özeti (ana birim, en son fiyat veren toptancı). */
function summarize(p: ProductHistory) {
  const unit = mainUnit(p);
  const latest = unit ? latestOfUnit(unit) : null;
  if (!unit || !latest) return null;
  const pts = latest.line.points;
  // Son değişim: herhangi bir hattın ilk fiyatından sonraki en yeni kayıt.
  let lastChange = 0;
  for (const u of p.units)
    for (const l of u.lines)
      if (l.points.length > 1) lastChange = Math.max(lastChange, l.points[l.points.length - 1].t);
  return {
    unit,
    latest,
    series: pts.map((x) => x.net),
    pct: pctChange(pts[0].net, latest.net),
    lastChange,
  };
}
type Row = { p: ProductHistory; sum: ReturnType<typeof summarize> };

// `?urun=<id>` ile gelindiyse (Ürünler sayfasından, zam listesinden) o ürünü aç.
// Statik sayfada arama parametresi yalnızca tarayıcıda okunur → ayrı, Suspense'li parça.
function InitialSelection({ onPick }: { onPick: (id: string) => void }) {
  const params = useSearchParams();
  const id = params.get("urun");
  useEffect(() => {
    if (id) onPick(id);
  }, [id, onPick]);
  return null;
}

export function ProductPrices({ products, now }: { products: ProductHistory[]; now: number }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortId>("name");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const rows: Row[] = useMemo(() => products.map((p) => ({ p, sum: summarize(p) })), [products]);

  const filtered = useMemo(() => {
    const needle = lc(q);
    const list = needle ? rows.filter((r) => lc(r.p.name).includes(needle)) : [...rows];
    return list.sort((a, b) => {
      // Fiyat kaydı olmayanlar hep altta.
      if (!!a.sum !== !!b.sum) return a.sum ? -1 : 1;
      if (a.sum && b.sum) {
        if (sort === "recent" && a.sum.lastChange !== b.sum.lastChange) return b.sum.lastChange - a.sum.lastChange;
        if (sort === "up" && a.sum.pct !== b.sum.pct) return b.sum.pct - a.sum.pct;
      }
      return a.p.name.localeCompare(b.p.name, "tr");
    });
  }, [rows, q, sort]);

  // Ürün KENDİLİĞİNDEN seçilmez (eskiden fiyatı en son değişen ürün açılıyordu).
  const selected = products.find((p) => p.id === selectedId) ?? null;

  const pick = (id: string | null) => {
    setSelectedId(id);
    // Adres çubuğu da güncellensin (yenileyince / paylaşınca aynı ürün açılır).
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("urun", id);
    else url.searchParams.delete("urun");
    window.history.replaceState(null, "", url);
  };

  if (products.length === 0) {
    return (
      <div className="rounded-card border border-line bg-surface shadow-card">
        <EmptyState
          title="Henüz ürün yok."
          hint="Ürün ekleyip alış girdikçe fiyat grafikleri burada görünür."
          cta={{ href: "/products", label: "Ürün ekle" }}
        />
      </div>
    );
  }

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-5 lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[340px_minmax(0,1fr)]">
      <Suspense fallback={null}>
        <InitialSelection onPick={setSelectedId} />
      </Suspense>

      {/* Ürün listesi — telefonda ürün seçilince gizlenir (ayrıntı tam ekran). */}
      <aside
        className={`${selected ? "hidden lg:flex" : "flex"} min-h-0 flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card`}
      >
        <div className="shrink-0 space-y-2.5 border-b border-line p-3">
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">⌕</span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`${products.length} ürün içinde ara…`}
              className={`${inputClass} pl-9`}
            />
          </div>
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
            {SORTS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSort(s.id)}
                aria-pressed={sort === s.id}
                className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  sort === s.id ? "border-ink bg-ink text-surface" : "border-line text-ink-soft hover:border-line-strong"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain">
          {filtered.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-muted">Bu aramaya uyan ürün yok.</li>
          )}
          {filtered.map((r) => (
            <ProductRow key={r.p.id} row={r} active={selected?.id === r.p.id} onPick={() => pick(r.p.id)} />
          ))}
        </ul>
      </aside>

      {/* Sağ: seçili ürün ya da (geniş ekranda) seçim yapılmadıysa genel bakış. */}
      <div className={`${selected ? "flex" : "hidden lg:flex"} min-h-0 flex-col`}>
        {selected ? (
          <ProductDetail key={selected.id} product={selected} now={now} onBack={() => pick(null)} />
        ) : (
          <Overview rows={rows} onPick={pick} />
        )}
      </div>
    </div>
  );
}

function ProductRow({ row: { p, sum }, active, onPick }: { row: Row; active: boolean; onPick: () => void }) {
  return (
    <li className="cv-row">
      <button
        type="button"
        onClick={onPick}
        aria-current={active ? "true" : undefined}
        className={`relative grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2 active:bg-surface-2 ${
          active ? "bg-ember-soft/45" : ""
        } ${sum ? "" : "opacity-60"}`}
      >
        {active && <span className="absolute inset-y-2 left-0 w-0.75 rounded-r-full bg-ember" />}
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-ink">{p.name}</span>
          {sum ? (
            <span className="nums block truncate text-xs text-muted">
              <span className="font-medium text-ink-soft">{formatKurus(sum.latest.net)}</span> / {sum.unit.name}
              {sum.latest.vat > 0 ? ` · %${sum.latest.vat} KDV` : " · KDV'siz"}
            </span>
          ) : (
            <span className="block text-xs text-muted">Fiyat kaydı yok</span>
          )}
        </span>
        {sum && (
          <span className="flex items-center gap-2.5">
            <Sparkline
              points={sum.series}
              width={52}
              height={22}
              tone={sum.pct > 0 ? "debt" : sum.pct < 0 ? "credit" : "ember"}
            />
            <span className="w-14 text-right">
              <TrendDelta pct={sum.pct} />
            </span>
          </span>
        )}
      </button>
    </li>
  );
}

// Ürün seçilmemişken sağ panel: ne yapılacağını söyler + son fiyatı değişenler.
function Overview({ rows, onPick }: { rows: Row[]; onPick: (id: string) => void }) {
  const recent = rows
    .filter((r) => r.sum && r.sum.lastChange)
    .sort((a, b) => b.sum!.lastChange - a.sum!.lastChange)
    .slice(0, 8);
  const priced = rows.filter((r) => r.sum).length;
  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card">
      <div className="shrink-0 border-b border-line px-6 py-6">
        <p className="font-display text-2xl font-semibold tracking-tight text-ink">Bir ürün seç</p>
        <p className="mt-1 text-sm text-muted">
          Soldaki listeden bir ürüne dokun: fiyat grafiği, KDV hariç / dahil fiyatı, KDV oranı ve tüm fiyat
          geçmişi burada açılır. {priced} ürünün fiyat kaydı var.
        </p>
      </div>
      <p className="shrink-0 px-6 pt-4 text-[11px] font-medium uppercase tracking-wider text-muted">
        Son fiyatı değişen ürünler
      </p>
      <ul className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {recent.map(({ p, sum }) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => onPick(p.id)}
              className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-4 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-surface-2"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-ink">{p.name}</span>
                <span className="nums text-xs text-muted">son değişim {formatDate(sum!.lastChange)}</span>
              </span>
              <Sparkline points={sum!.series} width={90} height={26} tone={sum!.pct > 0 ? "debt" : "credit"} />
              <span className="nums w-24 text-right text-sm">
                <span className="block font-medium text-ink">{formatKurus(sum!.latest.net)}</span>
                <TrendDelta pct={sum!.pct} />
              </span>
            </button>
          </li>
        ))}
        {recent.length === 0 && <li className="px-3 py-6 text-sm text-muted">Henüz fiyatı değişen ürün yok.</li>}
      </ul>
    </section>
  );
}

function ProductDetail({
  product,
  now,
  onBack,
}: {
  product: ProductHistory;
  now: number;
  onBack: () => void;
}) {
  const pricedUnits = product.units.filter((u) => u.lines.some((l) => l.points.length));
  const [unitId, setUnitId] = useState(() => mainUnit(product)?.id ?? product.units[0]?.id ?? "");
  const unit: HistoryUnit | undefined = product.units.find((u) => u.id === unitId) ?? product.units[0];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* Başlık: telefonda geri düğmesi + ad; birim seçimi */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
        <button
          type="button"
          onClick={onBack}
          className="-ml-2 flex items-center gap-0.5 rounded-lg px-2 py-1 text-sm font-medium text-ember active:bg-ember-soft lg:hidden"
        >
          <span aria-hidden className="text-lg leading-none">
            ‹
          </span>
          Ürünler
        </button>
        <h2 className="min-w-0 flex-1 truncate font-display text-xl font-semibold tracking-tight text-ink sm:text-2xl">
          {product.name}
        </h2>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${
            product.vatRate > 0 ? "bg-ember-soft text-ember" : "bg-surface-2 text-muted"
          }`}
        >
          {product.vatRate > 0 ? `KDV %${product.vatRate}` : "KDV'siz"}
        </span>
        {pricedUnits.length > 1 && (
          <div className="w-full sm:w-auto">
            <Segmented
              options={pricedUnits.map((u) => ({ id: u.id, label: u.name }))}
              value={unitId}
              onChange={setUnitId}
            />
          </div>
        )}
      </div>

      {!unit || !unit.lines.some((l) => l.points.length) ? (
        <div className="rounded-card border border-line bg-surface shadow-card">
          <EmptyState
            title="Bu ürün için henüz fiyat kaydı yok."
            hint="Alış girildiğinde ya da Ürünler sayfasında fiyat yazıldığında burada grafik oluşur."
            cta={{ href: "/purchases", label: "Alış gir" }}
          />
        </div>
      ) : (
        <UnitView key={unit.id} unit={unit} baseUnit={product.baseUnit} now={now} />
      )}
    </div>
  );
}

function UnitView({ unit, baseUnit, now }: { unit: HistoryUnit; baseUnit: string; now: number }) {
  const [view, setView] = useState<ViewId>("chart");
  const [mode, setMode] = useState<ChartMode>("net");
  const [range, setRange] = useState<RangeId>("all");
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  const lines = unit.lines.filter((l) => l.points.length);
  const colorOf = (l: HistoryLine) => SERIES_COLORS[lines.indexOf(l)] ?? OTHER_COLOR;
  const visible = lines.filter((l) => !hidden.has(l.key));
  const latest = latestOfUnit(unit)!;
  const rangeDef = RANGES.find((r) => r.id === range)!;
  const since = rangeDef.days == null ? null : now - rangeDef.days * DAY;
  const base = baseUnit.toLocaleLowerCase("tr");

  // Büyük rakam: en son fiyat veren toptancının dönem başı → güncel değişimi.
  const val = (p: HistoryPoint) => (mode === "gross" ? grossOf(p.net, p.vat) : p.net);
  const startPoint =
    (since != null ? pointAt(latest.line, since) : null) ??
    latest.line.points.find((p) => since == null || p.t >= since) ??
    latest.line.points[0];
  const diff = val(latest) - val(startPoint);
  const pct = pctChange(val(startPoint), val(latest));

  // Dönemdeki en düşük / en yüksek (görünen toptancılar, KDV hariç).
  const inRange = visible.flatMap((l) => {
    const before = since != null ? pointAt(l, since) : null;
    return [...(before ? [before] : []), ...l.points.filter((p) => since == null || p.t >= since)];
  });
  const lo = inRange.length ? Math.min(...inRange.map((p) => p.net)) : latest.net;
  const hi = inRange.length ? Math.max(...inRange.map((p) => p.net)) : latest.net;
  const vat = lineVat(latest.net, latest.vat);

  const toggle = (key: string) => {
    const next = new Set(hidden);
    if (next.has(key)) next.delete(key);
    else if (visible.length > 1) next.add(key); // son görüneni gizleme
    setHidden(next);
  };

  return (
    <>
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card">
        {/* Fiyat + görünüm seçimi */}
        <div className="flex shrink-0 flex-col gap-3 px-4 pt-3.5 sm:flex-row sm:items-start sm:justify-between sm:px-5 sm:pt-4">
          <div className="min-w-0">
            <p className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-muted">
              {mode === "gross" ? "KDV dahil" : "KDV hariç"} · {unit.name}
              {unit.quantityInBase > 1 && ` (${unit.quantityInBase} ${base})`}
            </p>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <p className="nums font-display text-[32px] font-semibold leading-none tracking-tight text-ink sm:text-[40px]">
                {formatKurus(val(latest))}
              </p>
              <span
                className={`nums rounded-full px-2 py-0.5 text-xs font-semibold ${
                  pct > 0 ? "bg-debt-soft text-debt" : pct < 0 ? "bg-credit-soft text-credit" : "bg-surface-2 text-muted"
                }`}
              >
                {pct > 0 ? "▲ " : pct < 0 ? "▼ " : ""}
                {pct === 0 ? "değişmedi" : fmtPct(pct)}
              </span>
              {diff !== 0 && <span className={`nums text-xs font-medium ${toneOf(diff)}`}>{fmtSigned(diff)}</span>}
              <span className="text-xs text-muted">{rangeDef.long}</span>
            </div>
            <p className="nums mt-1 truncate text-xs text-muted">
              {supplierLabel(latest.line)} · {formatDate(latest.t)}
            </p>
          </div>
          <Segmented options={VIEWS} value={view} onChange={setView} />
        </div>

        {/* İçerik — kalan yüksekliği doldurur */}
        <div className="relative mt-2 min-h-0 flex-1">
          {view === "chart" && (
            <div className="absolute inset-0 px-1 sm:px-3">
              <PriceHistoryChart
                series={visible.map((l) => ({ line: l, color: colorOf(l), label: supplierLabel(l) }))}
                mode={mode}
                end={now}
                start={since}
                height="fill"
              />
            </div>
          )}
          {view === "history" && <HistoryList lines={lines} colorOf={colorOf} />}
          {view === "suppliers" && <SupplierCompare lines={lines} colorOf={colorOf} base={base} unit={unit} />}
        </div>

        {/* Alt çubuk: dönem + KDV görünümü + toptancı lejantı (yalnızca grafikte) */}
        {view === "chart" && (
          <div className="shrink-0 border-t border-line">
            <div className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div className="flex gap-1">
                {RANGES.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setRange(r.id)}
                    aria-pressed={range === r.id}
                    className={`nums flex-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors sm:flex-none sm:px-3 ${
                      range === r.id ? "bg-ink text-surface" : "text-muted hover:bg-surface-2 hover:text-ink"
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <Segmented options={MODES} value={mode} onChange={setMode} />
            </div>
            {lines.length > 1 && (
              <div className="no-scrollbar flex gap-2 overflow-x-auto border-t border-line px-3 py-2 sm:px-5">
                {lines.map((l) => {
                  const off = hidden.has(l.key);
                  return (
                    <button
                      key={l.key}
                      type="button"
                      onClick={() => toggle(l.key)}
                      aria-pressed={!off}
                      className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                        off ? "border-line text-muted opacity-60" : "border-line-strong bg-surface-2 text-ink"
                      }`}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{
                          background: off ? "transparent" : colorOf(l),
                          boxShadow: `inset 0 0 0 2px ${colorOf(l)}`,
                        }}
                      />
                      <span className="max-w-40 truncate">{supplierLabel(l)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* KDV dökümü + dönem aralığı — tek satır */}
      <div className="grid shrink-0 grid-cols-4 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
        <Cell label="KDV hariç" value={formatKurus(latest.net)} />
        <Cell
          label={latest.vat > 0 ? `KDV %${latest.vat}` : "KDV"}
          value={vat > 0 ? `+${formatKurus(vat)}` : "—"}
          tone="text-ember"
        />
        <Cell label="KDV dahil" value={formatKurus(latest.net + vat)} strong />
        <Cell label="En düşük–yüksek" value={formatKurus(lo)} sub={formatKurus(hi)} />
      </div>
    </>
  );
}

function Cell({
  label,
  value,
  sub,
  tone = "text-ink",
  strong = false,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: string;
  strong?: boolean;
}) {
  return (
    <div className={`min-w-0 border-l border-line px-2.5 py-2 first:border-l-0 sm:px-4 sm:py-2.5 ${strong ? "bg-ember-soft/40" : ""}`}>
      <p className="truncate text-[9.5px] font-medium uppercase tracking-wider text-muted sm:text-[10.5px]">{label}</p>
      <p className={`nums mt-0.5 truncate text-[13px] font-semibold sm:text-base ${tone}`}>
        {value}
        {sub && <span className="hidden font-normal text-muted sm:inline"> – {sub}</span>}
      </p>
      {sub && <p className="nums truncate text-[13px] font-semibold text-muted sm:hidden">{sub}</p>}
    </div>
  );
}

// Fiyat geçmişi — zaman çizelgesi, kendi kutusunda kayar.
function HistoryList({ lines, colorOf }: { lines: HistoryLine[]; colorOf: (l: HistoryLine) => string }) {
  // Tüm hatların noktaları, yeniden eskiye; değişim aynı toptancının önceki fiyatına göre.
  const history = lines
    .flatMap((l) => l.points.map((p, i) => ({ l, p, prev: i > 0 ? l.points[i - 1] : null })))
    .sort((a, b) => b.p.t - a.p.t);
  return (
    <ol className="absolute inset-0 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5">
      {history.map(({ l, p, prev }, i) => {
        const change = prev ? pctChange(prev.net, p.net) : null;
        return (
          <li key={i} className="relative grid grid-cols-[20px_minmax(0,1fr)_auto] gap-x-3 pb-4 last:pb-0">
            {i < history.length - 1 && (
              <span className="absolute -bottom-0.5 left-[9.5px] top-5 w-px bg-line-strong" />
            )}
            <span
              className="relative mt-0.5 h-5 w-5 rounded-full border-4 border-surface shadow-[0_0_0_1px_var(--color-line)]"
              style={{ background: colorOf(l) }}
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-ink">
                {change == null ? "İlk fiyat" : change > 0 ? "Zam" : change < 0 ? "İndirim" : "Fiyat"}
                <span className="font-normal text-muted"> · {supplierLabel(l)}</span>
              </p>
              <p className="nums mt-0.5 text-xs text-muted">
                {formatDate(p.t)} · {p.source === "PURCHASE" ? "alıştan" : "elle"} ·{" "}
                {p.vat > 0 ? `%${p.vat} KDV` : "KDV'siz"}
              </p>
            </div>
            <div className="text-right">
              <p className="nums text-sm font-semibold text-ink">
                {prev && (
                  <span className="mr-1.5 hidden text-xs font-normal text-muted line-through sm:inline">
                    {formatKurus(prev.net)}
                  </span>
                )}
                {formatKurus(p.net)}
              </p>
              <p className="nums mt-0.5 text-xs text-muted">
                {change != null && change !== 0 && (
                  <span className={`mr-1.5 font-semibold ${toneOf(change)}`}>{fmtPct(change)}</span>
                )}
                dahil {formatKurus(grossOf(p.net, p.vat))}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// Toptancı karşılaştırması: her toptancının son fiyatı, en ucuza göre fark.
function SupplierCompare({
  lines,
  colorOf,
  base,
  unit,
}: {
  lines: HistoryLine[];
  colorOf: (l: HistoryLine) => string;
  base: string;
  unit: HistoryUnit;
}) {
  const rows = lines.map((l) => ({ l, p: l.points[l.points.length - 1] })).sort((a, b) => a.p.net - b.p.net);
  const cheapest = rows[0].p.net;
  const max = rows[rows.length - 1].p.net || 1;
  return (
    <div className="absolute inset-0 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5">
      {rows.length === 1 && (
        <p className="mb-4 rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">
          Bu birimi yalnızca bir toptancıdan almışsın; karşılaştırma için başka toptancının fiyatı yok.
        </p>
      )}
      <ul className="space-y-4">
        {rows.map(({ l, p }, i) => (
          <li key={l.key}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colorOf(l) }} />
                <span className="truncate font-medium text-ink">{supplierLabel(l)}</span>
                {i === 0 && rows.length > 1 && (
                  <span className="shrink-0 rounded-full bg-credit-soft px-1.5 py-px text-[10px] font-semibold text-credit">
                    en ucuz
                  </span>
                )}
              </span>
              <span className="nums shrink-0">
                <span className="font-semibold text-ink">{formatKurus(p.net)}</span>
                <span className="ml-1.5 text-xs text-muted">dahil {formatKurus(grossOf(p.net, p.vat))}</span>
                {i > 0 && p.net > cheapest && (
                  <span className="ml-1.5 text-xs font-medium text-debt">{fmtPct(pctChange(cheapest, p.net))}</span>
                )}
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${Math.max((p.net / max) * 100, 3)}%`, background: colorOf(l) }}
                />
              </div>
              <span className="nums shrink-0 text-right text-[11px] text-muted">
                {formatDate(p.t)}
                {unit.quantityInBase > 1 && ` · ${formatKurus(Math.round(p.net / unit.quantityInBase))}/${base}`}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
