"use client";

import React, { useState, useEffect } from 'react';
import PriceView from '@/components/PriceView';
import OrderWindow from '@/components/OrderWindow';
import CompetitorAnalysis from '@/components/CompetitorAnalysis';

import SectorAnalysis from '@/components/SectorAnalysis';
import TargetAnalysis from '@/components/TargetAnalysis';
import HeatmapView from '@/components/HeatmapView';
import StockDashboard from '@/components/StockDashboard';
import GlobalIndicesView from '@/components/GlobalIndicesView';
import ETFView from '@/components/ETFView';
import DerivativesView from '@/components/DerivativesView';
import MarketScannerView from '@/components/MarketScannerView';
import TrendingStocksView from '@/components/TrendingStocksView';
import GlobalNewsRankingView from '@/components/GlobalNewsRankingView';
import ETFStrategyView from '@/components/ETFStrategyView';
import ETFSimulationHistoryView from '@/components/ETFSimulationHistoryView';
import TetrisScreenerView from '@/components/TetrisScreenerView';
import CatalystMomentumRadarView from '@/components/CatalystMomentumRadarView';
import SectorRelativeStrengthView from '@/components/SectorRelativeStrengthView';
import DartLabFinancialView from '@/components/DartLabFinancialView';
import AnalystReportsView from '@/components/AnalystReportsView';
import FuturesSimulationView from '@/components/FuturesSimulationView';
import IntegratedPnlSummaryView from '@/components/IntegratedPnlSummaryView';
import PrivateAccessGate from '@/components/PrivateAccessGate';
import AdminApprovalModal from '@/components/AdminApprovalModal';
import ChangePasswordModal from '@/components/ChangePasswordModal';
import UserTradingAccountModal from '@/components/UserTradingAccountModal';

