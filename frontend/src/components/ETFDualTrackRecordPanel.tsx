"use client";

import React, { useEffect, useState } from "react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
} from "recharts";

interface Props {
  criteria?: string;
  topN?: number;
  cashThreshold?: number;
  activeModelId?: number;
  compareModelId?: number;
  refreshSignal?: number;
}

export default function ETFDualTrackRecordPanel({
  criteria = "sharpe",
  topN = 1,
  cashThreshold = 10,
  activeModelId,
  compareModelId,
  refreshSignal = 0,
}: Props) {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [unitMode, setUnitMode] = useState<"KRW" | "PCT">("KRW");

  const fetchDualTrack = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        start_date: "2020-01-02",
        initial_capital_krw: "50000000",
        criteria: criteria || "sharpe",
        top_n: String(topN || 1),
        cash_threshold: String(cashThreshold ?? 10),
      });
      if (compareModelId) qs.set("compare_model_id", String(compareModelId));
      const res = await fetch(`/api/etf/dual-track-record?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        if (json?.success) setData(json);
      }
    } catch (e) {
      console.error("Dual track record fetch error:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDualTrack();
  }, [criteria, topN, cashThreshold, activeModelId, compareModelId, refreshSignal]);

  const fmtManWon = (krw: number) => {
    const v = Number(krw || 0);
    if (Math.abs(v) >= 100_000_000) {
      return `${(v / 100_000_000).toFixed(2)}억원`;
    }
    return `${Math.round(v / 10_000).toLocaleString()}만원`;
  };

  const adopted = data?.adopted_model;
  const story = data?.actual_story;
  const cmp = data?.compare_model;
  const spy = data?.spy_benchmark;
  const rules: any[] = data?.swap_criteria_rules || [];
  const segments: any[] = data?.story_segments || [];
  const series: any[] = data?.chart_series || [];

  return (
    <div className="bg-gradient-to-br from-[#0c1222] via-[#10182b] to-[#0a0f1c] border border-amber-500/40 rounded-2xl p-4 sm:p-5 space-y-4 shadow-2xl">
      {/* 상단 헤더 */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-slate-800 pb-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-500/20 border border-amber-400/60 text-amber-300">
              2020-01-02 START · 5,000만원 DUAL TRACK RECORD
            </span>
            <h2 className="text-base sm:text-lg font-black text-white">
              📈 채택/변경 단일 모델 vs 실제 5,000만 원 변경 스토리 트랙레코드 ({data?.start_date || "2020-01-02"} ~ {data?.end_date || "현재"})
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            명확한 <strong className="text-amber-300">모델 변경 3대 기준</strong>에 따라 채택 모델의 임의 교체를 방지하고,{" "}
            <strong className="text-sky-300">단일 모델 단독 운용</strong>과{" "}
            <strong className="text-amber-300">모델 변경 스토리가 이어진 실제 5,000만 원 자산 추이</strong>를 동시에 기록·비교합니다.
          </p>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            type="button"
            onClick={() => setUnitMode("KRW")}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-extrabold border cursor-pointer transition ${
              unitMode === "KRW"
                ? "bg-amber-500 text-slate-950 border-yellow-200"
                : "bg-slate-900 text-slate-300 border-slate-700"
            }`}
          >
            💰 5,000만원 자산(원)
          </button>
          <button
            type="button"
            onClick={() => setUnitMode("PCT")}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-extrabold border cursor-pointer transition ${
              unitMode === "PCT"
                ? "bg-indigo-600 text-white border-indigo-400"
                : "bg-slate-900 text-slate-300 border-slate-700"
            }`}
          >
            % 누적 수익률
          </button>
          <button
            type="button"
            onClick={fetchDualTrack}
            disabled={loading}
            className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 cursor-pointer"
          >
            {loading ? "⏳" : "🔄 새로고침"}
          </button>
        </div>
      </div>

      {/* 1. 명확한 모델 변경 기준 3대 원칙 체크보드 */}
      {rules.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-black text-amber-300 flex items-center gap-1.5">
            <span>🛡️ ETF 로테이션 공식 모델 변경 기준 (3대 원칙 — 단발성 변동성으로 인한 임의 교체 원천 차단)</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {rules.map((r) => (
              <div
                key={r.code}
                className={`rounded-xl p-3 border text-xs space-y-1 ${
                  r.triggered
                    ? "bg-rose-950/35 border-rose-500/60"
                    : "bg-[#0a101e] border-slate-800"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-white">{r.title}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-black ${
                      r.triggered
                        ? "bg-rose-500/25 text-rose-200 border border-rose-400/60"
                        : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                    }`}
                  >
                    {r.triggered ? "⚠️ 기준 발동" : "✅ 정상 유지"}
                  </span>
                </div>
                <div className="text-[11px] text-slate-300 leading-snug">{r.condition}</div>
                <div className="text-[10px] font-mono text-amber-300/90 pt-0.5">{r.current_status}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {loading && !data ? (
        <div className="py-12 text-center text-xs text-slate-400 animate-pulse">
          ⏳ 2020-01-02 ~ 현재 5,000만 원 듀얼 트랙레코드 및 변경 스토리를 계산 중입니다...
        </div>
      ) : data ? (
        <>
          {/* 2. 4대 트랙레코드 성과 비교 KPI 카드 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="bg-sky-950/30 border border-sky-500/50 rounded-xl p-3 space-y-1">
              <div className="text-[10px] font-black text-sky-300">🔵 채택 단일 모델 단독 (2020-01-02~)</div>
              <div className="text-xs font-bold text-white truncate">{adopted?.model}</div>
              <div className="text-base font-black text-sky-200 font-mono">
                {fmtManWon(adopted?.final_krw)}{" "}
                <span className="text-xs text-emerald-300">
                  ({adopted?.total_ret_pct >= 0 ? "+" : ""}
                  {adopted?.total_ret_pct}%)
                </span>
              </div>
              <div className="text-[10px] font-mono text-slate-300">
                연복리(CAGR) <strong>{adopted?.cagr_pct}%</strong> · 샤프 <strong>{adopted?.sharpe}</strong> · MDD -{adopted?.mdd_pct}%
              </div>
            </div>

            <div className="bg-amber-950/35 border border-amber-400/70 rounded-xl p-3 space-y-1 shadow-lg">
              <div className="text-[10px] font-black text-amber-300">
                🟠 실제 5,000만 원 변경 스토리 ({story?.swap_count ?? 0}회 변경 반영)
              </div>
              <div className="text-xs font-bold text-white truncate">
                현재 운용: {story?.current_model}
              </div>
              <div className="text-base font-black text-amber-200 font-mono">
                {fmtManWon(story?.final_krw)}{" "}
                <span className="text-xs text-emerald-300">
                  ({story?.total_ret_pct >= 0 ? "+" : ""}
                  {story?.total_ret_pct}%)
                </span>
              </div>
              <div className="text-[10px] font-mono text-slate-300">
                연복리(CAGR) <strong>{story?.cagr_pct}%</strong> · 샤프 <strong>{story?.sharpe}</strong> · MDD -{story?.mdd_pct}%
              </div>
            </div>

            <div className="bg-purple-950/30 border border-purple-500/45 rounded-xl p-3 space-y-1">
              <div className="text-[10px] font-black text-purple-300">🟣 비교/바뀐 모델 단독 (2020-01-02~)</div>
              <div className="text-xs font-bold text-white truncate">{cmp?.model}</div>
              <div className="text-base font-black text-purple-200 font-mono">
                {fmtManWon(cmp?.final_krw)}{" "}
                <span className="text-xs text-emerald-300">
                  ({cmp?.total_ret_pct >= 0 ? "+" : ""}
                  {cmp?.total_ret_pct}%)
                </span>
              </div>
              <div className="text-[10px] font-mono text-slate-300">
                연복리(CAGR) <strong>{cmp?.cagr_pct}%</strong> · 샤프 <strong>{cmp?.sharpe}</strong> · MDD -{cmp?.mdd_pct}%
              </div>
            </div>

            <div className="bg-slate-900/80 border border-slate-700 rounded-xl p-3 space-y-1">
              <div className="text-[10px] font-black text-slate-400">⚪ 미국 S&amp;P500 (SPY) 벤치마크</div>
              <div className="text-xs font-bold text-slate-200">5,000만 원 단순 보유 (2020-01-02~)</div>
              <div className="text-base font-black text-slate-100 font-mono">
                {fmtManWon(spy?.final_krw)}{" "}
                <span className="text-xs text-slate-300">
                  ({spy?.total_ret_pct >= 0 ? "+" : ""}
                  {spy?.total_ret_pct}%)
                </span>
              </div>
              <div className="text-[10px] font-mono text-slate-400">
                연복리(CAGR) <strong>{spy?.cagr_pct}%</strong> · 샤프 <strong>{spy?.sharpe}</strong> · MDD -{spy?.mdd_pct}%
              </div>
            </div>
          </div>

          {/* 3. 듀얼 트랙레코드 시계열 비교 차트 */}
          <div className="bg-[#090e1a] border border-slate-800 rounded-xl p-3">
            <div className="h-[310px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={series} margin={{ top: 10, right: 16, left: 8, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="date" tick={{ fill: "#94a3b8", fontSize: 10 }} minTickGap={40} />
                  <YAxis
                    tick={{ fill: "#94a3b8", fontSize: 10 }}
                    tickFormatter={(v) =>
                      unitMode === "KRW"
                        ? `${(Number(v) / 100_000_000).toFixed(1)}억`
                        : `${Number(v) >= 0 ? "+" : ""}${Math.round(Number(v))}%`
                    }
                  />
                  <ReferenceLine
                    y={unitMode === "KRW" ? 50_000_000 : 0}
                    stroke="#64748b"
                    strokeDasharray="4 4"
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#0f172a",
                      border: "1px solid #334155",
                      borderRadius: "10px",
                      fontSize: "11px",
                    }}
                    formatter={(val: any, name: any) => [
                      unitMode === "KRW"
                        ? `${Math.round(Number(val)).toLocaleString()}원 (${fmtManWon(Number(val))})`
                        : `${Number(val) >= 0 ? "+" : ""}${Number(val).toFixed(2)}%`,
                      name,
                    ]}
                    labelFormatter={(lbl, payload) => {
                      const pt = payload?.[0]?.payload;
                      if (!pt) return String(lbl);
                      return `${lbl} · [스토리 운용: ${pt.story_model_name}]${pt.swap_note ? ` | 🔄 ${pt.swap_note}` : ""}`;
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: "11px" }} />
                  <Line
                    type="monotone"
                    dataKey={unitMode === "KRW" ? "story_krw" : "story_ret_pct"}
                    name="🟠 실제 5,000만원 변경 스토리 트랙"
                    stroke="#f59e0b"
                    strokeWidth={2.8}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey={unitMode === "KRW" ? "adopted_krw" : "adopted_ret_pct"}
                    name={`🔵 채택 단독 (${adopted?.model?.split(" ")[0]} ${adopted?.model?.split(" ")[1] || ""})`}
                    stroke="#38bdf8"
                    strokeWidth={2.2}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey={unitMode === "KRW" ? "compare_krw" : "compare_ret_pct"}
                    name={`🟣 비교 단독 (${cmp?.model?.split(" ")[0]} ${cmp?.model?.split(" ")[1] || ""})`}
                    stroke="#a855f7"
                    strokeWidth={1.8}
                    strokeDasharray="5 3"
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey={unitMode === "KRW" ? "spy_krw" : "spy_ret_pct"}
                    name="⚪ S&P500 (SPY) 벤치마크"
                    stroke="#64748b"
                    strokeWidth={1.4}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* 4. 실제 5,000만 원 모델 변경 스토리 타임라인 원장 */}
          <div className="bg-[#090e1a] border border-slate-800 rounded-xl p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs sm:text-sm font-black text-amber-300">
                📜 실제 5,000만 원 모델 변경 스토리 원장 ({data.start_date} ~ {data.end_date} · 총 {segments.length}개 구간)
              </h3>
              <span className="text-[10px] text-slate-400">
                교체 시점마다 기존 모델의 누적 자산(원)을 그대로 다음 모델로 승계하여 복리 계산
              </span>
            </div>
            <div className="overflow-x-auto max-h-64 overflow-y-auto">
              <table className="w-full text-xs border-collapse whitespace-nowrap">
                <thead className="sticky top-0 bg-[#0d1424]">
                  <tr className="text-[10px] text-slate-400 border-b border-slate-800">
                    <th className="py-1.5 px-2 text-center">구간</th>
                    <th className="py-1.5 px-2 text-left">적용 기간 (거래일)</th>
                    <th className="py-1.5 px-2 text-center">구분</th>
                    <th className="py-1.5 px-2 text-left">운용 모델 (비중)</th>
                    <th className="py-1.5 px-2 text-right">구간 시작 → 종료 자산</th>
                    <th className="py-1.5 px-2 text-right">구간 / 누적 수익률</th>
                    <th className="py-1.5 px-2 text-left">변경 사유 (스토리)</th>
                  </tr>
                </thead>
                <tbody>
                  {segments.map((seg) => (
                    <tr key={seg.segment_no} className="border-b border-slate-800/60 hover:bg-slate-800/30">
                      <td className="py-1.5 px-2 text-center font-mono font-bold text-slate-300">
                        #{seg.segment_no}
                      </td>
                      <td className="py-1.5 px-2 font-mono text-[11px] text-slate-200">
                        {seg.start_date} ~ {seg.end_date}{" "}
                        <span className="text-slate-500">({seg.trading_days}일)</span>
                      </td>
                      <td className="py-1.5 px-2 text-center">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-black border ${
                            seg.source === "ACTUAL_SWAP"
                              ? "bg-amber-500/20 border-amber-400/60 text-amber-200"
                              : seg.source === "RULE_SWAP"
                              ? "bg-indigo-500/20 border-indigo-400/60 text-indigo-200"
                              : "bg-emerald-500/20 border-emerald-400/60 text-emerald-200"
                          }`}
                        >
                          {seg.source === "ACTUAL_SWAP"
                            ? "실전 교체"
                            : seg.source === "RULE_SWAP"
                            ? "기준 교체"
                            : "초기 개시"}
                        </span>
                      </td>
                      <td className="py-1.5 px-2">
                        <div className="font-bold text-white">{seg.model_name}</div>
                        <div className="text-[10px] text-slate-400 font-mono">{seg.weights_label}</div>
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono text-slate-200">
                        {fmtManWon(seg.start_krw)} → <strong className="text-amber-200">{fmtManWon(seg.end_krw)}</strong>
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono">
                        <span className={seg.segment_ret_pct >= 0 ? "text-rose-400 font-bold" : "text-sky-400 font-bold"}>
                          {seg.segment_ret_pct >= 0 ? "+" : ""}
                          {seg.segment_ret_pct}%
                        </span>
                        <span className="text-slate-500"> / </span>
                        <span className="text-emerald-300 font-bold">
                          {seg.cum_ret_pct >= 0 ? "+" : ""}
                          {seg.cum_ret_pct}%
                        </span>
                      </td>
                      <td className="py-1.5 px-2 text-[11px] text-slate-300 max-w-[320px] truncate" title={seg.swap_reason}>
                        {seg.swap_reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
