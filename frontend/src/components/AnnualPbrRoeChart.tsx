'use client';

import React, { useMemo, useState } from 'react';
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts';

export interface FinancialChartRow {
  period: string;
  _op: number;
  _np: number;
  _eq: number;
  _eps: number;
  _bps: number;
  _per: number;
  _pbr: number;
  _roe: number;
}

interface AnnualPbrRoeChartProps {
  annualRows: FinancialChartRow[];
  quarterlyRows: FinancialChartRow[];
  stockName?: string;
}

function formatPeriodLabel(period: string): string {
  const s = String(period || '').trim();
  // '202312' -> '2023', '202612(E)' -> '2026(E)'
  const m = s.match(/^(\d{4})\d{2}(\(E\))?$/);
  if (m) {
    return `${m[1]}${m[2] || ''}`;
  }
  return s;
}

export default function AnnualPbrRoeChart({
  annualRows,
  quarterlyRows,
  stockName = '',
}: AnnualPbrRoeChartProps) {
  const [mode, setMode] = useState<'annual' | 'quarterly'>('annual');

  const chartData = useMemo(() => {
    const src = mode === 'annual' ? annualRows : quarterlyRows;
    return (src || [])
      .filter((r) => (r._pbr > 0 || r._roe !== 0))
      .map((r) => {
        const roeVal = Number(Number(r._roe || 0).toFixed(2));
        const pbrVal = Number(Number(r._pbr || 0).toFixed(2));
        return {
          period: formatPeriodLabel(r.period),
          rawPeriod: r.period,
          pbr: pbrVal > 0 ? pbrVal : null,
          roe: roeVal,
          roePos: roeVal >= 0 ? roeVal : 0,
          roeNeg: roeVal < 0 ? roeVal : 0,
          bps: Math.round(r._bps || 0),
          eps: Math.round(r._eps || 0),
          per: Number(Number(r._per || 0).toFixed(2)),
          opEok: Math.round((r._op || 0) / 100000000),
          npEok: Math.round((r._np || 0) / 100000000),
        };
      });
  }, [annualRows, quarterlyRows, mode]);

  const latest = chartData.length > 0 ? chartData[chartData.length - 1] : null;

  return (
    <div className="bg-[#111] border border-gray-800 p-3.5 rounded-lg shadow-lg flex flex-col justify-between">
      <div className="flex flex-wrap justify-between items-start gap-2 border-b border-gray-800 pb-2.5 mb-2.5">
        <div>
          <h3 className="font-bold text-sm text-white flex items-center gap-1.5 flex-wrap">
            <span className="text-amber-400">📈 연도별 PBR · ROE 추이</span>
            <span className="text-[10px] bg-amber-950/70 text-amber-300 px-1.5 py-0.5 rounded border border-amber-700/50">
              좌측 재무제표 기준
            </span>
          </h3>
          <p className="text-[11px] text-gray-400 mt-0.5">
            {mode === 'annual'
              ? '연간 재무제표의 연도별 PBR(배 · 좌축)과 ROE(% · 우축) 비교'
              : '분기 4Q 롤링 TTM 기준 PBR(배 · 좌축)과 ROE(% · 우축) 비교'}
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {latest && (
            <div className="hidden sm:flex items-center gap-2 text-[11px] bg-black/40 px-2 py-1 rounded border border-gray-800 font-mono">
              <span className="text-gray-400">{latest.period}:</span>
              <span className="text-amber-300 font-bold">
                PBR {latest.pbr !== null ? `${latest.pbr.toFixed(2)}배` : '-'}
              </span>
              <span className={latest.roe >= 0 ? 'text-sky-400 font-bold' : 'text-rose-400 font-bold'}>
                ROE {latest.roe.toFixed(2)}%
              </span>
            </div>
          )}
          <div className="flex bg-gray-900 border border-gray-700 rounded p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => setMode('annual')}
              className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                mode === 'annual' ? 'bg-amber-600 text-black' : 'text-gray-400 hover:text-white'
              }`}
            >
              연간
            </button>
            <button
              type="button"
              onClick={() => setMode('quarterly')}
              className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                mode === 'quarterly' ? 'bg-sky-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              분기 4Q
            </button>
          </div>
        </div>
      </div>

      {chartData.length === 0 ? (
        <div className="h-56 flex items-center justify-center text-xs text-gray-500">
          재무제표 PBR / ROE 데이터가 없습니다.
        </div>
      ) : (
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={{ top: 10, right: 12, left: -6, bottom: 2 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#222" />
              <XAxis
                dataKey="period"
                stroke="#888"
                tick={{ fontSize: 11, fill: '#cbd5e1' }}
                interval={0}
              />
              <YAxis
                yAxisId="pbr"
                orientation="left"
                stroke="#fbbf24"
                tick={{ fontSize: 10, fill: '#fbbf24' }}
                tickFormatter={(v) => `${Number(v).toFixed(1)}x`}
                width={44}
              />
              <YAxis
                yAxisId="roe"
                orientation="right"
                stroke="#38bdf8"
                tick={{ fontSize: 10, fill: '#38bdf8' }}
                tickFormatter={(v) => `${Math.round(Number(v))}%`}
                width={44}
              />
              <ReferenceLine yAxisId="roe" y={0} stroke="#475569" strokeDasharray="3 3" />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const pt = payload[0]?.payload;
                  return (
                    <div className="bg-[#18181b]/95 border border-zinc-700 rounded-lg p-2.5 text-xs shadow-xl space-y-1 font-mono">
                      <div className="font-bold text-white border-b border-zinc-700 pb-1">
                        {stockName ? `${stockName} · ` : ''}
                        {pt.period} ({pt.rawPeriod})
                      </div>
                      <div className="text-amber-300 font-bold">
                        PBR: {pt.pbr !== null ? `${pt.pbr.toFixed(2)}배` : '-'}
                      </div>
                      <div className={pt.roe >= 0 ? 'text-sky-400 font-bold' : 'text-rose-400 font-bold'}>
                        ROE: {pt.roe.toFixed(2)}%
                      </div>
                      <div className="text-zinc-300 text-[11px] pt-0.5">
                        BPS {pt.bps.toLocaleString()}원 · EPS {pt.eps.toLocaleString()}원
                      </div>
                      <div className="text-zinc-400 text-[10px]">
                        영업이익 {pt.opEok.toLocaleString()}억 · 순이익 {pt.npEok.toLocaleString()}억
                      </div>
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '4px' }} />
              <Bar
                yAxisId="roe"
                dataKey="roePos"
                name="ROE 플러스(%)"
                fill="#38bdf8"
                fillOpacity={0.82}
                radius={[4, 4, 0, 0]}
                maxBarSize={28}
                isAnimationActive={false}
              />
              <Bar
                yAxisId="roe"
                dataKey="roeNeg"
                name="ROE 마이너스(%)"
                fill="#f43f5e"
                fillOpacity={0.82}
                radius={[0, 0, 4, 4]}
                maxBarSize={28}
                isAnimationActive={false}
              />
              <Line
                yAxisId="pbr"
                type="monotone"
                dataKey="pbr"
                name="PBR (배)"
                stroke="#fbbf24"
                strokeWidth={2.5}
                dot={{ r: 4, fill: '#fbbf24', stroke: '#111', strokeWidth: 1.5 }}
                activeDot={{ r: 6 }}
                connectNulls
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="flex justify-between items-center text-[10px] text-gray-500 mt-1.5 px-1">
        <span>* 좌축: PBR(현재가 ÷ BPS) · 우축: ROE(순이익 ÷ 자본 × 100)</span>
        <span>{chartData.length}개 기간 표시</span>
      </div>
    </div>
  );
}