export default function Home() {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [authChecked, setAuthChecked] = useState<boolean>(false);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [userName, setUserName] = useState<string>('');
  const [userId, setUserId] = useState<string>('admin');
  const [inspectingUser, setInspectingUser] = useState<{ userId: string; userName: string } | null>(null);
  const [showAdminModal, setShowAdminModal] = useState<boolean>(false);
  const [showAdminDropdown, setShowAdminDropdown] = useState<boolean>(false);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState<boolean>(false);
  const [showAccountModal, setShowAccountModal] = useState<boolean>(false);
  const [showMobileMenuDrawer, setShowMobileMenuDrawer] = useState<boolean>(false);

  // ⭐ 특별화면 5개 (지정 회원 전용) vs 📊 일반화면 16개 (승인된 일반 신청자 전용)
  const SPECIAL_MENU_IDS = ['integrated_pnl', 'futures_sim', 'order', 'etf_strategy', 'etf_history'] as const;
  const GENERAL_MENU_ORDER = [
    'etf',
    'sector_rs',
    'tetris',
    'catalyst',
    'target',
    'dartlab',
    'reports',
    'price',
    'search',
    'globalnews',
    'heatmap',
    'trending',
    'sector',
    'competitor',
    'global',
    'derivatives',
    'scanner',
  ] as const;

  const [menuPermissions, setMenuPermissions] = useState<Record<string, boolean>>({});
  const [permissionsLoaded, setPermissionsLoaded] = useState<boolean>(false);
  const [accountApproved, setAccountApproved] = useState<boolean>(true);
  const [menuPolicyMode, setMenuPolicyMode] = useState<string>('SELECTED_USERS');
  const [menuNoticeMessage, setMenuNoticeMessage] = useState<string>(
    '현재 [통합관리 · 선물오버나잇 · 매수주문 · ETF 로테이션 · 시뮬레이션 히스토리] 5개 특별화면은 관리자가 별도 지정한 특별 회원 전용 메뉴입니다.'
  );
  const [generalNoticeMessage, setGeneralNoticeMessage] = useState<string>(
    '일반화면은 회원가입 신청 후 관리자 승인을 받은 회원만 이용할 수 있습니다.'
  );

  const fetchUserMenuPermissions = async (uidParam?: string, adminParam?: boolean) => {
    const targetUid = uidParam !== undefined ? uidParam : userId;
    const targetAdmin = adminParam !== undefined ? adminParam : isAdmin;
    try {
      const adminToken =
        typeof window !== 'undefined' ? sessionStorage.getItem('stock_terminal_admin_token') || '' : '';
      const headers: Record<string, string> = {};
      if (targetAdmin && adminToken) {
        headers['X-Admin-Token'] = adminToken;
      }
      const res = await fetch(
        `/api/auth/menu-permissions?user_id=${encodeURIComponent(targetUid || 'guest')}&is_admin=${targetAdmin ? 'true' : 'false'}`,
        { cache: 'no-store', headers }
      );
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          setMenuPermissions(json.data.permissions || {});
          setAccountApproved(Boolean(json.data.account_approved ?? false));
          if (targetAdmin && !json.data.is_admin) {
            setIsAdmin(false);
            setShowAdminModal(false);
            if (typeof window !== 'undefined') {
              sessionStorage.removeItem('stock_terminal_is_admin');
              sessionStorage.removeItem('stock_terminal_admin_token');
            }
          }
          if (json.data.mode) setMenuPolicyMode(json.data.mode);
          if (json.data.notice_message) setMenuNoticeMessage(json.data.notice_message);
          if (json.data.general_notice_message) setGeneralNoticeMessage(json.data.general_notice_message);
        }
      }
    } catch {
      // ignore
    } finally {
      setPermissionsLoaded(true);
    }
  };

  useEffect(() => {
    if (isAuthenticated) {
      setPermissionsLoaded(false);
      fetchUserMenuPermissions(userId, isAdmin);
    }
  }, [isAuthenticated, userId, isAdmin]);

  const isMenuAllowed = (tabId: string) => {
    if (isAdmin) return true;
    if (!permissionsLoaded) return false;
    return Boolean(menuPermissions[tabId]);
  };

  const hasAnySpecialAccess =
    isAdmin || SPECIAL_MENU_IDS.some((id) => Boolean(menuPermissions[id]));

  const [activeTab, setActiveTab] = useState<'integrated_pnl' | 'search' | 'price' | 'dartlab' | 'reports' | 'order' | 'competitor' | 'sector' | 'target' | 'heatmap' | 'global' | 'trending' | 'etf' | 'derivatives' | 'futures_sim' | 'scanner' | 'globalnews' | 'etf_strategy' | 'etf_history' | 'sector_rs' | 'tetris' | 'catalyst'>('integrated_pnl');

  // 권한 로드 후 현재 탭이 허용되지 않는 경우(예: 일반 승인 회원이 로그인 시), 허용된 첫 번째 일반화면으로 자동 이동
  useEffect(() => {
    if (!isAuthenticated || !permissionsLoaded || isAdmin) return;
    if (!menuPermissions[activeTab]) {
      const firstAllowedGeneral = GENERAL_MENU_ORDER.find((id) => Boolean(menuPermissions[id]));
      const firstAllowedSpecial = SPECIAL_MENU_IDS.find((id) => Boolean(menuPermissions[id]));
      const fallbackTab = firstAllowedGeneral || firstAllowedSpecial;
      if (fallbackTab && fallbackTab !== activeTab) {
        setActiveTab(fallbackTab);
      }
    }
  }, [isAuthenticated, permissionsLoaded, isAdmin, menuPermissions, activeTab]);
  const [selectedTetrisSector, setSelectedTetrisSector] = useState<string>('ALL');
  const [etfWeights, setEtfWeights] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('etf_active_model_weights_v1');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed && typeof parsed.w1 === 'number' && typeof parsed.w5 === 'number' && typeof parsed.w20 === 'number') {
            return parsed;
          }
        }
      } catch {}
    }
    return { w1: -0.35, w5: 0.3, w20: 0.6 };
  });

  // 서버에 영구 저장된 ETF 활성 모델(예: Model 20)을 로그인·새로고침 시 자동 복원
  useEffect(() => {
    let active = true;
    fetch('/api/etf/active-model?include_health=false', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        const act = json?.data?.active_model;
        if (active && act?.weights) {
          const nw = {
            w1: Number(act.weights.w1),
            w5: Number(act.weights.w5),
            w20: Number(act.weights.w20),
          };
          setEtfWeights(nw);
          try {
            localStorage.setItem('etf_active_model_weights_v1', JSON.stringify(nw));
            if (act.hold_mode) {
              localStorage.setItem('etf_main_hold_mode', String(act.hold_mode));
              localStorage.setItem('etf_trend_hold_enabled', String(act.hold_mode !== 'NONE'));
            }
          } catch {}
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (typeof window !== 'undefined' && etfWeights) {
      try {
        localStorage.setItem('etf_active_model_weights_v1', JSON.stringify(etfWeights));
      } catch {}
    }
  }, [etfWeights]);
  const [globalSearchTicker, setGlobalSearchTicker] = useState("");
  const [stocks, setStocks] = useState<any[]>([]);
  const [globalData, setGlobalData] = useState<any>({ indices: [], stocks: [] });
  const [news, setNews] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // 초기 인증 상태 확인 (sessionStorage 사용 + 관리자는 반드시 서버 토큰 검증 통과 시에만 허용)
  useEffect(() => {
    let active = true;
    const verifyInitialSession = async () => {
      if (typeof window !== 'undefined') {
        localStorage.removeItem('stock_terminal_auth');

        const auth = sessionStorage.getItem('stock_terminal_auth');
        if (auth === 'true') {
          const rawAdminFlag = sessionStorage.getItem('stock_terminal_is_admin') === 'true';
          const adminToken = sessionStorage.getItem('stock_terminal_admin_token') || '';
          let verifiedAdmin = false;

          if (rawAdminFlag && adminToken) {
            try {
              const vRes = await fetch('/api/auth/verify-admin-session', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ admin_token: adminToken }),
              });
              if (vRes.ok) {
                const vJson = await vRes.json();
                verifiedAdmin = Boolean(vJson?.is_admin);
              }
            } catch {
              verifiedAdmin = false;
            }
          }

          if (!active) return;
          if (!verifiedAdmin) {
            sessionStorage.removeItem('stock_terminal_is_admin');
            sessionStorage.removeItem('stock_terminal_admin_token');
          }
          const storedUid = sessionStorage.getItem('stock_terminal_user_id') || '';
          // 일반 회원이 user_id='admin'으로 위조한 경우 즉시 로그아웃 차단
          if (!verifiedAdmin && (storedUid === 'admin' || storedUid === 'user_1')) {
            sessionStorage.removeItem('stock_terminal_auth');
            sessionStorage.removeItem('stock_terminal_user_id');
            setIsAuthenticated(false);
            setIsAdmin(false);
            setAuthChecked(true);
            return;
          }
          setIsAdmin(verifiedAdmin);
          setUserName(sessionStorage.getItem('stock_terminal_user_name') || '');
          setUserId(storedUid || (verifiedAdmin ? 'admin' : 'guest'));
          setIsAuthenticated(true);
        }
      }
      if (active) setAuthChecked(true);
    };
    verifyInitialSession();
    return () => {
      active = false;
    };
  }, []);

  // 실시간 접속 상태 하트비트 (30초 주기 + 탭 변경 시) & 브라우저 종료 시 세션 해제
  useEffect(() => {
    if (!isAuthenticated || !userId || userId === 'guest') return;
    let active = true;

    const sendHeartbeat = async () => {
      if (typeof window === 'undefined') return;
      const sid = sessionStorage.getItem('stock_terminal_session_id') || '';
      const loginId = sessionStorage.getItem('stock_terminal_login_id') || '';
      const adminToken = isAdmin ? sessionStorage.getItem('stock_terminal_admin_token') || '' : '';
      try {
        const res = await fetch('/api/auth/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_id: sid,
            user_id: userId,
            login_id: loginId,
            user_name: userName || loginId || userId,
            admin_token: adminToken,
            current_tab: activeTab,
          }),
        });
        if (!active || !res.ok) return;
        const data = await res.json();
        if (data?.session_id && !sid) {
          sessionStorage.setItem('stock_terminal_session_id', String(data.session_id));
        }
        if (data?.force_logout) {
          sessionStorage.removeItem('stock_terminal_auth');
          sessionStorage.removeItem('stock_terminal_is_admin');
          sessionStorage.removeItem('stock_terminal_admin_token');
          sessionStorage.removeItem('stock_terminal_session_id');
          sessionStorage.removeItem('stock_terminal_login_id');
          sessionStorage.removeItem('stock_terminal_user_name');
          sessionStorage.removeItem('stock_terminal_user_id');
          setIsAdmin(false);
          setShowAdminModal(false);
          setInspectingUser(null);
          setIsAuthenticated(false);
        }
      } catch {
        // ignore transient network error
      }
    };

    sendHeartbeat();
    const hbTimer = setInterval(() => {
      if (!document.hidden) sendHeartbeat();
    }, 30000);

    const handlePageHide = () => {
      try {
        const sid = sessionStorage.getItem('stock_terminal_session_id') || '';
        const payload = JSON.stringify({ session_id: sid, user_id: userId });
        if (navigator.sendBeacon) {
          navigator.sendBeacon('/api/auth/logout', new Blob([payload], { type: 'application/json' }));
        }
      } catch {
        // ignore
      }
    };
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      active = false;
      clearInterval(hbTimer);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [isAuthenticated, userId, userName, isAdmin, activeTab]);

  useEffect(() => {
    let isMounted = true;
    let pollInterval: NodeJS.Timeout;
    
    const fetchData = async () => {
      // Fetch prices and global quickly to unlock UI
      try {
        const [pricesRes, globalRes] = await Promise.allSettled([
          fetch('/api/prices').then(r => r.ok ? r.json() : []),
          fetch('/api/global').then(r => r.ok ? r.json() : { indices: [], stocks: [] })
        ]);
        
        if (!isMounted) return;

        if (pricesRes.status === 'fulfilled') {
          const rawStocks = pricesRes.value;
          setStocks(Array.isArray(rawStocks) ? rawStocks.sort((a: any, b: any) => b.market_cap - a.market_cap) : []);
        }
        if (globalRes.status === 'fulfilled') setGlobalData(globalRes.value);
        
      } catch (e) {
        console.error("Failed to fetch fast data", e);
      } finally {
        if (isMounted) setLoading(false);
      }
      
      // Start polling for real-time prices every 5 seconds
      pollInterval = setInterval(async () => {
        if (!document.hidden) {
          try {
            const [pRes, gRes] = await Promise.allSettled([
              fetch('/api/prices').then(r => r.ok ? r.json() : []),
              fetch('/api/global').then(r => r.ok ? r.json() : { indices: [], stocks: [] })
            ]);
            if (!isMounted) return;
            if (pRes.status === 'fulfilled') {
              const rawStocks = pRes.value;
              setStocks(Array.isArray(rawStocks) ? rawStocks.sort((a: any, b: any) => b.market_cap - a.market_cap) : []);
            }
            if (gRes.status === 'fulfilled') setGlobalData(gRes.value);
          } catch (e) {
            console.error("Polling error", e);
          }
        }
      }, 5000);
      
      // Fetch news in background as it takes ~10s
      try {
        const newsData = await fetch('/api/news').then(r => r.ok ? r.json() : []);
        if (isMounted) setNews(newsData);
      } catch (e) {
        console.error("Failed to fetch news", e);
      }
    };
    fetchData();
    return () => { 
      isMounted = false; 
      if (pollInterval) clearInterval(pollInterval);
    };
  }, []);

  const [forceCategory, setForceCategory] = useState<string | null>(null);

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#070709] text-white font-sans">
        <div className="animate-pulse text-sm text-gray-400">보안 세션 확인 중...</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <PrivateAccessGate
        onAuthenticate={() => {
          setIsAuthenticated(true);
          if (typeof window !== 'undefined') {
            const adminFlag =
              sessionStorage.getItem('stock_terminal_is_admin') === 'true' &&
              Boolean(sessionStorage.getItem('stock_terminal_admin_token'));
            if (adminFlag) {
              setIsAdmin(true);
            } else {
              sessionStorage.removeItem('stock_terminal_is_admin');
              sessionStorage.removeItem('stock_terminal_admin_token');
              setIsAdmin(false);
            }
            setUserName(sessionStorage.getItem('stock_terminal_user_name') || '');
            const storedUid = sessionStorage.getItem('stock_terminal_user_id');
            setUserId(storedUid || (adminFlag ? 'admin' : 'guest'));
            setInspectingUser(null);
            setShowAdminModal(false);
          }
        }}
      />
    );
  }

  const activeUserId = isAdmin && inspectingUser ? inspectingUser.userId : userId;
  const activeUserName = isAdmin && inspectingUser ? inspectingUser.userName : userName;

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-black text-white font-sans">
        <div className="animate-pulse text-2xl font-bold">Loading Global Terminal...</div>
      </div>
    );
  }

  const handleIndexClick = async (idxName: string) => {
    let market = "KR";
    if (idxName.includes("S&P") || idxName.includes("NASDAQ")) market = "US";
    else if (idxName.includes("Nikkei")) market = "JP";
    else if (idxName.includes("Shanghai")) market = "CN";
    else if (idxName.includes("KOSDAQ")) market = "KOSDAQ";
    
    try {
      const res = await fetch(`/api/market/${market}/top50`);
      const top50 = res.ok ? await res.json() : [];
      
      setGlobalData((prev: any) => {
         const existing = prev.stocks.filter((s: any) => !(s.categories || []).includes(`${market} Top 50`));
         return { ...prev, stocks: [...top50, ...existing] };
      });
      setForceCategory(`${market} Top 50`);
      setActiveTab('price');
    } catch (e) {
      console.error(e);
    }
  };

  return (
    <div className="min-h-screen bg-black text-gray-100 font-sans flex flex-col text-sm overflow-hidden">
      {/* Global Marquee Bar */}
      <div className="h-8 bg-[#111] border-b border-gray-800 flex items-center px-4 overflow-hidden text-xs font-mono">
        <span className="font-bold text-yellow-500 mr-4 whitespace-nowrap">GLOBAL MARKETS</span>
        <div className="flex animate-marquee whitespace-nowrap">
          {/* Exchange Rates First */}
          {[...(globalData.indices || [])].filter((idx: any) => idx.name.includes('/KRW')).map((idx: any, i: number) => {
            const label = idx.name === "USD/KRW" ? "원/달러" : (idx.name === "JPY/KRW" ? "원/엔(100)" : "원/위안");
            return (
              <div key={`fx-${i}`} className="flex mx-4 items-center bg-[#1a1a1a] px-3 py-0.5 rounded border border-gray-700">
                <span className="text-gray-400 mr-2">{label}</span>
                <span className="font-bold text-yellow-400 mr-2">{idx.price.toLocaleString(undefined, {minimumFractionDigits: 2})}</span>
                <span className={idx.change > 0 ? 'text-red-500' : 'text-blue-500'}>
                  {idx.change > 0 ? '▲' : '▼'}{Math.abs(idx.change).toFixed(2)} ({idx.change > 0 ? '+' : ''}{idx.changePct.toFixed(2)}%)
                </span>
              </div>
            );
          })}
          
          {/* Indices Second */}
          {[...(globalData.indices || [])].filter((idx: any) => !idx.name.includes('/KRW')).sort((a: any, b: any) => {
            const isAKR = a.name.includes("KOSPI") || a.name.includes("KOSDAQ");
            const isBKR = b.name.includes("KOSPI") || b.name.includes("KOSDAQ");
            if (isAKR && !isBKR) return -1;
            if (!isAKR && isBKR) return 1;
            return 0;
          }).map((idx: any, i: number) => (
            <div 
              key={i} 
              className="flex mx-4 cursor-pointer hover:bg-gray-800 px-2 rounded items-center"
              onClick={() => handleIndexClick(idx.name)}
              title={`${idx.name} 클릭 시 시총 상위 50 종목 조회`}
            >
              <span className="text-gray-400 mr-2">{idx.name}</span>
              <span className="font-bold text-gray-200 mr-2">{idx.price.toLocaleString()}</span>
              <span className={idx.change > 0 ? 'text-red-500' : 'text-blue-500'}>
                {idx.change > 0 ? '▲' : '▼'}{Math.abs(idx.changePct)}%
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Main Navbar: 상단 슬림 브랜드+관리자 드롭다운 / 하단 2단(특별화면 + 일반 기능메뉴) 전체 폭 중심 배치 */}
      <nav className="bg-[#0a0a0a] border-b border-gray-800 flex flex-col px-3 md:px-4 py-2 gap-1.5 relative z-30">
        {/* 1행: 좌측 로고 & 우측 관리자 화면 드롭다운 */}
        <div className="flex items-center justify-between w-full gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-base sm:text-lg font-black tracking-tighter whitespace-nowrap">
              STOCK<span className="text-red-600">CODING</span> <span className="hidden sm:inline text-gray-300">TERMINAL</span>
            </h1>

            {/* 관리자가 특정 회원 계좌를 열람 중일 때 복귀 버튼 */}
            {isAdmin && inspectingUser && (
              <button
                onClick={() => setInspectingUser(null)}
                className="px-2 py-0.5 text-[11px] bg-amber-600 hover:bg-amber-500 border border-amber-300 text-slate-950 rounded-lg font-extrabold flex items-center gap-1 shadow cursor-pointer"
              >
                <span>🔍 {inspectingUser.userName} 계좌 열람중 (복귀 ✕)</span>
              </button>
            )}

            {/* 회원 등급 표시 배지 (비관리자 로그인 시) */}
            {!isAdmin && permissionsLoaded && (
              <span
                className={`px-2 py-0.5 text-[11px] rounded-lg border font-extrabold flex items-center gap-1 ${
                  hasAnySpecialAccess
                    ? 'bg-amber-950/80 border-amber-500/70 text-amber-200'
                    : 'bg-sky-950/80 border-sky-500/60 text-sky-200'
                }`}
              >
                <span>{hasAnySpecialAccess ? '⭐' : '👤'}</span>
                <span>
                  {hasAnySpecialAccess ? '특별회원' : '일반 승인회원'}
                  {userName ? ` · ${userName}` : ''}
                </span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* 관리자화면 / 계정관리 드롭다운 */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowAdminDropdown((v) => !v)}
                className={`px-3 py-1 text-xs rounded-lg border font-extrabold flex items-center gap-1.5 shadow cursor-pointer transition ${
                  isAdmin
                    ? 'bg-amber-950/90 hover:bg-amber-900 border-amber-400/80 text-amber-200 hover:text-white'
                    : 'bg-gray-900 hover:bg-gray-800 border-gray-600 text-gray-200 hover:text-white'
                }`}
              >
                <span>{isAdmin ? '👑' : '⚙️'}</span>
                <span>{isAdmin ? '관리자 화면' : '계정 관리'}</span>
                <span className="text-[10px] opacity-80">{showAdminDropdown ? '▲' : '▼'}</span>
              </button>

              {showAdminDropdown && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowAdminDropdown(false)}
                  />
                  <div className="absolute right-0 mt-1.5 w-60 bg-[#0f1523] border border-amber-500/50 rounded-xl shadow-2xl py-1.5 z-50 space-y-0.5">
                    <div className="px-3 py-1.5 border-b border-gray-800 text-[10px] text-gray-400 flex items-center justify-between">
                      <span>접속 계정</span>
                      <span className="font-bold text-amber-300">{isAdmin ? '👑 관리자 (admin)' : (userName || userId)}</span>
                    </div>

                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowAdminDropdown(false);
                          setShowAdminModal(true);
                        }}
                        className="w-full px-3 py-2 text-left text-xs font-extrabold text-amber-200 hover:bg-amber-950/70 flex items-center gap-2 cursor-pointer transition"
                      >
                        <span>👑</span>
                        <div>
                          <div>관리자 전용 통합 관제 센터</div>
                          <div className="text-[10px] font-normal text-gray-400">회원 승인 · 화면권한 · 계좌 감독</div>
                        </div>
                      </button>
                    )}

                    {(isAdmin || hasAnySpecialAccess) && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowAdminDropdown(false);
                          setShowAccountModal(true);
                        }}
                        className="w-full px-3 py-2 text-left text-xs font-bold text-emerald-200 hover:bg-emerald-950/60 flex items-center gap-2 cursor-pointer transition"
                      >
                        <span>🏦</span>
                        <div>
                          <div>내 증권사 계좌 연결</div>
                          <div className="text-[10px] font-normal text-gray-400">KIS API 및 개인 트레이딩 설정</div>
                        </div>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setShowAdminDropdown(false);
                        setShowChangePasswordModal(true);
                      }}
                      className="w-full px-3 py-2 text-left text-xs font-bold text-cyan-200 hover:bg-cyan-950/60 flex items-center gap-2 cursor-pointer transition"
                    >
                      <span>🔑</span>
                      <span>비밀번호 변경</span>
                    </button>

                    <div className="border-t border-gray-800 my-1" />

                    <button
                      type="button"
                      onClick={() => {
                        setShowAdminDropdown(false);
                        if (typeof window !== 'undefined') {
                          const sid = sessionStorage.getItem('stock_terminal_session_id') || '';
                          const tok = sessionStorage.getItem('stock_terminal_admin_token') || '';
                          fetch('/api/auth/logout', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ session_id: sid, user_id: userId, admin_token: tok }),
                          }).catch(() => {});
                          sessionStorage.removeItem('stock_terminal_auth');
                          sessionStorage.removeItem('stock_terminal_is_admin');
                          sessionStorage.removeItem('stock_terminal_admin_token');
                          sessionStorage.removeItem('stock_terminal_session_id');
                          sessionStorage.removeItem('stock_terminal_login_id');
                          sessionStorage.removeItem('stock_terminal_user_name');
                          sessionStorage.removeItem('stock_terminal_user_id');
                          localStorage.removeItem('stock_terminal_auth');
                        }
                        setIsAdmin(false);
                        setShowAdminModal(false);
                        setInspectingUser(null);
                        setIsAuthenticated(false);
                      }}
                      className="w-full px-3 py-2 text-left text-xs font-bold text-red-300 hover:bg-red-950/70 flex items-center gap-2 cursor-pointer transition"
                    >
                      <span>🔒</span>
                      <span>로그아웃 / 보안 잠금</span>
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* 모바일 전체 메뉴 그리드 토글 버튼 */}
            <button
              onClick={() => setShowMobileMenuDrawer(v => !v)}
              className="md:hidden px-2.5 py-1 text-[11px] bg-indigo-600 hover:bg-indigo-500 border border-indigo-400 text-white rounded-lg font-extrabold flex items-center gap-1 shadow"
            >
              <span>{showMobileMenuDrawer ? '✕ 닫기' : '☰ 전체메뉴'}</span>
            </button>
          </div>
        </div>

        {/* 모바일 전체메뉴 2열 그리드 드로어 */}
        {showMobileMenuDrawer && (
          <div className="md:hidden w-full bg-[#0d111a] border border-gray-700 rounded-xl p-3 mb-2 shadow-2xl space-y-2">
            <div className="flex items-center justify-between border-b border-gray-800 pb-1.5">
              <span className="text-xs font-extrabold text-indigo-300">📱 전체 메뉴 한눈에 보기 (터치하여 즉시 이동)</span>
              <button
                onClick={() => setShowMobileMenuDrawer(false)}
                className="text-xs text-gray-400 hover:text-white px-2 py-0.5 rounded bg-gray-800"
              >
                닫기 ✕
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5 max-h-[60vh] overflow-y-auto">
              {[
                { id: 'integrated_pnl', label: '⭐ 통합관리 (통합손익)', accent: 'border-amber-500/70 text-amber-200', special: true },
                { id: 'futures_sim', label: '⭐ 선물오버나잇', accent: 'border-emerald-500/60 text-emerald-200', special: true },
                { id: 'order', label: '⭐ 매수주문 (Orders)', accent: 'border-red-500/60 text-red-300', special: true },
                { id: 'etf_strategy', label: '⭐ ETF 로테이션', accent: 'border-sky-500/50 text-sky-200', special: true },
                { id: 'etf_history', label: '⭐ 시뮬레이션 히스토리', accent: 'border-sky-500/50 text-sky-200', special: true },
                { id: 'etf', label: '🗺️ ETF/ETN 맵', accent: 'border-sky-500/50 text-sky-200', special: false },
                { id: 'sector_rs', label: '📈 섹터 상대강도 (Sector RS)', accent: 'border-rose-500/60 text-rose-200', special: false },
                { id: 'tetris', label: '🧱 종목 필터링 (Tetris)', accent: 'border-purple-500/50 text-purple-200', special: false },
                { id: 'catalyst', label: '⚡ 뉴스·테마 모멘텀', accent: 'border-amber-500/60 text-amber-200', special: false },
                { id: 'target', label: '🎯 AI 목표가/수익률', accent: 'border-rose-500/60 text-rose-200', special: false },
                { id: 'dartlab', label: '📊 재무분석 (DartLab)', accent: 'border-indigo-500/60 text-indigo-200', special: false },
                { id: 'reports', label: '📑 증권사 리포트 요약', accent: 'border-indigo-500/50 text-indigo-200', special: false },
                { id: 'price', label: '📈 시세/차트 (Prices)', accent: 'border-gray-600 text-gray-200', special: false },
                { id: 'search', label: '🔍 종목조회 (Search)', accent: 'border-gray-600 text-gray-200', special: false },
                { id: 'heatmap', label: '🟩 AI 힛맵', accent: 'border-emerald-500/50 text-emerald-200', special: false },
                { id: 'trending', label: '🔥 핫 주식 (Trending)', accent: 'border-amber-500/50 text-amber-200', special: false },
                { id: 'globalnews', label: '🌐 글로벌 뉴스 랭킹', accent: 'border-indigo-500/50 text-indigo-200', special: false },
                { id: 'sector', label: '🏭 업종 분석 (Sectors)', accent: 'border-blue-500/50 text-blue-200', special: false },
                { id: 'competitor', label: '⚔️ 경쟁업체 분석', accent: 'border-amber-500/50 text-amber-200', special: false },
                { id: 'global', label: '🌍 글로벌 지수', accent: 'border-orange-500/50 text-orange-200', special: false },
                { id: 'derivatives', label: '📊 파생/수급 랩', accent: 'border-teal-500/50 text-teal-200', special: false },
                { id: 'scanner', label: '🕷️ DB크롤링 스캐너', accent: 'border-blue-500/50 text-blue-200', special: false },
              ]
                .filter((item) => isMenuAllowed(item.id))
                .map((item) => (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveTab(item.id as any);
                      setShowMobileMenuDrawer(false);
                    }}
                    className={`px-3 py-2.5 rounded-lg text-left text-xs font-bold border transition-all truncate flex items-center justify-between ${
                      activeTab === item.id
                        ? 'bg-indigo-600 border-indigo-400 text-white shadow-lg'
                        : `bg-[#141926] ${item.accent} hover:bg-gray-800`
                    }`}
                  >
                    <span className="truncate">{item.label}</span>
                  </button>
                ))}
            </div>
          </div>
        )}

        {/* 2행(위): ⭐ 특별화면 5개 전용 바 (권한 보유자만 표시, 화면 폭 100%) */}
        {hasAnySpecialAccess && (
          <div className="flex items-center gap-1.5 w-full overflow-x-auto md:flex-wrap border-t border-gray-800/70 pt-1.5">
            <span className="px-2 py-1 rounded bg-amber-950/80 border border-amber-500/50 text-amber-300 text-[10px] font-black whitespace-nowrap flex-shrink-0">
              ⭐ 특별화면
            </span>
            {isMenuAllowed('integrated_pnl') && (
              <button
                onClick={() => setActiveTab('integrated_pnl')}
                className={`px-3 py-1 rounded font-extrabold text-xs border whitespace-nowrap flex-shrink-0 flex items-center gap-1 cursor-pointer ${
                  activeTab === 'integrated_pnl'
                    ? 'bg-amber-900/60 border-amber-400 text-amber-200 shadow-md shadow-amber-900/40'
                    : 'bg-amber-950/35 border-amber-700/60 text-amber-300 hover:text-amber-100'
                }`}
              >
                <span>📋 통합관리</span>
              </button>
            )}
            {isMenuAllowed('futures_sim') && (
              <button
                onClick={() => setActiveTab('futures_sim')}
                className={`px-3 py-1 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 flex items-center gap-1 cursor-pointer ${
                  activeTab === 'futures_sim'
                    ? 'bg-emerald-900/50 border-emerald-500 text-emerald-200 shadow-md shadow-emerald-900/40'
                    : 'bg-emerald-950/30 border-emerald-800/60 text-emerald-400 hover:text-emerald-200'
                }`}
              >
                <span>🚀 선물오버나잇</span>
              </button>
            )}
            {isMenuAllowed('order') && (
              <button
                onClick={() => setActiveTab('order')}
                className={`px-3 py-1 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 flex items-center gap-1 cursor-pointer ${
                  activeTab === 'order'
                    ? 'bg-red-900/40 border-red-600 text-red-300 shadow-md shadow-red-900/30'
                    : 'bg-red-950/25 border-red-800/50 text-red-300 hover:text-red-200'
                }`}
              >
                <span>🚨 매수주문</span>
              </button>
            )}
            {isMenuAllowed('etf_strategy') && (
              <button
                onClick={() => setActiveTab('etf_strategy')}
                className={`px-3 py-1 rounded font-bold text-xs border transition-colors whitespace-nowrap flex-shrink-0 flex items-center gap-1 cursor-pointer ${
                  activeTab === 'etf_strategy'
                    ? 'bg-indigo-900/50 border-indigo-400 text-white shadow-md shadow-indigo-900/30'
                    : 'bg-indigo-950/25 border-indigo-800/50 text-indigo-300 hover:text-white'
                }`}
              >
                <span>⚡ ETF 로테이션</span>
              </button>
            )}
            {isMenuAllowed('etf_history') && (
              <button
                onClick={() => setActiveTab('etf_history')}
                className={`px-3 py-1 rounded font-bold text-xs border transition-colors whitespace-nowrap flex-shrink-0 flex items-center gap-1 cursor-pointer ${
                  activeTab === 'etf_history'
                    ? 'bg-indigo-900/40 border-indigo-300 text-white'
                    : 'bg-indigo-950/20 border-indigo-800/40 text-gray-300 hover:text-white'
                }`}
              >
                <span>📜 시뮬레이션 히스토리</span>
              </button>
            )}
          </div>
        )}

        {/* 3행(아래): 📊 핵심 기능 메뉴 전체 바 (화면 폭 100%, 가로 스크롤 없이 한눈에 선택) */}
        <div className="flex items-center gap-1 w-full overflow-x-auto md:flex-wrap border-t border-gray-800/70 pt-1.5">
          <span className="px-2 py-1 rounded bg-indigo-950/80 border border-indigo-500/40 text-indigo-300 text-[10px] font-black whitespace-nowrap flex-shrink-0 mr-0.5">
            📊 기능메뉴
          </span>
          {isMenuAllowed('etf') && (
            <button
              onClick={() => setActiveTab('etf')}
              className={`px-3 py-1.5 rounded font-bold text-xs border transition-colors whitespace-nowrap flex-shrink-0 ${activeTab === 'etf' ? 'bg-indigo-900/40 border-indigo-500 text-white' : 'border-transparent text-gray-300 hover:text-white'}`}
            >
              ETF/ETN 맵
            </button>
          )}
          {isMenuAllowed('sector_rs') && (
            <button
              onClick={() => setActiveTab('sector_rs')}
              className={`px-3 py-1.5 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 ${
                activeTab === 'sector_rs'
                  ? 'bg-rose-900/40 border-rose-500 text-rose-300 shadow-md shadow-rose-900/30'
                  : 'bg-transparent border-transparent text-gray-300 hover:text-white'
              }`}
            >
              📈 섹터 상대강도 (Sector RS)
            </button>
          )}
          {isMenuAllowed('tetris') && (
            <button
              onClick={() => setActiveTab('tetris')}
              className={`px-3 py-1.5 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 ${
                activeTab === 'tetris'
                  ? 'bg-purple-900/30 border-purple-700 text-purple-400'
                  : 'bg-transparent border-transparent text-gray-300 hover:text-white'
              }`}
            >
              종목 필터링 (Tetris)
            </button>
          )}
          {isMenuAllowed('catalyst') && (
            <button
              onClick={() => setActiveTab('catalyst')}
              className={`px-3 py-1.5 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 ${
                activeTab === 'catalyst'
                  ? 'bg-amber-900/40 border-amber-500 text-amber-200 shadow-md shadow-amber-900/30'
                  : 'bg-transparent border-transparent text-amber-300/90 hover:text-amber-200'
              }`}
            >
              ⚡ 뉴스·테마 모멘텀
            </button>
          )}
          {isMenuAllowed('target') && (
            <button
              onClick={() => setActiveTab('target')}
              className={`px-3 py-1.5 rounded font-bold text-xs border transition-colors whitespace-nowrap flex-shrink-0 ${
                activeTab === 'target' ? 'bg-rose-900/40 border-red-500 text-white' : 'border-transparent text-gray-300 hover:text-white'
              }`}
            >
              🎯 AI 목표가/수익률
            </button>
          )}
          {isMenuAllowed('dartlab') && (
            <button
              onClick={() => setActiveTab('dartlab')}
              className={`px-3 py-1.5 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 ${
                activeTab === 'dartlab'
                  ? 'bg-indigo-900/50 border-indigo-500 text-indigo-200 shadow-md shadow-indigo-900/30'
                  : 'bg-transparent border-transparent text-gray-400 hover:text-gray-200'
              }`}
            >
              📊 재무분석 (DartLab)
            </button>
          )}
          {isMenuAllowed('reports') && (
            <button
              onClick={() => setActiveTab('reports')}
              className={`px-3 py-1.5 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 ${
                activeTab === 'reports'
                  ? 'bg-indigo-900/50 border-indigo-500 text-indigo-200 shadow-md shadow-indigo-900/40'
                  : 'bg-transparent border-transparent text-gray-400 hover:text-gray-200'
              }`}
            >
              📑 증권사 리포트 요약
            </button>
          )}
          {isMenuAllowed('price') && (
            <button
              onClick={() => setActiveTab('price')}
              className={`px-3 py-1.5 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 ${
                activeTab === 'price'
                  ? 'bg-gray-800 border-gray-600 text-white'
                  : 'bg-transparent border-transparent text-gray-400 hover:text-gray-200'
              }`}
            >
              시세/차트 (Prices)
            </button>
          )}
          {isMenuAllowed('search') && (
            <button
              onClick={() => setActiveTab('search')}
              className={`px-3 py-1.5 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 ${
                activeTab === 'search'
                  ? 'bg-gray-800 border-gray-600 text-white'
                  : 'bg-transparent border-transparent text-gray-400 hover:text-gray-200'
              }`}
            >
              종목조회 (Search)
            </button>
          )}
          {isMenuAllowed('globalnews') && (
            <button
              onClick={() => setActiveTab('globalnews')}
              className={`px-3 py-1.5 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 ${
                activeTab === 'globalnews'
                  ? 'bg-indigo-900/40 border-indigo-600 text-indigo-300'
                  : 'bg-transparent border-transparent text-gray-400 hover:text-gray-200'
              }`}
            >
              글로벌 뉴스 중요도 랭킹
            </button>
          )}
          {isMenuAllowed('heatmap') && (
            <button onClick={() => setActiveTab('heatmap')} className={`px-3 py-1.5 rounded font-bold text-xs border transition-colors whitespace-nowrap flex-shrink-0 ${activeTab === 'heatmap' ? 'bg-emerald-900/40 border-green-500 text-white' : 'border-transparent text-gray-400 hover:text-white'}`}>AI 힛맵</button>
          )}
          {isMenuAllowed('trending') && (
            <button onClick={() => setActiveTab('trending')} className={`px-3 py-1.5 rounded font-bold text-xs border transition-colors whitespace-nowrap flex-shrink-0 ${activeTab === 'trending' ? 'bg-amber-900/40 border-yellow-500 text-white' : 'border-transparent text-gray-400 hover:text-white'}`}>🔥 핫 주식 (Trending)</button>
          )}
          {isMenuAllowed('sector') && (
            <button
              onClick={() => setActiveTab('sector')}
              className={`px-3 py-1.5 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 ${
                activeTab === 'sector'
                  ? 'bg-blue-900/30 border-blue-700 text-blue-400'
                  : 'bg-transparent border-transparent text-gray-400 hover:text-gray-200'
              }`}
            >
              업종 분석 (Sectors)
            </button>
          )}
          {isMenuAllowed('competitor') && (
            <button
              onClick={() => setActiveTab('competitor')}
              className={`px-3 py-1.5 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 ${
                activeTab === 'competitor'
                  ? 'bg-yellow-900/30 border-yellow-700 text-yellow-400'
                  : 'bg-transparent border-transparent text-gray-400 hover:text-gray-200'
              }`}
            >
              경쟁업체 분석 (Competitors)
            </button>
          )}
          {isMenuAllowed('global') && (
            <button
              onClick={() => setActiveTab('global')}
              className={`px-3 py-1.5 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 ${
                activeTab === 'global'
                  ? 'bg-orange-900/30 border-orange-700 text-orange-400'
                  : 'bg-transparent border-transparent text-gray-400 hover:text-gray-200'
              }`}
            >
              글로벌 지수 (Global)
            </button>
          )}
          {isMenuAllowed('derivatives') && (
            <button
              onClick={() => setActiveTab('derivatives')}
              className={`px-3 py-1.5 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 ${
                activeTab === 'derivatives'
                  ? 'bg-teal-900/30 border-teal-700 text-teal-400'
                  : 'bg-transparent border-transparent text-gray-400 hover:text-gray-200'
              }`}
            >
              파생/수급 랩
            </button>
          )}
          {isMenuAllowed('scanner') && (
            <button
              onClick={() => setActiveTab('scanner')}
              className={`px-2.5 py-1 rounded font-bold text-xs border whitespace-nowrap flex-shrink-0 cursor-pointer ${
                activeTab === 'scanner'
                  ? 'bg-blue-900/30 border-blue-700 text-blue-400'
                  : 'bg-transparent border-transparent text-gray-400 hover:text-gray-200'
              }`}
            >
              DB크롤링 스캐너
            </button>
          )}
        </div>
      </nav>

      {/* Main Content Area */}
      <main className="flex-1 overflow-y-auto lg:overflow-hidden relative pb-14 md:pb-0">
        {!permissionsLoaded && !isAdmin ? (
          <div className="h-full min-h-[70vh] flex items-center justify-center bg-[#070b14] text-slate-400 text-xs animate-pulse">
            회원 메뉴 권한을 확인하는 중입니다...
          </div>
        ) : !isMenuAllowed(activeTab) ? (
          <div className="h-full min-h-[70vh] flex items-center justify-center p-6 bg-[#070b14]">
            <div className="max-w-xl w-full bg-[#0f1623] border border-red-500/50 rounded-2xl p-6 sm:p-8 text-center space-y-5 shadow-2xl">
              <div className="w-16 h-16 mx-auto rounded-full bg-red-950/80 border border-red-500/60 flex items-center justify-center text-3xl">
                🔒
              </div>
              <div className="space-y-2">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-950/90 border border-red-500/50 text-red-300 text-xs font-extrabold">
                  <span>{accountApproved ? '⭐ 특별화면 / 메뉴 접근 제한' : '⏳ 일반화면 승인 필요'}</span>
                </div>
                <h2 className="text-lg sm:text-xl font-black text-white">
                  {!accountApproved
                    ? '승인된 일반 신청 회원만 이용할 수 있습니다'
                    : (SPECIAL_MENU_IDS as readonly string[]).includes(activeTab)
                    ? '5개 특별화면은 관리자가 별도 지정한 특별 회원만 이용할 수 있습니다'
                    : '현재 해당 일반화면 메뉴 이용이 제한되어 있습니다'}
                </h2>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed bg-[#090d16] border border-slate-800 rounded-xl p-4">
                  {!accountApproved || !(SPECIAL_MENU_IDS as readonly string[]).includes(activeTab)
                    ? generalNoticeMessage
                    : menuNoticeMessage}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                {isMenuAllowed('tetris') && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('tetris')}
                    className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold cursor-pointer transition shadow-lg"
                  >
                    🧱 종목 필터링 (Tetris) 이동
                  </button>
                )}
                {isMenuAllowed('dartlab') && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('dartlab')}
                    className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold cursor-pointer transition shadow-lg"
                  >
                    📊 재무분석 (DartLab) 이동
                  </button>
                )}
                {isMenuAllowed('search') && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('search')}
                    className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-extrabold cursor-pointer transition"
                  >
                    🔍 종목조회 화면으로 이동
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : activeTab === 'integrated_pnl' ? (
          <IntegratedPnlSummaryView
            userId={activeUserId}
            userName={activeUserName}
            isAdmin={isAdmin}
            etfWeights={etfWeights}
            stocks={stocks}
            onNavigateTab={(tabId) => setActiveTab(tabId as any)}
          />
        ) : activeTab === 'search' ? (
          <StockDashboard stocks={stocks} globalStocks={globalData?.stocks || []} globalSearchTicker={globalSearchTicker} setGlobalSearchTicker={setGlobalSearchTicker} />
        ) : activeTab === 'price' ? (
          <PriceView stocks={stocks} globalStocks={globalData.stocks} news={news} forceCategory={forceCategory} globalSearchTicker={globalSearchTicker} setGlobalSearchTicker={setGlobalSearchTicker} />
        ) : activeTab === 'sector' ? (
          <SectorAnalysis />
        ) : activeTab === 'target' ? (
          <TargetAnalysis stocks={stocks} globalStocks={globalData.stocks} globalSearchTicker={globalSearchTicker} setGlobalSearchTicker={setGlobalSearchTicker} />
        ) : activeTab === 'order' ? (
          <OrderWindow
            stocks={stocks}
            userId={activeUserId}
            isAdmin={isAdmin}
            userName={activeUserName}
            onOpenAccountModal={() => setShowAccountModal(true)}
          />
        ) : activeTab === 'competitor' ? (
          <CompetitorAnalysis />
        ) : activeTab === 'global' ? (
          <GlobalIndicesView />
        ) : activeTab === 'trending' ? (
          <TrendingStocksView />
        ) : activeTab === 'etf' ? (
          <ETFView />
        ) : activeTab === 'etf_strategy' ? (
          <ETFStrategyView
            etfWeights={etfWeights}
            setEtfWeights={setEtfWeights}
            userId={activeUserId}
            isAdmin={isAdmin}
            userName={activeUserName}
            onOpenAccountModal={() => setShowAccountModal(true)}
          />
        ) : activeTab === 'etf_history' ? (
          <ETFSimulationHistoryView etfWeights={etfWeights} setEtfWeights={setEtfWeights} />
        ) : activeTab === 'derivatives' ? (
          <DerivativesView />
        ) : activeTab === 'futures_sim' ? (
          <FuturesSimulationView />
        ) : activeTab === 'scanner' ? (
          <MarketScannerView />
        ) : activeTab === 'globalnews' ? (
          <GlobalNewsRankingView onNavigateToSearch={(ticker) => { setGlobalSearchTicker(ticker); setActiveTab('search'); }} />
        ) : activeTab === 'sector_rs' ? (
          <SectorRelativeStrengthView
            onExploreSectorInTetris={(secName) => {
              setSelectedTetrisSector(secName);
              setActiveTab('tetris');
            }}
            onSelectStockTicker={(tk) => {
              setGlobalSearchTicker(tk);
              setActiveTab('search');
            }}
          />
        ) : activeTab === 'tetris' ? (
          <TetrisScreenerView
            setGlobalSearchTicker={(ticker: string) => { setGlobalSearchTicker(ticker); setActiveTab('search'); }}
            globalStocks={globalData?.stocks || []}
            stocks={stocks}
            initialSector={selectedTetrisSector}
            onNavigateSectorRS={() => setActiveTab('sector_rs')}
          />
        ) : activeTab === 'catalyst' ? (
          <CatalystMomentumRadarView
            onSelectStock={(ticker: string) => {
              setGlobalSearchTicker(ticker);
              setActiveTab('search');
            }}
          />
        ) : activeTab === 'dartlab' ? (
          <DartLabFinancialView initialTicker={globalSearchTicker || "005930"} onSelectTicker={(tk) => setGlobalSearchTicker(tk)} />
        ) : activeTab === 'reports' ? (
          <AnalystReportsView />
        ) : (
          <HeatmapView
            stocks={stocks}
            globalStocks={globalData?.stocks || []}
            onNavigateToStock={(ticker) => {
              setGlobalSearchTicker(ticker);
              setActiveTab('price');
            }}
          />
        )}
      </main>

      {/* 모바일 전용 하단 퀵 내비게이션 탭 바 (특별화면 권한자 vs 일반 승인 회원 자동 분기) */}
      <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0b0f19]/95 backdrop-blur-md border-t border-gray-800 grid grid-cols-5 h-14 px-1">
        {(hasAnySpecialAccess
          ? [
              { id: 'integrated_pnl', icon: '📋', label: '통합관리' },
              { id: 'futures_sim', icon: '🚀', label: '선물모델' },
              { id: 'order', icon: '🚨', label: '매수주문' },
              { id: 'etf_strategy', icon: '⚡', label: 'ETF로테' },
            ]
          : [
              { id: 'etf', icon: '🗺️', label: 'ETF맵' },
              { id: 'sector_rs', icon: '📈', label: '섹터RS' },
              { id: 'tetris', icon: '🧱', label: '종목필터' },
              { id: 'search', icon: '🔍', label: '종목조회' },
            ]
        )
          .filter((tab) => isMenuAllowed(tab.id))
          .map((tab) => (
            <button
              key={tab.id}
              onClick={() => {
                setActiveTab(tab.id as any);
                setShowMobileMenuDrawer(false);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition-colors ${
                activeTab === tab.id && !showMobileMenuDrawer
                  ? 'text-indigo-400 border-t-2 border-indigo-400 bg-indigo-950/30'
                  : 'text-gray-400 hover:text-gray-200'
              }`}
            >
              <span className="text-sm leading-none">{tab.icon}</span>
              <span>{tab.label}</span>
            </button>
          ))}
        <button
          onClick={() => setShowMobileMenuDrawer(v => !v)}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition-colors ${
            showMobileMenuDrawer
              ? 'text-amber-300 border-t-2 border-amber-400 bg-amber-950/30'
              : 'text-gray-400 hover:text-gray-200'
          }`}
        >
          <span className="text-sm leading-none">{showMobileMenuDrawer ? '✕' : '☰'}</span>
          <span>전체메뉴</span>
        </button>
      </div>
      
      {/* Footer Status Bar */}
      <footer className="hidden md:flex h-6 bg-[#111] border-t border-gray-800 items-center justify-between px-4 text-[10px] text-gray-500 font-mono">
        <div>CONNECTED | LIVE DATA</div>
        <div>MARKET OPEN</div>
      </footer>

      {/* 관리자 승인 관리 및 회원별 개별 계좌 감독 모달 (서버 검증된 관리자만 렌더) */}
      {isAdmin && (
        <AdminApprovalModal
          isOpen={showAdminModal}
          isAdminVerified={isAdmin}
          onClose={() => setShowAdminModal(false)}
          onUnauthorized={() => {
            setShowAdminModal(false);
            setIsAdmin(false);
            if (typeof window !== 'undefined') {
              sessionStorage.removeItem('stock_terminal_is_admin');
              sessionStorage.removeItem('stock_terminal_admin_token');
            }
          }}
          onPolicyUpdated={() => fetchUserMenuPermissions(userId, isAdmin)}
          onInspectUser={(targetUid, targetName) => {
            if (targetUid === 'admin') {
              setInspectingUser(null);
            } else {
              setInspectingUser({ userId: targetUid, userName: targetName });
            }
          }}
        />
      )}

      {/* 회원별 개별 증권사 계좌 연결 및 트레이딩 설정 모달 */}
      <UserTradingAccountModal
        isOpen={showAccountModal}
        onClose={() => setShowAccountModal(false)}
        userId={activeUserId}
        userName={activeUserName}
        isAdmin={isAdmin}
      />

      {/* 비밀번호 변경 모달 */}
      <ChangePasswordModal
        isOpen={showChangePasswordModal}
        onClose={() => setShowChangePasswordModal(false)}
        defaultName={userName}
        isAdmin={isAdmin}
      />
    </div>
  );
}
