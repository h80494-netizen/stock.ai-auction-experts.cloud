import React, { useState, useEffect, useRef, useMemo } from 'react';
import KISChart from './KISChart';
import TargetQuantIndicatorCharts from './TargetQuantIndicatorCharts';
import AutocompleteSearch from './AutocompleteSearch';

const targetCache: Record<string, any> = {};

const MOCK_TARGET_LABELS = ['1개월전 목표가', '15일전 목표가', '현재 목표가', '저장된 목표가'];

function isMockTargetRow(h: any): boolean {
  if (!h) return true;
  const txt = String(h.text || '');
  if (MOCK_TARGET_LABELS.some((lbl) => txt.includes(lbl))) return true;
  if (h.broker === '저장') return true;
  return false;
}

function parseNumericTarget(h: any): number {
  const direct = Number(h?.value || h?.daily_mean || 0);
  if (!isNaN(direct) && direct > 0) return direct;
  const txt = String(h?.text || '');
  const rhs = txt.includes(':') ? txt.split(':').slice(1).join(':') : txt;
  const parts = rhs.match(/[\d,]+(?:\.\d+)?/g);
  if (!parts || parts.length === 0) return 0;
  const parsed = parseFloat(parts[0].replace(/,/g, ''));
  return isNaN(parsed) ? 0 : parsed;
}

function inferCountry(ticker: string): 'KR' | 'US' | 'JP' | 'CN' {
  const tStr = String(ticker || '').trim();
  if (tStr.endsWith('.KS') || tStr.endsWith('.KQ') || tStr.startsWith('KRX:') || (/^\d{6}$/.test(tStr))) {
    return 'KR';
  }
  if (tStr.endsWith('.T')) return 'JP';
  if (tStr.endsWith('.SS') || tStr.endsWith('.SZ')) return 'CN';
  return 'US';
}

/**
 * 목표가 5일 이동평균(MA5) vs 최근 발표 목표가 기준 UP / DOWN 단일 판정 엔진
 * - 최근 목표가 > 5일 MA -> UP (상승)
 * - 최근 목표가 < 5일 MA -> DOWN (하락)
 * - 동일 -> FLAT (보합)
 */
function computeTargetMetrics(fund: any, ticker: string) {
  const country = inferCountry(ticker);
  const isKr = country === 'KR';
  const rawList: any[] = Array.isArray(fund?.target_history) ? fund.target_history : [];

  const cleanedHistory = rawList
    .filter((h) => !isMockTargetRow(h) && Boolean(h?.time))
    .map((h) => ({
      ...h,
      value: parseNumericTarget(h),
    }))
    .filter((h) => h.value > 0)
    .sort((a, b) => String(a.time).localeCompare(String(b.time)));

  // 같은 날 복수 목표가(items)도 각각 개별 건으로 펼쳐서 최근 5개 목표가 평균(5MA) 산출
  const flatIndividualVals: number[] = [];
  for (const row of cleanedHistory) {
    if (Array.isArray(row.items) && row.items.length > 0) {
      for (const si of row.items) {
        const sv = Number(si?.value || 0);
        if (sv > 0) flatIndividualVals.push(sv);
      }
    } else if (row.value > 0) {
      flatIndividualVals.push(Number(row.value));
    }
  }

  let targetMA5 = Number(fund?.target_ma5 || 0);
  let latestTarget = Number(fund?.latest_target || 0);

  if (flatIndividualVals.length > 0) {
    const rawLatest = Number(cleanedHistory[cleanedHistory.length - 1]?.value || flatIndividualVals[flatIndividualVals.length - 1]);
    const maSlice = flatIndividualVals.slice(-5);
    const rawMa5 = maSlice.reduce((acc, v) => acc + v, 0) / maSlice.length;
    latestTarget = isKr ? Math.round(rawLatest) : Math.round(rawLatest * 100) / 100;
    targetMA5 = isKr ? Math.round(rawMa5) : Math.round(rawMa5 * 100) / 100;
  } else {
    const fallback = Number(fund?.targetMean || 0);
    latestTarget = fallback;
    targetMA5 = 0;
  }

  let trend: 'UP' | 'DOWN' | 'FLAT' = 'FLAT';
  if (latestTarget > 0 && targetMA5 > 0) {
    if (latestTarget > targetMA5) trend = 'UP';
    else if (latestTarget < targetMA5) trend = 'DOWN';
    else trend = 'FLAT';
  }

  const latestTargetDate = cleanedHistory.length > 0 ? String(cleanedHistory[cleanedHistory.length - 1].time || '') : '';
  const foreignReports: any[] = Array.isArray(fund?.foreign_target_reports) ? fund.foreign_target_reports : [];

  return {
    country,
    cleanedHistory,
    targetMA5,
    latestTarget,
    target1mAgo: targetMA5,
    currentTarget: latestTarget > 0 ? latestTarget : Number(fund?.targetMean || 0),
    consensusMean: Number(fund?.targetMean || 0),
    globalTargetMean: Number(fund?.global_target_mean || 0),
    globalTargetLow: Number(fund?.global_target_low || 0),
    globalTargetHigh: Number(fund?.global_target_high || 0),
    foreignCount: foreignReports.length,
    trend,
    latestTargetDate,
  };
}

interface TargetAnalysisProps {
  stocks?: any[];
  globalStocks?: any[];
  onNavigateToStock?: (ticker: string) => void;
  globalSearchTicker?: string;
  setGlobalSearchTicker?: (ticker: string) => void;
}

