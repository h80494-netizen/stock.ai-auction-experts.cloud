import React, { useState, useEffect, useMemo } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceArea
} from 'recharts';
import ETFDualTrackRecordPanel from './ETFDualTrackRecordPanel';

// ETF 색상 매핑
const ETF_COLORS: Record<string, string> = {
  EWY: "#3b82f6", // blue
  EWJ: "#ef4444", // red
  SPY: "#10b981", // green
  QQQ: "#8b5cf6", // purple
  FXI: "#f97316", // orange
  INDA: "#facc15", // yellow
  EWZ: "#14b8a6", // teal
  EWA: "#6366f1", // indigo
  EZU: "#ec4899", // pink
  USO: "#78350f", // brown
  GLD: "#eab308", // gold
  CASH: "#9ca3af", // gray
};

export default function ETFStrategyView({
  etfWeights,
  setEtfWeights,
  userId,
  isAdmin,
  userName,
  onOpenAccountModal,
}: {
  etfWeights?: any;
  setEtfWeights?: any;
  userId?: string;
  isAdmin?: boolean;
  userName?: string;
  onOpenAccountModal?: () => void;
}) {
  const effectiveUserId = useMemo(() => {
    if (userId && userId.trim()) return userId.trim();
    if (typeof window !== 'undefined') {
      const savedUid = sessionStorage.getItem('stock_terminal_user_id');
      if (savedUid && savedUid.trim()) return savedUid.trim();
      const savedAdmin = sessionStorage.getItem('stock_terminal_is_admin') === 'true';
      return savedAdmin ? 'admin' : 'guest';
    }
    return 'admin';
  }, [userId]);

  const effectiveIsAdmin = useMemo(() => {
    if (typeof isAdmin === 'boolean') return isAdmin;
    if (typeof window !== 'undefined') {
      return sessionStorage.getItem('stock_terminal_is_admin') === 'true';
    }
    return effectiveUserId === 'admin';
  }, [isAdmin, effectiveUserId]);

  const [data, setData] = useState<any[]>([]);
  const [simData, setSimData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState<string>('YTD(26.01~)');
  const [criteria, setCriteria] = useState<string>('sharpe');
  const [topN, setTopN] = useState<number>(1);
  
  // Use props if available, otherwise fallback to local state (for standalone usage if any)
  const [localWeights, setLocalWeights] = useState({ w1: -0.35, w5: 0.3, w20: 0.6 });
  const [holdMode, setHoldMode] = useState<'NONE' | 'MA5_GT_MA20' | 'MA5_GT_MA20_SLOPE_POS'>(() => {
    if (typeof window !== 'undefined') {
      const m = localStorage.getItem('etf_main_hold_mode');
      if (m === 'NONE' || m === 'MA5_GT_MA20' || m === 'MA5_GT_MA20_SLOPE_POS') return m;
    }
    return 'MA5_GT_MA20_SLOPE_POS';
  });
  const [activeModelConfig, setActiveModelConfig] = useState<any>(null);
  const [modelHealth, setModelHealth] = useState<any>(null);
  const [autoSwitchOnAlert, setAutoSwitchOnAlert] = useState<boolean>(false);
  const [switchingRecommended, setSwitchingRecommended] = useState<boolean>(false);
  const [dualTrackRefreshTick, setDualTrackRefreshTick] = useState<number>(0);
  
  const [showModelSwap, setShowModelSwap] = useState(false);
  const [modelsList, setModelsList] = useState<any[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [selectedSwapModel, setSelectedSwapModel] = useState<any>(null);
  const [previousModel, setPreviousModel] = useState<any>(null);
  const [swapHistory, setSwapHistory] = useState<any[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // 회원별 개별 증권사 계좌 & 미국장 마감 10분 전(15:50 ET) 예약 자동매매 상태 (디폴트 주문금액: 5,000만 원 한도 내 ETF 가격별 수량 산출)
  const [kisAccount, setKisAccount] = useState<any>(null);
  const [kisBrokerCode, setKisBrokerCode] = useState<string>('KIS');
  const [kisMode, setKisMode] = useState<string>('PAPER');
  const [kisCano, setKisCano] = useState<string>(effectiveUserId === 'admin' ? '44790516' : '');
  const [kisPrdt, setKisPrdt] = useState<string>('01');
  const [kisOrderBudgetKrw, setKisOrderBudgetKrw] = useState<number>(50000000);
  const [kisOrderQty, setKisOrderQty] = useState<number>(100);
  const [kisOrdDvsn, setKisOrdDvsn] = useState<string>('33');
  const [kisAutoTrade, setKisAutoTrade] = useState<boolean>(effectiveUserId === 'admin');
  const [kisLoading, setKisLoading] = useState<boolean>(false);
  const [priceRefreshing, setPriceRefreshing] = useState<boolean>(false);
  const [cashThreshold, setCashThreshold] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('etf_cash_threshold_annual');
      if (saved !== null && !isNaN(Number(saved))) return Number(saved);
    }
    return 10;
  });
  const [cashThresholdInput, setCashThresholdInput] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('etf_cash_threshold_annual');
      if (saved !== null && !isNaN(Number(saved))) return String(Number(saved));
    }
    return '10';
  });
  const [trendHoldEnabled, setTrendHoldEnabled] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('etf_trend_hold_enabled');
      if (saved !== null) return saved === 'true';
    }
    return true;
  });

  // 🩺 시세 무결성 진단 & 원클릭 응급처치 센터 상태
  const [etfHealth, setEtfHealth] = useState<any>(null);
  const [repairingEtf, setRepairingEtf] = useState<boolean>(false);
  const [showEmergencyManualModal, setShowEmergencyManualModal] = useState<boolean>(false);

  const fetchEtfHealth = async () => {
    try {
      const res = await fetch('/api/etf/emergency/health', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json?.success && json.data) {
          setEtfHealth(json.data);
          return json.data;
        }
      }
    } catch {
      // ignore
    }
    return null;
  };

  const fetchActiveModelHealth = async (syncWeights: boolean = false) => {
    try {
      const res = await fetch(
        `/api/etf/active-model?criteria=${criteria}&top_n=${topN}&cash_threshold=${cashThreshold}&include_health=true&t=${Date.now()}`,
        { cache: 'no-store' }
      );
      if (res.ok) {
        const json = await res.json();
        const hd = json?.data;
        if (hd) {
          setModelHealth(hd);
          if (hd.active_model) {
            setActiveModelConfig(hd.active_model);
            setAutoSwitchOnAlert(Boolean(hd.active_model.auto_switch_on_alert ?? false));
            if (hd.active_model.hold_mode) {
              const hm = hd.active_model.hold_mode as 'NONE' | 'MA5_GT_MA20' | 'MA5_GT_MA20_SLOPE_POS';
              setHoldMode(hm);
              setTrendHoldEnabled(hm !== 'NONE');
            }
            if (syncWeights && hd.active_model.weights) {
              updateWeights({
                w1: Number(hd.active_model.weights.w1),
                w5: Number(hd.active_model.weights.w5),
                w20: Number(hd.active_model.weights.w20),
              });
            }
          }
        }
      }
    } catch (e) {
      console.error('Active model health fetch error:', e);
    }
  };

  useEffect(() => {
    fetchEtfHealth();
    fetchActiveModelHealth(true);
  }, []);

  const handleEmergencyRepair = async (forceAll: boolean = false) => {
    setRepairingEtf(true);
    try {
      const res = await fetch('/api/etf/emergency/repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force_all: forceAll }),
      });
      const json = await res.json();
      if (json?.health_after) {
        setEtfHealth(json.health_after);
      }
      // 전략 랭킹 · 시뮬레이션 · KIS 자동주문 계좌 상태 일괄 즉시 재조회
      const w1 = Math.abs(activeWeights.w1) > 1 ? activeWeights.w1 / 100 : activeWeights.w1;
      const w5 = Math.abs(activeWeights.w5) > 1 ? activeWeights.w5 / 100 : activeWeights.w5;
      const w20 = Math.abs(activeWeights.w20) > 1 ? activeWeights.w20 / 100 : activeWeights.w20;
      const q = `?criteria=${criteria}&top_n=${topN}&w1=${w1}&w5=${w5}&w20=${w20}&cash_threshold=${encodeURIComponent(cashThreshold)}&trend_hold_enabled=${holdMode !== 'NONE' ? 'true' : 'false'}&hold_mode=${holdMode}`;
      const [sRes, simRes] = await Promise.all([
        fetch(`/api/etf/strategy${q}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/etf/simulation${q}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)),
      ]);
      if (Array.isArray(sRes) && sRes.length > 0) setData(sRes);
      if (simRes && Array.isArray(simRes.dates)) setSimData(simRes);
      await fetchKisEtfAccount(false);

      const repairedList: string[] = json?.repaired_tickers || [];
      const remainList: string[] = json?.remaining_issues || [];
      setToastMessage(
        remainList.length > 0
          ? `⚠️ 응급복구 후에도 이상 종목(${remainList.join(', ')})이 남아 있습니다. 자동매매 일시정지를 권장합니다.`
          : repairedList.length > 0
          ? `✅ [응급복구 완료] ${repairedList.join(', ')} 실제 2년치 시세 복구 + 캐시 초기화 + 전략·계좌 신호 재계산 완료!`
          : `✅ [시세 정상 확인] 11개 ETF 모두 무결성 정상(${json?.health_after?.healthy_count ?? 11}/11) · 최신 시세 및 신호 재동기화 완료!`
      );
      setTimeout(() => setToastMessage(null), 6000);
    } catch (e) {
      console.error('Emergency repair failed:', e);
      setToastMessage('⚠️ 응급복구 요청 중 통신 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.');
      setTimeout(() => setToastMessage(null), 5000);
    } finally {
      setRepairingEtf(false);
    }
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('etf_cash_threshold_annual', String(cashThreshold));
    }
  }, [cashThreshold]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('etf_trend_hold_enabled', String(trendHoldEnabled));
      localStorage.setItem('etf_main_hold_mode', holdMode);
    }
  }, [trendHoldEnabled, holdMode]);

  const activeWeights = etfWeights || localWeights;
  const updateWeights = setEtfWeights || setLocalWeights;

  const usdKrwRate = Number(
    kisAccount?.signal?.usd_krw_rate || kisAccount?.config?.usd_krw_rate || 1400
  );

  // 선택된 ETF 개수(activeCount)와 총 주문 한도 금액(kisOrderBudgetKrw, 디폴트 5천만원)을 넘지 않도록 각 ETF 가격으로 나눈 수량 계산 (연 cashThreshold% 이하 시 CASH)
  const activeTargetItems = useMemo(() => {
    return data.slice(0, topN).filter((it: any) =>
      it?.is_selected !== undefined ? Boolean(it.is_selected) : Number(it?.final_score || 0) > 0
    );
  }, [data, topN]);

  const calcEtfOrderFromBudget = (priceUsd: number, targetCount?: number) => {
    const n = Math.max(1, targetCount ?? (activeTargetItems.length || topN || 1));
    const budget = Math.max(100000, Number(kisOrderBudgetKrw) || 50000000);
    const allocKrw = Math.floor(budget / n);
    const pUsd = Math.max(0.01, Number(priceUsd) || 0);
    const pKrw = pUsd * usdKrwRate;
    let qty = pKrw > 0 ? Math.max(0, Math.floor(allocKrw / pKrw)) : 0;
    let estKrw = Math.round(qty * pKrw);
    if (estKrw > allocKrw && qty > 0) {
      qty -= 1;
      estKrw = Math.round(qty * pKrw);
    }
    const estUsd = Number((qty * pUsd).toFixed(2));
    return {
      qty,
      allocKrw,
      priceKrw: Math.round(pKrw),
      estKrw,
      estUsd,
    };
  };

  const formatKrwMan = (krw: number) => {
    const v = Math.round(Number(krw) || 0);
    if (v >= 100000000 && v % 100000000 === 0) return `${(v / 100000000).toLocaleString()}억원`;
    if (v >= 10000 && v % 10000 === 0) return `${(v / 10000).toLocaleString()}만원`;
    return `${v.toLocaleString()}원`;
  };

  const fetchKisEtfAccount = async (syncConfigState: boolean = false) => {
    try {
      const ts = Date.now();
      const query = `?criteria=${criteria}&top_n=${topN}&w1=${activeWeights.w1}&w5=${activeWeights.w5}&w20=${activeWeights.w20}&user_id=${encodeURIComponent(effectiveUserId)}&order_budget_krw=${kisOrderBudgetKrw}&t=${ts}`;
      const res = await fetch(`/api/etf/kis-account${query}`, {
        cache: 'no-store',
        headers: { 'x-user-id': effectiveUserId },
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.success && json.data) {
          setKisAccount(json.data);
          if (syncConfigState && json.data.config) {
            const cfg = json.data.config;
            if (cfg.broker_code) setKisBrokerCode(cfg.broker_code);
            if (cfg.mode) setKisMode(cfg.mode);
            setKisCano(cfg.cano || '');
            setKisPrdt(cfg.acnt_prdt_cd || '01');
            if (cfg.order_budget_krw !== undefined) {
              setKisOrderBudgetKrw(Number(cfg.order_budget_krw) || 50000000);
            }
            if (cfg.order_qty !== undefined) setKisOrderQty(Number(cfg.order_qty) || 100);
            if (cfg.ord_dvsn) setKisOrdDvsn(cfg.ord_dvsn);
            if (cfg.auto_trade_enabled !== undefined) setKisAutoTrade(Boolean(cfg.auto_trade_enabled));
          }
        }
      }
    } catch (e) {
      console.error('Failed to fetch KIS ETF account:', e);
    }
  };

  const handleSaveKisEtfConfig = async (overrides?: Record<string, any>) => {
    setKisLoading(true);
    try {
      const nextBudgetKrw = Math.max(
        100000,
        Number(overrides?.order_budget_krw ?? kisOrderBudgetKrw) || 50000000
      );
      const payload = {
        user_id: effectiveUserId,
        broker_code: overrides?.broker_code ?? kisBrokerCode,
        mode: overrides?.mode ?? kisMode,
        cano: overrides?.cano ?? kisCano,
        acnt_prdt_cd: overrides?.acnt_prdt_cd ?? kisPrdt,
        order_budget_krw: nextBudgetKrw,
        order_qty: overrides?.order_qty ?? kisOrderQty,
        ord_dvsn: overrides?.ord_dvsn ?? kisOrdDvsn,
        auto_trade_enabled: overrides?.auto_trade_enabled ?? kisAutoTrade,
        criteria,
        top_n: topN,
        weights: {
          w1: Math.abs(activeWeights.w1) > 1 ? activeWeights.w1 / 100 : activeWeights.w1,
          w5: Math.abs(activeWeights.w5) > 1 ? activeWeights.w5 / 100 : activeWeights.w5,
          w20: Math.abs(activeWeights.w20) > 1 ? activeWeights.w20 / 100 : activeWeights.w20,
        },
      };
      const res = await fetch('/api/etf/kis-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': effectiveUserId,
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.success && json.data) {
          setKisAccount(json.data);
          const bName = json.data.config?.broker_name || '증권사';
          const tgtSummary = json.data.signal?.target_with_qty_display || '-';
          setToastMessage(
            `✅ [${bName} ${payload.mode === 'LIVE' ? '실전' : '모의'}계좌 설정 저장] 계좌: ${payload.cano}-${payload.acnt_prdt_cd} | 총 주문 한도: ${nextBudgetKrw.toLocaleString()}원 (${tgtSummary}) | 장마감 10분 전(15:50 ET) 예약 자동매매: ${payload.auto_trade_enabled ? 'ON' : 'OFF'}`
          );
          setTimeout(() => setToastMessage(null), 4500);
        }
      }
    } catch (e) {
      console.error('Failed to save KIS ETF config:', e);
    } finally {
      setKisLoading(false);
    }
  };

  const handleExecuteKisEtfOrder = async (
    action: 'RESERVE_US_CLOSE' | 'AUTO_ROTATE' | 'LIQUIDATE_ALL' | 'MANUAL_ORDER',
    opts?: { ticker?: string; side?: 'BUY' | 'SELL'; qty?: number; budgetKrw?: number; force?: boolean }
  ) => {
    if (effectiveUserId !== 'admin' && !kisAccount?.config?.is_connected) {
      if (onOpenAccountModal) {
        onOpenAccountModal();
      } else {
        setToastMessage('🔒 먼저 본인 증권사 계좌를 연결해 주세요.');
        setTimeout(() => setToastMessage(null), 4000);
      }
      return;
    }

    setKisLoading(true);
    try {
      const targetBudgetKrw = Math.max(
        100000,
        Number(opts?.budgetKrw ?? kisOrderBudgetKrw) || 50000000
      );
      const targetQty = opts?.qty !== undefined ? Math.max(1, Number(opts.qty)) : undefined;
      const res = await fetch('/api/etf/kis-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': effectiveUserId,
        },
        body: JSON.stringify({
          user_id: effectiveUserId,
          action,
          manual_ticker: opts?.ticker,
          manual_side: opts?.side,
          manual_qty: targetQty,
          order_qty: targetQty,
          order_budget_krw: targetBudgetKrw,
          criteria,
          top_n: topN,
          w1: activeWeights.w1,
          w5: activeWeights.w5,
          w20: activeWeights.w20,
          force_rebalance: Boolean(opts?.force),
          reason:
            action === 'RESERVE_US_CLOSE'
              ? `미국장 마감 10분 전(15:50 ET) 최종 신호 기준 [기존 ETF 매도 + 총 ${formatKrwMan(targetBudgetKrw)} 한도 내 신규 ETF 종가매수] 예약 자동주문`
              : action === 'AUTO_ROTATE'
              ? `미국장 종가체결(MOC) 총 ${formatKrwMan(targetBudgetKrw)} 한도 내 전략 추천 ETF 즉시 교체/매수`
              : action === 'LIQUIDATE_ALL'
              ? '미국장 종가체결 보유 ETF 전량 청산 (CASH 전환)'
              : `미국장 종가체결 수동 주문 (${opts?.ticker} ${targetQty || ''}주 ${opts?.side})`,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.account_status) {
          setKisAccount(json.account_status);
        } else {
          await fetchKisEtfAccount(false);
        }
        setToastMessage(`🚀 ${json?.message || '미국장 예약/종가체결 주문이 처리되었습니다.'}`);
        setTimeout(() => setToastMessage(null), 5500);
      }
    } catch (e) {
      console.error('Failed to execute KIS ETF order:', e);
    } finally {
      setKisLoading(false);
    }
  };

  const handleForceRefreshEtfPrices = async () => {
    setPriceRefreshing(true);
    try {
      await fetch('/api/etf/refresh-prices', { method: 'POST' });
      const ts = Date.now();
      const query = `?criteria=${criteria}&top_n=${topN}&w1=${activeWeights.w1}&w5=${activeWeights.w5}&w20=${activeWeights.w20}&cash_threshold=${cashThreshold}&trend_hold_enabled=${holdMode !== 'NONE'}&hold_mode=${holdMode}&force_refresh=true&t=${ts}`;
      const [stratRes, simRes] = await Promise.all([
        fetch(`/api/etf/strategy${query}`, { cache: 'no-store' }),
        fetch(`/api/etf/simulation${query}`, { cache: 'no-store' }),
      ]);
      if (stratRes.ok && simRes.ok) {
        const stratJson = await stratRes.json();
        const simJson = await simRes.json();
        if (Array.isArray(stratJson) && stratJson.length > 0) {
          setData(stratJson);
          setSimData(simJson);
        }
      }
      await fetchKisEtfAccount(false);
      setToastMessage('⚡ 11개 글로벌/미국 ETF 실시간 현재가(USD) 및 모멘텀·샤프 시그널이 최신 시세로 즉시 업데이트되었습니다!');
      setTimeout(() => setToastMessage(null), 4000);
    } catch (e) {
      console.error('Failed to refresh ETF prices:', e);
    } finally {
      setPriceRefreshing(false);
    }
  };

  const fetchSwapHistory = async () => {
    try {
      const res = await fetch(`/api/etf/swap-history?user_id=${encodeURIComponent(effectiveUserId)}`, {
        headers: { 'x-user-id': effectiveUserId },
      });
      if (res.ok) {
        const history = await res.json();
        setSwapHistory(Array.isArray(history) ? history : []);
      }
    } catch (e) {
      console.error('Failed to fetch swap history:', e);
    }
  };

  useEffect(() => {
    fetchSwapHistory();
    fetchKisEtfAccount(true);
  }, [effectiveUserId]);

  useEffect(() => {
    setModelsLoading(true);
    fetch(`/api/etf/simulation-models?criteria=${criteria}&top_n=${topN}&cash_threshold=${cashThreshold}&trend_hold_enabled=${trendHoldEnabled}`)
      .then(res => res.json())
      .then(json => {
        if (Array.isArray(json) && json.length > 0) {
          setModelsList(json);
          setSelectedSwapModel((prev: any) => {
            if (prev) {
              const found = json.find((m: any) => m.model === prev.model);
              if (found) return found;
            }
            const curW1 = Math.round(Math.abs(activeWeights.w1) > 1 ? activeWeights.w1 : activeWeights.w1 * 100);
            const curW5 = Math.round(Math.abs(activeWeights.w5) > 1 ? activeWeights.w5 : activeWeights.w5 * 100);
            const curW20 = Math.round(Math.abs(activeWeights.w20) > 1 ? activeWeights.w20 : activeWeights.w20 * 100);
            const matchedIdx = json.findIndex((m: any) => 
              Math.abs(m.weights.w1 - curW1) <= 1 &&
              Math.abs(m.weights.w5 - curW5) <= 1 &&
              Math.abs(m.weights.w20 - curW20) <= 1
            );
            if (matchedIdx !== -1 && matchedIdx + 1 < json.length) {
              return json[matchedIdx + 1];
            }
            return json.length > 1 ? json[1] : json[0];
          });
        }
      })
      .catch(err => console.error('Error fetching simulation models:', err))
      .finally(() => setModelsLoading(false));
  }, [criteria, topN, cashThreshold, trendHoldEnabled]);

  // Determine current active model matching saved activeModelConfig -> model_id -> weights + holdMode
  const currentModel = useMemo(() => {
    if (!modelsList || modelsList.length === 0) return null;
    const w1_pct = Math.round(Math.abs(activeWeights.w1) > 1 ? activeWeights.w1 : activeWeights.w1 * 100);
    const w5_pct = Math.round(Math.abs(activeWeights.w5) > 1 ? activeWeights.w5 : activeWeights.w5 * 100);
    const w20_pct = Math.round(Math.abs(activeWeights.w20) > 1 ? activeWeights.w20 : activeWeights.w20 * 100);

    // 1) 가중치 + holdMode 정확 매칭 우선
    const exactMatch = modelsList.find((m: any) =>
      m.hold_mode === holdMode &&
      Math.abs(m.weights.w1 - w1_pct) <= 1 &&
      Math.abs(m.weights.w5 - w5_pct) <= 1 &&
      Math.abs(m.weights.w20 - w20_pct) <= 1
    );
    if (exactMatch) return exactMatch;

    // 2) 서버 영구 저장 model_id / model명 매칭
    if (activeModelConfig?.model_id) {
      const byId = modelsList.find((m: any) => Number(m.model_id) === Number(activeModelConfig.model_id));
      if (byId) return byId;
    }

    // 3) 가중치만 매칭
    const byWeights = modelsList.find((m: any) =>
      Math.abs(m.weights.w1 - w1_pct) <= 1 &&
      Math.abs(m.weights.w5 - w5_pct) <= 1 &&
      Math.abs(m.weights.w20 - w20_pct) <= 1
    );
    return byWeights || modelsList[modelsList.length - 1];
  }, [modelsList, activeWeights, holdMode, activeModelConfig]);

  // Effective model comparison target (if selected in modal use selectedSwapModel, otherwise recommended next model or previousModel)
  const displaySwapTarget = useMemo(() => {
    if (selectedSwapModel && currentModel && selectedSwapModel.model !== currentModel.model) {
      return selectedSwapModel;
    }
    if (modelHealth?.recommended_next_model && modelsList.length > 0) {
      const rec = modelsList.find((m: any) => Number(m.model_id) === Number(modelHealth.recommended_next_model.model_id));
      if (rec && (!currentModel || rec.model !== currentModel.model)) return rec;
    }
    if (previousModel && currentModel && previousModel.model !== currentModel.model) return previousModel;
    if (modelsList.length > 1 && currentModel) {
      return modelsList.find((m: any) => m.model !== currentModel.model) || modelsList[0];
    }
    return null;
  }, [selectedSwapModel, previousModel, currentModel, modelsList, modelHealth]);

  const { compareChartData, comparePeriodStats } = useMemo(() => {
    const target = (selectedSwapModel && currentModel && selectedSwapModel.model !== currentModel.model)
      ? selectedSwapModel
      : displaySwapTarget;
    const defaultStats = {
      currRet: currentModel?.total_ret ?? 0,
      currSharpe: currentModel?.sharpe ?? 0,
      swapRet: target?.total_ret ?? 0,
      swapSharpe: target?.sharpe ?? 0,
      kospiRet: 0,
      kospiSharpe: 0,
      startDateLabel: '',
      endDateLabel: '',
    };
    if (!currentModel || !target || !currentModel.dates || currentModel.dates.length === 0) {
      return { compareChartData: [], comparePeriodStats: defaultStats };
    }

    const dates: string[] = currentModel.dates;
    const currStrat: number[] = currentModel.strategy || [];
    const swapStrat: number[] = target.strategy || [];
    const kospiSeries: number[] =
      (currentModel.kospi && currentModel.kospi.length === dates.length
        ? currentModel.kospi
        : simData?.kospi && simData.kospi.length === dates.length
        ? simData.kospi
        : simData?.etfs?.EWY && simData.etfs.EWY.length === dates.length
        ? simData.etfs.EWY
        : []) || [];

    // 상단 선택된 기간(period)에 맞춰 시작일 계산
    let startDate = '1900-01-01';
    const latestDateStr = dates[dates.length - 1];
    const refDate = latestDateStr ? new Date(latestDateStr + 'T00:00:00') : new Date();

    if (period === 'YTD(26.01~)') {
      startDate = '2026-01-02';
    } else if (period === '3개월') {
      const d = new Date(refDate);
      d.setMonth(d.getMonth() - 3);
      startDate = d.toISOString().split('T')[0];
    } else if (period === '6개월') {
      const d = new Date(refDate);
      d.setMonth(d.getMonth() - 6);
      startDate = d.toISOString().split('T')[0];
    } else if (period === '12개월') {
      const d = new Date(refDate);
      d.setFullYear(d.getFullYear() - 1);
      startDate = d.toISOString().split('T')[0];
    }

    const indices: number[] = [];
    for (let i = 0; i < dates.length; i++) {
      if (dates[i] >= startDate) {
        indices.push(i);
      }
    }
    if (indices.length === 0) {
      for (let i = 0; i < dates.length; i++) indices.push(i);
    }

    const firstIdx = indices[0];
    const lastIdx = indices[indices.length - 1];

    const baseCurr = currStrat[firstIdx] && currStrat[firstIdx] > 0 ? currStrat[firstIdx] : 100;
    const baseSwap = swapStrat[firstIdx] && swapStrat[firstIdx] > 0 ? swapStrat[firstIdx] : 100;
    const baseKospi = kospiSeries[firstIdx] && kospiSeries[firstIdx] > 0 ? kospiSeries[firstIdx] : 100;

    // Recharts는 dataKey에 대괄호([])가 들어가면 lodash 경로 파싱 오류가 나므로 고정 안전 키(currModelVal/swapModelVal) 사용
    const rows = indices.map((idx) => {
      const cVal = currStrat[idx] ? (currStrat[idx] / baseCurr) * 100 : 100;
      const sVal = swapStrat[idx] ? (swapStrat[idx] / baseSwap) * 100 : 100;
      const kVal = kospiSeries[idx] ? (kospiSeries[idx] / baseKospi) * 100 : 100;
      return {
        date: dates[idx],
        currModelVal: Number(cVal.toFixed(2)),
        swapModelVal: Number(sVal.toFixed(2)),
        KOSPI: Number(kVal.toFixed(2)),
      };
    });

    const calcSharpe = (arr: number[]) => {
      const rets: number[] = [];
      for (let k = 1; k < indices.length; k++) {
        const prev = arr[indices[k - 1]];
        const cur = arr[indices[k]];
        if (prev && prev > 0 && cur !== undefined) {
          rets.push((cur - prev) / prev);
        }
      }
      if (rets.length < 2) return 0;
      const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
      const std = Math.sqrt(rets.reduce((sq, v) => sq + Math.pow(v - mean, 2), 0) / rets.length);
      return std > 0 ? (mean / std) * Math.sqrt(252) : 0;
    };

    const currEnd = currStrat[lastIdx] || baseCurr;
    const swapEnd = swapStrat[lastIdx] || baseSwap;
    const kospiEnd = kospiSeries[lastIdx] || baseKospi;

    return {
      compareChartData: rows,
      comparePeriodStats: {
        currRet: ((currEnd / baseCurr) - 1) * 100,
        currSharpe: calcSharpe(currStrat),
        swapRet: ((swapEnd / baseSwap) - 1) * 100,
        swapSharpe: calcSharpe(swapStrat),
        kospiRet: ((kospiEnd / baseKospi) - 1) * 100,
        kospiSharpe: calcSharpe(kospiSeries),
        startDateLabel: dates[firstIdx] || '',
        endDateLabel: dates[lastIdx] || '',
      },
    };
  }, [currentModel, selectedSwapModel, displaySwapTarget, period, simData]);

  const handleApplyModelSwap = async (overrideTarget?: any) => {
    const targetModel = overrideTarget || selectedSwapModel;
    if (!targetModel) return;
    
    const fromModelName = currentModel ? currentModel.model : (activeModelConfig?.model || '적용 모델');
    const fromW = currentModel ? `${currentModel.weights.w1}/${currentModel.weights.w5}/${currentModel.weights.w20}` : `${Math.round(activeWeights.w1*100)}/${Math.round(activeWeights.w5*100)}/${Math.round(activeWeights.w20*100)}`;
    const fromRet = currentModel ? currentModel.total_ret : 0;
    const fromSharpe = currentModel ? currentModel.sharpe : 0;

    const toModelName = targetModel.model;
    const toW = `${targetModel.weights.w1}/${targetModel.weights.w5}/${targetModel.weights.w20}`;
    const toRet = targetModel.total_ret;
    const toSharpe = targetModel.sharpe;
    const toHoldMode = (targetModel.hold_mode || 'MA5_GT_MA20_SLOPE_POS') as 'NONE' | 'MA5_GT_MA20' | 'MA5_GT_MA20_SLOPE_POS';

    setSwitchingRecommended(true);
    // 1. Save to Backend DB + Permanent Active Model + KIS Config
    try {
      const res = await fetch('/api/etf/save-model-swap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from_model: fromModelName,
          from_weights: fromW,
          from_ret: fromRet,
          from_sharpe: fromSharpe,
          to_model: toModelName,
          to_weights: toW,
          to_ret: toRet,
          to_sharpe: toSharpe,
          criteria: criteria,
          top_n: topN,
          hold_mode: toHoldMode,
          model_id: targetModel.model_id,
          swap_reason:
            modelHealth?.needs_swap &&
            Number(modelHealth?.recommended_next_model?.model_id) === Number(targetModel.model_id) &&
            Array.isArray(modelHealth?.reasons) &&
            modelHealth.reasons.length > 0
              ? modelHealth.reasons.join(' | ')
              : `사용자 수동 채택/교체 (${fromModelName} → ${toModelName})`,
        })
      });
      if (res.ok) {
        const savedJson = await res.json();
        if (savedJson?.active_model) {
          setActiveModelConfig(savedJson.active_model);
        }
      }
      fetchSwapHistory();
      setDualTrackRefreshTick((prev) => prev + 1);
    } catch (err) {
      console.error('Failed to save model swap:', err);
    }

    // 2. Track previous model state before update
    if (currentModel) {
      setPreviousModel({ ...currentModel });
    }

    // 3. Update weights & holdMode permanently
    const normWeights = {
      w1: Math.abs(targetModel.weights.w1) > 1 ? targetModel.weights.w1 / 100 : targetModel.weights.w1,
      w5: Math.abs(targetModel.weights.w5) > 1 ? targetModel.weights.w5 / 100 : targetModel.weights.w5,
      w20: Math.abs(targetModel.weights.w20) > 1 ? targetModel.weights.w20 / 100 : targetModel.weights.w20,
    };
    setHoldMode(toHoldMode);
    setTrendHoldEnabled(toHoldMode !== 'NONE');
    updateWeights(normWeights);
    setShowModelSwap(false);
    await Promise.all([fetchActiveModelHealth(false), fetchKisEtfAccount(false)]);
    setSwitchingRecommended(false);

    // 4. Show Notification Toast
    setToastMessage(`✅ 모델이 서버에 영구 저장 및 교체되었습니다! 새로 로그인해도 유지됩니다. (${fromModelName} ➔ ${toModelName})`);
    setTimeout(() => setToastMessage(null), 5000);
  };

  const handleToggleAutoSwitch = async () => {
    const nextVal = !autoSwitchOnAlert;
    setAutoSwitchOnAlert(nextVal);
    try {
      const res = await fetch('/api/etf/active-model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auto_switch_on_alert: nextVal }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.data) setModelHealth(json.data);
      }
      setToastMessage(
        nextVal
          ? '🤖 교체 사유 발생 시 차기 최우수 모델 자동 스위칭이 활성화되었습니다.'
          : '⏸️ 자동 모델 스위칭이 해제되었습니다. (경고문만 표시 후 수동 교체)'
      );
      setTimeout(() => setToastMessage(null), 4000);
    } catch (e) {
      console.error('Failed to toggle auto switch:', e);
    }
  };


  useEffect(() => {
    try {
      const cachedData = localStorage.getItem('etf_strategy_cached_data_v1');
      const cachedSim = localStorage.getItem('etf_strategy_cached_sim_v1');
      if (cachedData && data.length === 0) {
        const parsed = JSON.parse(cachedData);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setData(parsed);
          setLoading(false);
        }
      }
      if (cachedSim && !simData) {
        const parsedSim = JSON.parse(cachedSim);
        if (parsedSim && Array.isArray(parsedSim.dates)) {
          setSimData(parsedSim);
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    let isMounted = true;
    let pollInterval: NodeJS.Timeout;

    const fetchWithRetry = async (url: string, retries = 2): Promise<Response> => {
      let lastErr: any;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          const res = await fetch(url, { cache: 'no-store' });
          if (res.ok) return res;
          lastErr = new Error(`HTTP ${res.status}`);
        } catch (err) {
          lastErr = err;
        }
        if (attempt < retries) {
          await new Promise(r => setTimeout(r, 600 * (attempt + 1)));
        }
      }
      throw lastErr;
    };

    const fetchData = async (isInitial = false) => {
      if (isInitial && data.length === 0) setLoading(true);
      try {
        const ts = Date.now();
        const query = `?criteria=${criteria}&top_n=${topN}&w1=${activeWeights.w1}&w5=${activeWeights.w5}&w20=${activeWeights.w20}&cash_threshold=${cashThreshold}&trend_hold_enabled=${holdMode !== 'NONE'}&hold_mode=${holdMode}&t=${ts}`;
        const [stratRes, simRes] = await Promise.allSettled([
          fetchWithRetry(`/api/etf/strategy${query}`, 2),
          fetchWithRetry(`/api/etf/simulation${query}`, 2)
        ]);

        if (stratRes.status === 'fulfilled' && stratRes.value.ok) {
          const stratJson = await stratRes.value.json();
          if (isMounted && Array.isArray(stratJson) && stratJson.length > 0) {
            setData(stratJson);
            try { localStorage.setItem('etf_strategy_cached_data_v1', JSON.stringify(stratJson)); } catch {}
          }
        } else {
          console.warn('ETF Strategy fetch warning:', stratRes.status === 'rejected' ? stratRes.reason : 'Not OK');
        }

        if (simRes.status === 'fulfilled' && simRes.value.ok) {
          const simJson = await simRes.value.json();
          if (isMounted && simJson && Array.isArray(simJson.dates)) {
            setSimData(simJson);
            try { localStorage.setItem('etf_strategy_cached_sim_v1', JSON.stringify(simJson)); } catch {}
          }
        } else {
          console.warn('ETF Simulation fetch warning:', simRes.status === 'rejected' ? simRes.reason : 'Not OK');
        }

        if (isMounted) {
          fetchKisEtfAccount(false);
        }
      } catch (err) {
        console.error('ETF Strategy fetch exception:', String(err));
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchData(true);
    pollInterval = setInterval(() => {
      if (!document.hidden) fetchData(false);
    }, 30000);

    return () => {
      isMounted = false;
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [criteria, topN, activeWeights, cashThreshold, trendHoldEnabled, holdMode]);



  const chartData = useMemo(() => {
    if (!simData || !simData.dates) return [];
    
    // 1. 전체 데이터를 객체 배열로 변환 (기간 슬라이싱 전 전체 구간에서 5일MA·20일MA·5MA 기울기 선행 계산)
    const tickersList = simData.etfs ? Object.keys(simData.etfs) : [];
    const ma5ByTicker: Record<string, (number | null)[]> = {};
    const ma20ByTicker: Record<string, (number | null)[]> = {};
    const ma5SlopeByTicker: Record<string, (number | null)[]> = {};

    tickersList.forEach((ticker) => {
      const arr: number[] = simData.etfs[ticker] || [];
      const m5: (number | null)[] = new Array(arr.length).fill(null);
      const m20: (number | null)[] = new Array(arr.length).fill(null);
      const s5: (number | null)[] = new Array(arr.length).fill(null);
      let sum5 = 0;
      let sum20 = 0;
      for (let i = 0; i < arr.length; i++) {
        const v = Number(arr[i] || 0);
        sum5 += v;
        sum20 += v;
        if (i >= 5) sum5 -= Number(arr[i - 5] || 0);
        if (i >= 20) sum20 -= Number(arr[i - 20] || 0);
        if (i >= 4) {
          m5[i] = sum5 / 5;
          if (i >= 5 && m5[i - 1] && (m5[i - 1] as number) > 0) {
            s5[i] = (((m5[i] as number) - (m5[i - 1] as number)) / (m5[i - 1] as number)) * 100;
          }
        }
        if (i >= 19) {
          m20[i] = sum20 / 20;
        }
      }
      ma5ByTicker[ticker] = m5;
      ma20ByTicker[ticker] = m20;
      ma5SlopeByTicker[ticker] = s5;
    });

    const allData = simData.dates.map((date: string, i: number) => {
      const point: any = {
        date,
        originalStrategy: simData.strategy[i],
        Selected: simData.selected_etf[i]
      };
      tickersList.forEach(ticker => {
        point[`original_${ticker}`] = simData.etfs[ticker][i];
        point[`original_${ticker}_MA5`] = ma5ByTicker[ticker][i];
        point[`original_${ticker}_MA20`] = ma20ByTicker[ticker][i];
        point[`${ticker}_MA5_SLOPE`] = ma5SlopeByTicker[ticker][i];
      });
      return point;
    });

    // 2. 선택된 기간에 따른 시작일 계산
    let startDate = '1900-01-01';
    const latestDateStr = simData.dates[simData.dates.length - 1];
    const today = latestDateStr ? new Date(latestDateStr + 'T00:00:00') : new Date();
    
    if (period === 'YTD(26.01~)') {
      startDate = '2026-01-02';
    } else if (period === '3개월') {
      const d = new Date(today);
      d.setMonth(d.getMonth() - 3);
      startDate = d.toISOString().split('T')[0];
    } else if (period === '6개월') {
      const d = new Date(today);
      d.setMonth(d.getMonth() - 6);
      startDate = d.toISOString().split('T')[0];
    } else if (period === '12개월') {
      const d = new Date(today);
      d.setFullYear(d.getFullYear() - 1);
      startDate = d.toISOString().split('T')[0];
    }

    // 3. 데이터 필터링
    const filteredData = allData.filter((d: any) => d.date >= startDate);
    
    if (filteredData.length === 0) return [];

    // 4. Base 100 리베이싱(Re-basing)
    const baseStrategy = filteredData[0].originalStrategy;
    const baseEtfs: any = {};
    if (simData.etfs) {
      Object.keys(simData.etfs).forEach(ticker => {
        baseEtfs[ticker] = filteredData[0][`original_${ticker}`];
      });
    }

    const budgetKrwForChart = Math.max(100000, Number(kisOrderBudgetKrw) || 50000000);
    let runningChartCumPnl = 0;
    return filteredData.map((d: any, idx: number) => {
      const prevOrig = idx > 0 ? filteredData[idx - 1].originalStrategy : d.originalStrategy;
      const dailyRetPct = idx === 0 || !prevOrig ? 0 : ((d.originalStrategy - prevOrig) / prevOrig) * 100;
      const dailyPnlKrw = Math.round(budgetKrwForChart * (dailyRetPct / 100));
      runningChartCumPnl += dailyPnlKrw;
      const cumRetPct = baseStrategy > 0 ? ((d.originalStrategy / baseStrategy) - 1) * 100 : 0;
      const newPoint: any = {
        date: d.date,
        Selected: d.Selected,
        Strategy: (d.originalStrategy / baseStrategy) * 100,
        dailyRetPct: Number(dailyRetPct.toFixed(2)),
        dailyPnlKrw,
        cumRetPct: Number(cumRetPct.toFixed(2)),
        cumPnlKrw: runningChartCumPnl,
      };
      Object.keys(baseEtfs).forEach(ticker => {
        if (baseEtfs[ticker] > 0) {
          newPoint[ticker] = (d[`original_${ticker}`] / baseEtfs[ticker]) * 100;
          if (d[`original_${ticker}_MA5`] != null) {
            newPoint[`${ticker}_MA5`] = (d[`original_${ticker}_MA5`] / baseEtfs[ticker]) * 100;
          }
          if (d[`original_${ticker}_MA20`] != null) {
            newPoint[`${ticker}_MA20`] = (d[`original_${ticker}_MA20`] / baseEtfs[ticker]) * 100;
          }
          if (d[`${ticker}_MA5_SLOPE`] != null) {
            newPoint[`${ticker}_MA5_SLOPE`] = d[`${ticker}_MA5_SLOPE`];
          }
        } else {
          newPoint[ticker] = 100;
        }
      });
      return newPoint;
    });
  }, [simData, period, kisOrderBudgetKrw]);

  const referenceAreas = useMemo(() => {
    if (!chartData || chartData.length === 0) return [];
    const areas = [];
    let startIdx = 0;
    for (let i = 1; i < chartData.length; i++) {
      if (chartData[i].Selected !== chartData[i-1].Selected || i === chartData.length - 1) {
        if (chartData[startIdx].Selected && chartData[startIdx].Selected !== "Waiting") {
          areas.push({
            start: chartData[startIdx].date,
            end: chartData[i].date,
            etf: chartData[startIdx].Selected,
            color: ETF_COLORS[chartData[startIdx].Selected] || '#888888'
          });
        }
        startIdx = i;
      }
    }
    return areas;
  }, [chartData]);

  const simMetrics = useMemo(() => {
    if (!simData || !simData.dates || simData.dates.length === 0) {
      return { 
        totalReturn: 0, tradeCount: 0, totalFee: 0, netReturn: 0,
        hittingRatio: 0, mddPct: 0, calmarRatio: 0, sortinoRatio: 0, dailyAvgPct: 0, sharpeRatio: 0
      };
    }

    let startDate = '1900-01-01';
    const latestDateStr = simData.dates[simData.dates.length - 1];
    const today = latestDateStr ? new Date(latestDateStr + 'T00:00:00') : new Date();
    
    if (period === 'YTD(26.01~)') {
      startDate = '2026-01-02';
    } else if (period === '3개월') {
      const d = new Date(today);
      d.setMonth(d.getMonth() - 3);
      startDate = d.toISOString().split('T')[0];
    } else if (period === '6개월') {
      const d = new Date(today);
      d.setMonth(d.getMonth() - 6);
      startDate = d.toISOString().split('T')[0];
    } else if (period === '12개월') {
      const d = new Date(today);
      d.setFullYear(d.getFullYear() - 1);
      startDate = d.toISOString().split('T')[0];
    }

    const filtered = [];
    for (let i = 0; i < simData.dates.length; i++) {
      if (simData.dates[i] >= startDate) {
        filtered.push({
          date: simData.dates[i],
          strategy: simData.strategy[i],
          selected: simData.selected_etf[i]
        });
      }
    }

    if (filtered.length < 2) {
      return { 
        totalReturn: 0, tradeCount: 0, totalFee: 0, netReturn: 0,
        hittingRatio: 0, mddPct: 0, calmarRatio: 0, sortinoRatio: 0, dailyAvgPct: 0, sharpeRatio: 0
      };
    }

    const startVal = filtered[0].strategy;
    const endVal = filtered[filtered.length - 1].strategy;
    const totalReturn = startVal > 0 ? ((endVal / startVal) - 1) * 100 : 0;

    let tradeCount = 0;
    let winCount = 0;
    
    let peak = startVal;
    let mdd = 0;
    const dailyReturns = [];

    for (let i = 1; i < filtered.length; i++) {
      if (filtered[i].selected !== filtered[i - 1].selected && filtered[i - 1].selected !== 'Waiting') {
        tradeCount++;
      }
      
      if (filtered[i].strategy > peak) peak = filtered[i].strategy;
      const drawdown = peak > 0 ? (peak - filtered[i].strategy) / peak : 0;
      if (drawdown > mdd) mdd = drawdown;
      
      if (filtered[i-1].strategy > 0) {
        const dRet = (filtered[i].strategy - filtered[i-1].strategy) / filtered[i-1].strategy;
        dailyReturns.push(dRet);
        if (dRet > 0) winCount++;
      }
    }

    const feeRatePerTrade = 0.03;
    const totalFee = tradeCount * feeRatePerTrade;
    const netReturn = totalReturn - totalFee;

    // Advanced Metrics
    const avgDailyReturn = dailyReturns.length > 0 ? dailyReturns.reduce((a,b) => a+b, 0) / dailyReturns.length : 0;
    const stdDev = dailyReturns.length > 0 ? Math.sqrt(dailyReturns.reduce((sq, val) => sq + Math.pow(val - avgDailyReturn, 2), 0) / dailyReturns.length) : 0;
    
    const annRet = avgDailyReturn * 252;
    const annStdDev = stdDev * Math.sqrt(252);
    
    const sharpeRatio = annStdDev > 0 ? annRet / annStdDev : 0; 
    
    const negativeReturns = dailyReturns.filter(r => r < 0);
    const downsideStdDev = negativeReturns.length > 0 ? Math.sqrt(negativeReturns.reduce((sq, val) => sq + Math.pow(val - avgDailyReturn, 2), 0) / negativeReturns.length) : 0;
    const annDownsideStdDev = downsideStdDev * Math.sqrt(252);
    const sortinoRatio = annDownsideStdDev > 0 ? annRet / annDownsideStdDev : 0;
    
    const calmarRatio = mdd > 0 ? annRet / mdd : 0;
    const hittingRatio = dailyReturns.length > 0 ? (winCount / dailyReturns.length) * 100 : 0;
    const mddPct = mdd * 100;
    const dailyAvgPct = avgDailyReturn * 100;

    return { 
      totalReturn, tradeCount, totalFee, netReturn,
      hittingRatio, mddPct, calmarRatio, sortinoRatio, dailyAvgPct, sharpeRatio
    };
  }, [simData, period]);

  // 📜 ETF 투자전략 일별 매매(기존 ETF 매도 + 신규 ETF 동시 매수 / 미매매 시 Holding) 및 일별손익·수익률 원장 산출
  const etfTradingLedgerRows = useMemo(() => {
    if (!simData || !Array.isArray(simData.dates) || simData.dates.length < 2) return [];

    let startDate = '1900-01-01';
    const latestDateStr = simData.dates[simData.dates.length - 1];
    const today = latestDateStr ? new Date(latestDateStr + 'T00:00:00') : new Date();

    if (period === 'YTD(26.01~)') {
      startDate = '2026-01-02';
    } else if (period === '3개월') {
      const d = new Date(today);
      d.setMonth(d.getMonth() - 3);
      startDate = d.toISOString().split('T')[0];
    } else if (period === '6개월') {
      const d = new Date(today);
      d.setMonth(d.getMonth() - 6);
      startDate = d.toISOString().split('T')[0];
    } else if (period === '12개월') {
      const d = new Date(today);
      d.setFullYear(d.getFullYear() - 1);
      startDate = d.toISOString().split('T')[0];
    }

    const budgetKrw = Math.max(100000, Number(kisOrderBudgetKrw) || 50000000);
    const fx = usdKrwRate > 500 ? usdKrwRate : 1400;
    const rawPricesMap: Record<string, number[]> = simData.etf_prices || {};
    const livePriceMap: Record<string, number> = {};
    data.forEach((it: any) => {
      if (it?.ticker && Number(it.current_price) > 0) {
        livePriceMap[it.ticker] = Number(it.current_price);
      }
    });

    const getTickerPriceAt = (tkr: string, idx: number) => {
      if (!tkr || tkr === 'CASH' || tkr === 'Waiting') return 0;
      const arr = rawPricesMap[tkr];
      if (arr && arr[idx] && Number(arr[idx]) > 0) return Number(arr[idx]);
      return livePriceMap[tkr] || 100;
    };

    const indices: number[] = [];
    for (let i = 0; i < simData.dates.length; i++) {
      if (simData.dates[i] >= startDate && simData.selected_etf[i] !== 'Waiting') {
        indices.push(i);
      }
    }
    if (indices.length === 0) return [];

    const baseStrat = Number(simData.strategy[indices[0]]) || 100;
    let runningCumPnlKrw = 0;
    const rowsChrono: any[] = [];

    for (let k = 0; k < indices.length; k++) {
      const idx = indices[k];
      const prevIdx = idx > 0 ? idx - 1 : idx;
      const dateStr = simData.dates[idx];
      const prevHeldRaw = idx > 0 ? String(simData.selected_etf[prevIdx] || 'CASH') : 'CASH';
      const prevHeld = prevHeldRaw === 'Waiting' || !prevHeldRaw ? 'CASH' : prevHeldRaw;
      const targetRaw = String(simData.selected_etf[idx] || 'CASH');
      const targetEtf = targetRaw === 'Waiting' || !targetRaw ? 'CASH' : targetRaw;

      const prevStratVal = idx > 0 ? Number(simData.strategy[prevIdx]) || baseStrat : baseStrat;
      const curStratVal = Number(simData.strategy[idx]) || prevStratVal;
      const dailyRetPct = k === 0 ? 0 : prevStratVal > 0 ? ((curStratVal - prevStratVal) / prevStratVal) * 100 : 0;
      const dailyPnlKrw = Math.round(budgetKrw * (dailyRetPct / 100));
      runningCumPnlKrw += dailyPnlKrw;
      const cumRetPct = baseStrat > 0 ? ((curStratVal / baseStrat) - 1) * 100 : 0;

      const prevPriceUsd = getTickerPriceAt(prevHeld.split(',')[0].trim(), idx);
      const targetPriceUsd = getTickerPriceAt(targetEtf.split(',')[0].trim(), idx);
      const prevQty = prevPriceUsd > 0 ? Math.max(1, Math.floor(budgetKrw / (prevPriceUsd * fx))) : 0;
      const targetQty = targetPriceUsd > 0 ? Math.max(1, Math.floor(budgetKrw / (targetPriceUsd * fx))) : 0;

      const isSameHolding = prevHeld === targetEtf;
      let tradeStatus = 'Holding';
      let sellEtfDisplay = '-';
      let buyEtfDisplay = '-';
      let simultaneousOrderLabel = `🟢 Holding (${targetEtf === 'CASH' ? 'CASH 현금유지' : `${targetEtf} ${targetQty.toLocaleString()}주 계속 보유`})`;

      if (!isSameHolding) {
        if (prevHeld !== 'CASH' && targetEtf !== 'CASH') {
          tradeStatus = 'ROTATE (동시 매도·매수)';
          sellEtfDisplay = `${prevHeld} (${prevQty.toLocaleString()}주 @ $${prevPriceUsd.toFixed(2)})`;
          buyEtfDisplay = `${targetEtf} (${targetQty.toLocaleString()}주 @ $${targetPriceUsd.toFixed(2)})`;
          simultaneousOrderLabel = `⚡ [동시주문] 매도(SELL) ${prevHeld} ${prevQty.toLocaleString()}주 + 매수(BUY) ${targetEtf} ${targetQty.toLocaleString()}주`;
        } else if (prevHeld === 'CASH' && targetEtf !== 'CASH') {
          tradeStatus = 'NEW BUY (신규 매수)';
          sellEtfDisplay = 'CASH (매도 없음)';
          buyEtfDisplay = `${targetEtf} (${targetQty.toLocaleString()}주 @ $${targetPriceUsd.toFixed(2)})`;
          simultaneousOrderLabel = `🚀 [신규매수] 매수(BUY) ${targetEtf} ${targetQty.toLocaleString()}주`;
        } else if (prevHeld !== 'CASH' && targetEtf === 'CASH') {
          tradeStatus = 'LIQUIDATE (전량 매도 → CASH)';
          sellEtfDisplay = `${prevHeld} (${prevQty.toLocaleString()}주 @ $${prevPriceUsd.toFixed(2)})`;
          buyEtfDisplay = 'CASH (현금 대피)';
          simultaneousOrderLabel = `🛡️ [현금전환] 매도(SELL) ${prevHeld} ${prevQty.toLocaleString()}주 → CASH 보유`;
        }
      }

      rowsChrono.push({
        date: dateStr,
        prevHeld,
        targetEtf,
        prevPriceUsd,
        targetPriceUsd,
        prevQty,
        targetQty,
        isHolding: isSameHolding,
        tradeStatus,
        sellEtfDisplay,
        buyEtfDisplay,
        simultaneousOrderLabel,
        dailyRetPct: Number(dailyRetPct.toFixed(2)),
        cumRetPct: Number(cumRetPct.toFixed(2)),
        dailyPnlKrw,
        cumPnlKrw: runningCumPnlKrw,
        dailyPnlUsd: Number((dailyPnlKrw / fx).toFixed(2)),
        strategyIndex: Number(((curStratVal / baseStrat) * 100).toFixed(2)),
      });
    }

    return rowsChrono.reverse();
  }, [simData, period, kisOrderBudgetKrw, usdKrwRate, data]);

  if (loading && (!data || data.length === 0)) {
    return <div className="p-4 animate-pulse text-xl font-bold text-indigo-300">⚡ ETF 전략 분석 및 백테스트 고속 로딩 중...</div>;
  }
  if (!data || data.length === 0) {
    return (
      <div className="p-6 bg-gray-900/80 border border-indigo-700/60 rounded-xl text-center space-y-3 my-4">
        <div className="text-amber-400 font-bold text-base">⏳ ETF 투자전략 데이터를 동기화하고 있습니다.</div>
        <div className="text-xs text-gray-400">일시적인 네트워크 지연이 발생했을 수 있습니다. 아래 버튼을 누르면 즉시 다시 불러옵니다.</div>
        <button
          onClick={() => {
            setLoading(true);
            const ts = Date.now();
            const query = `?criteria=${criteria}&top_n=${topN}&w1=${activeWeights.w1}&w5=${activeWeights.w5}&w20=${activeWeights.w20}&cash_threshold=${cashThreshold}&trend_hold_enabled=${trendHoldEnabled}&t=${ts}`;
            Promise.all([
              fetch(`/api/etf/strategy${query}`, { cache: 'no-store' }).then(r => r.json()),
              fetch(`/api/etf/simulation${query}`, { cache: 'no-store' }).then(r => r.json()),
            ])
              .then(([sData, simJ]) => {
                if (Array.isArray(sData) && sData.length > 0) setData(sData);
                if (simJ && Array.isArray(simJ.dates)) setSimData(simJ);
              })
              .catch(() => {})
              .finally(() => setLoading(false));
          }}
          className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow"
        >
          🔄 즉시 다시 불러오기
        </button>
      </div>
    );
  }

  const topETF = data[0];
  // 연환산 기대수익률이 cashThreshold%(디폴트 연 10%) 이하이거나 final_score <= 0일 때 ETF를 선택하지 않고 CASH 보유
  const isCash = !topETF || topETF.is_selected === false || topETF.final_score <= 0.0;
  const etfTickers = simData && simData.etfs ? Object.keys(simData.etfs) : [];

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      const rowData = payload[0].payload || {};
      const selected = rowData.Selected;
      const ma5Entry = payload.find((e: any) => typeof e.dataKey === 'string' && e.dataKey.endsWith('_MA5'));
      const ma20Entry = payload.find((e: any) => typeof e.dataKey === 'string' && e.dataKey.endsWith('_MA20'));
      const baseTickerForMa = ma5Entry ? String(ma5Entry.dataKey).replace(/_MA5$/, '') : null;
      const slope5Val = baseTickerForMa ? rowData[`${baseTickerForMa}_MA5_SLOPE`] : null;
      const isHoldZone =
        ma5Entry &&
        ma20Entry &&
        typeof ma5Entry.value === 'number' &&
        typeof ma20Entry.value === 'number' &&
        ma5Entry.value > ma20Entry.value &&
        (slope5Val == null || Number(slope5Val) >= 0);
      const dRet = typeof rowData.dailyRetPct === 'number' ? rowData.dailyRetPct : null;
      const dPnl = typeof rowData.dailyPnlKrw === 'number' ? rowData.dailyPnlKrw : null;
      const cPnl = typeof rowData.cumPnlKrw === 'number' ? rowData.cumPnlKrw : null;
      const cRet = typeof rowData.cumRetPct === 'number' ? rowData.cumRetPct : null;
      return (
        <div className="bg-gray-900 border border-gray-700 p-3 rounded shadow-lg text-sm z-50 relative">
          <p className="font-bold mb-1 text-white">{label}</p>
          {currentModel && (
            <p className="text-indigo-300 text-xs font-bold mb-1">📌 적용 모델: {currentModel.model}</p>
          )}
          <p className="text-yellow-400 font-bold mb-1.5">선택된 ETF: {selected}</p>
          {dPnl !== null && dRet !== null && (
            <div className="mb-2 pb-1.5 border-b border-gray-700 text-xs font-mono space-y-0.5">
              <p className={dPnl >= 0 ? 'text-emerald-300 font-bold' : 'text-rose-400 font-bold'}>
                일일 손익: {dPnl >= 0 ? '+' : ''}{dPnl.toLocaleString()}원 ({dRet >= 0 ? '+' : ''}{dRet.toFixed(2)}%)
              </p>
              {cPnl !== null && cRet !== null && (
                <p className={cPnl >= 0 ? 'text-sky-300 font-bold' : 'text-rose-400 font-bold'}>
                  구간 누적: {cPnl >= 0 ? '+' : ''}{cPnl.toLocaleString()}원 ({cRet >= 0 ? '+' : ''}{cRet.toFixed(2)}%)
                </p>
              )}
            </div>
          )}
          {payload.map((entry: any, index: number) => (
            <p key={`item-${index}`} style={{ color: entry.color }} className={entry.dataKey === 'Strategy' ? 'font-bold' : ''}>
              {entry.name}: {typeof entry.value === 'number' ? entry.value.toFixed(2) : entry.value}
            </p>
          ))}
          {baseTickerForMa && typeof slope5Val === 'number' && (
            <div className="mt-2 pt-1.5 border-t border-gray-700 text-xs space-y-0.5">
              <p className={slope5Val >= 0 ? 'text-emerald-300 font-bold' : 'text-rose-400 font-bold'}>
                5일MA 기울기(전일비): {slope5Val >= 0 ? '+' : ''}{slope5Val.toFixed(3)}%
              </p>
              <p className={isHoldZone ? 'text-amber-300 font-extrabold' : 'text-gray-400'}>
                {isHoldZone ? '🛡️ 정배열 홀딩 구간 (5MA > 20MA · 기울기 ≥ 0)' : '🔄 스위치 허용 구간 (5MA ≤ 20MA 또는 기울기 음수)'}
              </p>
            </div>
          )}
        </div>
      );
    }
    return null;
  };

  const periodOptions = ['YTD(26.01~)', '3개월', '6개월', '12개월'];

  return (
    <div className="p-4 h-full overflow-y-auto space-y-6">
      
      {/* 🚨 비상 일괄청산 (Kill-Switch) & 시세 무결성·응급처치 안전망 바 */}
      <div className="bg-gradient-to-r from-rose-950/90 via-red-950/80 to-slate-950 border-2 border-rose-500/70 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs shadow-xl">
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2.5 py-1 rounded-full bg-rose-600 text-white font-extrabold text-[11px] shadow animate-pulse">
            🚨 비상 안전망 &amp; 응급처치 센터
          </span>
          {etfHealth && (
            <button
              type="button"
              onClick={() => setShowEmergencyManualModal(true)}
              title="클릭하여 11개 ETF 시세 무결성 상세 진단표 및 응급처치 매뉴얼 열기"
              className={`px-2.5 py-0.5 rounded-full font-extrabold text-[11px] border cursor-pointer transition ${
                etfHealth.healthy
                  ? 'bg-emerald-950/90 border-emerald-400/70 text-emerald-300 hover:bg-emerald-900'
                  : 'bg-red-600 border-yellow-300 text-white animate-bounce'
              }`}
            >
              {etfHealth.healthy
                ? `🟢 시세 무결성 정상 (${etfHealth.healthy_count}/${etfHealth.total_count})`
                : `🔴 시세 오염 감지: ${(etfHealth.corrupted_tickers || []).join(', ')}`}
            </button>
          )}
          <span className="text-rose-100 font-semibold text-[11px] sm:text-xs">
            현재 보유: <strong className="text-yellow-300 font-mono">{kisAccount?.HeldDisplay || '미보유 (CASH)'}</strong>
            {' '}· 매일 마감 30분 전(15:20 ET) 자동 시세 검증 · 오류 시 자동주문 차단
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={repairingEtf}
            onClick={() => handleEmergencyRepair(false)}
            title="11개 ETF 시세 오염(단일가 고정·지연)을 즉시 점검·복구하고 캐시 및 신호를 재계산합니다"
            className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 border border-emerald-400/70 text-white font-extrabold shadow cursor-pointer flex items-center gap-1"
          >
            <span>{repairingEtf ? '⏳' : '🩺'}</span>
            <span>{repairingEtf ? '점검·복구 중...' : '시세 점검·오염 복구'}</span>
          </button>
          <button
            type="button"
            disabled={kisLoading}
            onClick={async () => {
              const nextState = !kisAutoTrade;
              setKisAutoTrade(nextState);
              await handleSaveKisEtfConfig({ auto_trade_enabled: nextState });
            }}
            title="보유 종목은 그대로 유지한 채 15:50 ET 자동 교체 주문만 즉시 일시정지 또는 재개합니다"
            className={`px-3 py-1.5 rounded-lg border font-extrabold shadow cursor-pointer flex items-center gap-1 ${
              kisAutoTrade
                ? 'bg-amber-600 hover:bg-amber-500 border-amber-300 text-slate-950'
                : 'bg-sky-700 hover:bg-sky-600 border-sky-400 text-white'
            }`}
          >
            <span>{kisAutoTrade ? '⏸️' : '▶️'}</span>
            <span>{kisAutoTrade ? '자동매매 일시정지' : '자동매매 재개'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowEmergencyManualModal(true)}
            className="px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-600 border border-indigo-400/70 text-white font-extrabold shadow cursor-pointer flex items-center gap-1"
          >
            <span>📖</span>
            <span>응급처치 매뉴얼</span>
          </button>
          <button
            type="button"
            disabled={kisLoading}
            onClick={async () => {
              if (
                !window.confirm(
                  '🚨 [비상 전량청산 & 예약중지 확인]\n\n현재 보유 중인 모든 미국 ETF를 즉시 전량 매도 청산(CASH 전환)하고, 장마감 자동매수 예약을 즉시 중지하시겠습니까?\n\n※ 인터넷이 일시 불안정한 경우에도 복구 즉시 최우선으로 청산 명령이 자동 재전송됩니다.'
                )
              ) {
                return;
              }
              setKisAutoTrade(false);
              try {
                await handleSaveKisEtfConfig({ auto_trade_enabled: false });
                await handleExecuteKisEtfOrder('LIQUIDATE_ALL');
              } catch (e) {
                if (typeof window !== 'undefined') {
                  localStorage.setItem('emergency_pending_etf_liquidate', 'true');
                }
                alert('⚠️ 네트워크 연결 불안정이 감지되어 로컬 비상청산 큐에 등록되었습니다. 인터넷 복구 즉시 자동 전량청산이 실행되며, 긴급 시 한국투자증권 해외주식 데스크(02-3276-5300 / 1544-5000)로 즉시 전화 청산이 가능합니다.');
              }
            }}
            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 border border-rose-300 text-white font-extrabold shadow-lg cursor-pointer flex items-center gap-1"
          >
            <span>🚨</span>
            <span>전량 즉시청산 (CASH)</span>
          </button>
          <span className="px-2 py-1 rounded bg-slate-900/90 border border-rose-500/40 text-rose-200 font-mono text-[11px]">
            ☎️ 한투: 1544-5000 (해외 02-3276-5300)
          </span>
        </div>
      </div>

      {/* 알림 토스트 (Model Swap Saved Toast) */}
      {toastMessage && (
        <div className="bg-emerald-900/90 border border-emerald-500 text-emerald-100 px-4 py-3 rounded-xl shadow-2xl flex justify-between items-center animate-bounce">
          <span className="font-extrabold text-sm">{toastMessage}</span>
          <button onClick={() => setToastMessage(null)} className="text-emerald-300 font-bold hover:text-white ml-3">✕</button>
        </div>
      )}

      {/* 📌 영구 저장 활성 모델 운용 현황 & 교체 사유 실시간 경보·차기 모델 스위칭 배너 */}
      {modelHealth && (
        <div
          className={`rounded-xl p-3.5 sm:p-4 border-2 shadow-xl space-y-2.5 ${
            modelHealth.needs_swap
              ? modelHealth.severity === 'CRITICAL'
                ? 'bg-gradient-to-r from-rose-950/95 via-red-950/85 to-amber-950/80 border-rose-400'
                : 'bg-gradient-to-r from-amber-950/95 via-yellow-950/80 to-slate-950 border-amber-400'
              : 'bg-gradient-to-r from-slate-900 via-indigo-950/70 to-emerald-950/50 border-emerald-500/60'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2.5 py-1 rounded-full text-xs font-extrabold ${
                  modelHealth.needs_swap
                    ? 'bg-rose-600 text-white animate-pulse'
                    : 'bg-emerald-600 text-white'
                }`}
              >
                {modelHealth.needs_swap ? '🚨 모델 교체 사유 발생 (경고)' : '🔒 영구 저장 모델 정상 운용중'}
              </span>
              <span className="text-sm font-extrabold text-white">
                {activeModelConfig?.model || currentModel?.model || 'Model 20'}
              </span>
              <span className="px-2 py-0.5 rounded bg-black/40 border border-indigo-400/50 text-indigo-200 font-mono text-xs font-bold">
                비중 {activeModelConfig?.weights_pct?.w1 ?? currentModel?.weights?.w1 ?? -35}/
                {activeModelConfig?.weights_pct?.w5 ?? currentModel?.weights?.w5 ?? 30}/
                {activeModelConfig?.weights_pct?.w20 ?? currentModel?.weights?.w20 ?? 60}%
              </span>
              {modelHealth.active_metrics && (
                <span className="text-xs font-mono text-slate-200">
                  20개 중 <strong className="text-amber-300">#{modelHealth.active_rank}위</strong> · 전체샤프{' '}
                  <strong className="text-emerald-300">{modelHealth.active_metrics.sharpe}</strong> · 최근3M{' '}
                  <strong className={modelHealth.active_metrics.ret_3m >= 0 ? 'text-emerald-300' : 'text-rose-400'}>
                    {modelHealth.active_metrics.ret_3m >= 0 ? '+' : ''}
                    {modelHealth.active_metrics.ret_3m}%
                  </strong>{' '}
                  · MDD <strong className="text-pink-300">-{modelHealth.active_metrics.mdd}%</strong>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleToggleAutoSwitch}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold border cursor-pointer transition ${
                  autoSwitchOnAlert
                    ? 'bg-indigo-700 hover:bg-indigo-600 border-indigo-400 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 border-emerald-500/60 text-emerald-200'
                }`}
              >
                {autoSwitchOnAlert
                  ? '🤖 3대 기준 충족 시 자동스위칭 ON'
                  : '🔒 채택 모델 영구 고정 (자동스위칭 OFF · 경고만)'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const el = document.getElementById('dual-track-record-section');
                  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-extrabold border bg-amber-950/70 hover:bg-amber-900/80 border-amber-400/60 text-amber-200 cursor-pointer transition"
              >
                📈 2020년~ 5,000만 듀얼 트랙·변경기준 보기
              </button>
              {modelHealth.recommended_next_model && (
                <button
                  type="button"
                  disabled={switchingRecommended}
                  onClick={() => {
                    const recFull = modelsList.find(
                      (m: any) => Number(m.model_id) === Number(modelHealth.recommended_next_model.model_id)
                    );
                    handleApplyModelSwap(recFull || modelHealth.recommended_next_model);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold border shadow cursor-pointer ${
                    modelHealth.needs_swap
                      ? 'bg-amber-500 hover:bg-amber-400 border-yellow-200 text-slate-950 animate-pulse'
                      : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-sky-200'
                  }`}
                >
                  {switchingRecommended
                    ? '⏳ 스위칭 저장 중...'
                    : `⚡ 차기 추천(${modelHealth.recommended_next_model.model})으로 스위칭`}
                </button>
              )}
            </div>
          </div>

          {modelHealth.needs_swap && Array.isArray(modelHealth.reasons) && modelHealth.reasons.length > 0 ? (
            <div className="bg-black/40 border border-rose-500/50 rounded-lg p-2.5 text-xs space-y-1">
              <div className="font-extrabold text-amber-300">
                ⚠️ 교체 경고 사유 (차기 추천: {modelHealth.recommended_next_model?.model} · 샤프 {modelHealth.recommended_next_model?.sharpe} · 최근3M {modelHealth.recommended_next_model?.ret_3m >= 0 ? '+' : ''}{modelHealth.recommended_next_model?.ret_3m}%):
              </div>
              {modelHealth.reasons.map((rs: string, rIdx: number) => (
                <div key={rIdx} className="text-rose-200 font-semibold">• {rs}</div>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-emerald-200/90 flex flex-wrap items-center justify-between gap-2">
              <span>
                ✅ 현재 영구 저장 모델({activeModelConfig?.model || currentModel?.model})은 새로 로그인해도 그대로 유지되며,{' '}
                <strong className="text-amber-300">모델 변경 3대 기준</strong>
                (① 3M -8%↓ &amp; 3M MDD ≥15% 또는 현재 고점대비 낙폭 ≥22% · ② 차기 1순위 3M +10%p↑ &amp; 전체 샤프 우위 &amp; 3M 샤프 ≥0.8 · ③ 교체 후 28일 쿨다운)을
                충족할 때만 경고를 발송합니다.{' '}
                {autoSwitchOnAlert ? '(자동스위칭 ON)' : '(자동스위칭 OFF: 사용자 승인 전 임의 교체 차단)'}
              </span>
              {modelHealth.recommended_next_model && (
                <span className="font-mono text-slate-300">
                  차기 대기 1순위: <strong className="text-sky-300">{modelHealth.recommended_next_model.model}</strong> (샤프 {modelHealth.recommended_next_model.sharpe})
                </span>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col sm:flex-row justify-center items-center gap-3 mb-4 sm:mb-6 flex-wrap">
        {/* 단일 1종목(100%) 집중 배지 (2종목·3종목 선택 삭제) */}
        <div className="bg-gray-800 px-3 py-2 rounded-lg flex items-center gap-2 shadow-lg border border-teal-500/40">
          <span className="text-xs sm:text-sm font-bold text-teal-400">🎯 포트폴리오 기준:</span>
          <span className="px-2.5 py-0.5 bg-teal-900/70 border border-teal-500/50 text-teal-200 rounded text-xs sm:text-sm font-extrabold">
            최상위 1종목 (100% 집중)
          </span>
        </div>

        {/* 5MA·20MA 정배열 기울기(+) 포지션 유지 & 급등 스위칭 억제 토글 */}
        <button
          type="button"
          onClick={() => {
            setTrendHoldEnabled((prev) => {
              const next = !prev;
              setHoldMode(next ? 'MA5_GT_MA20_SLOPE_POS' : 'NONE');
              return next;
            });
          }}
          title="5일 이동평균선이 20일 이동평균선 위에 있고 두 선의 기울기가 모두 플러스(+)이면 보유 포지션을 계속 유지하도록 스코어링 가점을 부여하고, 급등 종목 스위칭 변동성 위험을 억제합니다."
          className={`px-3 py-2 rounded-lg text-xs sm:text-sm font-extrabold border transition-all shadow-lg cursor-pointer flex items-center gap-1.5 ${
            trendHoldEnabled
              ? 'bg-emerald-900/80 border-emerald-400/70 text-emerald-200 hover:bg-emerald-800/80'
              : 'bg-gray-800 border-gray-600 text-gray-400 hover:text-white'
          }`}
        >
          <span>{trendHoldEnabled ? '🛡️' : '⚪'}</span>
          <span>5MA·20MA 정배열 추세유지 {trendHoldEnabled ? 'ON' : 'OFF'}</span>
        </button>

        {/* CASH 보유 기준 연수익률(%) 입력창 (디폴트 연 10% 이하 시 CASH 보유) */}
        <div className="bg-gray-800 px-3 py-2 rounded-lg flex items-center gap-1.5 shadow-lg border border-amber-500/50">
          <span className="text-xs sm:text-sm font-extrabold text-amber-400 whitespace-nowrap">🛡️ CASH 보유 기준: 연</span>
          <input
            type="number"
            step="1"
            value={cashThresholdInput}
            onChange={(e) => {
              setCashThresholdInput(e.target.value);
              const num = parseFloat(e.target.value);
              if (!isNaN(num)) {
                setCashThreshold(num);
              }
            }}
            onBlur={() => {
              const num = parseFloat(cashThresholdInput);
              const valid = isNaN(num) ? 10 : num;
              setCashThreshold(valid);
              setCashThresholdInput(String(valid));
            }}
            className="w-16 bg-gray-950 border border-amber-500/60 rounded px-2 py-0.5 text-center font-mono font-extrabold text-amber-200 text-xs sm:text-sm outline-none focus:border-amber-300"
          />
          <span className="text-xs sm:text-sm font-bold text-amber-200 whitespace-nowrap">% 이하 시 CASH 보유</span>
        </div>

        {/* 선택 기준 토글 */}
        <div className="bg-gray-800 p-1 rounded-lg flex flex-col sm:flex-row shadow-lg border border-gray-700 w-full sm:w-auto">
          <button
            onClick={() => setCriteria('momentum')}
            className={`w-full sm:w-auto px-4 sm:px-5 py-2 rounded-md text-xs sm:text-sm font-bold transition-colors ${
              criteria === 'momentum' 
                ? 'bg-blue-600 text-white shadow' 
                : 'text-gray-400 hover:text-white hover:bg-gray-700'
            }`}
          >
            🔥 단순수익률(모멘텀)
          </button>
          <button
            onClick={() => setCriteria('sharpe')}
            className={`w-full sm:w-auto px-4 sm:px-5 py-2 rounded-md text-xs sm:text-sm font-bold transition-colors ${
              criteria === 'sharpe' 
                ? 'bg-purple-600 text-white shadow' 
                : 'text-gray-400 hover:text-white hover:bg-gray-700'
            }`}
          >
            🛡️ 위험조정수익률(샤프지수)
          </button>
        </div>
      </div>


      {/* 시뮬레이션 기간별 성과 지표 (총수익률, 매매횟수, 수수료, 실질수익률) */}
      <div className="bg-gray-800 p-4 sm:p-5 rounded-lg shadow-lg border border-gray-700 space-y-3">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 pb-3 border-b border-gray-700">
          <div className="flex items-center space-x-2">
            <span className="text-lg sm:text-xl font-bold text-white">📊 시뮬레이션 기간별 성과 지표</span>
          </div>
          {/* 기간 선택 버튼 (모바일 및 데스크톱 반응형) */}
          <div className="flex flex-wrap gap-1 bg-gray-900 p-1 rounded-lg w-full sm:w-auto">
            {periodOptions.map(p => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={`flex-1 sm:flex-none px-2.5 py-1 text-xs sm:text-sm font-bold rounded-md transition-colors whitespace-nowrap ${
                  period === p 
                    ? 'bg-blue-600 text-white shadow' 
                    : 'text-gray-400 hover:text-white hover:bg-gray-700'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-4">
          <div className="bg-gray-900/70 p-3 sm:p-4 rounded-lg border border-gray-700/60">
            <div className="text-xs text-gray-400 font-medium">총수익률</div>
            <div className={`text-lg sm:text-2xl font-extrabold font-mono mt-1 ${simMetrics.totalReturn >= 0 ? 'text-green-400' : 'text-red-400'}`}>
              {simMetrics.totalReturn > 0 ? '+' : ''}{simMetrics.totalReturn.toFixed(2)}%
            </div>
          </div>
          <div className="bg-gray-900/70 p-3 sm:p-4 rounded-lg border border-gray-700/60">
            <div className="text-xs text-gray-400 font-medium">매매횟수</div>
            <div className="text-lg sm:text-2xl font-extrabold font-mono text-blue-400 mt-1">
              {simMetrics.tradeCount}회
            </div>
          </div>
          <div className="bg-gray-900/70 p-3 sm:p-4 rounded-lg border border-gray-700/60">
            <div className="text-xs text-gray-400 font-medium">수수료</div>
            <div className="text-lg sm:text-2xl font-extrabold font-mono text-yellow-400 mt-1">
              {simMetrics.totalFee.toFixed(2)}%
            </div>
          </div>
          <div className="bg-gray-900/70 p-3 sm:p-4 rounded-lg border border-gray-700/60">
            <div className="text-xs text-gray-400 font-medium">실질수익률</div>
            <div className={`text-lg sm:text-2xl font-extrabold font-mono mt-1 ${simMetrics.netReturn >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {simMetrics.netReturn > 0 ? '+' : ''}{simMetrics.netReturn.toFixed(2)}%
            </div>
          </div>
        </div>

        {/* 고급 성과 지표 (Advanced Metrics) */}
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 sm:gap-4">
          <div className="bg-gray-900/70 p-2 sm:p-3 rounded-lg border border-gray-700/60">
            <div className="text-[10px] sm:text-xs text-gray-400 font-medium">일평균수익률</div>
            <div className={`text-base sm:text-lg font-extrabold font-mono mt-1 ${simMetrics.dailyAvgPct >= 0 ? 'text-green-400' : 'text-red-400'}`}>
              {simMetrics.dailyAvgPct > 0 ? '+' : ''}{simMetrics.dailyAvgPct.toFixed(2)}%
            </div>
          </div>
          <div className="bg-gray-900/70 p-2 sm:p-3 rounded-lg border border-gray-700/60">
            <div className="text-[10px] sm:text-xs text-gray-400 font-medium">승률 (Hitting Ratio)</div>
            <div className="text-base sm:text-lg font-extrabold font-mono text-blue-400 mt-1">
              {simMetrics.hittingRatio.toFixed(1)}%
            </div>
          </div>
          <div className="bg-gray-900/70 p-2 sm:p-3 rounded-lg border border-gray-700/60">
            <div className="text-[10px] sm:text-xs text-gray-400 font-medium">MDD (최대낙폭)</div>
            <div className="text-base sm:text-lg font-extrabold font-mono text-red-400 mt-1">
              -{simMetrics.mddPct.toFixed(2)}%
            </div>
          </div>
          <div className="bg-gray-900/70 p-2 sm:p-3 rounded-lg border border-gray-700/60">
            <div className="text-[10px] sm:text-xs text-gray-400 font-medium">샤프 지수 (Sharpe)</div>
            <div className="text-base sm:text-lg font-extrabold font-mono text-purple-400 mt-1">
              {simMetrics.sharpeRatio.toFixed(2)}
            </div>
          </div>
          <div className="bg-gray-900/70 p-2 sm:p-3 rounded-lg border border-gray-700/60">
            <div className="text-[10px] sm:text-xs text-gray-400 font-medium">소르티노 (Sortino)</div>
            <div className="text-base sm:text-lg font-extrabold font-mono text-indigo-400 mt-1">
              {simMetrics.sortinoRatio.toFixed(2)}
            </div>
          </div>
          <div className="bg-gray-900/70 p-2 sm:p-3 rounded-lg border border-gray-700/60">
            <div className="text-[10px] sm:text-xs text-gray-400 font-medium">칼마 지수 (Calmar)</div>
            <div className="text-base sm:text-lg font-extrabold font-mono text-pink-400 mt-1">
              {simMetrics.calmarRatio.toFixed(2)}
            </div>
          </div>
        </div>
      </div>

      <div className="p-4 sm:p-6 bg-gradient-to-r from-blue-900 to-indigo-900 rounded-lg shadow-lg border border-blue-500">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-3 gap-3">
          <div>
            <h2 className="text-lg sm:text-2xl font-bold break-keep flex flex-wrap items-center gap-2">
              <span>🏆 추천 투자 포지션</span>
              {currentModel && (
                <span className="bg-blue-950/90 text-blue-200 text-xs sm:text-sm px-3 py-1 rounded-full border border-blue-400/50 font-mono shadow-md">
                  📌 현재 운용 모델: <strong className="text-white font-extrabold">{currentModel.model}</strong> (1일 <span className="text-blue-300 font-bold">{currentModel.weights.w1}%</span>, 5일 <span className="text-purple-300 font-bold">{currentModel.weights.w5}%</span>, 20일 <span className="text-amber-300 font-bold">{currentModel.weights.w20}%</span>)
                </span>
              )}
            </h2>
            <p className="text-xs text-blue-200 mt-1">
              모멘텀 수익률 대비 변동성 리스크 고려 포트폴리오
            </p>
          </div>
          <div className="mt-2 md:mt-0 w-full md:w-auto flex flex-wrap items-center gap-2">
            {(() => {
              const targetSummaryList = activeTargetItems.map((it: any) => {
                const qc = calcEtfOrderFromBudget(it.current_price);
                return { ticker: it.ticker, qty: qc.qty, estKrw: qc.estKrw };
              });
              const totalConvertedQty = targetSummaryList.reduce((acc, x) => acc + x.qty, 0);
              const convertedTargetLabel =
                targetSummaryList.length > 0
                  ? targetSummaryList.map((x) => `${x.ticker}(${x.qty.toLocaleString()}주)`).join(', ')
                  : 'CASH';
              const shortQtyLabel =
                targetSummaryList.length === 1
                  ? `${targetSummaryList[0].qty.toLocaleString()}주`
                  : targetSummaryList.length > 1
                  ? `총 ${totalConvertedQty.toLocaleString()}주`
                  : 'CASH';

              return (
                <>
                  {/* 주문 금액 직접 입력창 (디폴트 5,000만 원 · 가격대비 환산 주수 자동 계산) */}
                  <div className="flex flex-wrap items-center gap-1.5 bg-slate-950/90 border border-emerald-400/60 px-3 py-1.5 rounded-xl shadow-lg">
                    <span className="text-xs font-extrabold text-emerald-300 whitespace-nowrap">주문 금액:</span>
                    <input
                      type="text"
                      value={kisOrderBudgetKrw.toLocaleString()}
                      onChange={(e) => {
                        const raw = Number(e.target.value.replace(/[^0-9]/g, ''));
                        setKisOrderBudgetKrw(Math.max(0, raw));
                      }}
                      onBlur={() => {
                        const validBudget = Math.max(100000, kisOrderBudgetKrw || 50000000);
                        setKisOrderBudgetKrw(validBudget);
                        handleSaveKisEtfConfig({ order_budget_krw: validBudget });
                      }}
                      className="w-32 bg-slate-900 border border-emerald-500/50 rounded px-2.5 py-1 text-right font-mono font-extrabold text-white text-sm outline-none focus:border-emerald-300"
                    />
                    <span className="text-xs font-bold text-emerald-200 whitespace-nowrap">
                      원 (디폴트 5천만원 · 환산 <strong className="text-yellow-300 font-mono">{shortQtyLabel}</strong>)
                    </span>
                  </div>

                  {/* 미국장 마감 10분 전(15:50 ET) 최종신호 예약 자동주문 등록 버튼 */}
                  <button
                    type="button"
                    disabled={kisLoading}
                    onClick={() => handleExecuteKisEtfOrder('RESERVE_US_CLOSE', { budgetKrw: kisOrderBudgetKrw })}
                    className="w-full sm:w-auto bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-white px-4 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold shadow-xl transition-all flex flex-wrap items-center justify-center gap-1.5 border border-emerald-400/50 active:scale-95 cursor-pointer"
                  >
                    <span>📅</span>
                    <span>
                      {kisLoading
                        ? '예약/주문 처리중...'
                        : `미국장 마감 10분전(15:50 ET) 교체 자동주문 예약 (${formatKrwMan(kisOrderBudgetKrw)} · ${shortQtyLabel})`}
                    </span>
                    <span className="bg-black/40 px-2 py-0.5 text-[11px] rounded text-emerald-200 border border-emerald-400/30 font-mono">
                      보유: {kisAccount?.HeldDisplay || 'CASH'} → 타겟: {convertedTargetLabel}
                    </span>
                  </button>

                  {/* 현재 시그널로 즉시 모의체결 실행 버튼 */}
                  <button
                    type="button"
                    disabled={kisLoading}
                    onClick={() => handleExecuteKisEtfOrder('AUTO_ROTATE', { budgetKrw: kisOrderBudgetKrw, force: true })}
                    className="px-3.5 py-2.5 rounded-xl text-xs font-extrabold shadow-lg bg-amber-600/90 hover:bg-amber-500 text-white border border-amber-400/50 transition-all cursor-pointer"
                  >
                    ⚡ 즉시 모의체결 ({formatKrwMan(kisOrderBudgetKrw)} · {shortQtyLabel})
                  </button>

                  {/* 예약 자동매매 ON/OFF 토글 */}
                  <button
                    type="button"
                    onClick={() => {
                      const nextVal = !kisAutoTrade;
                      setKisAutoTrade(nextVal);
                      handleSaveKisEtfConfig({ auto_trade_enabled: nextVal, order_budget_krw: kisOrderBudgetKrw });
                    }}
                    className={`px-3.5 py-2.5 rounded-xl text-xs font-extrabold shadow-lg border transition-all cursor-pointer ${
                      kisAutoTrade
                        ? 'bg-emerald-950/90 border-emerald-400 text-emerald-300'
                        : 'bg-gray-900 border-gray-600 text-gray-400'
                    }`}
                  >
                    🤖 장마감 10분전 자동예약: {kisAutoTrade ? `ON (${formatKrwMan(kisOrderBudgetKrw)} · ${shortQtyLabel})` : 'OFF'}
                  </button>
                </>
              );
            })()}

            <button 
              onClick={() => setShowModelSwap(true)}
              className="w-full sm:w-auto bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white px-4 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold shadow-xl transition-all flex items-center justify-center gap-2 border border-blue-400/40 active:scale-95 cursor-pointer"
            >
              <span className="text-base">🔄</span>
              <span>모델 교체 & 리밸런싱</span>
              {currentModel && (
                <span className="bg-black/40 px-2 py-0.5 text-xs rounded text-blue-200 border border-blue-400/30 font-mono">
                  {currentModel.model} ({currentModel.weights.w1}/{currentModel.weights.w5}/{currentModel.weights.w20}%)
                </span>
              )}
            </button>
          </div>
        </div>

        {/* 모델 교체 및 성과 비교 모달 (Comparison Modal) */}
        {showModelSwap && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-6 overflow-y-auto">
            <div className="bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl max-w-5xl w-full max-h-[90vh] overflow-y-auto flex flex-col my-auto">
              
              {/* Modal Header */}
              <div className="p-4 sm:p-5 border-b border-gray-800 flex justify-between items-center bg-gray-900/90 sticky top-0 z-20">
                <div>
                  <h3 className="text-xl font-extrabold text-white flex items-center gap-2">
                    🔄 ETF 투자전략 모델 교체 & 성과 비교
                  </h3>
                  <p className="text-xs text-gray-400 mt-1">
                    현재 운용 중인 모델과 교체 후보 모델의 가중치 및 백테스트 성과 지표를 실시간 비교합니다.
                  </p>
                </div>
                <button
                  onClick={() => setShowModelSwap(false)}
                  className="text-gray-400 hover:text-white bg-gray-800 hover:bg-gray-700 w-8 h-8 rounded-full flex items-center justify-center transition-colors text-lg font-bold"
                >
                  ✕
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-4 sm:p-6 space-y-6">
                
                {/* 1. Model Selector Ribbon & Dropdown */}
                <div className="space-y-2">
                  <div className="text-xs font-bold text-gray-300 flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-sm font-extrabold text-blue-300">
                      <span>🎯</span> 교체할 후보 모델 선택 (총 {modelsList.length || 20}개 모델 제공)
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-gray-400">모델 바로 선택:</span>
                      <select
                        value={selectedSwapModel?.model || ''}
                        onChange={(e) => {
                          const target = modelsList.find((m: any) => m.model === e.target.value);
                          if (target) setSelectedSwapModel(target);
                        }}
                        className="bg-gray-800 border border-gray-600 text-white text-xs rounded-lg px-3 py-1.5 font-mono focus:outline-none focus:border-blue-400 cursor-pointer"
                      >
                        {modelsList.map((m: any) => (
                          <option key={m.model} value={m.model}>
                            {m.model} (1일:{m.weights.w1}% | 5일:{m.weights.w5}% | 20일:{m.weights.w20}%) — 수익률: {m.total_ret >= 0 ? '+' : ''}{m.total_ret.toFixed(1)}%
                          </option>
                        ))}
                      </select>
                      {modelsLoading && <span className="text-xs text-blue-400 animate-pulse">⏳ 로딩중...</span>}
                    </div>
                  </div>
                  
                  <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-thin scrollbar-thumb-gray-700">
                    {modelsList.map((m: any) => {
                      const isCurrent = currentModel && currentModel.model === m.model;
                      const isSelected = selectedSwapModel && selectedSwapModel.model === m.model;
                      return (
                        <button
                          key={m.model}
                          onClick={() => setSelectedSwapModel(m)}
                          className={`flex-shrink-0 px-3 py-2 rounded-xl text-left border transition-all min-w-[125px] cursor-pointer ${
                            isSelected
                              ? 'bg-blue-600 border-blue-400 text-white shadow-lg shadow-blue-900/50 scale-105 font-bold'
                              : isCurrent
                              ? 'bg-indigo-900/60 border-indigo-400 text-indigo-100'
                              : 'bg-gray-800/80 border-gray-700 text-gray-300 hover:bg-gray-700'
                          }`}
                        >
                          <div className="flex justify-between items-center">
                            <span className="font-bold text-xs">{m.model}</span>
                            {isCurrent && <span className="text-[10px] bg-indigo-500 text-white px-1 rounded font-bold">현재</span>}
                          </div>
                          <div className="text-[10px] opacity-90 mt-1 font-mono">
                            {m.weights.w1}/{m.weights.w5}/{m.weights.w20}%
                          </div>
                          <div className="text-[11px] font-extrabold mt-1 font-mono text-emerald-400">
                            {m.total_ret >= 0 ? '+' : ''}{m.total_ret.toFixed(1)}%
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Side-by-Side Comparison Cards */}
                {currentModel && selectedSwapModel && (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      
                      {/* Current Model Card */}
                      <div className="bg-gray-800/90 border border-gray-700 p-4 rounded-xl shadow space-y-3 relative overflow-hidden">
                        <div className="absolute top-0 right-0 bg-indigo-600 text-white text-[10px] font-bold px-3 py-1 rounded-bl-lg">
                          현재 적용 중인 모델
                        </div>
                        
                        <div className="text-lg font-bold text-indigo-300 flex items-center gap-2">
                          📌 {currentModel.model}
                        </div>

                        <div className="bg-gray-900/80 p-2.5 rounded-lg border border-gray-800 text-xs space-y-1">
                          <div className="text-gray-400">모멘텀 가중치 비율</div>
                          <div className="font-mono text-white font-bold flex gap-3 text-sm">
                            <span>1일: <strong className="text-blue-400">{currentModel.weights.w1}%</strong></span>
                            <span>5일: <strong className="text-purple-400">{currentModel.weights.w5}%</strong></span>
                            <span>20일: <strong className="text-amber-400">{currentModel.weights.w20}%</strong></span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                          <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
                            <span className="text-gray-400 text-[10px]">총수익률</span>
                            <div className={`font-bold text-sm ${currentModel.total_ret >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                              {currentModel.total_ret > 0 ? '+' : ''}{currentModel.total_ret.toFixed(2)}%
                            </div>
                          </div>
                          <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
                            <span className="text-gray-400 text-[10px]">실질수익률</span>
                            <div className={`font-bold text-sm ${currentModel.net_ret >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {currentModel.net_ret > 0 ? '+' : ''}{currentModel.net_ret.toFixed(2)}%
                            </div>
                          </div>
                          <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
                            <span className="text-gray-400 text-[10px]">샤프 지수 (Sharpe)</span>
                            <div className="font-bold text-sm text-purple-300">
                              {currentModel.sharpe.toFixed(2)}
                            </div>
                          </div>
                          <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
                            <span className="text-gray-400 text-[10px]">MDD (최대낙폭)</span>
                            <div className="font-bold text-sm text-red-400">
                              -{currentModel.mdd.toFixed(2)}%
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Selected Target Swap Model Card */}
                      <div className="bg-gradient-to-br from-blue-950/70 to-indigo-950/70 border border-blue-500/60 p-4 rounded-xl shadow space-y-3 relative overflow-hidden">
                        <div className="absolute top-0 right-0 bg-blue-600 text-white text-[10px] font-bold px-3 py-1 rounded-bl-lg">
                          교체할 후보 모델
                        </div>
                        
                        <div className="text-lg font-bold text-blue-300 flex items-center gap-2">
                          🔄 {selectedSwapModel.model}
                        </div>

                        <div className="bg-gray-900/80 p-2.5 rounded-lg border border-blue-900/50 text-xs space-y-1">
                          <div className="text-gray-400">모멘텀 가중치 비율</div>
                          <div className="font-mono text-white font-bold flex gap-3 text-sm">
                            <span>1일: <strong className="text-blue-400">{selectedSwapModel.weights.w1}%</strong></span>
                            <span>5일: <strong className="text-purple-400">{selectedSwapModel.weights.w5}%</strong></span>
                            <span>20일: <strong className="text-amber-400">{selectedSwapModel.weights.w20}%</strong></span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                          <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
                            <div className="flex justify-between items-center">
                              <span className="text-gray-400 text-[10px]">총수익률</span>
                              {(() => {
                                const diff = selectedSwapModel.total_ret - currentModel.total_ret;
                                return (
                                  <span className={`text-[10px] font-bold px-1 rounded ${diff >= 0 ? 'bg-green-900/60 text-green-300' : 'bg-red-900/60 text-red-300'}`}>
                                    {diff >= 0 ? '+' : ''}{diff.toFixed(2)}%p
                                  </span>
                                );
                              })()}
                            </div>
                            <div className={`font-bold text-sm ${selectedSwapModel.total_ret >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                              {selectedSwapModel.total_ret > 0 ? '+' : ''}{selectedSwapModel.total_ret.toFixed(2)}%
                            </div>
                          </div>

                          <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
                            <div className="flex justify-between items-center">
                              <span className="text-gray-400 text-[10px]">실질수익률</span>
                              {(() => {
                                const diff = selectedSwapModel.net_ret - currentModel.net_ret;
                                return (
                                  <span className={`text-[10px] font-bold px-1 rounded ${diff >= 0 ? 'bg-emerald-900/60 text-emerald-300' : 'bg-rose-900/60 text-rose-300'}`}>
                                    {diff >= 0 ? '+' : ''}{diff.toFixed(2)}%p
                                  </span>
                                );
                              })()}
                            </div>
                            <div className={`font-bold text-sm ${selectedSwapModel.net_ret >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {selectedSwapModel.net_ret > 0 ? '+' : ''}{selectedSwapModel.net_ret.toFixed(2)}%
                            </div>
                          </div>

                          <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
                            <div className="flex justify-between items-center">
                              <span className="text-gray-400 text-[10px]">샤프 지수</span>
                              {(() => {
                                const diff = selectedSwapModel.sharpe - currentModel.sharpe;
                                return (
                                  <span className={`text-[10px] font-bold px-1 rounded ${diff >= 0 ? 'bg-purple-900/60 text-purple-300' : 'bg-red-900/60 text-red-300'}`}>
                                    {diff >= 0 ? '+' : ''}{diff.toFixed(2)}
                                  </span>
                                );
                              })()}
                            </div>
                            <div className="font-bold text-sm text-purple-300">
                              {selectedSwapModel.sharpe.toFixed(2)}
                            </div>
                          </div>

                          <div className="bg-gray-900/60 p-2 rounded border border-gray-800">
                            <div className="flex justify-between items-center">
                              <span className="text-gray-400 text-[10px]">MDD</span>
                              {(() => {
                                const diff = selectedSwapModel.mdd - currentModel.mdd;
                                return (
                                  <span className={`text-[10px] font-bold px-1 rounded ${diff <= 0 ? 'bg-green-900/60 text-green-300' : 'bg-red-900/60 text-red-300'}`}>
                                    {diff >= 0 ? '+' : ''}{diff.toFixed(2)}%p
                                  </span>
                                );
                              })()}
                            </div>
                            <div className="font-bold text-sm text-red-400">
                              -{selectedSwapModel.mdd.toFixed(2)}%
                            </div>
                          </div>
                        </div>
                      </div>

                    </div>

                    {/* 3. Detailed Metrics Comparison Table */}
                    <div className="bg-gray-800/80 rounded-xl p-4 border border-gray-700 space-y-2">
                      <h4 className="text-sm font-bold text-gray-200 flex items-center gap-2">
                        📊 항목별 교체 전후 성과 세부 비교
                      </h4>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left border-collapse font-mono whitespace-nowrap">
                          <thead>
                            <tr className="bg-gray-900 text-gray-400 border-b border-gray-700">
                              <th className="p-2 font-sans">성과 항목</th>
                              <th className="p-2 text-right">현재 ({currentModel.model})</th>
                              <th className="p-2 text-right text-blue-300">교체후 ({selectedSwapModel.model})</th>
                              <th className="p-2 text-right">성과 변화량 (Diff)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-800">
                            <tr>
                              <td className="p-2 font-sans font-medium text-gray-300">가중치 (1일 / 5일 / 20일)</td>
                              <td className="p-2 text-right">{currentModel.weights.w1}% / {currentModel.weights.w5}% / {currentModel.weights.w20}%</td>
                              <td className="p-2 text-right text-blue-300 font-bold">{selectedSwapModel.weights.w1}% / {selectedSwapModel.weights.w5}% / {selectedSwapModel.weights.w20}%</td>
                              <td className="p-2 text-right text-gray-400 font-sans">가중치 변경</td>
                            </tr>
                            <tr>
                              <td className="p-2 font-sans font-medium text-gray-300">백테스트 총 수익률</td>
                              <td className="p-2 text-right font-bold">{currentModel.total_ret.toFixed(2)}%</td>
                              <td className="p-2 text-right font-bold text-blue-300">{selectedSwapModel.total_ret.toFixed(2)}%</td>
                              <td className="p-2 text-right">
                                {(() => {
                                  const diff = selectedSwapModel.total_ret - currentModel.total_ret;
                                  return (
                                    <span className={`font-bold ${diff >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                                      {diff >= 0 ? '+' : ''}{diff.toFixed(2)}%p
                                    </span>
                                  );
                                })()}
                              </td>
                            </tr>
                            <tr>
                              <td className="p-2 font-sans font-medium text-gray-300">실질 수익률 (수수료 반영)</td>
                              <td className="p-2 text-right font-bold text-emerald-400">{currentModel.net_ret.toFixed(2)}%</td>
                              <td className="p-2 text-right font-bold text-emerald-300">{selectedSwapModel.net_ret.toFixed(2)}%</td>
                              <td className="p-2 text-right">
                                {(() => {
                                  const diff = selectedSwapModel.net_ret - currentModel.net_ret;
                                  return (
                                    <span className={`font-bold ${diff >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                      {diff >= 0 ? '+' : ''}{diff.toFixed(2)}%p
                                    </span>
                                  );
                                })()}
                              </td>
                            </tr>
                            <tr>
                              <td className="p-2 font-sans font-medium text-gray-300">샤프 지수 (Sharpe Ratio)</td>
                              <td className="p-2 text-right">{currentModel.sharpe.toFixed(2)}</td>
                              <td className="p-2 text-right text-purple-300 font-bold">{selectedSwapModel.sharpe.toFixed(2)}</td>
                              <td className="p-2 text-right">
                                {(() => {
                                  const diff = selectedSwapModel.sharpe - currentModel.sharpe;
                                  return (
                                    <span className={`font-bold ${diff >= 0 ? 'text-purple-400' : 'text-red-400'}`}>
                                      {diff >= 0 ? '+' : ''}{diff.toFixed(2)}
                                    </span>
                                  );
                                })()}
                              </td>
                            </tr>
                            <tr>
                              <td className="p-2 font-sans font-medium text-gray-300">MDD (최대 낙폭)</td>
                              <td className="p-2 text-right text-red-400">-{currentModel.mdd.toFixed(2)}%</td>
                              <td className="p-2 text-right text-red-400 font-bold">-{selectedSwapModel.mdd.toFixed(2)}%</td>
                              <td className="p-2 text-right">
                                {(() => {
                                  const diff = selectedSwapModel.mdd - currentModel.mdd;
                                  return (
                                    <span className={`font-bold ${diff <= 0 ? 'text-green-400' : 'text-red-400'}`}>
                                      {diff >= 0 ? '+' : ''}{diff.toFixed(2)}%p
                                    </span>
                                  );
                                })()}
                              </td>
                            </tr>
                            <tr>
                              <td className="p-2 font-sans font-medium text-gray-300">매매 승률 (Win Rate)</td>
                              <td className="p-2 text-right">{currentModel.win_rate.toFixed(1)}%</td>
                              <td className="p-2 text-right text-blue-300 font-bold">{selectedSwapModel.win_rate.toFixed(1)}%</td>
                              <td className="p-2 text-right">
                                {(() => {
                                  const diff = selectedSwapModel.win_rate - currentModel.win_rate;
                                  return (
                                    <span className={`font-bold ${diff >= 0 ? 'text-blue-400' : 'text-red-400'}`}>
                                      {diff >= 0 ? '+' : ''}{diff.toFixed(1)}%p
                                    </span>
                                  );
                                })()}
                              </td>
                            </tr>
                            <tr>
                              <td className="p-2 font-sans font-medium text-gray-300">최근 3개월 수익률</td>
                              <td className="p-2 text-right">{currentModel.ret_3m.toFixed(2)}%</td>
                              <td className="p-2 text-right text-blue-300 font-bold">{selectedSwapModel.ret_3m.toFixed(2)}%</td>
                              <td className="p-2 text-right">
                                {(() => {
                                  const diff = selectedSwapModel.ret_3m - currentModel.ret_3m;
                                  return (
                                    <span className={`font-bold ${diff >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                                      {diff >= 0 ? '+' : ''}{diff.toFixed(2)}%p
                                    </span>
                                  );
                                })()}
                              </td>
                            </tr>
                            <tr>
                              <td className="p-2 font-sans font-medium text-gray-300">최근 6개월 수익률</td>
                              <td className="p-2 text-right">{currentModel.ret_6m.toFixed(2)}%</td>
                              <td className="p-2 text-right text-blue-300 font-bold">{selectedSwapModel.ret_6m.toFixed(2)}%</td>
                              <td className="p-2 text-right">
                                {(() => {
                                  const diff = selectedSwapModel.ret_6m - currentModel.ret_6m;
                                  return (
                                    <span className={`font-bold ${diff >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                                      {diff >= 0 ? '+' : ''}{diff.toFixed(2)}%p
                                    </span>
                                  );
                                })()}
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* 4. Strategy Return Comparison Chart */}
                    {compareChartData.length > 0 && (
                      <div className="bg-gray-800/80 rounded-xl p-4 border border-gray-700 space-y-2">
                        <div className="flex flex-wrap justify-between items-center gap-2">
                          <h4 className="text-sm font-bold text-gray-200">
                            📈 모델간 누적 수익률 추이 & KOSPI 비교 ({period} · Base = 100)
                          </h4>
                          <div className="flex flex-wrap gap-3 text-xs font-bold">
                            <span className="text-indigo-400">■ 현재: {currentModel.model}</span>
                            <span className="text-amber-400">■ 교체: {selectedSwapModel.model}</span>
                            <span className="text-emerald-400">■ 벤치마크: KOSPI 지수</span>
                          </div>
                        </div>
                        <div className="h-[240px] w-full text-xs">
                          <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={compareChartData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
                              <XAxis dataKey="date" stroke="#9ca3af" minTickGap={40} />
                              <YAxis domain={['auto', 'auto']} stroke="#9ca3af" />
                              <Tooltip
                                contentStyle={{ backgroundColor: '#111827', borderColor: '#374151', borderRadius: '8px' }}
                                formatter={(val: any, name: any) => [
                                  `${Number(val).toFixed(2)} (${Number(val) >= 100 ? '+' : ''}${(Number(val) - 100).toFixed(2)}%)`,
                                  name,
                                ]}
                              />
                              <Line type="monotone" dataKey="currModelVal" name={`[현재] ${currentModel.model}`} stroke="#818cf8" strokeWidth={2.5} dot={false} />
                              <Line type="monotone" dataKey="swapModelVal" name={`[교체] ${selectedSwapModel.model}`} stroke="#fbbf24" strokeWidth={2.5} dot={false} />
                              <Line type="monotone" dataKey="KOSPI" name="[벤치마크] KOSPI 지수" stroke="#10b981" strokeWidth={2} strokeDasharray="5 5" dot={false} />
                            </LineChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Modal Footer Actions */}
              <div className="p-4 sm:p-5 border-t border-gray-800 bg-gray-900/95 flex flex-col sm:flex-row justify-between items-center gap-4 sticky bottom-0 z-20 shadow-2xl">
                <div className="text-xs text-gray-300 text-center sm:text-left space-y-1">
                  {selectedSwapModel && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="bg-blue-900/60 border border-blue-500/40 text-blue-200 px-2.5 py-1 rounded font-mono font-bold">
                        🎯 교체 대상: <strong>{selectedSwapModel.model}</strong>
                      </span>
                      <span className="text-gray-300 font-mono">
                        (비중 1일: <strong className="text-blue-400">{selectedSwapModel.weights.w1}%</strong> | 5일: <strong className="text-purple-400">{selectedSwapModel.weights.w5}%</strong> | 20일: <strong className="text-amber-400">{selectedSwapModel.weights.w20}%</strong>)
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex gap-3 w-full sm:w-auto">
                  <button
                    onClick={() => setShowModelSwap(false)}
                    className="px-4 py-2.5 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-xl text-sm font-bold transition-colors cursor-pointer"
                  >
                    취소
                  </button>
                  <button
                    disabled={!selectedSwapModel}
                    onClick={() => handleApplyModelSwap()}
                    className="flex-1 sm:flex-none px-6 py-2.5 bg-gradient-to-r from-blue-600 via-emerald-600 to-teal-600 hover:from-blue-500 hover:to-teal-500 text-white rounded-xl text-sm font-extrabold shadow-xl transition-all disabled:opacity-50 active:scale-95 flex items-center justify-center gap-2 border border-emerald-400/40 cursor-pointer"
                  >
                    <span>💾</span>
                    <span>{selectedSwapModel?.model || '선택 모델'} 교체 저장 & 시뮬레이션 재계산</span>
                  </button>
                </div>
              </div>

            </div>
          </div>
        )}
        {/* 상위 Top N 추천 포트폴리오 리스트 */}
        <div className="my-4">
          <div className="text-sm font-bold text-blue-200 mb-2 flex items-center gap-2">
            <span>🎯 상위 {topN}개 분산 투자 추천 포트폴리오</span>
            <span className="text-xs text-blue-300 font-normal">(동등 비중 각 {(100 / topN).toFixed(1)}%)</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {data.slice(0, topN).map((item: any, idx: number) => {
              const isItemCash = item.final_score <= 0.0;
              return (
                <div key={item.ticker || idx} className="bg-gray-900/90 border border-blue-400/40 p-3.5 rounded-lg shadow space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-bold px-2 py-0.5 rounded bg-blue-600 text-white">
                      RANK #{idx + 1} ({isItemCash ? '0.0%' : `${(100 / topN).toFixed(1)}%`})
                    </span>
                    <span className="text-xs font-mono text-purple-300 font-bold">
                      {criteria === 'sharpe'
                        ? `최종점수: ${item.final_score.toFixed(2)} (Sharpe ${item.sharpe_ratio.toFixed(2)})`
                        : `최종점수: ${item.final_score.toFixed(2)}`}
                    </span>
                  </div>

                  {!isItemCash && item.trend_status_label && (
                    <div className={`text-[11px] font-bold px-2 py-1 rounded border flex items-center justify-between gap-1 ${
                      item.is_trend_hold_protected
                        ? 'bg-emerald-950/70 border-emerald-500/50 text-emerald-300'
                        : item.trend_aligned
                        ? 'bg-cyan-950/60 border-cyan-500/40 text-cyan-200'
                        : 'bg-gray-800/80 border-gray-700 text-gray-300'
                    }`}>
                      <span className="truncate">{item.trend_status_label}</span>
                      {typeof item.trend_net_adjustment === 'number' && item.trend_net_adjustment !== 0 && (
                        <span className={`font-mono shrink-0 ${item.trend_net_adjustment > 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
                          {item.trend_net_adjustment > 0 ? '+' : ''}{item.trend_net_adjustment.toFixed(2)}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="text-2xl font-extrabold text-yellow-400 flex items-center gap-2">
                    {isItemCash ? (
                      <span className="text-gray-400 text-lg">CASH <span className="text-xs text-gray-500 font-normal">(현금 방어)</span></span>
                    ) : (
                      <>
                        <span>{item.ticker}</span>
                        <span className="text-xs font-normal text-gray-300">({item.name})</span>
                      </>
                    )}
                  </div>

                  {!isItemCash && (
                    <>
                      <div className="grid grid-cols-2 gap-2 text-xs font-mono pt-1 border-t border-gray-800">
                        <div>
                          <span className="text-gray-400 block text-[10px]">실시간 현재가 (USD)</span>
                          <span className="text-white font-bold">${item.current_price.toFixed(2)}</span>
                        </div>
                        <div>
                          <span className="text-gray-400 block text-[10px]">1일 수익률</span>
                          <span className={`font-bold ${item.return_1d >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                            {item.return_1d > 0 ? '+' : ''}{item.return_1d.toFixed(2)}%
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 block text-[10px]">5일 수익률</span>
                          <span className={`font-bold ${item.return_5d >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                            {item.return_5d > 0 ? '+' : ''}{item.return_5d.toFixed(2)}%
                          </span>
                        </div>
                        <div>
                          <span className="text-gray-400 block text-[10px]">20일 수익률</span>
                          <span className={`font-bold ${item.return_20d >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                            {item.return_20d > 0 ? '+' : ''}{item.return_20d.toFixed(2)}%
                          </span>
                        </div>
                      </div>
                      <div className="pt-2 space-y-2 border-t border-gray-800/80">
                        {(() => {
                          const qCalc = calcEtfOrderFromBudget(item.current_price);
                          return (
                            <>
                              <div className="bg-slate-950/90 border border-emerald-500/40 rounded-lg p-2 space-y-1 text-[11px] font-mono">
                                <div className="flex items-center justify-between">
                                  <span className="text-slate-400">배정 한도 ({(100 / topN).toFixed(0)}%):</span>
                                  <span className="text-emerald-300 font-bold">
                                    {qCalc.allocKrw.toLocaleString()}원
                                  </span>
                                </div>
                                <div className="flex items-center justify-between">
                                  <span className="text-slate-400">산출 주문수량 (초과금지):</span>
                                  <span className="text-yellow-300 font-extrabold text-xs">
                                    {qCalc.qty.toLocaleString()}주 <span className="text-[10px] text-slate-400 font-normal">(1주≈{qCalc.priceKrw.toLocaleString()}원)</span>
                                  </span>
                                </div>
                                <div className="flex items-center justify-between border-t border-slate-800 pt-1">
                                  <span className="text-slate-400">실제 주문금액:</span>
                                  <span className="text-white font-bold">
                                    {qCalc.estKrw.toLocaleString()}원 <span className="text-sky-300">(${qCalc.estUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})</span>
                                  </span>
                                </div>
                              </div>
                              <div className="flex items-center justify-between gap-1.5">
                                <button
                                  type="button"
                                  disabled={kisLoading || qCalc.qty <= 0}
                                  onClick={() =>
                                    handleExecuteKisEtfOrder('RESERVE_US_CLOSE', {
                                      budgetKrw: kisOrderBudgetKrw,
                                    })
                                  }
                                  className="flex-1 px-2 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-extrabold shadow cursor-pointer"
                                >
                                  📅 장마감 10분전 예약 ({qCalc.qty.toLocaleString()}주)
                                </button>
                                <button
                                  type="button"
                                  disabled={kisLoading || qCalc.qty <= 0}
                                  onClick={() =>
                                    handleExecuteKisEtfOrder('MANUAL_ORDER', {
                                      ticker: item.ticker,
                                      side: 'BUY',
                                      qty: qCalc.qty,
                                      budgetKrw: kisOrderBudgetKrw,
                                    })
                                  }
                                  className="px-2.5 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-[11px] font-extrabold shadow cursor-pointer"
                                >
                                  🇺🇸 즉시 종가매수 ({qCalc.qty.toLocaleString()}주)
                                </button>
                              </div>
                            </>
                          );
                        })()}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* 🏦 회원별 개별 증권사 계좌 연동 & 미국장 마감 10분 전(15:50 ET) 최종신호 예약 자동주문 센터 (디폴트 100주) */}
        {effectiveUserId !== 'admin' && !kisAccount?.config?.is_connected ? (
          <div className="mt-4 bg-slate-950/95 border-2 border-indigo-500/60 rounded-xl p-5 space-y-4 shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-1 rounded-full bg-indigo-500/20 border border-indigo-500/40 text-indigo-300 text-xs font-extrabold">
                    🔒 개인별 독립 증권사 계좌 운용 센터 ({userName || effectiveUserId}님 전용 · 타 회원 비공개)
                  </span>
                  <span className="px-2.5 py-1 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-bold">
                    현재 상태: 증권사 계좌 미연결
                  </span>
                </div>
                <p className="text-xs text-slate-300">
                  회원님의 트레이딩 기록과 증권사 계좌는 <strong>다른 회원에게 절대 노출되지 않으며 본인과 관리자만 확인 가능</strong>합니다. 본인 명의의 증권사 계좌(한국투자증권·키움·미래에셋·삼성·NH·KB·토스 등 모의/실전계좌)를 연결하면 미국 주식시장 마감 10분 전(15:50 ET) 자동 교체매매 및 개별 수익률 원장을 독립적으로 운용하실 수 있습니다.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={priceRefreshing}
                  onClick={handleForceRefreshEtfPrices}
                  className="px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-extrabold shadow cursor-pointer"
                >
                  ⚡ {priceRefreshing ? '시세 갱신중...' : '실시간 ETF 현재가 업데이트'}
                </button>
                {onOpenAccountModal && (
                  <button
                    type="button"
                    onClick={onOpenAccountModal}
                    className="px-4 py-2 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-extrabold shadow-lg cursor-pointer"
                  >
                    🏦 내 증권사 계좌 연결 및 API 설정 열기
                  </button>
                )}
              </div>
            </div>

            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 flex flex-wrap items-end justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-slate-400 mb-1 text-[11px]">내 증권사 선택</label>
                  <select
                    value={kisBrokerCode}
                    onChange={(e) => setKisBrokerCode(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-white font-bold"
                  >
                    <option value="KIS">한국투자증권 (KIS)</option>
                    <option value="KIWOOM">키움증권 (영웅문)</option>
                    <option value="MIRAE">미래에셋증권 (M-STOCK)</option>
                    <option value="SAMSUNG">삼성증권 (mPOP)</option>
                    <option value="NH">NH투자증권 (나무/QV)</option>
                    <option value="KB">KB증권 (M-able)</option>
                    <option value="DAISHIN">대신증권 (크레온)</option>
                    <option value="TOSS">토스증권</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1 text-[11px]">운용 구분</label>
                  <select
                    value={kisMode}
                    onChange={(e) => setKisMode(e.target.value as 'PAPER' | 'LIVE')}
                    className="bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-emerald-300 font-bold"
                  >
                    <option value="PAPER">🧪 모의계좌 (PAPER)</option>
                    <option value="LIVE">🔥 실전계좌 (LIVE)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-400 mb-1 text-[11px]">내 계좌번호 (8~12자리)</label>
                  <input
                    type="text"
                    maxLength={12}
                    placeholder="예: 50123456"
                    value={kisCano}
                    onChange={(e) => setKisCano(e.target.value)}
                    className="w-36 bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1 text-[11px]">상품코드</label>
                  <input
                    type="text"
                    maxLength={4}
                    value={kisPrdt}
                    onChange={(e) => setKisPrdt(e.target.value)}
                    className="w-16 bg-slate-950 border border-slate-700 rounded px-2 py-1.5 text-white font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-emerald-300 font-bold mb-1 text-[11px]">총 주문 한도 금액 (디폴트 5,000만 원)</label>
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={kisOrderBudgetKrw.toLocaleString()}
                      onChange={(e) => {
                        const raw = Number(e.target.value.replace(/[^0-9]/g, ''));
                        setKisOrderBudgetKrw(Math.max(0, raw));
                      }}
                      className="w-32 bg-slate-950 border border-emerald-500/70 rounded px-2.5 py-1.5 text-emerald-300 font-mono font-extrabold text-right"
                    />
                    <span className="text-slate-300 font-bold">원</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={kisLoading}
                  onClick={() => {
                    if (!kisCano.trim()) {
                      alert('연결하실 본인 증권사 계좌번호를 입력해주세요.');
                      return;
                    }
                    handleSaveKisEtfConfig({
                      broker_code: kisBrokerCode,
                      mode: kisMode,
                      cano: kisCano.trim(),
                      acnt_prdt_cd: kisPrdt.trim() || '01',
                      order_budget_krw: Math.max(100000, kisOrderBudgetKrw || 50000000),
                      is_connected: true,
                    });
                  }}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold shadow cursor-pointer"
                >
                  🔗 내 개별 트레이딩 계좌 즉시 연결하기
                </button>
              </div>
            </div>
          </div>
        ) : (
        <div className="mt-4 bg-slate-950/95 border-2 border-emerald-500/50 rounded-xl p-4 space-y-4 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-extrabold">
                  🏦 {kisAccount?.config?.broker_name || '한국투자증권 (KIS)'} {kisMode === 'LIVE' ? '실전계좌' : '모의계좌'} 연동 · 미국장 마감 10분 전(15:50 ET) 예약 자동주문 센터
                </span>
                <span className="px-2.5 py-1 rounded bg-indigo-500/20 border border-indigo-500/40 text-indigo-200 text-xs font-mono font-bold">
                  계좌: {kisCano}-{kisPrdt} ({effectiveUserId === 'admin' ? '관리자 전용' : `${userName || effectiveUserId}님 독립계좌 · 비공개`})
                </span>
                <span className="px-2.5 py-1 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-mono font-bold">
                  총 주문 한도: {kisOrderBudgetKrw.toLocaleString()}원 (디폴트 5,000만 원 · 초과 금지) | 환율: {usdKrwRate.toLocaleString()}원/$ | 장마감 10분 전({kisAccount?.market_session?.auto_close_order_time_kst || '15:50 ET'}) 예약자동주문 {kisAutoTrade ? 'ON' : 'OFF'}
                </span>
              </div>
              <p className="text-[11px] text-slate-300">
                미국 주식시장 정규장 마감 <strong>10분 전(15:50 ET / 한국시간 동절기 05:50·서머타임 04:50)</strong>까지 집계된 최종 시그널로 <strong>기존 보유 ETF는 전량 매도(SELL)하고, 새로 선정된 추천 ETF는 총 주문 한도 금액({kisOrderBudgetKrw.toLocaleString()}원, 디폴트 5,000만 원)을 넘지 않도록 각 ETF 가격으로 나눈 수량만큼 미국장 종가체결 시스템(MOC 33 / 모의계좌 종가지정가 00 자동연동)으로 동시 예약 자동매수(BUY)</strong>합니다.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onOpenAccountModal && (
                <button
                  type="button"
                  onClick={onOpenAccountModal}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold shadow cursor-pointer flex items-center gap-1"
                >
                  <span>🏦</span>
                  <span>내 증권사 계좌/API 설정</span>
                </button>
              )}
              <button
                type="button"
                disabled={priceRefreshing}
                onClick={handleForceRefreshEtfPrices}
                className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-extrabold shadow cursor-pointer flex items-center gap-1.5"
              >
                <span>⚡</span>
                <span>{priceRefreshing ? '시세 갱신중...' : '실시간 ETF 현재가 즉시 업데이트'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextMode = 'PAPER';
                  setKisMode(nextMode);
                  handleSaveKisEtfConfig({ mode: nextMode });
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer ${
                  kisMode === 'PAPER'
                    ? 'bg-emerald-500 text-slate-950 shadow'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                🧪 모의계좌 (PAPER)
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextMode = 'LIVE';
                  setKisMode(nextMode);
                  handleSaveKisEtfConfig({ mode: nextMode });
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer ${
                  kisMode === 'LIVE'
                    ? 'bg-rose-600 text-white shadow'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                🔥 실전계좌 (LIVE)
              </button>
            </div>
          </div>

          {/* 1. 현재 보유 포지션 vs 당일 추천 타겟 vs 미국장 마감 10분 전(15:50 ET) 예약 교체 판정 3단 요약 카드 */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3.5 space-y-1.5">
              <div className="flex items-center justify-between text-slate-400 text-[11px]">
                <span>① 현재 내 계좌 보유 ETF (교체 시 전량 매도 대상)</span>
                <span className="font-mono text-emerald-300">
                  계좌: {kisCano}-{kisPrdt}
                </span>
              </div>
              <div className="text-lg font-extrabold text-white font-mono">
                {kisAccount?.HeldDisplay || '미보유 (CASH)'}
              </div>
              {kisAccount?.holdings && kisAccount.holdings.length > 0 ? (
                <div className="space-y-1 pt-1 border-t border-slate-800 font-mono text-[11px]">
                  {kisAccount.holdings.map((h: any) => (
                    <div key={h.ticker} className="flex items-center justify-between">
                      <span className="text-yellow-300 font-bold">
                        {h.ticker} ({h.exchange_cd}) · {h.qty.toLocaleString()}주
                      </span>
                      <span className="text-slate-300">
                        평단 ${Number(h.avg_buy_price_usd).toFixed(2)} → 현재{' '}
                        <strong className="text-white">${Number(h.curr_price_usd).toFixed(2)}</strong> (
                        <strong className={h.eval_pnl_usd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {h.eval_pnl_usd >= 0 ? '+' : ''}${Number(h.eval_pnl_usd).toFixed(2)} /{' '}
                          {h.eval_pnl_pct >= 0 ? '+' : ''}
                          {Number(h.eval_pnl_pct).toFixed(2)}%
                        </strong>
                        )
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-slate-400">
                  현재 보유 중인 미국 ETF가 없습니다. 예약 또는 즉시 실행 시 총 {formatKrwMan(kisOrderBudgetKrw)} 한도 내 추천 ETF가 편입됩니다.
                </div>
              )}
            </div>

            <div className="bg-slate-900/90 border border-blue-500/40 rounded-xl p-3.5 space-y-1.5">
              <div className="flex items-center justify-between text-slate-400 text-[11px]">
                <span>② 장마감 10분 전(15:50 ET) 매수 타겟 ({formatKrwMan(kisOrderBudgetKrw)} 한도 내 수량 산출)</span>
                <span className="font-mono text-sky-300">
                  시세기준: {topETF?.quote_updated_at || topETF?.last_updated || '-'}
                </span>
              </div>
              <div className="text-lg font-extrabold text-yellow-300 font-mono">
                {activeTargetItems.length > 0
                  ? activeTargetItems
                      .map((it: any) => `${it.ticker}(${calcEtfOrderFromBudget(it.current_price).qty.toLocaleString()}주)`)
                      .join(', ')
                  : 'CASH (현금 방어)'}
              </div>
              <div className="text-[11px] text-slate-300 font-mono space-y-0.5">
                {activeTargetItems.length > 0 ? (
                  activeTargetItems.map((t: any) => {
                    const qc = calcEtfOrderFromBudget(t.current_price);
                    return (
                      <div key={t.ticker}>
                        • <strong>{t.ticker}</strong>: 현재가{' '}
                        <strong className="text-emerald-300">${Number(t.current_price).toFixed(2)}</strong> (≈{qc.priceKrw.toLocaleString()}원) ➔ 주문수량{' '}
                        <strong className="text-amber-300">{qc.qty.toLocaleString()}주</strong> ({qc.estKrw.toLocaleString()}원 / ${qc.estUsd.toLocaleString()})
                      </div>
                    );
                  })
                ) : (
                  <span>모멘텀/샤프 스코어 0 이하로 전량 현금(CASH) 방어 구간입니다.</span>
                )}
              </div>
            </div>

            <div className="bg-slate-900/90 border border-amber-500/40 rounded-xl p-3.5 space-y-1.5">
              <div className="flex items-center justify-between text-slate-400 text-[11px]">
                <span>③ 장마감 10분 전(15:50 ET) 동시 주문(매도+매수) &amp; Holding 판정</span>
                <span className="font-mono text-amber-300">
                  {kisAccount?.market_session?.et_time_str || 'US Market'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold font-mono border ${
                    kisAccount?.rotation_needed
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200 animate-pulse'
                      : 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                  }`}
                >
                  {kisAccount?.rotation_needed ? '⚡ ROTATION (매도+매수 동시주문)' : '🟢 Holding (현재 보유 ETF 유지)'}
                </span>
                <span
                  className={`text-xs font-extrabold ${
                    kisAccount?.rotation_needed ? 'text-amber-300' : 'text-emerald-300'
                  }`}
                >
                  {kisAccount?.signal_status_label || '시그널 상태 조회 중...'}
                </span>
              </div>
              <div className="bg-slate-950/90 border border-slate-800 rounded-lg p-2 text-[11px] font-mono space-y-1">
                {kisAccount?.rotation_needed ? (
                  <>
                    <div className="text-rose-300 font-bold">
                      📤 [동시 매도(SELL) ETF]:{' '}
                      {kisAccount?.sell_plan && kisAccount.sell_plan.length > 0
                        ? kisAccount.sell_plan
                            .map((s: any) => `${s.ticker} ${Number(s.qty).toLocaleString()}주(@$${Number(s.est_price_usd || 0).toFixed(2)})`)
                            .join(', ')
                        : '매도 대상 없음 (신규 진입)'}
                    </div>
                    <div className="text-emerald-300 font-bold">
                      📥 [동시 매수(BUY) ETF]:{' '}
                      {kisAccount?.buy_plan && kisAccount.buy_plan.length > 0
                        ? kisAccount.buy_plan
                            .map((b: any) => `${b.ticker} ${Number(b.qty).toLocaleString()}주(@$${Number(b.est_price_usd || 0).toFixed(2)})`)
                            .join(', ')
                        : 'CASH (현금 보유)'}
                    </div>
                  </>
                ) : (
                  <div className="text-emerald-300 font-bold">
                    🟢 [Holding 상태]: 기존 보유 ETF({kisAccount?.HeldDisplay || 'CASH'})와 오늘 추천 ETF가 동일하므로 매도/매수 없이 Holding(보유 유지)합니다.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 2. 계좌번호 · 총 주문 한도 금액 입력(디폴트 5천만원) · 미국장 종가체결 방식 · 장마감 10분 전 예약 자동주문 컨트롤 바 */}
          <div className="flex flex-wrap items-end justify-between gap-3 bg-slate-900/90 border border-slate-800 rounded-xl p-3 text-xs">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-slate-400 mb-1 text-[11px]">내 계좌번호(8~12자리)</label>
                <input
                  type="text"
                  maxLength={12}
                  value={kisCano}
                  onChange={(e) => setKisCano(e.target.value)}
                  className="w-28 bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1 text-[11px]">상품코드(종합=01)</label>
                <input
                  type="text"
                  maxLength={2}
                  value={kisPrdt}
                  onChange={(e) => setKisPrdt(e.target.value)}
                  className="w-16 bg-slate-950 border border-slate-700 rounded px-2 py-1.5 text-white font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-emerald-300 font-bold mb-1 text-[11px]">
                  총 주문 한도 금액 입력 (디폴트 5,000만 원 · 한도 내 ETF 가격으로 나눠 수량 주문)
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    value={kisOrderBudgetKrw.toLocaleString()}
                    onChange={(e) => {
                      const raw = Number(e.target.value.replace(/[^0-9]/g, ''));
                      setKisOrderBudgetKrw(Math.max(0, raw));
                    }}
                    className="w-36 bg-slate-950 border-2 border-emerald-500/70 rounded px-2.5 py-1.5 text-emerald-300 font-mono font-extrabold text-sm text-right"
                  />
                  <span className="text-slate-200 font-bold mr-1">원</span>
                  {[
                    { label: '1,000만', val: 10000000 },
                    { label: '3,000만', val: 30000000 },
                    { label: '5,000만(기본)', val: 50000000 },
                    { label: '1억', val: 100000000 },
                    { label: '2억', val: 200000000 },
                  ].map((bPreset) => (
                    <button
                      key={bPreset.val}
                      type="button"
                      onClick={() => {
                        setKisOrderBudgetKrw(bPreset.val);
                        handleSaveKisEtfConfig({ order_budget_krw: bPreset.val });
                      }}
                      className={`px-2 py-1 rounded text-[11px] font-mono font-bold cursor-pointer border ${
                        kisOrderBudgetKrw === bPreset.val
                          ? 'bg-emerald-600 text-white border-emerald-400'
                          : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                      }`}
                    >
                      {bPreset.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-amber-300 font-bold mb-1 text-[11px]">
                  미국주식 종가체결 주문유형
                </label>
                <select
                  value={kisOrdDvsn}
                  onChange={(e) => setKisOrdDvsn(e.target.value)}
                  className="bg-slate-950 border border-amber-500/50 rounded px-2.5 py-1.5 text-amber-200 font-bold"
                >
                  <option value="33">33: 미국장 종가체결 (MOC · 장마감 10분전 15:50 ET 최종신호)</option>
                  <option value="34">34: 미국장 마감지정가 (LOC · 유리한 종가체결)</option>
                  <option value="00">00: 미국장 현재가/종가 지정가 체결</option>
                </select>
              </div>
              <label className="flex items-center gap-1.5 text-emerald-300 font-extrabold cursor-pointer pb-1.5">
                <input
                  type="checkbox"
                  checked={kisAutoTrade}
                  onChange={(e) => {
                    const nextVal = e.target.checked;
                    setKisAutoTrade(nextVal);
                    handleSaveKisEtfConfig({ auto_trade_enabled: nextVal, order_budget_krw: kisOrderBudgetKrw });
                  }}
                />
                <span>미국장 마감 10분 전(15:50 ET) 최종신호 예약 자동매매 ({formatKrwMan(kisOrderBudgetKrw)} 한도)</span>
              </label>
              <button
                type="button"
                disabled={kisLoading}
                onClick={() => handleSaveKisEtfConfig({ order_budget_krw: kisOrderBudgetKrw })}
                className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-bold cursor-pointer"
              >
                💾 금액/설정 저장
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={kisLoading}
                onClick={() =>
                  handleExecuteKisEtfOrder('RESERVE_US_CLOSE', {
                    budgetKrw: kisOrderBudgetKrw,
                  })
                }
                className="px-4 py-2 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-white font-extrabold shadow-lg cursor-pointer"
              >
                {kisLoading
                  ? '처리중...'
                  : `📅 미국장 마감 10분전(15:50 ET) 교체 자동주문 예약 등록 (${formatKrwMan(kisOrderBudgetKrw)} 한도)`}
              </button>
              <button
                type="button"
                disabled={kisLoading}
                onClick={() =>
                  handleExecuteKisEtfOrder('AUTO_ROTATE', {
                    budgetKrw: kisOrderBudgetKrw,
                    force: true,
                  })
                }
                className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-extrabold shadow-lg cursor-pointer"
              >
                {kisAccount?.rotation_needed
                  ? `⚡ 매도ETF + 매수ETF 동시 종가주문 즉시 실행 (${formatKrwMan(kisOrderBudgetKrw)} 한도)`
                  : `🟢 Holding 확인 / 한도수량 즉시 동기화 (${formatKrwMan(kisOrderBudgetKrw)})`}
              </button>
              <button
                type="button"
                disabled={kisLoading}
                onClick={() => handleExecuteKisEtfOrder('LIQUIDATE_ALL')}
                className="px-3 py-2 rounded-lg bg-rose-700/80 hover:bg-rose-600 disabled:opacity-50 text-white font-bold cursor-pointer"
              >
                📤 보유 ETF 전량 종가청산 (CASH)
              </button>
            </div>
          </div>

          {/* 3. 최근 미국장 종가체결 주문 실행 이력 (etf_us_kis_order_log) */}
          {kisAccount?.recent_orders && kisAccount.recent_orders.length > 0 && (
            <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-emerald-300">
                  📜 내 계좌 미국 ETF 종가체결 주문 실행 원장 (최근 {kisAccount.recent_orders.length}건)
                </span>
                <span className="text-[11px] text-slate-400 font-mono">
                  마지막 자동매매 점검일(US): {kisAccount.config?.last_auto_traded_us_date || '-'}
                </span>
              </div>
              <div className="overflow-x-auto max-h-44 overflow-y-auto">
                <table className="w-full text-[11px] text-left border-collapse font-mono whitespace-nowrap">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 bg-slate-950 sticky top-0">
                      <th className="py-1.5 px-2">체결일시(KST)</th>
                      <th className="py-1.5 px-2">계좌/모드</th>
                      <th className="py-1.5 px-2">구분</th>
                      <th className="py-1.5 px-2">종목(거래소)</th>
                      <th className="py-1.5 px-2 text-right">주문수량</th>
                      <th className="py-1.5 px-2 text-right">종가/체결단가(USD)</th>
                      <th className="py-1.5 px-2">종가체결방식</th>
                      <th className="py-1.5 px-2">포지션 전환</th>
                      <th className="py-1.5 px-2">주문 응답 / 처리상태</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {kisAccount.recent_orders.map((ord: any) => (
                      <tr key={ord.id} className="hover:bg-slate-800/40">
                        <td className="py-1.5 px-2 text-slate-300">{ord.executed_at_kst}</td>
                        <td className="py-1.5 px-2 text-slate-400">
                          {ord.mode} ({ord.account_no})
                        </td>
                        <td
                          className={`py-1.5 px-2 font-bold ${
                            String(ord.side).includes('BUY')
                              ? 'text-emerald-400'
                              : String(ord.side).includes('MODEL_SWAP')
                              ? 'text-amber-300'
                              : String(ord.side).includes('RESERVE')
                              ? 'text-sky-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {ord.side}
                        </td>
                        <td className="py-1.5 px-2 font-bold text-yellow-300">
                          {ord.ticker} <span className="text-slate-400 font-normal">({ord.exchange_cd})</span>
                        </td>
                        <td className="py-1.5 px-2 text-right font-extrabold text-white">{ord.qty}주</td>
                        <td className="py-1.5 px-2 text-right text-sky-300">
                          ${Number(ord.exec_price_usd || 0).toFixed(2)}
                        </td>
                        <td className="py-1.5 px-2 text-amber-300">{ord.ord_dvsn_label}</td>
                        <td className="py-1.5 px-2 text-slate-300">
                          {ord.prev_holding_tickers || 'CASH'} ➔ {ord.target_holding_tickers || '-'}
                        </td>
                        <td className="py-1.5 px-2 text-slate-300 font-sans">{ord.broker_msg}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
        )}
      </div>

      {/* 📈 2020-01-02 시작 5,000만 원 듀얼 트랙레코드 (단일 모델 vs 실제 변경 스토리 + 명확한 3대 변경 기준) */}
      <div id="dual-track-record-section">
        <ETFDualTrackRecordPanel
          criteria={criteria}
          topN={topN}
          cashThreshold={cashThreshold}
          activeModelId={activeModelConfig?.model_id ?? currentModel?.model_id}
          compareModelId={displaySwapTarget?.model_id}
          refreshSignal={dualTrackRefreshTick}
        />
      </div>

      {/* 📊 모델 교체 전 vs 교체 후 수익률 동시 비교 차트 섹션 (Main Comparison Chart) */}
      <div className="bg-gradient-to-r from-gray-900 via-indigo-950/60 to-gray-900 p-4 sm:p-5 rounded-xl border border-indigo-500/50 shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3 pb-3 border-b border-gray-800">
          <div>
            <h3 className="text-lg sm:text-xl font-extrabold text-white flex flex-wrap items-center gap-2">
              <span>📊 모델 교체 전 vs 교체 후 & KOSPI 수익률 동시 비교 차트</span>
              <span className="text-xs font-mono bg-blue-950/80 border border-blue-500/40 text-blue-300 px-2.5 py-0.5 rounded-full">
                조회 기간: {period} ({comparePeriodStats.startDateLabel} ~ {comparePeriodStats.endDateLabel})
              </span>
            </h3>
            <p className="text-xs text-gray-400 mt-1">
              상단 기간 설정({period})에 맞춰 현재 모델({currentModel?.model || '현재'}), 비교/교체 모델({displaySwapTarget?.model || '비교 대상'}), 그리고 <strong className="text-emerald-300">KOSPI 지수(^KS11)</strong>의 누적 수익률을 시작점 Base 100 기준으로 동시에 비교합니다.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-between lg:justify-end">
            {/* 상단 기간 선택과 100% 연동되는 기간 버튼 그룹 */}
            <div className="flex gap-1 bg-gray-950/90 p-1 rounded-lg border border-gray-700/80">
              {periodOptions.map((p) => (
                <button
                  key={p}
                  onClick={() => setPeriod(p)}
                  className={`px-2.5 py-1 text-xs font-bold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    period === p
                      ? 'bg-blue-600 text-white shadow'
                      : 'text-gray-400 hover:text-white hover:bg-gray-800'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
            <button
              onClick={() => setShowModelSwap(true)}
              className="bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow border border-indigo-400/40 flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              🔄 모델 변경 & 성과 선택
            </button>
          </div>
        </div>

        {compareChartData.length > 0 && currentModel && displaySwapTarget ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs font-mono">
              <div className="bg-indigo-900/40 p-2.5 rounded-lg border border-indigo-500/40">
                <span className="text-indigo-300 font-bold block text-[11px]">📌 현재 적용: {currentModel.model} ({period})</span>
                <span className="text-gray-400 text-[10px]">1/5/20일: {currentModel.weights.w1}/{currentModel.weights.w5}/{currentModel.weights.w20}%</span>
                <div className="font-extrabold text-sm text-indigo-200 mt-0.5">
                  수익: {comparePeriodStats.currRet >= 0 ? '+' : ''}{comparePeriodStats.currRet.toFixed(2)}% | Sharpe: {comparePeriodStats.currSharpe.toFixed(2)}
                </div>
              </div>
              <div className="bg-amber-900/40 p-2.5 rounded-lg border border-amber-500/40">
                <span className="text-amber-300 font-bold block text-[11px]">🔄 비교/교체: {displaySwapTarget.model} ({period})</span>
                <span className="text-gray-400 text-[10px]">1/5/20일: {displaySwapTarget.weights.w1}/{displaySwapTarget.weights.w5}/{displaySwapTarget.weights.w20}%</span>
                <div className="font-extrabold text-sm text-amber-200 mt-0.5">
                  수익: {comparePeriodStats.swapRet >= 0 ? '+' : ''}{comparePeriodStats.swapRet.toFixed(2)}% | Sharpe: {comparePeriodStats.swapSharpe.toFixed(2)}
                </div>
              </div>
              <div className="bg-emerald-950/50 p-2.5 rounded-lg border border-emerald-500/40">
                <span className="text-emerald-300 font-bold block text-[11px]">🇰🇷 벤치마크: KOSPI 지수 ({period})</span>
                <span className="text-gray-400 text-[10px]">
                  현재모델 대비 초과수익: {(comparePeriodStats.currRet - comparePeriodStats.kospiRet) >= 0 ? '+' : ''}
                  {(comparePeriodStats.currRet - comparePeriodStats.kospiRet).toFixed(2)}%p
                </span>
                <div className="font-extrabold text-sm text-emerald-200 mt-0.5">
                  수익: {comparePeriodStats.kospiRet >= 0 ? '+' : ''}{comparePeriodStats.kospiRet.toFixed(2)}% | Sharpe: {comparePeriodStats.kospiSharpe.toFixed(2)}
                </div>
              </div>
              <div className="bg-gray-900 p-2.5 rounded-lg border border-gray-800">
                <span className="text-gray-400 text-[10px]">모델간 수익률 격차 ({period})</span>
                {(() => {
                  const diff = comparePeriodStats.swapRet - comparePeriodStats.currRet;
                  return (
                    <div className={`font-bold text-sm ${diff >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                      {diff >= 0 ? '+' : ''}{diff.toFixed(2)}%p
                    </div>
                  );
                })()}
                <span className="text-[10px] text-gray-500">교체 시 구간 수익 변동</span>
              </div>
              <div className="bg-gray-900 p-2.5 rounded-lg border border-gray-800">
                <span className="text-gray-400 text-[10px]">샤프지수 격차 ({period})</span>
                {(() => {
                  const diff = comparePeriodStats.swapSharpe - comparePeriodStats.currSharpe;
                  return (
                    <div className={`font-bold text-sm ${diff >= 0 ? 'text-purple-400' : 'text-red-400'}`}>
                      {diff >= 0 ? '+' : ''}{diff.toFixed(2)}
                    </div>
                  );
                })()}
                <span className="text-[10px] text-gray-500">위험조정 성과 격차</span>
              </div>
            </div>

            <div className="h-[300px] w-full text-xs bg-gray-900/90 p-2 rounded-xl border border-gray-800">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={compareChartData} margin={{ top: 15, right: 20, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
                  <XAxis dataKey="date" stroke="#9ca3af" minTickGap={35} />
                  <YAxis domain={['auto', 'auto']} stroke="#9ca3af" />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#111827', borderColor: '#374151', borderRadius: '8px' }}
                    formatter={(val: any, name: any) => [
                      `${Number(val).toFixed(2)} (${Number(val) >= 100 ? '+' : ''}${(Number(val) - 100).toFixed(2)}%)`,
                      name,
                    ]}
                  />
                  <Legend />
                  <Line 
                    type="monotone" 
                    dataKey="currModelVal" 
                    name={`[교체 전/현재] ${currentModel.model}`} 
                    stroke="#818cf8" 
                    strokeWidth={3} 
                    dot={false} 
                  />
                  <Line 
                    type="monotone" 
                    dataKey="swapModelVal" 
                    name={`[교체 후/비교] ${displaySwapTarget.model}`} 
                    stroke="#fbbf24" 
                    strokeWidth={3} 
                    dot={false} 
                  />
                  <Line 
                    type="monotone" 
                    dataKey="KOSPI" 
                    name="[벤치마크] KOSPI 지수" 
                    stroke="#10b981" 
                    strokeWidth={2.5} 
                    strokeDasharray="5 5"
                    dot={false} 
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : (
          <div className="text-center py-6 text-gray-500 text-xs">
            비교 모델 데이터를 불러오는 중입니다...
          </div>
        )}

        {/* 📜 모델 교체 저장 이력 히스토리 (Swap History Log Table) */}
        {swapHistory.length > 0 && (
          <div className="pt-2 border-t border-gray-800 space-y-2">
            <h4 className="text-xs font-bold text-gray-300 flex items-center gap-1.5">
              <span>📜 저장된 최근 모델 교체 이력 ({swapHistory.length}건)</span>
            </h4>
            <div className="overflow-x-auto max-h-[160px] overflow-y-auto scrollbar-thin">
              <table className="w-full text-[11px] text-left border-collapse font-mono whitespace-nowrap">
                <thead>
                  <tr className="bg-gray-900 text-gray-400 border-b border-gray-800 sticky top-0">
                    <th className="p-1.5">교체 일시</th>
                    <th className="p-1.5">교체 전 모델</th>
                    <th className="p-1.5">교체 전 가중치</th>
                    <th className="p-1.5 text-right">교체 전 수익률</th>
                    <th className="p-1.5 text-center">➔</th>
                    <th className="p-1.5 text-blue-300">교체 후 모델</th>
                    <th className="p-1.5 text-blue-300">교체 후 가중치</th>
                    <th className="p-1.5 text-right text-emerald-300">교체 후 수익률</th>
                    <th className="p-1.5 text-right">수익률 변동</th>
                    <th className="p-1.5 text-amber-300">변경 사유</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/60">
                  {swapHistory.slice(0, 10).map((h: any) => {
                    const diff = h.to_ret - h.from_ret;
                    return (
                      <tr key={h.id} className="hover:bg-gray-800/50 transition-colors">
                        <td className="p-1.5 text-gray-400">{h.timestamp}</td>
                        <td className="p-1.5 font-bold text-indigo-300">{h.from_model}</td>
                        <td className="p-1.5 text-gray-300">{h.from_weights}</td>
                        <td className="p-1.5 text-right text-gray-300">{h.from_ret.toFixed(2)}%</td>
                        <td className="p-1.5 text-center text-blue-400 font-bold">➔</td>
                        <td className="p-1.5 font-bold text-blue-300">{h.to_model}</td>
                        <td className="p-1.5 text-blue-200">{h.to_weights}</td>
                        <td className="p-1.5 text-right font-bold text-emerald-300">{h.to_ret.toFixed(2)}%</td>
                        <td className="p-1.5 text-right">
                          <span className={`font-bold ${diff >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                            {diff >= 0 ? '+' : ''}{diff.toFixed(2)}%p
                          </span>
                        </td>
                        <td className="p-1.5 text-slate-300 max-w-[280px] truncate" title={h.swap_reason || ''}>
                          {h.swap_reason || '-'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>


      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="bg-gray-800 p-4 rounded-lg shadow-lg border border-gray-700">
          <div className="flex flex-col gap-2 mb-4">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-2">
              <h3 className="text-xl font-bold flex flex-wrap items-center gap-2">
                <span>📈 모멘텀 스위칭 전략 백테스트 (Base = 100)</span>
                {currentModel && (
                  <span className="text-xs font-mono px-2.5 py-0.5 rounded-full bg-indigo-950 border border-indigo-400/60 text-indigo-200 font-extrabold">
                    📌 {currentModel.model} ({currentModel.weights.w1}/{currentModel.weights.w5}/{currentModel.weights.w20}%)
                  </span>
                )}
              </h3>
              <div className="flex flex-wrap gap-1 bg-gray-900 p-1 rounded-lg w-full md:w-auto">
                {periodOptions.map(p => (
                  <button
                    key={p}
                    onClick={() => setPeriod(p)}
                    className={`flex-1 md:flex-none px-2.5 py-1.5 md:py-1 text-xs md:text-sm font-bold rounded-md transition-colors whitespace-nowrap ${
                      period === p 
                        ? 'bg-blue-600 text-white shadow' 
                        : 'text-gray-400 hover:text-white hover:bg-gray-700'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
            {etfTradingLedgerRows.length > 0 && (() => {
              const latestActiveRow = etfTradingLedgerRows.find((r: any) => r.dailyPnlKrw !== 0) || etfTradingLedgerRows[0];
              const latestTopRow = etfTradingLedgerRows[0];
              return (
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono bg-gray-900/90 border border-gray-700 rounded-lg px-3 py-2">
                  <span className="text-gray-400">
                    최신 일일손익 ({latestActiveRow.date}):
                  </span>
                  <span className={`font-extrabold ${latestActiveRow.dailyPnlKrw >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {latestActiveRow.dailyPnlKrw >= 0 ? '+' : ''}{Number(latestActiveRow.dailyPnlKrw).toLocaleString()}원 ({latestActiveRow.dailyRetPct >= 0 ? '+' : ''}{latestActiveRow.dailyRetPct.toFixed(2)}%)
                  </span>
                  <span className="text-gray-600">|</span>
                  <span className="text-gray-400">구간 누적손익 ({period}):</span>
                  <span className={`font-extrabold ${latestTopRow.cumPnlKrw >= 0 ? 'text-amber-300' : 'text-rose-400'}`}>
                    {latestTopRow.cumPnlKrw >= 0 ? '+' : ''}{Number(latestTopRow.cumPnlKrw).toLocaleString()}원 ({latestTopRow.cumRetPct >= 0 ? '+' : ''}{latestTopRow.cumRetPct.toFixed(2)}%)
                  </span>
                  <span className="text-gray-600">|</span>
                  <span className="text-sky-300 font-bold">
                    보유포지션: {latestTopRow.targetEtf}
                  </span>
                </div>
              );
            })()}
          </div>
          
          {chartData.length > 0 ? (
            <div className="h-[400px] xl:h-[500px] w-full min-w-0 text-xs">
              <ResponsiveContainer width="100%" height={450} minWidth={0}>
                <LineChart data={chartData} margin={{ top: 20, right: 30, left: 20, bottom: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
                  <XAxis dataKey="date" stroke="#9ca3af" tick={{fill: '#9ca3af'}} minTickGap={30} />
                  <YAxis domain={['auto', 'auto']} stroke="#9ca3af" tick={{fill: '#9ca3af'}} />
                  <Tooltip content={<CustomTooltip />} />
                  <Legend />
                  
                  {/* 구간별 채택 ETF 배경 표시 */}
                  {referenceAreas.map((area, idx) => (
                    <ReferenceArea 
                      key={idx} 
                      x1={area.start} 
                      x2={area.end} 
                      fill={area.color} 
                      fillOpacity={0.15} 
                      label={{ position: 'insideTop', value: area.etf, fill: '#fff', fontSize: 10, fontWeight: 'bold' }} 
                    />
                  ))}

                  {/* 개별 ETF 라인 (얇게) */}
                  {etfTickers.map((ticker) => (
                    <Line 
                      key={ticker}
                      type="monotone" 
                      dataKey={ticker} 
                      stroke={ETF_COLORS[ticker] || '#8884d8'} 
                      strokeWidth={1}
                      dot={false}
                      opacity={0.4}
                    />
                  ))}

                  {/* 전략 수익률 라인 (두껍게) */}
                  <Line 
                    type="monotone" 
                    dataKey="Strategy" 
                    name="전략 수익률"
                    stroke="#fbbf24" 
                    strokeWidth={4} 
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-[400px] xl:h-[500px] w-full flex items-center justify-center text-gray-500">
              데이터가 충분하지 않습니다.
            </div>
          )}
          <p className="text-sm text-gray-400 mt-2 text-center">
            배경 색상 구간은 해당 기간 동안 모멘텀 랭킹 1위로 선정되어 투자된 ETF를 나타냅니다. (시작점 = 100 기준 정규화)
          </p>
        </div>

        {/* 현재 추천 ETF 단독 차트 (종가 + 5일MA + 20일MA 동시 표시) */}
        <div className="bg-gray-800 p-4 rounded-lg shadow-lg border border-gray-700">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-2 mb-4">
            <h3 className="text-xl font-bold flex items-center flex-wrap gap-2">
              📈 현재 1위 ETF ({topETF.ticker}) 추이 · 5일MA / 20일MA
              {isCash && <span className="text-red-400 text-sm whitespace-nowrap bg-red-900/20 px-2 py-0.5 rounded border border-red-900">- 스코어 미달로 CASH 권장</span>}
            </h3>
            {topETF.ma5 !== undefined && topETF.ma20 !== undefined && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                <span className="px-2 py-0.5 rounded bg-amber-950/80 border border-amber-500/50 text-amber-300 font-bold">
                  5MA ${Number(topETF.ma5).toFixed(2)}
                </span>
                <span className="px-2 py-0.5 rounded bg-rose-950/80 border border-rose-500/50 text-rose-300 font-bold">
                  20MA ${Number(topETF.ma20).toFixed(2)}
                </span>
                <span
                  className={`px-2 py-0.5 rounded border font-extrabold ${
                    Number(topETF.ma5) > Number(topETF.ma20) && Number(topETF.slope_ma5_pct ?? 0) >= 0
                      ? 'bg-emerald-950/90 border-emerald-500/60 text-emerald-300'
                      : 'bg-slate-900 border-slate-600 text-slate-300'
                  }`}
                >
                  5MA기울기 {Number(topETF.slope_ma5_pct ?? 0) >= 0 ? '+' : ''}
                  {Number(topETF.slope_ma5_pct ?? 0).toFixed(3)}%{' '}
                  {Number(topETF.ma5) > Number(topETF.ma20) && Number(topETF.slope_ma5_pct ?? 0) >= 0
                    ? '· 🛡️ 홀딩 유지'
                    : '· 🔄 스위치 가능'}
                </span>
              </div>
            )}
          </div>
          
          {chartData.length > 0 ? (
            <div className="h-[400px] xl:h-[500px] w-full text-xs">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 20, right: 30, left: 20, bottom: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
                  <XAxis dataKey="date" stroke="#9ca3af" tick={{fill: '#9ca3af'}} minTickGap={30} />
                  <YAxis domain={['auto', 'auto']} stroke="#9ca3af" tick={{fill: '#9ca3af'}} />
                  <Tooltip content={<CustomTooltip />} />
                  <Legend />
                  
                  <Line 
                    type="monotone" 
                    dataKey={topETF.ticker} 
                    name={`${topETF.ticker} 수익률(종가)`}
                    stroke={ETF_COLORS[topETF.ticker] || '#3b82f6'} 
                    strokeWidth={3} 
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey={`${topETF.ticker}_MA5`}
                    name="5일 MA"
                    stroke="#facc15"
                    strokeWidth={2.2}
                    dot={false}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey={`${topETF.ticker}_MA20`}
                    name="20일 MA"
                    stroke="#f43f5e"
                    strokeWidth={2}
                    strokeDasharray="5 3"
                    dot={false}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-[400px] xl:h-[500px] w-full flex items-center justify-center text-gray-500">
              데이터가 충분하지 않습니다.
            </div>
          )}
          <p className="text-sm text-gray-400 mt-2 text-center">
            현재 1위 {topETF.ticker}의 수익률(Base=100)과 <strong className="text-amber-300">5일 MA(황금 실선)</strong> · <strong className="text-rose-300">20일 MA(로즈 점선)</strong> 추이입니다. (5일MA &gt; 20일MA &amp; 5일MA 기울기 ≥ 0 유지 시 강제 홀딩)
          </p>
        </div>
      </div>

      {/* 🕒 ETF 투자전략 일별 교체매매(기존 ETF 매도 + 신규 ETF 동시 매수 / 미매매 시 Holding) & 일별손익·수익률 원장 표 */}
      <div className="bg-slate-900/95 border border-emerald-500/40 rounded-xl p-4 shadow-xl space-y-3 mt-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-white flex flex-wrap items-center gap-2">
              <span>📋 ETF 투자전략 일별 매매(기존 ETF 매도 + 신규 ETF 동시 매수 / Holding) &amp; 일별손익·수익률 원장</span>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-950 border border-emerald-500/50 text-emerald-300 text-xs font-mono">
                조회구간: {period} ({etfTradingLedgerRows.length}거래일 · 기준원금 {formatKrwMan(kisOrderBudgetKrw)})
              </span>
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              추천 1위 ETF가 바뀌는 날에는 <strong className="text-amber-300">기존 보유 ETF 전량 매도(SELL)와 신규 추천 ETF 매수(BUY)가 동시 주문</strong>으로 집행되며, 현재 보유 ETF가 그대로 유지되어 매매가 없는 날은 <strong className="text-emerald-300">Holding</strong>으로 표시됩니다.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            <span className="px-2.5 py-1 rounded bg-slate-950 border border-slate-700 text-slate-300">
              구간 교체매매:{' '}
              <strong className="text-amber-300">
                {etfTradingLedgerRows.filter((r: any) => !r.isHolding).length}회
              </strong>
            </span>
            <span className="px-2.5 py-1 rounded bg-slate-950 border border-slate-700 text-slate-300">
              Holding 유지:{' '}
              <strong className="text-emerald-300">
                {etfTradingLedgerRows.filter((r: any) => r.isHolding).length}일
              </strong>
            </span>
            <span className="px-2.5 py-1 rounded bg-slate-950 border border-slate-700 text-slate-300">
              구간 누적손익:{' '}
              <strong
                className={
                  (etfTradingLedgerRows[0]?.cumPnlKrw ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }
              >
                {(etfTradingLedgerRows[0]?.cumPnlKrw ?? 0) >= 0 ? '+' : ''}
                {Number(etfTradingLedgerRows[0]?.cumPnlKrw ?? 0).toLocaleString()}원 (
                {(etfTradingLedgerRows[0]?.cumRetPct ?? 0) >= 0 ? '+' : ''}
                {Number(etfTradingLedgerRows[0]?.cumRetPct ?? 0).toFixed(2)}%)
              </strong>
            </span>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
          <table className="w-full text-xs text-left border-collapse font-mono whitespace-nowrap">
            <thead>
              <tr className="bg-slate-950 text-slate-300 border-b border-slate-700 sticky top-0 z-10">
                <th className="p-2.5">거래일자</th>
                <th className="p-2.5 text-center">전일 보유 ETF</th>
                <th className="p-2.5 text-center">당일 목표 ETF</th>
                <th className="p-2.5 text-center">매매 상태</th>
                <th className="p-2.5 text-rose-300">매도 ETF (기존 매각)</th>
                <th className="p-2.5 text-emerald-300">매수 ETF (신규 편입)</th>
                <th className="p-2.5">동시 주문 / 보유 상세</th>
                <th className="p-2.5 text-right text-emerald-300">일간 수익률(%)</th>
                <th className="p-2.5 text-right">일별 손익(원 / USD)</th>
                <th className="p-2.5 text-right text-sky-300">누적 수익률(%)</th>
                <th className="p-2.5 text-right">누적 손익(원)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {etfTradingLedgerRows.map((row: any, idx: number) => (
                <tr
                  key={row.date}
                  className={`hover:bg-slate-800/60 transition-colors ${
                    !row.isHolding
                      ? 'bg-amber-950/20'
                      : idx === 0
                      ? 'bg-emerald-950/15'
                      : ''
                  }`}
                >
                  <td className="p-2.5 font-bold text-white">
                    {row.date}
                    {idx === 0 && (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-900/80 border border-emerald-400/50 text-emerald-200 text-[10px] font-sans font-extrabold">
                        최신
                      </span>
                    )}
                  </td>
                  <td className="p-2.5 text-center">
                    <span
                      className="px-2 py-0.5 rounded font-bold text-xs"
                      style={{
                        backgroundColor: `${ETF_COLORS[row.prevHeld] || '#475569'}25`,
                        color: ETF_COLORS[row.prevHeld] || '#cbd5e1',
                        border: `1px solid ${ETF_COLORS[row.prevHeld] || '#475569'}60`,
                      }}
                    >
                      {row.prevHeld}
                    </span>
                  </td>
                  <td className="p-2.5 text-center">
                    <span
                      className="px-2 py-0.5 rounded font-bold text-xs"
                      style={{
                        backgroundColor: `${ETF_COLORS[row.targetEtf] || '#475569'}30`,
                        color: ETF_COLORS[row.targetEtf] || '#f8fafc',
                        border: `1px solid ${ETF_COLORS[row.targetEtf] || '#475569'}80`,
                      }}
                    >
                      {row.targetEtf}
                    </span>
                  </td>
                  <td className="p-2.5 text-center">
                    {row.isHolding ? (
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 font-extrabold text-[11px]">
                        Holding
                      </span>
                    ) : (
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-500/25 border border-amber-400 text-amber-200 font-extrabold text-[11px]">
                        {row.tradeStatus}
                      </span>
                    )}
                  </td>
                  <td className={`p-2.5 font-bold ${row.isHolding ? 'text-slate-500' : 'text-rose-300'}`}>
                    {row.sellEtfDisplay}
                  </td>
                  <td className={`p-2.5 font-bold ${row.isHolding ? 'text-slate-500' : 'text-emerald-300'}`}>
                    {row.buyEtfDisplay}
                  </td>
                  <td className="p-2.5 font-sans text-[11px] text-slate-200">
                    {row.simultaneousOrderLabel}
                  </td>
                  <td
                    className={`p-2.5 text-right font-bold ${
                      row.dailyRetPct > 0
                        ? 'text-emerald-400'
                        : row.dailyRetPct < 0
                        ? 'text-rose-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {row.dailyRetPct > 0 ? '+' : ''}
                    {row.dailyRetPct.toFixed(2)}%
                  </td>
                  <td
                    className={`p-2.5 text-right font-bold ${
                      row.dailyPnlKrw > 0
                        ? 'text-emerald-400'
                        : row.dailyPnlKrw < 0
                        ? 'text-rose-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {row.dailyPnlKrw > 0 ? '+' : ''}
                    {row.dailyPnlKrw.toLocaleString()}원{' '}
                    <span className="text-[10px] text-slate-400 font-normal">
                      ({row.dailyPnlUsd >= 0 ? '+' : ''}${row.dailyPnlUsd.toLocaleString()})
                    </span>
                  </td>
                  <td
                    className={`p-2.5 text-right font-bold ${
                      row.cumRetPct >= 0 ? 'text-sky-300' : 'text-rose-400'
                    }`}
                  >
                    {row.cumRetPct >= 0 ? '+' : ''}
                    {row.cumRetPct.toFixed(2)}%
                  </td>
                  <td
                    className={`p-2.5 text-right font-bold ${
                      row.cumPnlKrw >= 0 ? 'text-emerald-300' : 'text-rose-400'
                    }`}
                  >
                    {row.cumPnlKrw >= 0 ? '+' : ''}
                    {row.cumPnlKrw.toLocaleString()}원
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 mb-4 border-b border-gray-700 pb-2 mt-8">
        <h3 className="text-lg sm:text-xl font-bold">
          🌐 글로벌 ETF 모멘텀 랭킹 (최신 거래일: {topETF.last_updated} · 실시간 시세 동기화: {topETF.quote_updated_at || '실시간'})
        </h3>
        <button
          onClick={handleForceRefreshEtfPrices}
          disabled={priceRefreshing}
          className="px-3 py-1 bg-cyan-950/80 hover:bg-cyan-800/80 border border-cyan-500/40 rounded text-xs font-bold text-cyan-200 transition-colors cursor-pointer"
        >
          {priceRefreshing ? '⏳ 시세 조회중...' : '⚡ 실시간 ETF 현재가 새로고침'}
        </button>
      </div>
      <div className="overflow-x-auto -mx-4 sm:mx-0 px-4 sm:px-0">
        <table className="w-full min-w-[700px] text-left border-collapse whitespace-nowrap">
          <thead>
            <tr className="bg-gray-800 text-gray-300">
              <th className="p-3 border-b border-gray-700 font-medium">순위</th>
              <th className="p-3 border-b border-gray-700 font-medium">티커</th>
              <th className="p-3 border-b border-gray-700 font-medium">ETF명</th>
              <th className="p-3 border-b border-gray-700 font-medium text-right">실시간 현재가 (USD)</th>
              <th className="p-3 border-b border-gray-700 font-medium text-right">1일 수익률</th>
              <th className="p-3 border-b border-gray-700 font-medium text-right">5일 수익률</th>
              <th className="p-3 border-b border-gray-700 font-medium text-right">20일 수익률</th>
              <th className="p-3 border-b border-gray-700 font-medium text-left">5MA·20MA 정배열 / 기울기</th>
              {criteria === 'sharpe' && <th className="p-3 border-b border-gray-700 font-medium text-right">원점수(샤프)</th>}
              <th className="p-3 border-b border-gray-700 font-medium text-right">추세보정</th>
              <th className="p-3 border-b border-gray-700 font-medium text-right">최종 스코어</th>
            </tr>
          </thead>
          <tbody className="font-mono text-sm">
            {data.map((etf, index) => (
              <tr key={etf.ticker} className={`hover:bg-gray-800 transition-colors ${index === 0 ? 'bg-indigo-900/30' : 'border-b border-gray-800/50'}`}>
                <td className="p-3 text-center">{index + 1}</td>
                <td className="p-3 font-bold" style={{ color: ETF_COLORS[etf.ticker] || '#fbbf24' }}>{etf.ticker}</td>
                <td className="p-3 text-gray-300 font-sans">{etf.name}</td>
                <td className="p-3 text-right font-bold text-white">${etf.current_price.toFixed(2)}</td>
                <td className={`p-3 text-right ${etf.return_1d >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                  {etf.return_1d > 0 ? '+' : ''}{etf.return_1d.toFixed(2)}%
                </td>
                <td className={`p-3 text-right ${etf.return_5d >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                  {etf.return_5d > 0 ? '+' : ''}{etf.return_5d.toFixed(2)}%
                </td>
                <td className={`p-3 text-right ${etf.return_20d >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                  {etf.return_20d > 0 ? '+' : ''}{etf.return_20d?.toFixed(2)}%
                </td>
                <td className="p-3 text-left font-sans text-xs">
                  <div className="flex flex-col gap-0.5">
                    <span className={`font-bold ${
                      etf.is_trend_hold_protected
                        ? 'text-emerald-300'
                        : etf.trend_aligned
                        ? 'text-cyan-300'
                        : (etf.surge_switch_penalty || 0) > 0
                        ? 'text-amber-300'
                        : 'text-gray-400'
                    }`}>
                      {etf.trend_status_label || (etf.trend_aligned ? '📈 정배열 상승추세' : '⏸️ 추세 약화')}
                    </span>
                    {etf.ma5 !== undefined && etf.ma20 !== undefined && (
                      <span className="font-mono text-[10px] text-gray-400">
                        5MA {Number(etf.ma5).toFixed(2)} ({Number(etf.slope_ma5_pct || 0) >= 0 ? '+' : ''}{Number(etf.slope_ma5_pct || 0).toFixed(2)}%) / 20MA {Number(etf.ma20).toFixed(2)} ({Number(etf.slope_ma20_pct || 0) >= 0 ? '+' : ''}{Number(etf.slope_ma20_pct || 0).toFixed(2)}%)
                      </span>
                    )}
                  </div>
                </td>
                {criteria === 'sharpe' && (
                  <td className="p-3 text-right text-gray-400">
                    {Number(etf.base_score ?? etf.sharpe_ratio ?? 0).toFixed(2)}
                  </td>
                )}
                <td className={`p-3 text-right font-bold ${
                  Number(etf.trend_net_adjustment || 0) > 0
                    ? 'text-emerald-400'
                    : Number(etf.trend_net_adjustment || 0) < 0
                    ? 'text-amber-400'
                    : 'text-gray-500'
                }`}>
                  {Number(etf.trend_net_adjustment || 0) > 0 ? '+' : ''}{Number(etf.trend_net_adjustment || 0).toFixed(2)}
                </td>
                <td className="p-3 text-right font-bold text-blue-300">
                  {etf.final_score.toFixed(2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 📖 ETF 로테이션 오류 응급처치 매뉴얼 & 11개 ETF 시세 무결성 진단 모달 */}
      {showEmergencyManualModal && (
        <div
          className="fixed inset-0 z-[140] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
          onClick={() => setShowEmergencyManualModal(false)}
        >
          <div
            className="bg-[#0d1320] border border-amber-500/60 rounded-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-5 shadow-2xl text-gray-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-3">
              <div>
                <h3 className="text-lg sm:text-xl font-black text-amber-300 flex items-center gap-2">
                  <span>📖</span>
                  <span>ETF 로테이션 오류 발생 시 30초 응급처치 매뉴얼 &amp; 즉시 복구 센터</span>
                </h3>
                <p className="text-xs text-gray-400 mt-1">
                  시세 오염·신호 불일치·의도치 않은 스위칭 시그널이 보일 때 아래 순서대로 원클릭 조치하세요.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowEmergencyManualModal(false)}
                className="px-3 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 text-xs font-extrabold cursor-pointer"
              >
                닫기 ✕
              </button>
            </div>

            {/* 1. 즉시 원클릭 응급조치 액션 패널 */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                disabled={repairingEtf}
                onClick={() => handleEmergencyRepair(false)}
                className="p-3.5 rounded-xl bg-emerald-950/70 hover:bg-emerald-900/80 border border-emerald-500/60 text-left space-y-1 cursor-pointer transition"
              >
                <div className="text-sm font-extrabold text-emerald-300">
                  {repairingEtf ? '⏳ 복구 실행 중...' : '1단계: 🩺 오염 종목 자동복구'}
                </div>
                <p className="text-[11px] text-gray-300">
                  평탄/단일가 오염·지연 ETF만 감지해 2년치 실제 시세를 재수집하고 캐시·신호를 즉시 재계산합니다.
                </p>
              </button>

              <button
                type="button"
                disabled={repairingEtf}
                onClick={() => {
                  if (window.confirm('11개 전체 ETF의 2년치 일봉 데이터를 처음부터 강제 재수집하시겠습니까? (~5~10초 소요)')) {
                    handleEmergencyRepair(true);
                  }
                }}
                className="p-3.5 rounded-xl bg-sky-950/70 hover:bg-sky-900/80 border border-sky-500/60 text-left space-y-1 cursor-pointer transition"
              >
                <div className="text-sm font-extrabold text-sky-300">
                  2단계: 🔄 11개 전체 2년치 강제 재수집
                </div>
                <p className="text-[11px] text-gray-300">
                  시뮬레이션·수익률·샤프지수가 전반적으로 의심될 때 11개 ETF 전체 히스토리를 깨끗하게 다시 받아 덮어씁니다.
                </p>
              </button>

              <button
                type="button"
                disabled={kisLoading}
                onClick={async () => {
                  const nextState = !kisAutoTrade;
                  setKisAutoTrade(nextState);
                  await handleSaveKisEtfConfig({ auto_trade_enabled: nextState });
                }}
                className={`p-3.5 rounded-xl border text-left space-y-1 cursor-pointer transition ${
                  kisAutoTrade
                    ? 'bg-amber-950/70 hover:bg-amber-900/80 border-amber-500/70'
                    : 'bg-indigo-950/70 hover:bg-indigo-900/80 border-indigo-400/70'
                }`}
              >
                <div className={`text-sm font-extrabold ${kisAutoTrade ? 'text-amber-300' : 'text-indigo-300'}`}>
                  {kisAutoTrade ? '3단계: ⏸️ 15:50 ET 자동매매 일시정지' : '▶️ 자동매매 다시 켜기 (현재 정지됨)'}
                </div>
                <p className="text-[11px] text-gray-300">
                  현재 보유 ETF는 그대로 유지(청산 안 함)하면서 장마감 10분 전 자동 교체 주문만 안전하게 정지합니다.
                </p>
              </button>
            </div>

            {/* 2. 상황별 4대 응급처치 매뉴얼 */}
            <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-4 space-y-3 text-xs">
              <h4 className="text-sm font-extrabold text-white">📋 증상별 4대 응급처치 체크리스트</h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-3 space-y-1">
                  <div className="font-extrabold text-amber-300">① 하락 중인 ETF가 갑자기 1위로 뜨거나 시뮬레이션과 계좌가 다를 때</div>
                  <p className="text-gray-300 leading-relaxed">
                    • <strong>원인:</strong> 특정 ETF 과거 일봉이 단일가로 고정되어 변동성(표준편차)이 0에 수렴 → 샤프지수 폭등.<br />
                    • <strong>조치:</strong> <strong>[⏸️ 자동매매 일시정지]</strong> 후 <strong>[🩺 시세 점검·오염 복구]</strong> 클릭 → 정상화 확인 후 자동매매 재개.
                  </p>
                </div>
                <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-3 space-y-1">
                  <div className="font-extrabold text-emerald-300">② 보유 ETF가 5MA &gt; 20MA · 5MA 기울기 ≥ 0인데 교체 시그널이 보일 때</div>
                  <p className="text-gray-300 leading-relaxed">
                    • <strong>확인:</strong> 1위 ETF 추이 차트의 <strong>황금선(5MA) &gt; 로즈 점선(20MA)</strong> 및 툴팁의 <strong>5일MA 기울기 ≥ 0</strong> 여부 확인.<br />
                    • <strong>조치:</strong> <strong>[🩺 시세 점검·오염 복구]</strong>로 실제 보유종목 기준 강제 홀딩 신호를 즉시 재산출합니다.
                  </p>
                </div>
                <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-3 space-y-1">
                  <div className="font-extrabold text-sky-300">③ 미국장 마감(15:50 ET / 05:50 KST) 직전 이상 신호가 의심될 때</div>
                  <p className="text-gray-300 leading-relaxed">
                    • <strong>자동 보호:</strong> 매일 <strong>15:20 ET(마감 30분 전)</strong> 서버가 자동 진단·복구하며, 15:50 ET 직전 미복구 오염 발견 시 자동 주문을 스스로 차단합니다.<br />
                    • <strong>수동 보호:</strong> 의심 시 <strong>[⏸️ 자동매매 일시정지]</strong>로 오늘 하루만 건너뛸 수 있습니다.
                  </p>
                </div>
                <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-3 space-y-1">
                  <div className="font-extrabold text-rose-300">④ 서버 무응답 · 네트워크 단절 · 긴급 전량청산이 필요할 때</div>
                  <p className="text-gray-300 leading-relaxed">
                    • <strong>자동복구:</strong> AWS 워치독이 1분 주기로 장애를 감지해 자동 재기동·롤백합니다.<br />
                    • <strong>비상 전화:</strong> 한국투자증권 <strong>1544-5000</strong> / 해외주식 데스크 <strong>02-3276-5300</strong>에서 직접 청산 가능.
                  </p>
                </div>
              </div>
            </div>

            {/* 3. 11개 ETF 실시간 시세 무결성 진단표 */}
            <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-extrabold text-white">
                  🔎 11개 ETF 실시간 시세 무결성 진단표{' '}
                  {etfHealth?.checked_at_kst && (
                    <span className="text-[11px] font-mono text-gray-400 font-normal">
                      (점검시각: {etfHealth.checked_at_kst} KST)
                    </span>
                  )}
                </h4>
                <button
                  type="button"
                  onClick={() => fetchEtfHealth()}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-sky-300 font-bold cursor-pointer"
                >
                  🔄 진단 새로고침
                </button>
              </div>
              {etfHealth?.details ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs font-mono text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-900 text-gray-400 border-b border-slate-800">
                        <th className="p-2">ETF</th>
                        <th className="p-2 text-center">상태</th>
                        <th className="p-2 text-right">최신 거래일</th>
                        <th className="p-2 text-right">최신 종가</th>
                        <th className="p-2 text-right">30일 고유값</th>
                        <th className="p-2 text-right">최대 연속동일가</th>
                        <th className="p-2 text-right">최대 일변동</th>
                        <th className="p-2">진단 내용</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {etfHealth.details.map((row: any) => (
                        <tr key={row.ticker} className={row.healthy ? '' : 'bg-red-950/40'}>
                          <td className="p-2 font-bold text-white">
                            {row.ticker} <span className="text-[10px] text-gray-400 font-sans">{row.name}</span>
                          </td>
                          <td className="p-2 text-center">
                            {row.healthy ? (
                              <span className="px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-600/50 text-[10px] font-bold">
                                정상
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold">
                                오염/이상
                              </span>
                            )}
                          </td>
                          <td className="p-2 text-right text-gray-300">{row.last_date || '-'}</td>
                          <td className="p-2 text-right text-yellow-300">${Number(row.last_close || 0).toFixed(2)}</td>
                          <td className="p-2 text-right">{row.unique_closes_30d} / {row.rows_30d}</td>
                          <td className={`p-2 text-right ${row.max_flat_run >= 8 ? 'text-red-400 font-bold' : 'text-gray-300'}`}>
                            {row.max_flat_run}일
                          </td>
                          <td className="p-2 text-right">{Number(row.max_abs_daily_pct || 0).toFixed(2)}%</td>
                          <td className="p-2 font-sans text-[11px] text-gray-300">
                            {row.issues && row.issues.length > 0 ? (
                              <span className="text-red-300 font-bold">{row.issues.join(', ')}</span>
                            ) : (
                              <span className="text-emerald-400">정상 시계열</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-xs text-gray-400 py-4 text-center">진단 데이터를 불러오는 중...</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
