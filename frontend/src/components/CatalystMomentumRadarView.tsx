"use client";

import React, { useEffect, useMemo, useState } from "react";
import CatalystPortfolioPanel from "./CatalystPortfolioPanel";

interface CatalystEtfItem {
  code: string;
  name: string;
  price: number;
  change_pct: number;
  volume: number;
  trading_value_eok: number;
  nav?: number;
  market_cap_eok?: number;
  theme_id?: string;
  theme_name?: string;
  theme_icon?: string;
}

interface CatalystStockItem {
  ticker: string;
  name: string;
  market: string;
  sector: string;
  price: number;
  change_pct?: number | null;
  market_cap_eok?: number;
  roe?: number;
  pbr?: number;
  div_yield?: number;
  foreign_20d?: number;
  price_chg_20d?: number;
  momentum_score?: number;
  momentum_raw?: number;
  score?: number;
  raw_score?: number;
  role?: string;
  top_catalyst?: string;
  summary?: string;
  themes?: string[];
}

interface CatalystEventItem {
  title: string;
  summary?: string;
  source_type: "DART" | "REPORT" | "NEWS" | string;
  source_label: string;
  published_at: string;
  hours_ago?: number;
  url: string;
  matched_themes?: string[];
  mentioned_tickers?: string[];
  mentioned_names?: string[];
  stage_label: string;
  polarity: number;
  impact_score: number;
  signed_impact: number;
  is_oil_spike_headwind?: boolean;
}

interface CatalystThemeItem {
  id: string;
  name: string;
  icon: string;
  category: string;
  momentum_score: number;
  etf_avg_change_pct: number;
  event_count: number;
  dart_count: number;
  report_count: number;
  confirmed_count: number;
  headline: string;
  etfs: CatalystEtfItem[];
  core_stocks: CatalystStockItem[];
  related_stocks: CatalystStockItem[];
  bearish_stocks: CatalystStockItem[];
  events: CatalystEventItem[];
}

interface CatalystRadarResponse {
  success: boolean;
  error?: string;
  updated_at_kst?: string;
  total_events?: number;
  dart_events_count?: number;
  report_events_count?: number;
  news_events_count?: number;
  scored_stocks_count?: number;
  active_universe_count?: number;
  themes: CatalystThemeItem[];
  spot_theme_etfs: CatalystEtfItem[];
  top_bullish_stocks?: CatalystStockItem[];
  top_bearish_stocks?: CatalystStockItem[];
  recent_events: CatalystEventItem[];
}

interface Props {
  onSelectStock?: (ticker: string) => void;
}

const CATEGORY_TABS = [
  { id: "ALL", label: "전체 (16대 테마)" },
  { id: "K_WAVE", label: "🇰🇷 K-웨이브 (푸드·뷰티·방산·POP·약국·조선)" },
  { id: "TECH", label: "🧠 테크·AI·반도체·로봇·전고체·양자보안" },
  { id: "INFRA", label: "⚡ 인프라 (전력·원전·냉각)" },
  { id: "MACRO", label: "🛢️ 매크로·유가·항공·해운" },
];

