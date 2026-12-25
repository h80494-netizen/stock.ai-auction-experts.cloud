'use client';

import React, { useState, useEffect, useMemo } from 'react';

interface UserRequestItem {
  id: number;
  login_id?: string;
  name: string;
  phone: string;
  email: string;
  requested_password: string;
  email_verified?: number;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  approved_at: string | null;
}

interface UserTradingOverviewItem {
  user_id: string;
  name: string;
  phone: string;
  role?: string;
  status: string;
  account: {
    user_id: string;
    is_connected: boolean;
    broker_code: string;
    broker_name: string;
    account_nickname?: string;
    account_mode: string;
    account_display: string;
    has_api_keys: boolean;
    max_total_capital: number;
    etf_order_qty: number;
    etf_auto_trade: boolean;
  };
  kr_holdings?: Array<{
    ticker: string;
    name: string;
    qty: number;
    buyPrice: number;
  }>;
  holdings?: Array<{
    ticker: string;
    name: string;
    qty: number;
    buyPrice: number;
  }>;
  kr_holdings_count?: number;
  holdings_count?: number;
  holdings_eval_krw?: number;
  kr_total_net_pnl?: number;
  total_realized_pnl_krw?: number;
  kr_trade_days?: number;
  trading_days_count?: number;
  etf_us_holdings?: Array<{
    ticker: string;
    name: string;
    qty: number;
    avg_buy_price_usd: number;
    curr_price_usd: number;
    eval_amount_usd: number;
  }>;
  etf_us_total_eval_usd?: number;
}

interface MenuAccessPolicy {
  mode: 'ALL_APPROVED' | 'SELECTED_USERS' | 'ADMIN_ONLY';
  restricted_menus: string[];
  allowed_user_ids: string[];
  menu_allowed_users: Record<string, string[]>;
  general_mode?: 'APPROVED_APPLICANTS' | 'ADMIN_ONLY';
  general_menus?: string[];
  general_enabled_menus?: string[];
  general_blocked_user_ids?: string[];
  notice_message: string;
  general_notice_message?: string;
  updated_at?: string;
}

interface OnlineUserItem {
  user_id: string;
  login_id: string;
  user_name: string;
  is_admin: boolean;
  ip_address: string;
  device_summary: string;
  current_tab: string;
  login_at: string;
  last_seen_at: string;
  idle_seconds: number;
  active_sessions: number;
}

interface DailySummaryItem {
  access_date: string;
  total_users: number;
  admin_users: number;
  member_users: number;
  total_logins: number;
  latest_activity_at: string;
}

interface DailyUserItem {
  access_date: string;
  user_id: string;
  login_id: string;
  user_name: string;
  is_admin: boolean;
  is_online_now: boolean;
  first_seen_at: string;
  last_seen_at: string;
  login_count: number;
  heartbeat_count: number;
  last_ip: string;
  device_summary: string;
  last_tab: string;
}

interface AccessAnalyticsData {
  server_time_kst: string;
  today_date: string;
  selected_date: string;
  online_window_sec: number;
  online_count: number;
  online_admin_count: number;
  online_member_count: number;
  today_unique_users: number;
  today_member_users: number;
  today_total_logins: number;
  online_users: OnlineUserItem[];
  daily_summary: DailySummaryItem[];
  selected_date_users: DailyUserItem[];
}

interface AdminApprovalModalProps {
  isOpen: boolean;
  isAdminVerified?: boolean;
  onClose: () => void;
  onUnauthorized?: () => void;
  onInspectUser?: (userId: string, userName: string) => void;
  onPolicyUpdated?: () => void;
}

const TAB_LABEL_MAP: Record<string, string> = {
  integrated_pnl: '📋 통합관리',
  futures_sim: '🚀 선물오버나잇',
  order: '🚨 매수주문',
  etf_strategy: '⚡ ETF 로테이션',
  etf_history: '📜 시뮬히스토리',
  etf: '🗺️ ETF/ETN 맵',
  sector_rs: '📈 섹터 상대강도',
  tetris: '🧱 종목 필터링',
  catalyst: '⚡ 뉴스·테마 모멘텀',
  target: '🎯 AI 목표가',
  dartlab: '📊 재무분석(DartLab)',
  reports: '📑 증권사 리포트',
  price: '📈 시세/차트',
  search: '🔍 종목조회',
  globalnews: '🌐 글로벌 뉴스',
  heatmap: '🟩 AI 힛맵',
  trending: '🔥 핫 주식',
  sector: '🏭 업종 분석',
  competitor: '⚔️ 경쟁업체 분석',
  global: '🌍 글로벌 지수',
  derivatives: '📊 파생/수급 랩',
  scanner: '🕷️ DB크롤링 스캐너',
};

const RESTRICTED_MENU_META = [
  { id: 'integrated_pnl', label: '📋 통합관리 (통합손익관리표)', shortLabel: '통합관리', mini: '통합' },
  { id: 'futures_sim', label: '🚀 선물오버나잇', shortLabel: '선물오버나잇', mini: '선물' },
  { id: 'order', label: '🚨 매수주문', shortLabel: '매수주문', mini: '매수' },
  { id: 'etf_strategy', label: '⚡ ETF 로테이션', shortLabel: 'ETF로테이션', mini: 'ETF' },
  { id: 'etf_history', label: '📜 시뮬레이션 히스토리', shortLabel: '시뮬히스토리', mini: '히스' },
];

const GENERAL_MENU_META = [
  { id: 'etf', label: '🗺️ ETF/ETN 맵' },
  { id: 'sector_rs', label: '📈 섹터 상대강도' },
  { id: 'tetris', label: '🧱 종목 필터링(Tetris)' },
  { id: 'target', label: '🎯 AI 목표가/수익률' },
  { id: 'dartlab', label: '📊 재무분석(DartLab)' },
  { id: 'reports', label: '📑 증권사 리포트' },
  { id: 'price', label: '📈 시세/차트' },
  { id: 'search', label: '🔍 종목조회' },
  { id: 'globalnews', label: '🌐 글로벌 뉴스' },
  { id: 'heatmap', label: '🟩 AI 힛맵' },
  { id: 'trending', label: '🔥 핫 주식' },
  { id: 'sector', label: '🏭 업종 분석' },
  { id: 'competitor', label: '⚔️ 경쟁업체 분석' },
  { id: 'global', label: '🌍 글로벌 지수' },
  { id: 'derivatives', label: '📊 파생/수급 랩' },
  { id: 'scanner', label: '🕷️ DB크롤링 스캐너' },
];

const CORE_GENERAL_MENU_IDS = ['etf', 'sector_rs', 'tetris', 'target', 'dartlab', 'reports', 'price', 'search'];

