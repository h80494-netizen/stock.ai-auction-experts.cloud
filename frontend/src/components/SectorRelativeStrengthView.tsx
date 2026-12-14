"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  Cell,
} from "recharts";

const SECTOR_COLOR_PALETTE: string[] = [
  "#10b981", // emerald
  "#f43f5e", // rose
  "#38bdf8", // sky
  "#f59e0b", // amber
  "#a855f7", // purple
  "#22d3ee", // cyan
  "#fb923c", // orange
  "#818cf8", // indigo
  "#4ade80", // green
  "#ec4899", // pink
  "#facc15", // yellow
  "#60a5fa", // blue
];

const getSectorLineColor = (sectorName: string, idx: number = 0) => {
  if (!sectorName) return "#94a3b8";
  let h = 0;
  for (let i = 0; i < sectorName.length; i++) {
    h = (h * 31 + sectorName.charCodeAt(i)) >>> 0;
  }
  return SECTOR_COLOR_PALETTE[(h + idx) % SECTOR_COLOR_PALETTE.length];
};

interface SectorRelativeStrengthViewProps {
  onExploreSectorInTetris?: (sectorName: string) => void;
  onSelectStockTicker?: (ticker: string) => void;
}

export default function SectorRelativeStrengthView({
  onExploreSectorInTetris,
  onSelectStockTicker,
}: SectorRelativeStrengthViewProps) {
  const [groupMode, setGroupMode] = useState<"SECTOR" | "THEME">("SECTOR");
  const [periodDays, setPeriodDays] = useState<number>(20);
  const [marketFilter, setMarketFilter] = useState<"ALL" | "KOSPI" | "KOSDAQ">("ALL");
  const isThemeMode = groupMode === "THEME";
  const unitLabel = isThemeMode ? "테마" : "업종";
  // 기본 모드를 RS_SPREAD(KOSPI 상승률 = 0 기준 상대강도 + 68%/95%/99% 신뢰구간)로 설정
  const [chartDisplayMode, setChartDisplayMode] = useState<"RS_SPREAD" | "RETURN_PCT" | "INDEX_100">("RS_SPREAD");
  const [chartGroupFilter, setChartGroupFilter] = useState<
    "LEADERS_TOP5" | "WEAK_BOTTOM5" | "BOTH_EXTREMES" | "RISING_RANK" | "CUSTOM"
  >("BOTH_EXTREMES");
  const [tableSortMode, setTableSortMode] = useState<"CURRENT_RS" | "RISING_MOMENTUM" | "RANK_1D" | "RANK_1W" | "RANK_1M">("CURRENT_RS");
  const [customSelectedSectors, setCustomSelectedSectors] = useState<string[]>([]);
  const [focusedSector, setFocusedSector] = useState<string | null>(null);
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");

  const fetchSectorRS = async (pDays = periodDays, mkt = marketFilter, gMode = groupMode) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/sector/relative-strength?period_days=${pDays}&market=${mkt}&group_mode=${gMode}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json && json.success) {
        setData(json);
        if (Array.isArray(json.strongest_top5)) {
          const initSectors = [
            ...(json.strongest_top5 || []).slice(0, 3).map((s: any) => s.sector),
            ...(json.weakest_bottom5 || []).slice(0, 2).map((s: any) => s.sector),
          ];
          setCustomSelectedSectors((prev) => {
            const validNames = new Set((json.sectors || []).map((s: any) => s.sector));
            const kept = prev.filter((nm) => validNames.has(nm));
            return kept.length > 0 ? kept : initSectors;
          });
        }
      } else {
        setError("섹터/테마 상대강도 데이터를 불러오지 못했습니다.");
      }
    } catch (e: any) {
      setError(e?.message || "네트워크 오류");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSectorRS(periodDays, marketFilter, groupMode);
  }, [periodDays, marketFilter, groupMode]);

  const activeChartSectors = useMemo(() => {
    if (!data || !Array.isArray(data.sectors)) return [];
    const allSectors: any[] = data.sectors;
    if (chartGroupFilter === "LEADERS_TOP5") {
      return (data.strongest_top5 || []).slice(0, 5);
    }
    if (chartGroupFilter === "WEAK_BOTTOM5") {
      return (data.weakest_bottom5 || []).slice(0, 5);
    }
    if (chartGroupFilter === "RISING_RANK") {
      return (data.rising_rank_sectors || []).slice(0, 6);
    }
    if (chartGroupFilter === "BOTH_EXTREMES") {
      const top3 = (data.strongest_top5 || []).slice(0, 3);
      const bot3 = (data.weakest_bottom5 || []).slice(0, 3);
      const seen = new Set<string>();
      const combined: any[] = [];
      [...top3, ...bot3].forEach((s) => {
        if (s && !seen.has(s.sector)) {
          seen.add(s.sector);
          combined.push(s);
        }
      });
      return combined;
    }
    return allSectors.filter((s) => customSelectedSectors.includes(s.sector));
  }, [data, chartGroupFilter, customSelectedSectors]);

  const sortedTableSectors = useMemo(() => {
    if (!data || !Array.isArray(data.sectors)) return [];
    const copy = [...data.sectors];
    if (tableSortMode === "RISING_MOMENTUM") {
      return copy.sort((a, b) => {
        const scoreA = (a.is_bottom_to_rising ? 100 : a.is_continuous_rising ? 50 : 0) + Number(a.rank_change_1m_to_1d || 0);
        const scoreB = (b.is_bottom_to_rising ? 100 : b.is_continuous_rising ? 50 : 0) + Number(b.rank_change_1m_to_1d || 0);
        return scoreB - scoreA;
      });
    }
    if (tableSortMode === "RANK_1D") {
      return copy.sort((a, b) => Number(a.rank_1d || 99) - Number(b.rank_1d || 99));
    }
    if (tableSortMode === "RANK_1W") {
      return copy.sort((a, b) => Number(a.rank_1w || 99) - Number(b.rank_1w || 99));
    }
    if (tableSortMode === "RANK_1M") {
      return copy.sort((a, b) => Number(a.rank_1m || 99) - Number(b.rank_1m || 99));
    }
    return copy;
  }, [data, tableSortMode]);

  const ciInfo = useMemo(() => {
    const ci = data?.confidence_intervals || {};
    return {
      ci68: Number(ci.ci_68_pct ?? 5.0),
      ci95: Number(ci.ci_95_pct ?? 9.8),
      ci99: Number(ci.ci_99_pct ?? 12.9),
      dailySeries: Array.isArray(ci.daily_series) ? ci.daily_series : [],
    };
  }, [data]);

  const multiLineChartData = useMemo(() => {
    if (!data || !Array.isArray(data.dates)) return [];
    const dates: string[] = data.dates;
    const mktBench = data.market_benchmark || {};
    const mktIdx100 = mktBench.index_100_series || [];
    const mktRet = mktBench.cum_return_series || [];
    const ciDaily = ciInfo.dailySeries;

    return dates.map((d, idx) => {
      const ciRow = ciDaily[idx] || {};
      const mktR = Number(mktRet[idx] ?? 0);
      const s68 = Number(ciRow.rs_ci68_upper ?? ciInfo.ci68);
      const s95 = Number(ciRow.rs_ci95_upper ?? ciInfo.ci95);
      const s99 = Number(ciRow.rs_ci99_upper ?? ciInfo.ci99);

      const baseVal =
        chartDisplayMode === "RS_SPREAD"
          ? 0.0
          : chartDisplayMode === "RETURN_PCT"
          ? mktR
          : Number(mktIdx100[idx] ?? 100);

      const row: Record<string, any> = {
        date: d,
        shortDate: d.slice(5),
        KOSPI기준선: baseVal,
        ci68_upper: Number((baseVal + s68).toFixed(2)),
        ci68_lower: Number((baseVal - s68).toFixed(2)),
        ci95_upper: Number((baseVal + s95).toFixed(2)),
        ci95_lower: Number((baseVal - s95).toFixed(2)),
        ci99_upper: Number((baseVal + s99).toFixed(2)),
        ci99_lower: Number((baseVal - s99).toFixed(2)),
      };
      activeChartSectors.forEach((secObj: any) => {
        const sName = secObj.sector;
        if (chartDisplayMode === "RS_SPREAD") {
          row[sName] = Number(secObj.rs_spread_series?.[idx] ?? 0);
        } else if (chartDisplayMode === "RETURN_PCT") {
          row[sName] = Number(secObj.cum_return_series?.[idx] ?? 0);
        } else {
          row[sName] = Number(secObj.index_100_series?.[idx] ?? 100);
        }
      });
      return row;
    });
  }, [data, activeChartSectors, chartDisplayMode, ciInfo]);

  const toggleCustomSector = (secName: string) => {
    setChartGroupFilter("CUSTOM");
    setCustomSelectedSectors((prev) =>
      prev.includes(secName) ? prev.filter((x) => x !== secName) : [...prev, secName]
    );
  };

  const periodLabel =
    periodDays === 1
      ? "당일(1거래일)"
      : periodDays === 5
      ? "최근 1주(5거래일)"
      : periodDays === 20
      ? "최근 1개월(20거래일)"
      : periodDays === 60
      ? "최근 3개월(60거래일)"
      : periodDays === 120
      ? "최근 6개월(120거래일)"
      : "최근 1년(250거래일)";

  return (
    <div className="h-full overflow-y-auto bg-[#070b14] text-slate-100 p-3 sm:p-5 space-y-4">
      {/* 1. 상단 헤더 & 기간/시장 선택 컨트롤 */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950/60 to-slate-900 border border-indigo-500/40 rounded-2xl p-4 shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-400/50 text-indigo-200 text-[11px] font-extrabold">
                📈 KOSPI 상승률(=0 기준) & 68%·95%·99% 신뢰구간 기반 {isThemeMode ? "16대 뉴스·테마 상대강도(RS)" : "섹터 상대강도(RS)"} 판별
              </span>
              {data && (
                <span className="text-xs font-mono text-slate-300">
                  분석 구간: {data.start_date} ~ {data.latest_date} ({periodLabel}) ·{" "}
                  <strong className="text-rose-400">KOSPI 상회 {data.outperform_sector_count}개 {unitLabel}</strong> vs{" "}
                  <strong className="text-sky-400">KOSPI 하회 {data.underperform_sector_count}개 {unitLabel}</strong>
                </span>
              )}
            </div>
            <h1 className="text-lg sm:text-xl font-black text-white mt-1">
              KOSPI 지수 상승률(=0 기준선) & 68%·95%·99% 신뢰구간 {isThemeMode ? "⚡ 16대 뉴스·테마 상대강도" : "섹터 상대강도"} →{" "}
              <span className="text-purple-300">종목 필터링(Tetris) 연동 탐색</span>
            </h1>
            <p className="text-xs text-slate-300 mt-0.5">
              {isThemeMode ? (
                <>
                  뉴스·리포트·OpenDART 공시 기반 <strong className="text-amber-300">16대 밸류체인 테마(T01~T16)</strong>의 종목 시총가중·테마 ETF 등락률을 KOSPI 지수 대비 상대강도(+RS 강세 테마 / -RS 약세 테마)와{" "}
                  <strong className="text-emerald-300">±68% · ±95% · ±99% 신뢰구간</strong>으로 판별하고 즉시{" "}
                  <strong className="text-purple-300">🧱 종목 필터링(Tetris)</strong>으로 이동하세요.
                </>
              ) : (
                <>
                  시가총액 가중치(<strong className="text-amber-300">Σ 시총비중 × 섹터수익률 = KOSPI 상승률</strong>) 정합성을 적용하여, 비중이 큰 반도체가 시장보다 더 하락하면 다른 업종들은 자연스럽게 KOSPI 대비 아웃퍼폼(+RS)으로 판별됩니다.{" "}
                  <strong className="text-emerald-300">±68%(1σ) · ±95%(2σ) · ±99%(2.58σ) 신뢰구간 라인</strong>을 돌파한 강세/약세 업종을 찾고 즉시{" "}
                  <strong className="text-purple-300">🧱 종목 필터링(Tetris)</strong>으로 이동하세요.
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {/* 🏭 KRX 섹터 (30개) vs ⚡ 16대 뉴스·테마 (T01~T16) 모드 전환 스위치 */}
            <div className="flex items-center bg-slate-950 border border-amber-500/50 rounded-xl p-1 gap-1 shadow-lg">
              <button
                type="button"
                onClick={() => {
                  setGroupMode("SECTOR");
                  setFocusedSector(null);
                }}
                className={`px-3 py-1.5 rounded-lg font-extrabold cursor-pointer transition ${
                  !isThemeMode
                    ? "bg-indigo-600 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                🏭 KRX 섹터 (30개)
              </button>
              <button
                type="button"
                onClick={() => {
                  setGroupMode("THEME");
                  setFocusedSector(null);
                }}
                className={`px-3 py-1.5 rounded-lg font-extrabold cursor-pointer transition ${
                  isThemeMode
                    ? "bg-amber-500 text-slate-950 shadow"
                    : "text-amber-300 hover:text-white"
                }`}
              >
                ⚡ 16대 뉴스·테마 (T01~T16)
              </button>
            </div>
            {/* 기간 선택 (당일 · 1주 · 1개월 · 3개월 · 6개월 · 1년) */}
            <div className="flex flex-wrap items-center bg-slate-950 border border-slate-800 rounded-xl p-1 gap-1">
              {[
                { days: 1, label: "⚡ 당일(1일)" },
                { days: 5, label: "1주(5일)" },
                { days: 20, label: "1개월(20일)" },
                { days: 60, label: "3개월(60일)" },
                { days: 120, label: "6개월(120일)" },
                { days: 250, label: "1년(250일)" },
              ].map((p) => (
                <button
                  key={p.days}
                  type="button"
                  onClick={() => setPeriodDays(p.days)}
                  className={`px-2.5 py-1.5 rounded-lg font-extrabold cursor-pointer transition ${
                    periodDays === p.days
                      ? "bg-indigo-600 text-white shadow"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {/* 시장 필터 */}
            <div className="flex items-center bg-slate-950 border border-slate-800 rounded-xl p-1 gap-1">
              {(["ALL", "KOSPI", "KOSDAQ"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMarketFilter(m)}
                  className={`px-2.5 py-1.5 rounded-lg font-extrabold cursor-pointer transition ${
                    marketFilter === m
                      ? "bg-emerald-600 text-white shadow"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {m === "ALL" ? "전체시장" : m}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 2. 최강 주도 섹터 TOP 5 vs 약세 소외 섹터 TOP 5 요약 카드 */}
        {data && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 mt-4">
            {/* 최강 주도 섹터 TOP 5 */}
            <div className="bg-slate-950/90 border border-rose-500/40 rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-400/50 text-rose-300 text-xs font-extrabold">
                  🔥 최근 최강 강세{unitLabel} TOP 5 (+68%·+95%·+99% 신뢰구간 상회)
                </span>
                <span className="text-[11px] text-slate-300 font-mono">
                  KOSPI 지수 상승률:{" "}
                  <strong className={data.market_benchmark?.return_pct >= 0 ? "text-rose-400" : "text-sky-400"}>
                    {data.market_benchmark?.return_pct >= 0 ? "+" : ""}
                    {data.market_benchmark?.return_pct}% (상대강도 기준점 = 0.0%p)
                  </strong>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                {(data.strongest_top5 || []).map((sec: any, idx: number) => (
                  <div
                    key={sec.sector}
                    onMouseEnter={() => setFocusedSector(sec.sector)}
                    onMouseLeave={() => setFocusedSector(null)}
                    className="bg-gradient-to-b from-rose-950/40 to-slate-900 border border-rose-500/40 hover:border-rose-400 rounded-xl p-2.5 flex flex-col justify-between transition"
                  >
                    <div>
                      <div className="flex items-center justify-between text-[10px] font-mono text-rose-300">
                        <span className="font-extrabold">#{idx + 1} 강세</span>
                        <span>Z={sec.rs_z_score >= 0 ? "+" : ""}{sec.rs_z_score}σ</span>
                      </div>
                      <div className="text-sm font-black text-white mt-0.5 truncate">{sec.sector}</div>
                      <div className="text-xs font-mono font-extrabold text-rose-400 mt-1">
                        RS {sec.rs_spread_pct >= 0 ? "+" : ""}
                        {sec.rs_spread_pct}%p
                      </div>
                      <div className="text-[10px] font-mono text-amber-300 truncate">
                        {sec.ci_zone}
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                        {isThemeMode && sec.catalyst_momentum_score != null ? (
                          <>
                            ⚡모멘텀 <strong className="text-amber-300">{sec.catalyst_momentum_score}</strong> · ETF{" "}
                            <strong className={Number(sec.etf_avg_change_pct || 0) >= 0 ? "text-rose-400" : "text-sky-400"}>
                              {Number(sec.etf_avg_change_pct || 0) >= 0 ? "+" : ""}
                              {sec.etf_avg_change_pct}%
                            </strong>
                          </>
                        ) : (
                          <>시총비중 {sec.market_cap_weight_pct}% · 우상향 {sec.tetris_upward_10_count}종목</>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onExploreSectorInTetris && onExploreSectorInTetris(sec.tetris_key || sec.sector)}
                      className="mt-2 w-full py-1 px-2 rounded-lg bg-purple-600/90 hover:bg-purple-500 text-white text-[10px] font-extrabold cursor-pointer transition shadow"
                    >
                      🧱 종목 필터링 탐색 →
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* 약세 소외 섹터 TOP 5 */}
            <div className="bg-slate-950/90 border border-sky-500/40 rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded bg-sky-500/20 border border-sky-400/50 text-sky-300 text-xs font-extrabold">
                  ❄️ 최근 약세/소외{unitLabel} TOP 5 (-68%·-95%·-99% 신뢰구간 하회)
                </span>
                <span className="text-[11px] text-slate-300 font-mono">
                  신뢰구간: ±68%({ciInfo.ci68}%p) · ±95%({ciInfo.ci95}%p) · ±99%({ciInfo.ci99}%p)
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                {(data.weakest_bottom5 || []).map((sec: any, idx: number) => (
                  <div
                    key={sec.sector}
                    onMouseEnter={() => setFocusedSector(sec.sector)}
                    onMouseLeave={() => setFocusedSector(null)}
                    className="bg-gradient-to-b from-sky-950/40 to-slate-900 border border-sky-500/30 hover:border-sky-400 rounded-xl p-2.5 flex flex-col justify-between transition"
                  >
                    <div>
                      <div className="flex items-center justify-between text-[10px] font-mono text-sky-300">
                        <span className="font-extrabold">약세 #{idx + 1}</span>
                        <span>Z={sec.rs_z_score >= 0 ? "+" : ""}{sec.rs_z_score}σ</span>
                      </div>
                      <div className="text-sm font-black text-white mt-0.5 truncate">{sec.sector}</div>
                      <div className="text-xs font-mono font-extrabold text-sky-400 mt-1">
                        RS {sec.rs_spread_pct >= 0 ? "+" : ""}
                        {sec.rs_spread_pct}%p
                      </div>
                      <div className="text-[10px] font-mono text-sky-300 truncate">
                        {sec.ci_zone}
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                        {isThemeMode && sec.catalyst_momentum_score != null ? (
                          <>
                            ⚡모멘텀 <strong className="text-amber-300">{sec.catalyst_momentum_score}</strong> · ETF{" "}
                            <strong className={Number(sec.etf_avg_change_pct || 0) >= 0 ? "text-rose-400" : "text-sky-400"}>
                              {Number(sec.etf_avg_change_pct || 0) >= 0 ? "+" : ""}
                              {sec.etf_avg_change_pct}%
                            </strong>
                          </>
                        ) : (
                          <>시총비중 {sec.market_cap_weight_pct}% · 우상향 {sec.tetris_upward_10_count}종목</>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onExploreSectorInTetris && onExploreSectorInTetris(sec.tetris_key || sec.sector)}
                      className="mt-2 w-full py-1 px-2 rounded-lg bg-slate-800 hover:bg-purple-600 border border-slate-700 text-slate-200 hover:text-white text-[10px] font-extrabold cursor-pointer transition"
                    >
                      🧱 종목 필터링 탐색 →
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ★ 2-B. 한 달(20일) 하위권 → 1주일(5일) → 당일(1일) 상대강도 랭킹 연속 상승 추적 패널 */}
        {data && Array.isArray(data.rising_rank_sectors) && data.rising_rank_sectors.length > 0 && (
          <div className="mt-3 bg-gradient-to-r from-amber-950/45 via-slate-950 to-emerald-950/40 border border-amber-500/50 rounded-xl p-3.5 space-y-2.5 shadow-lg">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/60 text-amber-300 text-xs font-extrabold">
                  🚀 [한달(20일) 하위 → 1주(5일) → 당일(1일)] 상대강도 랭킹 연속 상승·턴어라운드 포착 {unitLabel}
                </span>
                <span className="text-[11px] text-slate-300">
                  1개월 기준 랭킹은 낮았으나 최근 1주일과 당일 기준으로 상대강도 순위가 가파르게 올라오는 신규 수급 유입 업종입니다.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setChartGroupFilter("RISING_RANK");
                    setTableSortMode("RISING_MOMENTUM");
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-slate-950 text-xs font-extrabold cursor-pointer transition shadow"
                >
                  📈 랭킹 연속상승 섹터 차트 &amp; 표 정렬 보기
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
              {data.rising_rank_sectors.slice(0, 6).map((sec: any) => (
                <div
                  key={`rising-${sec.sector}`}
                  onMouseEnter={() => setFocusedSector(sec.sector)}
                  onMouseLeave={() => setFocusedSector(null)}
                  className="bg-slate-950/90 border border-amber-500/40 hover:border-amber-300 rounded-xl p-2.5 flex flex-col justify-between transition"
                >
                  <div>
                    <div className="flex items-center justify-between text-[10px] font-mono">
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-extrabold">
                        +{sec.rank_change_1m_to_1d}계단 ▲
                      </span>
                      <span className="text-emerald-300 font-bold">
                        {sec.is_continuous_rising ? "연속상승 🔥" : "단기급반등 ⚡"}
                      </span>
                    </div>
                    <div className="text-sm font-black text-white mt-1 truncate">{sec.sector}</div>

                    {/* 1개월 -> 1주 -> 당일 랭킹 궤적 */}
                    <div className="mt-1.5 bg-slate-900/90 border border-slate-800 rounded-lg p-1.5 font-mono text-[11px] space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">랭킹:</span>
                        <span className="font-extrabold text-amber-200">
                          {sec.rank_1m}위<span className="text-[9px] text-slate-400">(1M)</span> →{" "}
                          <span className="text-emerald-300">{sec.rank_1w}위</span>
                          <span className="text-[9px] text-slate-400">(1W)</span> →{" "}
                          <span className="text-rose-400 underline">{sec.rank_1d}위</span>
                          <span className="text-[9px] text-slate-400">(1D)</span>
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="text-slate-400">RS(%p):</span>
                        <span>
                          <span className={sec.rs_1m_pct >= 0 ? "text-rose-400" : "text-sky-400"}>
                            {sec.rs_1m_pct >= 0 ? "+" : ""}
                            {sec.rs_1m_pct}
                          </span>{" "}
                          →{" "}
                          <span className={sec.rs_1w_pct >= 0 ? "text-rose-400" : "text-sky-400"}>
                            {sec.rs_1w_pct >= 0 ? "+" : ""}
                            {sec.rs_1w_pct}
                          </span>{" "}
                          →{" "}
                          <strong className={sec.rs_1d_pct >= 0 ? "text-rose-400" : "text-sky-400"}>
                            {sec.rs_1d_pct >= 0 ? "+" : ""}
                            {sec.rs_1d_pct}%p
                          </strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onExploreSectorInTetris && onExploreSectorInTetris(sec.tetris_key || sec.sector)}
                    className="mt-2 w-full py-1 px-2 rounded-lg bg-purple-600/90 hover:bg-purple-500 text-white text-[10px] font-extrabold cursor-pointer transition shadow"
                  >
                    🧱 {sec.sector} 종목 탐색 →
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 3. 상단 2열 병렬 배치: [좌측: 상대강도(KOSPI=0) & 68%·95%·99% 신뢰구간 추이 멀티라인 차트] + [우측: 전 섹터 상대강도(RS) 막대그래프] */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* 좌측 (7칸): KOSPI 상승률(=0) & 68%/95%/99% 신뢰구간 하의 섹터 상대강도 추이 차트 */}
        <div className="xl:col-span-7 bg-slate-900/95 border border-slate-800 rounded-2xl p-4 shadow-xl flex flex-col justify-between space-y-3">
          <div className="space-y-2.5 border-b border-slate-800 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                  <span>
                    📊 KOSPI 상승률(=0 기준선) & 68%·95%·99% 신뢰구간 라인 대비 {isThemeMode ? "16대 테마지수" : "섹터지수"} 상대강도 추이
                  </span>
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  KOSPI 상승률을 <strong className="text-yellow-300">0%p 기준선(굵은 노란선)</strong>으로 놓고,{" "}
                  <strong className="text-emerald-300">±68%(1σ)</strong> ·{" "}
                  <strong className="text-amber-300">±95%(2σ)</strong> ·{" "}
                  <strong className="text-rose-400">±99%(2.58σ)</strong> 신뢰구간 라인 하에서 각 섹터지수 상승률의 상대 위치를 추적합니다.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              {/* 차트 표시 그룹 선택 */}
              <div className="flex flex-wrap items-center bg-slate-950 border border-slate-800 rounded-xl p-1 gap-1">
                {[
                  { id: "BOTH_EXTREMES", label: "🔥강세 TOP3 vs ❄️약세 TOP3" },
                  { id: "RISING_RANK", label: `🚀1개월→1주→당일 랭킹상승 ${unitLabel}` },
                  { id: "LEADERS_TOP5", label: `🔥강세${unitLabel} TOP 5` },
                  { id: "WEAK_BOTTOM5", label: `❄️약세${unitLabel} TOP 5` },
                  { id: "CUSTOM", label: `☑️ 직접 선택 (${customSelectedSectors.length})` },
                ].map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setChartGroupFilter(g.id as any)}
                    className={`px-2 py-1 rounded-lg font-extrabold cursor-pointer transition ${
                      chartGroupFilter === g.id
                        ? "bg-amber-600 text-white"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>

              {/* Y축 지표 모드 */}
              <div className="flex items-center bg-slate-950 border border-slate-800 rounded-xl p-1 gap-1">
                {[
                  { id: "RS_SPREAD", label: "상대강도 (KOSPI=0 기준, %p)" },
                  { id: "RETURN_PCT", label: "절대 상승률 (KOSPI+신뢰구간, %)" },
                  { id: "INDEX_100", label: "환산지수 (기준일=100)" },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setChartDisplayMode(m.id as any)}
                    className={`px-2 py-1 rounded-lg font-extrabold cursor-pointer transition ${
                      chartDisplayMode === m.id
                        ? "bg-indigo-600 text-white"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 신뢰구간 범례 배지 */}
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono bg-slate-950/90 border border-slate-800 rounded-xl px-3 py-1.5">
              <span className="text-yellow-300 font-extrabold">━ KOSPI 상승률 기준선 (0.0%p)</span>
              <span className="text-slate-600">|</span>
              <span className="text-emerald-300 font-bold">--- 68% 신뢰구간 (±1σ = ±{ciInfo.ci68}%p)</span>
              <span className="text-slate-600">|</span>
              <span className="text-amber-300 font-bold">--- 95% 신뢰구간 (±2σ = ±{ciInfo.ci95}%p)</span>
              <span className="text-slate-600">|</span>
              <span className="text-rose-400 font-bold">--- 99% 신뢰구간 (±2.58σ = ±{ciInfo.ci99}%p)</span>
            </div>

            {/* 섹터 빠른 토글 배지 바 */}
            {data && Array.isArray(data.sectors) && (
              <div className="flex flex-wrap items-center gap-1 pt-0.5 max-h-[82px] overflow-y-auto">
                <span className="text-[10px] text-slate-400 font-bold mr-1">차트 업종 토글:</span>
                {data.sectors.map((sec: any, idx: number) => {
                  const isShown = activeChartSectors.some((s: any) => s.sector === sec.sector);
                  const color = getSectorLineColor(sec.sector, idx);
                  return (
                    <button
                      key={sec.sector}
                      type="button"
                      onClick={() => toggleCustomSector(sec.sector)}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border cursor-pointer transition flex items-center gap-1 ${
                        isShown
                          ? "bg-slate-800 text-white border-slate-500 shadow"
                          : "bg-slate-950/70 text-slate-500 border-slate-800 hover:text-slate-300"
                      }`}
                    >
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
                      <span>{sec.sector}</span>
                      <span className={sec.rs_spread_pct >= 0 ? "text-rose-400 font-mono" : "text-sky-400 font-mono"}>
                        {sec.rs_spread_pct >= 0 ? "+" : ""}
                        {sec.rs_spread_pct}%p
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 메인 멀티라인 차트 (신뢰구간 68%, 95%, 99% 라인 포함) */}
          <div className="h-[460px] w-full text-xs font-mono">
            {loading ? (
              <div className="h-full flex items-center justify-center text-slate-400">
                KOSPI 대비 섹터별 상대강도 및 68%·95%·99% 신뢰구간 계산 중...
              </div>
            ) : error ? (
              <div className="h-full flex items-center justify-center text-rose-400">{error}</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={multiLineChartData} margin={{ top: 12, right: 24, left: 4, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="shortDate" stroke="#94a3b8" tick={{ fontSize: 11 }} minTickGap={22} />
                  <YAxis
                    stroke="#94a3b8"
                    tick={{ fontSize: 11 }}
                    domain={["auto", "auto"]}
                    tickFormatter={(v) =>
                      chartDisplayMode === "RS_SPREAD"
                        ? `${v > 0 ? "+" : ""}${v}%p`
                        : chartDisplayMode === "RETURN_PCT"
                        ? `${v > 0 ? "+" : ""}${v}%`
                        : `${v}`
                    }
                  />
                  <Tooltip
                    content={({ active, payload }: any) => {
                      if (!active || !payload || !payload.length) return null;
                      const pt = payload[0].payload;
                      const sectorPayloads = payload.filter(
                        (p: any) =>
                          !String(p.dataKey).startsWith("ci") && String(p.dataKey) !== "KOSPI기준선"
                      );
                      const sortedItems = [...sectorPayloads].sort(
                        (a: any, b: any) => Number(b.value) - Number(a.value)
                      );
                      return (
                        <div className="bg-[#080c14] border border-slate-700 rounded-xl p-3 shadow-2xl text-xs font-mono space-y-1">
                          <div className="font-extrabold text-amber-300 border-b border-slate-800 pb-1">
                            📅 {pt.date} | KOSPI 기준선:{" "}
                            {chartDisplayMode === "RS_SPREAD"
                              ? "0.0%p"
                              : chartDisplayMode === "RETURN_PCT"
                              ? `${pt.KOSPI기준선 >= 0 ? "+" : ""}${pt.KOSPI기준선}%`
                              : `${pt.KOSPI기준선}pt`}
                          </div>
                          <div className="text-[10px] text-slate-400 border-b border-slate-800 pb-1">
                            신뢰구간: ±68%({pt.ci68_lower}~+{pt.ci68_upper}) · ±95%({pt.ci95_lower}~+{pt.ci95_upper}) · ±99%({pt.ci99_lower}~+{pt.ci99_upper})
                          </div>
                          {sortedItems.map((item: any) => (
                            <div key={item.name} className="flex items-center justify-between gap-4">
                              <span style={{ color: item.color }} className="font-bold">
                                ■ {item.dataKey}
                              </span>
                              <span className="font-extrabold text-white">
                                {chartDisplayMode !== "INDEX_100" && Number(item.value) > 0 ? "+" : ""}
                                {Number(item.value).toFixed(2)}
                                {chartDisplayMode === "RS_SPREAD"
                                  ? "%p"
                                  : chartDisplayMode === "RETURN_PCT"
                                  ? "%"
                                  : " pt"}
                              </span>
                            </div>
                          ))}
                        </div>
                      );
                    }}
                  />
                  <Legend />

                  {/* KOSPI 상승률 = 0 기준선 (또는 절대수익률 기준선) */}
                  <Line
                    type="monotone"
                    dataKey="KOSPI기준선"
                    name={
                      chartDisplayMode === "RS_SPREAD"
                        ? "★ KOSPI 상승률 기준선 (0.0%p)"
                        : "★ KOSPI 지수 상승률 기준선"
                    }
                    stroke="#facc15"
                    strokeWidth={3}
                    dot={false}
                  />

                  {/* 68% 신뢰구간 (±1σ) 상한/하한 라인 */}
                  <Line
                    type="monotone"
                    dataKey="ci68_upper"
                    name="+68% 신뢰구간 (+1σ)"
                    stroke="#34d399"
                    strokeWidth={1.3}
                    strokeDasharray="4 4"
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="ci68_lower"
                    name="-68% 신뢰구간 (-1σ)"
                    stroke="#34d399"
                    strokeWidth={1.3}
                    strokeDasharray="4 4"
                    dot={false}
                  />

                  {/* 95% 신뢰구간 (±2σ) 상한/하한 라인 */}
                  <Line
                    type="monotone"
                    dataKey="ci95_upper"
                    name="+95% 신뢰구간 (+2σ 강세)"
                    stroke="#fbbf24"
                    strokeWidth={1.5}
                    strokeDasharray="6 3"
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="ci95_lower"
                    name="-95% 신뢰구간 (-2σ 약세)"
                    stroke="#fbbf24"
                    strokeWidth={1.5}
                    strokeDasharray="6 3"
                    dot={false}
                  />

                  {/* 99% 신뢰구간 (±2.58σ) 상한/하한 라인 */}
                  <Line
                    type="monotone"
                    dataKey="ci99_upper"
                    name="+99% 신뢰구간 (+2.58σ 초강세)"
                    stroke="#fb7185"
                    strokeWidth={1.6}
                    strokeDasharray="2 3"
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="ci99_lower"
                    name="-99% 신뢰구간 (-2.58σ 초약세)"
                    stroke="#38bdf8"
                    strokeWidth={1.6}
                    strokeDasharray="2 3"
                    dot={false}
                  />

                  {/* 선택된 섹터 라인들 */}
                  {activeChartSectors.map((secObj: any, idx: number) => {
                    const color = getSectorLineColor(secObj.sector, idx);
                    const isFocused = focusedSector === secObj.sector;
                    return (
                      <Line
                        key={secObj.sector}
                        type="monotone"
                        dataKey={secObj.sector}
                        name={`${secObj.sector} (${secObj.rs_spread_pct >= 0 ? "+" : ""}${secObj.rs_spread_pct}%p · ${secObj.rs_z_score >= 0 ? "+" : ""}${secObj.rs_z_score}σ)`}
                        stroke={color}
                        strokeWidth={isFocused ? 4.2 : 2.5}
                        dot={false}
                      />
                    );
                  })}
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* 우측 (5칸): 전 섹터 KOSPI 대비 상대강도(RS Spread, %p) & 68%·95%·99% 신뢰구간 위치 수평 막대그래프 */}
        <div className="xl:col-span-5 bg-slate-900/95 border border-slate-800 rounded-2xl p-4 shadow-xl flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm sm:text-base font-extrabold text-white">
                📊 전 섹터 KOSPI(=0) 대비 상대강도 & 68%·95%·99% 신뢰구간 위치
              </h3>
              {data && (
                <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-700 text-[11px] font-mono text-slate-300">
                  상회 <strong className="text-rose-400">{data.outperform_sector_count}</strong> / 하회{" "}
                  <strong className="text-sky-400">{data.underperform_sector_count}</strong>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5 mb-2">
              기준선 0%p(KOSPI 상승률) 좌우로 <strong className="text-emerald-300">±68%</strong>,{" "}
              <strong className="text-amber-300">±95%</strong>, <strong className="text-rose-400">±99%</strong> 신뢰구간 수직선이 표시됩니다. (막대 클릭 시 즉시 Tetris 이동)
            </p>
          </div>

          <div className="h-[545px] w-full text-xs font-mono">
            {data && Array.isArray(data.sectors) ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.sectors}
                  layout="vertical"
                  margin={{ top: 8, right: 22, left: 32, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis
                    type="number"
                    stroke="#94a3b8"
                    tick={{ fontSize: 10 }}
                    tickFormatter={(v) => `${v > 0 ? "+" : ""}${v}%p`}
                  />
                  <YAxis
                    type="category"
                    dataKey="sector"
                    stroke="#e2e8f0"
                    tick={{ fontSize: 11 }}
                    width={76}
                  />
                  <Tooltip
                    content={({ active, payload }: any) => {
                      if (!active || !payload || !payload.length) return null;
                      const s = payload[0].payload;
                      return (
                        <div className="bg-[#090d16] border border-slate-700 rounded-xl p-3 shadow-2xl text-xs font-mono space-y-1">
                          <div className="font-extrabold text-white">
                            #{s.rs_rank}위 {s.sector} (시총비중 {s.market_cap_weight_pct}%)
                          </div>
                          <div className={s.rs_spread_pct >= 0 ? "text-rose-400 font-bold" : "text-sky-400 font-bold"}>
                            KOSPI 대비 상대강도: {s.rs_spread_pct >= 0 ? "+" : ""}
                            {s.rs_spread_pct}%p (Z-Score: {s.rs_z_score >= 0 ? "+" : ""}
                            {s.rs_z_score}σ)
                          </div>
                          <div className="text-amber-300 font-bold">
                            신뢰구간 위치: {s.status_badge}
                          </div>
                          <div className="text-slate-300">
                            섹터 상승률: {s.sector_return_pct >= 0 ? "+" : ""}
                            {s.sector_return_pct}% vs KOSPI {s.market_return_pct >= 0 ? "+" : ""}
                            {s.market_return_pct}%
                          </div>
                          <div className="text-purple-300">
                            🧱 ROE≥10% & 기울기 우상향 종목: {s.tetris_upward_10_count}종목 / 전체 {s.stock_count}종목
                          </div>
                        </div>
                      );
                    }}
                  />
                  {/* KOSPI = 0 기준선 및 ±68%, ±95%, ±99% 신뢰구간 수직 기준선 */}
                  <ReferenceLine x={0} stroke="#facc15" strokeWidth={2} />
                  <ReferenceLine x={ciInfo.ci68} stroke="#34d399" strokeDasharray="4 4" />
                  <ReferenceLine x={-ciInfo.ci68} stroke="#34d399" strokeDasharray="4 4" />
                  <ReferenceLine x={ciInfo.ci95} stroke="#fbbf24" strokeDasharray="6 3" />
                  <ReferenceLine x={-ciInfo.ci95} stroke="#fbbf24" strokeDasharray="6 3" />
                  <ReferenceLine x={ciInfo.ci99} stroke="#fb7185" strokeDasharray="2 3" />
                  <ReferenceLine x={-ciInfo.ci99} stroke="#38bdf8" strokeDasharray="2 3" />

                  <Bar
                    dataKey="rs_spread_pct"
                    name="KOSPI 대비 상대강도(%p)"
                    cursor="pointer"
                    onClick={(barData: any) => {
                      if (barData && (barData.tetris_key || barData.sector) && onExploreSectorInTetris) {
                        onExploreSectorInTetris(barData.tetris_key || barData.sector);
                      }
                    }}
                  >
                    {data.sectors.map((entry: any, index: number) => {
                      const rs = Number(entry.rs_spread_pct || 0);
                      let fillCol = "#64748b";
                      if (rs >= ciInfo.ci95) fillCol = "#f43f5e"; // +95% 이상 강세 주도 (진한 빨강)
                      else if (rs >= ciInfo.ci68) fillCol = "#fb923c"; // +68% 이상 강세 (주황)
                      else if (rs >= 0) fillCol = "#10b981"; // 0 ~ +68% KOSPI 상회 (에메랄드)
                      else if (rs <= -ciInfo.ci95) fillCol = "#0284c7"; // -95% 이하 약세 소외 (진한 파랑)
                      else if (rs <= -ciInfo.ci68) fillCol = "#38bdf8"; // -68% 이하 약세 (하늘)
                      else fillCol = "#64748b"; // 0 ~ -68% KOSPI 소폭 하회 (슬레이트)

                      return <Cell key={`rs-bar-${index}`} fill={fillCol} />;
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-slate-500">
                데이터 로딩 중...
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 4. 하단 전체폭 배치: 섹터별 상대강도 · 신뢰구간 위치 · 시총비중 · 펀더멘탈(ROE/ΔROE/PBR) · Tetris 종목필터링 직결 요약표 */}
      {data && Array.isArray(data.sectors) && (
        <div className="bg-slate-900/95 border border-slate-800 rounded-2xl p-4 shadow-xl flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-white">
                🧱 {isThemeMode ? "16대 뉴스·테마별" : "섹터별"} [1개월(20일) → 1주일(5일) → 당일(1일)] 상대강도 랭킹 변화 추적 &amp; ROE 우상향 종목 요약표
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                한 달(1M) 기준으로는 하위권이었으나 1주일(1W), 당일(1D) 기준으로 랭킹이 연속 상승하는 업종을 추적하고 우측{" "}
                <strong className="text-purple-300">[🧱 종목 필터링 탐색 →]</strong> 버튼으로 해당 업종 종목들을 바로 탐색하세요.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              <div className="flex items-center bg-slate-950 border border-slate-800 rounded-xl p-1 gap-1 font-sans">
                {[
                  { id: "CURRENT_RS", label: `선택기간(${periodLabel}) 순위순` },
                  { id: "RISING_MOMENTUM", label: "🚀 1M→1W→1D 랭킹 급상승순" },
                  { id: "RANK_1D", label: "⚡ 당일(1D) 강세순" },
                  { id: "RANK_1W", label: "📈 1주(1W) 강세순" },
                  { id: "RANK_1M", label: "📅 1개월(1M) 강세순" },
                ].map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setTableSortMode(st.id as any)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition ${
                      tableSortMode === st.id
                        ? "bg-amber-600 text-slate-950 shadow"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-rose-950/70 border border-rose-500/40 text-rose-300 font-bold">
                KOSPI 상회(RS≥0): {data.outperform_sector_count}개
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-sky-950/70 border border-sky-500/40 text-sky-300 font-bold">
                KOSPI 하회(RS&lt;0): {data.underperform_sector_count}개
              </span>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[580px] overflow-y-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 bg-slate-950 text-slate-400 border-b border-slate-800 z-10">
                <tr>
                  <th className="py-2.5 px-2.5">선택기간 순위</th>
                  <th className="py-2.5 px-2.5">{isThemeMode ? "테마명 (종목수 · 촉매모멘텀 · ETF)" : "섹터명 (종목수 · 시총비중)"}</th>
                  <th className="py-2.5 px-2.5 text-center bg-amber-950/25 border-x border-amber-500/20 text-amber-300">
                    🚀 1개월(1M) → 1주(1W) → 당일(1D) 랭킹 변화
                  </th>
                  <th className="py-2.5 px-2.5 text-right bg-amber-950/25 border-r border-amber-500/20 text-amber-200">
                    1개월 / 1주 / 당일 상대강도(RS)
                  </th>
                  <th className="py-2.5 px-2.5">68%·95%·99% 신뢰구간 판정</th>
                  <th className="py-2.5 px-2.5 text-right">선택기간 상대강도 (Z-Score)</th>
                  <th className="py-2.5 px-2.5 text-right">평균 ROE (ΔROE)</th>
                  <th className="py-2.5 px-2.5 text-center">ROE≥10% &amp; 우상향</th>
                  <th className="py-2.5 px-2.5">섹터 내 핵심 우상향/주도 종목</th>
                  <th className="py-2.5 px-2.5 text-right">종목 필터링 연동</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono">
                {sortedTableSectors.map((sec: any) => (
                  <tr
                    key={sec.sector}
                    onMouseEnter={() => setFocusedSector(sec.sector)}
                    onMouseLeave={() => setFocusedSector(null)}
                    className={`hover:bg-slate-800/50 transition ${
                      sec.is_bottom_to_rising
                        ? "bg-amber-950/20"
                        : sec.is_continuous_rising
                        ? "bg-emerald-950/15"
                        : ""
                    }`}
                  >
                    <td className="py-2.5 px-2.5 font-extrabold">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] ${
                          sec.rs_spread_pct >= ciInfo.ci68
                            ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                            : sec.rs_spread_pct >= 0
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                            : sec.rs_spread_pct <= -ciInfo.ci68
                            ? "bg-sky-500/20 text-sky-300 border border-sky-500/40"
                            : "bg-slate-800 text-slate-300"
                        }`}
                      >
                        #{sec.rs_rank}
                      </span>
                    </td>
                    <td className="py-2.5 px-2.5 font-sans">
                      <div className="font-extrabold text-white text-sm flex items-center gap-1.5">
                        <span>{sec.sector}</span>
                        {sec.is_bottom_to_rising && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[10px] font-black">
                            🚀하위→급상승
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {sec.stock_count}종목 · 시총비중 <strong className="text-amber-300">{sec.market_cap_weight_pct}%</strong>
                        {isThemeMode && sec.catalyst_momentum_score != null && (
                          <>
                            {" "}· ⚡모멘텀 <strong className="text-orange-300">{sec.catalyst_momentum_score}</strong>
                            {" "}· ETF{" "}
                            <strong className={Number(sec.etf_avg_change_pct || 0) >= 0 ? "text-rose-400" : "text-sky-400"}>
                              {Number(sec.etf_avg_change_pct || 0) >= 0 ? "+" : ""}
                              {sec.etf_avg_change_pct}%
                            </strong>
                          </>
                        )}
                      </div>
                    </td>

                    {/* 1개월(1M) -> 1주(1W) -> 당일(1D) 랭킹 변화 추적 셀 */}
                    <td className="py-2.5 px-2.5 text-center bg-amber-950/10 border-x border-slate-800/80">
                      <div className="flex items-center justify-center gap-1.5 text-xs font-extrabold">
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300" title="1개월(20일) 상대강도 순위">
                          1M #{sec.rank_1m}
                        </span>
                        <span className="text-slate-500">→</span>
                        <span
                          className={`px-1.5 py-0.5 rounded ${
                            sec.rank_1w < sec.rank_1m
                              ? "bg-emerald-950 border border-emerald-500/50 text-emerald-300"
                              : "bg-slate-800 text-slate-300"
                          }`}
                          title="1주일(5일) 상대강도 순위"
                        >
                          1W #{sec.rank_1w}
                        </span>
                        <span className="text-slate-500">→</span>
                        <span
                          className={`px-1.5 py-0.5 rounded ${
                            sec.rank_1d < sec.rank_1w
                              ? "bg-rose-950 border border-rose-500/60 text-rose-300"
                              : "bg-slate-800 text-slate-300"
                          }`}
                          title="당일(1일) 상대강도 순위"
                        >
                          1D #{sec.rank_1d}
                        </span>
                      </div>
                      <div className="text-[10px] font-sans font-bold mt-1">
                        {sec.rank_change_1m_to_1d > 0 ? (
                          <span className="text-amber-300">
                            ▲ +{sec.rank_change_1m_to_1d}계단 상승 ({sec.momentum_trend_badge})
                          </span>
                        ) : sec.rank_change_1m_to_1d < 0 ? (
                          <span className="text-sky-400">
                            ▼ {sec.rank_change_1m_to_1d}계단 하락
                          </span>
                        ) : (
                          <span className="text-slate-400">순위 보합 (0)</span>
                        )}
                      </div>
                    </td>

                    {/* 1개월 / 1주 / 당일 RS(%p) 수치 비교 셀 */}
                    <td className="py-2.5 px-2.5 text-right bg-amber-950/10 border-r border-slate-800/80">
                      <div className="text-xs space-x-1">
                        <span className={sec.rs_1m_pct >= 0 ? "text-rose-300" : "text-sky-300"}>
                          {sec.rs_1m_pct >= 0 ? "+" : ""}
                          {sec.rs_1m_pct}%p
                        </span>
                        <span className="text-slate-500">→</span>
                        <span className={sec.rs_1w_pct >= 0 ? "text-rose-300 font-bold" : "text-sky-300"}>
                          {sec.rs_1w_pct >= 0 ? "+" : ""}
                          {sec.rs_1w_pct}%p
                        </span>
                        <span className="text-slate-500">→</span>
                        <strong className={sec.rs_1d_pct >= 0 ? "text-rose-400 underline" : "text-sky-400"}>
                          {sec.rs_1d_pct >= 0 ? "+" : ""}
                          {sec.rs_1d_pct}%p
                        </strong>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        (1M → 1W → 1D KOSPI대비 초과수익)
                      </div>
                    </td>

                    <td className="py-2.5 px-2.5 font-sans">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md text-[11px] font-extrabold border ${
                          sec.rs_spread_pct >= ciInfo.ci95
                            ? "bg-rose-950/90 border-rose-500/60 text-rose-300"
                            : sec.rs_spread_pct >= ciInfo.ci68
                            ? "bg-amber-950/90 border-amber-500/60 text-amber-300"
                            : sec.rs_spread_pct >= 0
                            ? "bg-emerald-950/80 border-emerald-500/50 text-emerald-300"
                            : sec.rs_spread_pct <= -ciInfo.ci95
                            ? "bg-sky-950/90 border-sky-500/60 text-sky-300"
                            : sec.rs_spread_pct <= -ciInfo.ci68
                            ? "bg-blue-950/80 border-blue-500/50 text-blue-300"
                            : "bg-slate-900 border-slate-700 text-slate-400"
                        }`}
                      >
                        {sec.status_badge}
                      </span>
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right font-extrabold ${
                        sec.rs_spread_pct >= 0 ? "text-rose-400" : "text-sky-400"
                      }`}
                    >
                      <div className="text-sm">
                        {sec.rs_spread_pct >= 0 ? "+" : ""}
                        {sec.rs_spread_pct}%p
                      </div>
                      <div className="text-[10px] text-slate-300">
                        Z = {sec.rs_z_score >= 0 ? "+" : ""}
                        {sec.rs_z_score}σ (상승률 {sec.sector_return_pct >= 0 ? "+" : ""}
                        {sec.sector_return_pct}%)
                      </div>
                    </td>
                    <td className="py-2.5 px-2.5 text-right">
                      <div className="text-slate-200 font-bold">{sec.avg_roe}%</div>
                      <div
                        className={`text-[10px] ${
                          sec.avg_qoq_roe_diff >= 0 ? "text-emerald-400" : "text-rose-400"
                        }`}
                      >
                        ({sec.avg_qoq_roe_diff >= 0 ? "+" : ""}
                        {sec.avg_qoq_roe_diff}%p)
                      </div>
                    </td>
                    <td className="py-2.5 px-2.5 text-center">
                      <span className="px-2.5 py-0.5 rounded-full bg-purple-950/80 border border-purple-500/50 text-purple-200 font-extrabold">
                        {sec.tetris_upward_10_count}종목
                      </span>
                    </td>
                    <td className="py-2.5 px-2.5 font-sans">
                      <div className="flex flex-wrap gap-1.5">
                        {(sec.top_stocks || []).slice(0, 4).map((st: any) => (
                          <button
                            key={st.ticker}
                            type="button"
                            onClick={() => onSelectStockTicker && onSelectStockTicker(st.ticker)}
                            title={`${st.name}(${st.ticker}) | ROE ${st.roe}% (Δ${st.qoq_roe_diff >= 0 ? "+" : ""}${st.qoq_roe_diff}%p) | PBR ${st.pbr}배`}
                            className="px-2 py-0.5 rounded bg-slate-950 hover:bg-indigo-950 border border-slate-700 text-[11px] text-slate-200 cursor-pointer truncate"
                          >
                            {st.name}{" "}
                            <span className="text-emerald-400 font-mono">ROE {st.roe}%</span>
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-sans">
                      <button
                        type="button"
                        onClick={() => onExploreSectorInTetris && onExploreSectorInTetris(sec.tetris_key || sec.sector)}
                        className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-extrabold cursor-pointer transition shadow whitespace-nowrap"
                      >
                        🧱 종목 필터링 탐색 →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
