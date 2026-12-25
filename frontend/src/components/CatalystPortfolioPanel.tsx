"use client";

import React, { useEffect, useState } from "react";

interface Props {
  onSelectStock?: (ticker: string) => void;
}

export default function CatalystPortfolioPanel({ onSelectStock }: Props) {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [msg, setMsg] = useState<string>("");
  const [showConfig, setShowConfig] = useState<boolean>(false);
  const [cfgDraft, setCfgDraft] = useState<Record<string, any>>({});

  const loadPortfolio = async (forceRefresh = false) => {
    try {
      setLoading(true);
      const res = await fetch(
        `/api/catalyst/portfolio?force_refresh=${forceRefresh ? "true" : "false"}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (json && json.success) {
        setData(json);
        setCfgDraft(json.config || {});
      } else if (json?.error) {
        setMsg(`⚠️ 조회 오류: ${json.error}`);
      }
    } catch (e: any) {
      setMsg(`⚠️ 네트워크 오류: ${e?.message || e}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPortfolio(false);
  }, []);

  const runAction = async (
    mode: string,
    extra: { sell_ticker?: string; buy_ticker?: string; custom_reason?: string } = {}
  ) => {
    try {
      setBusy(true);
      setMsg("⏳ 5/20MA 갭-홀드 시그널 실행 및 원장 기록 중...");
      const res = await fetch("/api/catalyst/portfolio/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, ...extra }),
      });
      const json = await res.json();
      if (json && json.success) {
        setData(json);
        setCfgDraft(json.config || {});
        setMsg(json.execution_message || "✅ 실행이 완료되었습니다.");
      } else {
        setMsg(`⚠️ 실행 오류: ${json?.error || "알 수 없는 오류"}`);
      }
    } catch (e: any) {
      setMsg(`⚠️ 실행 오류: ${e?.message || e}`);
    } finally {
      setBusy(false);
    }
  };

  const saveConfig = async () => {
    try {
      setBusy(true);
      const res = await fetch("/api/catalyst/portfolio/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: cfgDraft }),
      });
      const json = await res.json();
      if (json && json.success) {
        setData(json);
        setCfgDraft(json.config || {});
        setShowConfig(false);
        setMsg(json.execution_message || "✅ 전략 파라미터가 저장되었습니다.");
      } else {
        setMsg(`⚠️ 저장 실패: ${json?.error || ""}`);
      }
    } catch (e: any) {
      setMsg(`⚠️ 저장 오류: ${e?.message || e}`);
    } finally {
      setBusy(false);
    }
  };

  const pctColor = (v: number) =>
    v > 0 ? "text-rose-400" : v < 0 ? "text-sky-400" : "text-slate-300";

  const signalBadgeCls = (code: string) => {
    if (code === "EMERGENCY_EXIT")
      return "bg-rose-600/30 border-rose-400 text-rose-200";
    if (code === "EXIT_TREND_BREAK")
      return "bg-orange-600/30 border-orange-400 text-orange-200";
    if (code === "SWAP_CANDIDATE")
      return "bg-amber-500/25 border-amber-400 text-amber-200";
    if (code === "WATCH_GAP_SHRINK")
      return "bg-yellow-950/70 border-yellow-500/60 text-yellow-200";
    return "bg-emerald-500/20 border-emerald-400/60 text-emerald-200";
  };

  const summary = data?.summary || {};
  const positions: any[] = data?.positions || [];
  const candidates: any[] = data?.candidates || [];
  const actions: any[] = data?.recommended_actions || [];
  const ledger: any[] = data?.ledger || [];
  const cfg = data?.config || {};

  return (
    <div className="space-y-4">
      {/* 1. 운용전략 헤더 & 실행 컨트롤 바 */}
      <div className="bg-gradient-to-r from-[#0f172a] via-[#131d36] to-[#0f172a] border border-emerald-500/40 rounded-2xl p-4 shadow-xl space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 border border-emerald-400/60 text-emerald-300">
                5/20MA GAP-HOLD × BREAKOUT-SWAP
              </span>
              <h2 className="text-base md:text-lg font-black text-white">
                🎯 모멘텀 TOP 수혜 종목 × 5일/20일 이평 갭-홀드 실전 운용 보드
              </h2>
            </div>
            <p className="text-xs text-slate-300 mt-1">
              <strong className="text-emerald-300">5일 MA &gt; 20일 MA 갭(+{cfg.hold_gap_pct ?? 1.0}%↑)</strong>을 유지하면 뉴스 점수 소강에도 <strong>무조건 홀드(잦은 매매 차단)</strong>하며,{" "}
              <strong className="text-amber-300">목표가 분산도 괴리폭 · 최근 30일 수정 모멘텀(±10점 보정)</strong>을 최종 전략 점수에 자동 반영하여{" "}
              <strong className="text-rose-300">갭 이탈(+{cfg.exit_gap_pct ?? 0.5}%↓) · 긴급악재 · 파격 급부상(≥{cfg.breakout_min_score ?? 88}점 &amp; 격차 +{cfg.breakout_score_gap ?? 22}점↑)</strong> 시에만 대체합니다.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {positions.length === 0 ? (
              <button
                type="button"
                disabled={busy || loading}
                onClick={() => runAction("INIT_TOP5")}
                className="px-3.5 py-2 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white border border-emerald-300/60 shadow-lg cursor-pointer transition"
              >
                🚀 모멘텀 TOP {cfg.max_slots ?? 5} 초기 포트폴리오 시작
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || loading || actions.length === 0}
                onClick={() => runAction("AUTO_RECOMMENDED")}
                className={`px-3.5 py-2 rounded-xl text-xs font-black border shadow-lg cursor-pointer transition ${
                  actions.length > 0
                    ? "bg-amber-500 hover:bg-amber-400 text-slate-950 border-yellow-200"
                    : "bg-slate-800 text-slate-400 border-slate-700 cursor-not-allowed"
                }`}
              >
                ⚡ 권고 시그널 일괄 실행 ({actions.length}건)
              </button>
            )}
            <button
              type="button"
              disabled={busy || loading}
              onClick={() => loadPortfolio(false)}
              className="px-3 py-2 rounded-xl text-xs font-extrabold bg-indigo-950/80 hover:bg-indigo-900 text-indigo-200 border border-indigo-500/50 cursor-pointer transition"
            >
              {loading ? "⏳ 진단 중..." : "🔄 5/20MA 실시간 재진단"}
            </button>
            <button
              type="button"
              onClick={() => setShowConfig((v) => !v)}
              className="px-3 py-2 rounded-xl text-xs font-extrabold bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 cursor-pointer transition"
            >
              ⚙️ 전략 파라미터
            </button>
            {positions.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (window.confirm("현재 보유 포지션과 매매 원장을 모두 초기화하시겠습니까?")) {
                    runAction("RESET");
                  }
                }}
                className="px-2.5 py-2 rounded-xl text-xs font-bold bg-rose-950/60 hover:bg-rose-900 text-rose-300 border border-rose-700/50 cursor-pointer transition"
              >
                🗑️ 초기화
              </button>
            )}
          </div>
        </div>

        {/* 요약 KPI 카드 6개 */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-2 border-t border-slate-800/80">
          <div className="bg-[#0b101d] border border-slate-800 rounded-xl px-3 py-2">
            <div className="text-[10px] text-slate-400">총 운용자산 (원금 {Math.round((summary.capital_krw || 50000000) / 10000).toLocaleString()}만)</div>
            <div className="text-sm font-black text-white font-mono">
              {(summary.total_asset_krw || 50000000).toLocaleString()}원
            </div>
          </div>
          <div className="bg-[#0b101d] border border-slate-800 rounded-xl px-3 py-2">
            <div className="text-[10px] text-slate-400">누적 손익 / 수익률</div>
            <div className={`text-sm font-black font-mono ${pctColor(summary.total_return_pct || 0)}`}>
              {(summary.total_pnl_krw || 0) >= 0 ? "+" : ""}
              {(summary.total_pnl_krw || 0).toLocaleString()}원 ({(summary.total_return_pct || 0) >= 0 ? "+" : ""}
              {(summary.total_return_pct || 0).toFixed(2)}%)
            </div>
          </div>
          <div className="bg-[#0b101d] border border-slate-800 rounded-xl px-3 py-2">
            <div className="text-[10px] text-slate-400">보유 슬롯 / 현금 비중</div>
            <div className="text-sm font-black text-emerald-300 font-mono">
              {summary.active_slots ?? 0} / {summary.max_slots ?? 5}종목{" "}
              <span className="text-[11px] text-slate-400">(현금 {summary.cash_ratio_pct ?? 100}%)</span>
            </div>
          </div>
          <div className="bg-[#0b101d] border border-slate-800 rounded-xl px-3 py-2">
            <div className="text-[10px] text-slate-400">🛡️ 갭 유지 HOLD</div>
            <div className="text-sm font-black text-emerald-300 font-mono">{summary.hold_count ?? 0}종목</div>
          </div>
          <div className="bg-[#0b101d] border border-slate-800 rounded-xl px-3 py-2">
            <div className="text-[10px] text-slate-400">🔄 파격 교체 제안</div>
            <div className="text-sm font-black text-amber-300 font-mono">{summary.swap_count ?? 0}건</div>
          </div>
          <div className="bg-[#0b101d] border border-slate-800 rounded-xl px-3 py-2">
            <div className="text-[10px] text-slate-400">🚨 이탈·악재 청산</div>
            <div className="text-sm font-black text-rose-300 font-mono">{summary.exit_count ?? 0}건</div>
          </div>
        </div>

        {msg && (
          <div className="px-3 py-2 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-200 font-bold">
            {msg}
          </div>
        )}

        {/* 전략 파라미터 설정 패널 */}
        {showConfig && (
          <div className="bg-[#0a0f1c] border border-indigo-500/40 rounded-xl p-3.5 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="font-black text-indigo-300">⚙️ 5/20MA 갭-홀드 &amp; 파격 교체 전략 파라미터 조정</span>
              <button
                type="button"
                onClick={saveConfig}
                disabled={busy}
                className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold cursor-pointer"
              >
                💾 설정 저장 &amp; 재진단
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
              {[
                { key: "max_slots", label: "최대 보유 종목수", step: 1 },
                { key: "capital_krw", label: "운용 원금(원)", step: 5000000 },
                { key: "hold_gap_pct", label: "홀드 MA 갭(%↑)", step: 0.1 },
                { key: "exit_gap_pct", label: "이탈 청산 갭(%↓)", step: 0.1 },
                { key: "min_hold_days", label: "최소 보유(거래일)", step: 1 },
                { key: "min_momentum_entry", label: "진입 최소 모멘텀", step: 1 },
                { key: "breakout_min_score", label: "파격교체 최소점수", step: 1 },
                { key: "breakout_score_gap", label: "파격교체 점수격차", step: 1 },
                { key: "hard_stop_pct", label: "하드 손절(%)", step: 0.5 },
                { key: "trailing_stop_pct", label: "트레일링 스탑(%)", step: 0.5 },
                { key: "max_entry_day_gain_pct", label: "당일 과열상한(%)", step: 1 },
                { key: "cooldown_days", label: "재진입 쿨다운(일)", step: 1 },
              ].map((f) => (
                <label key={f.key} className="block space-y-1">
                  <span className="text-[10px] text-slate-400 font-bold">{f.label}</span>
                  <input
                    type="number"
                    step={f.step}
                    value={cfgDraft[f.key] ?? ""}
                    onChange={(e) => setCfgDraft((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono text-xs"
                  />
                </label>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 2. 오늘의 권고 액션 (이탈 청산 · 파격 1:1 교체 · 빈 슬롯 편입) */}
      {actions.length > 0 && (
        <div className="bg-amber-950/25 border border-amber-500/50 rounded-2xl p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-amber-300">
              ⚡ 오늘의 종가(15:20 KST) 권고 시그널 ({actions.length}건)
            </h3>
            <button
              type="button"
              disabled={busy}
              onClick={() => runAction("AUTO_RECOMMENDED")}
              className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black cursor-pointer"
            >
              ✅ 권고안 전체 원장 반영
            </button>
          </div>
          <div className="space-y-1.5">
            {actions.map((act, idx) => (
              <div
                key={idx}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 py-2 rounded-xl bg-[#0c111e] border border-amber-500/30 text-xs"
              >
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`px-2 py-0.5 rounded font-black text-[10px] ${
                      act.action_type === "BREAKOUT_SWAP"
                        ? "bg-amber-500/25 text-amber-200 border border-amber-400/60"
                        : act.action_type === "BUY_NEW"
                        ? "bg-emerald-500/25 text-emerald-200 border border-emerald-400/60"
                        : "bg-rose-500/25 text-rose-200 border border-rose-400/60"
                    }`}
                  >
                    {act.action_type === "BREAKOUT_SWAP"
                      ? "🔄 파격 1:1 교체"
                      : act.action_type === "REPLACE_EXIT"
                      ? "📉 이탈 청산·대체"
                      : act.action_type === "SELL_TO_CASH"
                      ? "🚨 청산·현금화"
                      : "➕ 신규 편입"}
                  </span>
                  {act.sell_name && (
                    <span className="font-bold text-rose-300">매도: {act.sell_name}</span>
                  )}
                  {act.sell_name && act.buy_name && <span className="text-slate-500">→</span>}
                  {act.buy_name && (
                    <span className="font-bold text-emerald-300">
                      매수: {act.buy_name} ({(act.buy_price || 0).toLocaleString()}원 · 모멘텀 {act.buy_momentum})
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-slate-300">{act.reason}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. 현재 보유 포트폴리오 5/20MA 갭-홀드 모니터링 테이블 */}
      <div className="bg-[#101624] border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h3 className="text-sm md:text-base font-black text-white">
              🛡️ 현재 보유 포트폴리오 — 5일/20일 이평 갭-홀드 실시간 모니터링 ({positions.length}/{cfg.max_slots ?? 5})
            </h3>
            <p className="text-[11px] text-slate-400">
              5일선이 20일선 위에서 갭(+{cfg.hold_gap_pct ?? 1.0}%↑)을 유지하면 뉴스 점수가 식어도 홀딩하여 추세 수익을 극대화합니다.
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            진단 시각: {data?.updated_at_kst || "-"}
          </span>
        </div>

        {positions.length === 0 ? (
          <div className="py-10 text-center bg-[#0b101b] border border-dashed border-slate-700 rounded-xl space-y-2">
            <div className="text-sm font-bold text-slate-200">
              아직 보유 중인 모멘텀 TOP 포트폴리오 종목이 없습니다.
            </div>
            <div className="text-xs text-slate-400">
              상단 <strong className="text-emerald-300">[🚀 모멘텀 TOP 5 초기 포트폴리오 시작]</strong> 버튼을 누르면 현재 5/20MA 정배열·기울기+·흑자 조건을 충족한 모멘텀 최상위 종목으로 포트폴리오가 시작됩니다.
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse whitespace-nowrap">
              <thead>
                <tr className="text-[10px] text-slate-400 border-b border-slate-800 bg-[#0b101b]">
                  <th className="py-2 px-2.5 text-left">종목명 (보유일)</th>
                  <th className="py-2 px-2.5 text-right">매수가 → 현재가 (전일비)</th>
                  <th className="py-2 px-2.5 text-right">평가손익 (%)</th>
                  <th className="py-2 px-2.5 text-right">5일 MA / 20일 MA</th>
                  <th className="py-2 px-2.5 text-right">5/20MA 갭 (전일비)</th>
                  <th className="py-2 px-2.5 text-right">5일선 기울기</th>
                  <th className="py-2 px-2.5 text-center">⚡모멘텀 (진입→현재)</th>
                  <th className="py-2 px-2.5 text-center">🎯 목표가 분산도 · 30D 수정</th>
                  <th className="py-2 px-2.5 text-left">운용 시그널 &amp; 판정 근거</th>
                  <th className="py-2 px-2.5 text-center">관리</th>
                </tr>
              </thead>
              <tbody>
                {positions.map((p) => (
                  <tr
                    key={p.ticker}
                    className="border-b border-slate-800/70 hover:bg-slate-800/40 transition"
                  >
                    <td className="py-2.5 px-2.5">
                      <button
                        type="button"
                        onClick={() => onSelectStock && onSelectStock(p.ticker)}
                        className="text-left cursor-pointer group"
                      >
                        <div className="font-extrabold text-white group-hover:text-emerald-300">
                          {p.name}{" "}
                          <span className="text-[10px] font-mono text-slate-400">{p.ticker}</span>
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {p.entry_date} 편입 · {p.holding_days}거래일 · {p.qty.toLocaleString()}주
                        </div>
                      </button>
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono">
                      <div className="text-white font-bold">
                        {p.entry_price.toLocaleString()} → {p.price.toLocaleString()}원
                      </div>
                      <div className={`text-[10px] font-bold ${pctColor(p.change_pct)}`}>
                        전일비 {p.change_pct > 0 ? "+" : ""}
                        {p.change_pct.toFixed(2)}%
                      </div>
                    </td>
                    <td className={`py-2.5 px-2.5 text-right font-mono font-black ${pctColor(p.pnl_pct)}`}>
                      <div>
                        {p.pnl_pct > 0 ? "+" : ""}
                        {p.pnl_pct.toFixed(2)}%
                      </div>
                      <div className="text-[10px] font-normal">
                        {p.pnl_krw >= 0 ? "+" : ""}
                        {p.pnl_krw.toLocaleString()}원
                      </div>
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono text-[11px]">
                      <div className="text-amber-300">5MA {Math.round(p.ma5).toLocaleString()}</div>
                      <div className="text-sky-300">20MA {Math.round(p.ma20).toLocaleString()}</div>
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono">
                      <div
                        className={`font-black ${
                          p.ma_gap_pct >= (cfg.hold_gap_pct ?? 1.0)
                            ? "text-emerald-300"
                            : p.ma_gap_pct >= (cfg.exit_gap_pct ?? 0.5)
                            ? "text-amber-300"
                            : "text-rose-400"
                        }`}
                      >
                        {p.ma_gap_pct >= 0 ? "+" : ""}
                        {p.ma_gap_pct.toFixed(2)}%
                      </div>
                      <div className={`text-[10px] ${p.ma_gap_delta >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        {p.ma_gap_delta >= 0 ? "▲ 확대" : "▼ 축소"} ({p.ma_gap_delta >= 0 ? "+" : ""}
                        {p.ma_gap_delta.toFixed(2)}%p)
                      </div>
                    </td>
                    <td className={`py-2.5 px-2.5 text-right font-mono font-bold ${pctColor(p.ma5_slope_pct)}`}>
                      {p.ma5_slope_pct >= 0 ? "+" : ""}
                      {p.ma5_slope_pct.toFixed(2)}%
                    </td>
                    <td className="py-2.5 px-2.5 text-center font-mono">
                      <div>
                        <span className="text-slate-400 text-[10px]">{p.entry_momentum} → </span>
                        <span className="font-black text-amber-300">{p.momentum_score}</span>
                      </div>
                      {Number(p.target_quant_adj || 0) !== 0 && (
                        <div className={`text-[10px] font-bold ${Number(p.target_quant_adj) > 0 ? "text-emerald-300" : "text-rose-300"}`}>
                          (기본 {p.base_momentum_score ?? p.momentum_score} {Number(p.target_quant_adj) > 0 ? "+" : ""}{Number(p.target_quant_adj).toFixed(1)})
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 text-center font-mono text-[10px]">
                      {p.has_target_quant ? (
                        <div className="space-y-0.5">
                          {p.target_revision_ratio_30d !== null && p.target_revision_ratio_30d !== undefined && (
                            <div className={Number(p.target_revision_ratio_30d) > 0 ? "text-rose-300 font-bold" : Number(p.target_revision_ratio_30d) < 0 ? "text-sky-300 font-bold" : "text-slate-300"}>
                              {p.target_rev_window_days || 30}D수정 {Number(p.target_revision_ratio_30d) > 0 ? "+" : ""}{Number(p.target_revision_ratio_30d).toFixed(0)}% (▲{p.target_rev_up || 0}/▼{p.target_rev_down || 0})
                            </div>
                          )}
                          {p.target_dispersion_spread_pct !== null && p.target_dispersion_spread_pct !== undefined && (
                            <div className={p.target_dispersion_stage === "EXTREME_SPREAD" ? "text-amber-300 font-bold" : "text-slate-300"}>
                              분산 {Number(p.target_dispersion_ratio || 1).toFixed(2)}배 ({Number(p.target_dispersion_spread_pct).toFixed(0)}%)
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-600">-</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5">
                      <span
                        className={`inline-block px-2 py-0.5 rounded border text-[11px] font-black ${signalBadgeCls(
                          p.signal_code
                        )}`}
                      >
                        {p.signal_label}
                      </span>
                      <div className="text-[10px] text-slate-400 max-w-[260px] truncate mt-0.5" title={p.signal_reason}>
                        {p.signal_reason}
                      </div>
                    </td>
                    <td className="py-2.5 px-2.5 text-center">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => runAction("MANUAL_SELL", { sell_ticker: p.ticker })}
                        className="px-2 py-1 rounded bg-rose-950/70 hover:bg-rose-800 border border-rose-500/50 text-rose-200 text-[10px] font-bold cursor-pointer"
                      >
                        수동매도
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 4. 신규 진입 & 파격 급부상 교체 후보 보드 (5/20MA 필터 적용) */}
      <div className="bg-[#101624] border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm md:text-base font-black text-white">
              🚀 신규 편입 &amp; 파격 급부상 교체 후보 (5MA&gt;20MA · 5일기울기+ · 과열제외 자동 필터)
            </h3>
            <p className="text-[11px] text-slate-400">
              <strong className="text-amber-300">⚡ 파격 급부상(≥{cfg.breakout_min_score ?? 88}점)</strong> 후보는 기존 보유 종목과 점수 격차 +{cfg.breakout_score_gap ?? 22}점 이상 &amp; 보유종목 갭 축소 시 1:1 교체가 제안됩니다.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse whitespace-nowrap">
            <thead>
              <tr className="text-[10px] text-slate-400 border-b border-slate-800 bg-[#0b101b]">
                <th className="py-2 px-2 text-left">후보 종목 / 테마</th>
                <th className="py-2 px-2 text-center">⚡전략 모멘텀</th>
                <th className="py-2 px-2 text-center">🎯 목표가 분산도 · 30D 수정</th>
                <th className="py-2 px-2 text-right">현재가 (전일비)</th>
                <th className="py-2 px-2 text-right">5/20MA 갭</th>
                <th className="py-2 px-2 text-right">5일 기울기</th>
                <th className="py-2 px-2 text-right">20일 이격 / ROE</th>
                <th className="py-2 px-2 text-left">적격 판정 / 보류 사유</th>
                <th className="py-2 px-2 text-center">편입</th>
              </tr>
            </thead>
            <tbody>
              {candidates.map((c) => (
                <tr
                  key={c.ticker}
                  className={`border-b border-slate-800/60 hover:bg-slate-800/40 transition ${
                    c.is_breakout_star ? "bg-amber-950/15" : ""
                  }`}
                >
                  <td className="py-2 px-2">
                    <button
                      type="button"
                      onClick={() => onSelectStock && onSelectStock(c.ticker)}
                      className="text-left cursor-pointer"
                    >
                      <div className="font-bold text-white hover:text-emerald-300">
                        {c.name}{" "}
                        <span className="text-[10px] font-mono text-slate-400">{c.ticker}</span>
                      </div>
                      <div className="text-[10px] text-amber-300/80 max-w-[200px] truncate">
                        {(c.themes || []).join(" · ") || c.sector}
                      </div>
                    </button>
                  </td>
                  <td className="py-2 px-2 text-center font-mono">
                    <span className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/50 text-rose-200 font-black">
                      {c.momentum_score.toFixed(1)}
                    </span>
                    {Number(c.target_quant_adj || 0) !== 0 && (
                      <div className={`text-[10px] font-bold mt-0.5 ${Number(c.target_quant_adj) > 0 ? "text-emerald-300" : "text-rose-300"}`}>
                        기본 {Number(c.base_momentum_score ?? c.momentum_score).toFixed(1)} ({Number(c.target_quant_adj) > 0 ? "+" : ""}{Number(c.target_quant_adj).toFixed(1)})
                      </div>
                    )}
                  </td>
                  <td className="py-2 px-2 text-center font-mono text-[10px]">
                    {c.has_target_quant ? (
                      <div className="space-y-0.5">
                        {c.target_revision_ratio_30d !== null && c.target_revision_ratio_30d !== undefined && (
                          <div className={Number(c.target_revision_ratio_30d) > 0 ? "text-rose-300 font-bold" : Number(c.target_revision_ratio_30d) < 0 ? "text-sky-300 font-bold" : "text-slate-300"}>
                            {c.target_rev_window_days || 30}D수정 {Number(c.target_revision_ratio_30d) > 0 ? "+" : ""}{Number(c.target_revision_ratio_30d).toFixed(0)}% (▲{c.target_rev_up || 0}/▼{c.target_rev_down || 0})
                          </div>
                        )}
                        {c.target_dispersion_spread_pct !== null && c.target_dispersion_spread_pct !== undefined && (
                          <div className={c.target_dispersion_stage === "EXTREME_SPREAD" ? "text-amber-300 font-bold" : "text-slate-300"}>
                            분산 {Number(c.target_dispersion_ratio || 1).toFixed(2)}배 ({Number(c.target_dispersion_spread_pct).toFixed(0)}%)
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-600">-</span>
                    )}
                  </td>
                  <td className="py-2 px-2 text-right font-mono">
                    <div className="text-slate-200">{(c.price || 0).toLocaleString()}원</div>
                    <div className={`text-[10px] font-bold ${pctColor(c.change_pct)}`}>
                      {c.change_pct > 0 ? "+" : ""}
                      {c.change_pct.toFixed(2)}%
                    </div>
                  </td>
                  <td className={`py-2 px-2 text-right font-mono font-bold ${c.ma_gap_pct > 0 ? "text-emerald-300" : "text-sky-400"}`}>
                    {c.ma_gap_pct >= 0 ? "+" : ""}
                    {c.ma_gap_pct.toFixed(2)}%
                  </td>
                  <td className={`py-2 px-2 text-right font-mono font-bold ${pctColor(c.ma5_slope_pct)}`}>
                    {c.ma5_slope_pct >= 0 ? "+" : ""}
                    {c.ma5_slope_pct.toFixed(2)}%
                  </td>
                  <td className="py-2 px-2 text-right font-mono text-[11px]">
                    <span className="text-slate-300">{c.disparity_20.toFixed(0)}%</span>
                    <span className="text-slate-600"> / </span>
                    <span className={c.roe > 0 ? "text-emerald-300" : "text-rose-400"}>
                      {c.roe.toFixed(1)}%
                    </span>
                  </td>
                  <td className="py-2 px-2">
                    {c.is_breakout_star ? (
                      <span className="px-2 py-0.5 rounded bg-amber-500/25 border border-amber-400 text-amber-200 text-[10px] font-black">
                        🔥 파격 급부상 교체후보
                      </span>
                    ) : c.entry_eligible ? (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/60 text-emerald-200 text-[10px] font-black">
                        ✅ 진입 적격 (5/20MA 정배열)
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-400">
                        ⏸️ {(c.fail_reasons || []).join(" · ")}
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-2 text-center">
                    {positions.length < (cfg.max_slots ?? 5) ? (
                      <button
                        type="button"
                        disabled={busy || !c.entry_eligible}
                        onClick={() => runAction("MANUAL_BUY", { buy_ticker: c.ticker })}
                        className="px-2 py-1 rounded bg-emerald-700 hover:bg-emerald-600 disabled:opacity-35 text-white text-[10px] font-bold cursor-pointer"
                      >
                        편입
                      </button>
                    ) : (
                      <span className="text-[10px] text-slate-500">만석</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. 매매 실행 원장 (진입 · 이탈 청산 · 파격 교체 히스토리) */}
      <div className="bg-[#101624] border border-slate-800 rounded-2xl p-4 space-y-2.5">
        <h3 className="text-sm font-black text-white">
          📋 모멘텀 TOP × 5/20MA 갭-홀드 매매 실행 원장 (최근 {ledger.length}건)
        </h3>
        {ledger.length === 0 ? (
          <div className="text-xs text-slate-500 py-4 text-center">
            기록된 매매 원장이 아직 없습니다. 포트폴리오를 시작하거나 교체 시그널을 실행하면 자동 누적됩니다.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-xs border-collapse whitespace-nowrap">
              <thead className="sticky top-0 bg-[#0b101b]">
                <tr className="text-[10px] text-slate-400 border-b border-slate-800">
                  <th className="py-1.5 px-2 text-left">실행 일시</th>
                  <th className="py-1.5 px-2 text-center">구분</th>
                  <th className="py-1.5 px-2 text-left">종목명</th>
                  <th className="py-1.5 px-2 text-right">단가 × 수량</th>
                  <th className="py-1.5 px-2 text-right">실현 손익 (%)</th>
                  <th className="py-1.5 px-2 text-right">당시 모멘텀 / 갭</th>
                  <th className="py-1.5 px-2 text-left">실행 사유</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((lg, idx) => (
                  <tr key={idx} className="border-b border-slate-800/60">
                    <td className="py-1.5 px-2 font-mono text-[10px] text-slate-400">{lg.timestamp}</td>
                    <td className="py-1.5 px-2 text-center">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-black ${
                          String(lg.action).includes("BUY") || String(lg.action).includes("IN")
                            ? "bg-emerald-950 text-emerald-300 border border-emerald-500/40"
                            : "bg-rose-950 text-rose-300 border border-rose-500/40"
                        }`}
                      >
                        {lg.action}
                      </span>
                    </td>
                    <td className="py-1.5 px-2 font-bold text-white">
                      {lg.name} <span className="text-[10px] font-mono text-slate-400">{lg.ticker}</span>
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono text-slate-200">
                      {(lg.price || 0).toLocaleString()}원 × {(lg.qty || 0).toLocaleString()}주
                    </td>
                    <td className={`py-1.5 px-2 text-right font-mono font-bold ${pctColor(lg.pnl_pct || 0)}`}>
                      {lg.pnl_krw !== 0
                        ? `${lg.pnl_krw > 0 ? "+" : ""}${lg.pnl_krw.toLocaleString()}원 (${lg.pnl_pct > 0 ? "+" : ""}${lg.pnl_pct}%)`
                        : "-"}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono text-[10px] text-slate-300">
                      {lg.momentum_score}점 / {Number(lg.ma_gap_pct || 0) >= 0 ? "+" : ""}
                      {Number(lg.ma_gap_pct || 0).toFixed(2)}%
                    </td>
                    <td className="py-1.5 px-2 text-[11px] text-slate-300 max-w-[300px] truncate" title={lg.reason}>
                      {lg.reason}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
