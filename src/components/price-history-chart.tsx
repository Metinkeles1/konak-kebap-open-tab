"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatKurus, formatKurusShort } from "@/lib/money";
import { formatDate } from "@/lib/format";
import { grossOf, pointAt, type HistoryLine } from "@/lib/price-history";

// Fiyat geçmişi grafiği — toptancı başına basamaklı çizgi (fiyat bir sonraki
// değişime kadar geçerli kalır). KDV hariç / dahil ya da ikisi birden; tek hat
// görünürken iki çizgi arası taranır (= KDV payı), tek modda altı degrade dolgulu.
// Dokununca/üzerine gelince o tarihteki fiyatlar ipucunda.

export type ChartMode = "net" | "gross" | "both";

export type ChartSeries = { line: HistoryLine; color: string; label: string };

const PAD = { top: 22, right: 12, bottom: 26, left: 52 };
const DAY = 24 * 60 * 60 * 1000;
const monthFmt = new Intl.DateTimeFormat("tr-TR", { month: "short", year: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short" });

/** 4–5 adet "yuvarlak" eksen değeri. */
function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min || Math.abs(max) || 100;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(v);
  return out;
}

/** Hattı `start`tan itibarene kırpar: o anda geçerli fiyat başa eklenir. */
function clipLine(line: HistoryLine, start: number | null): HistoryLine | null {
  if (start == null) return line.points.length ? line : null;
  const before = pointAt(line, start);
  const after = line.points.filter((p) => p.t > start);
  const points = before ? [{ ...before, t: start }, ...after] : after;
  return points.length ? { ...line, points } : null;
}

export function PriceHistoryChart({
  series: rawSeries,
  mode,
  end,
  start = null,
  height = 280,
}: {
  series: ChartSeries[];
  mode: ChartMode;
  /** Grafiğin sağ ucu (epoch ms) — genelde "bugün". */
  end: number;
  /** Grafiğin sol ucu (epoch ms); null = ilk kayıt. */
  start?: number | null;
  /** Piksel ya da "fill": kabın yüksekliğini doldurur (tek ekran düzeni). */
  height?: number | "fill";
}) {
  const fill = height === "fill";
  const gradId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 640, h: 280 });
  const [hoverT, setHoverT] = useState<number | null>(null);
  const width = size.w;
  const H = fill ? Math.max(160, size.h) : height;

  // Kap boyutunu izle → SVG gerçek pikselde çizilir (yazılar esnemez).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setSize({ w: Math.max(260, e.contentRect.width), h: e.contentRect.height }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const series = useMemo(
    () =>
      rawSeries
        .map((s) => {
          const line = clipLine(s.line, start);
          return line ? { ...s, line } : null;
        })
        .filter((s): s is ChartSeries => s != null),
    [rawSeries, start],
  );

  const geo = useMemo(() => {
    const pts = series.flatMap((s) => s.line.points);
    if (!pts.length) return null;
    const t0 = start ?? Math.min(...pts.map((p) => p.t));
    const t1 = Math.max(end, ...pts.map((p) => p.t));
    // Tek gün içinde tek nokta varsa bile okunur bir genişlik olsun.
    const tSpan = Math.max(t1 - t0, DAY);
    const values = pts.flatMap((p) =>
      mode === "net" ? [p.net] : mode === "gross" ? [grossOf(p.net, p.vat)] : [p.net, grossOf(p.net, p.vat)],
    );
    let vMin = Math.min(...values);
    let vMax = Math.max(...values);
    const padV = (vMax - vMin) * 0.15 || vMax * 0.1 || 100;
    vMin = Math.max(0, vMin - padV);
    vMax = vMax + padV;
    const ticks = niceTicks(vMin, vMax);
    vMin = Math.min(vMin, ticks[0]);
    vMax = Math.max(vMax, ticks[ticks.length - 1]);

    const iw = width - PAD.left - PAD.right;
    const ih = H - PAD.top - PAD.bottom;
    const x = (t: number) => PAD.left + ((t - t0) / tSpan) * iw;
    const y = (v: number) => PAD.top + (1 - (v - vMin) / (vMax - vMin)) * ih;

    // X ekseni: aralığa göre gün ya da ay etiketleri (en çok ~5).
    const xCount = Math.max(2, Math.min(5, Math.floor(iw / 90)));
    const useDays = tSpan < 75 * DAY;
    const xTicks = Array.from({ length: xCount }, (_, i) => t0 + (tSpan * i) / (xCount - 1));

    return { t0, tEnd: t0 + tSpan, x, y, ticks, xTicks, useDays, iw, ih };
  }, [series, mode, end, start, width, H]);

  if (!geo) {
    return (
      <div
        ref={wrapRef}
        className={`grid place-items-center text-sm text-muted ${fill ? "h-full" : ""}`}
        style={fill ? undefined : { height: H }}
      >
        Bu dönemde fiyat kaydı yok.
      </div>
    );
  }

  const { x, y, t0, tEnd } = geo;
  const bottom = H - PAD.bottom;

  // Basamaklı yol: her fiyat bir sonraki değişime (ya da sağ uca) kadar yatay sürer.
  const stepPath = (line: HistoryLine, val: (net: number, vat: number) => number) => {
    let d = "";
    line.points.forEach((p, i) => {
      const px = x(p.t);
      const py = y(val(p.net, p.vat));
      d += i === 0 ? `M${px},${py}` : `V${py}`;
      const next = line.points[i + 1];
      d += `H${next ? x(next.t) : x(tEnd)}`;
    });
    return d;
  };
  // Tek hat için KDV bandı: üst kenar dahil, alt kenar hariç fiyat.
  const bandPath = (line: HistoryLine) => {
    let d = "";
    line.points.forEach((p, i) => {
      const next = line.points[i + 1];
      const x0 = x(p.t);
      const x1 = next ? x(next.t) : x(tEnd);
      d += `M${x0},${y(grossOf(p.net, p.vat))}H${x1}V${y(p.net)}H${x0}Z`;
    });
    return d;
  };

  const showNet = mode !== "gross";
  const showGross = mode !== "net";
  const single = series.length === 1;
  const band = mode === "both" && single;
  const mainVal = (net: number, vat: number) => (showNet ? net : grossOf(net, vat));

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = Math.min(Math.max(e.clientX - rect.left, PAD.left), width - PAD.right);
    setHoverT(t0 + ((px - PAD.left) / geo.iw) * (tEnd - t0));
  };

  const hoverRows =
    hoverT == null
      ? []
      : series
          .map((s) => ({ s, p: pointAt(s.line, hoverT) }))
          .filter((r): r is { s: ChartSeries; p: NonNullable<typeof r.p> } => r.p != null);
  const hx = hoverT != null ? x(hoverT) : 0;
  const tipLeft = hx > width / 2;

  // Tek hatta sağ uçta güncel fiyat etiketi.
  const endLabel = (() => {
    if (!single || hoverT != null) return null;
    const last = series[0].line.points[series[0].line.points.length - 1];
    const v = mainVal(last.net, last.vat);
    return { x: x(tEnd), y: y(v), text: formatKurus(v), color: series[0].color };
  })();

  return (
    <div ref={wrapRef} className={`relative w-full min-w-0 select-none overflow-hidden ${fill ? "h-full" : ""}`}>
      <svg
        width={width}
        height={H}
        className="block touch-pan-y"
        onPointerMove={onMove}
        onPointerDown={onMove}
        // Dokunmatikte parmak kalkınca da "leave" gelir → ipucu açık kalsın;
        // yalnızca fare çıkınca kapanır.
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") setHoverT(null);
        }}
        role="img"
        aria-label="Fiyat geçmişi grafiği"
      >
        <defs>
          {series.map((s, i) => (
            <linearGradient key={i} id={`${gradId}-${i}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity={0.22} />
              <stop offset="100%" stopColor={s.color} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>

        {/* Yatay ızgara + y ekseni */}
        {geo.ticks.map((v, i) => (
          <g key={v}>
            <line
              x1={PAD.left}
              x2={width - PAD.right}
              y1={y(v)}
              y2={y(v)}
              stroke="var(--color-line)"
              strokeDasharray={i === 0 ? undefined : "1 5"}
              strokeLinecap="round"
            />
            <text
              x={PAD.left - 10}
              y={y(v)}
              textAnchor="end"
              dominantBaseline="middle"
              className="nums fill-muted text-[10.5px]"
            >
              {formatKurusShort(v)}
            </text>
          </g>
        ))}
        {/* X ekseni etiketleri */}
        {geo.xTicks.map((t, i) => (
          <text
            key={i}
            x={x(t)}
            y={H - 7}
            textAnchor={i === 0 ? "start" : i === geo.xTicks.length - 1 ? "end" : "middle"}
            className="nums fill-muted text-[10.5px]"
          >
            {(geo.useDays ? dayFmt : monthFmt).format(t)}
          </text>
        ))}

        {/* Dolgu: "ikisi"nde KDV bandı, tek modda çizginin altı degrade */}
        {band && <path d={bandPath(series[0].line)} fill={series[0].color} opacity={0.14} />}
        {single && mode !== "both" && (
          <path
            d={`${stepPath(series[0].line, mainVal)}V${bottom}H${x(series[0].line.points[0].t)}Z`}
            fill={`url(#${gradId}-0)`}
          />
        )}

        {series.map((s) => (
          <g key={s.line.key}>
            {showGross && (
              <path
                d={stepPath(s.line, grossOf)}
                fill="none"
                stroke={s.color}
                strokeWidth={mode === "both" ? 1.5 : 2.25}
                strokeDasharray={mode === "both" ? "5 4" : undefined}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}
            {showNet && (
              <path
                d={stepPath(s.line, (n) => n)}
                fill="none"
                stroke={s.color}
                strokeWidth={2.25}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}
            {/* Değişim noktaları — yüzey halkalı (kırpma başlangıcı hariç) */}
            {s.line.points.map((p, i) =>
              start != null && i === 0 && p.t === start ? null : (
                <circle
                  key={i}
                  cx={x(p.t)}
                  cy={y(mainVal(p.net, p.vat))}
                  r={3.5}
                  fill={s.color}
                  stroke="var(--color-surface)"
                  strokeWidth={2}
                />
              ),
            )}
          </g>
        ))}

        {/* Sağ uçta güncel fiyat */}
        {endLabel && (
          <g pointerEvents="none">
            <circle cx={endLabel.x} cy={endLabel.y} r={4.5} fill={endLabel.color} stroke="var(--color-surface)" strokeWidth={2} />
            <text
              x={endLabel.x - 4}
              y={endLabel.y - 11}
              textAnchor="end"
              className="nums fill-ink text-[11px] font-semibold"
              stroke="var(--color-surface)"
              strokeWidth={4}
              paintOrder="stroke"
            >
              {endLabel.text}
            </text>
          </g>
        )}

        {/* İmleç */}
        {hoverT != null && (
          <g pointerEvents="none">
            <line
              x1={hx}
              x2={hx}
              y1={PAD.top - 8}
              y2={bottom}
              stroke="var(--color-ink-soft)"
              strokeWidth={1}
              strokeDasharray="2 3"
              opacity={0.6}
            />
            {hoverRows.map(({ s, p }) => (
              <g key={s.line.key}>
                {showNet && (
                  <circle cx={hx} cy={y(p.net)} r={5} fill={s.color} stroke="var(--color-surface)" strokeWidth={2} />
                )}
                {showGross && (
                  <circle
                    cx={hx}
                    cy={y(grossOf(p.net, p.vat))}
                    r={mode === "both" ? 4 : 5}
                    fill={mode === "both" ? "var(--color-surface)" : s.color}
                    stroke={s.color}
                    strokeWidth={2}
                  />
                )}
              </g>
            ))}
          </g>
        )}
      </svg>

      {/* İpucu */}
      {hoverT != null && hoverRows.length > 0 && (
        <div
          className="pointer-events-none absolute top-1 z-10 w-max max-w-[min(18rem,calc(100%-1rem))] rounded-xl border border-line bg-surface/95 px-3 py-2.5 text-xs shadow-lg backdrop-blur"
          style={tipLeft ? { right: width - hx + 12 } : { left: hx + 12 }}
        >
          <p className="nums mb-1.5 font-medium text-ink">{formatDate(hoverT)}</p>
          <ul className="space-y-1.5">
            {hoverRows.map(({ s, p }) => (
              <li key={s.line.key}>
                <span className="flex items-center gap-1.5 text-ink-soft">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
                  <span className="truncate">{s.label}</span>
                </span>
                <span className="nums mt-0.5 block pl-3.5 text-muted">
                  <span className="font-semibold text-ink">{formatKurus(p.net)}</span> hariç
                  {" · "}
                  {p.vat > 0 ? (
                    <>
                      %{p.vat} KDV → <span className="font-semibold text-ink">{formatKurus(grossOf(p.net, p.vat))}</span>
                    </>
                  ) : (
                    "KDV'siz"
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
