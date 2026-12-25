import React, { useState, useEffect, useMemo, useRef } from 'react';
import ChartsView from './ChartsView';
import AutocompleteSearch from './AutocompleteSearch';
import FundamentalAnalysisView from './FundamentalAnalysisView';
import AnnualPbrRoeChart from './AnnualPbrRoeChart';

interface StockDashboardProps {
  stocks?: any[];
  globalStocks?: any[];
  globalSearchTicker?: string;
  setGlobalSearchTicker?: (ticker: string) => void;
}

export default function StockDashboard({ stocks = [], globalStocks = [], globalSearchTicker, setGlobalSearchTicker }: StockDashboardProps) {
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [selectedStock, setSelectedStock] = useState<any>(null);
  const [stockDetails, setStockDetails] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [businessSummary, setBusinessSummary] = useState<string>('');
  const [financialPeriod, setFinancialPeriod] = useState<'annual'|'quarterly'>('quarterly');
  const [livePrices, setLivePrices] = useState<Record<string, number>>({});
  const [liveQuotes, setLiveQuotes] = useState<Record<string, { price: number; change: number; changePct: number; volume?: number }>>({});
  const [catalystDetail, setCatalystDetail] = useState<any>(null);
  const [catalystLoading, setCatalystLoading] = useState<boolean>(false);
  const finTableScrollRef = useRef<HTMLDivElement | null>(null);

  // 좌측 재무제표(연간 & 분기 4Q 롤링 TTM) 공통 계산 엔진 — 표와 연도별 PBR·ROE 차트가 100% 동일 수치 공유
  const computedFinancials = useMemo(() => {
    const s = stockDetails?.stock || {};
    const curPrice = Number(livePrices[s.ticker] || s.price || s.currentPrice || 0);
    const rawShares = Number(s.outstanding_shares || s.shares || 0);
    const mcap = Number(s.marketCap || s.market_cap || curPrice * rawShares || 0);
    const outShares = rawShares > 0 ? rawShares : mcap > 0 && curPrice > 0 ? Math.floor(mcap / curPrice) : 0;

    const allFins = Array.isArray(stockDetails?.financials) ? stockDetails.financials : [];

    // 확정 연간 실적에서 연도별 실제 배당성향(%) 맵 구축
    const annualPayoutByYear: Record<string, number> = {};
    const confirmedYearsList: Array<{ yr: string; pr: number }> = [];
    allFins
      .filter((a: any) => !String(a.period || '').includes('Q') && !String(a.period || '').includes('(E)') && !a.is_estimate)
      .forEach((a: any) => {
        const yr = String(a.period || '').slice(0, 4);
        if (!/^\d{4}$/.test(yr)) return;
        let pr = Number(a.payout_ratio ?? 0);
        const aDps = Number(a.dps ?? 0);
        const aEps = Number(a.eps ?? 0);
        if (pr <= 0 && aDps > 0 && aEps > 0) {
          const c = (aDps / aEps) * 100;
          if (c > 0 && c <= 300) pr = c;
        }
        if (pr > 0) {
          annualPayoutByYear[yr] = pr;
          confirmedYearsList.push({ yr, pr });
        }
      });
    confirmedYearsList.sort((a, b) => a.yr.localeCompare(b.yr));
    const normalConfirmed = confirmedYearsList.filter((x) => x.pr <= 150);
    const latestConfirmedAnnualPayout =
      normalConfirmed.length > 0
        ? normalConfirmed[normalConfirmed.length - 1].pr
        : confirmedYearsList.length > 0
        ? confirmedYearsList[confirmedYearsList.length - 1].pr
        : Number(s.payout_ratio || 0);

    const resolveAnnualActualPayout = (periodStr: string): number => {
      const yr = String(periodStr || '').slice(0, 4);
      if (yr && annualPayoutByYear[yr] && annualPayoutByYear[yr] <= 200) {
        return annualPayoutByYear[yr];
      }
      if (/^\d{4}$/.test(yr) && confirmedYearsList.length > 0) {
        const prior = confirmedYearsList.filter((x) => x.yr <= yr && x.pr <= 200);
        if (prior.length > 0) return prior[prior.length - 1].pr;
      }
      return latestConfirmedAnnualPayout;
    };

    const buildRows = (isQ: boolean) => {
      const rawFiltered = allFins.filter((f: any) =>
        isQ ? String(f.period).includes('Q') : !String(f.period).includes('Q')
      );
      return rawFiltered.map((f: any, idx: number) => {
        const singleOp = Number(f.operating_profit ?? 0);
        const singleNp = Number(f.net_profit ?? 0);
        let eq = Number(f.equity ?? 0);
        let singleEps = Number(f.eps ?? 0);
        let bps = Number(f.bps ?? 0);

        if (!singleEps && singleNp !== 0 && outShares > 0) {
          singleEps = singleNp / outShares;
        }
        if (eq <= 0 && bps > 0 && outShares > 0) {
          eq = bps * outShares;
        }
        if (bps <= 0 && eq > 0 && outShares > 0) {
          bps = eq / outShares;
        }
        if (bps <= 0 && Number(s.bps) > 0) {
          bps = Number(s.bps);
          if (eq <= 0 && outShares > 0) eq = bps * outShares;
        }

        let op = singleOp;
        let np = singleNp;
        let eps = singleEps;
        if (isQ) {
          if (f.net_profit_ttm !== undefined && Number(f.net_profit_ttm) !== 0) {
            np = Number(f.net_profit_ttm);
          } else {
            const win = rawFiltered.slice(Math.max(0, idx - 3), idx + 1);
            const vals = win.map((w: any) => Number(w.net_profit ?? 0));
            np = vals.length >= 2 ? vals.reduce((a: number, b: number) => a + b, 0) * (4.0 / vals.length) : singleNp * 4.0;
          }
          if (f.operating_profit_ttm !== undefined && Number(f.operating_profit_ttm) !== 0) {
            op = Number(f.operating_profit_ttm);
          } else {
            const win = rawFiltered.slice(Math.max(0, idx - 3), idx + 1);
            const vals = win.map((w: any) => Number(w.operating_profit ?? 0));
            op = vals.length >= 2 ? vals.reduce((a: number, b: number) => a + b, 0) * (4.0 / vals.length) : singleOp * 4.0;
          }
          if (f.eps_ttm !== undefined && Number(f.eps_ttm) !== 0) {
            eps = Number(f.eps_ttm);
          } else if (outShares > 0 && np !== 0) {
            eps = np / outShares;
          } else {
            const win = rawFiltered.slice(Math.max(0, idx - 3), idx + 1);
            const vals = win.map((w: any) => Number(w.eps ?? 0));
            eps = vals.length >= 2 ? vals.reduce((a: number, b: number) => a + b, 0) * (4.0 / vals.length) : singleEps * 4.0;
          }
        }

        let pbr = Number(f.pbr ?? 0);
        if (curPrice > 0 && bps > 0) {
          pbr = curPrice / bps;
        }

        let roe = Number(f.roe ?? 0);
        if (np !== 0 && eq > 0) {
          roe = (np / eq) * 100.0;
        } else if (eps !== 0 && bps > 0) {
          roe = (eps / bps) * 100.0;
        }

        let per = Number(f.per ?? 0);
        if (curPrice > 0 && eps !== 0) {
          per = curPrice / eps;
        } else if (pbr > 0 && roe !== 0) {
          per = pbr / (roe / 100.0);
        }

        const isEstPeriod = Boolean(f.is_estimate) || String(f.period || '').includes('(E)');
        let payoutRatio = 0;
        let dps = 0;
        let divYield = 0;

        if (isQ || isEstPeriod) {
          payoutRatio = resolveAnnualActualPayout(String(f.period || ''));
          if (payoutRatio > 0) {
            dps = eps > 0 ? Math.round(eps * (payoutRatio / 100.0)) : 0;
            divYield = dps > 0 && curPrice > 0 ? (dps / curPrice) * 100.0 : 0;
          } else {
            dps = Number(f.dps ?? 0);
            divYield = dps > 0 && curPrice > 0 ? (dps / curPrice) * 100.0 : Number(f.div_yield ?? 0);
          }
        } else {
          dps = Number(f.dps ?? 0);
          payoutRatio = Number(f.payout_ratio ?? 0);
          if (payoutRatio <= 0 && dps > 0 && eps > 0) {
            const pr = (dps / eps) * 100.0;
            if (pr > 0 && pr <= 300) payoutRatio = pr;
          }
          if (dps <= 0 && payoutRatio > 0 && eps > 0) {
            dps = Math.round(eps * (payoutRatio / 100.0));
          }
          divYield = dps > 0 && curPrice > 0 ? (dps / curPrice) * 100.0 : Number(f.div_yield ?? 0);
        }

        return {
          ...f,
          _singleOp: singleOp,
          _singleNp: singleNp,
          _op: op,
          _np: np,
          _eq: eq,
          _eps: eps,
          _bps: bps,
          _per: per,
          _pbr: pbr,
          _roe: roe,
          _dps: dps,
          _divYield: divYield,
          _payoutRatio: payoutRatio,
        };
      });
    };

    return {
      curPrice,
      outShares,
      annualRows: buildRows(false),
      quarterlyRows: buildRows(true),
    };
  }, [stockDetails, livePrices]);

  // 재무제표 로드 및 분기/연간 전환 시 가로 스크롤바를 자동으로 맨 오른쪽(최신 연도·분기)에 고정
  useEffect(() => {
    const el = finTableScrollRef.current;
    if (!el) return;
    const raf = requestAnimationFrame(() => {
      el.scrollLeft = el.scrollWidth;
    });
    const timer = setTimeout(() => {
      if (finTableScrollRef.current) {
        finTableScrollRef.current.scrollLeft = finTableScrollRef.current.scrollWidth;
      }
    }, 80);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [
    stockDetails?.stock?.ticker,
    financialPeriod,
    computedFinancials.annualRows.length,
    computedFinancials.quarterlyRows.length,
  ]);

  useEffect(() => {
    const rawTk = String(stockDetails?.stock?.ticker || '').replace('KRX:', '').trim();
    if (!rawTk) {
      setCatalystDetail(null);
      return;
    }
    let cancelled = false;
    setCatalystLoading(true);
    fetch(`/api/catalyst/stock/${encodeURIComponent(rawTk)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json && json.success) {
          setCatalystDetail(json);
        }
      })
      .catch(() => {
        if (!cancelled) setCatalystDetail(null);
      })
      .finally(() => {
        if (!cancelled) setCatalystLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [stockDetails?.stock?.ticker]);

  useEffect(() => {
    const combined = [...globalStocks, ...stocks];
    const fetchLivePrices = async () => {
      try {
        const topTickers = new Set(combined.slice(0, 50).map(s => s.ticker));
        if (selectedStock && selectedStock.ticker) {
          topTickers.add(selectedStock.ticker);
        }
        if (stockDetails?.stock?.ticker) {
          topTickers.add(stockDetails.stock.ticker);
        }
        if (topTickers.size === 0) return;
        const tickersStr = Array.from(topTickers).join(',');
        const res = await fetch(`/api/realtime-quotes?tickers=${encodeURIComponent(tickersStr)}`);
        if (!res.ok) {
          console.error('Failed to fetch live quotes:', res.status);
          return;
        }
        const data = await res.json();
        if (data && Object.keys(data).length > 0) {
          setLiveQuotes(prev => ({ ...prev, ...data }));
          const priceMap: Record<string, number> = {};
          Object.entries(data).forEach(([k, v]: [string, any]) => {
            if (v && typeof v === 'object' && Number(v.price) > 0) {
              priceMap[k] = Number(v.price);
            } else if (typeof v === 'number' && v > 0) {
              priceMap[k] = v;
            }
          });
          if (Object.keys(priceMap).length > 0) {
            setLivePrices(prev => ({ ...prev, ...priceMap }));
          }
        }
      } catch (e) { console.error('Live price fetch error:', e); }
    };
    fetchLivePrices();
    const interval = setInterval(fetchLivePrices, 10000);
    return () => clearInterval(interval);
  }, [stocks, globalStocks, selectedStock, stockDetails?.stock?.ticker]);
  
  // Separate domestic and foreign lists
  const domesticList = stocks.filter((s, idx, self) => 
    s.ticker && self.findIndex(t => t.ticker === s.ticker) === idx
  );
  const foreignList = globalStocks.filter((s, idx, self) => 
    s.ticker && self.findIndex(t => t.ticker === s.ticker) === idx
  );

  // Search DB
  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/db/search/${encodeURIComponent(query)}`);
      if (!res.ok) {
        console.warn('Search API Error:', res.statusText);
        setSearchResults([]);
        setLoading(false);
        return;
      }
      const data = await res.json();
      setSearchResults(data);
    } catch (err) {
      console.warn('Search error:', err);
    }
    setLoading(false);
  };

  const combinedList = useMemo(() => {
    const all = [...globalStocks, ...stocks];
    const seen = new Set();
    return all.filter(s => {
      if (!s.ticker) return false;
      if (seen.has(s.ticker)) return false;
      seen.add(s.ticker);
      return true;
    });
  }, [stocks, globalStocks]);

  // Sync with globalSearchTicker
  useEffect(() => {
    if (globalSearchTicker && (!selectedStock || selectedStock.ticker !== globalSearchTicker)) {
      handleSelect(globalSearchTicker);
    }
  }, [globalSearchTicker]);

  const handleSelect = async (ticker: string) => {
    const rawUpper = String(ticker || "").toUpperCase().trim();
    const pureCode = rawUpper.replace(/^KRX:/, '').replace(/\.KS$/, '').replace(/\.KQ$/, '');
    const isKR = /^\d{6}$/.test(pureCode) || rawUpper.endsWith('.KS') || rawUpper.endsWith('.KQ') || rawUpper.startsWith('KRX:');
    const effectiveTicker = isKR ? pureCode : ticker;

    if (setGlobalSearchTicker && effectiveTicker !== globalSearchTicker) {
      setGlobalSearchTicker(effectiveTicker);
    }
    
    // 빠른 UI 반응성을 위한 Optimistic Update
    const selectedFromList = combinedList.find(s => s.ticker === effectiveTicker || s.ticker === ticker || (isKR && s.ticker?.includes(pureCode)));
    if (selectedFromList) {
      setSelectedStock(selectedFromList);
      setStockDetails({ stock: selectedFromList, financials: [] });
    } else {
      setLoading(true);
    }

    try {
      // First try to fetch from /api/fundamentals/ (more global coverage) or search
      const res = await fetch(`/api/fundamentals/${effectiveTicker}`);
      
      let data;
      if (!res.ok) {
        data = { error: `Server error: ${res.status}` };
      } else {
        try {
          data = await res.json();
        } catch (e) {
          data = { error: 'Invalid JSON response from server' };
        }
      }
      
      if (data.error || data.detail) {
        // Fallback to DB
        const searchRes = await fetch(`/api/db/stock/${effectiveTicker}`);
        let searchData;
        if (!searchRes.ok) {
          searchData = { error: `DB Server error: ${searchRes.status}` };
        } else {
          try {
            searchData = await searchRes.json();
          } catch (e) {
            searchData = { error: 'Invalid JSON from DB' };
          }
        }
        
        if (!searchData.error && !searchData.detail && searchData.stock && searchData.stock.ticker) {
           data = searchData; // /api/db/stock/ returns { stock: {}, financials: [] }
        } else {
           // Even fallback failed (not in DB, yfinance failed). Mock it so chart still loads!
           data = { 
             stock: selectedFromList ? { ...selectedFromList } : { ticker: effectiveTicker, name: ticker, price: 0, currency: isKR ? "KRW" : "USD", change: 0, changePct: 0 }, 
             financials: [] 
           };
        }
      } else {
         // Wrap in structure expected by StockDashboard
         if (selectedFromList && selectedFromList.name && data.name && data.name === data.ticker) {
             delete data.name;
         }
         data = { stock: { ...(selectedFromList || {}), ...data }, financials: data.financials || [] };
      }
      
      setSelectedStock(data.stock);
      setStockDetails(data);
      if (data.stock?.ticker && Number(data.stock?.price) > 0) {
        const tk = data.stock.ticker;
        const pVal = Number(data.stock.price);
        setLivePrices(prev => ({ ...prev, [tk]: pVal }));
        setLiveQuotes(prev => ({
          ...prev,
          [tk]: {
            price: pVal,
            change: Number(data.stock.change ?? 0),
            changePct: Number(data.stock.changePct ?? 0),
          },
        }));
      }
      setSearchResults([]); 
      setBusinessSummary('');
      // Fetch summary
      try {
        const sumRes = await fetch(`/api/stock/${ticker}/summary`);
        if (!sumRes.ok) {
          console.warn("Summary fetch API error", sumRes.statusText);
        } else {
          const sumData = await sumRes.json();
          setBusinessSummary(sumData.summary || '');
        }
      } catch (e) {
        console.warn("Summary fetch error", e);
      }
    } catch (err) {
      console.warn("Select error:", err);
    }
    setLoading(false);
  };

  const currencyInfo = React.useMemo(() => {
    if (!stockDetails?.stock?.ticker) return { basic: '원', hm: '억원', div: 100000000 };
    const t = String(stockDetails.stock.ticker).toUpperCase().trim();
    const pure = t.replace(/^KRX:/, '').replace(/\.KS$/, '').replace(/\.KQ$/, '');
    if (/^\d{6}$/.test(pure) || t.endsWith('.KS') || t.endsWith('.KQ') || stockDetails?.stock?.currency === 'KRW') {
      return { basic: '원', hm: '억원', div: 100000000 };
    }
    if (t.endsWith('.T')) return { basic: 'YEN', hm: '억엔', div: 100000000 };
    if (t.endsWith('.SS') || t.endsWith('.SZ') || t.endsWith('.CN')) return { basic: 'YUAN', hm: '억위안', div: 100000000 };
    if (t.endsWith('.HK')) return { basic: 'HKD', hm: '억홍콩달러', div: 100000000 };
    return { basic: 'US$', hm: '억달러', div: 100000000 };
  }, [stockDetails?.stock?.ticker, stockDetails?.stock?.currency]);

  return (
    <div className="flex flex-col h-full bg-[#0a0a0a] text-gray-200 overflow-y-auto">
      <div className="p-4 border-b border-gray-800">
        <div className="flex gap-4 items-center max-w-2xl">
          <label className="text-gray-400 font-bold whitespace-nowrap">종목 검색:</label>
          <AutocompleteSearch 
            localStocks={combinedList} 
            onSelect={handleSelect} 
            placeholder="종목명 또는 티커 검색"
          />
        </div>
      </div>

      {loading && <div className="p-10 text-center text-gray-500">Loading...</div>}

      {stockDetails && !loading && (
        <div className="p-4 flex flex-col lg:flex-row gap-4 h-auto lg:h-full">
          {/* Left panel: Info & Financials & OrderBook */}
          <div className="w-full lg:w-1/3 flex flex-col gap-4 overflow-y-auto">
            
            <div className="bg-[#111] border border-gray-800 p-4 rounded">
              <div className="flex justify-between items-start mb-1">
                  <h2 className="text-2xl font-bold">{stockDetails.stock.name} <span className="text-gray-500 text-sm">{stockDetails.stock.ticker}</span></h2>
                  <button 
                      onClick={() => window.open(`/report/${stockDetails.stock.ticker}`, '_blank')}
                      className="px-3 py-1 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded flex items-center gap-1 transition-colors"
                  >
                      📄 애널리스트 리포트
                  </button>
              </div>
              {(() => {
                const tk = stockDetails.stock.ticker;
                const lq = liveQuotes[tk];
                const dispPrice = (lq && lq.price > 0 ? lq.price : livePrices[tk] || stockDetails.stock.price || 0);
                const dispChange = lq && lq.price > 0 ? lq.change : (stockDetails.stock.change ?? 0);
                const dispChangePct = lq && lq.price > 0 ? lq.changePct : (stockDetails.stock.changePct ?? 0);
                return (
                  <div className="flex items-end gap-3 mb-4">
                    <div className="text-3xl font-mono text-white">
                      {dispPrice.toLocaleString()} <span className="text-sm text-gray-500">{stockDetails.stock.currency || currencyInfo.basic}</span>
                    </div>
                    {dispChange !== undefined && (
                      <div className={`text-lg font-bold mb-1 ${dispChange > 0 ? 'text-red-500' : dispChange < 0 ? 'text-blue-500' : 'text-gray-400'}`}>
                        {dispChange > 0 ? '▲' : dispChange < 0 ? '▼' : ''} {Math.abs(dispChange).toLocaleString()}
                        <span className="text-sm ml-1">({dispChange > 0 ? '+' : ''}{Number(dispChangePct).toFixed(2)}%)</span>
                      </div>
                    )}
                  </div>
                );
              })()}
              
              <div className="grid grid-cols-2 gap-y-2 text-sm font-mono">
                {(() => {
                  const s = stockDetails.stock;
                  const currentPrice = livePrices[s.ticker] || s.price || 1;
                  // If mcap exists (from kospi100 or api), use it. Otherwise, price * outstanding.
                  const s_shares = s.outstanding_shares || s.shares || 0;
                  const mcap = s.marketCap || s.market_cap || (currentPrice * s_shares);
                  // If outstanding is 0 but we have mcap, calculate outstanding.
                  const outShares = s_shares > 0 ? s_shares : (mcap > 0 && currentPrice > 0 ? Math.floor(mcap / currentPrice) : 0);
                  
                  // 최신 분기말(예: 3분기말) 시점의 자본총계(equity) 우선 반영 (자산/자본은 분기말 시점 기준이므로 절대 합산하지 않음)
                  const quarterlyFinancials = (stockDetails.financials || []).filter((f: any) => String(f.period).includes('Q'));
                  const annualFinancials = (stockDetails.financials || []).filter((f: any) => !String(f.period).includes('Q'));
                  const refFinList = quarterlyFinancials.length > 0 ? quarterlyFinancials : annualFinancials;
                  const latestEquity = refFinList.length > 0 ? refFinList[refFinList.length - 1].equity : 0;
                  const latestBps = refFinList.length > 0 ? (refFinList[refFinList.length - 1].bps || s.bps) : s.bps;
                  const calculatedEquity = typeof latestBps === 'number' && latestBps > 0 ? latestBps * outShares : 0;
                  const totalEquity = latestEquity > 0 ? latestEquity : (calculatedEquity > 0 ? calculatedEquity : (s.capital || 0));

                  // 연도별 실제 확정 연간 배당성향 추출 (최신 확정 연도 우선)
                  const confirmedAnnualPayouts = annualFinancials
                    .filter((a: any) => !String(a.period || '').includes('(E)') && !a.is_estimate)
                    .map((a: any) => {
                      let pr = Number(a.payout_ratio ?? 0);
                      const aDps = Number(a.dps ?? 0);
                      const aEps = Number(a.eps ?? 0);
                      if (pr <= 0 && aDps > 0 && aEps > 0) {
                        const c = (aDps / aEps) * 100;
                        if (c > 0 && c <= 300) pr = c;
                      }
                      return pr;
                    })
                    .filter((pr: number) => pr > 0);
                  const normalAnnualPayouts = confirmedAnnualPayouts.filter((pr: number) => pr <= 150);
                  const annualActualPayout =
                    normalAnnualPayouts.length > 0
                      ? normalAnnualPayouts[normalAnnualPayouts.length - 1]
                      : confirmedAnnualPayouts.length > 0
                      ? confirmedAnnualPayouts[confirmedAnnualPayouts.length - 1]
                      : Number(s.payout_ratio || 0);

                  const refEps = Number(
                    (quarterlyFinancials.length > 0
                      ? (quarterlyFinancials[quarterlyFinancials.length - 1].eps_ttm ||
                          quarterlyFinancials[quarterlyFinancials.length - 1].eps)
                      : 0) ||
                      s.eps ||
                      (refFinList.length > 0 ? (refFinList[refFinList.length - 1].eps_ttm || refFinList[refFinList.length - 1].eps) : 0) ||
                      0
                  );

                  const rawDps = Number(s.dps || 0);
                  const rawDivYield = Number(s.div_yield || 0);
                  // 확정 연간 실제 배당성향이 있으면 이익(TTM EPS) × 실제 배당성향 → 현주가 감안 배당수익률 일관 산정
                  const dispPayout = annualActualPayout > 0 ? annualActualPayout : (rawDps > 0 && refEps > 0 && (rawDps / refEps) * 100 <= 200 ? (rawDps / refEps) * 100 : 0);
                  const dispDps =
                    dispPayout > 0
                      ? (refEps > 0 ? Math.round(refEps * (dispPayout / 100)) : 0)
                      : (rawDps > 0 ? rawDps : (rawDivYield > 0 && currentPrice > 0 ? Math.round((currentPrice * rawDivYield) / 100) : 0));
                  const dispDivYield =
                    dispDps > 0 && currentPrice > 0
                      ? (dispDps / currentPrice) * 100
                      : (dispPayout > 0 ? 0 : rawDivYield);

                  return (
                    <>
                      <div className="text-gray-500">주식발행수</div><div className="text-right">{outShares.toLocaleString()} 주</div>
                      <div className="text-gray-500">액면가</div><div className="text-right">{(s.par_value || 0).toLocaleString()} {currencyInfo.basic}</div>
                      <div className="text-gray-500">자본(총계)</div><div className="text-right">{(totalEquity / currencyInfo.div).toLocaleString(undefined, {maximumFractionDigits:1})} {currencyInfo.hm}</div>
                      <div className="text-gray-500">시가총액</div><div className="text-right">{(mcap / currencyInfo.div).toLocaleString(undefined, {maximumFractionDigits:0})} {currencyInfo.hm}</div>
                      <div className="text-gray-500">추정 주당배당금</div><div className="text-right text-amber-300">{dispDps > 0 ? `${dispDps.toLocaleString()} ${currencyInfo.basic}` : '-'}</div>
                      <div className="text-gray-500">추정 배당수익률</div><div className="text-right text-emerald-400 font-bold">{dispDivYield > 0 ? `${dispDivYield.toFixed(2)}%` : '-'}</div>
                      <div className="text-gray-500">연간 실제 배당성향</div><div className="text-right text-cyan-300">{dispPayout > 0 ? `${dispPayout.toFixed(1)}%` : '-'}</div>
                    </>
                  );
                })()}
              </div>
            </div>

            {/* Virtual OrderBook */}
            <div className="bg-[#111] border border-gray-800 p-4 rounded">
              <h3 className="font-bold mb-3 border-b border-gray-700 pb-2">호가창 (가상)</h3>
              <div className="flex flex-col gap-1 text-sm font-mono">
                <div className="grid grid-cols-3 text-gray-500 mb-1 border-b border-gray-800 pb-1">
                  <div className="text-left">매도잔량</div>
                  <div className="text-center">호가</div>
                  <div className="text-right">매수잔량</div>
                </div>
                {Array.from({length: 5}, (_, i) => {
                  const p = livePrices[stockDetails.stock.ticker] || stockDetails.stock.price || 50000;
                  const tick = p >= 500000 ? 1000 : p >= 100000 ? 500 : p >= 50000 ? 100 : p >= 10000 ? 50 : 10;
                  const price = p + tick * (5 - i);
                  return (
                    <div key={`ask-${i}`} className="grid grid-cols-3 bg-blue-900/20 text-blue-300 rounded px-1">
                      <div className="text-left">{Math.floor(Math.random() * 5000 + 100).toLocaleString()}</div>
                      <div className="text-center font-bold">{price.toLocaleString()}</div>
                      <div className="text-right">-</div>
                    </div>
                  );
                })}
                <div className="grid grid-cols-3 my-1 border-y border-gray-800 py-1 font-bold">
                  <div className="text-left"></div>
                  <div className="text-center text-white">{(livePrices[stockDetails.stock.ticker] || stockDetails.stock.price || 0).toLocaleString()}</div>
                  <div className="text-right"></div>
                </div>
                {Array.from({length: 5}, (_, i) => {
                  const p = livePrices[stockDetails.stock.ticker] || stockDetails.stock.price || 50000;
                  const tick = p >= 500000 ? 1000 : p >= 100000 ? 500 : p >= 50000 ? 100 : p >= 10000 ? 50 : 10;
                  const price = p - tick * (i + 1);
                  return (
                    <div key={`bid-${i}`} className="grid grid-cols-3 bg-red-900/20 text-red-300 rounded px-1">
                      <div className="text-left">-</div>
                      <div className="text-center font-bold">{price.toLocaleString()}</div>
                      <div className="text-right">{Math.floor(Math.random() * 5000 + 100).toLocaleString()}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-[#111] border border-gray-800 p-4 rounded">
              <div className="flex justify-between items-center mb-3 border-b border-gray-700 pb-2">
                <h3 className="font-bold">재무제표 {financialPeriod === 'quarterly' ? '(분기 4Q 롤링 TTM)' : '(연간)'}</h3>
                <div className="flex gap-2">
                  <button onClick={() => setFinancialPeriod('quarterly')} className={`px-2 py-1 text-xs rounded cursor-pointer ${financialPeriod === 'quarterly' ? 'bg-blue-600 text-white font-bold' : 'bg-gray-800 text-gray-400'}`}>분기 (4Q 롤링합계)</button>
                  <button onClick={() => setFinancialPeriod('annual')} className={`px-2 py-1 text-xs rounded cursor-pointer ${financialPeriod === 'annual' ? 'bg-blue-600 text-white font-bold' : 'bg-gray-800 text-gray-400'}`}>연간</button>
                </div>
              </div>
              <div className="text-right text-[10px] text-gray-400 mb-1">
                {financialPeriod === 'quarterly'
                  ? '(* 이익/EPS: 4분기 롤링 합계 · 자본/BPS: 분기말 잔액 · 배당성향: 연도별 실제 연간 배당성향 일정 적용 · 배당수익률: 이익×배당성향 ÷ 현주가 추정)'
                  : '(단위: 억원, 원, %, 배 · 연도별 실제 배당성향 기반 현주가 감안 배당수익률 산정)'}
              </div>
              {(() => {
                const isQuarterly = financialPeriod === 'quarterly';
                const { curPrice, outShares, annualRows, quarterlyRows } = computedFinancials;
                const filteredFins = isQuarterly ? quarterlyRows : annualRows;

                const latestRow = filteredFins[filteredFins.length - 1];
                const hasOneOffGain =
                  latestRow &&
                  latestRow._op > 0 &&
                  Math.abs(latestRow._np) > Math.abs(latestRow._op) * 5;

                const stickyCellClass =
                  'sticky left-0 z-10 bg-[#111] pr-3 shadow-[2px_0_6px_rgba(0,0,0,0.65)]';

                return (
                  <div className="space-y-1.5">
                    {hasOneOffGain && (
                      <div className="text-[11px] bg-amber-950/70 border border-amber-500/40 text-amber-200 px-2.5 py-1.5 rounded flex items-center justify-between gap-2">
                        <span>
                          ⚠️ <strong>일회성 영업외손익(지분·자산처분 등) 주의:</strong> 최신 4Q 합산 영업이익(
                          {(latestRow._op / 100000000).toFixed(1)}억) 대비 당기순이익(
                          {(latestRow._np / 100000000).toFixed(1)}억)이 비정상적으로 크므로 영업이익 기준 실질 PER(
                          {curPrice > 0 && outShares > 0 && latestRow._op > 0
                            ? (curPrice / (latestRow._op / outShares)).toFixed(2)
                            : '-'}
                          배)을 함께 확인하세요.
                        </span>
                      </div>
                    )}
                    <div ref={finTableScrollRef} className="overflow-x-auto pb-1">
                      <table className="w-full text-xs text-right whitespace-nowrap border-separate border-spacing-0">
                        <thead>
                          <tr className="text-gray-500 border-b border-gray-800">
                            <th className={`py-2 text-left border-b border-gray-800 ${stickyCellClass}`}>항목</th>
                            {filteredFins.map((f: any) => (
                              <th key={f.period} className="py-2 px-2 border-b border-gray-800">{f.period}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="font-mono">
                          <tr>
                            <td className={`py-2 text-left text-gray-400 border-b border-gray-800 ${stickyCellClass}`}>{isQuarterly ? '영업이익(4Q합)' : '영업이익'}</td>
                            {filteredFins.map((f: any) => (
                              <td key={f.period} className="px-2 py-2 border-b border-gray-800">
                                {f._op !== 0 ? (f._op / 100000000).toFixed(1) : '-'}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className={`py-2 text-left text-gray-400 border-b border-gray-800 ${stickyCellClass}`}>{isQuarterly ? '순이익(4Q합)' : '순이익'}</td>
                            {filteredFins.map((f: any) => (
                              <td key={f.period} className="px-2 py-2 border-b border-gray-800">
                                <div>{f._np !== 0 ? (f._np / 100000000).toFixed(1) : '-'}</div>
                                {isQuarterly && f._singleNp !== 0 && (
                                  <div className={`text-[9px] ${f._singleNp < 0 ? 'text-rose-400' : 'text-gray-500'}`} title="해당 분기 단일(3개월) 순이익">
                                    (당분기 {(f._singleNp / 100000000).toFixed(0)}억)
                                  </div>
                                )}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className={`py-2 text-left text-gray-400 border-b border-gray-800 ${stickyCellClass}`}>{isQuarterly ? '자본(분기말)' : '자본'}</td>
                            {filteredFins.map((f: any) => (
                              <td key={f.period} className="px-2 py-2 border-b border-gray-800">
                                {f._eq > 0 ? Math.round(f._eq / 100000000).toLocaleString() : '-'}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className={`py-2 text-left text-gray-400 border-b border-gray-800 ${stickyCellClass}`}>{isQuarterly ? 'EPS(4Q합)' : 'EPS'}</td>
                            {filteredFins.map((f: any) => (
                              <td key={f.period} className="px-2 py-2 border-b border-gray-800 text-green-400">
                                {f._eps !== 0 ? Math.round(f._eps).toLocaleString() : '-'}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className={`py-2 text-left text-gray-400 border-b border-gray-800 ${stickyCellClass}`}>{isQuarterly ? 'BPS(분기말)' : 'BPS'}</td>
                            {filteredFins.map((f: any) => (
                              <td key={f.period} className="px-2 py-2 border-b border-gray-800">
                                {f._bps > 0 ? Math.round(f._bps).toLocaleString() : '-'}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className={`py-2 text-left text-gray-400 border-b border-gray-800 ${stickyCellClass}`}>PER</td>
                            {filteredFins.map((f: any) => (
                              <td key={f.period} className="px-2 py-2 border-b border-gray-800 text-red-400">
                                {f._per !== 0 ? f._per.toFixed(2) : '-'}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className={`py-2 text-left text-gray-400 border-b border-gray-800 ${stickyCellClass}`}>PBR</td>
                            {filteredFins.map((f: any) => (
                              <td key={f.period} className="px-2 py-2 border-b border-gray-800 text-amber-300">
                                {f._pbr > 0 ? f._pbr.toFixed(2) : '-'}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className={`py-2 text-left text-gray-400 border-b border-gray-800 ${stickyCellClass}`}>ROE (%)</td>
                            {filteredFins.map((f: any) => (
                              <td key={f.period} className="px-2 py-2 border-b border-gray-800 text-blue-400">
                                {f._roe !== 0 ? f._roe.toFixed(2) : '-'}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className={`py-2 text-left text-emerald-400 font-semibold border-b border-gray-800 ${stickyCellClass}`}>
                              {isQuarterly ? '배당수익률 (현주가추정, %)' : '배당수익률 (현주가, %)'}
                            </td>
                            {filteredFins.map((f: any) => (
                              <td key={f.period} className="px-2 py-2 border-b border-gray-800 text-emerald-400 font-bold">
                                {f._divYield > 0 ? `${f._divYield.toFixed(2)}%` : '-'}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className={`py-2 text-left text-gray-400 border-b border-gray-800 ${stickyCellClass}`}>
                              {isQuarterly ? '주당배당금 (이익추정)' : '주당배당금'}
                            </td>
                            {filteredFins.map((f: any) => (
                              <td key={f.period} className="px-2 py-2 border-b border-gray-800 text-amber-300">
                                {f._dps > 0 ? Math.round(f._dps).toLocaleString() : '-'}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            <td className={`py-2 text-left text-gray-400 ${stickyCellClass}`}>
                              {isQuarterly ? '배당성향 (연간실제, %)' : '배당성향 (%)'}
                            </td>
                            {filteredFins.map((f: any) => (
                              <td key={f.period} className="px-2 py-2 text-cyan-300">
                                {f._payoutRatio > 0 ? `${f._payoutRatio.toFixed(1)}%` : '-'}
                              </td>
                            ))}
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </div>
            
          </div>

          {/* Right panel: Charts */}
          <div className="w-full lg:w-2/3 flex flex-col gap-4">
            <ChartsView ticker={stockDetails.stock.ticker} stockDetails={stockDetails} />
            {businessSummary && (
              <div className="bg-[#111] border border-gray-800 p-4 rounded text-sm text-gray-300 leading-relaxed whitespace-pre-wrap">
                <h3 className="text-white font-bold mb-2">종목 요약 (Naver)</h3>
                {businessSummary}
              </div>
            )}

            {/* ⚡ 뉴스·리포트·밸류체인 모멘텀 심층 분석 카드 */}
            <div className="bg-gradient-to-br from-[#101624] via-[#111827] to-[#0f172a] border border-amber-500/35 p-4 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-2">
                <div className="flex items-center gap-2">
                  <span className="text-base">⚡</span>
                  <h3 className="text-white font-extrabold text-sm">
                    뉴스 · 증권사 리포트 · 밸류체인 모멘텀 분석
                  </h3>
                  {catalystDetail?.updated_at_kst && (
                    <span className="text-[10px] text-gray-400 font-mono">
                      ({catalystDetail.updated_at_kst})
                    </span>
                  )}
                </div>
                {catalystLoading ? (
                  <span className="text-xs text-amber-300 animate-pulse">모멘텀 분석 집계 중...</span>
                ) : catalystDetail ? (
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2.5 py-0.5 rounded-md text-xs font-black font-mono border ${
                        Number(catalystDetail.score ?? 50) >= 70
                          ? 'bg-rose-500/20 border-rose-400/60 text-rose-200'
                          : Number(catalystDetail.score ?? 50) >= 58
                            ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                            : Number(catalystDetail.score ?? 50) <= 42
                              ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                              : 'bg-gray-800 border-gray-600 text-gray-200'
                      }`}
                    >
                      모멘텀 지수 {Number(catalystDetail.score ?? 50).toFixed(1)} / 100
                    </span>
                    <span className="text-xs font-bold text-amber-300">
                      {catalystDetail.direction_label || '➖ 중립'}
                    </span>
                  </div>
                ) : null}
              </div>

              {catalystDetail && (
                <>
                  {/* 3대 세부 기여도 + 소속 테마 */}
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="bg-black/40 border border-gray-800 rounded-lg px-2.5 py-2">
                      <div className="text-[10px] text-gray-400">🏛️ 직접 공시·뉴스</div>
                      <div
                        className={`text-sm font-black font-mono mt-0.5 ${
                          Number(catalystDetail.direct_score || 0) > 0
                            ? 'text-rose-300'
                            : Number(catalystDetail.direct_score || 0) < 0
                              ? 'text-sky-300'
                              : 'text-gray-300'
                        }`}
                      >
                        {Number(catalystDetail.direct_score || 0) >= 0 ? '+' : ''}
                        {Number(catalystDetail.direct_score || 0).toFixed(1)}
                      </div>
                    </div>
                    <div className="bg-black/40 border border-gray-800 rounded-lg px-2.5 py-2">
                      <div className="text-[10px] text-gray-400">📑 증권사 리포트</div>
                      <div className="text-sm font-black font-mono text-indigo-300 mt-0.5">
                        {Number(catalystDetail.report_score || 0) >= 0 ? '+' : ''}
                        {Number(catalystDetail.report_score || 0).toFixed(1)}
                      </div>
                    </div>
                    <div className="bg-black/40 border border-gray-800 rounded-lg px-2.5 py-2">
                      <div className="text-[10px] text-gray-400">🔗 밸류체인 전파</div>
                      <div
                        className={`text-sm font-black font-mono mt-0.5 ${
                          Number(catalystDetail.chain_score || 0) > 0
                            ? 'text-amber-300'
                            : Number(catalystDetail.chain_score || 0) < 0
                              ? 'text-sky-300'
                              : 'text-gray-300'
                        }`}
                      >
                        {Number(catalystDetail.chain_score || 0) >= 0 ? '+' : ''}
                        {Number(catalystDetail.chain_score || 0).toFixed(1)}
                      </div>
                    </div>
                  </div>

                  {/* 소속 밸류체인 테마 & 연동 테마 ETF */}
                  {((catalystDetail.themes && catalystDetail.themes.length > 0) ||
                    (catalystDetail.related_etfs && catalystDetail.related_etfs.length > 0)) && (
                    <div className="space-y-2">
                      {catalystDetail.themes && catalystDetail.themes.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-gray-400 font-bold">소속 테마:</span>
                          {catalystDetail.themes.map((th: any) => (
                            <span
                              key={th.id}
                              className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-950/70 border border-indigo-500/40 text-indigo-200"
                            >
                              {th.icon} {th.name} ({Number(th.momentum_score || 50).toFixed(0)}점)
                            </span>
                          ))}
                        </div>
                      )}

                      {catalystDetail.related_etfs && catalystDetail.related_etfs.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-gray-400 font-bold">📡 연동 테마 ETF:</span>
                          {catalystDetail.related_etfs.map((ef: any) => (
                            <a
                              key={ef.code}
                              href={`https://finance.naver.com/item/main.naver?code=${ef.code}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-black/50 border border-gray-700 hover:border-amber-400 text-gray-200 transition"
                            >
                              {ef.name}{' '}
                              <span
                                className={
                                  Number(ef.change_pct || 0) >= 0
                                    ? 'text-rose-400 font-bold'
                                    : 'text-sky-400 font-bold'
                                }
                              >
                                {Number(ef.change_pct || 0) >= 0 ? '+' : ''}
                                {Number(ef.change_pct || 0).toFixed(2)}%
                              </span>
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 점수 산정 근거 뉴스/공시 + 증권사 리포트 2열 배치 */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                    <div className="bg-black/35 border border-gray-800 rounded-lg p-2.5 space-y-1.5">
                      <div className="text-[11px] font-extrabold text-amber-300">
                        ⚡ 핵심 모멘텀 근거 (공시 · 뉴스 · 밸류체인)
                      </div>
                      {(catalystDetail.reasons || []).length === 0 ? (
                        <div className="text-[11px] text-gray-500 py-2">
                          최근 감지된 특이 뉴스/공시 촉매가 없습니다 (중립 50점).
                        </div>
                      ) : (
                        <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                          {(catalystDetail.reasons || []).slice(0, 6).map((rs: any, idx: number) => (
                            <a
                              key={idx}
                              href={rs.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block p-1.5 rounded bg-gray-900/70 hover:bg-gray-800 border border-gray-800 transition"
                            >
                              <div className="flex items-center justify-between gap-1 text-[10px]">
                                <span className="text-amber-300 font-bold truncate">
                                  [{rs.role}] {rs.stage_label}
                                </span>
                                <span
                                  className={`font-mono font-black ${
                                    Number(rs.points || 0) >= 0 ? 'text-rose-400' : 'text-sky-400'
                                  }`}
                                >
                                  {Number(rs.points || 0) >= 0 ? '+' : ''}
                                  {Number(rs.points || 0).toFixed(1)}
                                </span>
                              </div>
                              <div className="text-[11px] text-gray-200 line-clamp-1 mt-0.5">
                                {rs.title} ↗
                              </div>
                            </a>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-black/35 border border-gray-800 rounded-lg p-2.5 space-y-1.5">
                      <div className="text-[11px] font-extrabold text-indigo-300">
                        📑 최근 증권사 리포트 ({(catalystDetail.analyst_reports || []).length}건)
                      </div>
                      {(catalystDetail.analyst_reports || []).length === 0 ? (
                        <div className="text-[11px] text-gray-500 py-2">
                          최근 등록된 증권사 종목 리포트가 없습니다.
                        </div>
                      ) : (
                        <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                          {(catalystDetail.analyst_reports || []).map((rep: any, idx: number) => (
                            <a
                              key={idx}
                              href={rep.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block p-1.5 rounded bg-gray-900/70 hover:bg-gray-800 border border-gray-800 transition"
                            >
                              <div className="flex items-center justify-between text-[10px] text-indigo-300">
                                <span className="font-bold">{rep.broker}</span>
                                <span className="font-mono text-gray-400">{rep.date}</span>
                              </div>
                              <div className="text-[11px] text-gray-200 line-clamp-1 mt-0.5">
                                {rep.title} ↗
                              </div>
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* OpenDART 펀더멘탈 분석 + 연도별 PBR·ROE 추이 2열 동시 비교 */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              <FundamentalAnalysisView ticker={stockDetails.stock.ticker} compact />
              <AnnualPbrRoeChart
                annualRows={computedFinancials.annualRows}
                quarterlyRows={computedFinancials.quarterlyRows}
                stockName={stockDetails.stock.name}
              />
            </div>
          </div>

        </div>
      )}
    </div>
  );
}
