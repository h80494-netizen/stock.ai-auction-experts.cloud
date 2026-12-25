'use client';
import React, { useEffect, useMemo, useRef, useState } from 'react';

const SECTOR_PALETTE: string[] = [
  '#10b981', // emerald
  '#38bdf8', // sky
  '#f59e0b', // amber
  '#a855f7', // purple
  '#f43f5e', // rose
  '#2dd4bf', // teal
  '#fb923c', // orange
  '#818cf8', // indigo
  '#facc15', // yellow
  '#ec4899', // pink
  '#4ade80', // green
  '#60a5fa', // blue
  '#c084fc', // violet
  '#f87171', // red
  '#22d3ee', // cyan
  '#a3e635', // lime
];

const getSectorColor = (sectorName: string, indexHint: number = 0) => {
  if (!sectorName) return '#94a3b8';
  let hash = 0;
  for (let i = 0; i < sectorName.length; i++) {
    hash = (hash * 31 + sectorName.charCodeAt(i)) >>> 0;
  }
  return SECTOR_PALETTE[(hash + indexHint) % SECTOR_PALETTE.length];
};

export default function TetrisScreenerView({
  setGlobalSearchTicker,
  globalStocks,
  stocks,
  initialSector,
  onNavigateSectorRS,
}: any) {
  // 1. ROE 및 전분기 대비(QoQ) ROE 증가(기울기 우상향) 결합 모드
  // HIGH_OR_UP: ROE가 높은 수준이거나(OR) 전분기 대비 ROE가 증가하는 종목
  // HIGH_AND_UP: ROE도 높고(AND) 전분기 대비 ROE도 증가하는 종목
  // GROWTH_UPWARD: 성장주 전용 — PBR 고평가 여부와 무관하게 ROE가 높은 수준이고 증감폭(기울기 ΔROE > 0)이 우상향인 종목만 채택하여 플롯
  const [roeFilterMode, setRoeFilterMode] = useState<'HIGH_OR_UP' | 'HIGH_AND_UP' | 'GROWTH_UPWARD'>('HIGH_OR_UP');
  const [onlyUpwardSlope, setOnlyUpwardSlope] = useState<boolean>(false);

  // (1) 고ROE 수준 필터
  const [useRoe, setUseRoe] = useState<boolean>(true);
  const [minRoe, setMinRoe] = useState<number>(10);
  const [maxRoe, setMaxRoe] = useState<number>(80);

  // (2) 전분기 대비(QoQ) ROE 증가 필터
  const [useQoqRoe, setUseQoqRoe] = useState<boolean>(true);
  const [minQoqRoeDiff, setMinQoqRoeDiff] = useState<number>(1.0); // 전분기 대비 +1.0%p 이상 증가
  const [minRoeFloorForQoq, setMinRoeFloorForQoq] = useState<number>(4.0); // 최소 흑자 ROE 바닥(4% 이상)

  // (3) 저PBR 절대 수준 필터
  const [usePbr, setUsePbr] = useState<boolean>(true);
  const [minPbr, setMinPbr] = useState<number>(0.15);
  const [maxPbr, setMaxPbr] = useState<number>(1.2);

  // (4) 시가총액 규모 필터 (대형주 >= 1조 / 중형주 2천억~1조 / 소형주 < 2천억)
  const [useMcapTier, setUseMcapTier] = useState<boolean>(true);
  const [mcapTiers, setMcapTiers] = useState<Array<'LARGE' | 'MID' | 'SMALL'>>(['LARGE', 'MID', 'SMALL']);
  // 하위 호환 상태 (기본 비활성화)
  const [useQoqPbrLimit, setUseQoqPbrLimit] = useState<boolean>(false);
  const [maxQoqPbrDiff, setMaxQoqPbrDiff] = useState<number>(0.15);
  const [maxQoqPbrGrowthPct, setMaxQoqPbrGrowthPct] = useState<number>(15);

  // (5) 배당수익률 (%) 범위 필터 (기존 PER 범위 대체)
  const [useDivYield, setUseDivYield] = useState<boolean>(false);
  const [minDivYield, setMinDivYield] = useState<number>(2.0);
  const [maxDivYield, setMaxDivYield] = useState<number>(15.0);

  // (6) 외국인 순매수 강도 필터 (시총 대비 20일 · 5일 누적 순매수금액 증가 & 강도 변화율)
  const [useForeignIntensity, setUseForeignIntensity] = useState<boolean>(false);
  const [foreignMode, setForeignMode] = useState<'BOTH_20D_5D' | 'ACCEL_5D' | 'ONLY_20D' | 'ONLY_5D'>('BOTH_20D_5D');
  const [minForeign20dPct, setMinForeign20dPct] = useState<number>(0.1);
  const [minForeign5dPct, setMinForeign5dPct] = useState<number>(0.05);
  const [foreignSyncStatus, setForeignSyncStatus] = useState<any>(null);
  const [syncingForeign, setSyncingForeign] = useState<boolean>(false);
  const [fundSyncStatus, setFundSyncStatus] = useState<any>(null);
  const [syncingFund, setSyncingFund] = useState<boolean>(false);
  // 하위 호환 상태 (기본 비활성화)
  const [useRoePbrRatio, setUseRoePbrRatio] = useState<boolean>(false);
  const [minRoePbrRatio, setMinRoePbrRatio] = useState<number>(10.0);

  // (7) 분기 주가 상승률 & 시장/정렬 옵션
  const [usePriceChange, setUsePriceChange] = useState<boolean>(false);
  const [minPriceChange, setMinPriceChange] = useState<number>(-20);
  const [maxPriceChange, setMaxPriceChange] = useState<number>(25);

  const [marketFilter, setMarketFilter] = useState<'ALL' | 'KOSPI' | 'KOSDAQ'>('ALL');
  const [selectedSector, setSelectedSector] = useState<string>(initialSector || 'ALL');
  const [sectorTaxonomyMode, setSectorTaxonomyMode] = useState<'MAJOR' | 'SUB_SECTOR' | 'THEME'>('MAJOR');
  const [catalystThemes, setCatalystThemes] = useState<any[]>([]);
  const [bypassValuationFilters, setBypassValuationFilters] = useState<boolean>(false);
  const [stockSearchQuery, setStockSearchQuery] = useState<string>('');
  const [colorMode, setColorMode] = useState<'FOREIGN_5D' | 'SECTOR' | 'ROE_STATUS'>('FOREIGN_5D');
  const [useMcapBubbleSize, setUseMcapBubbleSize] = useState<boolean>(true);
  const [trimOutliers5Pct, setTrimOutliers5Pct] = useState<boolean>(true); // 차트 내 극단값(PER, ROE, ΔROE, PBR) 상하위 5% 제거 (기본 ON)
  const [sortBy, setSortBy] = useState<string>('SCORE_DESC');
  const [turnaroundFilter, setTurnaroundFilter] = useState<
    'ALL' | 'TURNAROUND_PROFIT' | 'TURNAROUND_LOSS' | 'BOTH_REVERSAL'
  >('ALL');
  const [chartSizePct, setChartSizePct] = useState<number>(75); // 그래프 박스 크기 축소/확대 비율 (50% ~ 100%, 디폴트 75%로 한눈에 표시)

  // 🏆 8대 멀티팩터 투자순위 스코어링 가중치 & 매크로/시총 선호 설정
  const [scoreWeights, setScoreWeights] = useState({
    divergence: 22, // ① 실적-주가 괴리 알파 (1순위 ROE↑·주가↓, 2순위 이익증가>주가↑)
    roe: 16,        // ② ROE 절대수준 & ΔROE 개선폭
    target: 14,     // ③ 목표가 대비 잠재력 (상승여력)
    pbr: 12,        // ④ PBR 저평가 (밸류에이션 갭)
    foreign: 12,    // ⑤ 외국인 순매수 강도 (20D·5D·가속)
    momentum: 12,   // ⑥ 뉴스·리포트·밸류체인 모멘텀 지수
    mcap: 6,        // ⑦ 시가총액 규모 (대·중·소형주)
    macro: 6,       // ⑧ 경기민감 / 경기둔감 매크로 적합도
  });
  const [macroRegime, setMacroRegime] = useState<'BALANCED' | 'CYCLICAL_PREF' | 'DEFENSIVE_PREF'>('BALANCED');
  const [mcapPreference, setMcapPreference] = useState<'LARGE_PREF' | 'BALANCED' | 'SMALL_MID_PREF'>('LARGE_PREF');
  const [cyclicalFilter, setCyclicalFilter] = useState<'ALL' | 'CYCLICAL' | 'DEFENSIVE' | 'GROWTH'>('ALL');
  const [onlyWithRealTarget, setOnlyWithRealTarget] = useState<boolean>(false);
  const [showScoringPanel, setShowScoringPanel] = useState<boolean>(true);
  const [showScoringManualModal, setShowScoringManualModal] = useState<boolean>(false);

  type TableSortKey =
    | 'INVEST_SCORE'
    | 'NAME'
    | 'SECTOR'
    | 'MARKET_CAP'
    | 'DIV_YIELD'
    | 'ROE'
    | 'QOQ_ROE_DIFF'
    | 'PBR'
    | 'TARGET_UPSIDE'
    | 'NEWS_MOMENTUM'
    | 'FOREIGN_20D'
    | 'FOREIGN_ACCEL'
    | 'PER'
    | 'PRICE_GROWTH'
    | 'TAGS';
  const [tableSortKey, setTableSortKey] = useState<TableSortKey | null>('INVEST_SCORE');
  const [tableSortDir, setTableSortDir] = useState<'asc' | 'desc'>('desc');

  const handleTableSort = (key: TableSortKey) => {
    if (tableSortKey === key) {
      setTableSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setTableSortKey(key);
      // PBR, ΔPBR, PER, 종목명, 업종은 기본 오름차순(낮은 밸류/가나다 우선)이 직관적이나,
      // 사용자가 한 번씩 클릭할 때마다 내림차순/오름차순이 즉시 토글되도록 명확히 설정
      const defaultAscKeys: TableSortKey[] = ['NAME', 'SECTOR', 'PBR', 'PER'];
      setTableSortDir(defaultAscKeys.includes(key) ? 'asc' : 'desc');
    }
  };

  useEffect(() => {
    if (initialSector) {
      if (String(initialSector).startsWith('THEME:')) {
        setSectorTaxonomyMode('THEME');
      }
      setSelectedSector(initialSector);
      setZoomPercent(100);
      setAnchorPoint(null);
    }
  }, [initialSector]);

  const [results, setResults] = useState<any[]>([]);
  const [universeResults, setUniverseResults] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [error, setError] = useState('');
  const [hoveredStock, setHoveredStock] = useState<any | null>(null);
  const [showQoqTrajectory, setShowQoqTrajectory] = useState<boolean>(false);
  const [showTopLabelsOnly, setShowTopLabelsOnly] = useState<boolean>(true);

  // 📄 종목랭킹 10개 단위 페이지네이션 & 좌측 고정열 연동 가로 스크롤 Ref
  const RANKING_PAGE_SIZE = 10;
  const [rankingPage, setRankingPage] = useState<number>(1);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const topScrollRef = useRef<HTMLDivElement | null>(null);
  const tableElRef = useRef<HTMLTableElement | null>(null);
  const [tableScrollWidth, setTableScrollWidth] = useState<number>(1850);
  const syncingScrollRef = useRef<boolean>(false);

  // 🔍 산점도 클릭 기준 고정점(Anchor) & 배율(%) 확대 상태 (디폴트 100%)
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [anchorPoint, setAnchorPoint] = useState<{
    pbr: number;
    roe: number;
    label?: string;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // 💾 필터 설정 영구 저장 상태 (서버 DB + 브라우저 localStorage 이중 고정)
  const [configSavedAt, setConfigSavedAt] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string>('');
  const [savingConfig, setSavingConfig] = useState<boolean>(false);

  const getCurrentFilterPayload = () => ({
    roe_filter_mode: roeFilterMode,
    only_upward_slope: onlyUpwardSlope || roeFilterMode === 'GROWTH_UPWARD',
    use_roe: useRoe,
    min_roe: minRoe,
    max_roe: maxRoe,
    use_qoq_roe: useQoqRoe,
    min_qoq_roe_diff: minQoqRoeDiff,
    min_roe_floor_for_qoq: minRoeFloorForQoq,
    use_pbr: usePbr,
    min_pbr: minPbr,
    max_pbr: maxPbr,
    use_qoq_pbr_limit: false,
    max_qoq_pbr_diff: maxQoqPbrDiff,
    max_qoq_pbr_growth_pct: maxQoqPbrGrowthPct,
    use_mcap_tier: useMcapTier,
    mcap_tiers: mcapTiers,
    use_div_yield: useDivYield,
    min_div_yield: minDivYield,
    max_div_yield: maxDivYield,
    use_per: false,
    use_foreign_intensity: useForeignIntensity,
    foreign_mode: foreignMode,
    min_foreign_20d_pct: minForeign20dPct,
    min_foreign_5d_pct: minForeign5dPct,
    use_roe_pbr_ratio: false,
    min_roe_pbr_ratio: minRoePbrRatio,
    use_price_change: usePriceChange,
    min_price_change: minPriceChange,
    max_price_change: maxPriceChange,
    market_filter: marketFilter,
    turnaround_filter: turnaroundFilter,
    bypass_valuation_filters: bypassValuationFilters,
    sort_by: sortBy,
    score_weights: scoreWeights,
    macro_regime: macroRegime,
    mcap_preference: mcapPreference,
    cyclical_filter: cyclicalFilter,
  });

  // 실시간 팩터 비중·매크로 국면·시총 선호 변경 시 즉시 종합 투자점수(0~100) 및 등급 재계산
  const computeLiveInvestScore = (it: any) => {
    const fs = it?.factor_scores || {};
    const sDiv = Number(fs.divergence ?? 50);
    const sRoe = Number(fs.roe ?? 50);
    const sTarget = Number(fs.target ?? 45);
    const sPbr = Number(fs.pbr ?? 50);
    const sForeign = Number(fs.foreign ?? 50);
    const sMomentum = Number(fs.momentum ?? it?.news_momentum_score ?? 50);

    const tier = it?.mcap_tier || (Number(it?.market_cap_eok || 0) >= 10000 ? 'LARGE' : Number(it?.market_cap_eok || 0) >= 2000 ? 'MID' : 'SMALL');
    const sMcap =
      mcapPreference === 'SMALL_MID_PREF'
        ? tier === 'SMALL'
          ? 88
          : tier === 'MID'
            ? 84
            : 60
        : mcapPreference === 'BALANCED'
          ? 75
          : tier === 'LARGE'
            ? 90
            : tier === 'MID'
              ? 76
              : 58;

    const cyc = it?.cyclical_type || 'GROWTH';
    const sMacro =
      macroRegime === 'CYCLICAL_PREF'
        ? cyc === 'CYCLICAL'
          ? 96
          : cyc === 'GROWTH'
            ? 74
            : 52
        : macroRegime === 'DEFENSIVE_PREF'
          ? cyc === 'DEFENSIVE'
            ? 96
            : cyc === 'GROWTH'
              ? 68
              : 50
          : 75;

    const wSum = Math.max(
      1,
      scoreWeights.divergence +
        scoreWeights.roe +
        scoreWeights.target +
        scoreWeights.pbr +
        scoreWeights.foreign +
        scoreWeights.momentum +
        scoreWeights.mcap +
        scoreWeights.macro
    );

    const total = Number(
      (
        (sDiv * scoreWeights.divergence +
          sRoe * scoreWeights.roe +
          sTarget * scoreWeights.target +
          sPbr * scoreWeights.pbr +
          sForeign * scoreWeights.foreign +
          sMomentum * scoreWeights.momentum +
          sMcap * scoreWeights.mcap +
          sMacro * scoreWeights.macro) /
        wSum
      ).toFixed(1)
    );

    const grade =
      total >= 80
        ? 'S'
        : total >= 72
          ? 'A+'
          : total >= 65
            ? 'A'
            : total >= 55
              ? 'B+'
              : total >= 45
                ? 'B'
                : 'C';

    return {
      score: total,
      grade,
      breakdown: {
        divergence: sDiv,
        roe: sRoe,
        target: sTarget,
        pbr: sPbr,
        foreign: sForeign,
        momentum: sMomentum,
        mcap: sMcap,
        macro: sMacro,
      },
    };
  };

  const selectMcapTier = (mode: 'ALL' | 'LARGE' | 'MID' | 'SMALL') => {
    const nextTiers: Array<'LARGE' | 'MID' | 'SMALL'> =
      mode === 'ALL' ? ['LARGE', 'MID', 'SMALL'] : [mode];
    setUseMcapTier(true);
    setMcapTiers(nextTiers);
    setZoomPercent(100);
    setAnchorPoint(null);
    executeScreener({
      use_mcap_tier: true,
      mcap_tiers: nextTiers,
    });
  };

  const fetchFundSyncStatus = async () => {
    try {
      const res = await fetch('/api/dart/screener/fundamentals-status', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data?.status) {
          setFundSyncStatus(data.status);
          return data.status;
        }
      }
    } catch {}
    return null;
  };

  const handleSyncFundamentals = async () => {
    setSyncingFund(true);
    try {
      await fetch('/api/dart/screener/sync-fundamentals', { method: 'POST' });
      let tries = 0;
      const poll = async () => {
        tries += 1;
        const st = await fetchFundSyncStatus();
        if (st && !st.running) {
          setSyncingFund(false);
          await executeScreener();
          return;
        }
        if (tries < 30) {
          setTimeout(poll, 2500);
        } else {
          setSyncingFund(false);
        }
      };
      setTimeout(poll, 2000);
    } catch {
      setSyncingFund(false);
    }
  };

  const fetchForeignSyncStatus = async () => {
    try {
      const res = await fetch('/api/dart/screener/foreign-status', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data?.status) {
          setForeignSyncStatus(data.status);
          return data.status;
        }
      }
    } catch {}
    return null;
  };

  const handleSyncForeignFlow = async () => {
    setSyncingForeign(true);
    try {
      await fetch('/api/dart/screener/sync-foreign', { method: 'POST' });
      let tries = 0;
      const poll = async () => {
        tries += 1;
        const st = await fetchForeignSyncStatus();
        if (st && !st.running) {
          setSyncingForeign(false);
          await executeScreener();
          return;
        }
        if (tries < 25) {
          setTimeout(poll, 2500);
        } else {
          setSyncingForeign(false);
        }
      };
      setTimeout(poll, 2000);
    } catch {
      setSyncingForeign(false);
    }
  };

  const applyFilterConfigToState = (cfg: Record<string, any>) => {
    if (!cfg || typeof cfg !== 'object') return;
    if (cfg.roe_filter_mode) setRoeFilterMode(cfg.roe_filter_mode);
    if (cfg.only_upward_slope !== undefined) {
      setOnlyUpwardSlope(Boolean(cfg.only_upward_slope) || cfg.roe_filter_mode === 'GROWTH_UPWARD');
    }
    if (cfg.use_roe !== undefined) setUseRoe(Boolean(cfg.use_roe));
    if (cfg.min_roe !== undefined) setMinRoe(Number(cfg.min_roe));
    if (cfg.max_roe !== undefined) setMaxRoe(Number(cfg.max_roe));
    if (cfg.use_qoq_roe !== undefined) setUseQoqRoe(Boolean(cfg.use_qoq_roe));
    if (cfg.min_qoq_roe_diff !== undefined) setMinQoqRoeDiff(Number(cfg.min_qoq_roe_diff));
    if (cfg.min_roe_floor_for_qoq !== undefined) setMinRoeFloorForQoq(Number(cfg.min_roe_floor_for_qoq));
    if (cfg.use_pbr !== undefined) setUsePbr(Boolean(cfg.use_pbr));
    if (cfg.min_pbr !== undefined) setMinPbr(Number(cfg.min_pbr));
    if (cfg.max_pbr !== undefined) setMaxPbr(Number(cfg.max_pbr));
    if (cfg.use_mcap_tier !== undefined) setUseMcapTier(Boolean(cfg.use_mcap_tier));
    if (Array.isArray(cfg.mcap_tiers) && cfg.mcap_tiers.length > 0) {
      setMcapTiers(cfg.mcap_tiers as Array<'LARGE' | 'MID' | 'SMALL'>);
    }
    if (cfg.use_div_yield !== undefined) setUseDivYield(Boolean(cfg.use_div_yield));
    if (cfg.min_div_yield !== undefined) setMinDivYield(Number(cfg.min_div_yield));
    if (cfg.max_div_yield !== undefined) setMaxDivYield(Number(cfg.max_div_yield));
    if (cfg.use_foreign_intensity !== undefined) setUseForeignIntensity(Boolean(cfg.use_foreign_intensity));
    if (cfg.foreign_mode) setForeignMode(cfg.foreign_mode);
    if (cfg.min_foreign_20d_pct !== undefined) setMinForeign20dPct(Number(cfg.min_foreign_20d_pct));
    if (cfg.min_foreign_5d_pct !== undefined) setMinForeign5dPct(Number(cfg.min_foreign_5d_pct));
    if (cfg.use_price_change !== undefined) setUsePriceChange(Boolean(cfg.use_price_change));
    if (cfg.min_price_change !== undefined) setMinPriceChange(Number(cfg.min_price_change));
    if (cfg.max_price_change !== undefined) setMaxPriceChange(Number(cfg.max_price_change));
    if (cfg.market_filter) setMarketFilter(cfg.market_filter);
    if (cfg.sort_by) setSortBy(cfg.sort_by);
  };

  const saveCurrentFilterConfig = async (applySearchAfterSave: boolean = true) => {
    setSavingConfig(true);
    setSaveMessage('');
    const currentCfg = getCurrentFilterPayload();
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('tetris_roe_pbr_saved_config_v1', JSON.stringify(currentCfg));
      }
      const res = await fetch('/api/dart/screener-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: currentCfg }),
      });
      const data = await res.json();
      if (data.success) {
        setConfigSavedAt(data.updated_at || new Date().toLocaleString());
        setSaveMessage('✅ 현재 필터 설정이 서버 DB에 영구 저장(고정)되었습니다!');
      } else {
        setSaveMessage('✅ 브라우저에 필터 설정이 저장되었습니다.');
      }
      if (applySearchAfterSave) {
        await executeScreener(currentCfg);
      }
    } catch {
      setSaveMessage('✅ 브라우저에 현재 필터 설정이 고정 저장되었습니다.');
      if (applySearchAfterSave) {
        await executeScreener(currentCfg);
      }
    } finally {
      setSavingConfig(false);
      setTimeout(() => setSaveMessage(''), 4000);
    }
  };

  const executeScreener = async (overrideParams?: Record<string, any>) => {
    setLoading(true);
    setError('');
    try {
      const payload = {
        ...getCurrentFilterPayload(),
        ...(overrideParams || {}),
      };

      const res = await fetch('/api/dart/screener', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) throw new Error('서버 응답 오류');
      const data = await res.json();
      if (data.success) {
        setResults(data.results || []);
        setZoomPercent(100);
        setAnchorPoint(null);
      } else {
        throw new Error(data.error || '필터링 실패');
      }
    } catch (err: any) {
      setError(err.message || '데이터를 불러오는 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let mounted = true;
    const initFromSavedConfig = async () => {
      let loadedCfg: Record<string, any> | null = null;
      try {
        const res = await fetch('/api/dart/screener-config');
        if (res.ok) {
          const data = await res.json();
          if (data.success && data.config) {
            loadedCfg = data.config;
            if (mounted && data.updated_at) {
              setConfigSavedAt(data.updated_at);
            }
          }
        }
      } catch {
        // ignore network error and fallback to localStorage
      }
      if (!loadedCfg && typeof window !== 'undefined') {
        try {
          const raw = window.localStorage.getItem('tetris_roe_pbr_saved_config_v1');
          if (raw) loadedCfg = JSON.parse(raw);
        } catch {
          loadedCfg = null;
        }
      }
      if (mounted) {
        fetchForeignSyncStatus();
        fetchFundSyncStatus();
        // 전체 상장종목(2,338개) 유니버스 및 16대 테마카드(밸류체인 종목코드 포함) 백그라운드 로드
        fetch('/api/catalyst/radar', { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .then((cData) => {
            if (mounted && cData?.success && Array.isArray(cData.themes)) {
              setCatalystThemes(cData.themes);
            }
          })
          .catch(() => {});
        fetch('/api/dart/screener', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bypass_valuation_filters: true, sort_by: 'NAME_ASC' }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((uData) => {
            if (mounted && uData?.success && Array.isArray(uData.results)) {
              setUniverseResults(uData.results);
            }
          })
          .catch(() => {});
      }
      if (mounted && loadedCfg) {
        // 사용자 요청: 디폴트 정렬을 종목명 가나다순(NAME_ASC)으로 유지하고, 음수 ΔPBR 상한(-0.5배 등)이 저장되어 82종목만 나오는 현상 자동 복구
        const fixedMaxPbrDiff =
          loadedCfg.max_qoq_pbr_diff !== undefined && Number(loadedCfg.max_qoq_pbr_diff) < 0
            ? 0.15
            : loadedCfg.max_qoq_pbr_diff;
        const cfgWithScoreDefault = {
          ...loadedCfg,
          use_qoq_pbr_limit: false,
          use_per: false,
          use_roe_pbr_ratio: false,
          sort_by: 'SCORE_DESC',
        };
        applyFilterConfigToState(cfgWithScoreDefault);
        setTableSortKey('INVEST_SCORE');
        setTableSortDir('desc');
        await executeScreener(cfgWithScoreDefault);
      } else if (mounted) {
        setTableSortKey('INVEST_SCORE');
        setTableSortDir('desc');
        await executeScreener({ sort_by: 'SCORE_DESC' });
      }
    };
    initFromSavedConfig();
    return () => {
      mounted = false;
    };
  }, []);

  const applyPreset = (
    preset: 'CORE_ROE_PBR' | 'QOQ_TURNAROUND' | 'DEEP_VALUE' | 'STRICT_BOTH' | 'GROWTH_UPWARD_SLOPE'
  ) => {
    if (preset === 'CORE_ROE_PBR') {
      // 핵심 기본: ROE 높거나(>=10%) 전분기 대비 증가(+1%p↑) & PBR 낮고(<=1.2배) 전분기 대비 PBR 미상승(<=+0.15배)
      setRoeFilterMode('HIGH_OR_UP');
      setOnlyUpwardSlope(false);
      setUseRoe(true);
      setMinRoe(10);
      setMaxRoe(80);
      setUseQoqRoe(true);
      setMinQoqRoeDiff(1.0);
      setMinRoeFloorForQoq(4.0);
      setUsePbr(true);
      setMinPbr(0.15);
      setMaxPbr(1.2);
      setUseQoqPbrLimit(true);
      setMaxQoqPbrDiff(0.15);
      setMaxQoqPbrGrowthPct(15);
      setUseDivYield(false);
      setMinDivYield(2.0);
      setMaxDivYield(15.0);
      setUseRoePbrRatio(true);
      setMinRoePbrRatio(10.0);
      executeScreener({
        roe_filter_mode: 'HIGH_OR_UP',
        only_upward_slope: false,
        use_roe: true,
        min_roe: 10,
        max_roe: 80,
        use_qoq_roe: true,
        min_qoq_roe_diff: 1.0,
        min_roe_floor_for_qoq: 4.0,
        use_pbr: true,
        min_pbr: 0.15,
        max_pbr: 1.2,
        use_qoq_pbr_limit: false,
        max_qoq_pbr_diff: 0.15,
        max_qoq_pbr_growth_pct: 15,
        use_div_yield: false,
        min_div_yield: 2.0,
        max_div_yield: 15.0,
        use_per: false,
        use_roe_pbr_ratio: false,
        min_roe_pbr_ratio: 10.0,
      });
    } else if (preset === 'GROWTH_UPWARD_SLOPE') {
      // ★ 성장주 우상향 체크 모드:
      // PBR이 높다는 것은 시장에서 프리미엄 평가를 받는 것이므로 PBR 상한 및 ΔPBR 상한을 해제하고,
      // 하나의 기업에 대해 전분기(2025.3Q~2026.2Q 4Q합) 점과 현재분기(2025.4Q~2026.3Q 4Q합) 점을 동시에 표시하며
      // 절대 ROE가 10% 이상이면서 기울기(ΔROE = 현재분기 ROE - 전분기 ROE > 0)가 우상향인 종목만 추출하여 플로팅!
      setRoeFilterMode('GROWTH_UPWARD');
      setOnlyUpwardSlope(true);
      setUseRoe(true);
      setMinRoe(10);
      setMaxRoe(100);
      setUseQoqRoe(true);
      setMinQoqRoeDiff(0.1);
      setMinRoeFloorForQoq(10.0);
      setUsePbr(false);
      setMinPbr(0.15);
      setMaxPbr(20.0);
      setUseQoqPbrLimit(false);
      setUseDivYield(false);
      setUseRoePbrRatio(false);
      setShowQoqTrajectory(true);
      setSortBy('QOQ_ROE_DIFF');
      executeScreener({
        roe_filter_mode: 'GROWTH_UPWARD',
        only_upward_slope: true,
        use_roe: true,
        min_roe: 10,
        max_roe: 100,
        use_qoq_roe: true,
        min_qoq_roe_diff: 0.1,
        min_roe_floor_for_qoq: 10.0,
        use_pbr: false,
        min_pbr: 0.15,
        max_pbr: 20.0,
        use_qoq_pbr_limit: false,
        use_div_yield: false,
        use_per: false,
        use_roe_pbr_ratio: false,
        sort_by: 'QOQ_ROE_DIFF',
      });
    } else if (preset === 'QOQ_TURNAROUND') {
      // 전분기 대비 ROE 급증(+2.5%p↑)했는데 PBR은 오히려 동결/하락(<=+0.05배)한 저평가 종목
      setRoeFilterMode('HIGH_OR_UP');
      setOnlyUpwardSlope(false);
      setUseRoe(false);
      setUseQoqRoe(true);
      setMinQoqRoeDiff(2.5);
      setMinRoeFloorForQoq(5.0);
      setUsePbr(true);
      setMinPbr(0.15);
      setMaxPbr(1.5);
      setUseQoqPbrLimit(true);
      setMaxQoqPbrDiff(0.05);
      setMaxQoqPbrGrowthPct(10);
      setUseDivYield(false);
      setUseRoePbrRatio(true);
      setMinRoePbrRatio(8.0);
      setSortBy('QOQ_ROE_DIFF');
      executeScreener({
        roe_filter_mode: 'HIGH_OR_UP',
        only_upward_slope: false,
        use_roe: false,
        use_qoq_roe: true,
        min_qoq_roe_diff: 2.5,
        min_roe_floor_for_qoq: 5.0,
        use_pbr: true,
        min_pbr: 0.15,
        max_pbr: 1.5,
        use_qoq_pbr_limit: false,
        max_qoq_pbr_diff: 0.05,
        max_qoq_pbr_growth_pct: 10,
        use_div_yield: false,
        use_per: false,
        use_roe_pbr_ratio: false,
        min_roe_pbr_ratio: 8.0,
        sort_by: 'QOQ_ROE_DIFF',
      });
    } else if (preset === 'DEEP_VALUE') {
      // 초저PBR(<=0.8배) + 고ROE(>=12%) + 고배당(>=3%)
      setRoeFilterMode('HIGH_OR_UP');
      setOnlyUpwardSlope(false);
      setUseRoe(true);
      setMinRoe(12);
      setMaxRoe(80);
      setUseQoqRoe(false);
      setUsePbr(true);
      setMinPbr(0.15);
      setMaxPbr(0.8);
      setUseQoqPbrLimit(true);
      setMaxQoqPbrDiff(0.10);
      setMaxQoqPbrGrowthPct(12);
      setUseDivYield(true);
      setMinDivYield(3.0);
      setMaxDivYield(15.0);
      setUseRoePbrRatio(true);
      setMinRoePbrRatio(15.0);
      setSortBy('DIV_YIELD_DESC');
      setTableSortKey('DIV_YIELD');
      setTableSortDir('desc');
      executeScreener({
        roe_filter_mode: 'HIGH_OR_UP',
        only_upward_slope: false,
        use_roe: true,
        min_roe: 12,
        max_roe: 80,
        use_qoq_roe: false,
        use_pbr: true,
        min_pbr: 0.15,
        max_pbr: 0.8,
        use_qoq_pbr_limit: false,
        max_qoq_pbr_diff: 0.10,
        max_qoq_pbr_growth_pct: 12,
        use_div_yield: true,
        min_div_yield: 3.0,
        max_div_yield: 15.0,
        use_per: false,
        use_roe_pbr_ratio: false,
        min_roe_pbr_ratio: 15.0,
        sort_by: 'DIV_YIELD_DESC',
      });
    } else if (preset === 'STRICT_BOTH') {
      // ROE >= 10% 이면서 동시에(AND) 전분기 대비 ROE +1.5%p 이상 상승 + PBR <= 1.0배 + PBR 증가 <= +0.10배
      setRoeFilterMode('HIGH_AND_UP');
      setOnlyUpwardSlope(true);
      setUseRoe(true);
      setMinRoe(10);
      setMaxRoe(80);
      setUseQoqRoe(true);
      setMinQoqRoeDiff(1.5);
      setMinRoeFloorForQoq(10.0);
      setUsePbr(true);
      setMinPbr(0.15);
      setMaxPbr(1.0);
      setUseQoqPbrLimit(true);
      setMaxQoqPbrDiff(0.10);
      setMaxQoqPbrGrowthPct(10);
      setUseDivYield(false);
      setUseRoePbrRatio(true);
      setMinRoePbrRatio(12.0);
      executeScreener({
        roe_filter_mode: 'HIGH_AND_UP',
        only_upward_slope: true,
        use_roe: true,
        min_roe: 10,
        max_roe: 80,
        use_qoq_roe: true,
        min_qoq_roe_diff: 1.5,
        min_roe_floor_for_qoq: 10.0,
        use_pbr: true,
        min_pbr: 0.15,
        max_pbr: 1.0,
        use_qoq_pbr_limit: false,
        max_qoq_pbr_diff: 0.10,
        max_qoq_pbr_growth_pct: 10,
        use_div_yield: false,
        use_per: false,
        use_roe_pbr_ratio: false,
        min_roe_pbr_ratio: 12.0,
      });
    }
  };

  const getStockName = (item: any) => {
    if (item?.name && item.name !== item.ticker) return item.name;
    const combined = [...(globalStocks || []), ...(stocks || [])];
    const s = combined.find((x: any) => x.ticker === item.ticker || x.ticker?.includes(item.ticker));
    return s ? s.name : item.ticker;
  };

  // 영문 브랜드명(POSCO홀딩스 등)이 가나다순에서 맨 뒤로 밀리거나 '포스코' 한글 검색에서 누락되지 않도록 정규화
  const normalizeKoreanSortKey = (rawName: string) => {
    const s = String(rawName || '').trim();
    const upper = s.toUpperCase();
    if (upper.startsWith('POSCO')) return '포스코' + s.slice(5);
    if (upper.startsWith('NAVER')) return '네이버' + s.slice(5);
    return s;
  };

  // 섹터(중분류 31개 vs 거래소 세부업종 64개) 기준 종목 수 집계 및 섹터 필터링된 결과
  const getItemSectorLabel = (it: any) => {
    if (sectorTaxonomyMode === 'SUB_SECTOR') {
      return String(it?.sub_sector || it?.sector || '기타').trim() || '기타';
    }
    return String(it?.sector || '기타').trim() || '기타';
  };

  const sectorStats = useMemo(() => {
    const matchedCounts: Record<string, number> = {};
    const totalCounts: Record<string, number> = {};

    const universeSource = universeResults.length > 0 ? universeResults : results;
    universeSource.forEach((it: any) => {
      const sec = getItemSectorLabel(it);
      totalCounts[sec] = (totalCounts[sec] || 0) + 1;
    });
    results.forEach((it: any) => {
      const sec = getItemSectorLabel(it);
      matchedCounts[sec] = (matchedCounts[sec] || 0) + 1;
    });

    const allSectors = Array.from(new Set([...Object.keys(totalCounts), ...Object.keys(matchedCounts)]));
    return allSectors
      .sort((a, b) => a.localeCompare(b, 'ko'))
      .map((sector, idx) => ({
        sector,
        count: matchedCounts[sector] || 0,
        totalCount: totalCounts[sector] || matchedCounts[sector] || 0,
        color: getSectorColor(sector, idx),
      }));
  }, [results, universeResults, sectorTaxonomyMode]);

  const sectorColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    sectorStats.forEach((s) => {
      map[s.sector] = s.color;
    });
    return map;
  }, [sectorStats]);

  // 16대 테마카드 메타 (고유 코드 T01~T16 + 소속 밸류체인 전체 종목코드 집합 + 필터통과/전체 종목수 집계)
  const themeCardsMeta = useMemo(() => {
    const matchedTickerSet = new Set(results.map((it: any) => String(it.ticker || '').replace('KRX:', '').trim()));
    const universeTickerSet = new Set(
      (universeResults.length > 0 ? universeResults : results).map((it: any) =>
        String(it.ticker || '').replace('KRX:', '').trim()
      )
    );
    return (catalystThemes || []).map((th: any, idx: number) => {
      const code = String(th.theme_code || `T${String(idx + 1).padStart(2, '0')}`);
      const rawTickers: string[] = Array.isArray(th.all_tickers) && th.all_tickers.length > 0
        ? th.all_tickers
        : [
            ...(th.core_stocks || []).map((s: any) => s.ticker),
            ...(th.related_stocks || []).map((s: any) => s.ticker),
            ...(th.bearish_stocks || []).map((s: any) => s.ticker),
          ];
      const uniqueTickers = Array.from(
        new Set(rawTickers.map((tk) => String(tk || '').replace('KRX:', '').trim()).filter(Boolean))
      );
      const tickerSet = new Set(uniqueTickers);
      const totalCount = uniqueTickers.filter((tk) => universeTickerSet.has(tk)).length || uniqueTickers.length;
      const matchedCount = uniqueTickers.filter((tk) => matchedTickerSet.has(tk)).length;
      return {
        id: th.id,
        sectorKey: `THEME:${th.id}`,
        themeCode: code,
        icon: th.icon || '⚡',
        name: th.name || th.id,
        momentumScore: Number(th.momentum_score ?? 50),
        etfAvgChangePct: Number(th.etf_avg_change_pct ?? 0),
        tickerSet,
        totalCount,
        matchedCount,
        color: getSectorColor(th.name || th.id, idx),
      };
    });
  }, [catalystThemes, results, universeResults]);

  const selectedThemeMeta = useMemo(() => {
    if (!selectedSector || !selectedSector.startsWith('THEME:')) return null;
    return themeCardsMeta.find((t) => t.sectorKey === selectedSector) || null;
  }, [selectedSector, themeCardsMeta]);

  const selectedSectorDisplay = useMemo(() => {
    if (selectedSector === 'ALL') return '전체 섹터';
    if (selectedThemeMeta) {
      return `${selectedThemeMeta.themeCode} · ${selectedThemeMeta.icon} ${selectedThemeMeta.name}`;
    }
    return selectedSector;
  }, [selectedSector, selectedThemeMeta]);

  const filteredResults = useMemo(() => {
    // ★ 핵심: 특정 업종 또는 16대 테마카드(THEME:*)를 단독 선택했거나 '전종목 제한해제'가 켜져 있을 때는
    // 전체 활성 상장사 유니버스(universeResults)에서 해당 섹터/테마 소속 종목을 빠짐없이 가져옵니다!
    const isSpecificSectorSelected = Boolean(selectedSector && selectedSector !== 'ALL');
    let base =
      (bypassValuationFilters || isSpecificSectorSelected) && universeResults.length > 0
        ? [...universeResults]
        : [...results];
    if (isSpecificSectorSelected) {
      if (selectedThemeMeta) {
        base = base.filter((it: any) => {
          const cleanTk = String(it.ticker || '').replace('KRX:', '').trim();
          return selectedThemeMeta.tickerSet.has(cleanTk);
        });
      } else {
        base = base.filter(
          (it: any) =>
            getItemSectorLabel(it) === selectedSector ||
            String(it.sector || '').trim() === selectedSector ||
            String(it.sub_sector || '').trim() === selectedSector
        );
      }
    }
    if (stockSearchQuery.trim()) {
      const q = stockSearchQuery.trim().toLowerCase();
      base = base.filter((it: any) => {
        const rawNm = String(getStockName(it) || '');
        const normNm = normalizeKoreanSortKey(rawNm);
        return (
          rawNm.toLowerCase().includes(q) ||
          normNm.toLowerCase().includes(q) ||
          String(it.ticker || '').toLowerCase().includes(q) ||
          String(it.sub_sector || '').toLowerCase().includes(q) ||
          String(it.business_desc || '').toLowerCase().includes(q)
        );
      });
    }
    // ④ 시가총액 규모(대형주/중형주/소형주) 실시간 필터링 (전종목 보기 ON 시 해제)
    if (useMcapTier && !bypassValuationFilters && mcapTiers.length > 0 && mcapTiers.length < 3) {
      base = base.filter((it: any) => {
        const cap = Number(it.market_cap_eok || 0);
        const tier = it.mcap_tier || (cap >= 10000 ? 'LARGE' : cap >= 2000 ? 'MID' : 'SMALL');
        return mcapTiers.includes(tier);
      });
    }
    // ⑤ 배당수익률 (%) 범위 실시간 필터링
    if (useDivYield && !bypassValuationFilters) {
      base = base.filter((it: any) => {
        const dy = Number(it.div_yield ?? 0);
        return dy >= minDivYield && dy <= maxDivYield;
      });
    }
    // ⑥ 외국인 순매수 강도(20D/5D 시총대비 & 가속) 실시간 필터링
    if (useForeignIntensity && !bypassValuationFilters) {
      base = base.filter((it: any) => {
        const f20 = Number(it.foreign_intensity_20d_pct ?? 0);
        const f5 = Number(it.foreign_intensity_5d_pct ?? 0);
        const fChg = Number(it.foreign_intensity_change_pct ?? 0);
        if (foreignMode === 'BOTH_20D_5D') {
          return f20 >= minForeign20dPct && f5 >= minForeign5dPct;
        }
        if (foreignMode === 'ACCEL_5D') {
          return f5 > 0 && f5 >= minForeign5dPct && fChg >= 0;
        }
        if (foreignMode === 'ONLY_20D') {
          return f20 >= minForeign20dPct;
        }
        if (foreignMode === 'ONLY_5D') {
          return f5 >= minForeign5dPct;
        }
        return true;
      });
    }
    if (turnaroundFilter === 'TURNAROUND_PROFIT') {
      base = base.filter(
        (it: any) =>
          it.roe_turnaround_type === 'TURNAROUND_PROFIT' ||
          (Number(it.prev_q_roe) < 0 && Number(it.roe) > 0)
      );
    } else if (turnaroundFilter === 'TURNAROUND_LOSS') {
      base = base.filter(
        (it: any) =>
          it.roe_turnaround_type === 'TURNAROUND_LOSS' ||
          (Number(it.prev_q_roe) > 0 && Number(it.roe) < 0)
      );
    } else if (turnaroundFilter === 'BOTH_REVERSAL') {
      base = base.filter(
        (it: any) =>
          it.roe_turnaround_type === 'TURNAROUND_PROFIT' ||
          it.roe_turnaround_type === 'TURNAROUND_LOSS' ||
          (Number(it.prev_q_roe) < 0 && Number(it.roe) > 0) ||
          (Number(it.prev_q_roe) > 0 && Number(it.roe) < 0)
      );
    }
    if (
      !bypassValuationFilters &&
      (onlyUpwardSlope || roeFilterMode === 'GROWTH_UPWARD') &&
      turnaroundFilter !== 'TURNAROUND_LOSS' &&
      turnaroundFilter !== 'BOTH_REVERSAL'
    ) {
      const floorRoe = useRoe ? minRoe : 10.0;
      const minSlope = useQoqRoe && minQoqRoeDiff > 0 ? minQoqRoeDiff : 0.01;
      base = base.filter(
        (it: any) =>
          Number(it.roe || 0) >= floorRoe &&
          Number(it.qoq_roe_diff || 0) >= minSlope &&
          Number(it.qoq_roe_diff || 0) > 0
      );
    }

    if (cyclicalFilter !== 'ALL') {
      base = base.filter((it: any) => (it.cyclical_type || 'GROWTH') === cyclicalFilter);
    }
    if (onlyWithRealTarget) {
      base = base.filter(
        (it: any) =>
          Boolean(it.has_real_target) ||
          (Number(it.target_price || 0) > 0 && it.target_price_source === 'CONSENSUS')
      );
    }
    // 각 종목에 실시간 팩터 비중이 반영된 투자점수(_liveScore, _liveGrade, _liveBreakdown) 부여
    base = base.map((it: any) => {
      const sc = computeLiveInvestScore(it);
      return {
        ...it,
        _liveScore: sc.score,
        _liveGrade: sc.grade,
        _liveBreakdown: sc.breakdown,
      };
    });

    if (tableSortKey) {
      const dir = tableSortDir === 'asc' ? 1 : -1;
      base.sort((a: any, b: any) => {
        switch (tableSortKey) {
          case 'INVEST_SCORE': {
            const diff = Number(a._liveScore ?? a.invest_score ?? 0) - Number(b._liveScore ?? b.invest_score ?? 0);
            if (Math.abs(diff) > 0.001) return diff * dir;
            return (Number(a.target_upside_pct ?? 0) - Number(b.target_upside_pct ?? 0)) * dir;
          }
          case 'TARGET_UPSIDE':
            return (Number(a.target_upside_pct ?? -999) - Number(b.target_upside_pct ?? -999)) * dir;
          case 'NEWS_MOMENTUM': {
            const diff = Number(a.news_momentum_score ?? 50) - Number(b.news_momentum_score ?? 50);
            if (Math.abs(diff) > 0.001) return diff * dir;
            return (Number(a._liveScore ?? a.invest_score ?? 0) - Number(b._liveScore ?? b.invest_score ?? 0)) * dir;
          }
          case 'NAME':
            return normalizeKoreanSortKey(getStockName(a)).localeCompare(normalizeKoreanSortKey(getStockName(b)), 'ko') * dir;
          case 'SECTOR': {
            const sa = `${a.market || ''} ${a.sector || ''}`;
            const sb = `${b.market || ''} ${b.sector || ''}`;
            return sa.localeCompare(sb, 'ko') * dir;
          }
          case 'MARKET_CAP':
            return (Number(a.market_cap_eok ?? a.price ?? 0) - Number(b.market_cap_eok ?? b.price ?? 0)) * dir;
          case 'DIV_YIELD': {
            const diff = Number(a.div_yield ?? 0) - Number(b.div_yield ?? 0);
            if (Math.abs(diff) > 0.001) return diff * dir;
            return (Number(a._liveScore ?? a.invest_score ?? 0) - Number(b._liveScore ?? b.invest_score ?? 0)) * dir;
          }
          case 'ROE':
            return (Number(a.roe ?? -9999) - Number(b.roe ?? -9999)) * dir;
          case 'QOQ_ROE_DIFF':
            return (Number(a.qoq_roe_diff ?? -9999) - Number(b.qoq_roe_diff ?? -9999)) * dir;
          case 'PBR':
            return (Number(a.pbr ?? 9999) - Number(b.pbr ?? 9999)) * dir;
          case 'FOREIGN_20D':
            return (Number(a.foreign_intensity_20d_pct ?? -9999) - Number(b.foreign_intensity_20d_pct ?? -9999)) * dir;
          case 'FOREIGN_ACCEL':
            return (Number(a.foreign_intensity_change_pct ?? -9999) - Number(b.foreign_intensity_change_pct ?? -9999)) * dir;
          case 'PER': {
            const pa = Number(a.per) > 0 ? Number(a.per) : 999999;
            const pb = Number(b.per) > 0 ? Number(b.per) : 999999;
            return (pa - pb) * dir;
          }
          case 'PRICE_GROWTH':
            return (Number(a.qoq_price_growth_pct ?? -9999) - Number(b.qoq_price_growth_pct ?? -9999)) * dir;
          case 'TAGS': {
            const ta = (a.selection_tags || []).join(' ');
            const tb = (b.selection_tags || []).join(' ');
            return ta.localeCompare(tb, 'ko') * dir;
          }
          default:
            return 0;
        }
      });
    }

    return base;
  }, [
    results,
    universeResults,
    selectedSector,
    selectedThemeMeta,
    turnaroundFilter,
    onlyUpwardSlope,
    roeFilterMode,
    useRoe,
    minRoe,
    useQoqRoe,
    minQoqRoeDiff,
    tableSortKey,
    tableSortDir,
    sectorTaxonomyMode,
    bypassValuationFilters,
    stockSearchQuery,
    useMcapTier,
    mcapTiers,
    useDivYield,
    minDivYield,
    maxDivYield,
    useForeignIntensity,
    foreignMode,
    minForeign20dPct,
    minForeign5dPct,
    cyclicalFilter,
    onlyWithRealTarget,
    scoreWeights,
    macroRegime,
    mcapPreference,
  ]);

  // ★ 산점도 차트와 하단 'ROE/PBR 저평가·실적개선 발굴 종목 리스트'가 100% 동일한 표기 종목을 공유하도록 상위에서 계산
  const chartPlotState = useMemo(() => {
    const rawCandidateItems = filteredResults.slice(0, 350);

    const getPercentileBounds = (arr: number[], lowPct = 0.05, highPct = 0.95) => {
      if (arr.length < 10) {
        return {
          lo: arr.length ? Math.min(...arr) : -999999,
          hi: arr.length ? Math.max(...arr) : 999999,
        };
      }
      const sorted = [...arr].sort((a, b) => a - b);
      const loIdx = Math.max(0, Math.floor(sorted.length * lowPct));
      const hiIdx = Math.min(sorted.length - 1, Math.ceil(sorted.length * highPct) - 1);
      return { lo: sorted[loIdx], hi: sorted[hiIdx] };
    };

    let plotItems = rawCandidateItems;
    let trimmedOutlierCount = 0;

    if (trimOutliers5Pct && rawCandidateItems.length >= 12) {
      const roeBounds = getPercentileBounds(
        rawCandidateItems.map((it: any) => Number(it.roe) || 0),
        0.05,
        0.95
      );
      const qoqRoeBounds = getPercentileBounds(
        rawCandidateItems.map((it: any) => Number(it.qoq_roe_diff) || 0),
        0.05,
        0.95
      );
      const pbrBounds = getPercentileBounds(
        rawCandidateItems.map((it: any) => Number(it.pbr) || 0).filter((v) => v > 0),
        0.02,
        0.95
      );
      const validPers = rawCandidateItems
        .map((it: any) => Number(it.per) || 0)
        .filter((v) => v > 0);
      const perBounds = getPercentileBounds(validPers, 0.02, 0.95);

      const trimmed = rawCandidateItems.filter((it: any) => {
        const rVal = Number(it.roe) || 0;
        const qrVal = Number(it.qoq_roe_diff) || 0;
        const pbrVal = Number(it.pbr) || 0;
        const perVal = Number(it.per) || 0;

        if (rVal < roeBounds.lo || rVal > roeBounds.hi) return false;
        if (qrVal < qoqRoeBounds.lo || qrVal > qoqRoeBounds.hi) return false;
        if (pbrVal > pbrBounds.hi) return false;
        if (perVal > 0 && validPers.length >= 12 && perVal > Math.max(250, perBounds.hi)) return false;
        return true;
      });

      if (trimmed.length >= 5) {
        trimmedOutlierCount = rawCandidateItems.length - trimmed.length;
        plotItems = trimmed;
      }
    }

    const isDualTrajectoryActive = showQoqTrajectory || onlyUpwardSlope || roeFilterMode === 'GROWTH_UPWARD';

    const curPbrVals = plotItems.map((it: any) => Number(it.pbr) || 0).filter((v) => v > 0);
    const maxCurPbr = curPbrVals.length ? Math.max(...curPbrVals) : 5.0;
    const prevPbrVals = isDualTrajectoryActive
      ? plotItems
          .map((it: any) => Number(it.prev_q_pbr) || 0)
          .filter((v) => v > 0 && v <= maxCurPbr * 1.15)
      : [];
    const allXForAxis = [...curPbrVals, ...prevPbrVals];

    const curRoeVals = plotItems.map((it: any) => Number(it.roe) || 0);
    const minCurRoe = curRoeVals.length ? Math.min(...curRoeVals) : -15;
    const maxCurRoe = curRoeVals.length ? Math.max(...curRoeVals) : 40;
    const prevRoeVals = isDualTrajectoryActive
      ? plotItems
          .map((it: any) => Number(it.prev_q_roe) || 0)
          .filter((v) => v >= minCurRoe - 5 && v <= maxCurRoe + 5)
      : [];
    const allYForAxis = [...curRoeVals, ...prevRoeVals];

    const minXRaw = allXForAxis.length ? Math.min(...allXForAxis, 0.15) : 0.1;
    const maxXRaw = allXForAxis.length ? Math.max(...allXForAxis, 1.05) : 1.5;
    const defaultXMin = Math.max(0, Number((minXRaw - 0.06).toFixed(2)));
    const defaultXMax = Number((maxXRaw + Math.max(0.1, (maxXRaw - minXRaw) * 0.1)).toFixed(2));

    const minYRaw = allYForAxis.length ? Math.min(...allYForAxis, 4) : 0;
    const maxYRaw = allYForAxis.length ? Math.max(...allYForAxis, 22) : 35;
    const defaultYMin = Number((minYRaw - Math.max(2, (maxYRaw - minYRaw) * 0.1)).toFixed(1));
    const defaultYMax = Number((maxYRaw + Math.max(3, (maxYRaw - minYRaw) * 0.12)).toFixed(1));

    const sortedPbr = [...curPbrVals].sort((a, b) => a - b);
    const sortedRoe = [...curRoeVals].sort((a, b) => a - b);
    const medianPbr = sortedPbr.length
      ? Number(sortedPbr[Math.floor(sortedPbr.length * 0.45)].toFixed(2))
      : Number(((defaultXMin + defaultXMax) / 2).toFixed(2));
    const medianRoe = sortedRoe.length
      ? Number(sortedRoe[Math.floor(sortedRoe.length * 0.5)].toFixed(1))
      : Number(((defaultYMin + defaultYMax) / 2).toFixed(1));

    const effectiveAnchor = anchorPoint || {
      pbr: medianPbr,
      roe: medianRoe,
      label: '밀집 중심(자동)',
    };

    const baseXSpan = Math.max(0.1, defaultXMax - defaultXMin);
    const baseYSpan = Math.max(4.0, defaultYMax - defaultYMin);
    const safeZoomPct = Math.max(40, Math.min(1000, zoomPercent));
    const scaleFactor = 100 / safeZoomPct;

    let xMin = defaultXMin;
    let xMax = defaultXMax;
    let yMin = defaultYMin;
    let yMax = defaultYMax;

    if (safeZoomPct !== 100) {
      const halfX = (baseXSpan * scaleFactor) / 2;
      const halfY = (baseYSpan * scaleFactor) / 2;
      xMin = Math.max(0, Number((effectiveAnchor.pbr - halfX).toFixed(3)));
      xMax = Number((xMin + halfX * 2).toFixed(3));
      yMin = Number((effectiveAnchor.roe - halfY).toFixed(2));
      yMax = Number((effectiveAnchor.roe + halfY).toFixed(2));
    }

    // 실제로 현재 차트 좌표 영역 안에 그려지는 종목만 추출하여 하단 테이블과 100% 일치시킴
    const visibleItems = plotItems.filter((it: any) => {
      const pbrVal = Number(it.pbr) || 0;
      const roeVal = Number(it.roe) || 0;
      return pbrVal >= xMin && pbrVal <= xMax && roeVal >= yMin && roeVal <= yMax;
    });

    return {
      plotItems,
      visibleItems,
      trimmedOutlierCount,
      isDualTrajectoryActive,
      effectiveAnchor,
      safeZoomPct,
      xMin,
      xMax,
      yMin,
      yMax,
    };
  }, [
    filteredResults,
    trimOutliers5Pct,
    showQoqTrajectory,
    onlyUpwardSlope,
    roeFilterMode,
    anchorPoint,
    zoomPercent,
  ]);

  // 📄 종목랭킹 10개 단위 페이지네이션 계산 및 조건 변경 시 1페이지 자동 초기화
  const totalRankingItems = chartPlotState.visibleItems.length;
  const totalRankingPages = Math.max(1, Math.ceil(totalRankingItems / RANKING_PAGE_SIZE));
  const safeRankingPage = Math.min(Math.max(1, rankingPage), totalRankingPages);
  const rankingStartIdx = (safeRankingPage - 1) * RANKING_PAGE_SIZE;
  const paginatedRankingItems = useMemo(
    () => chartPlotState.visibleItems.slice(rankingStartIdx, rankingStartIdx + RANKING_PAGE_SIZE),
    [chartPlotState.visibleItems, rankingStartIdx]
  );

  useEffect(() => {
    setRankingPage(1);
  }, [
    selectedSector,
    tableSortKey,
    tableSortDir,
    stockSearchQuery,
    cyclicalFilter,
    turnaroundFilter,
    bypassValuationFilters,
    results.length,
  ]);

  useEffect(() => {
    if (rankingPage > totalRankingPages) {
      setRankingPage(totalRankingPages);
    }
  }, [rankingPage, totalRankingPages]);

  useEffect(() => {
    const syncWidth = () => {
      if (tableElRef.current) {
        const w = tableElRef.current.scrollWidth;
        if (w > 400) setTableScrollWidth(w);
      }
    };
    syncWidth();
    const timer = setTimeout(syncWidth, 120);
    window.addEventListener('resize', syncWidth);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', syncWidth);
    };
  }, [paginatedRankingItems.length, selectedSector, safeRankingPage]);

  const handleTopScrollSync = () => {
    if (syncingScrollRef.current) return;
    if (!topScrollRef.current || !tableScrollRef.current) return;
    syncingScrollRef.current = true;
    tableScrollRef.current.scrollLeft = topScrollRef.current.scrollLeft;
    requestAnimationFrame(() => {
      syncingScrollRef.current = false;
    });
  };

  const handleTableScrollSync = () => {
    if (syncingScrollRef.current) return;
    if (!topScrollRef.current || !tableScrollRef.current) return;
    syncingScrollRef.current = true;
    topScrollRef.current.scrollLeft = tableScrollRef.current.scrollLeft;
    requestAnimationFrame(() => {
      syncingScrollRef.current = false;
    });
  };

  const scrollTableHorizontally = (deltaX: number) => {
    if (!tableScrollRef.current) return;
    tableScrollRef.current.scrollBy({ left: deltaX, behavior: 'smooth' });
  };

  const buildPageNumbers = (cur: number, total: number): Array<number | '...'> => {
    if (total <= 9) return Array.from({ length: total }, (_, i) => i + 1);
    const pages: Array<number | '...'> = [1];
    const start = Math.max(2, cur - 2);
    const end = Math.min(total - 1, cur + 2);
    if (start > 2) pages.push('...');
    for (let p = start; p <= end; p++) pages.push(p);
    if (end < total - 1) pages.push('...');
    pages.push(total);
    return pages;
  };

  const handleExportRankingExcel = async () => {
    const exportSource =
      chartPlotState.visibleItems.length > 0 ? chartPlotState.visibleItems : filteredResults;
    if (!exportSource || exportSource.length === 0) {
      alert('저장할 종목랭킹 리스트가 없습니다.');
      return;
    }

    setExportingExcel(true);
    const nowKst = new Date(Date.now() + 9 * 3600 * 1000);
    const tsTag = nowKst
      .toISOString()
      .replace(/[-:T]/g, '')
      .slice(0, 12);
    const sectorTag = String(selectedSector === 'ALL' ? '전체' : selectedSectorDisplay).replace(/[\\/:*?"<>|\s]/g, '_');

    const payloadRows = exportSource.map((it: any, idx: number) => ({
      ...it,
      rank: idx + 1,
      name: getStockName(it),
      invest_score: Number(it._liveScore ?? it.invest_score ?? 0),
      invest_grade: String(it._liveGrade ?? it.invest_grade ?? 'B'),
    }));

    try {
      const res = await fetch('/api/dart/screener/export-excel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rows: payloadRows,
          meta: {
            marketFilter,
            selectedSector: selectedSectorDisplay,
            sortLabel: `${tableSortKey} (${tableSortDir === 'desc' ? '내림차순' : '오름차순'})`,
            cyclicalFilter,
            macroRegime,
            mcapPreference,
            scoreWeights,
          },
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `종목랭킹_리스트_${sectorTag}_${tsTag}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      setSaveMessage(`✅ 엑셀 저장 완료 (${payloadRows.length}종목 · .xlsx)`);
      setTimeout(() => setSaveMessage(''), 4000);
    } catch (err) {
      console.error('Excel export fallback to CSV:', err);
      const csvHeaders = [
        '투자순위', '등급', '점수', '발굴유형', '종목명', '종목코드', '시장', '업종', '세부업종',
        '경기성향', '규모', '현재가', '시총(억)', '배당수익률(%)', 'DPS(원)', '배당성향(%)',
        '현재ROE(%)', '전분기ROE(%)', 'ΔROE(%p)', '현재PBR', '전분기PBR', 'PER',
        '목표가', '상승여력(%)', '외국인20D(%)', '외국인5D(%)', '외국인가속(%p)', '60D등락(%)', '20D등락(%)', '포착사유',
      ];
      const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csvLines = [
        csvHeaders.map(esc).join(','),
        ...payloadRows.map((r: any) =>
          [
            r.rank, r.invest_grade, r.invest_score, r.alpha_priority_label || '', r.name, `'${r.ticker}`,
            r.market || '', r.sector || '', r.sub_sector || '', r.cyclical_label || '', r.mcap_tier_label || '',
            r.price || 0, r.market_cap_eok || 0, r.div_yield || 0, r.dps || 0, r.payout_ratio || 0,
            r.roe || 0, r.prev_q_roe || 0, r.qoq_roe_diff || 0, r.pbr || 0, r.prev_q_pbr || 0, r.per || '',
            r.target_price || '', r.target_upside_pct ?? '', r.foreign_intensity_20d_pct || 0,
            r.foreign_intensity_5d_pct || 0, r.foreign_intensity_change_pct || 0,
            r.qoq_price_growth_pct || 0, r.price_change_20d_pct || 0, (r.selection_tags || []).join(' / '),
          ]
            .map(esc)
            .join(',')
        ),
      ];
      const csvBlob = new Blob(['\uFEFF' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(csvBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `종목랭킹_리스트_${sectorTag}_${tsTag}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } finally {
      setExportingExcel(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#0a0a0a] text-gray-200 p-4 sm:p-6 overflow-y-auto space-y-5">
      {/* Header */}
      <div className="border-b border-gray-800 pb-4 flex justify-between items-start sm:items-center flex-wrap gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
            <span>🧩 ROE · PBR · PER 밸류에이션 갭 종목 필터링 (Tetris Screener)</span>
          </h2>
          <p className="text-xs text-gray-400 mt-1">
            <strong className="text-emerald-300">실시간 주가·시가총액 &amp; 4분기 확정 TTM 재무비율(ROE·PBR·PER):</strong> 네이버 금융 실시간 시가총액 및 최신 확정 분기 실적(`25.3Q~26.2Q → 25.4Q~26.3Q`) 기준으로 산출되며, 평일 09:10 · 12:10 · 15:45 자동 최신화됩니다.
            {fundSyncStatus?.db_latest_updated_at && (
              <span className="ml-2 text-cyan-300 font-mono">
                (최근 재무·시세 갱신: {fundSyncStatus.db_latest_updated_at})
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={syncingFund}
            onClick={handleSyncFundamentals}
            className="bg-cyan-950/90 hover:bg-cyan-900 text-cyan-200 font-extrabold py-2.5 px-4 rounded-xl transition-all shadow-lg border border-cyan-400/60 active:scale-95 flex items-center gap-1.5 cursor-pointer text-xs sm:text-sm"
            title="전종목(2,526개)의 실시간 주가, 시가총액, 최신 확정 ROE·PBR·PER을 네이버 금융에서 즉시 재수집합니다 (~35초)"
          >
            <span>🔄</span>
            <span>
              {syncingFund
                ? `시세·재무 갱신중 (${fundSyncStatus?.progress || 0}/${fundSyncStatus?.total || 2526})`
                : '전종목 주가·시총·재무 최신화'}
            </span>
          </button>
          {onNavigateSectorRS && (
            <button
              type="button"
              onClick={() => onNavigateSectorRS()}
              className="bg-rose-950/90 hover:bg-rose-900 text-rose-200 font-extrabold py-2.5 px-4 rounded-xl transition-all shadow-lg border border-rose-400/60 active:scale-95 flex items-center gap-1.5 cursor-pointer text-xs sm:text-sm"
              title="시장지수 대비 섹터별 지수 추이 및 최강 주도 섹터 / 약세 섹터 상대강도를 먼저 판별합니다"
            >
              <span>📈</span>
              <span>섹터 상대강도(RS) 추이 차트 보기</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => saveCurrentFilterConfig(true)}
            disabled={savingConfig || loading}
            className="bg-amber-600 hover:bg-amber-500 text-slate-950 font-extrabold py-2.5 px-4 rounded-xl transition-all shadow-lg border border-amber-300/60 active:scale-95 flex items-center gap-1.5 cursor-pointer text-xs sm:text-sm"
            title="현재 조정한 ROE·PBR·PER 핵심 밸류에이션 필터 값을 서버 DB에 영구 저장하여 고정합니다"
          >
            <span>💾</span>
            <span>{savingConfig ? '필터 고정 저장 중...' : '현재 필터값 저장 (고정)'}</span>
          </button>
          <button
            onClick={() => executeScreener()}
            disabled={loading}
            className="bg-gradient-to-r from-indigo-600 to-emerald-600 hover:from-indigo-500 hover:to-emerald-500 text-white font-extrabold py-2.5 px-6 rounded-xl transition-all shadow-lg border border-emerald-400/40 active:scale-95 flex items-center gap-2 cursor-pointer text-xs sm:text-sm"
          >
            <span>🔍</span>
            <span>{loading ? '종목 발굴 중...' : 'ROE · PBR 조건 검색 실행'}</span>
          </button>
        </div>
      </div>

      {/* 원클릭 전략 프리셋 & 시장/정렬 바 */}
      <div className="bg-[#111] border border-gray-800 p-3.5 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-gray-400 font-bold">⚡ 원클릭 ROE/PBR 전략 프리셋:</span>
          <button
            type="button"
            onClick={() => applyPreset('CORE_ROE_PBR')}
            className="px-3 py-1.5 rounded-lg bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-500/50 text-emerald-200 font-bold cursor-pointer transition"
          >
            🎯 [저평가 가치주] 고ROE(≥10%) 또는 전분기 ROE↑ + 저PBR(≤1.2배)
          </button>
          <button
            type="button"
            onClick={() => applyPreset('GROWTH_UPWARD_SLOPE')}
            className="px-3 py-1.5 rounded-lg bg-rose-950/90 hover:bg-rose-900 border border-rose-400/70 text-rose-200 font-extrabold cursor-pointer transition shadow-md"
          >
            📈 [성장주 우상향 전용] 전분기(25.3Q~26.2Q)→현재(25.4Q~26.3Q) 동시표시 · ROE≥10% &amp; 기울기 우상향(ΔROE&gt;0)만 추출
          </button>
          <button
            type="button"
            onClick={() => applyPreset('QOQ_TURNAROUND')}
            className="px-3 py-1.5 rounded-lg bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-500/50 text-indigo-200 font-bold cursor-pointer transition"
          >
            🚀 전분기 대비 ROE 급증(+2.5%p↑) + PBR 미반영(ΔPBR ≤ +0.05배)
          </button>
          <button
            type="button"
            onClick={() => applyPreset('DEEP_VALUE')}
            className="px-3 py-1.5 rounded-lg bg-amber-950/80 hover:bg-amber-900 border border-amber-500/50 text-amber-200 font-bold cursor-pointer transition"
          >
            💎 초저PBR(≤0.8배) · 고ROE(≥12%) · 저PER(≤10배)
          </button>
          <button
            type="button"
            onClick={() => applyPreset('STRICT_BOTH')}
            className="px-3 py-1.5 rounded-lg bg-purple-950/80 hover:bg-purple-900 border border-purple-500/50 text-purple-200 font-bold cursor-pointer transition"
          >
            🔥 엄격 교집합(ROE≥10% AND 전분기 +1.5%p↑ AND PBR≤1.0배)
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={marketFilter}
            onChange={(e) => {
              const m = e.target.value as 'ALL' | 'KOSPI' | 'KOSDAQ';
              setMarketFilter(m);
              executeScreener({ market_filter: m });
            }}
            className="bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-1.5 text-white font-bold"
          >
            <option value="ALL">전체 시장 (KOSPI + KOSDAQ)</option>
            <option value="KOSPI">KOSPI (유가증권)</option>
            <option value="KOSDAQ">KOSDAQ (코스닥)</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => {
              const s = e.target.value;
              setSortBy(s);
              if (s === 'SCORE_DESC') {
                setTableSortKey('INVEST_SCORE');
                setTableSortDir('desc');
              } else if (s === 'DIV_YIELD_DESC') {
                setTableSortKey('DIV_YIELD');
                setTableSortDir('desc');
              } else if (s === 'TARGET_UPSIDE') {
                setTableSortKey('TARGET_UPSIDE');
                setTableSortDir('desc');
              } else if (s === 'NEWS_MOMENTUM') {
                setTableSortKey('NEWS_MOMENTUM');
                setTableSortDir('desc');
              } else if (s === 'NAME_ASC') {
                setTableSortKey('NAME');
                setTableSortDir('asc');
              } else if (s === 'FOREIGN_20D') {
                setTableSortKey('FOREIGN_20D');
                setTableSortDir('desc');
              } else if (s === 'FOREIGN_ACCEL') {
                setTableSortKey('FOREIGN_ACCEL');
                setTableSortDir('desc');
              } else if (s === 'MARKET_CAP_DESC') {
                setTableSortKey('MARKET_CAP');
                setTableSortDir('desc');
              } else if (s === 'QOQ_ROE_DIFF') {
                setTableSortKey('QOQ_ROE_DIFF');
                setTableSortDir('desc');
              } else if (s === 'ROE_DESC') {
                setTableSortKey('ROE');
                setTableSortDir('desc');
              } else if (s === 'PBR_ASC') {
                setTableSortKey('PBR');
                setTableSortDir('asc');
              } else if (s === 'PER_ASC') {
                setTableSortKey('PER');
                setTableSortDir('asc');
              }
              executeScreener({ sort_by: s });
            }}
            className="bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-1.5 text-emerald-300 font-bold"
          >
            <option value="SCORE_DESC">🏆 정렬: 멀티팩터 투자순위 높은 순 (기본)</option>
            <option value="NEWS_MOMENTUM">⚡ 정렬: 뉴스·리포트 모멘텀 지수 높은 순</option>
            <option value="DIV_YIELD_DESC">💰 정렬: 배당수익률 높은 순 (고배당 우선)</option>
            <option value="TARGET_UPSIDE">🎯 정렬: 목표가 대비 상승여력(잠재력) 큰 순</option>
            <option value="NAME_ASC">정렬: 종목명 가나다순</option>
            <option value="FOREIGN_20D">정렬: 외국인 20D 시총대비 순매수 강도순</option>
            <option value="FOREIGN_ACCEL">정렬: 외국인 5D 강도 가속(변화율)순</option>
            <option value="MARKET_CAP_DESC">정렬: 시가총액 큰 순 (대형주 우선)</option>
            <option value="QOQ_ROE_DIFF">정렬: 전분기 대비 ROE 증가폭(ΔROE) 큰 순</option>
            <option value="ROE_DESC">정렬: 절대 ROE 높은 순</option>
            <option value="PBR_ASC">정렬: PBR 낮은 순</option>
            <option value="PER_ASC">정렬: PER 낮은 순</option>
          </select>
        </div>
      </div>

      {/* 핵심 ROE / PBR / 배당수익률 6대 필터링 컨트롤 그리드 */}
      <div className="bg-[#111] border border-gray-800 p-5 rounded-xl shadow-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-3">
          <div className="text-sm font-bold text-emerald-300 flex flex-wrap items-center gap-2">
            <span>🎯 ROE · PBR · 배당수익률 핵심 밸류에이션 필터</span>
            <span className="text-xs text-gray-400 font-normal">
              (이익: 최근 4분기 롤링합계[TTM] ÷ 자본: 최신 분기말 시점 잔액 기준)
            </span>
            {configSavedAt && (
              <span className="px-2 py-0.5 rounded bg-amber-950/80 border border-amber-500/40 text-amber-300 text-[11px] font-mono">
                📌 저장된 필터 고정됨 ({configSavedAt})
              </span>
            )}
            {saveMessage && (
              <span className="px-2.5 py-0.5 rounded bg-emerald-950 border border-emerald-400 text-emerald-200 text-xs font-extrabold">
                {saveMessage}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs bg-gray-900/90 border border-gray-700 rounded-lg px-3 py-1">
              <span className="text-gray-300 font-bold">ROE 조건 결합방식:</span>
              <label className="flex items-center gap-1 cursor-pointer text-emerald-300 font-bold">
                <input
                  type="radio"
                  name="roeMode"
                  checked={roeFilterMode === 'HIGH_OR_UP' && !onlyUpwardSlope}
                  onChange={() => {
                    setRoeFilterMode('HIGH_OR_UP');
                    setOnlyUpwardSlope(false);
                  }}
                  className="accent-emerald-500"
                />
                <span>고ROE 이거나(OR) 전분기 대비 ROE 증가</span>
              </label>
              <span className="text-gray-600">|</span>
              <label className="flex items-center gap-1 cursor-pointer text-indigo-300 font-bold">
                <input
                  type="radio"
                  name="roeMode"
                  checked={roeFilterMode === 'HIGH_AND_UP' && !onlyUpwardSlope}
                  onChange={() => {
                    setRoeFilterMode('HIGH_AND_UP');
                    setOnlyUpwardSlope(false);
                  }}
                  className="accent-indigo-500"
                />
                <span>고ROE 이면서 동시에(AND) 전분기 대비 증가</span>
              </label>
              <span className="text-gray-600">|</span>
              <label
                className="flex items-center gap-1 cursor-pointer text-rose-300 font-extrabold"
                title="PBR이 높은 성장주도 시장 평가를 인정하여 PBR 상한을 해제하고, 오직 ROE가 높은 수준이고 증감폭(기울기 ΔROE)이 우상향인 종목만 채택하여 산점도에 플롯합니다."
              >
                <input
                  type="radio"
                  name="roeMode"
                  checked={roeFilterMode === 'GROWTH_UPWARD' || onlyUpwardSlope}
                  onChange={() => {
                    setRoeFilterMode('GROWTH_UPWARD');
                    setOnlyUpwardSlope(true);
                    setUseRoe(true);
                    setMinRoe(10);
                    setUseQoqRoe(true);
                    setMinQoqRoeDiff(0.1);
                    setMinRoeFloorForQoq(10.0);
                    setUsePbr(false);
                    setUseQoqPbrLimit(false);
                    setUseDivYield(false);
                    setUseRoePbrRatio(false);
                    setShowQoqTrajectory(true);
                    executeScreener({
                      roe_filter_mode: 'GROWTH_UPWARD',
                      only_upward_slope: true,
                      use_roe: true,
                      min_roe: 10,
                      use_qoq_roe: true,
                      min_qoq_roe_diff: 0.1,
                      min_roe_floor_for_qoq: 10.0,
                      use_pbr: false,
                      use_qoq_pbr_limit: false,
                      use_div_yield: false,
                      use_per: false,
                      use_roe_pbr_ratio: false,
                    });
                  }}
                  className="accent-rose-500"
                />
                <span>📈 [성장주 우상향] 전분기(25.3Q~26.2Q)→현재(25.4Q~26.3Q) 동시표시 · ROE≥10% &amp; 우상향(ΔROE&gt;0)만 추출</span>
              </label>
            </div>

            <button
              type="button"
              onClick={() => saveCurrentFilterConfig(true)}
              disabled={savingConfig}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-slate-950 font-extrabold text-xs cursor-pointer transition shadow border border-amber-300/60 flex items-center gap-1"
            >
              <span>💾</span>
              <span>{savingConfig ? '저장 중...' : '필터 설정 저장 (고정)'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          {/* ① 현재 ROE 수준 (%) */}
          <div
            className={`p-3.5 rounded-lg border transition-all space-y-2 ${useRoe
              ? 'bg-indigo-950/40 border-indigo-500/80 text-white'
              : 'bg-gray-900/40 border-gray-800 text-gray-400 opacity-60'
              }`}
          >
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 cursor-pointer font-bold">
                <input
                  type="checkbox"
                  checked={useRoe}
                  onChange={(e) => setUseRoe(e.target.checked)}
                  className="w-4 h-4 accent-indigo-500 rounded"
                />
                <span>① 고ROE 수준 (%) 범위</span>
              </label>
              <span className="font-mono text-indigo-300 font-bold">
                {minRoe}% ~ {maxRoe}%
              </span>
            </div>
            <p className="text-[11px] text-gray-400">자기자본이익률(ROE)이 높은 우량 수익성 종목 기준</p>
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center gap-2">
                <span className="w-12 text-[11px] text-gray-400">최소:</span>
                <input
                  type="range"
                  min="-20"
                  max="50"
                  step="1"
                  value={minRoe}
                  disabled={!useRoe}
                  onChange={(e) => setMinRoe(Number(e.target.value))}
                  className="w-full accent-indigo-500"
                />
                <input
                  type="number"
                  value={minRoe}
                  disabled={!useRoe}
                  onChange={(e) => setMinRoe(Number(e.target.value))}
                  className="w-14 bg-gray-800 border border-gray-700 text-center rounded px-1 py-0.5 text-xs text-white font-mono"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="w-12 text-[11px] text-gray-400">최대:</span>
                <input
                  type="range"
                  min="10"
                  max="150"
                  step="5"
                  value={maxRoe}
                  disabled={!useRoe}
                  onChange={(e) => setMaxRoe(Number(e.target.value))}
                  className="w-full accent-indigo-500"
                />
                <input
                  type="number"
                  value={maxRoe}
                  disabled={!useRoe}
                  onChange={(e) => setMaxRoe(Number(e.target.value))}
                  className="w-14 bg-gray-800 border border-gray-700 text-center rounded px-1 py-0.5 text-xs text-white font-mono"
                />
              </div>
            </div>
          </div>

          {/* ② 전분기 대비(QoQ) ROE 증가폭 (%p) */}
          <div
            className={`p-3.5 rounded-lg border transition-all space-y-2 ${useQoqRoe
              ? 'bg-emerald-950/40 border-emerald-500/80 text-white'
              : 'bg-gray-900/40 border-gray-800 text-gray-400 opacity-60'
              }`}
          >
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 cursor-pointer font-bold">
                <input
                  type="checkbox"
                  checked={useQoqRoe}
                  onChange={(e) => setUseQoqRoe(e.target.checked)}
                  className="w-4 h-4 accent-emerald-500 rounded"
                />
                <span>② 전분기 대비(QoQ) ROE 증가폭</span>
              </label>
              <span className="font-mono text-emerald-300 font-bold">
                +{minQoqRoeDiff}%p 이상 ↑
              </span>
            </div>
            <p className="text-[11px] text-gray-400">직전 분기 대비 ROE가 개선·상승 전환하는 종목 포착</p>
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center gap-2">
                <span className="w-16 text-[11px] text-gray-400">ΔROE 최소:</span>
                <input
                  type="range"
                  min="-5"
                  max="20"
                  step="0.5"
                  value={minQoqRoeDiff}
                  disabled={!useQoqRoe}
                  onChange={(e) => setMinQoqRoeDiff(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
                <input
                  type="number"
                  step="0.5"
                  value={minQoqRoeDiff}
                  disabled={!useQoqRoe}
                  onChange={(e) => setMinQoqRoeDiff(Number(e.target.value))}
                  className="w-14 bg-gray-800 border border-gray-700 text-center rounded px-1 py-0.5 text-xs text-white font-mono"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="w-16 text-[11px] text-gray-400">최소 ROE:</span>
                <input
                  type="range"
                  min="0"
                  max="20"
                  step="1"
                  value={minRoeFloorForQoq}
                  disabled={!useQoqRoe}
                  onChange={(e) => setMinRoeFloorForQoq(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
                <input
                  type="number"
                  value={minRoeFloorForQoq}
                  disabled={!useQoqRoe}
                  onChange={(e) => setMinRoeFloorForQoq(Number(e.target.value))}
                  className="w-14 bg-gray-800 border border-gray-700 text-center rounded px-1 py-0.5 text-xs text-white font-mono"
                />
              </div>
            </div>
          </div>

          {/* ③ PBR 절대 수준 (배) */}
          <div
            className={`p-3.5 rounded-lg border transition-all space-y-2 ${usePbr
              ? 'bg-sky-950/40 border-sky-500/80 text-white'
              : 'bg-gray-900/40 border-gray-800 text-gray-400 opacity-60'
              }`}
          >
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 cursor-pointer font-bold">
                <input
                  type="checkbox"
                  checked={usePbr}
                  onChange={(e) => setUsePbr(e.target.checked)}
                  className="w-4 h-4 accent-sky-500 rounded"
                />
                <span>③ PBR 수준 (배) 범위 {onlyUpwardSlope ? '(고PBR 성장주 허용)' : ''}</span>
              </label>
              <span className="font-mono text-sky-300 font-bold">
                {usePbr ? `${minPbr}배 ~ ${maxPbr}배 이하` : '제한 없음 (전 구간)'}
              </span>
            </div>
            <p className="text-[11px] text-gray-400">
              {onlyUpwardSlope
                ? '성장주 우상향 모드에서는 고PBR 프리미엄 종목도 모두 포함됩니다 (원할 때만 체크)'
                : '순자산(BPS) 대비 주가 멀티플(PBR) 범위 필터'}
            </p>
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center gap-2">
                <span className="w-12 text-[11px] text-gray-400">최소:</span>
                <input
                  type="range"
                  min="0.05"
                  max="3.0"
                  step="0.05"
                  value={minPbr}
                  disabled={!usePbr}
                  onChange={(e) => setMinPbr(Number(e.target.value))}
                  className="w-full accent-sky-500"
                />
                <input
                  type="number"
                  step="0.05"
                  value={minPbr}
                  disabled={!usePbr}
                  onChange={(e) => setMinPbr(Number(e.target.value))}
                  className="w-14 bg-gray-800 border border-gray-700 text-center rounded px-1 py-0.5 text-xs text-white font-mono"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="w-12 text-[11px] text-gray-400">최대:</span>
                <input
                  type="range"
                  min="0.2"
                  max="20.0"
                  step="0.2"
                  value={maxPbr}
                  disabled={!usePbr}
                  onChange={(e) => setMaxPbr(Number(e.target.value))}
                  className="w-full accent-sky-500"
                />
                <input
                  type="number"
                  step="0.2"
                  value={maxPbr}
                  disabled={!usePbr}
                  onChange={(e) => setMaxPbr(Number(e.target.value))}
                  className="w-14 bg-gray-800 border border-gray-700 text-center rounded px-1 py-0.5 text-xs text-white font-mono"
                />
              </div>
            </div>
          </div>

          {/* ④ 시가총액 규모 필터 (대형주 · 중형주 · 소형주 구분) */}
          <div
            className={`p-3.5 rounded-lg border transition-all space-y-2 ${useMcapTier
              ? 'bg-amber-950/40 border-amber-500/80 text-white'
              : 'bg-gray-900/40 border-gray-800 text-gray-400 opacity-60'
              }`}
          >
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 cursor-pointer font-bold">
                <input
                  type="checkbox"
                  checked={useMcapTier}
                  onChange={(e) => setUseMcapTier(e.target.checked)}
                  className="w-4 h-4 accent-amber-500 rounded"
                />
                <span>④ 시가총액 규모 (대·중·소형주)</span>
              </label>
              <span className="font-mono text-amber-300 font-bold text-[11px]">
                {mcapTiers.length === 3
                  ? '전규모 (대·중·소)'
                  : mcapTiers
                      .map((t) => (t === 'LARGE' ? '대형주' : t === 'MID' ? '중형주' : '소형주'))
                      .join(' · ')}
              </span>
            </div>
            <p className="text-[11px] text-gray-400">
              대형주(1조원↑) · 중형주(2천억~1조원) · 소형주(2천억원 미만) 클릭 시 해당 규모만 차트·리스트에 즉시 표시
            </p>
            <div className="grid grid-cols-4 gap-1.5 pt-1">
              <button
                type="button"
                disabled={!useMcapTier}
                onClick={() => selectMcapTier('ALL')}
                className={`px-2 py-1.5 rounded-md text-[11px] font-extrabold border transition-all cursor-pointer ${
                  useMcapTier && mcapTiers.length === 3
                    ? 'bg-amber-500 text-slate-950 border-amber-300 shadow'
                    : 'bg-gray-900 text-gray-300 border-gray-700 hover:border-amber-500/60'
                }`}
              >
                전체
              </button>
              <button
                type="button"
                disabled={!useMcapTier}
                onClick={() => selectMcapTier('LARGE')}
                className={`px-2 py-1.5 rounded-md text-[11px] font-extrabold border transition-all cursor-pointer flex flex-col items-center leading-tight ${
                  useMcapTier && mcapTiers.length === 1 && mcapTiers[0] === 'LARGE'
                    ? 'bg-amber-600 text-white border-amber-300 shadow-lg ring-1 ring-amber-300'
                    : 'bg-gray-900 text-gray-300 border-gray-700 hover:border-amber-500/60'
                }`}
              >
                <span>🏢 대형주</span>
                <span className="text-[9px] font-mono opacity-85">≥1조원</span>
              </button>
              <button
                type="button"
                disabled={!useMcapTier}
                onClick={() => selectMcapTier('MID')}
                className={`px-2 py-1.5 rounded-md text-[11px] font-extrabold border transition-all cursor-pointer flex flex-col items-center leading-tight ${
                  useMcapTier && mcapTiers.length === 1 && mcapTiers[0] === 'MID'
                    ? 'bg-sky-600 text-white border-sky-300 shadow-lg ring-1 ring-sky-300'
                    : 'bg-gray-900 text-gray-300 border-gray-700 hover:border-sky-500/60'
                }`}
              >
                <span>🏬 중형주</span>
                <span className="text-[9px] font-mono opacity-85">2천억~1조</span>
              </button>
              <button
                type="button"
                disabled={!useMcapTier}
                onClick={() => selectMcapTier('SMALL')}
                className={`px-2 py-1.5 rounded-md text-[11px] font-extrabold border transition-all cursor-pointer flex flex-col items-center leading-tight ${
                  useMcapTier && mcapTiers.length === 1 && mcapTiers[0] === 'SMALL'
                    ? 'bg-emerald-600 text-white border-emerald-300 shadow-lg ring-1 ring-emerald-300'
                    : 'bg-gray-900 text-gray-300 border-gray-700 hover:border-emerald-500/60'
                }`}
              >
                <span>🏠 소형주</span>
                <span className="text-[9px] font-mono opacity-85">&lt;2천억</span>
              </button>
            </div>
          </div>

          {/* ⑤ 배당수익률 (%) 범위 (기존 PER 범위 대체) */}
          <div
            className={`p-3.5 rounded-lg border transition-all space-y-2 ${useDivYield
              ? 'bg-emerald-950/40 border-emerald-500/80 text-white'
              : 'bg-gray-900/40 border-gray-800 text-gray-400 opacity-75'
              }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <label className="flex items-center gap-2 cursor-pointer font-bold">
                <input
                  type="checkbox"
                  checked={useDivYield}
                  onChange={(e) => setUseDivYield(e.target.checked)}
                  className="w-4 h-4 accent-emerald-500 rounded"
                />
                <span>⑤ 💰 배당수익률 (%) 범위</span>
              </label>
              <span className="font-mono text-emerald-300 font-bold">
                {minDivYield.toFixed(1)}% ~ {maxDivYield.toFixed(1)}%
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {[
                { label: '전체해제', active: !useDivYield, onClick: () => { setUseDivYield(false); executeScreener({ use_div_yield: false }); } },
                { label: '배당주 1%+', active: useDivYield && minDivYield === 1 && maxDivYield === 15, onClick: () => { setUseDivYield(true); setMinDivYield(1.0); setMaxDivYield(15.0); executeScreener({ use_div_yield: true, min_div_yield: 1.0, max_div_yield: 15.0 }); } },
                { label: '고배당 3%+', active: useDivYield && minDivYield === 3 && maxDivYield === 15, onClick: () => { setUseDivYield(true); setMinDivYield(3.0); setMaxDivYield(15.0); setTableSortKey('DIV_YIELD'); setTableSortDir('desc'); executeScreener({ use_div_yield: true, min_div_yield: 3.0, max_div_yield: 15.0, sort_by: 'DIV_YIELD_DESC' }); } },
                { label: '초고배당 5%+', active: useDivYield && minDivYield === 5 && maxDivYield === 20, onClick: () => { setUseDivYield(true); setMinDivYield(5.0); setMaxDivYield(20.0); setTableSortKey('DIV_YIELD'); setTableSortDir('desc'); executeScreener({ use_div_yield: true, min_div_yield: 5.0, max_div_yield: 20.0, sort_by: 'DIV_YIELD_DESC' }); } },
              ].map((b) => (
                <button
                  key={b.label}
                  type="button"
                  onClick={b.onClick}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold border cursor-pointer transition ${
                    b.active
                      ? 'bg-emerald-600 text-white border-emerald-300'
                      : 'bg-gray-900 text-gray-300 border-gray-700 hover:border-emerald-500/60'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
            <div className="space-y-1.5 pt-0.5">
              <div className="flex items-center gap-2">
                <span className="w-12 text-[11px] text-gray-400">최소:</span>
                <input
                  type="range"
                  min="0"
                  max="10"
                  step="0.5"
                  value={minDivYield}
                  disabled={!useDivYield}
                  onChange={(e) => setMinDivYield(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
                <input
                  type="number"
                  step="0.5"
                  value={minDivYield}
                  disabled={!useDivYield}
                  onChange={(e) => setMinDivYield(Number(e.target.value))}
                  className="w-14 bg-gray-800 border border-gray-700 text-center rounded px-1 py-0.5 text-xs text-white font-mono"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="w-12 text-[11px] text-gray-400">최대:</span>
                <input
                  type="range"
                  min="1"
                  max="25"
                  step="0.5"
                  value={maxDivYield}
                  disabled={!useDivYield}
                  onChange={(e) => setMaxDivYield(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
                <input
                  type="number"
                  step="0.5"
                  value={maxDivYield}
                  disabled={!useDivYield}
                  onChange={(e) => setMaxDivYield(Number(e.target.value))}
                  className="w-14 bg-gray-800 border border-gray-700 text-center rounded px-1 py-0.5 text-xs text-white font-mono"
                />
              </div>
            </div>
          </div>

          {/* ⑥ 외국인 순매수 강도 (시총 대비 20일·5일 누적 순매수금액 증가 & 강도 변화율) */}
          <div
            className={`p-3.5 rounded-lg border transition-all space-y-2 ${useForeignIntensity
              ? 'bg-rose-950/40 border-rose-500/80 text-white'
              : 'bg-gray-900/40 border-gray-800 text-gray-400 opacity-75'
              }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <label className="flex items-center gap-2 cursor-pointer font-bold">
                <input
                  type="checkbox"
                  checked={useForeignIntensity}
                  onChange={(e) => setUseForeignIntensity(e.target.checked)}
                  className="w-4 h-4 accent-rose-500 rounded"
                />
                <span>⑥ 외국인 순매수 강도 (시총대비 20D·5D)</span>
              </label>
              <button
                type="button"
                disabled={syncingForeign}
                onClick={handleSyncForeignFlow}
                title="전종목(2,526개) 최근 20일·5일 누적 외국인 순매수금액을 네이버 금융에서 즉시 재수집합니다 (~30초)"
                className="px-2 py-0.5 rounded bg-rose-900/70 hover:bg-rose-800 border border-rose-500/50 text-[10px] font-bold text-rose-200 cursor-pointer whitespace-nowrap"
              >
                {syncingForeign
                  ? `⏳ 수집중 ${foreignSyncStatus?.progress || 0}/${foreignSyncStatus?.total || 2526}`
                  : '🔄 전종목 수급갱신'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1">
              {[
                { id: 'BOTH_20D_5D', label: '🔥 20일+5일 동시증가' },
                { id: 'ACCEL_5D', label: '🚀 5일 강도가속(변화율+)' },
                { id: 'ONLY_20D', label: '📈 20일 누적증가' },
                { id: 'ONLY_5D', label: '⚡ 5일 누적증가' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setUseForeignIntensity(true);
                    setForeignMode(m.id as any);
                    executeScreener({
                      use_foreign_intensity: true,
                      foreign_mode: m.id,
                    });
                  }}
                  className={`px-2 py-1 rounded text-[10px] font-extrabold border transition-all cursor-pointer truncate ${
                    useForeignIntensity && foreignMode === m.id
                      ? 'bg-rose-600 text-white border-rose-300 shadow'
                      : 'bg-gray-900 text-gray-300 border-gray-700 hover:border-rose-500/60'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="space-y-1 pt-0.5">
              <div className="flex items-center gap-2">
                <span className="w-20 text-[10px] text-gray-400">20D 시총비≥</span>
                <input
                  type="range"
                  min="-1"
                  max="3"
                  step="0.01"
                  value={minForeign20dPct}
                  disabled={!useForeignIntensity}
                  onChange={(e) => setMinForeign20dPct(Number(e.target.value))}
                  className="w-full accent-rose-500"
                />
                <input
                  type="number"
                  step="0.01"
                  value={minForeign20dPct}
                  disabled={!useForeignIntensity}
                  onChange={(e) => setMinForeign20dPct(Number(e.target.value))}
                  className="w-14 bg-gray-800 border border-gray-700 text-center rounded px-1 py-0.5 text-[11px] text-white font-mono"
                />
                <span className="text-[10px] text-gray-400">%</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-20 text-[10px] text-gray-400">5D 시총비≥</span>
                <input
                  type="range"
                  min="-1"
                  max="2"
                  step="0.01"
                  value={minForeign5dPct}
                  disabled={!useForeignIntensity}
                  onChange={(e) => setMinForeign5dPct(Number(e.target.value))}
                  className="w-full accent-rose-500"
                />
                <input
                  type="number"
                  step="0.01"
                  value={minForeign5dPct}
                  disabled={!useForeignIntensity}
                  onChange={(e) => setMinForeign5dPct(Number(e.target.value))}
                  className="w-14 bg-gray-800 border border-gray-700 text-center rounded px-1 py-0.5 text-[11px] text-white font-mono"
                />
                <span className="text-[10px] text-gray-400">%</span>
              </div>
            </div>
            {foreignSyncStatus?.db_latest_updated_at && (
              <div className="text-[10px] text-gray-500 font-mono flex justify-between">
                <span>적재: {foreignSyncStatus.db_synced}/{foreignSyncStatus.db_total}종목</span>
                <span>갱신: {foreignSyncStatus.db_latest_updated_at}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* X축: PBR (배), Y축: ROE (%) 사분면 밸류에이션 산점도 (Interactive Zoom & Sector Scatter Plot) */}
      {(results.length > 0 || universeResults.length > 0) && (() => {
        const W = 960;
        const H = 370;
        const padL = 64;
        const padR = 32;
        const padT = 26;
        const padB = 42;
        const plotW = W - padL - padR;
        const plotH = H - padT - padB;

        const {
          plotItems,
          trimmedOutlierCount,
          effectiveAnchor,
          safeZoomPct,
          xMin,
          xMax,
          yMin,
          yMax,
        } = chartPlotState;

        const xRange = Math.max(0.04, xMax - xMin);
        const yRange = Math.max(1.0, yMax - yMin);

        const toX = (pbrVal: number) => padL + ((pbrVal - xMin) / xRange) * plotW;
        const toY = (roeVal: number) => padT + plotH - ((roeVal - yMin) / yRange) * plotH;
        const fromX = (svgX: number) => xMin + ((svgX - padL) / plotW) * xRange;
        const fromY = (svgY: number) => yMin + ((padT + plotH - svgY) / plotH) * yRange;

        const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
          const svg = svgRef.current;
          if (!svg || visibleItems.length === 0) return;
          const rect = svg.getBoundingClientRect();
          const scaleX = W / Math.max(1, rect.width);
          const scaleY = H / Math.max(1, rect.height);
          const mx = (e.clientX - rect.left) * scaleX;
          const my = (e.clientY - rect.top) * scaleY;
          if (mx < padL || mx > padL + plotW || my < padT || my > padT + plotH) {
            if (hoveredStock !== null) setHoveredStock(null);
            return;
          }

        // 🔵 시가총액(억원) 크기에 비례하는 원(버블) 반지름 계산 함수 (로그 스케일 + 제곱근 보정으로 500억~500조 전 구간 직관적 구분)
        const getBubbleRadius = (it: any, isHov: boolean, isSpecial: boolean, idxHint: number) => {
          if (!useMcapBubbleSize) {
            return isHov
              ? 9.0
              : isSpecial
                ? 6.8
                : idxHint < 12 || visibleItems.length <= 35
                  ? 6.0
                  : 4.8;
          }
          const mcapEok = Math.max(100, Number(it?.market_cap_eok) || 500);
          // log10(100억=2.0) ~ log10(1,000,000억[100조]=6.0)
          const logVal = Math.log10(mcapEok);
          const norm = Math.max(0, Math.min(1, (logVal - 2.3) / 3.4)); // 200억(0.0) ~ 50조+(1.0)
          const baseR = 4.2 + Math.pow(norm, 1.15) * 16.5; // 반지름 4.2px ~ 20.7px
          return isHov ? baseR + 2.5 : baseR;
        };

        let nearest: any = null;
        let minDistSq = 24 * 24; // 버블 반경 및 중심 기준 가장 가까운 종목 탐색
        for (let i = 0; i < visibleItems.length; i++) {
          const it = visibleItems[i];
          const cx = toX(Number(it.pbr) || 0);
          const cy = toY(Number(it.roe) || 0);
          const rBub = getBubbleRadius(it, false, false, i);
          const hitRadius = Math.max(18, rBub + 4);
          const dSq = (mx - cx) * (mx - cx) + (my - cy) * (my - cy);
          if (dSq <= hitRadius * hitRadius && dSq < minDistSq) {
            minDistSq = dSq;
            nearest = it;
          }
        }

          // 히스테리시스(Hysteresis): 이미 호버 중인 종목이 반경 20px 이내에 있고 새 종목과의 거리 차이가 미세하면 기존 종목을 유지하여 떨림(Jitter) 방지
          if (hoveredStock && nearest && hoveredStock.ticker !== nearest.ticker) {
            const curHovX = toX(Number(hoveredStock.pbr) || 0);
            const curHovY = toY(Number(hoveredStock.roe) || 0);
            const curDistSq = (mx - curHovX) * (mx - curHovX) + (my - curHovY) * (my - curHovY);
            if (curDistSq <= 20 * 20 && Math.sqrt(curDistSq) - Math.sqrt(minDistSq) < 3.5) {
              return;
            }
          }

          if ((nearest?.ticker || null) !== (hoveredStock?.ticker || null)) {
            setHoveredStock(nearest);
          }
        };

        const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
          const svg = svgRef.current;
          if (!svg) return;
          const rect = svg.getBoundingClientRect();
          const scaleX = W / Math.max(1, rect.width);
          const scaleY = H / Math.max(1, rect.height);
          const rawX = (e.clientX - rect.left) * scaleX;
          const rawY = (e.clientY - rect.top) * scaleY;
          if (rawX < padL || rawX > padL + plotW || rawY < padT || rawY > padT + plotH) return;

          // 클릭 시점의 마우스 좌표에서 가장 가까운 종목(반경 20px 이내) 또는 현재 호버 종목이 있으면 종목조회(search) 화면으로 즉시 이동
          let clickedStock = hoveredStock;
          if (!clickedStock && visibleItems.length > 0) {
            let minDistSq = 20 * 20;
            for (let i = 0; i < visibleItems.length; i++) {
              const it = visibleItems[i];
              const cx = toX(Number(it.pbr) || 0);
              const cy = toY(Number(it.roe) || 0);
              const dSq = (rawX - cx) * (rawX - cx) + (rawY - cy) * (rawY - cy);
              if (dSq < minDistSq) {
                minDistSq = dSq;
                clickedStock = it;
              }
            }
          }

          if (clickedStock) {
            if (setGlobalSearchTicker) {
              setGlobalSearchTicker(clickedStock.ticker);
            }
            return;
          }

          const clickedPbr = Number(Math.max(0, fromX(rawX)).toFixed(2));
          const clickedRoe = Number(fromY(rawY).toFixed(1));
          setAnchorPoint({
            pbr: clickedPbr,
            roe: clickedRoe,
            label: `클릭 고정 (PBR ${clickedPbr}배, ROE ${clickedRoe}%)`,
          });
        };

        const handleSvgWheel = (e: React.WheelEvent<SVGSVGElement>) => {
          e.preventDefault();
          const step = e.deltaY < 0 ? 25 : -25;
          setZoomPercent((prev) => Math.max(40, Math.min(800, prev + step)));
        };

        const refPbr = 1.0;
        const refRoe = useRoe ? minRoe : 10.0;
        const refX = toX(refPbr);
        const refY = toY(refRoe);

        const xTicks = [0, 0.2, 0.4, 0.6, 0.8, 1.0].map((t) => Number((xMin + t * xRange).toFixed(2)));
        const yTicks = [0, 0.25, 0.5, 0.75, 1.0].map((t) => Number((yMin + t * yRange).toFixed(1)));

        const makeIsoLine = (slope: number) => {
          const pts: string[] = [];
          for (let step = 0; step <= 25; step++) {
            const px = xMin + (step / 25) * xRange;
            const py = slope * px;
            if (py >= yMin && py <= yMax) {
              pts.push(`${toX(px).toFixed(1)},${toY(py).toFixed(1)}`);
            }
          }
          return pts.join(' ');
        };
        const iso10Pts = makeIsoLine(10);
        const iso20Pts = makeIsoLine(20);

        const visibleItems = plotItems.filter((it: any) => {
          const px = Number(it.pbr) || 0;
          const py = Number(it.roe) || 0;
          return px >= xMin - xRange * 0.03 && px <= xMax + xRange * 0.03 && py >= yMin - yRange * 0.03 && py <= yMax + yRange * 0.03;
        });

        // 🔵 시가총액 원(버블) 반지름 계산 (마우스 호버, 라벨 충돌 검사, SVG 원 렌더링 공용)
        const calcStockRadius = (it: any, isHov: boolean, isSpecial: boolean, idxHint: number) => {
          if (!useMcapBubbleSize) {
            return isHov
              ? 9.0
              : isSpecial
                ? 6.8
                : idxHint < 12 || visibleItems.length <= 35
                  ? 6.0
                  : 4.8;
          }
          const mcapEok = Math.max(100, Number(it?.market_cap_eok) || 500);
          const logVal = Math.log10(mcapEok);
          const norm = Math.max(0, Math.min(1, (logVal - 2.3) / 3.4)); // 200억(0.0) ~ 50조+(1.0)
          const baseR = 4.2 + Math.pow(norm, 1.15) * 16.5; // 반지름 4.2px ~ 20.7px
          return Number((isHov ? baseR + 2.5 : baseR).toFixed(1));
        };

        // 🚫 차트 내 주요 종목 라벨 글씨 겹침 방지 충돌 검사 (시가총액 큰 종목 또는 상위 종목 우선 라벨 배치)
        const placedLabelBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
        const nonOverlappingLabelTickers = new Set<string>();
        const labelCandidates = useMcapBubbleSize
          ? [...visibleItems].sort((a: any, b: any) => (Number(b.market_cap_eok) || 0) - (Number(a.market_cap_eok) || 0))
          : visibleItems;
        labelCandidates.forEach((it: any, idx: number) => {
          const isCandidate = !showTopLabelsOnly || visibleItems.length <= 28 || idx < 26;
          if (!isCandidate) return;
          const cx = toX(Number(it.pbr) || 0);
          const cy = toY(Number(it.roe) || 0);
          const rBub = calcStockRadius(it, false, false, idx);
          const nameStr = getStockName(it);
          const estW = Math.max(54, nameStr.length * 12.5 + 16);
          const estH = 18;
          const bx1 = cx + rBub + 5;
          const by1 = cy - 10;
          const bx2 = bx1 + estW;
          const by2 = by1 + estH;
          const hasCollision = placedLabelBoxes.some(
            (b) => !(bx2 < b.x1 || bx1 > b.x2 || by2 < b.y1 || by1 > b.y2)
          );
          if (!hasCollision) {
            placedLabelBoxes.push({ x1: bx1, y1: by1, x2: bx2, y2: by2 });
            nonOverlappingLabelTickers.add(it.ticker);
          }
        });

        // 큰 시가총액 버블이 작은 버블을 가리지 않도록 큰 원부터 먼저 그리고 작은 원을 위에 그리되, 호버된 종목은 맨 위에 렌더링
        const renderOrderedItems = [...visibleItems].sort((a: any, b: any) => {
          if (hoveredStock?.ticker === a.ticker) return 1;
          if (hoveredStock?.ticker === b.ticker) return -1;
          if (useMcapBubbleSize) {
            return (Number(b.market_cap_eok) || 0) - (Number(a.market_cap_eok) || 0);
          }
          return 0;
        });

        const anchorSvgX = toX(effectiveAnchor.pbr);
        const anchorSvgY = toY(effectiveAnchor.roe);
        const ZOOM_PRESETS = [50, 75, 100, 150, 200, 300, 400, 600];
        const SIZE_PRESETS = [55, 65, 75, 85, 100];

        return (
          <div className="bg-[#111] border border-gray-800 p-5 rounded-xl shadow-xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-800 pb-3">
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-white flex flex-wrap items-center gap-2">
                  <span>🎯 [X축: PBR (배) · Y축: ROE (%)] 섹터별 &amp; 배율 축소·확대(40%~800%) 밸류에이션 산점도</span>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-950 border border-emerald-500/40 text-emerald-300 text-xs font-mono">
                    {selectedSector === 'ALL'
                      ? `전체 섹터 (${filteredResults.length}종목)`
                      : selectedThemeMeta
                        ? `[${selectedSectorDisplay}] 테마 단독 (${filteredResults.length}종목)`
                        : `[${selectedSectorDisplay}] 섹터 단독 (${filteredResults.length}종목)`}{' '}
                    · 배율 {safeZoomPct}% · 그래프크기 {chartSizePct}%
                  </span>
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  💡 <strong>축소/확대 &amp; 그래프 크기 조정:</strong> <strong>축소/확대 배율(50% ~ 600%)</strong>로 좌표 시야를 넓히거나 확대할 수 있으며, 우측 <strong>[📐 그래프 크기: 65%~100%]</strong>로 차트 화면 자체의 크기를 한눈에 들어오게 줄일 수 있습니다.
                </p>
              </div>

              {/* 상단 배율(%) 축소·확대 및 그래프 화면 크기 선택 바 */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1 bg-gray-900 border border-indigo-500/40 rounded-lg p-1.5">
                  <span className="text-indigo-300 font-extrabold px-1.5">🔍 축소/확대 배율:</span>
                  {ZOOM_PRESETS.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setZoomPercent(pct)}
                      className={`px-2 py-1 rounded font-mono font-extrabold cursor-pointer transition ${safeZoomPct === pct
                        ? 'bg-indigo-600 text-white shadow border border-indigo-300'
                        : pct < 100
                          ? 'bg-sky-950/80 hover:bg-sky-900 text-sky-300 border border-sky-500/30'
                          : 'bg-gray-800 hover:bg-gray-700 text-gray-300'
                        }`}
                    >
                      {pct}%
                    </button>
                  ))}
                  <div className="flex items-center gap-1 pl-1 border-l border-gray-700 ml-1">
                    <button
                      type="button"
                      onClick={() => setZoomPercent((p) => Math.max(40, p - 15))}
                      className="px-2 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-200 font-bold cursor-pointer"
                      title="15% 축소"
                    >
                      -
                    </button>
                    <input
                      type="number"
                      min={40}
                      max={800}
                      step={10}
                      value={safeZoomPct}
                      onChange={(e) => setZoomPercent(Math.max(40, Math.min(800, Number(e.target.value) || 100)))}
                      className="w-16 bg-gray-950 border border-gray-700 rounded px-1.5 py-0.5 text-center font-mono font-extrabold text-emerald-300"
                    />
                    <span className="text-gray-400 font-mono">%</span>
                    <button
                      type="button"
                      onClick={() => setZoomPercent((p) => Math.min(800, p + 15))}
                      className="px-2 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-200 font-bold cursor-pointer"
                      title="15% 확대"
                    >
                      +
                    </button>
                  </div>
                  {(safeZoomPct !== 100 || anchorPoint) && (
                    <button
                      type="button"
                      onClick={() => {
                        setZoomPercent(100);
                        setAnchorPoint(null);
                      }}
                      className="ml-1 px-2 py-1 rounded bg-amber-700/80 hover:bg-amber-600 text-white font-bold cursor-pointer"
                    >
                      🔄 100% 초기화
                    </button>
                  )}
                </div>

                {/* 📐 그래프 화면 크기(박스 비율) 축소/확대 컨트롤 */}
                <div className="flex items-center gap-1 bg-gray-900 border border-teal-500/40 rounded-lg p-1.5">
                  <span className="text-teal-300 font-extrabold px-1">📐 그래프 크기:</span>
                  {SIZE_PRESETS.map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setChartSizePct(sz)}
                      className={`px-2 py-1 rounded font-mono font-extrabold cursor-pointer transition ${chartSizePct === sz
                        ? 'bg-teal-600 text-white shadow border border-teal-300'
                        : 'bg-gray-800 hover:bg-gray-700 text-gray-300'
                        }`}
                    >
                      {sz}%
                    </button>
                  ))}
                  <input
                    type="number"
                    min={50}
                    max={100}
                    step={5}
                    value={chartSizePct}
                    onChange={(e) => setChartSizePct(Math.max(50, Math.min(100, Number(e.target.value) || 100)))}
                    className="w-14 bg-gray-950 border border-gray-700 rounded px-1 py-0.5 text-center font-mono font-extrabold text-teal-300 ml-0.5"
                    title="그래프 화면 표시 크기 비율 (50%~100%)"
                  />
                  <span className="text-gray-400 font-mono">%</span>
                </div>

                {/* 현재 클릭 고정된 기준점(Anchor) 표시 배지 */}
                <div className="flex items-center gap-1.5 bg-gray-900 border border-amber-500/40 rounded-lg px-2.5 py-1.5">
                  <span className="text-amber-300 font-extrabold">📌 확대 기준점:</span>
                  <span className="font-mono font-bold text-white">
                    PBR {effectiveAnchor.pbr}배 · ROE {effectiveAnchor.roe}%
                  </span>
                  <span className="text-[11px] text-amber-200/80">
                    ({anchorPoint ? anchorPoint.label : '차트 클릭 시 위치 고정'})
                  </span>
                </div>

                <div className="flex items-center gap-1 bg-gray-900 border border-gray-700 rounded-lg p-1">
                  <button
                    type="button"
                    onClick={() => setColorMode('FOREIGN_5D')}
                    className={`px-2 py-1 rounded font-bold cursor-pointer ${colorMode === 'FOREIGN_5D'
                      ? 'bg-rose-600 text-white shadow'
                      : 'text-gray-400 hover:text-white'
                      }`}
                  >
                    🔴🔵 5일 외국인 순매수(+빨강/-파랑)
                  </button>
                  <button
                    type="button"
                    onClick={() => setColorMode('SECTOR')}
                    className={`px-2 py-1 rounded font-bold cursor-pointer ${colorMode === 'SECTOR'
                      ? 'bg-purple-600 text-white'
                      : 'text-gray-400 hover:text-white'
                      }`}
                  >
                    🎨 섹터별 색상
                  </button>
                  <button
                    type="button"
                    onClick={() => setColorMode('ROE_STATUS')}
                    className={`px-2 py-1 rounded font-bold cursor-pointer ${colorMode === 'ROE_STATUS'
                      ? 'bg-emerald-600 text-white'
                      : 'text-gray-400 hover:text-white'
                      }`}
                  >
                    🟢 ROE상태별
                  </button>
                </div>

                <label
                  className="flex items-center gap-1.5 cursor-pointer text-cyan-200 font-extrabold bg-cyan-950/70 border border-cyan-500/50 rounded-lg px-2.5 py-1"
                  title="극단적인 이상치(ROE, ΔROE 증가폭, PER, PBR 상하위 5%)를 차트에서 제외하여 핵심 종목 분포가 찌그러지지 않고 한눈에 넓게 보이도록 합니다"
                >
                  <input
                    type="checkbox"
                    checked={trimOutliers5Pct}
                    onChange={(e) => setTrimOutliers5Pct(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  <span>
                    ✂️ 극단값 상하위 5% 제거 (ROE·ΔROE·PER·PBR)
                    {trimOutliers5Pct && trimmedOutlierCount > 0 ? ` [-${trimmedOutlierCount}종목]` : ''}
                  </span>
                </label>

                <label
                  className="flex items-center gap-1.5 cursor-pointer text-amber-200 font-extrabold bg-amber-950/60 border border-amber-500/50 rounded-lg px-2.5 py-1"
                  title="각 종목 원(●)의 크기를 시가총액(억원) 규모에 비례하는 버블 크기로 표시합니다"
                >
                  <input
                    type="checkbox"
                    checked={useMcapBubbleSize}
                    onChange={(e) => setUseMcapBubbleSize(e.target.checked)}
                    className="accent-amber-400"
                  />
                  <span>🔵 시가총액 크기 원(버블)</span>
                </label>
                {useMcapBubbleSize && (
                  <div className="hidden 2xl:flex items-center gap-2 text-[11px] text-gray-300 bg-gray-900/90 border border-gray-700 rounded-lg px-2.5 py-1 font-mono">
                    <span className="text-amber-300 font-sans font-bold">원 크기(시총):</span>
                    <span className="flex items-center gap-1">
                      <span className="inline-block w-2 h-2 rounded-full bg-sky-400/80 border border-white/60" />
                      <span>1천억</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="inline-block w-3 h-3 rounded-full bg-sky-400/80 border border-white/60" />
                      <span>1조</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="inline-block w-4 h-4 rounded-full bg-sky-400/80 border border-white/60" />
                      <span>10조+</span>
                    </span>
                  </div>
                )}

                <label className="flex items-center gap-1.5 cursor-pointer text-rose-300 font-extrabold bg-rose-950/60 border border-rose-500/50 rounded-lg px-2.5 py-1">
                  <input
                    type="checkbox"
                    checked={onlyUpwardSlope || roeFilterMode === 'GROWTH_UPWARD'}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setOnlyUpwardSlope(checked);
                      if (checked) {
                        setRoeFilterMode('GROWTH_UPWARD');
                        setShowQoqTrajectory(true);
                      } else {
                        setRoeFilterMode('HIGH_OR_UP');
                      }
                    }}
                    className="accent-rose-500"
                  />
                  <span>📈 고ROE &amp; 기울기 우상향(ΔROE&gt;0)만 플롯</span>
                </label>

                <label className="flex items-center gap-1.5 cursor-pointer text-emerald-300 font-bold">
                  <input
                    type="checkbox"
                    checked={showQoqTrajectory}
                    onChange={(e) => setShowQoqTrajectory(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>전분기→현재 기울기 화살표</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-sky-300 font-bold">
                  <input
                    type="checkbox"
                    checked={showTopLabelsOnly}
                    onChange={(e) => setShowTopLabelsOnly(e.target.checked)}
                    className="accent-sky-500"
                  />
                  <span>{showTopLabelsOnly ? '주요 종목명' : '전체 종목명'}</span>
                </label>

                {/* 🔥 ROE 기울기 적자↔흑자 반전 전용 차별화 필터 버튼 그룹 */}
                <div className="flex flex-wrap items-center gap-1 bg-gray-900 border border-amber-500/40 rounded-lg p-1">
                  <span className="text-amber-300 font-extrabold px-1.5">⚡ ROE 흑자·적자 반전 구분:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setTurnaroundFilter('ALL');
                      executeScreener({ turnaround_filter: 'ALL' });
                    }}
                    className={`px-2 py-1 rounded font-bold cursor-pointer transition ${turnaroundFilter === 'ALL'
                      ? 'bg-gray-700 text-white border border-gray-400'
                      : 'text-gray-400 hover:text-white'
                      }`}
                  >
                    전체
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = turnaroundFilter === 'TURNAROUND_PROFIT' ? 'ALL' : 'TURNAROUND_PROFIT';
                      setTurnaroundFilter(next);
                      setShowQoqTrajectory(true);
                      executeScreener({ turnaround_filter: next });
                    }}
                    className={`px-2.5 py-1 rounded font-extrabold cursor-pointer transition flex items-center gap-1 ${turnaroundFilter === 'TURNAROUND_PROFIT'
                      ? 'bg-gradient-to-r from-amber-500 to-yellow-400 text-slate-950 shadow-md ring-1 ring-yellow-200'
                      : 'bg-amber-950/80 text-amber-300 border border-amber-500/50 hover:bg-amber-900'
                      }`}
                    title="전분기 적자(ROE < 0)에서 현재분기 흑자(ROE > 0)로 돌아선 턴어라운드 종목만 필터링합니다"
                  >
                    <span>🔥 적자→흑자 전환</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = turnaroundFilter === 'TURNAROUND_LOSS' ? 'ALL' : 'TURNAROUND_LOSS';
                      setTurnaroundFilter(next);
                      setShowQoqTrajectory(true);
                      executeScreener({ turnaround_filter: next });
                    }}
                    className={`px-2.5 py-1 rounded font-extrabold cursor-pointer transition flex items-center gap-1 ${turnaroundFilter === 'TURNAROUND_LOSS'
                      ? 'bg-gradient-to-r from-fuchsia-600 to-rose-600 text-white shadow-md ring-1 ring-fuchsia-300'
                      : 'bg-fuchsia-950/80 text-fuchsia-300 border border-fuchsia-500/50 hover:bg-fuchsia-900'
                      }`}
                    title="전분기 흑자(ROE > 0)에서 현재분기 적자(ROE < 0)로 반전한 실적 악화 주의 종목만 필터링합니다"
                  >
                    <span>⚠️ 흑자→적자 반전</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = turnaroundFilter === 'BOTH_REVERSAL' ? 'ALL' : 'BOTH_REVERSAL';
                      setTurnaroundFilter(next);
                      setShowQoqTrajectory(true);
                      executeScreener({ turnaround_filter: next });
                    }}
                    className={`px-2 py-1 rounded font-bold cursor-pointer transition ${turnaroundFilter === 'BOTH_REVERSAL'
                      ? 'bg-indigo-600 text-white border border-indigo-300'
                      : 'bg-gray-800 text-indigo-300 hover:bg-gray-700'
                      }`}
                    title="적자→흑자 전환 및 흑자→적자 반전 종목을 한눈에 비교합니다"
                  >
                    🔄 흑·적 반전 모두
                  </button>
                </div>
              </div>
            </div>

            {/* 🏭 섹터별 필터 & 거래소 세부업종(64개) / 중분류(31개) 전환 & 전종목 보기 바 */}
            <div className="bg-gray-900/90 border border-gray-800 rounded-xl p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-extrabold text-gray-200">
                    🏭 업종 분류 기준 선택:
                  </span>
                  <div className="flex items-center bg-gray-950 border border-indigo-500/40 rounded-lg p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSectorTaxonomyMode('MAJOR');
                        setSelectedSector('ALL');
                      }}
                      className={`px-2.5 py-1 rounded-md font-extrabold cursor-pointer transition ${
                        sectorTaxonomyMode === 'MAJOR'
                          ? 'bg-indigo-600 text-white shadow'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      중분류 섹터 (31개)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSectorTaxonomyMode('SUB_SECTOR');
                        setSelectedSector('ALL');
                      }}
                      className={`px-2.5 py-1 rounded-md font-extrabold cursor-pointer transition ${
                        sectorTaxonomyMode === 'SUB_SECTOR'
                          ? 'bg-indigo-600 text-white shadow'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      거래소/WICS 세부업종 (64개 · 개인생활용품/화장품 등)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSectorTaxonomyMode('THEME');
                        setSelectedSector('ALL');
                      }}
                      className={`px-2.5 py-1 rounded-md font-extrabold cursor-pointer transition ${
                        sectorTaxonomyMode === 'THEME'
                          ? 'bg-amber-600 text-white shadow'
                          : 'text-amber-300/90 hover:text-white'
                      }`}
                    >
                      ⚡ 16대 테마카드 (T01~T16)
                    </button>
                  </div>

                  {/* ★ 핵심: ΔPBR·PER·가성비 부가필터 때문에 한국콜마·코스맥스 등이 가려지지 않도록 원클릭 전종목 해제 토글 */}
                  <button
                    type="button"
                    onClick={() => {
                      const nextBypass = !bypassValuationFilters;
                      setBypassValuationFilters(nextBypass);
                      if (nextBypass) {
                        setOnlyUpwardSlope(false);
                        setUseQoqPbrLimit(false);
                        setUseDivYield(false);
                        setUseRoePbrRatio(false);
                        setUsePbr(false);
                        setUseRoe(false);
                        setUseQoqRoe(false);
                      }
                      executeScreener({
                        bypass_valuation_filters: nextBypass,
                        only_upward_slope: false,
                        use_qoq_pbr_limit: nextBypass ? false : useQoqPbrLimit,
                        use_div_yield: nextBypass ? false : useDivYield,
                        use_per: false,
                        use_roe_pbr_ratio: nextBypass ? false : useRoePbrRatio,
                        use_pbr: nextBypass ? false : usePbr,
                        use_roe: nextBypass ? false : useRoe,
                        use_qoq_roe: nextBypass ? false : useQoqRoe,
                      });
                    }}
                    className={`px-3 py-1 rounded-lg font-extrabold cursor-pointer border transition flex items-center gap-1.5 ${
                      bypassValuationFilters
                        ? 'bg-amber-500 text-slate-950 border-yellow-200 shadow-lg ring-1 ring-amber-300'
                        : 'bg-amber-950/70 text-amber-200 border-amber-500/50 hover:bg-amber-900'
                    }`}
                    title="④시가총액 규모, ⑤배당수익률 범위, ⑥외국인 순매수 강도 등 모든 필터를 해제하여 업종 내 전종목(2,526개)을 빠짐없이 차트에 표시합니다"
                  >
                    <span>{bypassValuationFilters ? '🔓 전종목 제한해제 ON (필터 없이 업종 내 전종목 표시중)' : '🔓 업종 내 전종목 모두 보기 (④시총·⑤배당수익률·⑥외국인강도 일괄해제)'}</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={stockSearchQuery}
                    onChange={(e) => setStockSearchQuery(e.target.value)}
                    placeholder="종목명/코드/사업내용 빠른 검색 (예: 콜마, 코스맥스)"
                    className="bg-gray-950 border border-gray-700 focus:border-emerald-400 rounded-lg px-2.5 py-1 text-xs text-white w-64 outline-none"
                  />
                  {stockSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setStockSearchQuery('')}
                      className="text-xs text-gray-400 hover:text-white cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                  {selectedSector !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSector('ALL');
                        setZoomPercent(100);
                        setAnchorPoint(null);
                      }}
                      className="text-amber-300 hover:underline font-bold cursor-pointer"
                    >
                      ✕ {selectedThemeMeta ? '테마' : '섹터'} 필터 해제 (전체 {results.length}종목)
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 max-h-32 overflow-y-auto pr-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSector('ALL');
                    setZoomPercent(100);
                    setAnchorPoint(null);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer border transition ${selectedSector === 'ALL'
                    ? 'bg-emerald-600 text-white border-emerald-400 shadow'
                    : 'bg-gray-950 text-gray-300 border-gray-700 hover:bg-gray-800'
                    }`}
                >
                  전체 섹터 (필터통과 {results.length} / 전체 {universeResults.length || results.length}종목)
                </button>
                {sectorTaxonomyMode !== 'THEME' &&
                  sectorStats.map((sObj) => {
                    const isSel = selectedSector === sObj.sector;
                    return (
                      <button
                        key={sObj.sector}
                        type="button"
                        onClick={() => {
                          const nextSec = isSel ? 'ALL' : sObj.sector;
                          setSelectedSector(nextSec);
                          setZoomPercent(100);
                          setAnchorPoint(null);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer border transition flex items-center gap-1.5 ${isSel
                          ? 'bg-indigo-950 text-white border-white shadow-md ring-1 ring-white/50'
                          : sObj.count > 0
                            ? 'bg-gray-950/90 text-gray-200 border-gray-800 hover:border-gray-600 hover:bg-gray-800/80'
                            : 'bg-gray-950/40 text-gray-500 border-gray-800/60 hover:text-gray-300'
                          }`}
                        title={`${sObj.sector}: 현재 필터 통과 ${sObj.count}종목 / 업종 전체 ${sObj.totalCount}종목`}
                      >
                        <span
                          className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: sObj.color }}
                        />
                        <span>{sObj.sector}</span>
                        <span className="text-[10px] font-mono text-gray-400">
                          ({sObj.count}/{sObj.totalCount})
                        </span>
                      </button>
                    );
                  })}
              </div>

              {/* ⚡ 16대 테마카드 (고유 코드 T01~T16) 선택 바 — 선택 시 섹터와 동일하게 산점도(Plot)와 종목랭킹 산출 */}
              {themeCardsMeta.length > 0 && (
                <div className="pt-2 border-t border-gray-800/80 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-extrabold text-amber-300 flex items-center gap-1.5">
                      <span>⚡ 16대 테마카드 선택 (코드 T01~T16)</span>
                      <span className="text-gray-400 font-normal">
                        — 테마카드 클릭 시 섹터 선택과 동일하게 밸류체인 종목들의 산점도(Plot)와 랭킹을 즉시 표시합니다
                      </span>
                    </span>
                    {selectedThemeMeta && (
                      <span className="font-mono text-amber-200 font-bold">
                        선택됨: [{selectedThemeMeta.themeCode}] {selectedThemeMeta.icon} {selectedThemeMeta.name} (모멘텀 {selectedThemeMeta.momentumScore.toFixed(1)}점)
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 max-h-28 overflow-y-auto pr-1">
                    {themeCardsMeta.map((th) => {
                      const isSel = selectedSector === th.sectorKey;
                      return (
                        <button
                          key={th.sectorKey}
                          type="button"
                          onClick={() => {
                            const nextSec = isSel ? 'ALL' : th.sectorKey;
                            setSelectedSector(nextSec);
                            setZoomPercent(100);
                            setAnchorPoint(null);
                          }}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer border transition flex items-center gap-1.5 ${
                            isSel
                              ? 'bg-amber-600 text-white border-yellow-200 shadow-md ring-1 ring-amber-300'
                              : 'bg-amber-950/25 text-amber-100 border-amber-500/35 hover:border-amber-400 hover:bg-amber-900/40'
                          }`}
                          title={`[${th.themeCode}] ${th.name} — 모멘텀 ${th.momentumScore.toFixed(1)}점 / 필터통과 ${th.matchedCount}종목 / 밸류체인 전체 ${th.totalCount}종목`}
                        >
                          <span className="px-1 py-0.2 rounded bg-black/40 border border-amber-400/40 font-mono text-[10px] text-amber-300 font-black">
                            {th.themeCode}
                          </span>
                          <span>{th.icon}</span>
                          <span>{th.name}</span>
                          <span className="text-[10px] font-mono text-amber-200/80">
                            ({th.matchedCount}/{th.totalCount})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div
              className="relative mx-auto transition-all duration-200 space-y-2"
              style={{ width: `${chartSizePct}%` }}
            >
              {/* 🎯 차트 바로 위 고정 HUD 정보 바 (스크롤 없이 차트와 한눈에 동시에 보이도록 컴팩트하게 배치) */}
              <div className="flex items-center justify-between gap-2 bg-[#0b1324] border border-indigo-400/50 rounded-xl px-3.5 py-2 shadow-lg min-h-[42px]">
                {hoveredStock ? (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm font-mono">
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded bg-indigo-600 text-white font-sans font-extrabold text-xs">
                        🎯 선택 종목
                      </span>
                      <span className="font-sans font-black text-white text-sm sm:text-base tracking-tight">
                        {getStockName(hoveredStock)}{' '}
                        <span className="text-gray-300 font-mono text-xs">({hoveredStock.ticker})</span>
                      </span>
                      <span
                        className="px-2 py-0.5 rounded text-xs font-sans font-extrabold text-slate-950"
                        style={{
                          backgroundColor:
                            sectorColorMap[getItemSectorLabel(hoveredStock)] || '#38bdf8',
                        }}
                      >
                        {hoveredStock.sector || '기타'}
                        {hoveredStock.sub_sector && hoveredStock.sub_sector !== hoveredStock.sector
                          ? ` (${hoveredStock.sub_sector})`
                          : ''}
                      </span>
                      {(hoveredStock.roe_turnaround_type === 'TURNAROUND_PROFIT' ||
                        (Number(hoveredStock.prev_q_roe) < 0 && Number(hoveredStock.roe) > 0)) && (
                          <span className="px-2 py-0.5 rounded bg-gradient-to-r from-amber-400 to-yellow-300 text-slate-950 font-sans font-black text-xs shadow">
                            🔥 적자→흑자 전환
                          </span>
                        )}
                      {(hoveredStock.roe_turnaround_type === 'TURNAROUND_LOSS' ||
                        (Number(hoveredStock.prev_q_roe) > 0 && Number(hoveredStock.roe) < 0)) && (
                          <span className="px-2 py-0.5 rounded bg-gradient-to-r from-fuchsia-600 to-rose-600 text-white font-sans font-black text-xs shadow">
                            ⚠️ 흑자→적자 반전
                          </span>
                        )}
                    </div>

                    <span className="text-amber-300 font-extrabold text-xs sm:text-sm">
                      시총:{' '}
                      <strong className="text-white">
                        {Number(hoveredStock.market_cap_eok || 0) >= 10000
                          ? `${(Number(hoveredStock.market_cap_eok) / 10000).toFixed(2)}조`
                          : `${Number(hoveredStock.market_cap_eok || 0).toLocaleString()}억`}
                      </strong>
                    </span>

                    <span className="text-sky-300 font-extrabold text-xs sm:text-sm">
                      PBR: {hoveredStock.prev_q_pbr} → <strong className="text-white underline">{hoveredStock.pbr}배</strong>{' '}
                      <span className="text-xs">
                        ({hoveredStock.qoq_pbr_diff >= 0 ? `+${hoveredStock.qoq_pbr_diff}` : hoveredStock.qoq_pbr_diff})
                      </span>
                    </span>

                    <span className="text-emerald-300 font-extrabold text-xs sm:text-sm">
                      ROE: {hoveredStock.prev_q_roe}% →{' '}
                      <strong className="text-yellow-300 underline">{hoveredStock.roe}%</strong>{' '}
                      <span className={hoveredStock.qoq_roe_diff >= 0 ? 'text-emerald-300' : 'text-rose-400'}>
                        ({hoveredStock.qoq_roe_diff >= 0 ? `+${hoveredStock.qoq_roe_diff}` : hoveredStock.qoq_roe_diff}%p{' '}
                        {hoveredStock.qoq_roe_diff >= 0 ? '↗' : '↘'})
                      </span>
                    </span>

                    <span className="text-emerald-300 font-extrabold text-xs sm:text-sm">
                      배당: <strong className="text-yellow-300">{Number(hoveredStock.div_yield || 0) > 0 ? `${Number(hoveredStock.div_yield).toFixed(2)}%` : '-'}</strong>
                      {Number(hoveredStock.dps || 0) > 0 && (
                        <span className="text-[11px] text-gray-300 ml-1">({Number(hoveredStock.dps).toLocaleString()}원)</span>
                      )}
                    </span>

                    <span className="text-purple-300 font-extrabold text-xs sm:text-sm">
                      PER: <strong className="text-white">{hoveredStock.per}배</strong>
                    </span>

                    <span className="text-rose-300 font-extrabold text-xs sm:text-sm">
                      외국인강도: <strong className="text-emerald-200">20D {Number(hoveredStock.foreign_intensity_20d_pct ?? 0) >= 0 ? '+' : ''}{Number(hoveredStock.foreign_intensity_20d_pct ?? 0).toFixed(2)}%</strong>
                      {' / '}
                      <strong className="text-cyan-200">5D {Number(hoveredStock.foreign_intensity_5d_pct ?? 0) >= 0 ? '+' : ''}{Number(hoveredStock.foreign_intensity_5d_pct ?? 0).toFixed(2)}%</strong>
                    </span>

                    {setGlobalSearchTicker && (
                      <button
                        type="button"
                        onClick={() => setGlobalSearchTicker(hoveredStock.ticker)}
                        className="px-2.5 py-0.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-sans font-extrabold text-xs cursor-pointer shadow"
                      >
                        종목조회 →
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center justify-between w-full gap-2 text-xs text-gray-300 font-sans">
                    <span className="flex items-center gap-2 font-semibold">
                      <span className="px-2 py-0.5 rounded bg-indigo-600/40 border border-indigo-400/50 text-indigo-200 font-extrabold">
                        💡 차트 포인트 안내
                      </span>
                      <span>
                        차트의 원(●)에 마우스를 대면 이곳에 <strong className="text-white">종목명 · 시총 · PBR · ROE(전분기→현재) · PER · 가성비</strong>가 즉시 표시되며, 클릭하면 종목조회 화면으로 이동합니다.
                      </span>
                    </span>
                    <div className="hidden lg:flex items-center gap-3 text-[11px] text-gray-300 shrink-0">
                      <span className="flex items-center gap-1">
                        <span className="inline-block w-2.5 h-2.5 rounded-full border-2 border-emerald-400 bg-transparent" />
                        <span>빈 원(○): 전분기</span>
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-400" />
                        <span>채운 원(●): 현재분기(시총크기)</span>
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <svg
                ref={svgRef}
                viewBox={`0 0 ${W} ${H}`}
                onMouseMove={handleSvgMouseMove}
                onMouseLeave={() => {
                  if (hoveredStock !== null) setHoveredStock(null);
                }}
                onClick={handleSvgClick}
                onWheel={handleSvgWheel}
                onDoubleClick={() => {
                  setZoomPercent(100);
                  setAnchorPoint(null);
                }}
                className={`w-full h-auto bg-[#070b12] rounded-xl border border-gray-800 select-none ${hoveredStock ? 'cursor-pointer' : 'cursor-crosshair'
                  }`}
              >
                <defs>
                  <clipPath id="tetris-scatter-clip">
                    <rect x={padL} y={padT} width={plotW} height={plotH} />
                  </clipPath>
                  <marker
                    id="arrow-upward-green"
                    viewBox="0 0 10 10"
                    refX="7"
                    refY="5"
                    markerWidth="5"
                    markerHeight="5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#34d399" />
                  </marker>
                  <marker
                    id="arrow-downward-red"
                    viewBox="0 0 10 10"
                    refX="7"
                    refY="5"
                    markerWidth="5"
                    markerHeight="5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#f87171" />
                  </marker>
                  <marker
                    id="arrow-turnaround-gold"
                    viewBox="0 0 10 10"
                    refX="7"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 0.5 L 10 5 L 0 9.5 z" fill="#facc15" />
                  </marker>
                  <marker
                    id="arrow-reversal-purple"
                    viewBox="0 0 10 10"
                    refX="7"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 0.5 L 10 5 L 0 9.5 z" fill="#e879f9" />
                  </marker>
                </defs>

                {/* 성장주 우상향 모드일 때는 PBR > 1.0배 고PBR 영역까지 전체 상단(고ROE >= 기준선)을 하이라이트하고, 일반 가치주 모드일 때는 좌상단(저PBR <= 1.0배 & 고ROE) 하이라이트 */}
                {(onlyUpwardSlope || roeFilterMode === 'GROWTH_UPWARD') ? (
                  refY > padT && (
                    <rect
                      x={padL}
                      y={padT}
                      width={plotW}
                      height={Math.max(0, Math.min(plotH, refY - padT))}
                      fill="rgba(244, 63, 94, 0.07)"
                      clipPath="url(#tetris-scatter-clip)"
                    />
                  )
                ) : (
                  refX > padL && refY > padT && (
                    <rect
                      x={padL}
                      y={padT}
                      width={Math.max(0, Math.min(plotW, refX - padL))}
                      height={Math.max(0, Math.min(plotH, refY - padT))}
                      fill="rgba(16, 185, 129, 0.08)"
                      clipPath="url(#tetris-scatter-clip)"
                    />
                  )
                )}

                {/* 격자선 및 X축(PBR) / Y축(ROE) 눈금 */}
                {xTicks.map((xv, i) => {
                  const x = toX(xv);
                  return (
                    <g key={`xt-${i}`}>
                      <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="rgba(55,65,81,0.35)" strokeWidth="1" />
                      <text
                        x={x}
                        y={padT + plotH + 18}
                        textAnchor="middle"
                        fill="#38bdf8"
                        fontSize="11"
                        fontFamily="monospace"
                      >
                        {xv.toFixed(2)}배
                      </text>
                    </g>
                  );
                })}

                {yTicks.map((yv, i) => {
                  const y = toY(yv);
                  return (
                    <g key={`yt-${i}`}>
                      <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke="rgba(55,65,81,0.35)" strokeWidth="1" />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        fill="#a5b4fc"
                        fontSize="11"
                        fontFamily="monospace"
                      >
                        {yv.toFixed(1)}%
                      </text>
                    </g>
                  );
                })}

                {/* PBR = 1.0배 수직 기준선 & ROE = minRoe(10%) 수평 기준선 */}
                {refPbr >= xMin && refPbr <= xMax && (
                  <g>
                    <line
                      x1={refX}
                      y1={padT}
                      x2={refX}
                      y2={padT + plotH}
                      stroke="rgba(56, 189, 248, 0.55)"
                      strokeWidth="1.4"
                      strokeDasharray="4,4"
                    />
                    <text
                      x={refX + 5}
                      y={padT + 14}
                      fill="#38bdf8"
                      fontSize="10"
                      fontWeight="bold"
                    >
                      PBR 1.0배 기준선
                    </text>
                  </g>
                )}

                {refRoe >= yMin && refRoe <= yMax && (
                  <g>
                    <line
                      x1={padL}
                      y1={refY}
                      x2={padL + plotW}
                      y2={refY}
                      stroke="rgba(16, 185, 129, 0.55)"
                      strokeWidth="1.4"
                      strokeDasharray="4,4"
                    />
                    <text
                      x={padL + plotW - 6}
                      y={refY - 6}
                      textAnchor="end"
                      fill="#34d399"
                      fontSize="10"
                      fontWeight="bold"
                    >
                      ROE {refRoe}% 기준선
                    </text>
                  </g>
                )}

                {/* ROE/PBR 가성비 가이드 대각선 (ROE/PBR = 10, ROE/PBR = 20) */}
                {iso10Pts && (
                  <polyline
                    fill="none"
                    stroke="rgba(244, 63, 94, 0.28)"
                    strokeWidth="1.2"
                    strokeDasharray="3,3"
                    points={iso10Pts}
                    clipPath="url(#tetris-scatter-clip)"
                  />
                )}
                {iso20Pts && (
                  <polyline
                    fill="none"
                    stroke="rgba(251, 191, 36, 0.32)"
                    strokeWidth="1.2"
                    strokeDasharray="3,3"
                    points={iso20Pts}
                    clipPath="url(#tetris-scatter-clip)"
                  />
                )}

                {/* 상단 사분면 워터마크 라벨 */}
                <text
                  x={padL + 10}
                  y={padT + 20}
                  fill={onlyUpwardSlope || roeFilterMode === 'GROWTH_UPWARD' ? '#fb7185' : '#10b981'}
                  fontSize="11"
                  fontWeight="bold"
                >
                  {onlyUpwardSlope || roeFilterMode === 'GROWTH_UPWARD'
                    ? `📈 성장주 우상향 영역 (고PBR 시장프리미엄 허용 · 고ROE ≥ ${refRoe}% & 전분기비 기울기 ΔROE > 0 우상향만 채택)`
                    : '★ Sweet Spot (저PBR · 고ROE 핵심 발굴 영역)'}{' '}
                  {selectedSector !== 'ALL'
                    ? `— [${selectedSectorDisplay}] ${selectedThemeMeta ? '테마' : '섹터'}`
                    : ''}
                </text>

                {/* 축 제목 */}
                <text
                  x={padL + plotW / 2}
                  y={H - 10}
                  textAnchor="middle"
                  fill="#e2e8f0"
                  fontSize="12"
                  fontWeight="bold"
                >
                  X축: PBR (주가순자산비율, 배) — 왼쪽일수록 자산대비 저평가 (← 저PBR) [더블클릭 시 줌 초기화]
                </text>
                <text
                  x={16}
                  y={padT + plotH / 2}
                  textAnchor="middle"
                  fill="#e2e8f0"
                  fontSize="12"
                  fontWeight="bold"
                  transform={`rotate(-90, 16, ${padT + plotH / 2})`}
                >
                  Y축: ROE (자기자본이익률, %) — 위쪽일수록 고수익 (고ROE ↑)
                </text>

                {/* 종목별 전분기 -> 현재 이동 궤적선 & 현재 위치 시가총액 비례 원(Bubble) 렌더링 */}
                <g clipPath="url(#tetris-scatter-clip)">
                  {renderOrderedItems.map((it: any, idx: number) => {
                    const curX = toX(Number(it.pbr) || 0);
                    const curY = toY(Number(it.roe) || 0);
                    const prevX = toX(Number(it.prev_q_pbr) || Number(it.pbr) || 0);
                    const prevY = toY(Number(it.prev_q_roe) || Number(it.roe) || 0);

                    const isHovered = hoveredStock?.ticker === it.ticker;
                    const qoqRoe = Number(it.qoq_roe_diff) || 0;
                    const roeVal = Number(it.roe) || 0;
                    const prevRoeVal = Number(it.prev_q_roe) || 0;
                    const isTurnaroundProfit =
                      it.roe_turnaround_type === 'TURNAROUND_PROFIT' || (prevRoeVal < 0 && roeVal > 0);
                    const isTurnaroundLoss =
                      it.roe_turnaround_type === 'TURNAROUND_LOSS' || (prevRoeVal > 0 && roeVal < 0);
                    const secName = getItemSectorLabel(it);

                    const fNet5d = Number(it.foreign_net_5d_eok ?? 0);
                    const dotColor =
                      colorMode === 'FOREIGN_5D'
                        ? fNet5d > 0
                          ? '#ef4444'
                          : fNet5d < 0
                            ? '#3b82f6'
                            : '#94a3b8'
                        : colorMode === 'SECTOR'
                          ? sectorColorMap[secName] || '#38bdf8'
                          : isTurnaroundProfit
                            ? '#facc15'
                            : isTurnaroundLoss
                              ? '#e879f9'
                              : roeVal >= 10 && qoqRoe >= 1.0
                                ? '#10b981'
                                : roeVal >= 10
                                  ? '#38bdf8'
                                  : '#f59e0b';

                    const radius = calcStockRadius(it, isHovered, isTurnaroundProfit || isTurnaroundLoss, idx);
                    const showLabel =
                      isHovered || isTurnaroundProfit || isTurnaroundLoss || nonOverlappingLabelTickers.has(it.ticker);

                    const vectorColor = isTurnaroundProfit
                      ? '#facc15'
                      : isTurnaroundLoss
                        ? '#e879f9'
                        : qoqRoe >= 0
                          ? '#34d399'
                          : '#f87171';
                    const vectorMarker = isTurnaroundProfit
                      ? 'url(#arrow-turnaround-gold)'
                      : isTurnaroundLoss
                        ? 'url(#arrow-reversal-purple)'
                        : qoqRoe >= 0
                          ? 'url(#arrow-upward-green)'
                          : 'url(#arrow-downward-red)';

                    return (
                      <g
                        key={it.ticker}
                        className="pointer-events-none"
                      >
                        {/* 하나의 기업에 대해 전분기(2025.3Q~2026.2Q, 빈 원 ○) 점과 현재분기(2025.4Q~2026.3Q, 채운 원 ●) 점을 동시에 표시하고 우상향 기울기 벡터 화살표로 연결 */}
                        {(showQoqTrajectory ||
                          isHovered ||
                          isTurnaroundProfit ||
                          isTurnaroundLoss ||
                          onlyUpwardSlope ||
                          roeFilterMode === 'GROWTH_UPWARD') && (
                            <g opacity={isHovered || isTurnaroundProfit || isTurnaroundLoss ? 0.96 : 0.78}>
                              {/* 전분기(25.3Q~2026.2Q) 시작점: 테두리가 있는 빈 원(○) */}
                              <circle
                                cx={prevX}
                                cy={prevY}
                                r={isHovered ? 5.2 : 3.8}
                                fill="#070b12"
                                stroke={vectorColor}
                                strokeWidth={isHovered || isTurnaroundProfit || isTurnaroundLoss ? '2.2' : '1.6'}
                              />
                              {/* 전분기 -> 현재분기 기울기 연결 벡터 화살표 (적자->흑자: 골드 실선, 흑자->적자: 마젠타 경고선) */}
                              {(Math.abs(curX - prevX) > 1.5 || Math.abs(curY - prevY) > 1.5) && (
                                <line
                                  x1={prevX}
                                  y1={prevY}
                                  x2={curX}
                                  y2={curY}
                                  stroke={vectorColor}
                                  strokeWidth={
                                    isHovered
                                      ? '2.8'
                                      : isTurnaroundProfit || isTurnaroundLoss
                                        ? '2.2'
                                        : '1.5'
                                  }
                                  strokeDasharray={
                                    isTurnaroundProfit
                                      ? undefined
                                      : isTurnaroundLoss
                                        ? '6,3'
                                        : isHovered
                                          ? undefined
                                          : '4,2'
                                  }
                                  markerEnd={vectorMarker}
                                />
                              )}
                            </g>
                          )}

                        {/* 적자->흑자 전환(골드 이중 링) 및 흑자->적자 반전(보라/크림슨 경고 링) 특수 외곽 후광 */}
                        {isTurnaroundProfit && (
                          <circle
                            cx={curX}
                            cy={curY}
                            r={radius + 3.2}
                            fill="none"
                            stroke="#facc15"
                            strokeWidth="2.0"
                          />
                        )}
                        {isTurnaroundLoss && (
                          <circle
                            cx={curX}
                            cy={curY}
                            r={radius + 3.2}
                            fill="none"
                            stroke="#e879f9"
                            strokeWidth="2.0"
                            strokeDasharray="3,2"
                          />
                        )}

                        {/* 현재 종목 위치 시가총액 비례 원(Bubble) */}
                        <circle
                          cx={curX}
                          cy={curY}
                          r={radius}
                          fill={dotColor}
                          fillOpacity={isHovered ? 0.98 : useMcapBubbleSize ? 0.68 : 0.88}
                          stroke={
                            isHovered
                              ? '#ffffff'
                              : isTurnaroundProfit
                                ? '#fef08a'
                                : isTurnaroundLoss
                                  ? '#f5d0fe'
                                  : 'rgba(255,255,255,0.45)'
                          }
                          strokeWidth={isHovered || isTurnaroundProfit || isTurnaroundLoss ? '2.4' : '1.2'}
                        />

                        {/* 차트 내부에서는 서로 겹치지 않는(Collision-Free) 종목명을 크고 선명한 글씨로 표시 */}
                        {showLabel && (
                          <text
                            x={curX + radius + 6}
                            y={curY + 4}
                            fill={
                              isHovered
                                ? '#fde047'
                                : isTurnaroundProfit
                                  ? '#fde047'
                                  : isTurnaroundLoss
                                    ? '#f0abfc'
                                    : idx < 12
                                      ? '#a7f3d0'
                                      : '#e2e8f0'
                            }
                            fontSize={isHovered ? '14' : isTurnaroundProfit || isTurnaroundLoss ? '12.5' : '11.5'}
                            fontWeight={isHovered || isTurnaroundProfit || isTurnaroundLoss || idx < 15 ? 'bold' : '600'}
                            className="pointer-events-none"
                          >
                            {isTurnaroundProfit ? '🔥' : isTurnaroundLoss ? '⚠️' : ''}
                            {getStockName(it)}
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {/* 클릭하여 고정된 확대 기준점(Anchor) 십자 표적 마커 */}
                  {anchorSvgX >= padL &&
                    anchorSvgX <= padL + plotW &&
                    anchorSvgY >= padT &&
                    anchorSvgY <= padT + plotH && (
                      <g className="pointer-events-none">
                        <line
                          x1={anchorSvgX - 14}
                          y1={anchorSvgY}
                          x2={anchorSvgX + 14}
                          y2={anchorSvgY}
                          stroke="#fbbf24"
                          strokeWidth="1.6"
                        />
                        <line
                          x1={anchorSvgX}
                          y1={anchorSvgY - 14}
                          x2={anchorSvgX}
                          y2={anchorSvgY + 14}
                          stroke="#fbbf24"
                          strokeWidth="1.6"
                        />
                        <circle
                          cx={anchorSvgX}
                          cy={anchorSvgY}
                          r={7}
                          fill="rgba(251, 191, 36, 0.18)"
                          stroke="#fbbf24"
                          strokeWidth="1.6"
                          strokeDasharray="3,2"
                        />
                      </g>
                    )}
                </g>
              </svg>
            </div>
          </div>
        );
      })()}

      {/* 검색 결과 테이블 & 🏆 멀티팩터 투자순위 스코어링 패널 */}
      <div className="bg-[#111] border border-gray-800 p-5 rounded-xl shadow-xl space-y-4 flex-1">
        <div className="flex flex-wrap justify-between items-center gap-2 border-b border-gray-800 pb-3">
          <h3 className="font-bold text-base text-white flex flex-wrap items-center gap-2">
            <span>
              🏆 멀티팩터 투자순위 &amp; ROE/PBR 발굴 종목 리스트{' '}
              {selectedSector !== 'ALL' ? `([${selectedSectorDisplay}] ${selectedThemeMeta ? '테마' : '섹터'})` : ''}
            </span>
            <span className="text-xs bg-emerald-900/80 border border-emerald-500/40 text-emerald-200 px-3 py-0.5 rounded-full font-mono">
              총 {totalRankingItems}종목 · {safeRankingPage}/{totalRankingPages}페이지 (페이지당 {RANKING_PAGE_SIZE}개)
            </span>
            {!bypassValuationFilters && (useMcapTier || useForeignIntensity) && (
              <span className="text-[11px] bg-amber-950/70 border border-amber-500/40 text-amber-200 px-2.5 py-0.5 rounded-full font-mono">
                적용필터:{' '}
                {useMcapTier
                  ? mcapTiers.length === 3
                    ? '전규모'
                    : mcapTiers.map((t) => (t === 'LARGE' ? '대형주' : t === 'MID' ? '중형주' : '소형주')).join('·')
                  : '전규모'}
                {useForeignIntensity
                  ? ` · ⑥외국인(${foreignMode === 'ACCEL_5D' ? '5D가속' : foreignMode === 'BOTH_20D_5D' ? '20D+5D' : foreignMode} 5D≥${minForeign5dPct}%)`
                  : ''}
              </span>
            )}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={exportingExcel || (chartPlotState.visibleItems.length === 0 && filteredResults.length === 0)}
              onClick={handleExportRankingExcel}
              className="px-3 py-1 rounded-lg text-xs font-extrabold bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white border border-emerald-400/70 cursor-pointer shadow flex items-center gap-1.5 transition"
              title="현재 화면에 정렬·필터링된 종목랭킹 리스트(투자순위·점수·배당·ROE·PBR·외국인·목표가 + 적용 가중치 시트)를 정식 엑셀(.xlsx) 파일로 저장합니다"
            >
              <span>{exportingExcel ? '⏳' : '📥'}</span>
              <span>
                {exportingExcel
                  ? '엑셀 생성 중...'
                  : `엑셀(.xlsx) 저장 (${chartPlotState.visibleItems.length || filteredResults.length}종목)`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowScoringManualModal(true)}
              className="px-3 py-1 rounded-lg text-xs font-extrabold bg-amber-950/80 hover:bg-amber-900 text-amber-200 border border-amber-400/60 cursor-pointer shadow flex items-center gap-1"
              title="7대 멀티팩터 투자순위 점수 산출 공식, 세부 가중치, 등급 기준, 경기민감/둔감 업종 분류표를 확인합니다"
            >
              <span>📘</span>
              <span>투자순위 가중치 매뉴얼</span>
            </button>
            <button
              type="button"
              onClick={() => setShowScoringPanel((p) => !p)}
              className="px-2.5 py-1 rounded-lg text-xs font-extrabold bg-indigo-950/80 hover:bg-indigo-900 text-indigo-200 border border-indigo-500/50 cursor-pointer"
            >
              {showScoringPanel ? '🎛️ 팩터 비중 패널 접기 ▲' : '🎛️ 팩터 비중·경기성향 조절 ▼'}
            </button>
          </div>
        </div>

        {/* 🎛️ 8대 멀티팩터 비중 조정 & 경기민감/둔감·시총선호 실시간 스코어링 컨트롤러 */}
        {showScoringPanel && (() => {
          const totalW =
            scoreWeights.divergence +
            scoreWeights.roe +
            scoreWeights.target +
            scoreWeights.pbr +
            scoreWeights.foreign +
            scoreWeights.momentum +
            scoreWeights.mcap +
            scoreWeights.macro;
          return (
            <div className="bg-gradient-to-br from-slate-950 via-gray-900/90 to-indigo-950/40 border border-indigo-500/40 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800/80 pb-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-extrabold text-amber-300">⚡ 스코어링 전략 프리셋:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setScoreWeights({ divergence: 22, roe: 16, target: 14, pbr: 12, foreign: 12, momentum: 12, mcap: 6, macro: 6 });
                      setMacroRegime('BALANCED');
                      setMcapPreference('LARGE_PREF');
                      setCyclicalFilter('ALL');
                      setTableSortKey('INVEST_SCORE');
                      setTableSortDir('desc');
                    }}
                    className="px-2.5 py-1 rounded-md bg-amber-900/60 hover:bg-amber-800/80 border border-amber-400/50 text-amber-100 font-bold cursor-pointer"
                  >
                    🏆 기본 1·2순위 알파 (ROE↑주가↓+모멘텀)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setScoreWeights({ divergence: 24, roe: 12, target: 14, pbr: 10, foreign: 12, momentum: 12, mcap: 4, macro: 12 });
                      setMacroRegime('CYCLICAL_PREF');
                      setTableSortKey('INVEST_SCORE');
                      setTableSortDir('desc');
                    }}
                    className="px-2.5 py-1 rounded-md bg-rose-950/70 hover:bg-rose-900/80 border border-rose-500/50 text-rose-200 font-bold cursor-pointer"
                  >
                    🔥 경기민감 반등 집중
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setScoreWeights({ divergence: 18, roe: 18, target: 12, pbr: 18, foreign: 10, momentum: 8, mcap: 6, macro: 10 });
                      setMacroRegime('DEFENSIVE_PREF');
                      setTableSortKey('INVEST_SCORE');
                      setTableSortDir('desc');
                    }}
                    className="px-2.5 py-1 rounded-md bg-emerald-950/70 hover:bg-emerald-900/80 border border-emerald-500/50 text-emerald-200 font-bold cursor-pointer"
                  >
                    🛡️ 경기둔감 방어·저평가
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setScoreWeights({ divergence: 16, roe: 12, target: 16, pbr: 8, foreign: 14, momentum: 26, mcap: 4, macro: 4 });
                      setMacroRegime('BALANCED');
                      setTableSortKey('INVEST_SCORE');
                      setTableSortDir('desc');
                    }}
                    className="px-2.5 py-1 rounded-md bg-orange-950/70 hover:bg-orange-900/80 border border-orange-500/50 text-orange-200 font-bold cursor-pointer"
                  >
                    ⚡ 뉴스·리포트 촉매 집중
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setScoreWeights({ divergence: 18, roe: 10, target: 24, pbr: 10, foreign: 20, momentum: 10, mcap: 4, macro: 4 });
                      setMacroRegime('BALANCED');
                      setTableSortKey('INVEST_SCORE');
                      setTableSortDir('desc');
                    }}
                    className="px-2.5 py-1 rounded-md bg-cyan-950/70 hover:bg-cyan-900/80 border border-cyan-500/50 text-cyan-200 font-bold cursor-pointer"
                  >
                    🎯 목표가 잠재력 + 외국인 매집
                  </button>
                </div>
                <span className="font-mono text-[11px] text-indigo-300 font-bold">
                  가중치 합계: {totalW}% (자동 정규화 100점 환산)
                </span>
              </div>

              {/* 경기성향 & 시총선호 선택 바 */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1 bg-gray-950/80 border border-gray-800 rounded-lg p-1">
                  <span className="px-1.5 text-[11px] text-gray-400 font-bold">경기구분 필터:</span>
                  {([
                    { id: 'ALL', label: '전체' },
                    { id: 'CYCLICAL', label: '🔥 경기민감' },
                    { id: 'DEFENSIVE', label: '🛡️ 경기둔감' },
                    { id: 'GROWTH', label: '🚀 구조성장' },
                  ] as const).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCyclicalFilter(item.id)}
                      className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                        cyclicalFilter === item.id
                          ? 'bg-indigo-600 text-white'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1 bg-gray-950/80 border border-gray-800 rounded-lg p-1">
                  <span className="px-1.5 text-[11px] text-gray-400 font-bold">경기 가중치:</span>
                  {([
                    { id: 'BALANCED', label: '⚖️ 균형' },
                    { id: 'CYCLICAL_PREF', label: '🔥 경기민감 우대' },
                    { id: 'DEFENSIVE_PREF', label: '🛡️ 경기둔감 우대' },
                  ] as const).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setMacroRegime(item.id)}
                      className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                        macroRegime === item.id
                          ? 'bg-rose-600 text-white'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1 bg-gray-950/80 border border-gray-800 rounded-lg p-1">
                  <span className="px-1.5 text-[11px] text-gray-400 font-bold">시총 선호:</span>
                  {([
                    { id: 'LARGE_PREF', label: '🏢 대형주 우대' },
                    { id: 'BALANCED', label: '⚖️ 균등' },
                    { id: 'SMALL_MID_PREF', label: '🚀 중소형 탄력' },
                  ] as const).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setMcapPreference(item.id)}
                      className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                        mcapPreference === item.id
                          ? 'bg-amber-600 text-white'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 8대 팩터 비중 슬라이더 */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 pt-1">
                {([
                  { key: 'divergence', label: '🥇 실적-주가괴리', desc: 'ROE↑주가↓·이익가속', color: 'accent-amber-400 text-amber-300' },
                  { key: 'roe', label: '📈 ROE·ΔROE', desc: '수익성 & 개선폭', color: 'accent-emerald-400 text-emerald-300' },
                  { key: 'target', label: '🎯 목표가 잠재력', desc: '컨센서스 상승여력', color: 'accent-cyan-400 text-cyan-300' },
                  { key: 'pbr', label: '💎 PBR 저평가', desc: '자산대비 저평가', color: 'accent-sky-400 text-sky-300' },
                  { key: 'foreign', label: '🔥 외국인 강도', desc: '20D·5D·가속', color: 'accent-rose-400 text-rose-300' },
                  { key: 'momentum', label: '⚡ 뉴스·리포트', desc: '공시·밸류체인 촉매', color: 'accent-orange-400 text-orange-300' },
                  { key: 'mcap', label: '🏢 시총 규모', desc: '대·중·소형주', color: 'accent-yellow-400 text-yellow-300' },
                  { key: 'macro', label: '🌐 경기민감/둔감', desc: '매크로 적합도', color: 'accent-purple-400 text-purple-300' },
                ] as const).map((f) => (
                  <div key={f.key} className="bg-gray-950/90 border border-gray-800 rounded-lg p-2 space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className={`font-extrabold text-[11px] truncate ${f.color.split(' ')[1]}`}>{f.label}</span>
                      <span className="font-mono font-extrabold text-white text-[11px]">{scoreWeights[f.key]}%</span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="50"
                      step="1"
                      value={scoreWeights[f.key]}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setScoreWeights((prev) => ({ ...prev, [f.key]: val }));
                        setTableSortKey('INVEST_SCORE');
                        setTableSortDir('desc');
                      }}
                      className={`w-full h-1.5 cursor-pointer ${f.color.split(' ')[0]}`}
                    />
                    <div className="text-[9px] text-gray-500 truncate">{f.desc}</div>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}

        {error && (
          <div className="text-red-400 text-xs p-3 bg-red-950/40 border border-red-800 rounded">
            {error}
          </div>
        )}

        {chartPlotState.visibleItems.length > 0 ? (
          <div className="space-y-2.5">
            {/* 📄 상단 페이지네이션 + 가로 스크롤 퀵 컨트롤 바 */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-gray-950/90 border border-gray-800 rounded-xl px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-bold text-emerald-300">
                  {rankingStartIdx + 1} ~ {Math.min(rankingStartIdx + RANKING_PAGE_SIZE, totalRankingItems)}위 / 총 {totalRankingItems}종목
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setOnlyWithRealTarget((v) => !v);
                    setRankingPage(1);
                  }}
                  title="증권사 실제 목표가가 존재하는 종목만 모아 목표가 퀀트 점수(상승여력·30D수정·분산도) 포함 종합 랭킹을 확인합니다"
                  className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold border cursor-pointer transition ${
                    onlyWithRealTarget
                      ? 'bg-cyan-500 text-slate-950 border-cyan-200 shadow'
                      : 'bg-gray-900 text-cyan-300 border-cyan-700/60 hover:bg-cyan-950/60'
                  }`}
                >
                  {onlyWithRealTarget ? '✓ 🎯 목표가 보유 종목만 랭킹 ON' : '🎯 목표가 보유 종목만 랭킹'}
                </button>
                <span className="text-[11px] text-gray-400">
                  (맨 앞 <strong className="text-indigo-300">종목명·코드 고정</strong> · 목표가 30D수정·분산도 점수 반영)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => scrollTableHorizontally(-360)}
                  className="px-2 py-1 rounded-md bg-gray-900 hover:bg-gray-800 border border-gray-700 text-gray-200 font-bold text-[11px] cursor-pointer"
                  title="테이블을 왼쪽으로 스크롤"
                >
                  ◀ 왼쪽
                </button>
                <button
                  type="button"
                  onClick={() => scrollTableHorizontally(360)}
                  className="px-2 py-1 rounded-md bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-500/50 text-indigo-200 font-bold text-[11px] cursor-pointer"
                  title="테이블을 오른쪽으로 스크롤하여 나머지 컬럼 보기"
                >
                  오른쪽 컬럼 ▶
                </button>
                <span className="h-4 w-px bg-gray-800 mx-0.5" />
                <button
                  type="button"
                  disabled={safeRankingPage <= 1}
                  onClick={() => setRankingPage((p) => Math.max(1, p - 1))}
                  className="px-2 py-1 rounded-md bg-gray-900 hover:bg-gray-800 disabled:opacity-40 border border-gray-700 text-gray-200 font-bold text-[11px] cursor-pointer"
                >
                  이전
                </button>
                {buildPageNumbers(safeRankingPage, totalRankingPages).map((pg, pIdx) =>
                  pg === '...' ? (
                    <span key={`top-dots-${pIdx}`} className="px-1 text-gray-500 font-mono">
                      …
                    </span>
                  ) : (
                    <button
                      key={`top-pg-${pg}`}
                      type="button"
                      onClick={() => setRankingPage(pg)}
                      className={`min-w-[28px] px-2 py-1 rounded-md font-mono font-extrabold text-[11px] border cursor-pointer transition ${
                        safeRankingPage === pg
                          ? 'bg-amber-500 text-slate-950 border-yellow-200 shadow'
                          : 'bg-gray-900 text-gray-300 border-gray-700 hover:bg-gray-800'
                      }`}
                    >
                      {pg}
                    </button>
                  )
                )}
                <button
                  type="button"
                  disabled={safeRankingPage >= totalRankingPages}
                  onClick={() => setRankingPage((p) => Math.min(totalRankingPages, p + 1))}
                  className="px-2 py-1 rounded-md bg-gray-900 hover:bg-gray-800 disabled:opacity-40 border border-gray-700 text-gray-200 font-bold text-[11px] cursor-pointer"
                >
                  다음
                </button>
              </div>
            </div>

            {/* ↔️ 상단 연동 가로 스크롤바 (테이블 위에서도 바로 우측 메뉴로 드래그 가능) */}
            <div
              ref={topScrollRef}
              onScroll={handleTopScrollSync}
              className="overflow-x-auto h-3.5 rounded-full bg-gray-950/80 border border-gray-800/80"
              title="좌우로 드래그하여 우측 지표 컬럼들을 확인하세요"
            >
              <div style={{ width: `${tableScrollWidth}px`, height: '1px' }} />
            </div>

            <div
              ref={tableScrollRef}
              onScroll={handleTableScrollSync}
              className="overflow-x-auto rounded-xl border border-gray-800/90"
            >
              <table
                ref={tableElRef}
                className="w-full text-xs text-left border-collapse whitespace-nowrap font-mono"
              >
                <thead>
                  <tr className="bg-gray-900 text-gray-300 border-b border-gray-800 select-none">
                    <th
                      onClick={() => handleTableSort('NAME')}
                      title="클릭하여 종목명 오름차순/내림차순 정렬 (좌측 고정 열)"
                      className="sticky left-0 z-20 min-w-[165px] max-w-[200px] bg-[#0f1626] p-2.5 font-sans text-white cursor-pointer hover:bg-[#192338] transition-colors border-r-2 border-indigo-500/50 shadow-[6px_0_12px_-4px_rgba(0,0,0,0.85)]"
                    >
                      📌 종목명 (코드){' '}
                      <span className={tableSortKey === 'NAME' ? 'text-amber-400 font-extrabold' : 'text-gray-500'}>
                        {tableSortKey === 'NAME' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                      </span>
                    </th>
                    <th
                      onClick={() => handleTableSort('INVEST_SCORE')}
                      title="클릭하여 8대 멀티팩터 투자순위 종합점수 정렬"
                      className="p-2.5 font-sans text-amber-300 cursor-pointer hover:bg-gray-800/80 transition-colors"
                    >
                      🏆 투자순위 (점수·유형){' '}
                      <span className={tableSortKey === 'INVEST_SCORE' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                        {tableSortKey === 'INVEST_SCORE' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                      </span>
                    </th>
                  <th
                    onClick={() => handleTableSort('SECTOR')}
                    title="클릭하여 시장/업종 오름차순/내림차순 정렬"
                    className="p-2.5 font-sans cursor-pointer hover:bg-gray-800/80 transition-colors"
                  >
                    시장 / 업종{' '}
                    <span className={tableSortKey === 'SECTOR' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                      {tableSortKey === 'SECTOR' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </th>
                  <th
                    onClick={() => handleTableSort('MARKET_CAP')}
                    title="클릭하여 시가총액 오름차순/내림차순 정렬"
                    className="p-2.5 text-right cursor-pointer hover:bg-gray-800/80 transition-colors"
                  >
                    현재가 (시총){' '}
                    <span className={tableSortKey === 'MARKET_CAP' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                      {tableSortKey === 'MARKET_CAP' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </th>
                  <th
                    onClick={() => handleTableSort('DIV_YIELD')}
                    title="클릭하여 배당수익률 높은 순 / 낮은 순 정렬 (하단: 주당배당금 · 배당성향)"
                    className="p-2.5 text-right text-emerald-300 cursor-pointer hover:bg-gray-800/80 transition-colors"
                  >
                    💰 배당수익률 (DPS·성향){' '}
                    <span className={tableSortKey === 'DIV_YIELD' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                      {tableSortKey === 'DIV_YIELD' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </th>
                  <th
                    onClick={() => handleTableSort('ROE')}
                    title="클릭하여 현재 ROE 오름차순/내림차순 정렬"
                    className="p-2.5 text-right text-indigo-300 cursor-pointer hover:bg-gray-800/80 transition-colors"
                  >
                    전분기(25.3Q~26.2Q) → 현재(25.4Q~26.3Q) ROE{' '}
                    <span className={tableSortKey === 'ROE' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                      {tableSortKey === 'ROE' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </th>
                  <th
                    onClick={() => handleTableSort('QOQ_ROE_DIFF')}
                    title="클릭하여 기울기(전분기비 ΔROE) 오름차순/내림차순 정렬"
                    className="p-2.5 text-right text-emerald-300 cursor-pointer hover:bg-gray-800/80 transition-colors"
                  >
                    기울기 (전분기비 ΔROE){' '}
                    <span className={tableSortKey === 'QOQ_ROE_DIFF' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                      {tableSortKey === 'QOQ_ROE_DIFF' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </th>
                  <th
                    onClick={() => handleTableSort('PBR')}
                    title="클릭하여 현재 PBR 오름차순/내림차순 정렬"
                    className="p-2.5 text-right text-sky-300 cursor-pointer hover:bg-gray-800/80 transition-colors"
                  >
                    전분기 → 현재 PBR (배){' '}
                    <span className={tableSortKey === 'PBR' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                      {tableSortKey === 'PBR' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </th>
                  <th
                    onClick={() => handleTableSort('FOREIGN_20D')}
                    title="클릭하여 시가총액 대비 20일 누적 외국인 순매수 강도 오름차순/내림차순 정렬"
                    className="p-2.5 text-right text-amber-300 cursor-pointer hover:bg-gray-800/80 transition-colors"
                  >
                    외국인 강도 (20D / 5D 시총비){' '}
                    <span className={tableSortKey === 'FOREIGN_20D' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                      {tableSortKey === 'FOREIGN_20D' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </th>
                  <th
                    onClick={() => handleTableSort('PER')}
                    title="클릭하여 PER 오름차순/내림차순 정렬"
                    className="p-2.5 text-right text-purple-300 cursor-pointer hover:bg-gray-800/80 transition-colors"
                  >
                    PER (배){' '}
                    <span className={tableSortKey === 'PER' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                      {tableSortKey === 'PER' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </th>
                  <th
                    onClick={() => handleTableSort('FOREIGN_ACCEL')}
                    title="클릭하여 20일 평균 대비 최근 5일 외국인 순매수 강도 변화율(가속도) 정렬"
                    className="p-2.5 text-right text-rose-300 cursor-pointer hover:bg-gray-800/80 transition-colors"
                  >
                    외국인 강도 변화율 (5D가속){' '}
                    <span className={tableSortKey === 'FOREIGN_ACCEL' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                      {tableSortKey === 'FOREIGN_ACCEL' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </th>
                  <th
                    onClick={() => handleTableSort('TARGET_UPSIDE')}
                    title="클릭하여 목표가 대비 상승여력(잠재력 %) 정렬"
                    className="p-2.5 text-right text-cyan-300 cursor-pointer hover:bg-gray-800/80 transition-colors"
                  >
                    🎯 목표가 (잠재력){' '}
                    <span className={tableSortKey === 'TARGET_UPSIDE' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                      {tableSortKey === 'TARGET_UPSIDE' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </th>
                  <th
                    onClick={() => handleTableSort('NEWS_MOMENTUM')}
                    title="클릭하여 실시간 뉴스·리포트·OpenDART·밸류체인 모멘텀 지수(0~100, 중립 50) 정렬"
                    className="p-2.5 text-right text-orange-300 cursor-pointer hover:bg-gray-800/80 transition-colors"
                  >
                    ⚡ 모멘텀 (촉매){' '}
                    <span className={tableSortKey === 'NEWS_MOMENTUM' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                      {tableSortKey === 'NEWS_MOMENTUM' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </th>
                  <th
                    onClick={() => handleTableSort('PRICE_GROWTH')}
                    title="클릭하여 60일(분기) 주가등락률 정렬"
                    className="p-2.5 text-right cursor-pointer hover:bg-gray-800/80 transition-colors"
                  >
                    60D / 20D 주가등락{' '}
                    <span className={tableSortKey === 'PRICE_GROWTH' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                      {tableSortKey === 'PRICE_GROWTH' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </th>
                  <th
                    onClick={() => handleTableSort('TAGS')}
                    title="클릭하여 핵심 포착 사유 정렬"
                    className="p-2.5 font-sans cursor-pointer hover:bg-gray-800/80 transition-colors"
                  >
                    ROE/PBR 핵심 포착 사유{' '}
                    <span className={tableSortKey === 'TAGS' ? 'text-amber-400 font-extrabold' : 'text-gray-600'}>
                      {tableSortKey === 'TAGS' ? (tableSortDir === 'asc' ? '▲' : '▼') : '⇅'}
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800/80">
                {paginatedRankingItems.map((item: any, idx: number) => {
                  const globalRankIdx = rankingStartIdx + idx;
                  const roeUp = (item.qoq_roe_diff ?? 0) >= 0;
                  const prevRoe = Number(item.prev_q_roe ?? 0);
                  const curRoe = Number(item.roe ?? 0);
                  const isTurnaroundProfit =
                    item.roe_turnaround_type === 'TURNAROUND_PROFIT' || (prevRoe < 0 && curRoe > 0);
                  const isTurnaroundLoss =
                    item.roe_turnaround_type === 'TURNAROUND_LOSS' || (prevRoe > 0 && curRoe < 0);
                  const pbrStable = (item.qoq_pbr_diff ?? 0) <= 0.15;
                  const qPriceG = Number(item.qoq_price_growth_pct ?? 0);
                  const p20G = Number(item.price_change_20d_pct ?? 0);
                  const liveScore = Number(item._liveScore ?? item.invest_score ?? 0);
                  const liveGrade = String(item._liveGrade ?? item.invest_grade ?? 'B');
                  const bd = item._liveBreakdown || item.factor_scores || {};
                  const scoreTooltip = `괴리알파:${bd.divergence ?? '-'} | ROE:${bd.roe ?? '-'} | 목표가:${bd.target ?? '-'} | PBR:${bd.pbr ?? '-'} | 외국인:${bd.foreign ?? '-'} | 뉴스모멘텀:${bd.momentum ?? item.news_momentum_score ?? 50} | 시총:${bd.mcap ?? '-'} | 경기:${bd.macro ?? '-'}`;
                  const stickyCellBg = isTurnaroundProfit
                    ? 'bg-[#22190c] group-hover:bg-[#2a2218]'
                    : isTurnaroundLoss
                      ? 'bg-[#211026] group-hover:bg-[#2c1733]'
                      : globalRankIdx < 3 && tableSortKey === 'INVEST_SCORE'
                        ? 'bg-[#12182b] group-hover:bg-[#1b2440]'
                        : 'bg-[#0e1118] group-hover:bg-[#171f33]';
                  return (
                    <tr
                      key={item.ticker}
                      onClick={() => {
                        if (setGlobalSearchTicker) setGlobalSearchTicker(item.ticker);
                      }}
                      className={`hover:bg-indigo-950/35 transition-colors cursor-pointer group ${isTurnaroundProfit
                        ? 'bg-amber-950/20'
                        : isTurnaroundLoss
                          ? 'bg-fuchsia-950/20'
                          : globalRankIdx < 3 && tableSortKey === 'INVEST_SCORE'
                            ? 'bg-indigo-950/25'
                            : ''
                        }`}
                    >
                      {/* 📌 좌측 고정 열: 종목명 + 종목코드만 고정 */}
                      <td
                        className={`sticky left-0 z-10 min-w-[165px] max-w-[200px] p-2.5 font-sans border-r-2 border-indigo-500/40 shadow-[6px_0_12px_-4px_rgba(0,0,0,0.85)] transition-colors ${stickyCellBg}`}
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-white group-hover:text-emerald-300 flex items-center gap-1.5 truncate">
                            <span
                              className={`px-1 py-0.2 rounded font-mono text-[10px] font-extrabold shrink-0 ${
                                globalRankIdx === 0
                                  ? 'bg-amber-400 text-slate-950'
                                  : globalRankIdx === 1
                                    ? 'bg-gray-300 text-slate-950'
                                    : globalRankIdx === 2
                                      ? 'bg-amber-700 text-amber-100'
                                      : 'bg-gray-800 text-gray-400'
                              }`}
                            >
                              #{globalRankIdx + 1}
                            </span>
                            <span className="truncate">{getStockName(item)}</span>
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="text-[10px] text-gray-400 font-mono">{item.ticker}</span>
                            {isTurnaroundProfit && (
                              <span className="px-1 rounded bg-amber-400 text-slate-950 text-[9px] font-extrabold">
                                🔥흑전
                              </span>
                            )}
                            {isTurnaroundLoss && (
                              <span className="px-1 rounded bg-fuchsia-600 text-white text-[9px] font-extrabold">
                                ⚠️적전
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="p-2.5 font-sans" title={scoreTooltip}>
                        <div className="flex items-center gap-1.5">
                          <span className={`px-1.5 py-0.5 rounded font-mono text-[11px] font-extrabold ${
                            globalRankIdx === 0
                              ? 'bg-amber-400 text-slate-950 shadow'
                              : globalRankIdx === 1
                              ? 'bg-gray-300 text-slate-950'
                              : globalRankIdx === 2
                              ? 'bg-amber-700 text-amber-100'
                              : 'bg-gray-800 text-gray-300'
                          }`}>
                            #{globalRankIdx + 1}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded font-mono text-[11px] font-extrabold border ${
                            liveGrade === 'S'
                              ? 'bg-amber-500/20 text-amber-300 border-amber-400/60'
                              : liveGrade === 'A+'
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/60'
                              : liveGrade === 'A'
                              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                              : 'bg-gray-800/80 text-gray-300 border-gray-700'
                          }`}>
                            {liveGrade} · {liveScore.toFixed(1)}
                          </span>
                        </div>
                        {item.alpha_priority_label && (
                          <div className={`text-[10px] font-bold mt-0.5 ${
                            item.alpha_priority_code === 'PRIORITY_1_ROE_UP_PRICE_DOWN'
                              ? 'text-amber-300'
                              : item.alpha_priority_code === 'PRIORITY_2_EARNINGS_OUTPACE_PRICE'
                              ? 'text-emerald-300'
                              : 'text-gray-400'
                          }`}>
                            {item.alpha_priority_label}
                          </div>
                        )}
                      </td>

                      <td className="p-2.5 font-sans">
                        <div className="text-gray-200 font-semibold flex items-center gap-1">
                          <span>{item.market || '코스피'} · <span className="text-emerald-300">{item.sector || '-'}</span></span>
                          <span className={`px-1 py-0.2 rounded text-[9px] font-extrabold border ${
                            item.cyclical_type === 'CYCLICAL'
                              ? 'bg-rose-950/70 text-rose-300 border-rose-500/40'
                              : item.cyclical_type === 'DEFENSIVE'
                              ? 'bg-emerald-950/70 text-emerald-300 border-emerald-500/40'
                              : 'bg-indigo-950/70 text-indigo-300 border-indigo-500/40'
                          }`}>
                            {item.cyclical_label || '성장'}
                          </span>
                        </div>
                        <div className="text-[10px] text-indigo-300 font-semibold">
                          세부: {item.sub_sector || item.sector || '-'}
                        </div>
                        {item.business_desc && (
                          <div className="text-[10px] text-gray-500 max-w-[180px] truncate" title={item.business_desc}>
                            {item.business_desc}
                          </div>
                        )}
                      </td>

                      <td className="p-2.5 text-right">
                        <div className="text-white font-bold">
                          {Number(item.price || 0).toLocaleString()}원
                        </div>
                        <div className="text-[10px] text-gray-400 flex items-center justify-end gap-1">
                          <span className={`px-1 rounded text-[9px] font-extrabold ${
                            item.mcap_tier === 'LARGE'
                              ? 'bg-amber-900/70 text-amber-200 border border-amber-500/40'
                              : item.mcap_tier === 'MID'
                              ? 'bg-sky-900/70 text-sky-200 border border-sky-500/40'
                              : 'bg-emerald-900/70 text-emerald-200 border border-emerald-500/40'
                          }`}>
                            {item.mcap_tier_label || (Number(item.market_cap_eok || 0) >= 10000 ? '대형주' : Number(item.market_cap_eok || 0) >= 2000 ? '중형주' : '소형주')}
                          </span>
                          <span>{Number(item.market_cap_eok || 0).toLocaleString()}억</span>
                        </div>
                      </td>

                      <td className="p-2.5 text-right">
                        <div className={`font-extrabold text-sm ${
                          Number(item.div_yield || 0) >= 4
                            ? 'text-amber-300'
                            : Number(item.div_yield || 0) >= 2
                              ? 'text-emerald-300'
                              : Number(item.div_yield || 0) > 0
                                ? 'text-gray-200'
                                : 'text-gray-500'
                        }`}>
                          {Number(item.div_yield || 0) > 0 ? `${Number(item.div_yield).toFixed(2)}%` : '-'}
                        </div>
                        <div className="text-[10px] text-gray-400">
                          {Number(item.dps || 0) > 0 ? `${Number(item.dps).toLocaleString()}원` : '-'}
                          {Number(item.payout_ratio || 0) > 0 ? ` · 성향 ${Number(item.payout_ratio).toFixed(1)}%` : ''}
                        </div>
                      </td>

                      <td className="p-2.5 text-right">
                        <div
                          className={`font-extrabold text-sm ${isTurnaroundProfit
                            ? 'text-amber-300'
                            : isTurnaroundLoss
                              ? 'text-fuchsia-300'
                              : 'text-indigo-300'
                            }`}
                        >
                          {item.roe}%
                        </div>
                        <div className="text-[10px] text-gray-400">
                          <span className={prevRoe < 0 ? 'text-rose-400 font-bold' : ''}>
                            25.3Q~26.2Q ({item.prev_q_roe}%)
                          </span>{' '}
                          →{' '}
                          <span className={curRoe < 0 ? 'text-rose-400 font-bold' : 'text-emerald-300 font-bold'}>
                            25.4Q~26.3Q ({item.roe}%)
                          </span>
                        </div>
                      </td>

                      <td className="p-2.5 text-right">
                        {isTurnaroundProfit ? (
                          <div className="inline-flex flex-col items-end gap-0.5">
                            <span className="px-2.5 py-0.5 rounded-md font-extrabold bg-gradient-to-r from-amber-500/90 to-yellow-400/90 text-slate-950 border border-yellow-200 shadow">
                              🔥 적자→흑자 +{item.qoq_roe_diff}%p ⏫
                            </span>
                            <span className="text-[10px] text-amber-300 font-sans font-bold">
                              턴어라운드 ({item.prev_q_roe}% → +{item.roe}%)
                            </span>
                          </div>
                        ) : isTurnaroundLoss ? (
                          <div className="inline-flex flex-col items-end gap-0.5">
                            <span className="px-2.5 py-0.5 rounded-md font-extrabold bg-gradient-to-r from-fuchsia-700 to-rose-700 text-white border border-fuchsia-300 shadow">
                              ⚠️ 흑자→적자 {item.qoq_roe_diff}%p ⏬
                            </span>
                            <span className="text-[10px] text-fuchsia-300 font-sans font-bold">
                              적자반전 주의 (+{item.prev_q_roe}% → {item.roe}%)
                            </span>
                          </div>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded font-bold ${roeUp
                              ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-500/40'
                              : 'bg-rose-950/60 text-rose-300 border border-rose-500/30'
                              }`}
                          >
                            {roeUp ? `+${item.qoq_roe_diff}%p ▲` : `${item.qoq_roe_diff}%p ▼`}
                          </span>
                        )}
                      </td>

                      <td className="p-2.5 text-right">
                        <div className="font-extrabold text-sky-300 text-sm">{item.pbr}배</div>
                        <div className="text-[10px] text-gray-400">
                          전분기 {item.prev_q_pbr}배 → 현재 {item.pbr}배
                        </div>
                      </td>

                      <td className="p-2.5 text-right">
                        <div className={`font-bold ${Number(item.foreign_intensity_20d_pct ?? 0) > 0 ? 'text-emerald-300' : Number(item.foreign_intensity_20d_pct ?? 0) < 0 ? 'text-rose-400' : 'text-gray-400'}`}>
                          20D {Number(item.foreign_intensity_20d_pct ?? 0) >= 0 ? '+' : ''}{Number(item.foreign_intensity_20d_pct ?? 0).toFixed(2)}%
                          <span className="text-[10px] text-gray-400 ml-1">({Number(item.foreign_net_20d_eok ?? 0) >= 0 ? '+' : ''}{Number(item.foreign_net_20d_eok ?? 0).toFixed(0)}억)</span>
                        </div>
                        <div className={`text-[10px] font-bold ${Number(item.foreign_intensity_5d_pct ?? 0) > 0 ? 'text-cyan-300' : Number(item.foreign_intensity_5d_pct ?? 0) < 0 ? 'text-rose-400' : 'text-gray-500'}`}>
                          5D {Number(item.foreign_intensity_5d_pct ?? 0) >= 0 ? '+' : ''}{Number(item.foreign_intensity_5d_pct ?? 0).toFixed(2)}%
                          <span className="text-gray-400 ml-1">({Number(item.foreign_net_5d_eok ?? 0) >= 0 ? '+' : ''}{Number(item.foreign_net_5d_eok ?? 0).toFixed(0)}억)</span>
                        </div>
                      </td>

                      <td className="p-2.5 text-right">
                        <div className="font-bold text-purple-300">
                          {item.per > 0 ? `${item.per}배` : '-'}
                        </div>
                        {item.div_yield > 0 && (
                          <div className="text-[10px] text-gray-400">배당 {item.div_yield}%</div>
                        )}
                      </td>

                      <td className="p-2.5 text-right">
                        <div className={`font-extrabold text-sm ${Number(item.foreign_intensity_change_pct ?? 0) > 0 ? 'text-emerald-300' : Number(item.foreign_intensity_change_pct ?? 0) < 0 ? 'text-rose-400' : 'text-gray-400'}`}>
                          {Number(item.foreign_intensity_change_pct ?? 0) >= 0 ? '+' : ''}{Number(item.foreign_intensity_change_pct ?? 0).toFixed(2)}%p
                        </div>
                        <div className="text-[10px] text-gray-400">
                          보유 {Number(item.foreign_hold_ratio ?? 0).toFixed(1)}% ({Number(item.foreign_hold_diff_20d ?? 0) >= 0 ? '+' : ''}{Number(item.foreign_hold_diff_20d ?? 0).toFixed(2)}%p)
                        </div>
                      </td>

                      <td className="p-2.5 text-right" title={item.target_quant_note || '목표가 상승여력 · 30일 수정모멘텀 · 분산도 통합 점수'}>
                        {Number(item.target_price || 0) > 0 ? (
                          <>
                            <div className={`font-extrabold text-sm ${Number(item.target_upside_pct ?? 0) >= 20 ? 'text-cyan-300' : Number(item.target_upside_pct ?? 0) >= 0 ? 'text-emerald-300' : 'text-rose-400'}`}>
                              {Number(item.target_upside_pct ?? 0) >= 0 ? '+' : ''}{Number(item.target_upside_pct ?? 0).toFixed(1)}%
                              {item.target_quant_score !== undefined && (
                                <span className="ml-1 text-[10px] px-1 py-0.2 rounded bg-cyan-950/70 border border-cyan-600/40 text-cyan-200 font-mono">
                                  {Number(item.target_quant_score).toFixed(0)}점
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-gray-400">
                              {Number(item.target_price).toLocaleString()}원{' '}
                              <span className={item.target_price_source === 'CONSENSUS' ? 'text-cyan-400 font-bold' : 'text-gray-500'}>
                                ({item.target_price_source === 'CONSENSUS' ? '컨센' : '내재'})
                              </span>
                            </div>
                            {(item.target_revision_ratio_30d !== null && item.target_revision_ratio_30d !== undefined) ||
                            (item.target_dispersion_spread_pct !== null && item.target_dispersion_spread_pct !== undefined) ? (
                              <div className="text-[9px] font-mono mt-0.5 space-x-1">
                                {item.target_revision_ratio_30d !== null && item.target_revision_ratio_30d !== undefined && (
                                  <span
                                    className={
                                      Number(item.target_revision_ratio_30d) > 0
                                        ? 'text-rose-300 font-bold'
                                        : Number(item.target_revision_ratio_30d) < 0
                                        ? 'text-sky-300 font-bold'
                                        : 'text-gray-400'
                                    }
                                  >
                                    {item.target_rev_window_days || 30}D수정 {Number(item.target_revision_ratio_30d) > 0 ? '+' : ''}
                                    {Number(item.target_revision_ratio_30d).toFixed(0)}%
                                  </span>
                                )}
                                {item.target_dispersion_spread_pct !== null && item.target_dispersion_spread_pct !== undefined && (
                                  <span
                                    className={
                                      item.target_dispersion_stage === 'EXTREME_SPREAD'
                                        ? 'text-amber-300 font-bold'
                                        : 'text-gray-400'
                                    }
                                  >
                                    · 분산 {Number(item.target_dispersion_ratio || 1).toFixed(1)}x
                                  </span>
                                )}
                              </div>
                            ) : null}
                          </>
                        ) : (
                          <span className="text-gray-500">-</span>
                        )}
                      </td>

                      <td
                        className="p-2.5 text-right"
                        title={item.catalyst_summary || item.catalyst_themes || '뉴스·리포트 중립(50)'}
                      >
                        {(() => {
                          const ms = Number(item.news_momentum_score ?? 50);
                          const badgeCls =
                            ms >= 70
                              ? 'text-rose-300 bg-rose-950/60 border-rose-500/50'
                              : ms >= 58
                                ? 'text-amber-300 bg-amber-950/50 border-amber-500/40'
                                : ms <= 42
                                  ? 'text-sky-300 bg-sky-950/60 border-sky-500/50'
                                  : 'text-gray-400 bg-gray-900 border-gray-700';
                          return (
                            <>
                              <span className={`inline-block px-1.5 py-0.5 rounded border font-mono font-extrabold text-xs ${badgeCls}`}>
                                {ms.toFixed(1)}
                              </span>
                              <div className="text-[10px] text-gray-400 max-w-[115px] truncate ml-auto mt-0.5 font-sans">
                                {item.catalyst_themes || (ms > 52 ? '촉매 감지' : ms < 48 ? '역풍 주의' : '중립')}
                              </div>
                            </>
                          );
                        })()}
                      </td>

                      <td className="p-2.5 text-right">
                        <div className={`font-bold ${qPriceG >= 0 ? 'text-emerald-400' : 'text-sky-400'}`}>
                          60D {qPriceG >= 0 ? `+${qPriceG}%` : `${qPriceG}%`}
                        </div>
                        <div className={`text-[10px] ${p20G >= 0 ? 'text-emerald-300/80' : 'text-sky-300/80'}`}>
                          20D {p20G >= 0 ? `+${p20G}%` : `${p20G}%`}
                        </div>
                      </td>

                      <td className="p-2.5 font-sans">
                        <div className="flex flex-wrap gap-1">
                          {(item.selection_tags || []).map((tag: string, tIdx: number) => (
                            <span
                              key={tIdx}
                              className="px-2 py-0.5 text-[10px] rounded font-bold bg-gray-800/90 text-emerald-300 border border-emerald-500/30"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* 📄 하단 10개 단위 페이지네이션 바 (1페이지 · 2페이지 · 3페이지 ...) */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-gray-950/90 border border-gray-800 rounded-xl px-3.5 py-2.5 text-xs">
            <div className="text-gray-400 font-mono">
              표시 중:{' '}
              <strong className="text-white">
                {rankingStartIdx + 1} ~ {Math.min(rankingStartIdx + RANKING_PAGE_SIZE, totalRankingItems)}위
              </strong>{' '}
              (총 <strong className="text-emerald-300">{totalRankingItems}</strong>종목 ·{' '}
              <strong className="text-amber-300">{safeRankingPage}</strong> / {totalRankingPages} 페이지)
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={safeRankingPage <= 1}
                onClick={() => setRankingPage(1)}
                className="px-2 py-1 rounded-md bg-gray-900 hover:bg-gray-800 disabled:opacity-40 border border-gray-700 text-gray-200 font-bold text-[11px] cursor-pointer"
              >
                ⏮ 처음
              </button>
              <button
                type="button"
                disabled={safeRankingPage <= 1}
                onClick={() => setRankingPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded-md bg-gray-900 hover:bg-gray-800 disabled:opacity-40 border border-gray-700 text-gray-200 font-bold text-[11px] cursor-pointer"
              >
                ◀ 이전
              </button>
              {buildPageNumbers(safeRankingPage, totalRankingPages).map((pg, pIdx) =>
                pg === '...' ? (
                  <span key={`bot-dots-${pIdx}`} className="px-1.5 text-gray-500 font-mono">
                    …
                  </span>
                ) : (
                  <button
                    key={`bot-pg-${pg}`}
                    type="button"
                    onClick={() => setRankingPage(pg)}
                    className={`min-w-[32px] px-2.5 py-1 rounded-md font-mono font-extrabold text-xs border cursor-pointer transition ${
                      safeRankingPage === pg
                        ? 'bg-amber-500 text-slate-950 border-yellow-200 shadow-md'
                        : 'bg-gray-900 text-gray-300 border-gray-700 hover:bg-gray-800'
                    }`}
                  >
                    {pg}페이지
                  </button>
                )
              )}
              <button
                type="button"
                disabled={safeRankingPage >= totalRankingPages}
                onClick={() => setRankingPage((p) => Math.min(totalRankingPages, p + 1))}
                className="px-2.5 py-1 rounded-md bg-gray-900 hover:bg-gray-800 disabled:opacity-40 border border-gray-700 text-gray-200 font-bold text-[11px] cursor-pointer"
              >
                다음 ▶
              </button>
              <button
                type="button"
                disabled={safeRankingPage >= totalRankingPages}
                onClick={() => setRankingPage(totalRankingPages)}
                className="px-2 py-1 rounded-md bg-gray-900 hover:bg-gray-800 disabled:opacity-40 border border-gray-700 text-gray-200 font-bold text-[11px] cursor-pointer"
              >
                끝 ⏭
              </button>
            </div>
          </div>
          </div>
        ) : (
          <div className="text-center py-16 text-gray-400 text-sm space-y-2">
            {loading ? (
              <div className="animate-pulse">
                ⏳ 전 상장사(2,577개) ROE · PBR · PER 데이터베이스에서 조건에 맞는 종목을 탐색 중입니다...
              </div>
            ) : (
              <div>
                현재 설정된 조건을 만족하는 종목이 없습니다. 상단 <strong>[원클릭 ROE/PBR 전략 프리셋]</strong>을 클릭하거나 PBR/ROE 범위를 조금 넓혀보세요.
              </div>
            )}
          </div>
        )}
      </div>

      {/* 📘 멀티팩터 투자순위 가중치·산출식 상세 매뉴얼 모달 */}
      {showScoringManualModal && (() => {
        const wSum = Math.max(
          1,
          scoreWeights.divergence +
            scoreWeights.roe +
            scoreWeights.target +
            scoreWeights.pbr +
            scoreWeights.foreign +
            scoreWeights.momentum +
            scoreWeights.mcap +
            scoreWeights.macro
        );
        const effPct = (val: number) => `${((val / wSum) * 100).toFixed(1)}%`;
        return (
          <div
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setShowScoringManualModal(false)}
          >
            <div
              className="bg-[#0d1117] border border-amber-500/60 rounded-2xl shadow-2xl max-w-4xl w-full max-h-[88vh] overflow-y-auto p-5 sm:p-6 space-y-5 text-xs text-gray-200"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 border-b border-gray-800 pb-3">
                <div>
                  <h3 className="text-lg sm:text-xl font-extrabold text-amber-300 flex items-center gap-2">
                    <span>📘</span>
                    <span>멀티팩터 투자순위 스코어링 가중치 매뉴얼</span>
                  </h3>
                  <p className="text-[11px] text-gray-400 mt-1">
                    종목필터링 하단 리스트의 투자순위(#1, #2, ...)와 종합점수(100점 만점)를 산출하는 8대 팩터 가중치·수식·등급 기준입니다.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowScoringManualModal(false)}
                  className="px-3 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 font-bold text-xs cursor-pointer"
                >
                  ✕ 닫기
                </button>
              </div>

              {/* 1. 종합 점수 공식 & 등급 기준 */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-gray-900/90 border border-indigo-500/40 rounded-xl p-3.5 space-y-1.5">
                  <div className="font-extrabold text-indigo-300">📐 종합 투자점수 공식 (자동 정규화 100점 만점)</div>
                  <div className="font-mono text-[11px] bg-black/50 p-2 rounded border border-gray-800 text-amber-200">
                    종합점수 = Σ (팩터별 점수[0~100] × 팩터 가중치) ÷ 가중치 총합({wSum}%)
                  </div>
                  <p className="text-[11px] text-gray-400 leading-relaxed">
                    슬라이더로 개별 팩터 비중을 자유롭게 늘리거나 줄여도 분모(총합)로 자동 정규화되어 항상 0~100점 기준으로 순위가 즉시 재정렬됩니다. 동점 시 목표가 상승여력 → ΔROE 순으로 우선 배치합니다.
                  </p>
                </div>
                <div className="bg-gray-900/90 border border-emerald-500/40 rounded-xl p-3.5 space-y-2">
                  <div className="font-extrabold text-emerald-300">🏅 종합 점수 등급 기준</div>
                  <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px]">
                    <div className="bg-amber-500/15 border border-amber-400/50 rounded px-2 py-1 text-amber-300 font-extrabold">S 등급: 80점 ↑</div>
                    <div className="bg-emerald-500/15 border border-emerald-400/50 rounded px-2 py-1 text-emerald-300 font-extrabold">A+ 등급: 72점 ↑</div>
                    <div className="bg-cyan-500/15 border border-cyan-400/50 rounded px-2 py-1 text-cyan-300 font-extrabold">A 등급: 65점 ↑</div>
                    <div className="bg-gray-800 border border-gray-700 rounded px-2 py-1 text-gray-200">B+ 등급: 55점 ↑</div>
                    <div className="bg-gray-800 border border-gray-700 rounded px-2 py-1 text-gray-300">B 등급: 45점 ↑</div>
                    <div className="bg-gray-900 border border-gray-800 rounded px-2 py-1 text-gray-500">C 등급: 45점 미만</div>
                  </div>
                </div>
              </div>

              {/* 2. 8대 팩터별 가중치 & 구체적 산출 수식표 */}
              <div className="space-y-2">
                <div className="font-extrabold text-white text-sm">📊 8대 멀티팩터별 가중치 및 세부 점수 산출 기준</div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse border border-gray-800 text-[11px]">
                    <thead>
                      <tr className="bg-gray-900 text-gray-300">
                        <th className="p-2 border border-gray-800 w-36">팩터명</th>
                        <th className="p-2 border border-gray-800 text-center w-20">기본 비중</th>
                        <th className="p-2 border border-gray-800 text-center w-24">현재 적용</th>
                        <th className="p-2 border border-gray-800">세부 점수(0~100점) 산출 수식 및 우선순위 로직</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-800">
                      <tr className="bg-amber-950/20">
                        <td className="p-2 border border-gray-800 font-extrabold text-amber-300">① 실적-주가 괴리 알파</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-bold">26%</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-extrabold text-amber-200">{scoreWeights.divergence}% ({effPct(scoreWeights.divergence)})</td>
                        <td className="p-2 border border-gray-800 space-y-1 leading-relaxed">
                          <div><strong className="text-amber-300">🥇 1순위 (ROE↑ · 주가↓ 저평가, 80~100점)</strong>: ΔROE &gt; +0.2%p &amp; ROE &gt; 0 &amp; 60일 주가 하락(&lt;0%) → <span className="font-mono text-gray-300">80 + min(10, |낙폭|×0.35) + min(10, ΔROE×1.4)</span></div>
                          <div><strong className="text-emerald-300">🥈 2순위 (주가↑ · 이익증가 더 큼, 68~88점)</strong>: 주가 상승(≥0%)이나 ROE 상대증가율 &gt; 주가상승률×1.15 또는 (ΔROE×4.5 &gt; 주가상승률 &amp; PBR≤2.2) → <span className="font-mono text-gray-300">68 + min(20, 초과성장×0.25 + ΔROE×1.2)</span></div>
                          <div className="text-gray-400">• 일반 ROE 개선(50~65점) · 고ROE 주가조정(52~68점) · ROE 하락+주가급등(0~35점)</div>
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2 border border-gray-800 font-extrabold text-emerald-300">② ROE 수준 &amp; ΔROE</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-bold">18%</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-extrabold text-emerald-200">{scoreWeights.roe}% ({effPct(scoreWeights.roe)})</td>
                        <td className="p-2 border border-gray-800 leading-relaxed">
                          • 현재 확정 TTM ROE 절대수준(<span className="font-mono">0~28% → 최대 60점</span>) + 전분기비 ΔROE(<span className="font-mono">-4%p~+8%p → 최대 40점</span>)<br />
                          • <strong className="text-amber-300">적자→흑자 턴어라운드 +12점 가점</strong> / 흑자→적자 반전 -15점 감점
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2 border border-gray-800 font-extrabold text-cyan-300">③ 목표가 대비 잠재력</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-bold">16%</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-extrabold text-cyan-200">{scoreWeights.target}% ({effPct(scoreWeights.target)})</td>
                        <td className="p-2 border border-gray-800 leading-relaxed">
                          • <strong>증권사 컨센서스 보유 종목</strong>: <span className="font-mono">((상승여력 + 15%) ÷ 115%) × 92 + 8점(신뢰도 가점)</span><br />
                          • <strong>컨센서스 미보유 중소형주</strong>: <span className="font-mono">RIM 내재적정가 = BPS × clamp(ROE ÷ 9.5%, 0.4~3.5)</span> 기준 보수적 80점 스케일 반영
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2 border border-gray-800 font-extrabold text-sky-300">④ PBR 저평가</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-bold">14%</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-extrabold text-sky-200">{scoreWeights.pbr}% ({effPct(scoreWeights.pbr)})</td>
                        <td className="p-2 border border-gray-800 leading-relaxed">
                          • 구간별 점수: <span className="font-mono">PBR≤0.5배(95점) · 0.5~1.2배(72~95점) · 1.2~2.5배(45~72점) · 2.5~5.0배(20~45점) · 5배초과(5~20점)</span><br />
                          • <span className="font-mono">ROE ÷ PBR ≥ 12</span> 고효율 종목 최대 <strong>+10점</strong> 추가 보정
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2 border border-gray-800 font-extrabold text-rose-300">⑤ 외국인 순매수 강도</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-bold">12%</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-extrabold text-rose-200">{scoreWeights.foreign}% ({effPct(scoreWeights.foreign)})</td>
                        <td className="p-2 border border-gray-800 leading-relaxed">
                          • 시총 대비 20일 누적 강도(<strong>40%</strong>) + 5일 누적 강도(<strong>35%</strong>) + 5일 강도 가속도(<strong>25%</strong>)<br />
                          • 20일(&gt;+0.05%) · 5일(&gt;+0.02%) <strong>동시 순매집 종목 +10점 보너스</strong>
                        </td>
                      </tr>
                      <tr className="bg-orange-950/20">
                        <td className="p-2 border border-gray-800 font-extrabold text-orange-300">⑥ 뉴스·리포트·밸류체인 모멘텀</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-bold">12%</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-extrabold text-orange-200">{scoreWeights.momentum}% ({effPct(scoreWeights.momentum)})</td>
                        <td className="p-2 border border-gray-800 leading-relaxed">
                          • <strong>OpenDART 대형계약·M&A 공시 + 증권사 리포트 + 스팟뉴스</strong>를 확정성(체결 1.0x / MOU 0.78x / 가능성 0.58x)·시간감쇠·방향성(+수혜/-역풍)으로 산출 (0~100점, 중립 50점)<br />
                          • 16대 밸류체인(K-방산·반도체·전력·원전·조선·로봇·전고체·양자내성암호·냉각·유가·K-푸드·K-뷰티·K-POP·K-약국 등) 대표주 이벤트 발생 시 1·2차 부품/소재주 전파 및 유가급등 역풍(항공·화학) 감점 자동 반영
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2 border border-gray-800 font-extrabold text-yellow-300">⑦ 시가총액 규모</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-bold">6%</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-extrabold text-yellow-200">{scoreWeights.mcap}% ({effPct(scoreWeights.mcap)})</td>
                        <td className="p-2 border border-gray-800 leading-relaxed">
                          • <strong>대형주 우대(기본)</strong>: 대형(≥1조) 90점 / 중형(2천억~1조) 76점 / 소형(&lt;2천억) 58점<br />
                          • <strong>균등</strong>: 전규모 75점 · <strong>중소형 탄력</strong>: 소형 88점 / 중형 84점 / 대형 60점
                        </td>
                      </tr>
                      <tr>
                        <td className="p-2 border border-gray-800 font-extrabold text-purple-300">⑧ 경기민감 / 경기둔감</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-bold">6%</td>
                        <td className="p-2 border border-gray-800 text-center font-mono font-extrabold text-purple-200">{scoreWeights.macro}% ({effPct(scoreWeights.macro)})</td>
                        <td className="p-2 border border-gray-800 leading-relaxed">
                          • <strong>균형(기본)</strong>: 전 업종 75점 (중립)<br />
                          • <strong>경기민감 우대</strong>: 민감 96점 / 구조성장 74점 / 둔감 52점 · <strong>경기둔감 우대</strong>: 둔감 96점 / 성장 68점 / 민감 50점
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 3. 경기민감 / 경기둔감 / 구조성장 업종 분류표 */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <div className="bg-rose-950/25 border border-rose-500/40 rounded-xl p-3 space-y-1">
                  <div className="font-extrabold text-rose-300">🔥 경기민감 업종 (16개)</div>
                  <div className="text-[11px] text-gray-300 leading-relaxed">
                    반도체, 전기·전자, 철강금속, 화학, 조선, 기계, 건설업, 자동차, 자동차부품, 운수·운송, 에너지, 디스플레이, 금융, 레저·엔터, 종이·포장, 휴대폰
                  </div>
                </div>
                <div className="bg-emerald-950/25 border border-emerald-500/40 rounded-xl p-3 space-y-1">
                  <div className="font-extrabold text-emerald-300">🛡️ 경기둔감(방어) 업종 (8개)</div>
                  <div className="text-[11px] text-gray-300 leading-relaxed">
                    식음료, 생활용품, 통신, 제약, 유통, 섬유·패션, 서비스, 미디어·교육
                  </div>
                </div>
                <div className="bg-indigo-950/25 border border-indigo-500/40 rounded-xl p-3 space-y-1">
                  <div className="font-extrabold text-indigo-300">🚀 구조성장 업종 (6개)</div>
                  <div className="text-[11px] text-gray-300 leading-relaxed">
                    바이오, 의료장비, IT, IT소프트웨어, 게임, 기타
                  </div>
                </div>
              </div>

              {/* 4. 4대 원클릭 전략 프리셋 가중치 비교표 */}
              <div className="space-y-1.5">
                <div className="font-extrabold text-white text-sm">⚡ 4대 원클릭 스코어링 프리셋 가중치 비교</div>
                <div className="overflow-x-auto">
                  <table className="w-full text-center border-collapse border border-gray-800 text-[11px] font-mono">
                    <thead>
                      <tr className="bg-gray-900 text-gray-300 font-sans">
                        <th className="p-2 border border-gray-800 text-left">프리셋명</th>
                        <th className="p-2 border border-gray-800">괴리알파</th>
                        <th className="p-2 border border-gray-800">ROE·ΔROE</th>
                        <th className="p-2 border border-gray-800">목표가</th>
                        <th className="p-2 border border-gray-800">PBR</th>
                        <th className="p-2 border border-gray-800">외국인</th>
                        <th className="p-2 border border-gray-800">시총</th>
                        <th className="p-2 border border-gray-800">경기</th>
                        <th className="p-2 border border-gray-800 font-sans">매크로 모드</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="p-2 border border-gray-800 text-left font-sans font-bold text-amber-300">🏆 기본 1·2순위 알파</td>
                        <td className="p-2 border border-gray-800 font-bold text-amber-200">26%</td>
                        <td className="p-2 border border-gray-800">18%</td>
                        <td className="p-2 border border-gray-800">16%</td>
                        <td className="p-2 border border-gray-800">14%</td>
                        <td className="p-2 border border-gray-800">14%</td>
                        <td className="p-2 border border-gray-800">6%</td>
                        <td className="p-2 border border-gray-800">6%</td>
                        <td className="p-2 border border-gray-800 font-sans">균형</td>
                      </tr>
                      <tr>
                        <td className="p-2 border border-gray-800 text-left font-sans font-bold text-rose-300">🔥 경기민감 반등 집중</td>
                        <td className="p-2 border border-gray-800 font-bold text-amber-200">28%</td>
                        <td className="p-2 border border-gray-800">14%</td>
                        <td className="p-2 border border-gray-800">18%</td>
                        <td className="p-2 border border-gray-800">10%</td>
                        <td className="p-2 border border-gray-800">14%</td>
                        <td className="p-2 border border-gray-800">4%</td>
                        <td className="p-2 border border-gray-800 font-bold text-rose-300">12%</td>
                        <td className="p-2 border border-gray-800 font-sans text-rose-300">경기민감 우대</td>
                      </tr>
                      <tr>
                        <td className="p-2 border border-gray-800 text-left font-sans font-bold text-emerald-300">🛡️ 경기둔감 방어·저평가</td>
                        <td className="p-2 border border-gray-800">20%</td>
                        <td className="p-2 border border-gray-800 font-bold text-emerald-200">20%</td>
                        <td className="p-2 border border-gray-800">12%</td>
                        <td className="p-2 border border-gray-800 font-bold text-sky-200">20%</td>
                        <td className="p-2 border border-gray-800">10%</td>
                        <td className="p-2 border border-gray-800">6%</td>
                        <td className="p-2 border border-gray-800 font-bold text-emerald-300">12%</td>
                        <td className="p-2 border border-gray-800 font-sans text-emerald-300">경기둔감 우대</td>
                      </tr>
                      <tr>
                        <td className="p-2 border border-gray-800 text-left font-sans font-bold text-cyan-300">🎯 목표가 잠재력 + 외국인</td>
                        <td className="p-2 border border-gray-800">20%</td>
                        <td className="p-2 border border-gray-800">12%</td>
                        <td className="p-2 border border-gray-800 font-bold text-cyan-200">26%</td>
                        <td className="p-2 border border-gray-800">10%</td>
                        <td className="p-2 border border-gray-800 font-bold text-rose-200">22%</td>
                        <td className="p-2 border border-gray-800">5%</td>
                        <td className="p-2 border border-gray-800">5%</td>
                        <td className="p-2 border border-gray-800 font-sans">균형</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