export default function AdminApprovalModal({
  isOpen,
  isAdminVerified = false,
  onClose,
  onUnauthorized,
  onInspectUser,
  onPolicyUpdated,
}: AdminApprovalModalProps) {
  const [adminPassword, setAdminPassword] = useState('');
  const [activeTab, setActiveTab] = useState<'requests' | 'presence' | 'trading' | 'settings'>('requests');
  const [requests, setRequests] = useState<UserRequestItem[]>([]);
  const [tradingOverview, setTradingOverview] = useState<UserTradingOverviewItem[]>([]);
  const [accessAnalytics, setAccessAnalytics] = useState<AccessAnalyticsData | null>(null);
  const [selectedAccessDate, setSelectedAccessDate] = useState<string>('');
  const [loadingAnalytics, setLoadingAnalytics] = useState<boolean>(false);
  const [deleteTarget, setDeleteTarget] = useState<UserRequestItem | null>(null);
  const [deletingUser, setDeletingUser] = useState<boolean>(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [showPasswordMap, setShowPasswordMap] = useState<Record<number, boolean>>({});

  // ⭐ 5대 특별화면 + 📊 일반화면(16개) 2단계 이용권한 제어 상태
  const [menuPolicy, setMenuPolicy] = useState<MenuAccessPolicy>({
    mode: 'SELECTED_USERS',
    restricted_menus: ['integrated_pnl', 'futures_sim', 'order', 'etf_strategy', 'etf_history'],
    allowed_user_ids: [],
    menu_allowed_users: {
      integrated_pnl: [],
      futures_sim: [],
      order: [],
      etf_strategy: [],
      etf_history: [],
    },
    general_mode: 'APPROVED_APPLICANTS',
    general_menus: GENERAL_MENU_META.map((m) => m.id),
    general_enabled_menus: GENERAL_MENU_META.map((m) => m.id),
    general_blocked_user_ids: [],
    notice_message:
      '현재 [통합관리 · 선물오버나잇 · 매수주문 · ETF 로테이션 · 시뮬레이션 히스토리] 5개 특별화면은 관리자가 별도 지정한 특별 회원 전용 메뉴입니다. 일반 승인 회원분들은 일반화면 분석 메뉴를 이용하실 수 있습니다.',
    general_notice_message:
      '일반화면은 회원가입 신청 후 관리자 승인을 받은 회원만 이용할 수 있습니다.',
  });
  const [selectedMenuScope, setSelectedMenuScope] = useState<'ALL_5_MENUS' | string>('ALL_5_MENUS');
  const [savingPolicy, setSavingPolicy] = useState(false);

  const getAdminCreds = (pwdOverride?: string) => {
    const tok =
      typeof window !== 'undefined'
        ? sessionStorage.getItem('stock_terminal_admin_token') || ''
        : '';
    const pw = (pwdOverride !== undefined ? pwdOverride : adminPassword).trim();
    return { admin_password: pw, admin_token: tok };
  };

  const hasAdminCreds = (pwdOverride?: string) => {
    const c = getAdminCreds(pwdOverride);
    return Boolean(c.admin_password || c.admin_token);
  };

  // 비밀번호 수정 인라인 상태
  const [editingId, setEditingId] = useState<number | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');

  // 관리자 마스터 비밀번호 변경 & 이메일 SMTP 설정 상태
  const [newAdminMasterPw, setNewAdminMasterPw] = useState('');
  const [confirmAdminMasterPw, setConfirmAdminMasterPw] = useState('');
  const [smtpForm, setSmtpForm] = useState({
    smtp_host: 'smtp.gmail.com',
    smtp_port: 587,
    smtp_user: '',
    smtp_password: '',
    smtp_sender_name: 'AI Stock Expert 2.0',
    is_configured: false,
  });

  // 모달 열릴 때 관리자 세션 토큰(또는 입력된 마스터 암호)으로 전체 DB·정책·접속현황 즉시 로드
  useEffect(() => {
    if (isOpen && isAdminVerified) {
      if (hasAdminCreds()) {
        fetchAllAdminData();
      }
    }
  }, [isOpen, isAdminVerified]);

  // 실시간 접속 현황 탭 열려 있을 때 15초마다 자동 새로고침
  useEffect(() => {
    if (!isOpen || !isAdminVerified || activeTab !== 'presence') return;
    const timer = setInterval(() => {
      if (!document.hidden && hasAdminCreds()) {
        fetchAccessAnalytics(selectedAccessDate);
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [isOpen, isAdminVerified, activeTab, selectedAccessDate]);

  const fetchAccessAnalytics = async (dateOverride?: string, pwd?: string) => {
    const creds = getAdminCreds(pwd);
    if (!creds.admin_password && !creds.admin_token) return;
    setLoadingAnalytics(true);
    try {
      const targetDate = dateOverride !== undefined ? dateOverride : selectedAccessDate;
      const res = await fetch('/api/auth/admin/access-analytics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...creds,
          selected_date: targetDate || '',
          days: 30,
        }),
      });
      if (res.status === 403) {
        if (onUnauthorized) onUnauthorized();
        return;
      }
      if (res.ok) {
        const json = await res.json();
        if (json.status === 'success' && json.data) {
          setAccessAnalytics(json.data);
          if (!targetDate && json.data.selected_date) {
            setSelectedAccessDate(json.data.selected_date);
          }
        }
      }
    } catch {
      // ignore
    } finally {
      setLoadingAnalytics(false);
    }
  };

  const fetchMenuPolicyOnly = async (pwd?: string) => {
    const creds = getAdminCreds(pwd);
    if (!creds.admin_password && !creds.admin_token) return;
    try {
      const res = await fetch('/api/auth/admin/menu-policy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creds),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.status === 'success' && data.data) {
          setMenuPolicy(data.data);
          if (Array.isArray(data.users) && requests.length === 0) {
            setRequests(data.users);
          }
        }
      }
    } catch {
      // ignore
    }
  };

  const fetchAllAdminData = async (pwd?: string) => {
    const creds = getAdminCreds(pwd);
    setIsLoading(true);
    setMsg(null);

    try {
      if (!creds.admin_password && !creds.admin_token) {
        setIsLoading(false);
        return;
      }

      await fetchMenuPolicyOnly(pwd);

      const [reqRes, ovRes, smtpRes, analyticsRes] = await Promise.all([
        fetch('/api/auth/admin/requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(creds),
        }),
        fetch('/api/auth/admin/trading-overview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(creds),
        }),
        fetch('/api/auth/admin/smtp-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(creds),
        }),
        fetch('/api/auth/admin/access-analytics', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...creds, selected_date: selectedAccessDate || '', days: 30 }),
        }),
      ]);

      if (reqRes.status === 403) {
        setMsg({ type: 'error', text: '관리자 접근 권한이 없습니다.' });
        setIsLoading(false);
        if (onUnauthorized) onUnauthorized();
        return;
      }

      const reqData = await reqRes.json();
      if (reqRes.ok && reqData.status === 'success') {
        setRequests(reqData.data || []);
      } else {
        setMsg({ type: 'error', text: reqData.detail || '관리자 인증에 실패했습니다.' });
        setIsLoading(false);
        return;
      }

      if (ovRes.ok) {
        const ovData = await ovRes.json();
        if (ovData.status === 'success') {
          setTradingOverview(ovData.data || []);
        }
      }

      if (analyticsRes.ok) {
        const anData = await analyticsRes.json();
        if (anData.status === 'success' && anData.data) {
          setAccessAnalytics(anData.data);
          if (!selectedAccessDate && anData.data.selected_date) {
            setSelectedAccessDate(anData.data.selected_date);
          }
        }
      }

      if (smtpRes.ok) {
        const smtpData = await smtpRes.json();
        if (smtpData.status === 'success' && smtpData.data) {
          setSmtpForm({
            smtp_host: smtpData.data.smtp_host || 'smtp.gmail.com',
            smtp_port: smtpData.data.smtp_port || 587,
            smtp_user: smtpData.data.smtp_user || '',
            smtp_password: smtpData.data.smtp_password_masked || '',
            smtp_sender_name: smtpData.data.smtp_sender_name || 'AI Stock Expert 2.0',
            is_configured: !!smtpData.data.is_configured,
          });
        }
      }
    } catch (err) {
      console.error(err);
      setMsg({ type: 'error', text: '서버와 통신할 수 없습니다.' });
    } finally {
      setIsLoading(false);
    }
  };

  // 정책 즉시 저장 헬퍼
  const persistMenuPolicy = async (nextPolicy: MenuAccessPolicy, showToast: boolean = true) => {
    const creds = getAdminCreds();
    if (!creds.admin_password && !creds.admin_token) {
      setMsg({ type: 'error', text: '관리자 세션이 만료되었습니다. 관리자 계정으로 다시 로그인해 주세요.' });
      return;
    }
    setMenuPolicy(nextPolicy);
    setSavingPolicy(true);
    try {
      const res = await fetch('/api/auth/admin/save-menu-policy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...creds,
          mode: nextPolicy.mode,
          allowed_user_ids: nextPolicy.allowed_user_ids,
          menu_allowed_users: nextPolicy.menu_allowed_users,
          general_mode: nextPolicy.general_mode || 'APPROVED_APPLICANTS',
          general_enabled_menus: nextPolicy.general_enabled_menus || GENERAL_MENU_META.map((m) => m.id),
          general_blocked_user_ids: nextPolicy.general_blocked_user_ids || [],
          notice_message: nextPolicy.notice_message,
          general_notice_message: nextPolicy.general_notice_message || '',
        }),
      });
      const data = await res.json();
      if (res.ok && data.status === 'success') {
        setMenuPolicy(data.data);
        if (showToast) {
          setMsg({
            type: 'success',
            text: data.message || '✅ 특별화면 5개 및 일반화면 이용권한 정책이 저장되었습니다.',
          });
        }
        if (onPolicyUpdated) onPolicyUpdated();
      } else {
        setMsg({ type: 'error', text: data.detail || '이용권한 정책 저장 실패' });
      }
    } catch {
      setMsg({ type: 'error', text: '서버 통신 오류로 정책을 저장하지 못했습니다.' });
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleModeChange = (newMode: 'ALL_APPROVED' | 'SELECTED_USERS' | 'ADMIN_ONLY') => {
    let defaultNotice = menuPolicy.notice_message;
    if (newMode === 'ADMIN_ONLY') {
      defaultNotice =
        '현재 [통합관리 · 선물오버나잇 · 매수주문 · ETF 로테이션 · 시뮬레이션 히스토리] 5개 특별화면은 [관리자 1인 전용 모드]로 이용이 제한되어 있습니다.';
    } else if (newMode === 'SELECTED_USERS') {
      defaultNotice =
        '현재 [통합관리 · 선물오버나잇 · 매수주문 · ETF 로테이션 · 시뮬레이션 히스토리] 5개 특별화면은 관리자가 별도 지정한 특별 회원 전용 메뉴입니다. 일반 승인 회원분들은 일반화면 분석 메뉴를 이용하실 수 있습니다.';
    } else {
      defaultNotice =
        '현재 승인된 모든 정회원에게 5개 특별화면(통합관리 · 선물오버나잇 · 매수주문 · ETF 로테이션 · 시뮬레이션 히스토리)이 개방되어 있습니다.';
    }
    const nextPolicy: MenuAccessPolicy = {
      ...menuPolicy,
      mode: newMode,
      notice_message: defaultNotice,
    };
    persistMenuPolicy(nextPolicy);
  };

  const handleGeneralModeChange = (newGeneralMode: 'APPROVED_APPLICANTS' | 'ADMIN_ONLY') => {
    const nextPolicy: MenuAccessPolicy = {
      ...menuPolicy,
      general_mode: newGeneralMode,
      general_notice_message:
        newGeneralMode === 'ADMIN_ONLY'
          ? '현재 일반화면이 관리자 긴급 잠금 모드입니다. 잠시 후 다시 이용해 주세요.'
          : '일반화면은 회원가입 신청 후 관리자 승인을 받은 회원만 이용할 수 있습니다.',
    };
    persistMenuPolicy(nextPolicy);
  };

  const handleToggleGeneralMenu = (menuId: string) => {
    const cur = new Set(menuPolicy.general_enabled_menus || GENERAL_MENU_META.map((m) => m.id));
    if (cur.has(menuId)) {
      cur.delete(menuId);
    } else {
      cur.add(menuId);
    }
    persistMenuPolicy({ ...menuPolicy, general_enabled_menus: Array.from(cur) }, false);
  };

  const handleToggleGeneralUserBlock = (uid: string) => {
    const blocked = new Set(menuPolicy.general_blocked_user_ids || []);
    if (blocked.has(uid)) {
      blocked.delete(uid);
    } else {
      blocked.add(uid);
    }
    persistMenuPolicy({ ...menuPolicy, general_blocked_user_ids: Array.from(blocked) }, false);
  };

  // 회원 칩 클릭 시 즉시 5대 특별화면 권한 ON / OFF 토글 (scopeOverride 지정 시 특정 메뉴 1개만 토글)
  const handleToggleUserPermission = (uid: string, scopeOverride?: string) => {
    const scope = scopeOverride || selectedMenuScope;
    const curGlobal = new Set(menuPolicy.allowed_user_ids || []);
    const nextMenuMap: Record<string, string[]> = { ...(menuPolicy.menu_allowed_users || {}) };

    if (scope === 'ALL_5_MENUS') {
      const hasAll5 = RESTRICTED_MENU_META.every(
        (m) => curGlobal.has(uid) || (nextMenuMap[m.id] || []).includes(uid)
      );
      if (hasAll5) {
        curGlobal.delete(uid);
        RESTRICTED_MENU_META.forEach((m) => {
          const s = new Set(nextMenuMap[m.id] || []);
          s.delete(uid);
          nextMenuMap[m.id] = Array.from(s);
        });
      } else {
        curGlobal.add(uid);
        RESTRICTED_MENU_META.forEach((m) => {
          const s = new Set(nextMenuMap[m.id] || []);
          s.add(uid);
          nextMenuMap[m.id] = Array.from(s);
        });
      }
    } else {
      // 특정 특별화면 1개에 대해서만 토글
      const targetSet = new Set(nextMenuMap[scope] || []);
      if (curGlobal.has(uid)) {
        // 기존에 5개 일괄(allowed_user_ids)에 들어있었다면 개별 맵으로 펼친 뒤 해당 1개만 해제
        curGlobal.delete(uid);
        RESTRICTED_MENU_META.forEach((m) => {
          const s = new Set(nextMenuMap[m.id] || []);
          if (m.id === scope) {
            s.delete(uid);
          } else {
            s.add(uid);
          }
          nextMenuMap[m.id] = Array.from(s);
        });
      } else if (targetSet.has(uid)) {
        targetSet.delete(uid);
        nextMenuMap[scope] = Array.from(targetSet);
      } else {
        targetSet.add(uid);
        nextMenuMap[scope] = Array.from(targetSet);
        // 5개 모두 허용되었으면 allowed_user_ids에도 동기화
        if (RESTRICTED_MENU_META.every((m) => (nextMenuMap[m.id] || []).includes(uid))) {
          curGlobal.add(uid);
        }
      }
    }

    const nextPolicy: MenuAccessPolicy = {
      ...menuPolicy,
      mode: 'SELECTED_USERS',
      allowed_user_ids: Array.from(curGlobal),
      menu_allowed_users: nextMenuMap,
    };
    persistMenuPolicy(nextPolicy, false);
  };

  // 통계 계산 (상단 5대 KPI 카드용)
  const approvedUsers = useMemo(
    () => requests.filter((r) => r.status === 'approved'),
    [requests]
  );
  const pendingUsers = useMemo(
    () => requests.filter((r) => r.status === 'pending'),
    [requests]
  );
  const rejectedUsers = useMemo(
    () => requests.filter((r) => r.status === 'rejected'),
    [requests]
  );

  // 관리자 본인을 제외한 일반 정회원 리스트 (권한 지정 칩 표시용)
  const selectableMembers = useMemo(() => {
    return approvedUsers
      .filter(
        (u) =>
          u.id !== 1 &&
          (u.email || '').toLowerCase() !== 'h80494@gmail.com' &&
          (u.login_id || '').toLowerCase() !== 'admin'
      )
      .map((u) => ({
        uid: `user_${u.id}`,
        id: u.id,
        name: u.name || u.login_id || `회원#${u.id}`,
        login_id: u.login_id || u.name,
        email: u.email,
      }));
  }, [approvedUsers]);

  const activeScopeAllowedSet = useMemo(() => {
    if (selectedMenuScope === 'ALL_5_MENUS') {
      return new Set(menuPolicy.allowed_user_ids || []);
    }
    return new Set([
      ...(menuPolicy.allowed_user_ids || []),
      ...((menuPolicy.menu_allowed_users && menuPolicy.menu_allowed_users[selectedMenuScope]) || []),
    ]);
  }, [menuPolicy, selectedMenuScope]);

  const handleChangeAdminMasterPassword = async () => {
    const creds = getAdminCreds();
    if (!creds.admin_password && !creds.admin_token) {
      setMsg({ type: 'error', text: '관리자 세션이 유효하지 않습니다. 관리자 계정으로 다시 로그인해 주세요.' });
      return;
    }
    if (!newAdminMasterPw.trim() || newAdminMasterPw.trim().length < 4) {
      setMsg({ type: 'error', text: '새 관리자 마스터 비밀번호는 4자리 이상 입력해 주세요.' });
      return;
    }
    if (newAdminMasterPw.trim() !== confirmAdminMasterPw.trim()) {
      setMsg({ type: 'error', text: '새 관리자 비밀번호와 확인 비밀번호가 일치하지 않습니다.' });
      return;
    }

    try {
      const res = await fetch('/api/auth/admin/change-master-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...creds,
          new_admin_password: newAdminMasterPw.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const updatedPw = newAdminMasterPw.trim();
        setAdminPassword(updatedPw);
        setNewAdminMasterPw('');
        setConfirmAdminMasterPw('');
        setMsg({ type: 'success', text: data.message || '✅ 관리자 마스터 비밀번호가 변경되었습니다.' });
      } else {
        setMsg({ type: 'error', text: data.detail || '관리자 마스터 비밀번호 변경 실패' });
      }
    } catch (err) {
      console.error(err);
      setMsg({ type: 'error', text: '서버 통신 오류' });
    }
  };

  const handleSaveSmtpConfig = async () => {
    const creds = getAdminCreds();
    if (!creds.admin_password && !creds.admin_token) {
      setMsg({ type: 'error', text: '관리자 세션이 유효하지 않습니다. 관리자 계정으로 다시 로그인해 주세요.' });
      return;
    }
    try {
      const res = await fetch('/api/auth/admin/save-smtp-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...creds,
          smtp_host: smtpForm.smtp_host,
          smtp_port: Number(smtpForm.smtp_port) || 587,
          smtp_user: smtpForm.smtp_user,
          smtp_password: smtpForm.smtp_password,
          smtp_sender_name: smtpForm.smtp_sender_name,
        }),
      });
      const data = await res.json();
      if (res.ok && data.status === 'success') {
        setSmtpForm((prev) => ({ ...prev, is_configured: !!data.data?.is_configured }));
        setMsg({ type: 'success', text: data.message || '✅ 이메일 인증 SMTP 설정이 저장되었습니다.' });
      } else {
        setMsg({ type: 'error', text: data.detail || 'SMTP 설정 저장 실패' });
      }
    } catch (err) {
      console.error(err);
      setMsg({ type: 'error', text: '서버 통신 오류' });
    }
  };

  const handleStatusChange = async (
    requestId: number,
    newStatus: 'approved' | 'rejected' | 'pending',
    grantSpecial: boolean = false
  ) => {
    const creds = getAdminCreds();
    if (!creds.admin_password && !creds.admin_token) {
      setMsg({ type: 'error', text: '관리자 세션이 유효하지 않습니다. 관리자 계정으로 다시 로그인해 주세요.' });
      return;
    }

    try {
      const res = await fetch('/api/auth/admin/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...creds,
          request_id: requestId,
          status: newStatus,
          grant_special: grantSpecial,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setMsg({ type: 'success', text: data.message || '✅ 회원 승인 상태가 변경되었습니다.' });
        fetchAllAdminData();
        if (onPolicyUpdated) onPolicyUpdated();
      } else {
        setMsg({ type: 'error', text: data.detail || '상태 변경에 실패했습니다.' });
      }
    } catch (err) {
      console.error(err);
      setMsg({ type: 'error', text: '오류가 발생했습니다.' });
    }
  };

  const handleResetPassword = async (requestId: number) => {
    const creds = getAdminCreds();
    if (!creds.admin_password && !creds.admin_token) {
      setMsg({ type: 'error', text: '관리자 암호가 필요합니다.' });
      return;
    }
    if (!newPasswordInput.trim() || newPasswordInput.trim().length < 4) {
      setMsg({ type: 'error', text: '새 비밀번호는 4자리 이상 입력해 주세요.' });
      return;
    }

    try {
      const res = await fetch('/api/auth/admin/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...creds,
          request_id: requestId,
          new_password: newPasswordInput.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setMsg({ type: 'success', text: '비밀번호가 성공적으로 수정되었습니다.' });
        setEditingId(null);
        setNewPasswordInput('');
        fetchAllAdminData();
      } else {
        setMsg({ type: 'error', text: data.detail || data.message || '비밀번호 변경 실패' });
      }
    } catch (err) {
      console.error(err);
      setMsg({ type: 'error', text: '서버 통신 실패' });
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteTarget) return;
    const creds = getAdminCreds();
    if (!creds.admin_password && !creds.admin_token) {
      setMsg({ type: 'error', text: '관리자 인증이 필요합니다.' });
      setDeleteTarget(null);
      return;
    }

    setDeletingUser(true);
    try {
      const res = await fetch('/api/auth/admin/delete-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...creds,
          request_id: deleteTarget.id,
        }),
      });
      if (res.status === 403) {
        setDeleteTarget(null);
        if (onUnauthorized) onUnauthorized();
        return;
      }
      const data = await res.json();
      if (res.ok && data.status === 'success') {
        setMsg({ type: 'success', text: data.message || '🗑️ 가입자 정보가 영구 삭제되었습니다.' });
        setDeleteTarget(null);
        await fetchAllAdminData();
        if (onPolicyUpdated) onPolicyUpdated();
      } else {
        setMsg({ type: 'error', text: data.detail || data.message || '가입자 삭제에 실패했습니다.' });
        setDeleteTarget(null);
      }
    } catch (err) {
      console.error(err);
      setMsg({ type: 'error', text: '서버 통신 오류로 가입자를 삭제하지 못했습니다.' });
      setDeleteTarget(null);
    } finally {
      setDeletingUser(false);
    }
  };

  const toggleShowPassword = (id: number) => {
    setShowPasswordMap((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  // 이중 보안 가드: 서버 검증된 관리자 세션이 아니면 모달 자체를 렌더링하지 않음
  const hasToken =
    typeof window !== 'undefined' && Boolean(sessionStorage.getItem('stock_terminal_admin_token'));
  if (!isOpen || !isAdminVerified || !hasToken) return null;

  return (
    <div className="fixed inset-0 z-[130] bg-[#070b14]/95 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-[#0b111e] border border-slate-700/80 rounded-2xl p-4 sm:p-6 max-w-7xl w-full space-y-5 shadow-2xl max-h-[95vh] flex flex-col text-gray-200 overflow-y-auto">
        {/* 👑 상단 통합 관제 센터 헤더 (AI Auction Expert 관리자 센터 스타일) */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="text-2xl">👑</span>
            <span className="text-lg sm:text-xl font-extrabold text-amber-400 tracking-tight">
              AI Stock Expert
            </span>
            <span className="px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/60 text-amber-300 text-xs font-extrabold">
              관리자 전용 통합 관제 센터
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 관리자 보안 세션 인증 상태 표시 */}
            <div className="flex items-center gap-1.5 bg-emerald-950/60 border border-emerald-500/50 rounded-lg px-2.5 py-1.5 text-[11px] text-emerald-300 font-bold">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>관리자 전용 세션 인증됨</span>
            </div>

            <button
              type="button"
              onClick={() => {
                setActiveTab('presence');
                fetchAccessAnalytics(selectedAccessDate);
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-950/90 hover:bg-emerald-900 border border-emerald-500/60 text-emerald-300 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition"
            >
              <span>📡</span>
              <span>실시간·일별 접속 현황</span>
            </button>

            <button
              type="button"
              onClick={() => fetchAllAdminData()}
              disabled={isLoading}
              className="px-3 py-1.5 rounded-lg bg-sky-950/90 hover:bg-sky-900 border border-sky-500/60 text-sky-300 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition"
            >
              <span>🔄</span>
              <span>{isLoading ? '동기화 중...' : '전체 DB 동기화'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition"
            >
              <span>🏠</span>
              <span>메인 화면</span>
            </button>
          </div>
        </div>

        {/* 📊 상단 5대 KPI 요약 카드 그리드 */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {/* 카드 1: 실시간 접속자 / 오늘 일별 누적 접속 */}
          <div
            onClick={() => {
              setActiveTab('presence');
              fetchAccessAnalytics(selectedAccessDate);
            }}
            title="클릭하여 실시간·일별 접속 유저 현황을 확인합니다"
            className="bg-[#0f1c24] hover:bg-[#13252f] border border-emerald-500/50 rounded-xl p-4 flex items-center gap-3.5 shadow-lg cursor-pointer transition"
          >
            <div className="w-10 h-10 rounded-full bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300 text-lg shrink-0">
              📡
            </div>
            <div>
              <div className="text-[11px] text-slate-400 font-semibold">실시간 접속 · 오늘 방문</div>
              <div className="text-xl font-black text-emerald-400 mt-0.5 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse inline-block" />
                <span>{accessAnalytics ? accessAnalytics.online_count : 1}명 접속중</span>
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                오늘 누적 {accessAnalytics ? accessAnalytics.today_unique_users : 1}명 · 일반회원 {accessAnalytics ? accessAnalytics.online_member_count : 0}명
              </div>
            </div>
          </div>

          {/* 카드 2: 승인된 정회원 DB */}
          <div className="bg-[#111927] border border-slate-700/80 rounded-xl p-4 flex items-center gap-3.5 shadow-lg">
            <div className="w-10 h-10 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-300 text-lg shrink-0">
              👥
            </div>
            <div>
              <div className="text-[11px] text-slate-400 font-semibold">승인된 정회원 DB</div>
              <div className="text-xl font-black text-emerald-400 mt-0.5">
                {approvedUsers.length}명
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                정상 {approvedUsers.length}명 · 차단 {rejectedUsers.length}명
              </div>
            </div>
          </div>

          {/* 카드 3: 승인 대기 신청자 */}
          <div className="bg-[#191711] border border-amber-500/60 rounded-xl p-4 flex items-center gap-3.5 shadow-lg">
            <div className="w-10 h-10 rounded-full bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300 text-lg shrink-0">
              ⏳
            </div>
            <div>
              <div className="text-[11px] text-amber-200/80 font-semibold">승인 대기 신청자</div>
              <div className="text-xl font-black text-amber-400 mt-0.5">
                {pendingUsers.length}건
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">승인 전까지 접속 불가</div>
            </div>
          </div>

          {/* 카드 4: 누적 가입·문의 신청 DB */}
          <div className="bg-[#111927] border border-slate-700/80 rounded-xl p-4 flex items-center gap-3.5 shadow-lg">
            <div className="w-10 h-10 rounded-full bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300 text-lg shrink-0">
              🛢️
            </div>
            <div>
              <div className="text-[11px] text-slate-400 font-semibold">누적 가입·승인 신청 DB</div>
              <div className="text-xl font-black text-sky-400 mt-0.5">{requests.length}건</div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                승인완료 {approvedUsers.length}건 · 반려/취소 {rejectedUsers.length}건
              </div>
            </div>
          </div>

          {/* 카드 5: ⭐ 5대 특별화면 제한 상태 */}
          <div className="bg-[#161324] border border-purple-500/50 rounded-xl p-4 flex items-center gap-3.5 shadow-lg">
            <div className="w-10 h-10 rounded-full bg-purple-500/20 border border-purple-400/40 flex items-center justify-center text-purple-300 text-lg shrink-0">
              ⭐
            </div>
            <div>
              <div className="text-[11px] text-slate-400 font-semibold">5대 특별화면 제어</div>
              <div className="text-base font-black text-amber-400 mt-0.5">
                {menuPolicy.mode === 'ADMIN_ONLY'
                  ? '관리자 전용 (ON)'
                  : menuPolicy.mode === 'SELECTED_USERS'
                  ? '지정 회원만 허용 (ON)'
                  : '승인 회원 전체 개방'}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                통합·선물·매수·ETF로테·히스토리
              </div>
            </div>
          </div>
        </div>

        {/* ⭐ 핵심 패널 1: 5대 특별화면 (통합관리 · 선물오버나잇 · 매수주문 · ETF 로테이션 · 시뮬레이션 히스토리) 지정 회원 전용 컨트롤 */}
        <div className="bg-[#0f1623] border border-amber-500/50 rounded-2xl p-5 space-y-4 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-base">⭐</span>
              <h4 className="text-sm sm:text-base font-extrabold text-amber-200">
                [특별화면 5개] 통합관리 · 선물오버나잇 · 매수주문 · ETF 로테이션 · 시뮬레이션 히스토리 (지정 회원 전용)
              </h4>
              {menuPolicy.mode === 'ADMIN_ONLY' && (
                <span className="px-3 py-0.5 rounded-full bg-red-950/90 border border-red-500/60 text-red-300 text-xs font-extrabold">
                  🔒 관리자 1인 전용 (비지정 회원 메뉴 숨김)
                </span>
              )}
              {menuPolicy.mode === 'SELECTED_USERS' && (
                <span className="px-3 py-0.5 rounded-full bg-amber-950/90 border border-amber-500/60 text-amber-300 text-xs font-extrabold">
                  ⭐ 관리자 + 특별 지정 회원만 노출/허용 ON
                </span>
              )}
              {menuPolicy.mode === 'ALL_APPROVED' && (
                <span className="px-3 py-0.5 rounded-full bg-emerald-950/90 border border-emerald-500/60 text-emerald-300 text-xs font-extrabold">
                  🔓 승인 정회원 전체 개방 중
                </span>
              )}
            </div>

            {/* 우측 3단계 모드 전환 버튼 */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={savingPolicy}
                onClick={() => handleModeChange('SELECTED_USERS')}
                className={`px-3.5 py-2 rounded-lg text-xs font-extrabold border transition flex items-center gap-1.5 cursor-pointer ${
                  menuPolicy.mode === 'SELECTED_USERS'
                    ? 'bg-amber-500 border-amber-200 text-slate-950 shadow-lg shadow-amber-900/50'
                    : 'bg-[#221c0d] border-amber-700/60 text-amber-300 hover:bg-amber-900/40'
                }`}
              >
                <span>⭐</span>
                <span>지정 회원만 허용 (기본)</span>
              </button>

              <button
                type="button"
                disabled={savingPolicy}
                onClick={() => handleModeChange('ADMIN_ONLY')}
                className={`px-3.5 py-2 rounded-lg text-xs font-extrabold border transition flex items-center gap-1.5 cursor-pointer ${
                  menuPolicy.mode === 'ADMIN_ONLY'
                    ? 'bg-rose-600 border-rose-300 text-white shadow-lg shadow-rose-900/50'
                    : 'bg-[#2a1219] border-rose-700/60 text-rose-300 hover:bg-rose-900/50'
                }`}
              >
                <span>🔒</span>
                <span>관리자 1인만 허용</span>
              </button>

              <button
                type="button"
                disabled={savingPolicy}
                onClick={() => handleModeChange('ALL_APPROVED')}
                className={`px-3.5 py-2 rounded-lg text-xs font-extrabold border transition flex items-center gap-1.5 cursor-pointer ${
                  menuPolicy.mode === 'ALL_APPROVED'
                    ? 'bg-emerald-600 border-emerald-300 text-white shadow-lg shadow-emerald-900/50'
                    : 'bg-[#102421] border-emerald-700/60 text-emerald-300 hover:bg-emerald-900/50'
                }`}
              >
                <span>🔓</span>
                <span>승인회원 전체 개방</span>
              </button>
            </div>
          </div>

          {/* 제한 안내 메시지 입력 바 */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              value={menuPolicy.notice_message}
              onChange={(e) => setMenuPolicy({ ...menuPolicy, notice_message: e.target.value })}
              placeholder="특별화면 제한 안내 문구"
              className="flex-1 bg-[#090d16] border border-slate-700/90 rounded-lg px-3.5 py-2 text-xs text-slate-200 outline-none focus:border-amber-500"
            />
            <button
              type="button"
              onClick={() => persistMenuPolicy(menuPolicy, true)}
              disabled={savingPolicy}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold cursor-pointer transition shrink-0"
            >
              {savingPolicy ? '저장 중...' : '💾 정책·안내문구 저장'}
            </button>
          </div>

          {/* 지정 회원 선택 영역 (5대 특별화면 일괄 지정 또는 메뉴별 개별 지정) */}
          <div className="space-y-2.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-amber-300 font-extrabold">
                  ⭐ 5대 특별화면 열람 지정 회원 선택 ({activeScopeAllowedSet.size}명 지정 / 승인된 일반회원{' '}
                  {selectableMembers.length}명)
                </span>
                <span className="text-slate-400 text-[11px]">
                  ※ 미지정 일반 승인 회원의 화면에서는 5개 특별화면 탭 자체가 완전히 숨겨집니다.
                </span>
              </div>

              {/* 5대 특별화면 일괄 지정 vs 개별 메뉴별 지정 탭 */}
              <div className="flex flex-wrap items-center gap-1 bg-[#090d16] border border-slate-800 rounded-lg p-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSelectedMenuScope('ALL_5_MENUS')}
                  className={`px-2.5 py-1 rounded font-extrabold cursor-pointer transition ${
                    selectedMenuScope === 'ALL_5_MENUS'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  5대 특별화면 일괄 지정
                </button>
                {RESTRICTED_MENU_META.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMenuScope(m.id)}
                    className={`px-2 py-1 rounded font-bold cursor-pointer transition ${
                      selectedMenuScope === m.id
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {m.shortLabel} ({new Set([...(menuPolicy.allowed_user_ids || []), ...((menuPolicy.menu_allowed_users?.[m.id]) || [])]).size})
                  </button>
                ))}
              </div>
            </div>

            {/* 회원 칩(Pill) 그리드 */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {/* 주인장(관리자)는 항상 허용 표시 */}
              <div
                className="px-3 py-1.5 rounded-lg bg-emerald-950/90 border border-emerald-400/70 text-emerald-200 text-xs font-extrabold flex items-center gap-1.5 shadow"
                title="관리자(주인장) 계정은 모든 특별화면·일반화면에 항상 접근 가능합니다."
              >
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 inline-block" />
                <span className="text-[11px] text-emerald-300">관리자</span>
                <span>주인장(황의춘)</span>
              </div>

              {selectableMembers.length === 0 ? (
                <span className="text-xs text-slate-400 py-1.5">
                  현재 승인된 일반 회원이 없습니다. 아래 신청 목록에서 회원을 [일반 승인]하면 이곳에서 특별화면 5개 지정이 가능합니다.
                </span>
              ) : (
                selectableMembers.map((member) => {
                  const isAllowed = activeScopeAllowedSet.has(member.uid);
                  return (
                    <button
                      key={member.uid}
                      type="button"
                      onClick={() => handleToggleUserPermission(member.uid)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all flex items-center gap-1.5 cursor-pointer ${
                        isAllowed
                          ? 'bg-amber-950/90 border-amber-400 text-amber-100 shadow-md shadow-amber-950/60 ring-1 ring-amber-400/50'
                          : 'bg-[#171f2e] border-slate-700/80 text-slate-300 hover:border-slate-500 hover:text-white'
                      }`}
                    >
                      <span
                        className={`w-2.5 h-2.5 rounded-full inline-block ${
                          isAllowed ? 'bg-amber-400 shadow-sm shadow-amber-400' : 'bg-slate-500'
                        }`}
                      />
                      <span className="text-[11px] text-slate-400">
                        {isAllowed ? '⭐ 특별허용' : '일반만'}
                      </span>
                      <span className="font-extrabold">{member.name}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* 📊 핵심 패널 2: [일반화면 16개] 일반 유저 신청자 전용 컨트롤 */}
        <div className="bg-[#0e1726] border border-sky-500/40 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base">📊</span>
              <h4 className="text-sm sm:text-base font-extrabold text-sky-200">
                [일반화면 16개] 일반 유저 신청자(관리자 승인자) 전용 컨트롤
              </h4>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${
                  (menuPolicy.general_mode || 'APPROVED_APPLICANTS') === 'APPROVED_APPLICANTS'
                    ? 'bg-sky-950/90 border-sky-500/60 text-sky-300'
                    : 'bg-rose-950/90 border-rose-500/60 text-rose-300'
                }`}
              >
                {(menuPolicy.general_mode || 'APPROVED_APPLICANTS') === 'APPROVED_APPLICANTS'
                  ? `✅ 승인 신청자 전용 개방 (${(menuPolicy.general_enabled_menus || GENERAL_MENU_META.map((m) => m.id)).length}/${GENERAL_MENU_META.length}개 메뉴)`
                  : '🔒 일반화면 긴급 잠금 (관리자 전용)'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={savingPolicy}
                onClick={() => handleGeneralModeChange('APPROVED_APPLICANTS')}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold border cursor-pointer transition ${
                  (menuPolicy.general_mode || 'APPROVED_APPLICANTS') === 'APPROVED_APPLICANTS'
                    ? 'bg-sky-600 border-sky-300 text-white shadow'
                    : 'bg-[#102033] border-sky-800 text-sky-300 hover:bg-sky-900/50'
                }`}
              >
                ✅ 승인 신청자만 허용 (기본)
              </button>
              <button
                type="button"
                disabled={savingPolicy}
                onClick={() => handleGeneralModeChange('ADMIN_ONLY')}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold border cursor-pointer transition ${
                  menuPolicy.general_mode === 'ADMIN_ONLY'
                    ? 'bg-rose-600 border-rose-300 text-white shadow'
                    : 'bg-[#2a1219] border-rose-800 text-rose-300 hover:bg-rose-900/50'
                }`}
              >
                🔒 일반화면 긴급 잠금
              </button>
              <button
                type="button"
                disabled={savingPolicy}
                onClick={() =>
                  persistMenuPolicy(
                    { ...menuPolicy, general_enabled_menus: GENERAL_MENU_META.map((m) => m.id) },
                    false
                  )
                }
                className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 cursor-pointer"
              >
                16개 전체 개방
              </button>
              <button
                type="button"
                disabled={savingPolicy}
                onClick={() =>
                  persistMenuPolicy(
                    { ...menuPolicy, general_enabled_menus: CORE_GENERAL_MENU_IDS },
                    false
                  )
                }
                className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-800 hover:bg-slate-700 border border-slate-600 text-sky-200 cursor-pointer"
              >
                핵심 분석 8개만
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {GENERAL_MENU_META.map((gm) => {
              const enabledList = menuPolicy.general_enabled_menus || GENERAL_MENU_META.map((m) => m.id);
              const isOn = enabledList.includes(gm.id);
              return (
                <button
                  key={gm.id}
                  type="button"
                  onClick={() => handleToggleGeneralMenu(gm.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition flex items-center gap-1 ${
                    isOn
                      ? 'bg-sky-950/90 border-sky-400/70 text-sky-100'
                      : 'bg-slate-900/70 border-slate-700 text-slate-500 line-through'
                  }`}
                >
                  <span>{isOn ? '✓' : '✕'}</span>
                  <span>{gm.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 알림 메시지 배너 */}
        {msg && (
          <div
            className={`text-xs p-3 rounded-xl border font-bold ${
              msg.type === 'success'
                ? 'bg-emerald-950/70 border-emerald-600 text-emerald-200'
                : 'bg-red-950/70 border-red-600 text-red-200'
            }`}
          >
            {msg.text}
          </div>
        )}

        {/* 하단 상세 관리 탭 바 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('requests')}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                activeTab === 'requests'
                  ? 'bg-indigo-600 text-white shadow-lg'
                  : 'bg-[#131b2e] text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              👥 회원 승인 · 삭제 · 메뉴권한 관리 ({requests.length}명)
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('presence');
                fetchAccessAnalytics(selectedAccessDate);
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'presence'
                  ? 'bg-emerald-600 text-white shadow-lg'
                  : 'bg-[#131b2e] text-emerald-300 hover:text-white border border-slate-800'
              }`}
            >
              <span>📡</span>
              <span>실시간 · 일별 접속 현황</span>
              <span className="px-1.5 py-0.5 rounded-full bg-black/30 text-[10px] font-mono">
                🟢 {accessAnalytics ? accessAnalytics.online_count : 0}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('trading')}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                activeTab === 'trading'
                  ? 'bg-cyan-600 text-white shadow-lg'
                  : 'bg-[#131b2e] text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              📊 전 회원 개별 계좌 &amp; 트레이딩 감독 ({tradingOverview.length}계정)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-amber-600 text-slate-950 shadow-lg'
                  : 'bg-[#131b2e] text-amber-300 hover:text-white border border-slate-800'
              }`}
            >
              🔐 관리자 마스터 암호 &amp; 이메일 인증(SMTP) 설정
            </button>
          </div>
        </div>

        {/* 탭 1: 신청자 DB 및 회원별 4대 메뉴 권한 테이블 */}
        {activeTab === 'requests' ? (
          <div className="flex-1 overflow-y-auto border border-slate-800 rounded-xl bg-[#090d16] min-h-[260px]">
            {isLoading ? (
              <div className="p-12 text-center text-xs text-gray-400 animate-pulse">
                회원 DB 조회 중입니다...
              </div>
            ) : requests.length === 0 ? (
              <div className="p-10 text-center text-xs text-gray-400">
                등록된 회원 신청 내역이 없습니다. 우측 상단 [전체 DB 동기화] 버튼을 눌러 최신 내역을 확인해 주세요.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-[#111827] text-slate-300 uppercase font-mono border-b border-slate-800 sticky top-0 backdrop-blur-sm">
                  <tr>
                    <th className="p-2.5">고유ID</th>
                    <th className="p-2.5">로그인 ID</th>
                    <th className="p-2.5">성함</th>
                    <th className="p-2.5">연락처 / 이메일</th>
                    <th className="p-2.5">📊 일반화면 권한</th>
                    <th className="p-2.5">⭐ 특별화면 5개 지정</th>
                    <th className="p-2.5">비밀번호</th>
                    <th className="p-2.5">신청일시</th>
                    <th className="p-2.5">가입상태</th>
                    <th className="p-2.5 text-center">신청 승인 관리</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 font-mono text-gray-300">
                  {requests.map((req) => {
                    const isPwVisible = !!showPasswordMap[req.id];
                    const isEditingThis = editingId === req.id;
                    const uid = `user_${req.id}`;
                    const isAdminRow =
                      req.id === 1 || (req.email || '').toLowerCase() === 'h80494@gmail.com';
                    const isGeneralBlocked = (menuPolicy.general_blocked_user_ids || []).includes(uid);
                    const allowedSpecialIds = RESTRICTED_MENU_META.filter(
                      (m) =>
                        isAdminRow ||
                        menuPolicy.mode === 'ALL_APPROVED' ||
                        (menuPolicy.mode === 'SELECTED_USERS' &&
                          ((menuPolicy.allowed_user_ids || []).includes(uid) ||
                            ((menuPolicy.menu_allowed_users?.[m.id]) || []).includes(uid)))
                    ).map((m) => m.id);
                    const hasAllSpecial = allowedSpecialIds.length === RESTRICTED_MENU_META.length;

                    return (
                      <tr
                        key={req.id}
                        className={`hover:bg-slate-900/70 transition-colors ${
                          req.status === 'pending' ? 'bg-amber-950/15' : ''
                        }`}
                      >
                        <td className="p-2.5 text-slate-400">{isAdminRow ? 'admin' : uid}</td>
                        <td className="p-2.5 font-bold text-purple-300">{req.login_id || req.name}</td>
                        <td className="p-2.5 font-bold text-white">{req.name}</td>
                        <td className="p-2.5 text-slate-300">
                          <div>{req.phone}</div>
                          <div className="text-[10px] text-slate-400">{req.email || '-'}</div>
                        </td>

                        {/* 📊 일반화면 권한 (승인 신청자 전용) */}
                        <td className="p-2.5 font-sans">
                          {isAdminRow ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-950 border border-emerald-500/60 text-emerald-300 text-[11px] font-extrabold">
                              👑 관리자
                            </span>
                          ) : req.status !== 'approved' ? (
                            <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-500 text-[11px] font-bold">
                              🔒 미승인 (차단)
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleToggleGeneralUserBlock(uid)}
                              title="클릭하여 이 회원의 일반화면 이용권한을 허용/일시정지 토글합니다"
                              className={`px-2 py-1 rounded-lg text-[11px] font-extrabold border cursor-pointer transition ${
                                isGeneralBlocked
                                  ? 'bg-rose-950/80 border-rose-500/70 text-rose-300'
                                  : 'bg-sky-950/90 border-sky-400/70 text-sky-200 hover:bg-sky-900'
                              }`}
                            >
                              {isGeneralBlocked ? '⛔ 일시정지 (복구)' : '✅ 일반화면 허용'}
                            </button>
                          )}
                        </td>

                        {/* ⭐ 특별화면 5개 권한 일괄 + 개별 5버튼 토글 */}
                        <td className="p-2.5 font-sans">
                          {isAdminRow ? (
                            <span className="px-2.5 py-1 rounded-full bg-emerald-950 border border-emerald-500/60 text-emerald-300 text-[11px] font-extrabold">
                              👑 전체 허용 (5/5)
                            </span>
                          ) : req.status !== 'approved' ? (
                            <span className="text-[11px] text-slate-500">승인 후 지정 가능</span>
                          ) : (
                            <div className="space-y-1">
                              <button
                                type="button"
                                onClick={() => handleToggleUserPermission(uid, 'ALL_5_MENUS')}
                                className={`px-2 py-0.5 rounded text-[11px] font-extrabold border cursor-pointer transition ${
                                  hasAllSpecial
                                    ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                                    : allowedSpecialIds.length > 0
                                    ? 'bg-sky-950 border-sky-400 text-sky-200'
                                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                                }`}
                              >
                                {hasAllSpecial
                                  ? '⭐ 특별 5개 전체 ON'
                                  : allowedSpecialIds.length > 0
                                  ? `🧩 일부 지정 (${allowedSpecialIds.length}/5)`
                                  : '➖ 미지정 (5개 일괄 ON)'}
                              </button>
                              <div className="flex items-center gap-1 flex-wrap">
                                {RESTRICTED_MENU_META.map((m) => {
                                  const on = allowedSpecialIds.includes(m.id);
                                  return (
                                    <button
                                      key={m.id}
                                      type="button"
                                      title={`${m.label} 권한 토글`}
                                      onClick={() => handleToggleUserPermission(uid, m.id)}
                                      className={`px-1.5 py-0.2 rounded text-[10px] font-bold border cursor-pointer transition ${
                                        on
                                          ? 'bg-amber-600/80 border-amber-300 text-white'
                                          : 'bg-slate-900 border-slate-700 text-slate-500 hover:text-slate-200'
                                      }`}
                                    >
                                      {m.mini}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </td>

                        <td className="p-2.5">
                          {isEditingThis ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                placeholder="새 비번"
                                value={newPasswordInput}
                                onChange={(e) => setNewPasswordInput(e.target.value)}
                                className="w-20 bg-gray-900 border border-yellow-500 rounded px-1.5 py-0.5 text-xs text-yellow-300 font-mono outline-none"
                              />
                              <button
                                onClick={() => handleResetPassword(req.id)}
                                className="bg-yellow-600 hover:bg-yellow-500 text-black px-1.5 py-0.5 rounded text-[10px] font-bold"
                              >
                                저장
                              </button>
                              <button
                                onClick={() => {
                                  setEditingId(null);
                                  setNewPasswordInput('');
                                }}
                                className="bg-gray-700 text-gray-300 px-1 py-0.5 rounded text-[10px]"
                              >
                                ✕
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-yellow-400">
                                {isPwVisible ? req.requested_password || '••••••' : '••••••'}
                              </span>
                              {req.requested_password && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => toggleShowPassword(req.id)}
                                    className="text-[10px] text-gray-400 hover:text-gray-200 px-1 py-0.5 border border-gray-700 rounded"
                                  >
                                    {isPwVisible ? '숨김' : '보기'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingId(req.id);
                                      setNewPasswordInput(req.requested_password);
                                    }}
                                    className="text-[10px] text-cyan-400 hover:text-cyan-300 px-1 py-0.5 border border-cyan-800 rounded"
                                  >
                                    수정
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="p-2.5 text-gray-400 text-[11px] whitespace-nowrap">{req.created_at}</td>

                        <td className="p-2.5 whitespace-nowrap">
                          {req.status === 'approved' && (
                            <span className="bg-emerald-950 text-emerald-400 border border-emerald-700 px-2 py-0.5 rounded text-[11px] font-bold">
                              승인됨
                            </span>
                          )}
                          {req.status === 'rejected' && (
                            <span className="bg-red-950 text-red-400 border border-red-800 px-2 py-0.5 rounded text-[11px] font-bold">
                              거절됨
                            </span>
                          )}
                          {req.status === 'pending' && (
                            <span className="bg-amber-950 text-amber-300 border border-amber-700 px-2 py-0.5 rounded text-[11px] font-bold">
                              대기 중
                            </span>
                          )}
                        </td>

                        <td className="p-2.5 text-center space-x-1 whitespace-nowrap">
                          {!isAdminRow && req.status !== 'approved' && (
                            <>
                              <button
                                onClick={() => handleStatusChange(req.id, 'approved', false)}
                                title="일반화면(16개)만 볼 수 있는 일반 승인 회원으로 승인합니다"
                                className="bg-sky-600 hover:bg-sky-500 text-white px-2 py-1 rounded text-[11px] font-bold transition-all shadow cursor-pointer"
                              >
                                일반승인
                              </button>
                              <button
                                onClick={() => handleStatusChange(req.id, 'approved', true)}
                                title="일반화면 승인 + 5개 특별화면 지정까지 한 번에 부여합니다"
                                className="bg-amber-500 hover:bg-amber-400 text-slate-950 px-2 py-1 rounded text-[11px] font-extrabold transition-all shadow cursor-pointer"
                              >
                                ⭐특별승인
                              </button>
                            </>
                          )}
                          {!isAdminRow && req.status !== 'rejected' && (
                            <button
                              onClick={() => handleStatusChange(req.id, 'rejected')}
                              className="bg-red-700 hover:bg-red-600 text-white px-2 py-1 rounded text-[11px] font-bold transition-all shadow cursor-pointer"
                            >
                              거절
                            </button>
                          )}
                          {!isAdminRow && req.status !== 'pending' && (
                            <button
                              onClick={() => handleStatusChange(req.id, 'pending')}
                              className="bg-gray-700 hover:bg-gray-600 text-gray-200 px-2 py-1 rounded text-[11px] font-bold transition-all shadow cursor-pointer"
                            >
                              대기
                            </button>
                          )}
                          {!isAdminRow && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(req)}
                              title="이 가입자 계정과 권한·연동 데이터를 영구 삭제합니다"
                              className="bg-rose-950 hover:bg-rose-700 border border-rose-500/70 text-rose-200 hover:text-white px-2 py-1 rounded text-[11px] font-extrabold transition-all shadow cursor-pointer"
                            >
                              🗑️ 삭제
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        ) : activeTab === 'presence' ? (
          /* 탭 2: 실시간 접속 중인 유저 & 일별 접속 유저 현황 */
          <div className="flex-1 overflow-y-auto border border-slate-800 rounded-xl bg-[#090d16] min-h-[300px] p-4 space-y-5">
            {/* 상단 컨트롤 바 */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/90 border border-emerald-500/60 text-emerald-300 text-xs font-extrabold">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  현재 실시간 접속중: {accessAnalytics?.online_count ?? 0}명 (관리자 {accessAnalytics?.online_admin_count ?? 0} · 회원 {accessAnalytics?.online_member_count ?? 0})
                </span>
                <span className="px-2.5 py-1 rounded-full bg-sky-950/80 border border-sky-600/50 text-sky-200 text-xs font-bold">
                  오늘 누적 접속자: {accessAnalytics?.today_unique_users ?? 0}명 · 로그인 {accessAnalytics?.today_total_logins ?? 0}회
                </span>
                {accessAnalytics?.server_time_kst && (
                  <span className="text-[11px] text-slate-400 font-mono">
                    기준시각(KST): {accessAnalytics.server_time_kst}
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={loadingAnalytics}
                onClick={() => fetchAccessAnalytics(selectedAccessDate)}
                className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:bg-slate-700 text-white text-xs font-extrabold cursor-pointer transition"
              >
                {loadingAnalytics ? '조회 중...' : '🔄 실시간 새로고침'}
              </button>
            </div>

            {/* 1) 현재 실시간 접속 중인 유저 테이블 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-extrabold text-emerald-300 flex items-center gap-2">
                  <span>🟢</span>
                  <span>현재 실시간 접속 중인 유저 (최근 2분 이내 활성 세션 · 15초 자동 갱신)</span>
                </h4>
              </div>
              <div className="border border-emerald-800/50 rounded-xl overflow-x-auto bg-[#0b1319]">
                {!accessAnalytics || accessAnalytics.online_users.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    현재 감지된 활성 세션이 없습니다. (로그인 후 몇 초 내 자동으로 집계됩니다.)
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#0e1c24] text-emerald-200 font-mono border-b border-emerald-900/60">
                      <tr>
                        <th className="p-2.5">상태</th>
                        <th className="p-2.5">구분</th>
                        <th className="p-2.5">로그인 ID / 성함</th>
                        <th className="p-2.5">현재 보고 있는 화면</th>
                        <th className="p-2.5">접속 IP</th>
                        <th className="p-2.5">기기 · 브라우저</th>
                        <th className="p-2.5">접속 시작</th>
                        <th className="p-2.5">최근 활동</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 font-mono text-gray-200">
                      {accessAnalytics.online_users.map((u) => (
                        <tr key={u.user_id} className="hover:bg-emerald-950/25">
                          <td className="p-2.5 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-950 border border-emerald-500/70 text-emerald-300 text-[11px] font-extrabold">
                              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                              접속중
                              {u.active_sessions > 1 ? ` (${u.active_sessions}탭)` : ''}
                            </span>
                          </td>
                          <td className="p-2.5 whitespace-nowrap font-sans">
                            {u.is_admin ? (
                              <span className="px-2 py-0.5 rounded bg-amber-950 border border-amber-500/60 text-amber-300 text-[11px] font-extrabold">
                                👑 관리자
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-sky-950 border border-sky-600/60 text-sky-300 text-[11px] font-bold">
                                👤 일반회원
                              </span>
                            )}
                          </td>
                          <td className="p-2.5">
                            <span className="font-bold text-white">{u.user_name}</span>
                            <span className="text-slate-400 ml-1.5 text-[11px]">({u.login_id})</span>
                          </td>
                          <td className="p-2.5 font-sans text-cyan-300 font-bold">
                            {TAB_LABEL_MAP[u.current_tab] || u.current_tab || '-'}
                          </td>
                          <td className="p-2.5 text-slate-300">{u.ip_address}</td>
                          <td className="p-2.5 font-sans text-slate-300">{u.device_summary}</td>
                          <td className="p-2.5 text-slate-400 text-[11px] whitespace-nowrap">{u.login_at}</td>
                          <td className="p-2.5 text-emerald-300 text-[11px] whitespace-nowrap">
                            {u.idle_seconds <= 10 ? '방금 전' : `${u.idle_seconds}초 전`}
                            <span className="text-slate-500 ml-1">({u.last_seen_at.slice(11)})</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            {/* 2) 일별 접속 현황 요약 + 선택 일자 접속 유저 상세 */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* 좌측: 일별 접속 요약 (최근 30일) */}
              <div className="lg:col-span-5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-extrabold text-sky-300 flex items-center gap-1.5">
                    <span>📅</span>
                    <span>일별 접속 요약 (최근 30일)</span>
                  </h4>
                  <input
                    type="date"
                    value={selectedAccessDate || accessAnalytics?.today_date || ''}
                    onChange={(e) => {
                      const nextDate = e.target.value;
                      setSelectedAccessDate(nextDate);
                      fetchAccessAnalytics(nextDate);
                    }}
                    className="bg-[#111927] border border-slate-700 rounded-lg px-2 py-1 text-xs text-white font-mono outline-none focus:border-sky-500"
                  />
                </div>
                <div className="border border-slate-800 rounded-xl overflow-y-auto max-h-[340px] bg-[#0b111d]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#111827] text-slate-300 font-mono border-b border-slate-800 sticky top-0">
                      <tr>
                        <th className="p-2">일자 (KST)</th>
                        <th className="p-2 text-right">총 접속자</th>
                        <th className="p-2 text-right">회원</th>
                        <th className="p-2 text-right">로그인</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 font-mono">
                      {(accessAnalytics?.daily_summary || []).map((day) => {
                        const isSelected = day.access_date === (accessAnalytics?.selected_date || selectedAccessDate);
                        return (
                          <tr
                            key={day.access_date}
                            onClick={() => {
                              setSelectedAccessDate(day.access_date);
                              fetchAccessAnalytics(day.access_date);
                            }}
                            className={`cursor-pointer transition ${
                              isSelected
                                ? 'bg-sky-950/80 text-white font-extrabold'
                                : 'hover:bg-slate-800/60 text-slate-300'
                            }`}
                          >
                            <td className="p-2 whitespace-nowrap">
                              {day.access_date}
                              {day.access_date === accessAnalytics?.today_date && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-950 border border-emerald-600/60 text-emerald-300 text-[10px]">
                                  오늘
                                </span>
                              )}
                            </td>
                            <td className="p-2 text-right text-sky-300 font-bold">{day.total_users}명</td>
                            <td className="p-2 text-right text-emerald-300">{day.member_users}명</td>
                            <td className="p-2 text-right text-slate-400">{day.total_logins}회</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 우측: 선택 일자 접속 유저 상세 목록 */}
              <div className="lg:col-span-7 space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-extrabold text-amber-300 flex items-center gap-1.5">
                    <span>🧾</span>
                    <span>
                      [{accessAnalytics?.selected_date || selectedAccessDate || '오늘'}] 일별 접속 유저 상세 (
                      {accessAnalytics?.selected_date_users.length ?? 0}명)
                    </span>
                  </h4>
                </div>
                <div className="border border-slate-800 rounded-xl overflow-x-auto max-h-[340px] bg-[#0b111d]">
                  {!accessAnalytics || accessAnalytics.selected_date_users.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-400">
                      선택한 날짜에 기록된 유저 접속 이력이 없습니다.
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#111827] text-slate-300 font-mono border-b border-slate-800 sticky top-0">
                        <tr>
                          <th className="p-2">현재</th>
                          <th className="p-2">유저 (ID)</th>
                          <th className="p-2">최초 접속</th>
                          <th className="p-2">최종 활동</th>
                          <th className="p-2 text-center">로그인</th>
                          <th className="p-2">마지막 화면</th>
                          <th className="p-2">접속 IP / 기기</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70 font-mono text-gray-300">
                        {accessAnalytics.selected_date_users.map((du) => (
                          <tr key={`${du.access_date}_${du.user_id}`} className="hover:bg-slate-900/70">
                            <td className="p-2 whitespace-nowrap">
                              {du.is_online_now ? (
                                <span className="px-1.5 py-0.5 rounded-full bg-emerald-950 border border-emerald-500/70 text-emerald-300 text-[10px] font-extrabold">
                                  🟢 온라인
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded-full bg-slate-900 border border-slate-700 text-slate-400 text-[10px]">
                                  ⚪ 종료
                                </span>
                              )}
                            </td>
                            <td className="p-2">
                              <div className="font-bold text-white flex items-center gap-1">
                                <span>{du.is_admin ? '👑' : '👤'}</span>
                                <span>{du.user_name}</span>
                              </div>
                              <div className="text-[10px] text-slate-400">{du.login_id} ({du.user_id})</div>
                            </td>
                            <td className="p-2 text-[11px] text-slate-300 whitespace-nowrap">
                              {du.first_seen_at.slice(11) || du.first_seen_at}
                            </td>
                            <td className="p-2 text-[11px] text-sky-300 whitespace-nowrap">
                              {du.last_seen_at.slice(11) || du.last_seen_at}
                            </td>
                            <td className="p-2 text-center font-bold text-amber-300">{du.login_count}회</td>
                            <td className="p-2 font-sans text-[11px] text-cyan-200">
                              {TAB_LABEL_MAP[du.last_tab] || du.last_tab || '-'}
                            </td>
                            <td className="p-2 text-[11px]">
                              <div className="text-slate-300">{du.last_ip}</div>
                              <div className="text-[10px] text-slate-500 font-sans">{du.device_summary}</div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : activeTab === 'trading' ? (
          /* 탭 2: 전 회원 개별 증권사 계좌 및 트레이딩 현황 감독 */
          <div className="flex-1 overflow-y-auto border border-slate-800 rounded-xl bg-[#090d16] min-h-[260px] p-4 space-y-3">
            {isLoading ? (
              <div className="p-12 text-center text-xs text-gray-400 animate-pulse">
                전 회원 계좌 및 트레이딩 현황 조회 중입니다...
              </div>
            ) : tradingOverview.length === 0 ? (
              <div className="p-12 text-center text-xs text-gray-400">
                우측 상단 [전체 DB 동기화] 버튼을 눌러 회원 계좌 현황을 불러와 주세요.
              </div>
            ) : (
              tradingOverview.map((item) => {
                const acc = item.account;
                const krHoldings = item.kr_holdings || item.holdings || [];
                const etfHoldings = item.etf_us_holdings || [];
                const totalPnl = Number(item.kr_total_net_pnl ?? item.total_realized_pnl_krw ?? 0);
                return (
                  <div
                    key={item.user_id}
                    className={`rounded-xl border p-4 space-y-3 ${
                      item.user_id === 'admin'
                        ? 'bg-indigo-950/20 border-indigo-500/40'
                        : 'bg-gray-900/70 border-gray-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800/80 pb-2.5">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold font-mono ${
                            item.user_id === 'admin'
                              ? 'bg-red-950 text-red-300 border border-red-700'
                              : 'bg-cyan-950 text-cyan-300 border border-cyan-700'
                          }`}
                        >
                          {item.user_id}
                        </span>
                        <span className="text-sm font-extrabold text-white">{item.name}</span>
                        {item.phone && item.phone !== '-' && (
                          <span className="text-xs text-gray-400 font-mono">({item.phone})</span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            acc?.is_connected
                              ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-600/50'
                              : 'bg-gray-800 text-gray-400 border border-gray-700'
                          }`}
                        >
                          {acc?.is_connected
                            ? `🏦 ${acc.broker_name} [${acc.account_mode}] ${acc.account_display}`
                            : '🔒 증권사 계좌 미연결'}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 text-xs">
                        <span className="text-gray-400">
                          국내 실현손익:{' '}
                          <strong className={totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            {totalPnl >= 0 ? '+' : ''}
                            {Math.round(totalPnl).toLocaleString()}원
                          </strong>
                        </span>
                        <span className="text-gray-400">
                          미국 ETF 평가액:{' '}
                          <strong className="text-cyan-300">
                            ${(item.etf_us_total_eval_usd || 0).toLocaleString()}
                          </strong>
                        </span>
                        {onInspectUser && (
                          <button
                            type="button"
                            onClick={() => {
                              onInspectUser(item.user_id, item.name);
                              onClose();
                            }}
                            className="bg-cyan-700 hover:bg-cyan-600 text-white px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer"
                          >
                            🔍 이 회원 계좌 화면 열람
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                      <div className="bg-black/40 border border-gray-800/80 rounded-lg p-2.5">
                        <div className="font-bold text-gray-300 mb-1.5 flex items-center justify-between">
                          <span>🇰🇷 국내주식 보유종목 ({krHoldings.length}종목)</span>
                        </div>
                        {krHoldings.length === 0 ? (
                          <div className="text-gray-500 text-[11px] py-1">현재 보유 중인 국내 종목 없음</div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {krHoldings.map((h) => (
                              <span
                                key={h.ticker}
                                className="bg-gray-800/90 border border-gray-700 px-2 py-0.5 rounded text-[11px] text-gray-200 font-mono"
                              >
                                {h.name}({h.ticker}) {h.qty}주 @{Math.round(h.buyPrice).toLocaleString()}원
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="bg-black/40 border border-gray-800/80 rounded-lg p-2.5">
                        <div className="font-bold text-gray-300 mb-1.5 flex items-center justify-between">
                          <span>🇺🇸 미국 ETF 보유종목 ({etfHoldings.length}종목)</span>
                          <span className="text-gray-400 font-mono">
                            기본주문: {acc?.etf_order_qty || 100}주 / 자동매매: {acc?.etf_auto_trade ? 'ON' : 'OFF'}
                          </span>
                        </div>
                        {etfHoldings.length === 0 ? (
                          <div className="text-gray-500 text-[11px] py-1">현재 보유 중인 미국 ETF 없음</div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {etfHoldings.map((eh) => (
                              <span
                                key={eh.ticker}
                                className="bg-indigo-950/70 border border-indigo-700/60 px-2 py-0.5 rounded text-[11px] text-indigo-200 font-mono"
                              >
                                {eh.ticker} {eh.qty}주 (${eh.curr_price_usd})
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          /* 탭 3: 관리자 마스터 비밀번호 변경 & 회원가입 이메일 인증(SMTP) 설정 */
          <div className="flex-1 overflow-y-auto border border-slate-800 rounded-xl bg-[#090d16] min-h-[260px] p-5 space-y-5 text-xs">
            <div className="bg-gray-900/80 border border-red-700/50 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-gray-800 pb-2">
                <h4 className="text-sm font-extrabold text-red-400 flex items-center gap-2">
                  <span>👑</span>
                  <span>1. 주인장(관리자) 마스터 비밀번호 변경 (서버 DB 영구 저장)</span>
                </h4>
                <span className="text-[11px] text-gray-400">
                  관리자 로그인 ID: <code className="text-red-300 font-bold">admin</code>
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end pt-1">
                <div>
                  <label className="text-[11px] text-gray-300 font-bold block mb-1">새 관리자 마스터 비밀번호 *</label>
                  <input
                    type="password"
                    placeholder="새 관리자 암호 (4자리 이상)"
                    value={newAdminMasterPw}
                    onChange={(e) => setNewAdminMasterPw(e.target.value)}
                    className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-white font-mono outline-none focus:border-red-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-gray-300 font-bold block mb-1">새 관리자 비밀번호 확인 *</label>
                  <input
                    type="password"
                    placeholder="동일하게 재입력"
                    value={confirmAdminMasterPw}
                    onChange={(e) => setConfirmAdminMasterPw(e.target.value)}
                    className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-white font-mono outline-none focus:border-red-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleChangeAdminMasterPassword}
                  className="bg-red-600 hover:bg-red-500 text-white font-extrabold py-2 px-4 rounded-lg shadow transition-all cursor-pointer"
                >
                  🔐 관리자 마스터 비밀번호 변경 저장
                </button>
              </div>
            </div>

            <div className="bg-gray-900/80 border border-cyan-700/50 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-gray-800 pb-2">
                <h4 className="text-sm font-extrabold text-cyan-400 flex items-center gap-2">
                  <span>✉️</span>
                  <span>2. 회원가입 이메일 인증번호 발송(SMTP) 설정</span>
                </h4>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                    smtpForm.is_configured
                      ? 'bg-emerald-950 text-emerald-300 border border-emerald-700'
                      : 'bg-amber-950 text-amber-300 border border-amber-700'
                  }`}
                >
                  {smtpForm.is_configured ? '✅ 실제 이메일(SMTP) 발송 활성' : '⚡ 화면 즉시 인증코드 안내 모드'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] text-gray-300 font-bold block mb-1">SMTP 호스트</label>
                  <input
                    type="text"
                    value={smtpForm.smtp_host}
                    onChange={(e) => setSmtpForm({ ...smtpForm, smtp_host: e.target.value })}
                    className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-white font-mono outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-gray-300 font-bold block mb-1">SMTP 포트</label>
                  <input
                    type="number"
                    value={smtpForm.smtp_port}
                    onChange={(e) => setSmtpForm({ ...smtpForm, smtp_port: Number(e.target.value) || 587 })}
                    className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-white font-mono outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-gray-300 font-bold block mb-1">발신자 표시 이름</label>
                  <input
                    type="text"
                    value={smtpForm.smtp_sender_name}
                    onChange={(e) => setSmtpForm({ ...smtpForm, smtp_sender_name: e.target.value })}
                    className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-white outline-none focus:border-cyan-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="text-[11px] text-gray-300 font-bold block mb-1">발신 이메일 계정 (SMTP ID)</label>
                  <input
                    type="email"
                    value={smtpForm.smtp_user}
                    onChange={(e) => setSmtpForm({ ...smtpForm, smtp_user: e.target.value })}
                    className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-white font-mono outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-gray-300 font-bold block mb-1">이메일 앱 비밀번호</label>
                  <input
                    type="password"
                    value={smtpForm.smtp_password}
                    onChange={(e) => setSmtpForm({ ...smtpForm, smtp_password: e.target.value })}
                    className="w-full bg-black border border-gray-700 rounded-lg px-3 py-2 text-white font-mono outline-none focus:border-cyan-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSaveSmtpConfig}
                  className="bg-cyan-600 hover:bg-cyan-500 text-black font-extrabold py-2 px-4 rounded-lg shadow transition-all cursor-pointer"
                >
                  ✉️ 이메일 인증 SMTP 설정 저장
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 🗑️ 가입자 영구 삭제 확인 모달 */}
        {deleteTarget && (
          <div className="fixed inset-0 z-[150] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-[#111622] border border-rose-500/70 rounded-2xl p-6 max-w-md w-full space-y-4 shadow-2xl">
              <div className="flex items-center gap-2 text-rose-400">
                <span className="text-xl">⚠️</span>
                <h4 className="text-base font-extrabold">가입자 영구 삭제 확인</h4>
              </div>
              <div className="bg-rose-950/30 border border-rose-800/60 rounded-xl p-3.5 text-xs space-y-1.5 text-slate-200">
                <div>
                  <span className="text-slate-400">성함:</span>{' '}
                  <strong className="text-white">{deleteTarget.name}</strong>
                </div>
                <div>
                  <span className="text-slate-400">로그인 ID:</span>{' '}
                  <strong className="text-purple-300 font-mono">{deleteTarget.login_id || `user_${deleteTarget.id}`}</strong>
                </div>
                <div>
                  <span className="text-slate-400">이메일:</span>{' '}
                  <span className="font-mono text-slate-300">{deleteTarget.email || '-'}</span>
                </div>
                <div>
                  <span className="text-slate-400">현재 상태:</span>{' '}
                  <span className="font-bold text-amber-300">{deleteTarget.status}</span>
                </div>
              </div>
              <p className="text-xs text-rose-200/90 leading-relaxed">
                삭제하면 해당 가입자의 계정 정보, 메뉴 권한, 개별 증권사 연동 설정이 <strong>영구 삭제</strong>되며 현재 접속 중인 세션도 <strong>즉시 강제 로그아웃</strong>됩니다. 계속하시겠습니까?
              </p>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deletingUser}
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="button"
                  disabled={deletingUser}
                  onClick={handleDeleteUser}
                  className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:bg-slate-700 text-white text-xs font-extrabold cursor-pointer shadow-lg"
                >
                  {deletingUser ? '삭제 처리 중...' : '🗑️ 영구 삭제 실행'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