export default function CatalystMomentumRadarView({ onSelectStock }: Props) {
  const [data, setData] = useState<CatalystRadarResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [cleaning, setCleaning] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");
  const [selectedThemeId, setSelectedThemeId] = useState<string>("");
  const [eventFilter, setEventFilter] = useState<"ALL" | "DART" | "REPORT" | "NEWS">("ALL");
  const [onlySelectedThemeEvents, setOnlySelectedThemeEvents] = useState<boolean>(false);
  const [etfTab, setEtfTab] = useState<"ALL_SPOT" | "THEME">("ALL_SPOT");
  const [liveQuotes, setLiveQuotes] = useState<Record<string, { price: number; changePct: number }>>({});
  const [coreSortBy, setCoreSortBy] = useState<"MOMENTUM" | "CHANGE_PCT">("MOMENTUM");
  const [showManualModal, setShowManualModal] = useState<boolean>(false);
  const [activeSubView, setActiveSubView] = useState<"RADAR" | "STRATEGY">("RADAR");

  const loadRadar = async (forceRefresh = false) => {
    try {
      if (forceRefresh) {
        setRefreshing(true);
        setStatusMsg("실시간 OpenDART 공시 · 증권사 리포트 · 스팟뉴스 · KRX 테마 ETF 재스캔 중...");
      } else {
        setLoading(true);
      }
      const url = forceRefresh ? "/api/catalyst/refresh?clean_delisted=false" : "/api/catalyst/radar";
      const res = await fetch(url, {
        method: forceRefresh ? "POST" : "GET",
        cache: "no-store",
      });
      const json: CatalystRadarResponse = await res.json();
      if (json && json.themes) {
        setData(json);
        if (!selectedThemeId && json.themes.length > 0) {
          setSelectedThemeId(json.themes[0].id);
        }
        if (forceRefresh) {
          setStatusMsg(
            `✅ 실시간 재스캔 완료 (${json.updated_at_kst || ""}) — 공시 ${json.dart_events_count || 0}건 · 리포트 ${json.report_events_count || 0}건 · 뉴스 ${json.news_events_count || 0}건 · ${json.scored_stocks_count || 0}개 종목 모멘텀 반영`
          );
        }
      } else if (json?.error) {
        setStatusMsg(`⚠️ 데이터 조회 오류: ${json.error}`);
      }
    } catch (err: any) {
      setStatusMsg(`⚠️ 네트워크 오류: ${err?.message || err}`);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const handleCleanupDelisted = async () => {
    try {
      setCleaning(true);
      setStatusMsg("🧹 네이버 실시간 코스피·코스닥 상장사 마스터와 대조하여 상장폐지·스팩 종목을 정리 중...");
      const res = await fetch("/api/dart/screener/cleanup-delisted", {
        method: "POST",
        cache: "no-store",
      });
      const json = await res.json();
      if (json.success) {
        const sampleNames = (json.removed_samples || [])
          .slice(0, 6)
          .map((x: any) => `${x.name}(${x.ticker})`)
          .join(", ");
        setStatusMsg(
          `✅ 상장폐지·비활성 종목 DB 정리 완료: 스크리너 ${json.removed_screener_count || 0}개 삭제 (생존 활성 상장사 ${json.live_active_count || 0}개 기준)${sampleNames ? ` — 예시: ${sampleNames}` : ""}`
        );
        await loadRadar(true);
      } else {
        setStatusMsg(`⚠️ 정리 보류: ${json.reason || json.error || "상장사 목록 조회 실패"}`);
      }
    } catch (err: any) {
      setStatusMsg(`⚠️ 상장폐지 정리 오류: ${err?.message || err}`);
    } finally {
      setCleaning(false);
    }
  };

  useEffect(() => {
    loadRadar(false);
  }, []);

  const filteredThemes = useMemo(() => {
    const list = data?.themes || [];
    if (categoryFilter === "ALL") return list;
    return list.filter((t) => t.category === categoryFilter);
  }, [data, categoryFilter]);

  const selectedTheme = useMemo(() => {
    const list = data?.themes || [];
    if (list.length === 0) return null;
    return list.find((t) => t.id === selectedThemeId) || filteredThemes[0] || list[0];
  }, [data, selectedThemeId, filteredThemes]);

  // 선택된 테마 종목들의 실시간 현재가 및 전일대비 등락률(%) 조회 (테마 전환 시 즉시 + 15초 자동 갱신)
  useEffect(() => {
    if (!selectedTheme) return;
    const tickers = Array.from(
      new Set(
        [
          ...(selectedTheme.core_stocks || []),
          ...(selectedTheme.related_stocks || []),
          ...(selectedTheme.bearish_stocks || []),
        ]
          .map((s) => String(s.ticker || "").replace("KRX:", "").trim())
          .filter(Boolean)
      )
    );
    if (tickers.length === 0) return;
    let cancelled = false;
    const fetchQuotes = async () => {
      try {
        const res = await fetch(
          `/api/realtime-quotes?tickers=${encodeURIComponent(tickers.map((t) => `KRX:${t}`).join(","))}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const json = await res.json();
        if (cancelled || !json || typeof json !== "object") return;
        const nextMap: Record<string, { price: number; changePct: number }> = {};
        Object.entries(json).forEach(([k, v]: [string, any]) => {
          const cleanTk = String(k || "").replace("KRX:", "").trim();
          if (cleanTk && v && typeof v === "object" && Number(v.price) > 0) {
            nextMap[cleanTk] = {
              price: Number(v.price),
              changePct: Number(v.changePct ?? 0),
            };
          }
        });
        if (Object.keys(nextMap).length > 0) {
          setLiveQuotes((prev) => ({ ...prev, ...nextMap }));
        }
      } catch {
        // ignore transient errors
      }
    };
    fetchQuotes();
    const timer = setInterval(fetchQuotes, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [selectedTheme?.id]);

  const getLivePrice = (st: CatalystStockItem) => {
    const cleanTk = String(st.ticker || "").replace("KRX:", "").trim();
    return liveQuotes[cleanTk]?.price ?? st.price ?? 0;
  };

  const getLiveChangePct = (st: CatalystStockItem): number | null => {
    const cleanTk = String(st.ticker || "").replace("KRX:", "").trim();
    if (liveQuotes[cleanTk] !== undefined) {
      return liveQuotes[cleanTk].changePct;
    }
    return st.change_pct !== undefined && st.change_pct !== null ? Number(st.change_pct) : null;
  };

  const sortedCoreStocks = useMemo(() => {
    const list = [...(selectedTheme?.core_stocks || [])];
    if (coreSortBy === "CHANGE_PCT") {
      return list.sort((a, b) => (getLiveChangePct(b) ?? -999) - (getLiveChangePct(a) ?? -999));
    }
    return list;
  }, [selectedTheme, coreSortBy, liveQuotes]);

  const displayedEvents = useMemo(() => {
    const base = onlySelectedThemeEvents && selectedTheme
      ? selectedTheme.events || []
      : data?.recent_events || [];
    if (eventFilter === "ALL") return base;
    return base.filter((e) => e.source_type === eventFilter);
  }, [data, selectedTheme, eventFilter, onlySelectedThemeEvents]);

  const scoreBadgeClass = (score: number) => {
    if (score >= 75) return "bg-rose-500/25 text-rose-200 border-rose-500/60";
    if (score >= 62) return "bg-amber-500/25 text-amber-200 border-amber-500/60";
    if (score <= 40) return "bg-sky-500/25 text-sky-200 border-sky-500/60";
    return "bg-slate-700/60 text-slate-200 border-slate-600";
  };

  const pctColor = (v: number) =>
    v > 0 ? "text-rose-400" : v < 0 ? "text-sky-400" : "text-slate-300";

  const handleJumpStock = (ticker: string) => {
    if (!ticker) return;
    if (onSelectStock) {
      onSelectStock(ticker);
    }
  };

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 p-3 md:p-5 space-y-4">
      {/* 상단 헤더 & 액션 바 */}
      <div className="bg-gradient-to-r from-[#111827] via-[#151c2f] to-[#111827] border border-indigo-500/30 rounded-2xl p-4 shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-amber-500/20 border border-amber-400/50 text-amber-300">
                REAL-TIME CATALYST ENGINE
              </span>
              <h1 className="text-lg md:text-xl font-black text-white tracking-tight">
                ⚡ 실시간 뉴스·리포트·밸류체인 모멘텀 & 테마 ETF 레이더
              </h1>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              OpenDART 대형계약·M&A 공시 + 증권사 리포트 + 스팟뉴스를 시간감쇠·확정성(체결/MOU/가능성)·방향성(+수혜/-역풍)으로 점수화하여 16대 밸류체인 종목(종목필터링·종목조회)과 KRX 테마 ETF에 실시간 반영합니다.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setShowManualModal(true)}
              className="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-amber-950/80 hover:bg-amber-900/90 text-amber-200 border border-amber-400/60 shadow-lg flex items-center gap-1.5 cursor-pointer transition"
              title="테마·종목 뉴스 모멘텀 점수가 어떤 공식과 가중치로 계산되는지 상세 설명서를 확인합니다"
            >
              <span>📘 스코어링 근거·가중치 설명서</span>
            </button>
            <button
              onClick={() => loadRadar(true)}
              disabled={refreshing || cleaning}
              className="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white border border-indigo-400/60 shadow-lg flex items-center gap-1.5 transition"
            >
              <span>{refreshing ? "⏳ 재스캔 중..." : "⚡ 뉴스·리포트·ETF 즉시 재스캔"}</span>
            </button>
            <button
              onClick={handleCleanupDelisted}
              disabled={cleaning || refreshing}
              className="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-rose-950/70 hover:bg-rose-900/80 disabled:opacity-50 text-rose-200 border border-rose-500/50 flex items-center gap-1.5 transition"
            >
              <span>{cleaning ? "🧹 정리 중..." : "🧹 상장폐지·스팩 DB 정리"}</span>
            </button>
          </div>
        </div>

        {/* 지표 요약 스트립 */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 mt-3.5 pt-3 border-t border-slate-800/80">
          <div className="bg-[#0d1220] border border-slate-800 rounded-xl px-3 py-2">
            <div className="text-[10px] text-slate-400">최근 동기화 (KST)</div>
            <div className="text-xs font-bold text-emerald-300 font-mono truncate mt-0.5">
              {data?.updated_at_kst || (loading ? "로딩중..." : "-")}
            </div>
          </div>
          <div className="bg-[#0d1220] border border-slate-800 rounded-xl px-3 py-2">
            <div className="text-[10px] text-slate-400">🏛️ OpenDART 공시</div>
            <div className="text-sm font-black text-amber-300 font-mono">
              {data?.dart_events_count ?? 0}건
            </div>
          </div>
          <div className="bg-[#0d1220] border border-slate-800 rounded-xl px-3 py-2">
            <div className="text-[10px] text-slate-400">📑 증권사 리포트</div>
            <div className="text-sm font-black text-indigo-300 font-mono">
              {data?.report_events_count ?? 0}건
            </div>
          </div>
          <div className="bg-[#0d1220] border border-slate-800 rounded-xl px-3 py-2">
            <div className="text-[10px] text-slate-400">⚡ 실시간 스팟뉴스</div>
            <div className="text-sm font-black text-sky-300 font-mono">
              {data?.news_events_count ?? 0}건
            </div>
          </div>
          <div className="bg-[#0d1220] border border-slate-800 rounded-xl px-3 py-2">
            <div className="text-[10px] text-slate-400">🎯 모멘텀 산출 종목</div>
            <div className="text-sm font-black text-rose-300 font-mono">
              {data?.scored_stocks_count ?? 0}종목
            </div>
          </div>
          <div className="bg-[#0d1220] border border-slate-800 rounded-xl px-3 py-2">
            <div className="text-[10px] text-slate-400">✅ 활성 상장사 유니버스</div>
            <div className="text-sm font-black text-emerald-300 font-mono">
              {(data?.active_universe_count ?? 0).toLocaleString()}사
            </div>
          </div>
        </div>

        {statusMsg && (
          <div className="mt-2.5 px-3 py-2 rounded-xl bg-indigo-950/60 border border-indigo-500/40 text-xs text-indigo-200 font-semibold">
            {statusMsg}
          </div>
        )}

        {/* 상단 서브탭: 실시간 테마·ETF 레이더 vs 모멘텀 TOP × 5/20MA 갭-홀드 운용전략 */}
        <div className="flex flex-wrap items-center gap-2 mt-3.5 pt-3 border-t border-slate-800/80">
          <button
            type="button"
            onClick={() => setActiveSubView("RADAR")}
            className={`px-4 py-2 rounded-xl text-xs font-black border cursor-pointer transition ${
              activeSubView === "RADAR"
                ? "bg-indigo-600 text-white border-indigo-400 shadow-lg"
                : "bg-[#0b101d] text-slate-300 border-slate-700 hover:text-white"
            }`}
          >
            📡 실시간 16대 테마 · 밸류체인 · 테마 ETF 레이더
          </button>
          <button
            type="button"
            onClick={() => setActiveSubView("STRATEGY")}
            className={`px-4 py-2 rounded-xl text-xs font-black border cursor-pointer transition flex items-center gap-1.5 ${
              activeSubView === "STRATEGY"
                ? "bg-emerald-600 text-white border-emerald-300 shadow-lg"
                : "bg-emerald-950/40 text-emerald-300 border-emerald-500/50 hover:bg-emerald-900/50"
            }`}
          >
            <span>🎯 모멘텀 TOP × 5/20MA 갭-홀드 실전 운용전략 (홀드·파격교체 보드)</span>
          </button>
        </div>
      </div>

      {activeSubView === "STRATEGY" ? (
        <CatalystPortfolioPanel onSelectStock={onSelectStock} />
      ) : loading && !data ? (
        <div className="bg-[#111827] border border-slate-800 rounded-2xl p-12 text-center">
          <div className="text-2xl animate-pulse mb-2">⚡</div>
          <div className="text-sm font-bold text-slate-200">
            16대 밸류체인 테마 · OpenDART 공시 · 증권사 리포트 · KRX 테마 ETF 데이터를 집계하고 있습니다...
          </div>
          <div className="text-xs text-slate-400 mt-1">최초 스캔 시 5~10초 정도 소요될 수 있습니다.</div>
        </div>
      ) : (
        <>
          {/* 1. 16대 밸류체인 테마 촉매 히트보드 */}
          <div className="bg-[#101624] border border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm md:text-base font-black text-white">
                  🔥 16대 밸류체인 촉매 모멘텀 히트보드
                </h2>
                <span className="text-[11px] text-slate-400">
                  테마 카드를 클릭하면 하단 밸류체인 수혜/피해주와 연동 ETF가 즉시 전환됩니다
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {CATEGORY_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setCategoryFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                      categoryFilter === tab.id
                        ? "bg-indigo-600 border-indigo-400 text-white"
                        : "bg-[#0b101b] border-slate-700 text-slate-300 hover:border-slate-500"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {filteredThemes.map((th) => {
                const isSel = selectedTheme?.id === th.id;
                return (
                  <button
                    key={th.id}
                    onClick={() => setSelectedThemeId(th.id)}
                    className={`text-left rounded-xl p-3 border transition-all ${
                      isSel
                        ? "bg-indigo-950/60 border-indigo-400 ring-1 ring-indigo-400/60 shadow-lg shadow-indigo-950/50"
                        : "bg-[#0b101b] border-slate-800 hover:border-slate-600 hover:bg-[#0f1626]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-base">{th.icon}</span>
                        <span className="text-xs font-extrabold text-white truncate">{th.name}</span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-black font-mono border flex-shrink-0 ${scoreBadgeClass(
                          th.momentum_score
                        )}`}
                      >
                        {th.momentum_score.toFixed(1)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] mt-2 font-mono">
                      <span className="text-slate-400">
                        ETF 평균{" "}
                        <strong className={pctColor(th.etf_avg_change_pct)}>
                          {th.etf_avg_change_pct >= 0 ? "+" : ""}
                          {th.etf_avg_change_pct.toFixed(2)}%
                        </strong>
                      </span>
                      <span className="text-slate-400">
                        이벤트 <strong className="text-slate-200">{th.event_count}</strong>
                        {th.dart_count > 0 && <span className="text-amber-300 ml-1">공시{th.dart_count}</span>}
                        {th.report_count > 0 && <span className="text-indigo-300 ml-1">리폿{th.report_count}</span>}
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-400 mt-1.5 line-clamp-1">
                      {th.headline}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. 중앙 2단: (좌) 선택 테마 밸류체인 전파 트리 | (우) 스팟뉴스 테마 ETF 실시간 관찰 보드 */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* 좌측 7칸: 선택 테마 밸류체인 종목 트리 */}
            <div className="xl:col-span-7 bg-[#101624] border border-slate-800 rounded-2xl p-4 space-y-3">
              {selectedTheme ? (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-800 pb-2.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xl">{selectedTheme.icon}</span>
                      <div>
                        <h3 className="text-sm md:text-base font-black text-white">
                          {selectedTheme.name} — 밸류체인 수혜/피해 전파 맵
                        </h3>
                        <p className="text-[11px] text-slate-400">
                          종목을 클릭하면 <strong className="text-indigo-300">종목조회(Search)</strong> 화면으로 이동해 상세 재무·차트·모멘텀 근거를 확인할 수 있습니다.
                        </p>
                      </div>
                    </div>
                    <span
                      className={`px-3 py-1 rounded-lg text-xs font-black font-mono border self-start sm:self-center ${scoreBadgeClass(
                        selectedTheme.momentum_score
                      )}`}
                    >
                      테마 모멘텀 {selectedTheme.momentum_score.toFixed(1)}점
                    </span>
                  </div>

                  {/* 핵심 대표주 */}
                  <div>
                    <div className="text-xs font-extrabold text-emerald-300 mb-1.5 flex items-center gap-1.5">
                      <span>🎯 핵심 대표주 ({selectedTheme.core_stocks.length})</span>
                      <span className="text-[10px] text-slate-400 font-normal">직접 뉴스·공시 + 밸류체인 1차 수혜</span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="text-[10px] text-slate-400 border-b border-slate-800 bg-[#0b101b] select-none">
                            <th className="py-1.5 px-2 text-left">종목명(코드)</th>
                            <th className="py-1.5 px-2 text-right">현재가</th>
                            <th
                              onClick={() => setCoreSortBy(coreSortBy === "CHANGE_PCT" ? "MOMENTUM" : "CHANGE_PCT")}
                              title="클릭하여 전일대비 등락률 높은 순 / 모멘텀 순 전환"
                              className="py-1.5 px-2 text-right cursor-pointer hover:text-white transition"
                            >
                              전일대비 {coreSortBy === "CHANGE_PCT" ? "▼" : "⇅"}
                            </th>
                            <th className="py-1.5 px-2 text-right">ROE / PBR</th>
                            <th className="py-1.5 px-2 text-right">외국인20D</th>
                            <th
                              onClick={() => setCoreSortBy("MOMENTUM")}
                              title="클릭하여 모멘텀 지수 높은 순 정렬"
                              className="py-1.5 px-2 text-center cursor-pointer hover:text-white transition"
                            >
                              ⚡모멘텀 {coreSortBy === "MOMENTUM" ? "▼" : "⇅"}
                            </th>
                            <th className="py-1.5 px-2 text-left">최신 촉매 근거</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sortedCoreStocks.map((st) => {
                            const liveP = getLivePrice(st);
                            const chgPct = getLiveChangePct(st);
                            return (
                              <tr
                                key={st.ticker}
                                onClick={() => handleJumpStock(st.ticker)}
                                className="border-b border-slate-800/60 hover:bg-indigo-950/40 cursor-pointer transition"
                              >
                                <td className="py-2 px-2">
                                  <div className="font-bold text-white">{st.name}</div>
                                  <div className="text-[10px] text-slate-400 font-mono">
                                    {st.ticker} · {st.sector}
                                  </div>
                                </td>
                                <td className="py-2 px-2 text-right font-mono text-slate-200 whitespace-nowrap">
                                  {liveP.toLocaleString()}원
                                </td>
                                <td
                                  className={`py-2 px-2 text-right font-mono font-extrabold whitespace-nowrap ${
                                    chgPct === null ? "text-slate-500" : pctColor(chgPct)
                                  }`}
                                >
                                  {chgPct === null
                                    ? "-"
                                    : `${chgPct > 0 ? "+" : ""}${chgPct.toFixed(2)}%`}
                                </td>
                                <td className="py-2 px-2 text-right font-mono text-[11px] whitespace-nowrap">
                                  <span className="text-emerald-300">{(st.roe ?? 0).toFixed(1)}%</span>
                                  <span className="text-slate-500"> / </span>
                                  <span className="text-sky-300">{(st.pbr ?? 0).toFixed(2)}x</span>
                                </td>
                                <td
                                  className={`py-2 px-2 text-right font-mono whitespace-nowrap ${pctColor(st.foreign_20d ?? 0)}`}
                                >
                                  {(st.foreign_20d ?? 0) >= 0 ? "+" : ""}
                                  {(st.foreign_20d ?? 0).toFixed(2)}%
                                </td>
                                <td className="py-2 px-2 text-center">
                                  <span
                                    className={`px-2 py-0.5 rounded font-mono font-black text-[11px] border ${scoreBadgeClass(
                                      st.momentum_score ?? 50
                                    )}`}
                                  >
                                    {(st.momentum_score ?? 50).toFixed(1)}
                                  </span>
                                </td>
                                <td className="py-2 px-2 text-[11px] text-slate-300 max-w-[200px] truncate">
                                  {st.top_catalyst || "-"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* 1·2차 부품·소재 전파주 */}
                  {selectedTheme.related_stocks.length > 0 && (
                    <div>
                      <div className="text-xs font-extrabold text-amber-300 mb-1.5 flex items-center gap-1.5">
                        <span>🔧 1·2차 부품·소재·연관 밸류체인 ({selectedTheme.related_stocks.length})</span>
                        <span className="text-[10px] text-slate-400 font-normal">대표주 이벤트 발생 시 동반 모멘텀 전파</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {selectedTheme.related_stocks.slice(0, 10).map((st) => {
                          const liveP = getLivePrice(st);
                          const chgPct = getLiveChangePct(st);
                          return (
                            <button
                              key={st.ticker}
                              onClick={() => handleJumpStock(st.ticker)}
                              className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#0b101b] border border-slate-800 hover:border-amber-500/50 hover:bg-amber-950/20 text-left transition"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-slate-100 truncate">
                                  {st.name}{" "}
                                  <span className="text-[10px] font-mono text-slate-400">{st.ticker}</span>
                                </div>
                                <div className="text-[10px] text-slate-400 truncate font-mono">
                                  {liveP.toLocaleString()}원{" "}
                                  {chgPct !== null && (
                                    <span className={`font-extrabold ${pctColor(chgPct)}`}>
                                      ({chgPct > 0 ? "+" : ""}
                                      {chgPct.toFixed(2)}%)
                                    </span>
                                  )}{" "}
                                  · ROE {(st.roe ?? 0).toFixed(1)}% · PBR {(st.pbr ?? 0).toFixed(2)}x
                                </div>
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded font-mono font-black text-[11px] border flex-shrink-0 ${scoreBadgeClass(
                                  st.momentum_score ?? 50
                                )}`}
                              >
                                {(st.momentum_score ?? 50).toFixed(1)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 역풍/피해주 (유가급등→항공/화학 등) */}
                  {selectedTheme.bearish_stocks.length > 0 && (
                    <div className="bg-sky-950/25 border border-sky-500/35 rounded-xl p-3">
                      <div className="text-xs font-extrabold text-sky-300 mb-1.5">
                        ⚠️ 역풍 / 원가부담 피해주 ({selectedTheme.bearish_stocks.length}) — 유가·원자재 급등 시 마진 압박 주의
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                        {selectedTheme.bearish_stocks.map((st) => {
                          const liveP = getLivePrice(st);
                          const chgPct = getLiveChangePct(st);
                          return (
                            <button
                              key={st.ticker}
                              onClick={() => handleJumpStock(st.ticker)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#0a1220] border border-sky-700/40 hover:border-sky-400 text-left transition"
                            >
                              <div className="text-xs font-bold text-sky-100 truncate">{st.name}</div>
                              <div className="flex items-center justify-between text-[10px] font-mono mt-0.5 gap-1">
                                <span className="text-slate-400 truncate">
                                  {liveP.toLocaleString()}원{" "}
                                  {chgPct !== null && (
                                    <span className={`font-extrabold ${pctColor(chgPct)}`}>
                                      {chgPct > 0 ? "+" : ""}
                                      {chgPct.toFixed(1)}%
                                    </span>
                                  )}
                                </span>
                                <span className="text-sky-300 font-black flex-shrink-0">
                                  {(st.momentum_score ?? 50).toFixed(1)}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="text-xs text-slate-400 py-8 text-center">선택된 테마가 없습니다.</div>
              )}
            </div>

            {/* 우측 5칸: 스팟뉴스 테마 ETF 실시간 관찰 보드 */}
            <div className="xl:col-span-5 bg-[#101624] border border-slate-800 rounded-2xl p-4 flex flex-col space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                <div>
                  <h3 className="text-sm md:text-base font-black text-white">
                    📡 스팟뉴스 테마 ETF 실시간 관찰 보드
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    뉴스·테마 촉매에 즉각 반응하는 KRX 상장 테마 ETF 실시간 시세·거래대금
                  </p>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    onClick={() => setEtfTab("ALL_SPOT")}
                    className={`px-2 py-1 rounded-lg text-[11px] font-bold border ${
                      etfTab === "ALL_SPOT"
                        ? "bg-amber-600 border-amber-400 text-white"
                        : "bg-[#0b101b] border-slate-700 text-slate-300"
                    }`}
                  >
                    전체 테마 ETF
                  </button>
                  <button
                    onClick={() => setEtfTab("THEME")}
                    className={`px-2 py-1 rounded-lg text-[11px] font-bold border ${
                      etfTab === "THEME"
                        ? "bg-indigo-600 border-indigo-400 text-white"
                        : "bg-[#0b101b] border-slate-700 text-slate-300"
                    }`}
                  >
                    선택 테마만
                  </button>
                </div>
              </div>

              {/* 선택 테마 대표 ETF 하이라이트 */}
              {selectedTheme && selectedTheme.etfs.length > 0 && (
                <div className="bg-indigo-950/30 border border-indigo-500/35 rounded-xl p-2.5">
                  <div className="text-[11px] font-extrabold text-indigo-200 mb-1.5 flex items-center justify-between">
                    <span>
                      {selectedTheme.icon} {selectedTheme.name} 핵심 테마 ETF
                    </span>
                    <span className={`font-mono ${pctColor(selectedTheme.etf_avg_change_pct)}`}>
                      평균 {selectedTheme.etf_avg_change_pct >= 0 ? "+" : ""}
                      {selectedTheme.etf_avg_change_pct.toFixed(2)}%
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {selectedTheme.etfs.map((ef) => (
                      <a
                        key={ef.code}
                        href={`https://finance.naver.com/item/main.naver?code=${ef.code}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#0b101b] border border-slate-800 hover:border-indigo-400 transition"
                      >
                        <div className="min-w-0 pr-1">
                          <div className="text-[11px] font-bold text-white truncate">{ef.name}</div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            {ef.code} · 대금 {ef.trading_value_eok.toLocaleString()}억
                          </div>
                        </div>
                        <div className="text-right font-mono flex-shrink-0">
                          <div className="text-[11px] font-bold text-slate-200">
                            {ef.price.toLocaleString()}원
                          </div>
                          <div className={`text-[11px] font-black ${pctColor(ef.change_pct)}`}>
                            {ef.change_pct >= 0 ? "+" : ""}
                            {ef.change_pct.toFixed(2)}%
                          </div>
                        </div>
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {/* 전체 스팟뉴스 테마 ETF 실시간 순위 리스트 */}
              <div className="flex-1 overflow-y-auto max-h-[430px] pr-1">
                <table className="w-full text-xs border-collapse">
                  <thead className="sticky top-0 bg-[#0b101b] z-10">
                    <tr className="text-[10px] text-slate-400 border-b border-slate-800">
                      <th className="py-1.5 px-2 text-left">ETF 종목명 / 테마</th>
                      <th className="py-1.5 px-2 text-right">현재가</th>
                      <th className="py-1.5 px-2 text-right">등락률</th>
                      <th className="py-1.5 px-2 text-right">거래대금</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(etfTab === "THEME" && selectedTheme
                      ? selectedTheme.etfs
                      : data?.spot_theme_etfs || []
                    ).map((ef) => (
                      <tr
                        key={`${ef.code}-${ef.theme_id || ""}`}
                        onClick={() => {
                          if (ef.theme_id) setSelectedThemeId(ef.theme_id);
                        }}
                        className="border-b border-slate-800/60 hover:bg-slate-800/40 cursor-pointer transition"
                      >
                        <td className="py-1.5 px-2">
                          <div className="flex items-center gap-1.5">
                            <a
                              href={`https://finance.naver.com/item/main.naver?code=${ef.code}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="font-bold text-slate-100 hover:text-indigo-300 truncate max-w-[185px]"
                            >
                              {ef.name}
                            </a>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            <span className="font-mono">{ef.code}</span>
                            {ef.theme_name && (
                              <span className="ml-1.5 text-amber-300/90">
                                {ef.theme_icon} {ef.theme_name}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-1.5 px-2 text-right font-mono text-slate-200">
                          {ef.price.toLocaleString()}
                        </td>
                        <td
                          className={`py-1.5 px-2 text-right font-mono font-black ${pctColor(
                            ef.change_pct
                          )}`}
                        >
                          {ef.change_pct >= 0 ? "+" : ""}
                          {ef.change_pct.toFixed(2)}%
                        </td>
                        <td className="py-1.5 px-2 text-right font-mono text-[11px] text-slate-300">
                          {ef.trading_value_eok >= 1
                            ? `${Math.round(ef.trading_value_eok).toLocaleString()}억`
                            : `${ef.trading_value_eok.toFixed(1)}억`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* 3. 전 종목 모멘텀 급등 TOP 수혜주 & 역풍 주의주 */}
          {((data?.top_bullish_stocks && data.top_bullish_stocks.length > 0) ||
            (data?.top_bearish_stocks && data.top_bearish_stocks.length > 0)) && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-8 bg-[#101624] border border-slate-800 rounded-2xl p-4">
                <div className="flex items-center justify-between mb-2.5">
                  <h3 className="text-sm font-black text-rose-300">
                    🚀 실시간 뉴스·리포트 모멘텀 TOP 수혜 종목 (종목필터링 자동 반영)
                  </h3>
                  <span className="text-[11px] text-slate-400">클릭 시 종목조회 이동</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  {(data?.top_bullish_stocks || []).slice(0, 12).map((st, idx) => (
                    <button
                      key={st.ticker}
                      onClick={() => handleJumpStock(st.ticker)}
                      className="p-2.5 rounded-xl bg-[#0b101b] border border-slate-800 hover:border-rose-500/60 hover:bg-rose-950/15 text-left transition"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <div className="text-xs font-extrabold text-white truncate">
                          <span className="text-amber-400 font-mono mr-1">#{idx + 1}</span>
                          {st.name}
                        </div>
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/50 text-rose-200 font-mono font-black text-[11px]">
                          {(st.score ?? 50).toFixed(1)}
                        </span>
                      </div>
                      <div className="text-[10px] text-amber-300/90 mt-1 truncate">
                        {(st.themes || []).join(" · ") || st.sector}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5 truncate">
                        {st.summary}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-4 bg-[#101624] border border-slate-800 rounded-2xl p-4">
                <h3 className="text-sm font-black text-sky-300 mb-2.5">
                  ⚠️ 역풍·악재 리스크 주의 종목
                </h3>
                {(data?.top_bearish_stocks || []).length === 0 ? (
                  <div className="text-xs text-slate-500 py-6 text-center">
                    현재 감지된 강한 역풍/악재 종목이 없습니다.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {(data?.top_bearish_stocks || []).slice(0, 8).map((st) => (
                      <button
                        key={st.ticker}
                        onClick={() => handleJumpStock(st.ticker)}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-sky-950/20 border border-sky-700/40 hover:border-sky-400 text-left transition"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-sky-100 truncate">
                            {st.name}{" "}
                            <span className="text-[10px] font-mono text-slate-400">{st.ticker}</span>
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">{st.summary}</div>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-sky-500/20 border border-sky-500/50 text-sky-200 font-mono font-black text-[11px] flex-shrink-0">
                          {(st.score ?? 50).toFixed(1)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 4. 하단: 실시간 중요도순 스팟뉴스 · 증권사 리포트 · OpenDART 대형계약/M&A 피드 */}
          <div className="bg-[#101624] border border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 border-b border-slate-800 pb-2.5">
              <div>
                <h3 className="text-sm md:text-base font-black text-white">
                  📰 실시간 중요도순 스팟뉴스 · 증권사 리포트 · OpenDART 대형계약/M&A 피드
                </h3>
                <p className="text-[11px] text-slate-400">
                  확정성(체결·확정 1.0x / 우선협상·MOU 0.78x / 가능성 0.58x)과 시간감쇠 가중치가 적용된 실시간 이벤트
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: "ALL", label: "전체" },
                    { id: "DART", label: "🏛️ DART 공시" },
                    { id: "REPORT", label: "📑 증권사 리포트" },
                    { id: "NEWS", label: "⚡ 스팟뉴스" },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setEventFilter(f.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                      eventFilter === f.id
                        ? "bg-indigo-600 border-indigo-400 text-white"
                        : "bg-[#0b101b] border-slate-700 text-slate-300"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
                <button
                  onClick={() => setOnlySelectedThemeEvents((v) => !v)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                    onlySelectedThemeEvents
                      ? "bg-amber-600 border-amber-400 text-white"
                      : "bg-[#0b101b] border-slate-700 text-slate-300"
                  }`}
                >
                  {onlySelectedThemeEvents
                    ? `📌 ${selectedTheme?.name || "선택 테마"}만`
                    : "🌐 전 테마 피드"}
                </button>
              </div>
            </div>

            <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
              {displayedEvents.length === 0 ? (
                <div className="text-xs text-slate-400 py-8 text-center">
                  선택한 필터 조건에 해당하는 최근 이벤트가 없습니다.
                </div>
              ) : (
                displayedEvents.slice(0, 50).map((ev, idx) => (
                  <div
                    key={`${ev.title}-${idx}`}
                    className="p-3 rounded-xl bg-[#0b101b] border border-slate-800 hover:border-slate-600 transition"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-black border ${
                            ev.source_type === "DART"
                              ? "bg-amber-500/20 border-amber-400/50 text-amber-200"
                              : ev.source_type === "REPORT"
                              ? "bg-indigo-500/20 border-indigo-400/50 text-indigo-200"
                              : "bg-sky-500/20 border-sky-400/50 text-sky-200"
                          }`}
                        >
                          {ev.source_label}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            ev.stage_label === "체결·확정"
                              ? "bg-emerald-900/60 text-emerald-200"
                              : ev.stage_label === "우선협상·MOU"
                              ? "bg-amber-900/50 text-amber-200"
                              : "bg-slate-800 text-slate-300"
                          }`}
                        >
                          {ev.stage_label}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                            ev.polarity >= 0
                              ? "bg-rose-950/70 text-rose-300"
                              : "bg-sky-950/70 text-sky-300"
                          }`}
                        >
                          {ev.polarity >= 0 ? "▲ 수혜" : "▼ 역풍"} ({ev.signed_impact >= 0 ? "+" : ""}
                          {ev.signed_impact.toFixed(1)})
                        </span>
                        {ev.is_oil_spike_headwind && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-900/60 text-sky-200">
                            🛢️ 유가급등 역풍전파
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-slate-400 font-mono">{ev.published_at}</span>
                    </div>

                    <a
                      href={ev.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block text-xs md:text-sm font-bold text-slate-100 hover:text-indigo-300 mt-1.5 leading-snug"
                    >
                      {ev.title} ↗
                    </a>

                    {ev.mentioned_tickers && ev.mentioned_tickers.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap mt-2">
                        <span className="text-[10px] text-slate-500">직접 언급 종목:</span>
                        {ev.mentioned_tickers.map((tk, i) => (
                          <button
                            key={tk}
                            onClick={() => handleJumpStock(tk)}
                            className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-950/70 border border-indigo-500/40 text-indigo-200 hover:bg-indigo-800/70 transition"
                          >
                            {ev.mentioned_names?.[i] || tk} ({tk})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}

      {/* 📘 테마뉴스 · 밸류체인 모멘텀 스코어링 근거 및 가중치 설명서 모달 */}
      {showManualModal && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
          onClick={() => setShowManualModal(false)}
        >
          <div
            className="bg-[#0d121f] border border-amber-500/60 rounded-2xl shadow-2xl max-w-5xl w-full max-h-[88vh] overflow-y-auto p-5 sm:p-6 space-y-5 text-xs text-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* 헤더 */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-300 text-[10px] font-black">
                    CATALYST SCORING MANUAL
                  </span>
                  <h2 className="text-base sm:text-lg font-black text-white">
                    📘 테마뉴스 · 증권사 리포트 · 밸류체인 모멘텀 스코어링 설명서
                  </h2>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  16대 밸류체인 테마 카드 점수(5~99점)와 개별 종목 모멘텀 지수(0~100점, 중립 50점)가 산출되는 실제 엔진 수식·가중치·전파 규칙입니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs cursor-pointer flex-shrink-0"
              >
                ✕ 닫기
              </button>
            </div>

            {/* 1. 개별 이벤트 중요도 산출 공식 */}
            <div className="bg-slate-900/90 border border-indigo-500/40 rounded-xl p-4 space-y-2">
              <div className="text-sm font-black text-indigo-300">
                1. 개별 뉴스 · 리포트 · 공시 이벤트 영향도 산출 공식
              </div>
              <div className="font-mono text-[11px] sm:text-xs bg-black/60 border border-slate-800 rounded-lg p-3 text-amber-200 leading-relaxed">
                <div>
                  <strong>이벤트 중요도 (Impact)</strong> = 26.0 × 출처등급(tier) × 확정성(stage) × 시간감쇠(decay) × 키워드강도(1.15 또는 1.0)
                </div>
                <div className="mt-1 text-emerald-300">
                  <strong>부호 반영 점수 (Signed Impact)</strong> = 이벤트 중요도 × 방향성(+1 수혜 / -1 역풍)
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-1">
                <div className="bg-[#0a0f1c] border border-slate-800 rounded-lg p-2.5 space-y-1">
                  <div className="font-extrabold text-amber-300">① 출처 등급 가중치 (tier)</div>
                  <div className="space-y-0.5 text-[11px] font-mono">
                    <div className="flex justify-between"><span>🏛️ OpenDART 공식공시</span><strong className="text-amber-300">1.50×</strong></div>
                    <div className="flex justify-between"><span>📑 증권사 리포트</span><strong className="text-indigo-300">1.30×</strong></div>
                    <div className="flex justify-between"><span>📰 네이버 금융 주요뉴스</span><strong className="text-emerald-300">1.15×</strong></div>
                    <div className="flex justify-between"><span>⚡ 테마 스팟뉴스 (7일)</span><strong className="text-sky-300">1.05×</strong></div>
                  </div>
                </div>
                <div className="bg-[#0a0f1c] border border-slate-800 rounded-lg p-2.5 space-y-1">
                  <div className="font-extrabold text-emerald-300">② 확정성 단계 가중치 (stage)</div>
                  <div className="space-y-0.5 text-[11px] font-mono">
                    <div className="flex justify-between"><span>✅ 체결·확정·공시·승인</span><strong className="text-emerald-300">1.00×</strong></div>
                    <div className="flex justify-between"><span>🤝 우선협상·MOU·선정</span><strong className="text-amber-300">0.78×</strong></div>
                    <div className="flex justify-between"><span>💡 가능성·기대감·추진</span><strong className="text-slate-300">0.58×</strong></div>
                  </div>
                  <div className="text-[10px] text-slate-400 pt-0.5">
                    * OpenDART 공시는 자동 확정(1.00×) 적용
                  </div>
                </div>
                <div className="bg-[#0a0f1c] border border-slate-800 rounded-lg p-2.5 space-y-1">
                  <div className="font-extrabold text-sky-300">③ 시간 감쇠 (Time-Decay)</div>
                  <div className="font-mono text-[11px] text-sky-200">
                    decay = exp(-0.0065 × 경과시간)
                  </div>
                  <div className="space-y-0.5 text-[10px] text-slate-300 font-mono">
                    <div>• 방금 발생 (0h): <strong>100%</strong> · 24시간 후: <strong>85.6%</strong></div>
                    <div>• 72시간(3일) 후: <strong>62.6%</strong> · 반감기: <strong>약 4.4일</strong></div>
                    <div>• 7일(168h) 후: <strong>33.6%</strong> (최대 15일 클리핑)</div>
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-slate-400">
                • <strong>방향성(+1/-1)</strong>: <span className="text-sky-300 font-bold">자기주식처분결정·유상증자·전환사채(CB)·교환사채(EB)·신주인수권부사채(BW)·감자·영업양도·계약해지·목표가 하향·최저가</span> 등은 무조건 <span className="text-sky-300 font-bold">-1(역풍/악재)</span>로 확정 판정합니다. 일반 기사는 부정 키워드(급락·하락·한파·약세·차익실현·적자·어닝쇼크 등)가 긍정 키워드(수주·체결·목표가 상향·호실적·자기주식취득·자사주 소각 등) 이상이면 <span className="text-sky-300 font-bold">-1</span>, 그 외 <span className="text-rose-300 font-bold">+1</span>. 핵심 키워드 2개 이상 동시 출현 시 강도 보정 <strong>1.15×</strong>.
              </div>
            </div>

            {/* 2. 16대 테마 카드 모멘텀 점수 산출식 */}
            <div className="bg-slate-900/90 border border-rose-500/35 rounded-xl p-4 space-y-2">
              <div className="text-sm font-black text-rose-300">
                2. 16대 밸류체인 테마 카드 점수 산출 공식 (5.0 ~ 99.0점)
              </div>
              <div className="font-mono text-[11px] sm:text-xs bg-black/60 border border-slate-800 rounded-lg p-3 text-rose-200 space-y-1">
                <div>① 뉴스·공시·리포트 강도 = 50.0 + 42.0 × tanh( Σ 상위 15건 부호점수 ÷ 95.0 ) &nbsp; <span className="text-slate-400">[범위 8 ~ 92점]</span></div>
                <div>② 실시간 테마 ETF 반응 = clamp( 해당 테마 대표 ETF 평균 등락률(%) × 1.8 , -10.0 , +10.0 ) &nbsp; <span className="text-slate-400">[±10점]</span></div>
                <div className="text-amber-300"><strong>최종 테마 모멘텀 지수</strong> = clamp( ① + ② , 5.0 , 99.0 )</div>
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                • <strong>쌍곡탄젠트(tanh) 포화 함수</strong>를 적용하여 특정 테마에 단순 중복 기사가 쏟아지더라도 점수가 무한정 폭등하지 않고 90점대 부근에서 완만하게 수렴합니다.<br />
                • 뉴스 호재가 많아도 실제 <strong>연동 KRX 테마 ETF가 하락</strong>하면 최대 <strong>-10점</strong> 감점, 반대로 뉴스와 ETF 수급이 동반 급등하면 최대 <strong>+10점</strong> 가점이 즉시 반영됩니다.
              </p>
            </div>

            {/* 3. 밸류체인 전파 가중치 & 개별 종목 모멘텀 지수 */}
            <div className="bg-slate-900/90 border border-emerald-500/35 rounded-xl p-4 space-y-2.5">
              <div className="text-sm font-black text-emerald-300">
                3. 밸류체인 수혜/역풍 전파 가중치 및 개별 종목 모멘텀 지수 (0 ~ 100점, 중립 50점)
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse border border-slate-800 text-[11px]">
                  <thead>
                    <tr className="bg-[#0a0f1c] text-slate-300">
                      <th className="p-2 border border-slate-800">전파 경로 (역할)</th>
                      <th className="p-2 border border-slate-800 text-center">전파 계수</th>
                      <th className="p-2 border border-slate-800 text-center">영역 상·하한</th>
                      <th className="p-2 border border-slate-800">적용 예시</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    <tr>
                      <td className="p-2 border border-slate-800 font-bold text-rose-300">🎯 직접 언급 종목 (공시·뉴스)</td>
                      <td className="p-2 border border-slate-800 text-center font-mono font-black text-rose-200">1.00×</td>
                      <td className="p-2 border border-slate-800 text-center font-mono">±60.0점</td>
                      <td className="p-2 border border-slate-800 text-slate-300">OpenDART 단일판매·공급계약 공시 기업, 기사 제목에 직접 언급된 상장사</td>
                    </tr>
                    <tr>
                      <td className="p-2 border border-slate-800 font-bold text-indigo-300">📑 직접 언급 종목 (증권사 리포트)</td>
                      <td className="p-2 border border-slate-800 text-center font-mono font-black text-indigo-200">1.00×</td>
                      <td className="p-2 border border-slate-800 text-center font-mono">±45.0점</td>
                      <td className="p-2 border border-slate-800 text-slate-300">증권사 목표가 상향·신규 커버리지 종목 (+종목조회 시 최근 리포트 건당 +3.5, 최대 +15 보강)</td>
                    </tr>
                    <tr>
                      <td className="p-2 border border-slate-800 font-bold text-emerald-300">🔗 소속 테마 핵심 대표주 (Core)</td>
                      <td className="p-2 border border-slate-800 text-center font-mono font-black text-emerald-200">0.45×</td>
                      <td className="p-2 border border-slate-800 text-center font-mono" rowSpan={3}>합산 ±55.0점</td>
                      <td className="p-2 border border-slate-800 text-slate-300">예: 미국 냉각업체 대형 인수 뉴스 → 국내 공조/냉각 핵심 대표주(LG전자·오텍 등) 동반 가점</td>
                    </tr>
                    <tr>
                      <td className="p-2 border border-slate-800 font-bold text-amber-300">🔧 1·2차 부품·소재 관련주 (Related)</td>
                      <td className="p-2 border border-slate-800 text-center font-mono font-black text-amber-200">0.28×</td>
                      <td className="p-2 border border-slate-800 text-slate-300">예: 데이터센터·로봇 뉴스 → 반도체 장비, 액추에이터·감속기·전고체 소재 중소형주 전파</td>
                    </tr>
                    <tr className="bg-sky-950/20">
                      <td className="p-2 border border-slate-800 font-bold text-sky-300">⚠️ 역풍·원가부담 피해주 (Bearish)</td>
                      <td className="p-2 border border-slate-800 text-center font-mono font-black text-sky-300">-0.42×</td>
                      <td className="p-2 border border-slate-800 text-slate-300">예: 국제유가 급등·중동 리스크 발생 → 정유주는 수혜(+), 항공·석유화학주는 역풍 감점(-)</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="font-mono text-[11px] bg-black/60 border border-slate-800 rounded-lg p-2.5 text-emerald-200">
                <div>원점수(Raw, -100~+100) = 100 × tanh( (직접공시·뉴스 + 증권사리포트 + 밸류체인전파) ÷ 68.0 )</div>
                <div className="mt-0.5 text-amber-300"><strong>최종 종목 모멘텀 지수 (0~100)</strong> = 50.0 + ( 원점수 × 0.5 )</div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                <div className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/50 text-rose-200 font-bold">70점 이상: 🔥 강한 수혜</div>
                <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/50 text-amber-200 font-bold">58 ~ 69.9점: 📈 긍정 모멘텀</div>
                <div className="px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-600 text-slate-200 font-bold">42.1 ~ 57.9점: ➖ 중립</div>
                <div className="px-2.5 py-1.5 rounded-lg bg-sky-500/20 border border-sky-500/50 text-sky-200 font-bold">42점 이하: ⚠️ 역풍·주의</div>
              </div>
            </div>

            {/* 4. 타 메뉴 연동 구조 */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <div className="bg-purple-950/30 border border-purple-500/40 rounded-xl p-3 space-y-1">
                <div className="font-extrabold text-purple-300">🧱 종목 필터링 (Tetris) 연동</div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  8대 멀티팩터 스코어링의 6번째 팩터로 자동 반영됩니다 (기본 가중치 <strong>12%</strong>, [⚡ 뉴스·리포트 촉매 집중] 프리셋 시 <strong>26%</strong>). 섹터 항목에서 <strong>T01~T16 테마카드</strong>로 산점도·랭킹 조회 가능.
                </p>
              </div>
              <div className="bg-indigo-950/30 border border-indigo-500/40 rounded-xl p-3 space-y-1">
                <div className="font-extrabold text-indigo-300">🔍 종목조회 (Search) 연동</div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  종목별 종합 모멘텀 지수, 3대 기여도(직접/리포트/밸류체인), 소속 테마, 연동 테마 ETF 실시간 등락률, 최신 증권사 리포트 및 근거 기사 원문 링크를 함께 제공합니다.
                </p>
              </div>
              <div className="bg-amber-950/30 border border-amber-500/40 rounded-xl p-3 space-y-1">
                <div className="font-extrabold text-amber-300">📈 섹터 상대강도 (Sector RS) 연동</div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  <strong>[⚡ 16대 뉴스·테마]</strong> 모드에서 16개 테마의 KOSPI 대비 상대강도(±68%/95%/99% 신뢰구간), 강세·약세 테마 TOP 5, 1개월→1주→당일 랭킹 변화를 동일하게 추적합니다.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1 border-t border-slate-800 text-[11px] text-slate-400">
              <span>자동 갱신 주기: 장중(평일 08~16시) 15분마다 / 비장중 30분마다 백그라운드 스캔 (상단 버튼으로 즉시 재스캔 가능)</span>
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black cursor-pointer"
              >
                확인
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
