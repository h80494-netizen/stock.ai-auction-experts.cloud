'use client';

import React, { useMemo, useState } from 'react';
import {
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts';

interface PriceBar {
  time: string;
  open?: number;
  high?: number;
  low?: number;
  close: number;
  volume?: number;
}

interface TargetQuantIndicatorChartsProps {
  priceData: PriceBar[];
  fundamentals: any;
  symbol: string;
  currency?: string;
}

interface IndividualEvent {
  date: string;
  ts: number;
  broker: string;
  value: number;
  isForeign: boolean;
  action: string;
  isConsensus: boolean;
  direction: -1 | 0 | 1;
}

type IndicatorKey = 'dispersion' | 'revision' | 'upside';

const MOCK_LABELS = ['1개월전 목표가', '15일전 목표가', '현재 목표가', '저장된 목표가'];

function normalizeDateStr(raw: any): string {
  let s = String(raw || '').trim().replace(/\./g, '-').replace(/\//g, '-');
  if (s.length === 8 && /^\d{8}$/.test(s)) {
    s = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s.slice(0, 10);
}

function toUtcMs(dateStr: string): number {
  const parts = dateStr.split('-').map((n) => Number(n));
  if (parts.length !== 3 || parts.some((n) => isNaN(n))) return 0;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

function isConsensusBroker(broker: string): boolean {
  const b = (broker || '').toLowerCase();
  return b.includes('컨센서스') || b.includes('consensus') || b.includes('네이버') || b.includes('wisereport');
}

function parseNumericFallback(t: any): number {
  const direct = Number(t?.value || t?.daily_mean || 0);
  if (!isNaN(direct) && direct > 0) return direct;
  if (typeof t?.text === 'string') {
    const matches = t.text.match(/[\d,.]+/g);
    if (matches && matches.length > 0) {
      const val = parseFloat(matches[matches.length - 1].replace(/,/g, ''));
      if (!isNaN(val) && val > 0) return val;
    }
  }
  return 0;
}

export default function TargetQuantIndicatorCharts({
  priceData,
  fundamentals,
  symbol,
  currency: currencyProp,
}: TargetQuantIndicatorChartsProps) {
  // 기본 2개 지표 차트(② 30일 수정 모멘텀 + ③ 5MA 괴리율 밴드) 동시 표시, ① 분산도도 원클릭 토글/3개 동시보기 가능
  const [activeCharts, setActiveCharts] = useState<IndicatorKey[]>(['revision', 'upside']);

  const currency = currencyProp || fundamentals?.currency || 'KRW';
  const formatPrice = (v: number) => {
    if (v === null || v === undefined || isNaN(v)) return '-';
    if (currency === 'USD') {
      return `$${Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
    if (currency !== 'KRW' && Math.abs(v) < 1000) {
      return `${Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
    }
    return `${Math.round(Number(v)).toLocaleString()}원`;
  };

  const toggleChart = (key: IndicatorKey) => {
    setActiveCharts((prev) => {
      if (prev.includes(key)) {
        // 최소 1개 차트는 유지
        return prev.length > 1 ? prev.filter((k) => k !== key) : prev;
      }
      return [...prev, key];
    });
  };

  const applyPreset = (keys: IndicatorKey[]) => {
    setActiveCharts(keys);
  };

  // 전체 3대 퀀트 지표 시계열 및 요약 통계 산출
  const analytics = useMemo(() => {
    if (!Array.isArray(priceData) || priceData.length === 0) {
      return null;
    }

    const sortedPrices = [...priceData]
      .filter((p) => p && p.time && typeof p.close === 'number' && !isNaN(p.close) && p.close > 0)
      .sort((a, b) => String(a.time).localeCompare(String(b.time)))
      .filter((item, idx, arr) => idx === 0 || item.time !== arr[idx - 1].time);

    if (sortedPrices.length === 0) return null;

    const lastPrice = sortedPrices[sortedPrices.length - 1].close;

    // 1. 개별 목표가 리포트 이벤트 추출 (시간 오름차순)
    const rawEvents: Omit<IndividualEvent, 'direction'>[] = [];
    const rawHist: any[] = Array.isArray(fundamentals?.target_history) ? fundamentals.target_history : [];

    for (const h of rawHist) {
      if (!h || !h.time) continue;
      const txt = String(h.text || '');
      if (MOCK_LABELS.some((lbl) => txt.includes(lbl)) || h.broker === '저장') continue;
      const dt = normalizeDateStr(h.time);
      const ts = toUtcMs(dt);
      if (!ts) continue;

      if (Array.isArray(h.items) && h.items.length > 0) {
        for (const si of h.items) {
          const val = Number(si?.value || 0);
          if (val > 0 && val > lastPrice * 0.05) {
            const brk = String(si?.broker || '증권사').trim();
            rawEvents.push({
              date: dt,
              ts,
              broker: brk,
              value: val,
              isForeign: Boolean(si?.is_foreign),
              action: String(si?.action || '').trim(),
              isConsensus: isConsensusBroker(brk),
            });
          }
        }
      } else {
        const val = parseNumericFallback(h);
        if (val > 0 && val > lastPrice * 0.05) {
          const brk = String(h.broker || '컨센서스').trim();
          rawEvents.push({
            date: dt,
            ts,
            broker: brk,
            value: val,
            isForeign: Boolean(h.is_foreign),
            action: String(h.action || '').trim(),
            isConsensus: isConsensusBroker(brk),
          });
        }
      }
    }

    rawEvents.sort((a, b) => a.ts - b.ts);

    // 2. 각 리포트의 상향(+1) / 하향(-1) / 유지(0) 방향 판정
    const prevByBroker: Record<string, number> = {};
    const rollingValsForRef: number[] = [];
    const events: IndividualEvent[] = rawEvents.map((ev) => {
      let dir: -1 | 0 | 1 = 0;
      const act = ev.action.toLowerCase();
      const prevBrokerVal = prevByBroker[ev.broker];
      const refMa5 =
        rollingValsForRef.length > 0
          ? rollingValsForRef.slice(-5).reduce((s, v) => s + v, 0) / Math.min(5, rollingValsForRef.length)
          : 0;

      if (act.includes('상향') || act.includes('raise') || act.includes('up') || act.includes('buy')) {
        dir = 1;
      } else if (act.includes('하향') || act.includes('cut') || act.includes('down') || act.includes('under')) {
        dir = -1;
      } else if (prevBrokerVal && prevBrokerVal > 0) {
        if (ev.value > prevBrokerVal * 1.005) dir = 1;
        else if (ev.value < prevBrokerVal * 0.995) dir = -1;
        else dir = 0;
      } else if (refMa5 > 0) {
        if (ev.value > refMa5 * 1.02) dir = 1;
        else if (ev.value < refMa5 * 0.98) dir = -1;
        else dir = 0;
      }

      prevByBroker[ev.broker] = ev.value;
      rollingValsForRef.push(ev.value);
      return { ...ev, direction: dir };
    });

    const DAY_MS = 86400 * 1000;
    const consensusFallback = Number(fundamentals?.targetMean || fundamentals?.global_target_mean || 0);
    const globalHigh = Number(fundamentals?.global_target_high || fundamentals?.targetHigh || 0);
    const globalLow = Number(fundamentals?.global_target_low || fundamentals?.targetLow || 0);

    // 3. 각 거래일별 3대 지표 시계열 계산
    const series: Array<{
      date: string;
      price: number;
      targetMA5: number | null;
      upsidePct: number | null;
      dispersionSpreadPct: number | null;
      dispersionRatio: number | null;
      dispersionCvPct: number | null;
      dispHigh: number | null;
      dispLow: number | null;
      dispSampleCount: number;
      revisionRatio: number;
      revPos: number;
      revNeg: number;
      revUpSharePct: number;
      revWindowDays: number;
      revUpCount: number;
      revDownCount: number;
      revTotalCount: number;
      revForeignUp: number;
      revForeignDown: number;
    }> = [];

    let evCursor = 0;
    const allSeenVals: number[] = [];

    for (let i = 0; i < sortedPrices.length; i++) {
      const bar = sortedPrices[i];
      const barDate = normalizeDateStr(bar.time);
      const barTs = toUtcMs(barDate);

      while (evCursor < events.length && events[evCursor].ts <= barTs) {
        allSeenVals.push(events[evCursor].value);
        evCursor += 1;
      }

      // A) 5MA 목표가 & ③ 괴리율 (Upside Potential %)
      let ma5: number | null = null;
      if (allSeenVals.length > 0) {
        const slice5 = allSeenVals.slice(-5);
        ma5 = slice5.reduce((s, v) => s + v, 0) / slice5.length;
      } else if (consensusFallback > 0) {
        ma5 = consensusFallback;
      }

      const upsidePct =
        ma5 && ma5 > 0 && bar.close > 0 ? Number((((ma5 - bar.close) / bar.close) * 100).toFixed(1)) : null;

      // B) ① 목표가 분산도 (Dispersion): 최근 90일(부족 시 180일) 개별 목표가 분포
      const window90 = events
        .slice(0, evCursor)
        .filter((e) => barTs - e.ts <= 90 * DAY_MS);
      const broker90 = window90.filter((e) => !e.isConsensus);
      let dispPool = broker90.length >= 2 ? broker90 : window90;
      if (dispPool.length < 2) {
        const window180 = events
          .slice(0, evCursor)
          .filter((e) => barTs - e.ts <= 180 * DAY_MS);
        const broker180 = window180.filter((e) => !e.isConsensus);
        dispPool = broker180.length >= 2 ? broker180 : window180;
      }

      let dispersionSpreadPct: number | null = null;
      let dispersionRatio: number | null = null;
      let dispersionCvPct: number | null = null;
      let dispHigh: number | null = null;
      let dispLow: number | null = null;
      let dispSampleCount = dispPool.length;

      if (dispPool.length >= 2) {
        const vals = dispPool.map((e) => e.value);
        const hi = Math.max(...vals);
        const lo = Math.min(...vals);
        const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
        const variance = vals.reduce((s, v) => s + (v - avg) * (v - avg), 0) / vals.length;
        const std = Math.sqrt(variance);
        dispHigh = hi;
        dispLow = lo;
        if (lo > 0) {
          dispersionRatio = Number((hi / lo).toFixed(2));
          dispersionSpreadPct = Number((((hi - lo) / lo) * 100).toFixed(1));
        }
        if (avg > 0) {
          dispersionCvPct = Number(((std / avg) * 100).toFixed(1));
        }
      } else if (globalHigh > 0 && globalLow > 0 && globalHigh >= globalLow && i === sortedPrices.length - 1) {
        dispHigh = globalHigh;
        dispLow = globalLow;
        dispersionRatio = Number((globalHigh / globalLow).toFixed(2));
        dispersionSpreadPct = Number((((globalHigh - globalLow) / globalLow) * 100).toFixed(1));
        dispSampleCount = Math.max(dispSampleCount, 2);
      }

      // C) ② 30일 수정 모멘텀 (Revision Ratio): 최근 30일(공백 시 60일 확장) 상향 vs 하향 리포트 비율
      const countWindow = (winDays: number) => {
        const wEvents = events.slice(0, evCursor).filter((e) => barTs - e.ts <= winDays * DAY_MS);
        const wBroker = wEvents.filter((e) => !e.isConsensus);
        const pool = wBroker.length > 0 ? wBroker : wEvents;
        let u = 0;
        let d = 0;
        let fu = 0;
        let fd = 0;
        for (const re of pool) {
          if (re.direction > 0) {
            u += 1;
            if (re.isForeign) fu += 1;
          } else if (re.direction < 0) {
            d += 1;
            if (re.isForeign) fd += 1;
          }
        }
        return { u, d, fu, fd, total: u + d };
      };

      let revWindowDays = 30;
      let rc = countWindow(30);
      if (rc.total === 0) {
        const rc60 = countWindow(60);
        if (rc60.total > 0) {
          rc = rc60;
          revWindowDays = 60;
        }
      }

      const upCnt = rc.u;
      const downCnt = rc.d;
      const fUpCnt = rc.fu;
      const fDownCnt = rc.fd;
      const totalRev = rc.total;
      const revisionRatio = totalRev > 0 ? Number((((upCnt - downCnt) / totalRev) * 100).toFixed(1)) : 0;
      const revUpSharePct = totalRev > 0 ? Number(((upCnt / totalRev) * 100).toFixed(1)) : 50;

      series.push({
        date: barDate,
        price: bar.close,
        targetMA5: ma5 !== null ? Number(ma5.toFixed(2)) : null,
        upsidePct,
        dispersionSpreadPct,
        dispersionRatio,
        dispersionCvPct,
        dispHigh,
        dispLow,
        dispSampleCount,
        revisionRatio,
        revPos: revisionRatio > 0 ? revisionRatio : 0,
        revNeg: revisionRatio < 0 ? revisionRatio : 0,
        revUpSharePct,
        revWindowDays,
        revUpCount: upCnt,
        revDownCount: downCnt,
        revTotalCount: totalRev,
        revForeignUp: fUpCnt,
        revForeignDown: fDownCnt,
      });
    }

    // 4. ③ 괴리율(Upside Potential) 역사적 밴드 (평균 / +1σ 상단 / -1σ 하단)
    const upsideVals = series
      .map((s) => s.upsidePct)
      .filter((v): v is number => v !== null && !isNaN(v));
    let upsideMean = 0;
    let upsideUpper = 50;
    let upsideLower = 15;
    if (upsideVals.length >= 2) {
      upsideMean = upsideVals.reduce((s, v) => s + v, 0) / upsideVals.length;
      const variance = upsideVals.reduce((s, v) => s + (v - upsideMean) * (v - upsideMean), 0) / upsideVals.length;
      const std = Math.sqrt(variance);
      upsideUpper = Number((upsideMean + std).toFixed(1));
      upsideLower = Number((upsideMean - std).toFixed(1));
      upsideMean = Number(upsideMean.toFixed(1));
    } else if (upsideVals.length === 1) {
      upsideMean = upsideVals[0];
      upsideUpper = Number((upsideMean + 20).toFixed(1));
      upsideLower = Number((upsideMean - 20).toFixed(1));
    }

    // 최신 스냅샷 및 전략 시그널 판정
    const latest = series[series.length - 1];
    const prev5Bar = series[Math.max(0, series.length - 6)];
    const prev15Bar = series[Math.max(0, series.length - 16)];

    // ① 분산도 시그널
    const latestRatio =
      latest.dispersionRatio ??
      (globalHigh > 0 && globalLow > 0 ? Number((globalHigh / globalLow).toFixed(2)) : null);
    const latestSpreadPct =
      latest.dispersionSpreadPct ??
      (globalHigh > 0 && globalLow > 0 ? Number((((globalHigh - globalLow) / globalLow) * 100).toFixed(1)) : null);

    let dispStatus: { label: string; color: string; hint: string } = {
      label: '표본 부족',
      color: 'text-gray-400 border-gray-700 bg-gray-900',
      hint: '최근 90일 개별 리포트 2건 이상 필요',
    };
    if (latestRatio !== null && latestSpreadPct !== null) {
      if (latestRatio >= 2.5 || latestSpreadPct >= 150) {
        dispStatus = {
          label: `🔥 극단 확산 (${latestRatio.toFixed(2)}배)`,
          color: 'text-amber-300 border-amber-500/60 bg-amber-950/60',
          hint: '의견 양극단·변곡점 구간 → 추격보다 분할 매수/매도 유리',
        };
      } else if (latestSpreadPct <= 30) {
        dispStatus = {
          label: `🎯 의견 수렴 (${latestSpreadPct.toFixed(0)}%)`,
          color: 'text-purple-300 border-purple-500/60 bg-purple-950/60',
          hint: '목표가 격차 30% 이내 수렴 → 추세 말기(고점) 또는 진바닥 경계',
        };
      } else {
        dispStatus = {
          label: `⚖️ 정상 분산 (${latestRatio.toFixed(2)}배)`,
          color: 'text-sky-300 border-sky-500/50 bg-sky-950/50',
          hint: '최고·최저 목표가가 정상 범위 내 분포 중',
        };
      }
    }

    // ② 30일 수정 모멘텀 시그널
    let revStatus: { label: string; color: string; hint: string } = {
      label: '중립 · 관망 (0%)',
      color: 'text-gray-300 border-gray-700 bg-gray-900',
      hint: '최근 30일 상향/하향 수정 균형 또는 리포트 공백',
    };
    if (latest.revTotalCount > 0) {
      const r = latest.revisionRatio;
      const wasWorse = prev15Bar && prev15Bar.revisionRatio < r - 15 && r < 0;
      if (r >= 50) {
        revStatus = {
          label: `🚀 강한 상향 동조화 (+${r.toFixed(0)}%)`,
          color: 'text-rose-300 border-rose-500/60 bg-rose-950/60',
          hint: `최근 30일 상향 ${latest.revUpCount}건 vs 하향 ${latest.revDownCount}건 — 상향 추세 가속`,
        };
      } else if (r > 0) {
        revStatus = {
          label: `📈 상향 우위 (+${r.toFixed(0)}%)`,
          color: 'text-emerald-300 border-emerald-500/60 bg-emerald-950/60',
          hint: `최근 30일 상향 ${latest.revUpCount}건 vs 하향 ${latest.revDownCount}건`,
        };
      } else if (wasWorse) {
        revStatus = {
          label: `🔄 하향 둔화 · 바닥 탐색 (${r.toFixed(0)}%)`,
          color: 'text-amber-300 border-amber-500/60 bg-amber-950/60',
          hint: '하향 일변도에서 하향 압력이 둔화 중 — 악재 선반영 바닥 신호 주시',
        };
      } else if (r <= -50) {
        revStatus = {
          label: `📉 하향 집중 · 악재 반영 (${r.toFixed(0)}%)`,
          color: 'text-blue-300 border-blue-500/60 bg-blue-950/60',
          hint: `상향 ${latest.revUpCount} vs 하향 ${latest.revDownCount} — 하향 둔화 전환 시점 대기`,
        };
      } else {
        revStatus = {
          label: `↘ 하향 우위 (${r.toFixed(0)}%)`,
          color: 'text-sky-300 border-sky-600/50 bg-sky-950/50',
          hint: `최근 30일 상향 ${latest.revUpCount}건 vs 하향 ${latest.revDownCount}건`,
        };
      }
    }

    // ③ 5MA 괴리율 밴드 시그널
    const ma5ReboundingOrFlat =
      latest.targetMA5 !== null &&
      prev5Bar?.targetMA5 !== null &&
      latest.targetMA5 >= prev5Bar.targetMA5 * 0.995;

    let upsideStatus: { label: string; color: string; hint: string } = {
      label: '괴리율 산출 불가',
      color: 'text-gray-400 border-gray-700 bg-gray-900',
      hint: '목표가 데이터 부족',
    };
    if (latest.upsidePct !== null) {
      const up = latest.upsidePct;
      if (up >= Math.max(upsideUpper, 50) && ma5ReboundingOrFlat) {
        upsideStatus = {
          label: `💎 역사적 상단 + 5MA 안정 (+${up.toFixed(1)}%)`,
          color: 'text-emerald-300 border-emerald-400/70 bg-emerald-950/70',
          hint: `괴리율 상단(${upsideUpper}%) 돌파 + 5MA 횡보/반등 → 손익비 우수 타점`,
        };
      } else if (up >= upsideUpper || up >= 50) {
        upsideStatus = {
          label: `🔥 과매도 상단 구간 (+${up.toFixed(1)}%)`,
          color: 'text-amber-300 border-amber-500/60 bg-amber-950/60',
          hint: `역사적 상단 밴드(${upsideUpper}%) 이상 — 5MA 횡보/반등 전환 확인 시 진입 유리`,
        };
      } else if (up <= upsideLower || up <= 20) {
        upsideStatus = {
          label: `⚠️ 하단 수렴 · 여력 축소 (${up >= 0 ? '+' : ''}${up.toFixed(1)}%)`,
          color: 'text-rose-300 border-rose-500/60 bg-rose-950/60',
          hint: `역사적 하단(${upsideLower}%) 근접 — 단기 차익실현/추격 주의`,
        };
      } else {
        upsideStatus = {
          label: `📊 정상 밴드 (${up >= 0 ? '+' : ''}${up.toFixed(1)}%)`,
          color: 'text-cyan-300 border-cyan-500/50 bg-cyan-950/50',
          hint: `밴드 하단 ${upsideLower}% ~ 평균 ${upsideMean}% ~ 상단 ${upsideUpper}%`,
        };
      }
    }

    // Y축 도메인 계산
    const pricesOnly = series.map((s) => s.price);
    const minP = Math.min(...pricesOnly);
    const maxP = Math.max(...pricesOnly);
    const pPad = Math.max((maxP - minP) * 0.08, maxP * 0.02);

    const dispVals = series
      .map((s) => s.dispersionSpreadPct)
      .filter((v): v is number => v !== null && !isNaN(v));
    const maxDisp = dispVals.length > 0 ? Math.max(160, Math.ceil(Math.max(...dispVals) * 1.15)) : 160;

    const minUp = upsideVals.length > 0 ? Math.floor(Math.min(...upsideVals, upsideLower, 0) - 5) : 0;
    const maxUp = upsideVals.length > 0 ? Math.ceil(Math.max(...upsideVals, upsideUpper, 55) + 8) : 80;

    return {
      series,
      latest,
      latestRatio,
      latestSpreadPct,
      upsideMean,
      upsideUpper,
      upsideLower,
      dispStatus,
      revStatus,
      upsideStatus,
      priceDomain: [Math.max(0, Math.floor(minP - pPad)), Math.ceil(maxP + pPad)] as [number, number],
      dispDomain: [0, maxDisp] as [number, number],
      upsideDomain: [minUp, maxUp] as [number, number],
      totalEvents: events.length,
    };
  }, [priceData, fundamentals]);

  if (!analytics) {
    return null;
  }

  const { series, latest, latestRatio, latestSpreadPct, upsideMean, upsideUpper, upsideLower } = analytics;
  const gridColsClass =
    activeCharts.length === 1
      ? 'grid-cols-1'
      : activeCharts.length === 2
      ? 'grid-cols-1 xl:grid-cols-2'
      : 'grid-cols-1 xl:grid-cols-2';

  return (
    <div className="mt-3 bg-[#0d1017] border border-slate-800 rounded-xl p-3 space-y-3">
      {/* 상단 헤더 & 2개/3개 지표 차트 전환 바 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-extrabold text-white">
            🧭 목표가 퀀트 전략 지표 × 주가 비교 차트
          </span>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-950/80 border border-indigo-500/40 text-indigo-200 font-bold">
            표본 리포트 {analytics.totalEvents}건 · 거래일 {series.length}일
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1 text-[11px]">
          <button
            type="button"
            onClick={() => toggleChart('dispersion')}
            className={`px-2 py-1 rounded-lg font-bold border cursor-pointer transition ${
              activeCharts.includes('dispersion')
                ? 'bg-amber-600/90 border-amber-300 text-slate-950'
                : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
            }`}
          >
            {activeCharts.includes('dispersion') ? '✓ ' : '+ '}① 분산도(Dispersion)
          </button>
          <button
            type="button"
            onClick={() => toggleChart('revision')}
            className={`px-2 py-1 rounded-lg font-bold border cursor-pointer transition ${
              activeCharts.includes('revision')
                ? 'bg-rose-600/90 border-rose-300 text-white'
                : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
            }`}
          >
            {activeCharts.includes('revision') ? '✓ ' : '+ '}② 수정 모멘텀(Revision)
          </button>
          <button
            type="button"
            onClick={() => toggleChart('upside')}
            className={`px-2 py-1 rounded-lg font-bold border cursor-pointer transition ${
              activeCharts.includes('upside')
                ? 'bg-emerald-600/90 border-emerald-300 text-white'
                : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
            }`}
          >
            {activeCharts.includes('upside') ? '✓ ' : '+ '}③ 괴리율(Upside) 밴드
          </button>
          <button
            type="button"
            onClick={() =>
              applyPreset(
                activeCharts.length === 3 ? ['revision', 'upside'] : ['dispersion', 'revision', 'upside']
              )
            }
            className="px-2 py-1 rounded-lg font-bold border bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200 cursor-pointer transition"
          >
            {activeCharts.length === 3 ? '2개 기본 보기' : '전체 3개 보기'}
          </button>
        </div>
      </div>

      {/* 3대 퀀트 지표 실시간 시그널 요약 카드 (클릭 시 차트 토글) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        {/* 카드 ① 분산도 */}
        <div
          onClick={() => toggleChart('dispersion')}
          title="클릭하여 ① 목표가 분산도 × 주가 차트를 표시/숨김"
          className={`rounded-lg p-2.5 border cursor-pointer transition ${
            activeCharts.includes('dispersion')
              ? 'bg-[#17150e] border-amber-500/60 shadow'
              : 'bg-[#11141c] border-slate-800 hover:border-slate-600'
          }`}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-extrabold text-amber-300">① 목표가 분산도 (Dispersion)</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${analytics.dispStatus.color}`}>
              {analytics.dispStatus.label}
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-2 font-mono">
            <span className="text-sm font-black text-white">
              {latestSpreadPct !== null ? `${latestSpreadPct.toFixed(1)}%` : '-'}
            </span>
            <span className="text-[10px] text-amber-200/80">
              {latestRatio !== null ? `최고/최저 ${latestRatio.toFixed(2)}배` : ''}
              {latest.dispersionCvPct !== null ? ` · CV ${latest.dispersionCvPct}%` : ''}
            </span>
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5 leading-snug">{analytics.dispStatus.hint}</div>
        </div>

        {/* 카드 ② 수정 모멘텀 */}
        <div
          onClick={() => toggleChart('revision')}
          title="클릭하여 ② 30일 수정 모멘텀 × 주가 차트를 표시/숨김"
          className={`rounded-lg p-2.5 border cursor-pointer transition ${
            activeCharts.includes('revision')
              ? 'bg-[#191017] border-rose-500/60 shadow'
              : 'bg-[#11141c] border-slate-800 hover:border-slate-600'
          }`}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-extrabold text-rose-300">② 30일 수정 모멘텀 (Revision)</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${analytics.revStatus.color}`}>
              {analytics.revStatus.label}
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-2 font-mono">
            <span
              className={`text-sm font-black ${
                latest.revisionRatio > 0
                  ? 'text-rose-400'
                  : latest.revisionRatio < 0
                  ? 'text-blue-400'
                  : 'text-gray-300'
              }`}
            >
              {latest.revisionRatio > 0 ? '+' : ''}
              {latest.revisionRatio.toFixed(0)}%
            </span>
            <span className="text-[10px] text-slate-300">
              상향 <strong className="text-rose-300">▲{latest.revUpCount}</strong> · 하향{' '}
              <strong className="text-blue-300">▼{latest.revDownCount}</strong>
              {(latest.revForeignUp > 0 || latest.revForeignDown > 0) && (
                <span className="text-purple-300 ml-1">
                  (🌐▲{latest.revForeignUp}/▼{latest.revForeignDown})
                </span>
              )}
            </span>
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5 leading-snug">{analytics.revStatus.hint}</div>
        </div>

        {/* 카드 ③ 괴리율 밴드 */}
        <div
          onClick={() => toggleChart('upside')}
          title="클릭하여 ③ 5MA 괴리율 밴드 × 주가 차트를 표시/숨김"
          className={`rounded-lg p-2.5 border cursor-pointer transition ${
            activeCharts.includes('upside')
              ? 'bg-[#0d1917] border-emerald-500/60 shadow'
              : 'bg-[#11141c] border-slate-800 hover:border-slate-600'
          }`}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-extrabold text-emerald-300">③ 5MA 괴리율 (Upside) 밴드</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded border font-bold ${analytics.upsideStatus.color}`}>
              {analytics.upsideStatus.label}
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-2 font-mono">
            <span className="text-sm font-black text-emerald-300">
              {latest.upsidePct !== null ? `${latest.upsidePct >= 0 ? '+' : ''}${latest.upsidePct.toFixed(1)}%` : '-'}
            </span>
            <span className="text-[10px] text-slate-300">
              하단 {upsideLower}% · 평균 {upsideMean}% · 상단 <strong className="text-amber-300">{upsideUpper}%</strong>
            </span>
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5 leading-snug">{analytics.upsideStatus.hint}</div>
        </div>
      </div>

      {/* 주가 비교 듀얼 축 차트 그리드 */}
      <div className={`grid ${gridColsClass} gap-3`}>
        {/* 차트 ①: 목표가 분산도(Dispersion) vs 주가 */}
        {activeCharts.includes('dispersion') && (
          <div className="bg-[#090c12] border border-amber-500/30 rounded-xl p-2.5 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-1 mb-1.5">
              <div className="text-xs font-extrabold text-amber-200">
                ① 주가(좌) vs 목표가 분산도 괴리폭(우 · %) — 수축(≤30%) · 발산(≥150%)
              </div>
              <div className="flex items-center gap-2 text-[10px]">
                <span className="text-sky-400 font-bold">━ 주가</span>
                <span className="text-amber-400 font-bold">▮ 분산 괴리폭(%)</span>
              </div>
            </div>
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={series} margin={{ top: 8, right: 6, left: 2, bottom: 2 }}>
                  <defs>
                    <linearGradient id="dispAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.42} />
                      <stop offset="95%" stopColor="#f59e0b" stopOpacity={0.04} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: '#94a3b8', fontSize: 10 }}
                    tickFormatter={(v) => String(v).slice(5)}
                    minTickGap={28}
                  />
                  <YAxis
                    yAxisId="price"
                    orientation="left"
                    domain={analytics.priceDomain}
                    tick={{ fill: '#38bdf8', fontSize: 10 }}
                    tickFormatter={(v) => (currency === 'USD' ? `$${v}` : Math.round(v).toLocaleString())}
                    width={58}
                  />
                  <YAxis
                    yAxisId="metric"
                    orientation="right"
                    domain={analytics.dispDomain}
                    tick={{ fill: '#fbbf24', fontSize: 10 }}
                    tickFormatter={(v) => `${Math.round(v)}%`}
                    width={46}
                  />
                  <ReferenceLine
                    yAxisId="metric"
                    y={150}
                    stroke="#f97316"
                    strokeDasharray="4 3"
                    label={{ value: '확산 2.5x(150%)', position: 'insideTopRight', fill: '#fb923c', fontSize: 9 }}
                  />
                  <ReferenceLine
                    yAxisId="metric"
                    y={30}
                    stroke="#a855f7"
                    strokeDasharray="4 3"
                    label={{ value: '수렴 30%', position: 'insideBottomRight', fill: '#c084fc', fontSize: 9 }}
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const pt = payload[0]?.payload;
                      return (
                        <div className="bg-[#0b1120]/95 border border-amber-500/50 rounded-lg p-2.5 text-[11px] shadow-xl space-y-1">
                          <div className="font-mono font-bold text-slate-300 border-b border-slate-700 pb-1">
                            {symbol} · {label}
                          </div>
                          <div className="text-sky-300 font-mono font-bold">주가: {formatPrice(pt.price)}</div>
                          <div className="text-amber-300 font-mono font-bold">
                            분산 괴리폭: {pt.dispersionSpreadPct !== null ? `${pt.dispersionSpreadPct}%` : '-'}
                            {pt.dispersionRatio !== null ? ` (${pt.dispersionRatio.toFixed(2)}배)` : ''}
                          </div>
                          {pt.dispHigh && pt.dispLow && (
                            <div className="text-slate-300 font-mono text-[10px]">
                              최고 {formatPrice(pt.dispHigh)} / 최저 {formatPrice(pt.dispLow)} (표본 {pt.dispSampleCount}건)
                            </div>
                          )}
                          {pt.dispersionCvPct !== null && (
                            <div className="text-slate-400 font-mono text-[10px]">
                              표준편차 비율(CV): {pt.dispersionCvPct}%
                            </div>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Area
                    yAxisId="metric"
                    type="monotone"
                    dataKey="dispersionSpreadPct"
                    stroke="#f59e0b"
                    strokeWidth={1.8}
                    fill="url(#dispAreaGrad)"
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="price"
                    type="monotone"
                    dataKey="price"
                    stroke="#38bdf8"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* 차트 ②: 30일 수정 모멘텀(Revision Ratio) vs 주가 */}
        {activeCharts.includes('revision') && (
          <div className="bg-[#090c12] border border-rose-500/40 rounded-xl p-2.5 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
              <div className="text-xs font-extrabold text-rose-200">
                ② 주가(좌) vs 최근 {latest.revWindowDays}일 수정 모멘텀 Revision Ratio(우 · %)
              </div>
              <div className="flex items-center gap-2 text-[10px]">
                <span className="text-sky-400 font-bold">━ 주가</span>
                <span className="text-rose-400 font-bold">▲ 상향우위(+)</span>
                <span className="text-blue-400 font-bold">▼ 하향우위(-)</span>
              </div>
            </div>

            {/* 최근 30일 상향 vs 하향 비율 게이지 바 */}
            <div className="mb-1.5 flex items-center gap-2 text-[10px] font-mono">
              <span className="text-rose-300 font-bold whitespace-nowrap">
                ▲상향 {latest.revUpCount}건 ({latest.revTotalCount > 0 ? latest.revUpSharePct.toFixed(0) : 0}%)
              </span>
              <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden flex">
                <div
                  className="bg-rose-500 h-full transition-all"
                  style={{ width: `${latest.revTotalCount > 0 ? latest.revUpSharePct : 50}%` }}
                />
                <div
                  className="bg-blue-500 h-full transition-all"
                  style={{ width: `${latest.revTotalCount > 0 ? 100 - latest.revUpSharePct : 50}%` }}
                />
              </div>
              <span className="text-blue-300 font-bold whitespace-nowrap">
                ▼하향 {latest.revDownCount}건 ({latest.revTotalCount > 0 ? (100 - latest.revUpSharePct).toFixed(0) : 0}%)
              </span>
            </div>

            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={series} margin={{ top: 8, right: 6, left: 2, bottom: 2 }}>
                  <defs>
                    <linearGradient id="revPosAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.55} />
                      <stop offset="95%" stopColor="#f43f5e" stopOpacity={0.05} />
                    </linearGradient>
                    <linearGradient id="revNegAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.08} />
                      <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.58} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: '#94a3b8', fontSize: 10 }}
                    tickFormatter={(v) => String(v).slice(5)}
                    minTickGap={28}
                  />
                  <YAxis
                    yAxisId="price"
                    orientation="left"
                    domain={analytics.priceDomain}
                    tick={{ fill: '#38bdf8', fontSize: 10 }}
                    tickFormatter={(v) => (currency === 'USD' ? `$${v}` : Math.round(v).toLocaleString())}
                    width={58}
                  />
                  <YAxis
                    yAxisId="metric"
                    orientation="right"
                    domain={[-100, 100]}
                    ticks={[-100, -50, 0, 50, 100]}
                    tick={{ fill: '#fda4af', fontSize: 10 }}
                    tickFormatter={(v) => `${v > 0 ? '+' : ''}${v}%`}
                    width={46}
                  />
                  <ReferenceLine yAxisId="metric" y={0} stroke="#94a3b8" strokeWidth={1.2} />
                  <ReferenceLine yAxisId="metric" y={50} stroke="#f43f5e" strokeDasharray="3 3" strokeOpacity={0.55} />
                  <ReferenceLine yAxisId="metric" y={-50} stroke="#3b82f6" strokeDasharray="3 3" strokeOpacity={0.55} />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const pt = payload[0]?.payload;
                      return (
                        <div className="bg-[#0b1120]/95 border border-rose-500/50 rounded-lg p-2.5 text-[11px] shadow-xl space-y-1">
                          <div className="font-mono font-bold text-slate-300 border-b border-slate-700 pb-1">
                            {symbol} · {label} ({pt.revWindowDays}일 기준)
                          </div>
                          <div className="text-sky-300 font-mono font-bold">주가: {formatPrice(pt.price)}</div>
                          <div
                            className={`font-mono font-bold ${
                              pt.revisionRatio > 0
                                ? 'text-rose-300'
                                : pt.revisionRatio < 0
                                ? 'text-blue-300'
                                : 'text-slate-300'
                            }`}
                          >
                            수정 모멘텀(Net): {pt.revisionRatio > 0 ? '+' : ''}
                            {pt.revisionRatio}% (상향비율 {pt.revUpSharePct}%)
                          </div>
                          <div className="text-slate-300 font-mono text-[10px]">
                            상향 ▲{pt.revUpCount}건 vs 하향 ▼{pt.revDownCount}건 (총 {pt.revTotalCount}건)
                          </div>
                          {(pt.revForeignUp > 0 || pt.revForeignDown > 0) && (
                            <div className="text-purple-300 font-mono text-[10px]">
                              🌐 외국계 IB: 상향 ▲{pt.revForeignUp} / 하향 ▼{pt.revForeignDown}
                            </div>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Area
                    yAxisId="metric"
                    type="monotone"
                    dataKey="revPos"
                    baseValue={0}
                    stroke="#f43f5e"
                    strokeWidth={1.6}
                    fill="url(#revPosAreaGrad)"
                    isAnimationActive={false}
                  />
                  <Area
                    yAxisId="metric"
                    type="monotone"
                    dataKey="revNeg"
                    baseValue={0}
                    stroke="#3b82f6"
                    strokeWidth={1.6}
                    fill="url(#revNegAreaGrad)"
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="metric"
                    type="monotone"
                    dataKey="revisionRatio"
                    stroke="#fda4af"
                    strokeWidth={1.5}
                    strokeDasharray="2 2"
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="price"
                    type="monotone"
                    dataKey="price"
                    stroke="#38bdf8"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* 차트 ③: 목표가 5MA 괴리율(Upside Potential) 밴드 vs 주가 */}
        {activeCharts.includes('upside') && (
          <div className="bg-[#090c12] border border-emerald-500/30 rounded-xl p-2.5 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-1 mb-1.5">
              <div className="text-xs font-extrabold text-emerald-200">
                ③ 주가(좌) vs 목표가 5MA 괴리율 밴드(우 · %) — 상단 {upsideUpper}% · 하단 {upsideLower}%
              </div>
              <div className="flex items-center gap-2 text-[10px]">
                <span className="text-sky-400 font-bold">━ 주가</span>
                <span className="text-emerald-400 font-bold">▮ 5MA 괴리율(%)</span>
              </div>
            </div>
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={series} margin={{ top: 8, right: 6, left: 2, bottom: 2 }}>
                  <defs>
                    <linearGradient id="upsideAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.42} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0.04} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: '#94a3b8', fontSize: 10 }}
                    tickFormatter={(v) => String(v).slice(5)}
                    minTickGap={28}
                  />
                  <YAxis
                    yAxisId="price"
                    orientation="left"
                    domain={analytics.priceDomain}
                    tick={{ fill: '#38bdf8', fontSize: 10 }}
                    tickFormatter={(v) => (currency === 'USD' ? `$${v}` : Math.round(v).toLocaleString())}
                    width={58}
                  />
                  <YAxis
                    yAxisId="metric"
                    orientation="right"
                    domain={analytics.upsideDomain}
                    tick={{ fill: '#34d399', fontSize: 10 }}
                    tickFormatter={(v) => `${Math.round(v)}%`}
                    width={46}
                  />
                  <ReferenceLine
                    yAxisId="metric"
                    y={upsideUpper}
                    stroke="#f59e0b"
                    strokeDasharray="4 3"
                    label={{ value: `상단 +1σ (${upsideUpper}%)`, position: 'insideTopRight', fill: '#fbbf24', fontSize: 9 }}
                  />
                  <ReferenceLine
                    yAxisId="metric"
                    y={upsideMean}
                    stroke="#94a3b8"
                    strokeDasharray="3 3"
                    label={{ value: `평균 (${upsideMean}%)`, position: 'insideRight', fill: '#cbd5e1', fontSize: 9 }}
                  />
                  <ReferenceLine
                    yAxisId="metric"
                    y={upsideLower}
                    stroke="#f43f5e"
                    strokeDasharray="4 3"
                    label={{ value: `하단 -1σ (${upsideLower}%)`, position: 'insideBottomRight', fill: '#fb7185', fontSize: 9 }}
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const pt = payload[0]?.payload;
                      return (
                        <div className="bg-[#0b1120]/95 border border-emerald-500/50 rounded-lg p-2.5 text-[11px] shadow-xl space-y-1">
                          <div className="font-mono font-bold text-slate-300 border-b border-slate-700 pb-1">
                            {symbol} · {label}
                          </div>
                          <div className="text-sky-300 font-mono font-bold">주가: {formatPrice(pt.price)}</div>
                          <div className="text-amber-300 font-mono font-bold">
                            목표가 5MA: {pt.targetMA5 ? formatPrice(pt.targetMA5) : '-'}
                          </div>
                          <div className="text-emerald-300 font-mono font-bold">
                            괴리율(상승여력): {pt.upsidePct !== null ? `${pt.upsidePct >= 0 ? '+' : ''}${pt.upsidePct}%` : '-'}
                          </div>
                          <div className="text-slate-400 font-mono text-[10px]">
                            밴드: 하단 {upsideLower}% · 평균 {upsideMean}% · 상단 {upsideUpper}%
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Area
                    yAxisId="metric"
                    type="monotone"
                    dataKey="upsidePct"
                    stroke="#10b981"
                    strokeWidth={1.8}
                    fill="url(#upsideAreaGrad)"
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="price"
                    type="monotone"
                    dataKey="price"
                    stroke="#38bdf8"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