export default function TargetAnalysis({
  stocks = [],
  globalStocks = [],
  onNavigateToStock,
  globalSearchTicker,
  setGlobalSearchTicker,
}: TargetAnalysisProps) {
  const [targetData, setTargetData] = useState<any[]>([]);
  const [loadingCount, setLoadingCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [filter, setFilter] = useState<'ALL' | 'UP' | 'DOWN'>('ALL');
  const [countryFilter, setCountryFilter] = useState<'ALL' | 'KR' | 'US' | 'JP' | 'CN'>('ALL');
  const [reportScope, setReportScope] = useState<'ALL' | 'FOREIGN' | 'DOMESTIC'>('ALL');
  const [selectedStock, setSelectedStock] = useState<any | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [cacheLoaded, setCacheLoaded] = useState(false);
  const [mobilePane, setMobilePane] = useState<'list' | 'chart'>('list');

  const activeRequestTickerRef = useRef<string>('');
  const [chartData, setChartData] = useState<any[]>([]);
  const [chartPeriod, setChartPeriod] = useState<'6M' | '1Y'>('1Y');

  // Load cleaned cache on mount (합성 모의데이터 3건 제거된 실전 캐시만 반영)
  useEffect(() => {
    const loadCache = async () => {
      try {
        const res = await fetch('/api/targets/cache', { cache: 'no-store' });
        if (!res.ok) throw new Error(res.statusText || 'API Error');
        const data = await res.json();
        if (data && Object.keys(data).length > 0) {
          Object.entries(data).forEach(([tk, entry]: [string, any]) => {
            if (!entry || typeof entry !== 'object') return;
            const fund = entry.fundamentals || {};
            const m = computeTargetMetrics(fund, tk);
            // 합성 더미가 제거되어 실제 목표가 이력이 비어있는 항목은 재수집 대상로 유지
            if (m.cleanedHistory.length > 0) {
              targetCache[tk] = {
                ...entry,
                targetMA5: m.targetMA5,
                latestTarget: m.latestTarget,
                target1mAgo: m.targetMA5,
                currentTarget: m.currentTarget,
                consensusMean: m.consensusMean,
                globalTargetMean: m.globalTargetMean,
                globalTargetLow: m.globalTargetLow,
                globalTargetHigh: m.globalTargetHigh,
                foreignCount: m.foreignCount,
                trend: m.trend,
                country: m.country,
                latestTargetDate: m.latestTargetDate,
                fundamentals: { ...fund, target_history: m.cleanedHistory },
                hasRealHistory: true,
              };
            }
          });
        }
      } catch (e) {
        console.error('Cache load error', e);
      } finally {
        setCacheLoaded(true);
      }
    };
    loadCache();
  }, []);

  const handleSaveCache = async () => {
    setIsSaving(true);
    try {
      await fetch('/api/targets/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(targetCache),
      });
      alert('데이터가 서버에 성공적으로 저장되었습니다.');
    } catch (e) {
      alert('저장에 실패했습니다.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSearch = async (ticker: string) => {
    if (setGlobalSearchTicker && ticker !== globalSearchTicker) {
      setGlobalSearchTicker(ticker);
    }
    const existing = targetData.find((d) => d.ticker === ticker || d.symbol === ticker);
    if (existing && existing._liveFetched) {
      setSelectedStock(existing);
      return;
    }

    activeRequestTickerRef.current = ticker;
    setIsLoadingDetail(true);
    setChartData([]);
    if (existing) {
      setSelectedStock({ ...existing, fundamentals: { ...(existing.fundamentals || {}), target_history: [] } });
    }

    try {
      const encodedTicker = encodeURIComponent(String(ticker).trim());
      let res = await fetch(`/api/fundamentals/${encodedTicker}`, { cache: 'no-store' });
      if (!res.ok && res.status >= 500) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        res = await fetch(`/api/fundamentals/${encodedTicker}`, { cache: 'no-store' });
      }
      if (!res.ok) {
        alert('서버 오류가 발생했습니다. 잠시 후 다시 시도해주세요.');
        setIsLoadingDetail(false);
        return;
      }
      const fund = await res.json();
      if (fund.error) {
        alert('해당 종목의 데이터가 없습니다.');
        setIsLoadingDetail(false);
        return;
      }
      const resolvedTicker = String(fund.ticker || ticker);
      const m = computeTargetMetrics(fund, resolvedTicker);
      const cleanedFund = { ...fund, target_history: m.cleanedHistory };

      const cacheData = {
        targetMA5: m.targetMA5,
        latestTarget: m.latestTarget,
        target1mAgo: m.targetMA5,
        currentTarget: m.currentTarget,
        consensusMean: m.consensusMean,
        globalTargetMean: m.globalTargetMean,
        globalTargetLow: m.globalTargetLow,
        globalTargetHigh: m.globalTargetHigh,
        foreignCount: m.foreignCount,
        trend: m.trend,
        country: m.country,
        analystCount: fund.analyst_count || 0,
        fundamentals: cleanedFund,
        latestTargetDate: m.latestTargetDate,
        hasRealHistory: m.cleanedHistory.length > 0,
        _liveFetched: true,
      };

      targetCache[resolvedTicker] = cacheData;

      const newEntry = {
        ...(existing || {}),
        ticker: resolvedTicker,
        symbol: resolvedTicker,
        name: fund.name || existing?.name || resolvedTicker,
        ...cacheData,
      };

      setTargetData((prev) => [newEntry, ...prev.filter((p) => p.ticker !== resolvedTicker)]);
      if (activeRequestTickerRef.current === ticker || activeRequestTickerRef.current === resolvedTicker) {
        setSelectedStock(newEntry);
        setIsLoadingDetail(false);
      }
    } catch (e) {
      alert('데이터를 가져오는 중 오류가 발생했습니다.');
      setIsLoadingDetail(false);
    }
  };

  // Sync with globalSearchTicker
  useEffect(() => {
    if (globalSearchTicker && (!selectedStock || selectedStock.ticker !== globalSearchTicker)) {
      handleSearch(globalSearchTicker);
    }
  }, [globalSearchTicker]);

  // Derive unique combined list
  const combinedList = useMemo(() => {
    const all = [...globalStocks, ...stocks];
    const seen = new Set();
    return all.filter((s) => {
      if (!s.ticker) return false;
      if (seen.has(s.ticker)) return false;
      seen.add(s.ticker);
      return true;
    });
  }, [stocks, globalStocks]);

  // Progressive fetch
  useEffect(() => {
    if (combinedList.length === 0 || !cacheLoaded) return;

    const initialData: any[] = [];
    const uncachedStocks: any[] = [];

    combinedList.forEach((stock) => {
      if (targetCache[stock.ticker]?.hasRealHistory) {
        initialData.push({ ...stock, ...targetCache[stock.ticker] });
      } else {
        uncachedStocks.push(stock);
      }
    });

    setTargetData(initialData);
    setTotalCount(combinedList.length);
    setLoadingCount(initialData.length);

    let isMounted = true;

    const fetchQueue = async () => {
      const batchSize = 5;

      for (let i = 0; i < uncachedStocks.length; i += batchSize) {
        if (!isMounted) break;
        const batch = uncachedStocks.slice(i, i + batchSize);

        const promises = batch.map(async (stock) => {
          try {
            const res = await fetch(`/api/fundamentals/${encodeURIComponent(stock.ticker)}`);
            if (!res.ok) return null;
            const fund = await res.json();
            if (fund.error) return null;

            const m = computeTargetMetrics(fund, stock.ticker);
            const cleanedFund = { ...fund, target_history: m.cleanedHistory };

            const cacheData = {
              targetMA5: m.targetMA5,
              latestTarget: m.latestTarget,
              target1mAgo: m.targetMA5,
              currentTarget: m.currentTarget,
              consensusMean: m.consensusMean,
              globalTargetMean: m.globalTargetMean,
              globalTargetLow: m.globalTargetLow,
              globalTargetHigh: m.globalTargetHigh,
              foreignCount: m.foreignCount,
              trend: m.trend,
              country: m.country,
              analystCount: fund.analyst_count || 0,
              fundamentals: cleanedFund,
              latestTargetDate: m.latestTargetDate,
              hasRealHistory: m.cleanedHistory.length > 0,
              _liveFetched: true,
            };

            targetCache[stock.ticker] = cacheData;

            return {
              ...stock,
              ...cacheData,
            };
          } catch (e) {
            return null;
          }
        });

        const batchRes = await Promise.all(promises);
        const validRes = batchRes.filter((r) => r !== null);

        if (isMounted) {
          setTargetData((prev) => {
            const existingMap = new Map(prev.map((p) => [p.ticker, p]));
            validRes.forEach((v: any) => existingMap.set(v.ticker, v));
            return Array.from(existingMap.values());
          });
          setLoadingCount((prev) => Math.min(combinedList.length, prev + batch.length));
        }
      }
    };

    fetchQueue();
    return () => {
      isMounted = false;
    };
  }, [combinedList, cacheLoaded]);

  // Filter and sort
  const filteredData = useMemo(() => {
    let data = [...targetData];
    if (filter === 'UP') data = data.filter((d) => d.trend === 'UP');
    else if (filter === 'DOWN') data = data.filter((d) => d.trend === 'DOWN');

    if (countryFilter !== 'ALL') data = data.filter((d) => d.country === countryFilter);

    return data.sort((a, b) => {
      if (a.latestTargetDate && b.latestTargetDate) {
        const timeDiff = new Date(b.latestTargetDate).getTime() - new Date(a.latestTargetDate).getTime();
        if (timeDiff !== 0) return timeDiff;
      } else if (a.latestTargetDate) return -1;
      else if (b.latestTargetDate) return 1;
      return (b.analystCount || 0) - (a.analystCount || 0) || (b.latestTarget || 0) - (a.latestTarget || 0);
    });
  }, [targetData, filter, countryFilter]);

  // 실시간 최신 목표가(국내 + 외국계 IB) 갱신 함수
  const refreshStockTarget = async (ticker: string) => {
    activeRequestTickerRef.current = ticker;
    setIsLoadingDetail(true);
    try {
      const res = await fetch(`/api/fundamentals/${encodeURIComponent(ticker)}`, { cache: 'no-store' });
      if (!res.ok) return;
      const fund = await res.json();
      if (!fund || fund.error) return;

      const m = computeTargetMetrics(fund, ticker);
      const cleanedFund = { ...fund, target_history: m.cleanedHistory };

      const updated = {
        targetMA5: m.targetMA5,
        latestTarget: m.latestTarget,
        target1mAgo: m.targetMA5,
        currentTarget: m.currentTarget,
        consensusMean: m.consensusMean,
        globalTargetMean: m.globalTargetMean,
        globalTargetLow: m.globalTargetLow,
        globalTargetHigh: m.globalTargetHigh,
        foreignCount: m.foreignCount,
        trend: m.trend,
        country: m.country,
        analystCount: fund.analyst_count || 0,
        fundamentals: cleanedFund,
        latestTargetDate: m.latestTargetDate,
        hasRealHistory: m.cleanedHistory.length > 0,
        _liveFetched: true,
      };

      targetCache[ticker] = { ...(targetCache[ticker] || {}), ...updated };

      setSelectedStock((prev: any) => (prev?.ticker === ticker ? { ...prev, ...updated } : prev));
      setTargetData((prev) => prev.map((s) => (s.ticker === ticker ? { ...s, ...updated } : s)));
    } catch (e) {
      console.error('Refresh stock target failed', e);
    } finally {
      if (activeRequestTickerRef.current === ticker) {
        setIsLoadingDetail(false);
      }
    }
  };

  // Fetch chart data for KISChart and refresh live target on ticker change
  useEffect(() => {
    if (!selectedStock?.ticker) return;
    let isMounted = true;
    let pollInterval: NodeJS.Timeout;

    const ticker = selectedStock.ticker;
    const isOverseas = (selectedStock.country || inferCountry(ticker)) !== 'KR';

    // 이미 방금 live fetch된 상태가 아니라면 백그라운드 실시간 갱신 실행 (더미 깜빡임 차단)
    if (!selectedStock._liveFetched) {
      refreshStockTarget(ticker);
    }

    const fetchChart = async () => {
      try {
        const res = await fetch(`/api/kis/chart/${encodeURIComponent(ticker)}?period=${chartPeriod}&is_overseas=${isOverseas}`);
        if (!res.ok) throw new Error(res.statusText || 'API Error');
        const freshData = await res.json();
        if (freshData && freshData.length > 0) {
          const priceData = freshData.map((d: any) => ({
            time: d.time,
            open: d.open,
            high: d.high,
            low: d.low,
            close: d.close !== undefined ? d.close : d.value,
            volume: d.volume,
          }));
          if (isMounted) {
            setChartData(priceData);
          }
        }
      } catch (e) {
        console.error('Fresh price fetch failed', e);
      }
    };

    setChartData([]);
    fetchChart();
    pollInterval = setInterval(() => {
      if (!document.hidden) fetchChart();
    }, 30000);

    return () => {
      isMounted = false;
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [selectedStock?.ticker, chartPeriod]);

  // 하단 리포트 리스트(전체 / 외국계 IB만 / 국내 증권사만) — 같은 날 복수 목표가도 증권사별 개별 행으로 전개
  const displayedReportRows = useMemo(() => {
    const fund = selectedStock?.fundamentals;
    if (!fund) return [];
    const isKr = (selectedStock?.country || inferCountry(selectedStock?.ticker || '')) === 'KR';

    if (reportScope === 'FOREIGN') {
      const fList: any[] = Array.isArray(fund.foreign_target_reports) ? fund.foreign_target_reports : [];
      return [...fList]
        .sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')))
        .map((r) => ({
          time: r.time,
          value: Number(r.value || 0),
          text: r.text || `🌐 [외국계] ${r.broker} 목표가: ${Number(r.value || 0).toLocaleString()}원`,
          is_foreign: true,
          broker: r.broker,
          action: r.action,
          headline: r.headline,
          source: r.source,
          url: r.url,
        }));
    }

    const rawHist: any[] = Array.isArray(fund.target_history) ? fund.target_history : [];
    const ascClean = rawHist
      .filter((h) => !isMockTargetRow(h) && Number(h.value || 0) > 0)
      .sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));

    // 시간 오름차순으로 개별 건을 펼친 뒤 역순(최신순) 정렬 -> 상단 5개 행이 곧 5MA 구성 5건과 100% 일치
    const expandedAsc: any[] = [];
    for (const h of ascClean) {
      if (Array.isArray(h.items) && h.items.length > 0) {
        for (const si of h.items) {
          const sv = Number(si?.value || 0);
          if (sv <= 0) continue;
          const isF = Boolean(si?.is_foreign);
          const brk = String(si?.broker || '증권사');
          const act = si?.action ? ` ${si.action}` : '';
          const valFmt = isKr ? `${Math.round(sv).toLocaleString()}원` : `$${sv.toLocaleString()}`;
          expandedAsc.push({
            time: h.time,
            value: sv,
            is_foreign: isF,
            broker: brk,
            action: si?.action || '',
            headline: si?.headline || '',
            source: si?.source || '',
            url: si?.url || '',
            text: isF ? `🌐 [외국계] ${brk} 목표가${act}: ${valFmt}` : `${brk} 목표가: ${valFmt}`,
          });
        }
      } else {
        expandedAsc.push({
          time: h.time,
          value: Number(h.value || 0),
          is_foreign: Boolean(h.is_foreign),
          broker: h.broker || '',
          text: h.text || (isKr ? `${Math.round(Number(h.value)).toLocaleString()}원` : `$${h.value}`),
          headline: h.headline || '',
          source: h.source || '',
          url: h.url || '',
        });
      }
    }

    const descAll = expandedAsc.reverse();
    if (reportScope === 'DOMESTIC') {
      return descAll.filter((r) => !r.is_foreign);
    }
    return descAll;
  }, [selectedStock, reportScope]);

  const foreignReportsCount = Array.isArray(selectedStock?.fundamentals?.foreign_target_reports)
    ? selectedStock.fundamentals.foreign_target_reports.length
    : 0;

  const selectedGapPct = useMemo(() => {
    const latest = Number(selectedStock?.latestTarget || 0);
    const ma5 = Number(selectedStock?.targetMA5 || 0);
    if (latest > 0 && ma5 > 0) {
      return ((latest - ma5) / ma5) * 100;
    }
    return null;
  }, [selectedStock]);

  // 최근 30일(공백 시 60일) 수정 모멘텀 (상향 vs 하향 리포트 비율) 상단 KPI용 즉시 산출
  const selectedRevisionKpi = useMemo(() => {
    const rawHist: any[] = Array.isArray(selectedStock?.fundamentals?.target_history)
      ? selectedStock.fundamentals.target_history
      : [];
    const evs: Array<{ ts: number; broker: string; value: number; action: string; isConsensus: boolean }> = [];
    for (const h of rawHist) {
      if (!h || !h.time || isMockTargetRow(h)) continue;
      const dt = String(h.time).trim().replace(/\./g, '-').replace(/\//g, '-').slice(0, 10);
      const parts = dt.split('-').map(Number);
      if (parts.length !== 3 || parts.some(isNaN)) continue;
      const ts = Date.UTC(parts[0], parts[1] - 1, parts[2]);
      if (Array.isArray(h.items) && h.items.length > 0) {
        for (const si of h.items) {
          const val = Number(si?.value || 0);
          if (val <= 0) continue;
          const brk = String(si?.broker || '증권사');
          evs.push({
            ts,
            broker: brk,
            value: val,
            action: String(si?.action || ''),
            isConsensus: /컨센서스|consensus|네이버|wisereport/i.test(brk),
          });
        }
      } else {
        const val = parseNumericTarget(h);
        if (val > 0) {
          const brk = String(h.broker || '컨센서스');
          evs.push({
            ts,
            broker: brk,
            value: val,
            action: String(h.action || ''),
            isConsensus: /컨센서스|consensus|네이버|wisereport/i.test(brk),
          });
        }
      }
    }
    evs.sort((a, b) => a.ts - b.ts);
    const prevByBroker: Record<string, number> = {};
    const seenVals: number[] = [];
    const rated = evs.map((ev) => {
      const act = ev.action.toLowerCase();
      const prevV = prevByBroker[ev.broker];
      const maRef = seenVals.length > 0 ? seenVals.slice(-5).reduce((s, v) => s + v, 0) / Math.min(5, seenVals.length) : 0;
      let dir = 0;
      if (act.includes('상향') || act.includes('raise') || act.includes('up')) dir = 1;
      else if (act.includes('하향') || act.includes('cut') || act.includes('down')) dir = -1;
      else if (prevV && prevV > 0) {
        if (ev.value > prevV * 1.005) dir = 1;
        else if (ev.value < prevV * 0.995) dir = -1;
      } else if (maRef > 0) {
        if (ev.value > maRef * 1.02) dir = 1;
        else if (ev.value < maRef * 0.98) dir = -1;
      }
      prevByBroker[ev.broker] = ev.value;
      seenVals.push(ev.value);
      return { ...ev, dir };
    });

    if (rated.length === 0) return { up: 0, down: 0, netPct: 0, windowDays: 30 };
    const latestTs = Math.max(rated[rated.length - 1].ts, Date.now() - 86400 * 1000 * 3);
    const DAY_MS = 86400 * 1000;
    const calc = (days: number) => {
      const w = rated.filter((e) => latestTs - e.ts <= days * DAY_MS);
      const wb = w.filter((e) => !e.isConsensus);
      const pool = wb.length > 0 ? wb : w;
      const up = pool.filter((e) => e.dir > 0).length;
      const down = pool.filter((e) => e.dir < 0).length;
      return { up, down, total: up + down };
    };
    let windowDays = 30;
    let res = calc(30);
    if (res.total === 0) {
      const r60 = calc(60);
      if (r60.total > 0) {
        res = r60;
        windowDays = 60;
      }
    }
    const netPct = res.total > 0 ? Math.round(((res.up - res.down) / res.total) * 100) : 0;
    return { up: res.up, down: res.down, netPct, windowDays };
  }, [selectedStock]);

  return (
    <div className="flex flex-col lg:flex-row h-auto lg:h-[calc(100vh-120px)] w-full bg-black text-gray-300 text-xs overflow-y-auto lg:overflow-hidden">
      {/* 모바일 전용 상단 뷰 전환 탭 (종목 리스트 ↔ 차트 & 리포트 추이) */}
      <div className="lg:hidden grid grid-cols-2 gap-1.5 p-2 bg-[#0d111a] border-b border-gray-800 sticky top-0 z-20">
        <button
          onClick={() => setMobilePane('list')}
          className={`py-2 px-3 rounded-lg font-extrabold text-xs flex items-center justify-center gap-1.5 transition-all ${
            mobilePane === 'list' ? 'bg-indigo-600 text-white shadow' : 'bg-gray-900 text-gray-400 border border-gray-800'
          }`}
        >
          <span>📋 종목 목록 ({filteredData.length})</span>
        </button>
        <button
          onClick={() => setMobilePane('chart')}
          className={`py-2 px-3 rounded-lg font-extrabold text-xs flex items-center justify-center gap-1.5 transition-all truncate ${
            mobilePane === 'chart' ? 'bg-rose-600 text-white shadow' : 'bg-gray-900 text-gray-400 border border-gray-800'
          }`}
        >
          <span className="truncate">📈 {selectedStock ? `${selectedStock.name} 차트·추이` : '목표가 차트·추이'}</span>
        </button>
      </div>

      {/* Left Sidebar: Data Table */}
      <div
        className={`${
          mobilePane === 'list' ? 'flex' : 'hidden'
        } lg:flex flex-col w-full lg:w-[530px] lg:border-r border-b lg:border-b-0 border-gray-800 h-[calc(100vh-190px)] lg:h-full bg-[#0a0a0a] shrink-0`}
      >
        <div className="p-2 border-b border-gray-800 bg-[#111] flex gap-2">
          <AutocompleteSearch
            localStocks={combinedList}
            onSelect={(tk) => {
              handleSearch(tk);
              setMobilePane('chart');
            }}
            placeholder="목표가 조회할 종목 검색"
          />
        </div>
        <div className="p-3 border-b border-gray-800 bg-[#111] flex flex-col gap-2">
          <div className="flex justify-between items-center">
            <h2 className="text-sm font-bold text-white">목표가 추이 분석 (국내 + 🌐외국계 IB)</h2>
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-gray-500">
                수집 중: {loadingCount} / {totalCount}
              </span>
              <button
                onClick={handleSaveCache}
                disabled={isSaving}
                className="bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] px-2 py-0.5 rounded font-bold disabled:bg-gray-700"
              >
                {isSaving ? '저장중...' : '💾 저장'}
              </button>
            </div>
          </div>
          {/* Progress bar */}
          <div className="w-full bg-gray-800 h-1 rounded overflow-hidden">
            <div
              className="bg-blue-500 h-full transition-all"
              style={{ width: totalCount > 0 ? `${(loadingCount / totalCount) * 100}%` : '0%' }}
            ></div>
          </div>

          <div className="flex gap-2 mt-1">
            <button
              onClick={() => setFilter('ALL')}
              className={`flex-1 py-1.5 px-1 rounded font-bold text-[11px] ${
                filter === 'ALL' ? 'bg-gray-700 text-white' : 'bg-black text-gray-400 border border-gray-800'
              }`}
            >
              전체
            </button>
            <button
              onClick={() => setFilter('UP')}
              className={`flex-1 py-1.5 px-1 rounded font-bold text-[11px] ${
                filter === 'UP' ? 'bg-red-900/50 text-red-400 border border-red-800' : 'bg-black text-gray-400 border border-gray-800'
              }`}
            >
              ▲ UP (최근 &gt; 5MA)
            </button>
            <button
              onClick={() => setFilter('DOWN')}
              className={`flex-1 py-1.5 px-1 rounded font-bold text-[11px] ${
                filter === 'DOWN' ? 'bg-blue-900/50 text-blue-400 border border-blue-800' : 'bg-black text-gray-400 border border-gray-800'
              }`}
            >
              ▼ DOWN (최근 &lt; 5MA)
            </button>
          </div>

          <div className="text-[10px] text-amber-300/90 bg-amber-950/30 border border-amber-500/20 rounded px-2 py-1">
            📐 <strong>판정 기준 (5MA = 최근 5개 개별 목표가 평균 · 같은 날 복수 건도 각각 산입):</strong> 최근 값 &gt; 5MA →{' '}
            <span className="text-red-400 font-bold">▲ UP</span> · 최근 값 &lt; 5MA →{' '}
            <span className="text-blue-400 font-bold">▼ DOWN</span>
          </div>

          <div className="flex gap-1 bg-gray-900 p-1 rounded">
            <span className="text-[10px] text-gray-500 my-auto ml-1 font-bold">국가:</span>
            {['ALL', 'KR', 'US', 'JP', 'CN'].map((c) => (
              <button
                key={c}
                onClick={() => setCountryFilter(c as any)}
                className={`px-2.5 py-1 rounded text-[11px] font-bold ${
                  countryFilter === c ? 'bg-white text-black' : 'text-gray-400 hover:bg-gray-800'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        {/* Table Header */}
        <div className="grid grid-cols-[1.45fr_0.85fr_0.85fr_0.75fr_0.5fr] gap-1 px-2 py-2 border-b border-gray-800 bg-[#1a1a1a] font-bold text-gray-400 text-[10px]">
          <div>종목명</div>
          <div className="text-right" title="최근 5개 발표일 목표가 이동평균">목표가 5일MA</div>
          <div className="text-right" title="가장 최근 발표된 목표가(국내+외국계 통합)">최근 목표가</div>
          <div className="text-center" title="최근 목표가와 5일 MA 비교">추세</div>
          <div className="text-center" title="해당 종목을 커버하는 증권사 수">커버리지</div>
        </div>

        {/* Table Body */}
        <div className="flex-1 overflow-y-auto">
          {filteredData.map((item, i) => {
            const isSelected = selectedStock?.ticker === item.ticker;
            const ma5Val = Number(item.targetMA5 ?? item.target1mAgo ?? 0);
            const latestVal = Number(item.latestTarget ?? item.currentTarget ?? 0);
            return (
              <div
                key={item.ticker + i}
                onClick={() => {
                  if (onNavigateToStock) {
                    onNavigateToStock(item.ticker);
                  }
                  setReportScope('ALL');
                  setSelectedStock(item);
                  if (!item._liveFetched) {
                    refreshStockTarget(item.ticker);
                  }
                  setMobilePane('chart');
                }}
                className={`grid grid-cols-[1.45fr_0.85fr_0.85fr_0.75fr_0.5fr] gap-1 px-2 py-2.5 cursor-pointer border-b border-gray-900/50 hover:bg-gray-800 transition-colors text-[11px]
                  ${isSelected ? 'bg-blue-900/30 border-l-2 border-l-blue-500' : i % 2 === 0 ? 'bg-[#0f0f0f]' : 'bg-[#0a0a0a]'}
                `}
              >
                <div className="flex flex-col truncate justify-center">
                  <div className="flex items-center gap-1 truncate">
                    <span className={`font-bold truncate ${isSelected ? 'text-white' : 'text-gray-300'}`}>{item.name}</span>
                    {Number(item.foreignCount || 0) > 0 && (
                      <span
                        className="text-[9px] px-1 py-0.2 rounded bg-purple-900/60 border border-purple-500/40 text-purple-200 font-bold shrink-0"
                        title={`외국계 IB 리포트 ${item.foreignCount}건 반영`}
                      >
                        🌐{item.foreignCount}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-gray-500 font-mono">
                    {item.ticker.replace(/^(KRX:|TSE:|SZSE:|SSE:|HKEX:)/, '').split('.')[0]}
                  </span>
                </div>
                <div className="text-right flex flex-col justify-center">
                  <span className="font-mono font-bold text-amber-300/90">{ma5Val > 0 ? ma5Val.toLocaleString() : '-'}</span>
                </div>
                <div className="text-right flex flex-col justify-center">
                  <span className="font-mono font-bold text-gray-100">{latestVal > 0 ? latestVal.toLocaleString() : '-'}</span>
                </div>
                <div className="text-center flex flex-col justify-center text-[10px]">
                  {item.trend === 'UP' ? (
                    <span className="text-red-400 bg-red-900/30 border border-red-500/30 px-1 py-0.5 rounded font-extrabold inline-block">
                      ▲ UP
                    </span>
                  ) : item.trend === 'DOWN' ? (
                    <span className="text-blue-400 bg-blue-900/30 border border-blue-500/30 px-1 py-0.5 rounded font-extrabold inline-block">
                      ▼ DOWN
                    </span>
                  ) : (
                    <span className="text-gray-500">-</span>
                  )}
                </div>
                <div className="text-center flex flex-col justify-center">
                  <span
                    className={`font-bold px-1.5 py-0.5 rounded ${
                      item.analystCount > 10 ? 'bg-yellow-900/30 text-yellow-500' : 'text-gray-400'
                    }`}
                  >
                    {item.analystCount}곳
                  </span>
                </div>
              </div>
            );
          })}
          {loadingCount < totalCount && (
            <div className="text-center py-4 text-gray-500 animate-pulse">실시간 국내·외국계 목표가 데이터를 수집 중입니다...</div>
          )}
        </div>
      </div>

      {/* Right Content: Chart & Report History */}
      <div
        className={`${
          mobilePane === 'chart' ? 'flex' : 'hidden'
        } lg:flex flex-1 flex-col bg-[#050505] p-3 min-h-[500px] lg:min-h-0 overflow-y-auto`}
      >
        {selectedStock ? (
          <div className="min-h-full flex flex-col gap-2">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div className="flex items-baseline gap-3 flex-wrap">
                <h2 className="text-xl font-bold text-white">
                  {selectedStock.name}{' '}
                  <span className="text-xs text-gray-500 font-mono ml-1">{selectedStock.ticker}</span>
                </h2>
                {selectedStock.trend === 'UP' && (
                  <span className="px-2 py-0.5 rounded bg-red-900/40 border border-red-500/50 text-red-300 font-extrabold text-xs">
                    ▲ UP (최근 &gt; 5MA{selectedGapPct !== null ? ` ${selectedGapPct >= 0 ? '+' : ''}${selectedGapPct.toFixed(1)}%` : ''})
                  </span>
                )}
                {selectedStock.trend === 'DOWN' && (
                  <span className="px-2 py-0.5 rounded bg-blue-900/40 border border-blue-500/50 text-blue-300 font-extrabold text-xs">
                    ▼ DOWN (최근 &lt; 5MA{selectedGapPct !== null ? ` ${selectedGapPct.toFixed(1)}%` : ''})
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => refreshStockTarget(selectedStock.ticker)}
                  disabled={isLoadingDetail}
                  className="px-2 py-0.5 rounded bg-gray-800 hover:bg-gray-700 border border-gray-600 text-[11px] text-gray-200 font-bold cursor-pointer"
                >
                  {isLoadingDetail ? '⏳ 갱신 중...' : '🔄 실시간 재조회'}
                </button>
              </div>
              <button
                onClick={() => setMobilePane('list')}
                className="lg:hidden px-2.5 py-1 rounded bg-gray-800 hover:bg-gray-700 border border-gray-700 text-xs text-gray-200 font-bold"
              >
                ← 종목 목록으로
              </button>
            </div>

            {/* 핵심 요약 KPI 스트립 (5일 MA vs 최근 목표가 + 수정 모멘텀 + 국내/글로벌 컨센서스) */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs">
              <div className="bg-[#111] border border-amber-500/30 rounded-lg px-3 py-2">
                <div className="text-[10px] text-amber-300 font-bold">목표가 5일 MA (최근 5개 평균)</div>
                <div className="text-sm font-mono font-extrabold text-amber-200 mt-0.5">
                  {Number(selectedStock.targetMA5 || 0) > 0 ? Number(selectedStock.targetMA5).toLocaleString() : '-'}
                </div>
              </div>
              <div className="bg-[#111] border border-sky-500/30 rounded-lg px-3 py-2">
                <div className="text-[10px] text-sky-300 font-bold">최근 발표 목표가 ({selectedStock.latestTargetDate || '-'})</div>
                <div className="text-sm font-mono font-extrabold text-white mt-0.5">
                  {Number(selectedStock.latestTarget || 0) > 0 ? Number(selectedStock.latestTarget).toLocaleString() : '-'}
                </div>
              </div>
              <div className="bg-[#111] border border-rose-500/40 rounded-lg px-3 py-2">
                <div className="text-[10px] text-rose-300 font-bold">
                  🔄 {selectedRevisionKpi.windowDays}일 수정 모멘텀 (Revision Ratio)
                </div>
                <div className="text-sm font-mono font-extrabold mt-0.5 flex items-baseline gap-1.5">
                  <span
                    className={
                      selectedRevisionKpi.netPct > 0
                        ? 'text-rose-400'
                        : selectedRevisionKpi.netPct < 0
                        ? 'text-blue-400'
                        : 'text-gray-300'
                    }
                  >
                    {selectedRevisionKpi.netPct > 0 ? '+' : ''}
                    {selectedRevisionKpi.netPct}%
                  </span>
                  <span className="text-[10px] text-gray-400 font-normal">
                    (▲{selectedRevisionKpi.up} / ▼{selectedRevisionKpi.down})
                  </span>
                </div>
              </div>
              <div className="bg-[#111] border border-gray-700 rounded-lg px-3 py-2">
                <div className="text-[10px] text-gray-400 font-bold">국내 컨센서스 평균 ({selectedStock.analystCount || 0}곳)</div>
                <div className="text-sm font-mono font-extrabold text-gray-200 mt-0.5">
                  {Number(selectedStock.consensusMean || selectedStock.fundamentals?.targetMean || 0) > 0
                    ? Number(selectedStock.consensusMean || selectedStock.fundamentals?.targetMean).toLocaleString()
                    : '-'}
                </div>
              </div>
              <div className="bg-[#111] border border-purple-500/40 rounded-lg px-3 py-2">
                <div className="text-[10px] text-purple-300 font-bold">
                  🌐 글로벌 컨센서스 ({foreignReportsCount}건 감지)
                </div>
                <div className="text-sm font-mono font-extrabold text-purple-200 mt-0.5">
                  {Number(selectedStock.globalTargetMean || selectedStock.fundamentals?.global_target_mean || 0) > 0
                    ? Math.round(Number(selectedStock.globalTargetMean || selectedStock.fundamentals?.global_target_mean)).toLocaleString()
                    : '-'}
                  {Number(selectedStock.globalTargetLow || 0) > 0 && Number(selectedStock.globalTargetHigh || 0) > 0 && (
                    <span className="text-[10px] text-gray-400 font-normal ml-1.5">
                      ({Math.round(Number(selectedStock.globalTargetLow)).toLocaleString()}~
                      {Math.round(Number(selectedStock.globalTargetHigh)).toLocaleString()})
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="bg-[#111] border border-gray-800 rounded p-3 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h3 className="text-sm font-bold text-gray-200">
                  주가(좌측 축) vs 목표가 5일 이동평균선(우측 전용 축) — 최근 5개 개별 목표가 평균(국내+🌐외국계 통합)
                </h3>
                <div className="flex items-center gap-1 bg-gray-900 border border-gray-800 rounded-lg p-0.5 text-[11px]">
                  {(['6M', '1Y'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setChartPeriod(p)}
                      className={`px-2.5 py-0.5 rounded font-bold cursor-pointer transition ${
                        chartPeriod === p
                          ? 'bg-indigo-600 text-white'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      {p === '1Y' ? '1년 (권장)' : '6개월'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="h-[230px] xl:h-[260px] shrink-0 relative">
                {chartData.length > 0 && !isLoadingDetail ? (
                  <div className="w-full h-full absolute inset-0">
                    <KISChart
                      data={chartData}
                      symbol={selectedStock.name}
                      fundamentals={selectedStock.fundamentals}
                      currentPrice={selectedStock.price}
                      changePct={selectedStock.changePct}
                    />
                  </div>
                ) : (
                  <div className="flex h-full items-center justify-center text-gray-400 animate-pulse">
                    ⏳ 최신 주가 및 국내·외국계 증권사 목표가 데이터를 불러오는 중입니다...
                  </div>
                )}
              </div>

              {/* 목표가 기반 퀀트 전략 지표 × 주가 비교 차트 (① 분산도 · ② 30일 수정 모멘텀 · ③ 5MA 괴리율 밴드) */}
              {chartData.length > 0 && !isLoadingDetail && (
                <TargetQuantIndicatorCharts
                  priceData={chartData}
                  fundamentals={selectedStock.fundamentals}
                  symbol={selectedStock.name}
                  currency={
                    selectedStock.fundamentals?.currency ||
                    ((selectedStock.country || inferCountry(selectedStock.ticker)) === 'KR' ? 'KRW' : 'USD')
                  }
                />
              )}

              {/* 리포트 범위 필터 탭 (전체 / 외국계 IB만 / 국내 증권사만) */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pb-1.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setReportScope('ALL')}
                    className={`px-2.5 py-1 rounded text-[11px] font-bold border cursor-pointer ${
                      reportScope === 'ALL'
                        ? 'bg-indigo-600 text-white border-indigo-400'
                        : 'bg-gray-900 text-gray-400 border-gray-700 hover:text-white'
                    }`}
                  >
                    전체 개별 리포트 ({reportScope === 'ALL' ? displayedReportRows.length : (selectedStock.fundamentals?.target_history || []).reduce((acc: number, h: any) => acc + (Array.isArray(h?.items) && h.items.length > 0 ? h.items.length : 1), 0)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportScope('FOREIGN')}
                    className={`px-2.5 py-1 rounded text-[11px] font-bold border cursor-pointer ${
                      reportScope === 'FOREIGN'
                        ? 'bg-purple-700 text-white border-purple-400'
                        : 'bg-gray-900 text-purple-300 border-purple-500/40 hover:bg-purple-950/60'
                    }`}
                  >
                    🌐 외국계 IB 리포트 ({foreignReportsCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportScope('DOMESTIC')}
                    className={`px-2.5 py-1 rounded text-[11px] font-bold border cursor-pointer ${
                      reportScope === 'DOMESTIC'
                        ? 'bg-emerald-700 text-white border-emerald-400'
                        : 'bg-gray-900 text-gray-400 border-gray-700 hover:text-white'
                    }`}
                  >
                    국내 증권사·컨센서스
                  </button>
                </div>
                <span className="text-[10px] text-gray-500">
                  모건스탠리·골드만삭스·번스타인·JP모건·맥쿼리·노무라·씨티·UBS·CLSA 등 18개 글로벌 IB 자동 감지
                </span>
              </div>

              {/* Target Price History Table */}
              <div className="flex-1 min-h-[220px] max-h-[360px] overflow-y-auto border border-gray-800/80 rounded bg-[#0b0b0b]">
                {isLoadingDetail ? (
                  <div className="flex flex-col items-center justify-center py-12 text-gray-400 gap-2">
                    <div className="w-5 h-5 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
                    <span className="text-xs font-bold">최신 국내·외국계 증권사 목표가 리포트를 불러오는 중입니다...</span>
                  </div>
                ) : displayedReportRows.length > 0 ? (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 z-10 bg-[#1a1a1a] shadow">
                      <tr className="border-b border-gray-700 text-gray-300">
                        <th className="py-2 px-3 font-bold w-28">일자</th>
                        <th className="py-2 px-3 font-bold w-24 text-center">구분</th>
                        <th className="py-2 px-3 text-right font-bold">목표가 및 증권사 리포트 내용</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayedReportRows.map((hist: any, idx: number) => {
                        const isForeign = Boolean(hist.is_foreign);
                        return (
                          <tr
                            key={`${hist.time}-${idx}`}
                            className={`border-b border-gray-800/60 hover:bg-gray-800/70 ${
                              isForeign ? 'bg-purple-950/20' : ''
                            }`}
                          >
                            <td className="py-2 px-3 text-gray-300 font-mono whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span>{hist.time}</span>
                                {reportScope === 'ALL' && idx < 5 && (
                                  <span
                                    className="px-1 py-0.2 rounded bg-amber-900/60 border border-amber-500/40 text-amber-200 text-[9px] font-extrabold"
                                    title="목표가 5일 이동평균(최근 5개 개별 목표가 평균) 계산에 포함된 항목"
                                  >
                                    5MA#{idx + 1}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2 px-3 text-center whitespace-nowrap">
                              {isForeign ? (
                                <span className="px-1.5 py-0.5 rounded bg-purple-900/70 border border-purple-400/50 text-purple-200 text-[10px] font-extrabold">
                                  🌐 외국계 IB
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[10px] font-bold">
                                  국내·컨센
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <div className={`font-bold ${isForeign ? 'text-purple-200' : 'text-gray-200'}`}>
                                {hist.text || (hist.value ? Number(hist.value).toLocaleString() : '')}
                              </div>
                              {hist.headline && (
                                <div className="text-[10px] text-gray-400 mt-0.5 truncate max-w-[520px] ml-auto">
                                  {hist.url ? (
                                    <a
                                      href={hist.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="hover:text-sky-300 underline decoration-dotted"
                                      title={hist.headline}
                                    >
                                      📰 {hist.headline} {hist.source ? `(${hist.source})` : ''}
                                    </a>
                                  ) : (
                                    <span>
                                      📰 {hist.headline} {hist.source ? `(${hist.source})` : ''}
                                    </span>
                                  )}
                                </div>
                              )}
                              {!hist.headline && Array.isArray(hist.items) && hist.items.some((it: any) => it.is_foreign && it.headline) && (
                                <div className="text-[10px] text-purple-300/80 mt-0.5 space-y-0.5">
                                  {hist.items
                                    .filter((it: any) => it.is_foreign && it.headline)
                                    .map((it: any, subIdx: number) => (
                                      <div key={subIdx} className="truncate max-w-[520px] ml-auto">
                                        {it.url ? (
                                          <a
                                            href={it.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="hover:text-sky-300 underline decoration-dotted"
                                          >
                                            🌐 [{it.broker}] {it.headline} {it.source ? `(${it.source})` : ''}
                                          </a>
                                        ) : (
                                          <span>🌐 [{it.broker}] {it.headline}</span>
                                        )}
                                      </div>
                                    ))}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <div className="text-center text-gray-500 py-8">
                    {reportScope === 'FOREIGN'
                      ? '최근 1년 내 감지된 외국계 IB 목표가 보도 리포트가 없습니다.'
                      : '일자별 목표가 데이터가 없습니다.'}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="h-full flex items-center justify-center text-gray-600 text-lg">
            좌측 목록에서 종목을 클릭하시면 목표가 차트가 표시됩니다.
          </div>
        )}
      </div>
    </div>
  );
}
