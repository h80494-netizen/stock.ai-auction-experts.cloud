import sqlite3
import os
import requests
import time
import math
import pandas as pd
import yfinance as yf
from datetime import datetime, timedelta
from dotenv import load_dotenv

load_dotenv()

FINNHUB_API_KEY = os.environ.get("FINNHUB_API_KEY")

DATA_DIR = os.path.join(os.path.dirname(__file__), 'data')
DB_PATH = os.path.join(DATA_DIR, 'etf_strategy.db')

ETF_TARGETS = {
    "EWY": "한국 (South Korea)",
    "EWJ": "일본 (Japan)",
    "SPY": "미국 S&P 500 (US S&P 500)",
    "QQQ": "미국 나스닥 (US Nasdaq)",
    "FXI": "중국 (China)",
    "INDA": "인도 (India)",
    "EWZ": "브라질 (Brazil)",
    "EWA": "호주 (Australia)",
    "EZU": "유럽 (Europe)",
    "USO": "원유 (US Oil)",
    "GLD": "금 (Gold)"
}

import threading
import numpy as np
from functools import lru_cache

_DB_INITIALIZED = False
_DB_HAS_HISTORY = False
_LIVE_QUOTE_LOCK = threading.Lock()
_BG_SYNC_RUNNING = False
_LAST_LIVE_SYNC_TS = 0.0
_LAST_LIVE_SYNC_KST = ""
_LAST_KOSPI_FETCH_TS = 0.0
_KOSPI_ALIGNED_CACHE = {}
_SIM_RESULT_CACHE = {}
_BULK_MODELS_CACHE = {}


def _get_cache_key() -> str:
    try:
        p = os.path.join(DATA_DIR, 'last_update.txt')
        if os.path.exists(p):
            with open(p, 'r') as f:
                return f.read().strip() or "0"
    except Exception:
        pass
    return str(int(_LAST_LIVE_SYNC_TS))


def _invalidate_etf_caches():
    try:
        get_cached_etf_df.cache_clear()
    except Exception:
        pass
    try:
        get_cached_etf_pivot.cache_clear()
    except Exception:
        pass
    _SIM_RESULT_CACHE.clear()
    _BULK_MODELS_CACHE.clear()


def init_db():
    global _DB_INITIALIZED
    if _DB_INITIALIZED and os.path.exists(DB_PATH):
        return
    os.makedirs(DATA_DIR, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=20.0)
    c = conn.cursor()
    try:
        c.execute("PRAGMA journal_mode=WAL;")
        c.execute("PRAGMA synchronous=NORMAL;")
    except Exception:
        pass
    c.execute('''
        CREATE TABLE IF NOT EXISTS etf_daily_prices (
            ticker TEXT,
            date TEXT,
            close REAL,
            PRIMARY KEY (ticker, date)
        )
    ''')
    c.execute('''
        CREATE TABLE IF NOT EXISTS model_swaps (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT,
            from_model TEXT,
            from_weights TEXT,
            from_ret REAL,
            from_sharpe REAL,
            to_model TEXT,
            to_weights TEXT,
            to_ret REAL,
            to_sharpe REAL,
            criteria TEXT,
            top_n INTEGER,
            swap_reason TEXT DEFAULT ''
        )
    ''')
    try:
        c.execute("ALTER TABLE model_swaps ADD COLUMN swap_reason TEXT DEFAULT ''")
    except Exception:
        pass
    conn.commit()
    conn.close()
    _DB_INITIALIZED = True

def _is_series_healthy(s: pd.Series) -> bool:
    """종목 시세 시리즈가 단일가 역채움(bfill) 등으로 오염되지 않은 정상 시계열인지 검증합니다."""
    valid = s.dropna()
    valid = valid[valid > 0]
    if len(valid) < 20:
        return False
    recent = valid.tail(30).round(4).tolist()
    if len(set(recent)) < 6:
        return False
    max_run, cur_run = 1, 1
    for i in range(1, len(recent)):
        if recent[i] == recent[i - 1]:
            cur_run += 1
            if cur_run > max_run:
                max_run = cur_run
        else:
            cur_run = 1
    return max_run < 8


def update_etf_data(target_tickers=None, start_date: str = "2019-11-01"):
    """11개 글로벌 ETF 일봉을 2019-11-01(2020-01-02 시뮬레이션 워밍업 포함) ~ 현재까지 수집·갱신합니다."""
    init_db()
    conn = sqlite3.connect(DB_PATH, timeout=20.0)
    c = conn.cursor()

    tickers = list(target_tickers) if target_tickers else list(ETF_TARGETS.keys())
    success = False
    try:
        raw_df = yf.download(tickers, start=start_date, progress=False)
        if isinstance(raw_df.columns, pd.MultiIndex):
            df = raw_df["Close"].copy()
        elif len(tickers) == 1 and "Close" in raw_df.columns:
            df = raw_df[["Close"]].rename(columns={"Close": tickers[0]}).copy()
        else:
            df = raw_df.copy()

        records = []
        for ticker in tickers:
            series = df[ticker].dropna() if (not df.empty and ticker in df.columns) else pd.Series(dtype=float)
            # bulk 다운로드에서 누락되었거나 평탄(단일가) 오염 의심 시 개별 history(2019-11-01~)로 재검증 수집
            if not _is_series_healthy(series):
                try:
                    t_hist = yf.Ticker(ticker).history(start=start_date, interval="1d", timeout=15)
                    if not t_hist.empty and "Close" in t_hist.columns:
                        series = t_hist["Close"].dropna()
                except Exception as ex:
                    print(f"[ETF Update] Fallback history failed for {ticker}: {ex}")

            if not _is_series_healthy(series):
                print(f"[ETF Update] Skipping unhealthy/flat series for {ticker} (len={len(series)})")
                continue

            # 최신 실시간가 보강 (bfill 절대 금지!)
            try:
                t_obj = yf.Ticker(ticker)
                last_price = t_obj.fast_info.get('lastPrice')
                if last_price and not math.isnan(last_price) and float(last_price) > 0:
                    series.iloc[-1] = float(last_price)
            except Exception:
                pass

            for date_idx, val in series.items():
                if pd.isna(val):
                    continue
                c_val = float(val)
                if c_val > 0 and not math.isnan(c_val) and not math.isinf(c_val):
                    date_str = date_idx.strftime('%Y-%m-%d') if hasattr(date_idx, 'strftime') else str(date_idx)[:10]
                    records.append((ticker, date_str, round(c_val, 4)))

        if records:
            c.executemany(
                '''
                INSERT OR REPLACE INTO etf_daily_prices (ticker, date, close)
                VALUES (?, ?, ?)
                ''',
                records,
            )
            conn.commit()
            success = True
    except Exception as e:
        print(f"Failed to fetch ETF data from yfinance bulk download: {e}")

    c.execute("DELETE FROM etf_daily_prices WHERE close IS NULL OR close <= 0")
    conn.commit()
    conn.close()

    if success:
        with open(os.path.join(DATA_DIR, 'last_update.txt'), 'w') as f:
            f.write(datetime.now().strftime('%Y-%m-%d %H:%M:%S'))
        _invalidate_etf_caches()
    return success


def audit_etf_prices_health() -> dict:
    """
    11개 글로벌 ETF의 DB 시세 무결성(단일가 평탄 오염, 데이터 부족, 최신일 불일치, 이상 급등락)을 전수 진단합니다.
    """
    init_db()
    conn = sqlite3.connect(DB_PATH, timeout=20.0)
    c = conn.cursor()
    details = []
    corrupted_tickers = []
    latest_dates = []

    for tk, name in ETF_TARGETS.items():
        c.execute(
            "SELECT date, close FROM etf_daily_prices WHERE ticker=? ORDER BY date DESC LIMIT 30",
            (tk,),
        )
        rows = list(reversed(c.fetchall()))
        closes = [float(r[1]) for r in rows if r[1] is not None and float(r[1]) > 0]
        uniq_cnt = len(set(round(v, 4) for v in closes))
        max_flat_run, cur_run = (1, 1) if closes else (0, 0)
        max_abs_daily_pct = 0.0
        for i in range(1, len(closes)):
            if round(closes[i], 4) == round(closes[i - 1], 4):
                cur_run += 1
                if cur_run > max_flat_run:
                    max_flat_run = cur_run
            else:
                cur_run = 1
            if closes[i - 1] > 0:
                dp = abs((closes[i] - closes[i - 1]) / closes[i - 1]) * 100.0
                if dp > max_abs_daily_pct:
                    max_abs_daily_pct = dp

        last_date = rows[-1][0] if rows else ""
        if last_date:
            latest_dates.append(last_date)
        last_close = round(closes[-1], 2) if closes else 0.0

        issues = []
        if len(closes) < 20:
            issues.append(f"데이터 부족({len(closes)}일)")
        if uniq_cnt < 6:
            issues.append(f"단일가 오염(고유값 {uniq_cnt}개)")
        if max_flat_run >= 8:
            issues.append(f"연속 동일가 {max_flat_run}일")
        if max_abs_daily_pct >= 25.0:
            issues.append(f"일일 이상급등락({max_abs_daily_pct:.1f}%)")

        is_ok = len(issues) == 0
        if not is_ok:
            corrupted_tickers.append(tk)

        details.append({
            "ticker": tk,
            "name": name,
            "healthy": is_ok,
            "rows_30d": len(closes),
            "unique_closes_30d": uniq_cnt,
            "max_flat_run": max_flat_run,
            "max_abs_daily_pct": round(max_abs_daily_pct, 2),
            "last_date": last_date,
            "last_close": last_close,
            "issues": issues,
        })
    conn.close()

    max_latest_date = max(latest_dates) if latest_dates else ""
    stale_tickers = []
    for item in details:
        if max_latest_date and item["last_date"] and item["last_date"] < max_latest_date:
            item["issues"].append(f"최신일 지연({item['last_date']} < {max_latest_date})")
            item["healthy"] = False
            stale_tickers.append(item["ticker"])
            if item["ticker"] not in corrupted_tickers:
                corrupted_tickers.append(item["ticker"])

    healthy_count = sum(1 for d in details if d["healthy"])
    return {
        "healthy": len(corrupted_tickers) == 0,
        "total_count": len(details),
        "healthy_count": healthy_count,
        "corrupted_tickers": corrupted_tickers,
        "stale_tickers": stale_tickers,
        "latest_us_date": max_latest_date,
        "checked_at_kst": (datetime.utcnow() + timedelta(hours=9)).strftime("%Y-%m-%d %H:%M:%S"),
        "details": details,
    }


def repair_corrupted_etf_prices(force_all: bool = False) -> dict:
    """
    DB 내 평탄/단일가 오염 또는 지연 ETF(또는 force_all=True 시 11개 전체)를
    2년치 실제 시세로 강제 재수집하고 모든 메모리 캐시를 즉시 초기화합니다.
    """
    before = audit_etf_prices_health()
    targets = list(ETF_TARGETS.keys()) if force_all else list(before["corrupted_tickers"])
    repaired = []
    if targets:
        print(f"[ETF Repair] Repairing ETF price series (force_all={force_all}): {targets}", flush=True)
        update_etf_data(target_tickers=targets)
        repaired = targets
    # 항상 최신 5일 실시간 시세 재동기화 및 전체 캐시 무효화
    sync_live_etf_prices(force=True)
    _invalidate_etf_caches()
    after = audit_etf_prices_health()
    return {
        "success": True,
        "force_all": bool(force_all),
        "detected_before": before["corrupted_tickers"],
        "repaired_tickers": repaired,
        "remaining_issues": after["corrupted_tickers"],
        "health_after": after,
    }

def sync_live_etf_prices(force: bool = False) -> dict:
    """
    11개 글로벌/미국 ETF(EWY, EWJ, SPY, QQQ, FXI, INDA, EWZ, EWA, EZU, USO, GLD)의
    실시간 현재가/최근 종가(USD)를 고속 수집하여 etf_daily_prices DB에 즉시 반영합니다.
    - 60초 캐시 적용 (force=True 시 즉시 강제 조회)
    - 단일 bulk yf.download(5d)로 11개 개별 fast_info 순차 HTTP 병목 제거
    """
    global _LIVE_QUOTE_LOCK, _LAST_LIVE_SYNC_TS, _LAST_LIVE_SYNC_KST, _BG_SYNC_RUNNING
    if _LIVE_QUOTE_LOCK is None:
        _LIVE_QUOTE_LOCK = threading.Lock()

    now_ts = time.time()
    if not force and (now_ts - _LAST_LIVE_SYNC_TS) < 60.0:
        return {"synced": False, "cached": True, "updated_at_kst": _LAST_LIVE_SYNC_KST}

    with _LIVE_QUOTE_LOCK:
        now_ts = time.time()
        if not force and (now_ts - _LAST_LIVE_SYNC_TS) < 60.0:
            return {"synced": False, "cached": True, "updated_at_kst": _LAST_LIVE_SYNC_KST}

        _BG_SYNC_RUNNING = True
        try:
            init_db()
            tickers = list(ETF_TARGETS.keys())
            updated_prices = {}
            latest_us_date = None

            try:
                # 최근 5일 일봉(당일 장중 실시간 현재가 포함) 단일 일괄 다운로드 (약 0.6~1.1초 소요)
                recent_df = yf.download(tickers, period="5d", interval="1d", progress=False, timeout=6)
                if not recent_df.empty:
                    close_df = recent_df["Close"].copy() if isinstance(recent_df.columns, pd.MultiIndex) else recent_df.copy()
                    close_df = close_df.ffill()
                    if not close_df.empty:
                        records_5d = []
                        for dt_idx, row in close_df.iterrows():
                            d_str = dt_idx.strftime("%Y-%m-%d") if hasattr(dt_idx, "strftime") else str(dt_idx)[:10]
                            latest_us_date = d_str
                            for tk in tickers:
                                if tk in row and not pd.isna(row[tk]):
                                    pv = float(row[tk])
                                    if pv > 0 and math.isfinite(pv):
                                        records_5d.append((tk, d_str, round(pv, 4)))
                                        updated_prices[tk] = round(pv, 2)
                        if records_5d:
                            conn = sqlite3.connect(DB_PATH, timeout=20.0)
                            c = conn.cursor()
                            c.executemany(
                                "INSERT OR REPLACE INTO etf_daily_prices (ticker, date, close) VALUES (?, ?, ?)",
                                records_5d,
                            )
                            conn.commit()
                            conn.close()
            except Exception as e:
                print(f"[ETF Live Sync] 5d download notice: {e}")

            kst_now_str = (datetime.utcnow() + timedelta(hours=9)).strftime("%Y-%m-%d %H:%M:%S")
            _LAST_LIVE_SYNC_TS = time.time()
            _LAST_LIVE_SYNC_KST = kst_now_str
            try:
                with open(os.path.join(DATA_DIR, "last_update.txt"), "w") as f:
                    f.write(kst_now_str)
                _invalidate_etf_caches()
            except Exception:
                pass

            return {
                "synced": True,
                "cached": False,
                "latest_us_date": latest_us_date,
                "updated_at_kst": kst_now_str,
                "prices": updated_prices,
            }
        finally:
            _BG_SYNC_RUNNING = False


def _trigger_background_live_sync():
    global _BG_SYNC_RUNNING
    if _BG_SYNC_RUNNING:
        return
    if (time.time() - _LAST_LIVE_SYNC_TS) < 60.0:
        return
    _BG_SYNC_RUNNING = True
    t = threading.Thread(target=sync_live_etf_prices, kwargs={"force": False}, daemon=True)
    t.start()


def check_and_update_etf_data(force_live: bool = False):
    global _DB_HAS_HISTORY, _LAST_LIVE_SYNC_KST, _LAST_LIVE_SYNC_TS
    init_db()

    if not _DB_HAS_HISTORY:
        conn = sqlite3.connect(DB_PATH, timeout=20.0)
        c = conn.cursor()
        c.execute("SELECT count(*) FROM etf_daily_prices")
        row = c.fetchone()
        conn.close()
        count_val = row[0] if row else 0
        if count_val >= 200:
            _DB_HAS_HISTORY = True
            if not _LAST_LIVE_SYNC_KST:
                _LAST_LIVE_SYNC_KST = _get_cache_key()
                _LAST_LIVE_SYNC_TS = time.time() - 30.0
            # 서버 기동 시 평탄/단일가 오염 종목이 있으면 백그라운드에서 자동 복구
            threading.Thread(target=repair_corrupted_etf_prices, daemon=True).start()
        else:
            update_etf_data()
            _DB_HAS_HISTORY = True
            _invalidate_etf_caches()
            return

    if force_live:
        # 사용자가 명시적으로 [실시간 ETF 현재가 새로고침] 버튼을 클릭한 경우에만 동기 실행
        sync_live_etf_prices(force=True)
    else:
        # 일반 조회 시에는 DB/메모리 캐시에서 1ms 만에 즉시 반환하고, 60초 경과 시 백그라운드 스레드에서 비동기 갱신
        _trigger_background_live_sync()


def sanitize_val(val, default=0.0):
    if val is None:
        return default
    try:
        val_f = float(val)
        if math.isnan(val_f) or math.isinf(val_f):
            return default
        return val_f
    except (ValueError, TypeError):
        return default


@lru_cache(maxsize=2)
def get_cached_etf_df(cache_key=None):
    init_db()
    conn = sqlite3.connect(DB_PATH, timeout=20.0)
    try:
        df = pd.read_sql_query(
            "SELECT ticker, date, close FROM etf_daily_prices WHERE close IS NOT NULL AND close > 0 ORDER BY date ASC",
            conn,
        )
    except Exception:
        conn.close()
        return pd.DataFrame()
    conn.close()
    return df


def _calc_lin_slope_pct_matrix(ma_df: pd.DataFrame, window: int = 5) -> np.ndarray:
    """
    이동평균선(5MA/20MA)의 최근 window 거래일 선형회귀 기울기를 평균가 대비 %/일 단위로 산출합니다.
    - 1일 단순 차분 대비 단기 하루 눌림(노이즈)에 흔들리지 않고 실질적인 우상향/우하향 추세를 판별합니다.
    """
    arr = ma_df.to_numpy(dtype=float)
    out = np.full_like(arr, np.nan)
    if arr.shape[0] < window:
        return out
    x = np.arange(window, dtype=float)
    x_mean = x.mean()
    x_var = float(((x - x_mean) ** 2).sum()) or 1.0
    x_diff = (x - x_mean)[:, None]
    for i in range(window - 1, arr.shape[0]):
        y = arr[i - window + 1 : i + 1]
        y_mean = np.mean(y, axis=0)
        slope = np.sum(x_diff * (y - y_mean), axis=0) / x_var
        denom = np.where(y_mean > 0, y_mean, 1.0)
        out[i] = (slope / denom) * 100.0
    return out


def _calc_ma_1d_slope_pct_matrix(ma_df: pd.DataFrame) -> np.ndarray:
    """
    이동평균선(5MA/20MA)의 직전 거래일 대비 당일 기울기((MA[t] - MA[t-1]) / MA[t-1] * 100)를 산출합니다.
    - 5일MA 자체가 이미 5거래일 평균이므로 당일 5일MA가 전일 대비 상승/보합(>= 0)인지 하락(< 0)인지 지연 없이 정확히 판별합니다.
    """
    prev = ma_df.shift(1)
    with np.errstate(divide='ignore', invalid='ignore'):
        pct = ((ma_df - prev) / prev) * 100.0
    return pct.to_numpy(dtype=float)


def _normalize_hold_mode(hold_mode=None, trend_hold_enabled: bool = True) -> str:
    """
    홀딩 조건 모드를 표준 문자열로 정규화합니다.
    - 'NONE': 순수 비중 그대로 (이평선 강제 홀딩 없음)
    - 'MA5_GT_MA20': 5일MA > 20일MA 정배열 유지 시 강제 홀딩
    - 'MA5_GT_MA20_SLOPE_POS': 5일MA > 20일MA 이고 5일MA 당일 기울기 >= 0 유지 시 강제 홀딩
    """
    if hold_mode is not None and str(hold_mode).strip():
        m = str(hold_mode).strip().upper()
        if m in ("NONE", "PURE", "OFF", "RAW"):
            return "NONE"
        if m in ("MA5_GT_MA20", "MA_ONLY", "GOLDEN"):
            return "MA5_GT_MA20"
        if m in ("MA5_GT_MA20_SLOPE_POS", "MA_SLOPE", "STRICT", "ON"):
            return "MA5_GT_MA20_SLOPE_POS"
    return "MA5_GT_MA20_SLOPE_POS" if bool(trend_hold_enabled) else "NONE"


def _compute_trend_hold_adjustment(
    criteria: str,
    close_val: float,
    ma5_val: float,
    ma20_val: float,
    slope_ma5_pct: float,
    slope_ma20_pct: float,
    r1: float,
    r20: float,
    std_21d: float,
    is_held: bool,
    trend_hold_enabled: bool = True,
    hold_mode: str = None,
):
    """
    3단계 홀딩 원칙 지원:
    1) NONE: 순수 가중치 점수만 사용 (보정 없음, 강제 홀딩 없음)
    2) MA5_GT_MA20: 현재 보유 ETF가 [5일MA > 20일MA]이면 강제 홀딩(keep_trend=True)
    3) MA5_GT_MA20_SLOPE_POS: 현재 보유 ETF가 [5일MA > 20일MA] 이고 [5일MA 당일 기울기 >= 0]이면 강제 홀딩
    """
    mode = _normalize_hold_mode(hold_mode, trend_hold_enabled)

    is_ma5_above_ma20 = bool(
        not math.isnan(ma5_val)
        and not math.isnan(ma20_val)
        and (ma5_val > ma20_val)
    )
    is_ma5_non_negative = bool(
        not math.isnan(slope_ma5_pct)
        and (slope_ma5_pct >= 0.0)
    )

    if mode == "NONE":
        trend_aligned_info = bool(is_ma5_above_ma20 and is_ma5_non_negative)
        return {
            "trend_aligned": trend_aligned_info,
            "trend_hold_bonus": 0.0,
            "surge_switch_penalty": 0.0,
            "net_adjustment": 0.0,
            "keep_trend": False,
            "hold_mode": mode,
            "trend_status_label": "📊 순수 비중 (홀딩 조건 미적용)",
        }

    # 모드별 추세 정배열 및 강제 홀딩(Hard Hold) 판정
    if mode == "MA5_GT_MA20":
        trend_aligned = is_ma5_above_ma20
        keep_trend = bool(is_held and is_ma5_above_ma20)
    else:  # MA5_GT_MA20_SLOPE_POS
        trend_aligned = bool(is_ma5_above_ma20 and is_ma5_non_negative)
        keep_trend = bool(is_held and is_ma5_above_ma20 and is_ma5_non_negative)

    # 샤프지수(보통 -3~+4)와 모멘텀(보통 -10~+15) 스케일 정합성 보정
    scale = 1.0 if criteria == "sharpe" else 2.2
    trend_hold_bonus = 0.0
    surge_switch_penalty = 0.0

    # 1) 정배열 추세 가점 및 보유 유지 가점
    if trend_aligned:
        trend_hold_bonus += 0.35 * scale
        if keep_trend:
            trend_hold_bonus += 1.50 * scale

    # 2) 미보유 종목의 단기 급등/고변동성 스위칭 추격 위험 억제 페널티
    is_surge_penalized = False
    if not is_held:
        disp5_pct = ((close_val - ma5_val) / ma5_val * 100.0) if (not math.isnan(ma5_val) and ma5_val > 0) else 0.0
        if r1 > 2.2 or disp5_pct > 2.8:
            surge_switch_penalty += 0.50 * scale * (1.0 + max(0.0, (r1 - 2.2) * 0.25))
            is_surge_penalized = True
        if not math.isnan(std_21d) and std_21d > 2.0:
            surge_switch_penalty += 0.20 * scale * (std_21d - 2.0)

    net_adj = round(trend_hold_bonus - surge_switch_penalty, 4)

    if mode == "MA5_GT_MA20":
        if is_held and keep_trend:
            status_label = "🛡️ 정배열 강제 홀딩 (5MA>20MA)"
        elif is_held and not is_ma5_above_ma20:
            status_label = "🔄 스위치 허용 (5MA≤20MA 역배열)"
        elif is_surge_penalized:
            status_label = "⚠️ 단기급등 스위칭 억제"
        elif trend_aligned:
            status_label = "📈 정배열 추세 (5MA>20MA)"
        else:
            status_label = "⏸️ 역배열/추세 약화"
    else:
        if is_held and keep_trend:
            status_label = "🛡️ 강제 홀딩 유지 (5MA>20MA · 5MA기울기 ≥ 0)"
        elif is_held and is_ma5_above_ma20 and not is_ma5_non_negative:
            status_label = "🔄 스위치 허용 (5MA기울기 음전환)"
        elif is_held and not is_ma5_above_ma20:
            status_label = "🔄 스위치 허용 (5MA≤20MA 역배열)"
        elif is_surge_penalized:
            status_label = "⚠️ 단기급등 스위칭 억제"
        elif trend_aligned:
            status_label = "📈 정배열 상승추세 (5MA>20MA · 5MA기울기 ≥ 0)"
        elif is_ma5_above_ma20:
            status_label = "↗️ 정배열 숨고르기 (5MA기울기 음수)"
        else:
            status_label = "⏸️ 역배열/추세 약화"

    return {
        "trend_aligned": trend_aligned,
        "trend_hold_bonus": round(trend_hold_bonus, 4),
        "surge_switch_penalty": round(surge_switch_penalty, 4),
        "net_adjustment": net_adj,
        "keep_trend": keep_trend,
        "hold_mode": mode,
        "trend_status_label": status_label,
    }


def get_etf_strategy_results(
    criteria="momentum",
    top_n=1,
    w1=0.5,
    w5=0.3,
    w20=0.2,
    force_refresh=False,
    cash_threshold=10.0,
    trend_hold_enabled=True,
    held_tickers=None,
    hold_mode=None,
):
    try:
        top_n = max(1, min(3, int(top_n)))
    except (ValueError, TypeError):
        top_n = 1

    try:
        cash_threshold = float(cash_threshold)
    except (ValueError, TypeError):
        cash_threshold = 10.0

    resolved_hold_mode = _normalize_hold_mode(hold_mode, trend_hold_enabled)
    trend_hold_enabled = (resolved_hold_mode != "NONE")

    if abs(w1) > 1.0 or abs(w5) > 1.0 or abs(w20) > 1.0:
        w1 = w1 / 100.0
        w5 = w5 / 100.0
        w20 = w20 / 100.0

    weighted_days = max(1.0, 1.0 * abs(w1) + 5.0 * abs(w5) + 20.0 * abs(w20))
    min_req_score = (cash_threshold / 252.0) * weighted_days

    check_and_update_etf_data(force_live=bool(force_refresh))
    cache_key = _get_cache_key()
    df = get_cached_etf_df(cache_key)
    if df is None or df.empty:
        update_etf_data()
        _invalidate_etf_caches()
        df = get_cached_etf_df(_get_cache_key())
        if df is None or df.empty:
            return []

    # 시뮬레이션 히스토리의 직전 거래일 보유 포지션을 연동하여 ETF 투자전략 선택과 100% 일관성 유지
    effective_held = set()
    if held_tickers:
        effective_held = {str(t).strip().upper() for t in held_tickers if t and str(t).strip().upper() not in ("CASH", "WAITING")}
    elif trend_hold_enabled:
        try:
            sim_ref = get_etf_simulation(
                criteria=criteria,
                top_n=top_n,
                w1=w1,
                w5=w5,
                w20=w20,
                cash_threshold=cash_threshold,
                trend_hold_enabled=True,
                hold_mode=resolved_hold_mode,
            )
            sel_lists = sim_ref.get("selected_etf_list") if isinstance(sim_ref, dict) else None
            if sel_lists and len(sel_lists) >= 2:
                prev_day_picks = sel_lists[-2]
                effective_held = {
                    str(t).strip().upper()
                    for t in prev_day_picks
                    if t and str(t).strip().upper() not in ("CASH", "WAITING")
                }
        except Exception as e:
            print(f"[ETF Strategy] Simulation prev-holding link notice: {e}")

    # 5MA, 20MA 및 당일 1일 기울기((MA[t] - MA[t-1]) / MA[t-1] * 100) 산출을 위해 pivot 활용
    pivot = get_cached_etf_pivot(cache_key)
    ma5_map, ma20_map, s5_map, s20_map, std21_map = {}, {}, {}, {}, {}
    if pivot is not None and len(pivot) >= 24:
        ma5_df = pivot.rolling(5).mean()
        ma20_df = pivot.rolling(20).mean()
        s5_mat = _calc_ma_1d_slope_pct_matrix(ma5_df)
        s20_mat = _calc_ma_1d_slope_pct_matrix(ma20_df)
        std21_df = (pivot.pct_change() * 100.0).rolling(window=21).std()
        for c_idx, tk in enumerate(pivot.columns):
            ma5_map[tk] = float(ma5_df[tk].iloc[-1])
            ma20_map[tk] = float(ma20_df[tk].iloc[-1])
            s5_map[tk] = float(s5_mat[-1, c_idx])
            s20_map[tk] = float(s20_mat[-1, c_idx])
            std21_map[tk] = float(std21_df[tk].iloc[-1])

    results = []
    for ticker, name in ETF_TARGETS.items():
        ticker_df = df[df['ticker'] == ticker]
        if len(ticker_df) < 6:
            continue

        closes = ticker_df['close'].to_numpy(dtype=float)
        dates = ticker_df['date'].tolist()

        current_price = sanitize_val(closes[-1])
        prev_1d_price = sanitize_val(closes[-2])
        prev_5d_price = sanitize_val(closes[-6] if len(closes) >= 6 else closes[0])
        prev_20d_price = sanitize_val(closes[-21] if len(closes) >= 21 else closes[0])

        return_1d = sanitize_val(((current_price - prev_1d_price) / prev_1d_price) * 100) if prev_1d_price > 0 else 0.0
        return_5d = sanitize_val(((current_price - prev_5d_price) / prev_5d_price) * 100) if prev_5d_price > 0 else 0.0
        return_20d = sanitize_val(((current_price - prev_20d_price) / prev_20d_price) * 100) if prev_20d_price > 0 else 0.0

        momentum_score = sanitize_val((return_1d * w1) + (return_5d * w5) + (return_20d * w20))

        recent_closes = closes[-21:] if len(closes) >= 21 else closes
        std_dev = float('nan')
        if len(recent_closes) >= 2:
            daily_ret = (recent_closes[1:] - recent_closes[:-1]) / recent_closes[:-1] * 100.0
            std_dev = float(np.std(daily_ret, ddof=1)) if len(daily_ret) > 1 else 0.0

        sharpe_ratio = 0.0
        if criteria == "sharpe":
            if not math.isnan(std_dev) and std_dev > 0:
                sharpe_ratio = sanitize_val(momentum_score / std_dev)
            else:
                sharpe_ratio = momentum_score

        base_score = sanitize_val(sharpe_ratio if criteria == "sharpe" else momentum_score)
        ma5_val = ma5_map.get(ticker, float(np.mean(closes[-5:])))
        ma20_val = ma20_map.get(ticker, float(np.mean(closes[-20:] if len(closes) >= 20 else closes)))
        sl5_val = s5_map.get(ticker, 0.0)
        sl20_val = s20_map.get(ticker, 0.0)
        std_use = std21_map.get(ticker, std_dev)
        is_held_prev = ticker in effective_held

        trend_adj = _compute_trend_hold_adjustment(
            criteria=criteria,
            close_val=current_price,
            ma5_val=ma5_val,
            ma20_val=ma20_val,
            slope_ma5_pct=sl5_val,
            slope_ma20_pct=sl20_val,
            r1=return_1d,
            r20=return_20d,
            std_21d=std_use,
            is_held=is_held_prev,
            trend_hold_enabled=trend_hold_enabled,
            hold_mode=resolved_hold_mode,
        )

        final_score = sanitize_val(base_score + trend_adj["net_adjustment"])
        annualized_return = sanitize_val(momentum_score * (252.0 / weighted_days))

        results.append({
            "ticker": ticker,
            "name": name,
            "current_price": current_price,
            "return_1d": return_1d,
            "return_5d": return_5d,
            "return_20d": return_20d,
            "momentum_score": momentum_score,
            "annualized_return": annualized_return,
            "cash_threshold": cash_threshold,
            "sharpe_ratio": sharpe_ratio,
            "base_score": base_score,
            "final_score": final_score,
            "ma5": round(sanitize_val(ma5_val), 2),
            "ma20": round(sanitize_val(ma20_val), 2),
            "slope_ma5_pct": round(sanitize_val(sl5_val), 3),
            "slope_ma20_pct": round(sanitize_val(sl20_val), 3),
            "trend_aligned": trend_adj["trend_aligned"],
            "is_held_prev": is_held_prev,
            "is_trend_hold_protected": trend_adj["keep_trend"],
            "trend_hold_bonus": trend_adj["trend_hold_bonus"],
            "surge_switch_penalty": trend_adj["surge_switch_penalty"],
            "trend_net_adjustment": trend_adj["net_adjustment"],
            "trend_status_label": trend_adj["trend_status_label"],
            "trend_hold_enabled": trend_hold_enabled,
            "hold_mode": resolved_hold_mode,
            "last_updated": dates[-1] if dates else "",
            "quote_updated_at": _LAST_LIVE_SYNC_KST or cache_key
        })

    # 강제 홀딩 보호 종목(현재 보유 + 5MA > 20MA + 5MA 기울기 >= 0)은 최우선 순위로 고정하여 무단 스위칭 차단
    results = sorted(
        results,
        key=lambda x: (1 if x.get("is_trend_hold_protected") else 0, x['final_score']),
        reverse=True,
    )

    # Assign ranks & recommended weights based on top_n & cash_threshold (단, 상승추세 포지션 유지 보호 종목은 소폭 눌림 시에도 유지)
    equal_weight = 100.0 if top_n == 1 else (50.0 if top_n == 2 else 33.33)
    for idx, item in enumerate(results):
        item["rank"] = idx + 1
        passes_cash_filter = (item["final_score"] > 0.0 and item["momentum_score"] > min_req_score) or bool(item.get("is_trend_hold_protected"))
        if idx < top_n and passes_cash_filter:
            item["is_selected"] = True
            item["recommended_weight"] = equal_weight
        else:
            item["is_selected"] = False
            item["recommended_weight"] = 0.0

    return results


@lru_cache(maxsize=2)
def get_cached_etf_pivot(cache_key=None):
    check_and_update_etf_data(force_live=False)
    df = get_cached_etf_df(cache_key or _get_cache_key())
    if df is None or df.empty:
        return None

    df = df[df['ticker'].isin(ETF_TARGETS.keys())]
    pivot = df.pivot(index='date', columns='ticker', values='close')
    pivot = pivot.ffill().dropna()
    return pivot


def get_kospi_aligned_series(dates: list) -> list:
    """
    KOSPI 지수(^KS11) 일별 종가 캐시(kospi_history_cache.json) 및 최신 시세를 로드하여
    시뮬레이션 거래일(dates)에 맞춰 전방/후방 보간(ffill/bfill) 후 Base=100 정규화 배열을 반환합니다.
    - 메모리 캐시 및 10분(600초) yfinance 재조회 쿨다운 적용으로 매 요청마다 ^KS11 HTTP 블로킹 방지
    """
    global _LAST_KOSPI_FETCH_TS, _KOSPI_ALIGNED_CACHE
    if not dates:
        return []

    cache_sig = (dates[0], dates[-1], len(dates))
    now_ts = time.time()
    if cache_sig in _KOSPI_ALIGNED_CACHE and (now_ts - _LAST_KOSPI_FETCH_TS) < 600.0:
        return _KOSPI_ALIGNED_CACHE[cache_sig]

    kospi_cache_path = os.path.join(DATA_DIR, "kospi_history_cache.json")
    kospi_dict = {}
    try:
        if os.path.exists(kospi_cache_path):
            import json
            with open(kospi_cache_path, "r", encoding="utf-8") as f:
                raw_k = json.load(f)
                if isinstance(raw_k, dict):
                    kospi_dict = {str(k)[:10]: float(v) for k, v in raw_k.items() if v is not None and float(v) > 0}
    except Exception as e:
        print(f"[KOSPI Series] Cache read error: {e}")

    # 캐시가 없거나 10분 이상 경과한 경우에만 ^KS11 최신 데이터 보강
    need_fetch = (not kospi_dict) or (min(kospi_dict.keys()) > dates[0]) or (
        max(kospi_dict.keys()) < dates[-1] and (now_ts - _LAST_KOSPI_FETCH_TS) >= 600.0
    )
    if need_fetch:
        _LAST_KOSPI_FETCH_TS = now_ts
        try:
            need_full = (not kospi_dict or min(kospi_dict.keys()) > dates[0])
            ks_hist = (
                yf.Ticker("^KS11").history(start="2019-11-01", interval="1d", timeout=10)
                if need_full
                else yf.Ticker("^KS11").history(period="5d", interval="1d", timeout=5)
            )
            if not ks_hist.empty and "Close" in ks_hist.columns:
                for dt_idx, row in ks_hist.iterrows():
                    d_str = dt_idx.strftime("%Y-%m-%d") if hasattr(dt_idx, "strftime") else str(dt_idx)[:10]
                    c_val = row["Close"]
                    if not pd.isna(c_val) and float(c_val) > 0:
                        kospi_dict[d_str] = round(float(c_val), 2)
                try:
                    import json
                    with open(kospi_cache_path, "w", encoding="utf-8") as f:
                        json.dump(dict(sorted(kospi_dict.items())), f, indent=2)
                except Exception:
                    pass
        except Exception as e:
            print(f"[KOSPI Series] yfinance ^KS11 fetch notice: {e}")
    elif _LAST_KOSPI_FETCH_TS == 0.0:
        _LAST_KOSPI_FETCH_TS = now_ts

    if not kospi_dict:
        return [100.0] * len(dates)

    try:
        all_dates = sorted(set(dates) | set(kospi_dict.keys()))
        s = pd.Series(kospi_dict, dtype=float).reindex(all_dates).sort_index().ffill().bfill()
        aligned = s.reindex(dates).ffill().bfill()
        base_val = float(aligned.iloc[0]) if len(aligned) > 0 and float(aligned.iloc[0]) > 0 else 1.0
        res = [sanitize_val((float(v) / base_val) * 100.0, 100.0) for v in aligned.tolist()]
        _KOSPI_ALIGNED_CACHE[cache_sig] = res
        return res
    except Exception as e:
        print(f"[KOSPI Series] Alignment error: {e}")
        return [100.0] * len(dates)


def get_etf_simulation(
    criteria="momentum",
    top_n=1,
    w1=0.5,
    w5=0.3,
    w20=0.2,
    pivot=None,
    precalc=None,
    cash_threshold=10.0,
    trend_hold_enabled=True,
    hold_mode=None,
):
    try:
        top_n = max(1, min(3, int(top_n)))
    except (ValueError, TypeError):
        top_n = 1

    try:
        cash_threshold = float(cash_threshold)
    except (ValueError, TypeError):
        cash_threshold = 10.0

    resolved_hold_mode = _normalize_hold_mode(hold_mode, trend_hold_enabled)
    trend_hold_enabled = (resolved_hold_mode != "NONE")

    if abs(w1) > 1.0 or abs(w5) > 1.0 or abs(w20) > 1.0:
        w1 = w1 / 100.0
        w5 = w5 / 100.0
        w20 = w20 / 100.0

    weighted_days = max(1.0, 1.0 * abs(w1) + 5.0 * abs(w5) + 20.0 * abs(w20))
    min_req_score = (cash_threshold / 252.0) * weighted_days

    cache_key = _get_cache_key()
    sim_cache_sig = (
        cache_key,
        str(criteria),
        int(top_n),
        round(float(w1), 4),
        round(float(w5), 4),
        round(float(w20), 4),
        round(float(cash_threshold), 2),
        str(resolved_hold_mode),
    )
    if pivot is None and precalc is None and sim_cache_sig in _SIM_RESULT_CACHE:
        return _SIM_RESULT_CACHE[sim_cache_sig]

    if pivot is None:
        check_and_update_etf_data(force_live=False)
        cache_key = _get_cache_key()
        pivot = get_cached_etf_pivot(cache_key)

    if pivot is None:
        return {}

    dates = pivot.index.tolist()
    n_dates = len(dates)
    if n_dates < 6:
        return {}

    cols = list(pivot.columns)
    n_cols = len(cols)
    col_to_idx = {c: idx for idx, c in enumerate(cols)}
    pivot_arr = precalc.get('pivot_arr') if (precalc and 'pivot_arr' in precalc) else pivot.to_numpy(dtype=float)

    etf_normalized = precalc.get('etf_norm') if (precalc and 'etf_norm' in precalc) else None
    if etf_normalized is None:
        etf_normalized = {}
        for c_idx, ticker in enumerate(cols):
            base_price = float(pivot_arr[0, c_idx])
            if base_price > 0:
                norm_arr = (pivot_arr[:, c_idx] / base_price) * 100.0
                etf_normalized[ticker] = [sanitize_val(v, 100.0) for v in norm_arr.tolist()]
            else:
                etf_normalized[ticker] = [100.0] * n_dates

    if precalc:
        r1_arr = precalc.get('r1_arr')
        r5_arr = precalc.get('r5_arr')
        r20_arr = precalc.get('r20_arr')
        rstd_arr = precalc.get('rstd_arr')
        ma5_arr = precalc.get('ma5_arr')
        ma20_arr = precalc.get('ma20_arr')
        s5_arr = precalc.get('s5_arr')
        s20_arr = precalc.get('s20_arr')
    else:
        r1_arr = (pivot.pct_change(1) * 100.0).to_numpy(dtype=float)
        r5_arr = (pivot.pct_change(5) * 100.0).to_numpy(dtype=float)
        r20_arr = (pivot.pct_change(20) * 100.0).to_numpy(dtype=float)
        rstd_arr = ((pivot.pct_change() * 100.0).rolling(window=21).std()).to_numpy(dtype=float)
        ma5_df = pivot.rolling(5).mean()
        ma20_df = pivot.rolling(20).mean()
        ma5_arr = ma5_df.to_numpy(dtype=float)
        ma20_arr = ma20_df.to_numpy(dtype=float)
        s5_arr = _calc_ma_1d_slope_pct_matrix(ma5_df)
        s20_arr = _calc_ma_1d_slope_pct_matrix(ma20_df)

    strategy_returns = [100.0] * n_dates
    selected_etf = [""] * n_dates
    selected_etf_lists = [[] for _ in range(n_dates)]
    trend_hold_flags = [False] * n_dates
    current_targets = []
    use_sharpe = (criteria == "sharpe" and rstd_arr is not None)
    # 3가지 홀딩 모드(NONE / MA5_GT_MA20 / MA5_GT_MA20_SLOPE_POS)가 완전히 동일한 시작일에서 공정 비교되도록 통일
    warmup_idx = 24

    for i in range(n_dates):
        if i < warmup_idx:
            selected_etf[i] = "Waiting"
            selected_etf_lists[i] = ["Waiting"]
            continue

        scores = []
        r1_row = r1_arr[i]
        r5_row = r5_arr[i]
        r20_row = r20_arr[i]
        std_row = rstd_arr[i] if rstd_arr is not None else None
        ma5_row = ma5_arr[i] if ma5_arr is not None else None
        ma20_row = ma20_arr[i] if ma20_arr is not None else None
        s5_row = s5_arr[i] if s5_arr is not None else None
        s20_row = s20_arr[i] if s20_arr is not None else None
        close_row = pivot_arr[i]

        for c_idx in range(n_cols):
            tkr = cols[c_idx]
            r1 = r1_row[c_idx]
            r5 = r5_row[c_idx]
            r20 = r20_row[c_idx]
            if math.isnan(r1) or math.isnan(r5) or math.isnan(r20):
                continue

            score = (r1 * w1) + (r5 * w5) + (r20 * w20)
            std_dev = std_row[c_idx] if std_row is not None else float('nan')
            base_score = score
            if use_sharpe and not math.isnan(std_dev) and std_dev > 0:
                base_score = score / std_dev

            is_held = tkr in current_targets
            keep_trend = False
            final_score = base_score
            if resolved_hold_mode != "NONE" and ma5_row is not None and ma20_row is not None and s5_row is not None and s20_row is not None:
                adj = _compute_trend_hold_adjustment(
                    criteria=criteria,
                    close_val=float(close_row[c_idx]),
                    ma5_val=float(ma5_row[c_idx]),
                    ma20_val=float(ma20_row[c_idx]),
                    slope_ma5_pct=float(s5_row[c_idx]),
                    slope_ma20_pct=float(s20_row[c_idx]),
                    r1=float(r1),
                    r20=float(r20),
                    std_21d=float(std_dev),
                    is_held=is_held,
                    trend_hold_enabled=True,
                    hold_mode=resolved_hold_mode,
                )
                final_score = base_score + adj["net_adjustment"]
                keep_trend = bool(adj["keep_trend"])

            scores.append((tkr, final_score, score, keep_trend))

        # ★ 강제 홀딩(Hard Hold) 원칙 적용:
        # 현재 보유 종목 중 [5일MA > 20일MA] 이고 [5일MA 기울기 >= 0 (마이너스 아님)]인 종목은
        # 다른 ETF의 단기 점수와 무관하게 무조건 먼저 유지(Holding)하고, 빈 슬롯만 1위 추천으로 채웁니다.
        scores.sort(key=lambda x: x[1], reverse=True)

        locked_held = [item for item in scores if item[3]]  # keep_trend == True
        other_candidates = [item for item in scores if not item[3]]

        selected_tickers = []
        day_hold_protected = False
        for tkr, scr, raw_mom_score, keep_trend in locked_held[:top_n]:
            selected_tickers.append(tkr)
            day_hold_protected = True

        remain_slots = top_n - len(selected_tickers)
        if remain_slots > 0:
            for tkr, scr, raw_mom_score, keep_trend in other_candidates[:remain_slots]:
                if scr <= 0.0 or raw_mom_score <= min_req_score:
                    selected_tickers.append("CASH")
                else:
                    selected_tickers.append(tkr)

        while len(selected_tickers) < top_n:
            selected_tickers.append("CASH")

        selected_etf[i] = ", ".join(selected_tickers)
        selected_etf_lists[i] = selected_tickers
        trend_hold_flags[i] = day_hold_protected

        if current_targets:
            port_ret = 0.0
            prev_row = pivot_arr[i - 1]
            curr_row = pivot_arr[i]
            for tgt in current_targets:
                c_idx = col_to_idx.get(tgt)
                if c_idx is not None:
                    prev_p = prev_row[c_idx]
                    curr_p = curr_row[c_idx]
                    d_ret = (curr_p - prev_p) / prev_p if prev_p > 0 else 0.0
                    port_ret += d_ret
            avg_daily_ret = port_ret / len(current_targets)
            strategy_returns[i] = sanitize_val(strategy_returns[i - 1] * (1.0 + avg_daily_ret), 100.0)
        else:
            strategy_returns[i] = sanitize_val(strategy_returns[i - 1], 100.0)

        current_targets = selected_tickers

    kospi_series = precalc.get("kospi") if (precalc and "kospi" in precalc) else get_kospi_aligned_series(dates)

    etf_raw_prices = {}
    for c_idx, ticker in enumerate(cols):
        etf_raw_prices[ticker] = [round(sanitize_val(v, 0.0), 2) for v in pivot_arr[:, c_idx].tolist()]

    result_obj = {
        "dates": dates,
        "strategy": strategy_returns,
        "kospi": kospi_series,
        "selected_etf": selected_etf,
        "selected_etf_list": selected_etf_lists,
        "trend_hold_flags": trend_hold_flags,
        "trend_hold_enabled": trend_hold_enabled,
        "hold_mode": resolved_hold_mode,
        "etfs": etf_normalized,
        "etf_prices": etf_raw_prices,
    }
    if len(_SIM_RESULT_CACHE) > 128:
        _SIM_RESULT_CACHE.clear()
    _SIM_RESULT_CACHE[sim_cache_sig] = result_obj
    return result_obj


def run_bulk_simulation(criteria="momentum", top_n=1, cash_threshold=10.0, trend_hold_enabled=True):
    try:
        top_n = max(1, min(3, int(top_n)))
    except (ValueError, TypeError):
        top_n = 1

    try:
        cash_threshold = float(cash_threshold)
    except (ValueError, TypeError):
        cash_threshold = 10.0

    check_and_update_etf_data(force_live=False)
    cache_key = _get_cache_key()
    bulk_cache_sig = ("v20_4groups", cache_key, str(criteria), int(top_n), round(float(cash_threshold), 2))
    if bulk_cache_sig in _BULK_MODELS_CACHE:
        return _BULK_MODELS_CACHE[bulk_cache_sig]

    pivot = get_cached_etf_pivot(cache_key)
    if pivot is None:
        return []

    dates = pivot.index.tolist()
    kospi_aligned = get_kospi_aligned_series(dates)
    pivot_arr = pivot.to_numpy(dtype=float)
    cols = list(pivot.columns)
    etf_norm = {}
    for c_idx, ticker in enumerate(cols):
        base_price = float(pivot_arr[0, c_idx])
        if base_price > 0:
            norm_arr = (pivot_arr[:, c_idx] / base_price) * 100.0
            etf_norm[ticker] = [sanitize_val(v, 100.0) for v in norm_arr.tolist()]
        else:
            etf_norm[ticker] = [100.0] * len(dates)

    # Pre-calculate NumPy arrays once for all 20 models (including 5MA/20MA & 1d MA slopes)
    ma5_df = pivot.rolling(5).mean()
    ma20_df = pivot.rolling(20).mean()
    precalc = {
        'pivot_arr': pivot_arr,
        'etf_norm': etf_norm,
        'r1_arr': (pivot.pct_change(1) * 100.0).to_numpy(dtype=float),
        'r5_arr': (pivot.pct_change(5) * 100.0).to_numpy(dtype=float),
        'r20_arr': (pivot.pct_change(20) * 100.0).to_numpy(dtype=float),
        'rstd_arr': ((pivot.pct_change() * 100.0).rolling(window=21).std()).to_numpy(dtype=float),
        'ma5_arr': ma5_df.to_numpy(dtype=float),
        'ma20_arr': ma20_df.to_numpy(dtype=float),
        's5_arr': _calc_ma_1d_slope_pct_matrix(ma5_df),
        's20_arr': _calc_ma_1d_slope_pct_matrix(ma20_df),
        'kospi': kospi_aligned,
    }

    models = []
    # ★ 총 20개 모델 구조:
    # - 핵심 5개 비중 = 기본 2:3:5(20/30/50%) + 기존 21개 모델 중 위험조정수익률(샤프지수) 최우수 상위 4개 비중
    # - 그룹 1 (Model 1~5): 순수 비중 그대로 (hold_mode='NONE')
    # - 그룹 2 (Model 6~10): 5일MA > 20일MA 정배열 유지 (hold_mode='MA5_GT_MA20')
    # - 그룹 3 (Model 11~15): 5일MA > 20일MA & 5일MA 기울기(+) 유지 (hold_mode='MA5_GT_MA20_SLOPE_POS')
    # - 그룹 4 (Model 16~20): 비중 최적화 역추세·횡보·방어형 5개 (hold_mode='MA5_GT_MA20_SLOPE_POS')
    core_weight_sets = [
        {"w1_pct": 20, "w5_pct": 30, "w20_pct": 50, "tag": "기본 2:3:5", "desc": "기준 기본 비중(당일 20% · 5일 30% · 20일 50%)", "is_base": True},
        {"w1_pct": 44, "w5_pct": 34, "w20_pct": 22, "tag": "샤프1위(M7)", "desc": "기존 21개 모델 중 위험조정수익률(샤프) 최상위 비중(44/34/22%)", "is_base": False},
        {"w1_pct": 45, "w5_pct": 35, "w20_pct": 20, "tag": "평균샤프1위(M6)", "desc": "기존 21개 모델 중 3조건 통합 평균샤프 1위 비중(45/35/20%)", "is_base": False},
        {"w1_pct": 43, "w5_pct": 33, "w20_pct": 24, "tag": "단기우수(M8)", "desc": "기존 21개 모델 중 순수·추세 양쪽 최상위 비중(43/33/24%)", "is_base": False},
        {"w1_pct": 38, "w5_pct": 28, "w20_pct": 34, "tag": "중기균형(M13)", "desc": "기존 21개 모델 중 중장기 균형 샤프 최우수 비중(38/28/34%)", "is_base": False},
    ]

    rule_groups = [
        {
            "group_order": 1,
            "strategy_type": "PURE",
            "hold_mode": "NONE",
            "short_prefix": "순수비중",
            "strategy_label": "순수 비중 그대로",
            "rule_desc": "이평선 홀딩 조건 없이 1·5·20일 비중 점수만으로 매일 최상위 교체",
        },
        {
            "group_order": 2,
            "strategy_type": "MA5_GT_MA20",
            "hold_mode": "MA5_GT_MA20",
            "short_prefix": "5MA>20MA",
            "strategy_label": "5일MA > 20일MA",
            "rule_desc": "보유 ETF가 5일MA > 20일MA 정배열 유지 시 강제 홀딩 (이탈 시 교체)",
        },
        {
            "group_order": 3,
            "strategy_type": "MA5_GT_MA20_SLOPE_POS",
            "hold_mode": "MA5_GT_MA20_SLOPE_POS",
            "short_prefix": "5MA>20MA·기울기+",
            "strategy_label": "5MA>20MA & 기울기+",
            "rule_desc": "보유 ETF가 5일MA > 20일MA 이고 5일MA 당일 기울기(+) 유지 시 강제 홀딩",
        },
    ]

    model_specs = []
    next_id = 1
    for grp in rule_groups:
        for wset in core_weight_sets:
            model_specs.append({
                "model_id": next_id,
                "model": f"Model {next_id} [{grp['short_prefix']} · {wset['tag']}]",
                "group_order": grp["group_order"],
                "strategy_type": grp["strategy_type"],
                "hold_mode": grp["hold_mode"],
                "strategy_label": grp["strategy_label"],
                "strategy_desc": f"{grp['rule_desc']} · {wset['desc']}",
                "weight_tag": wset["tag"],
                "is_base_weight": wset["is_base"],
                "w1_pct": wset["w1_pct"],
                "w5_pct": wset["w5_pct"],
                "w20_pct": wset["w20_pct"],
            })
            next_id += 1

    # 그룹 4 (Model 16~20): 기존 역추세·횡보·방어 5대 모델을 실데이터 샤프 최적화 비중으로 정예화
    defensive_opt_specs = [
        {
            "model_id": 16,
            "model": "Model 16 [최적역추세: 눌림목반등]",
            "group_order": 4,
            "strategy_type": "DEFENSIVE_OPT",
            "hold_mode": "MA5_GT_MA20_SLOPE_POS",
            "strategy_label": "역추세·최적(눌림목)",
            "strategy_desc": "20일 추세(+50%) 속 1일(-35%)·5일(-10%) 눌림목 저점매수 + 정배열·기울기(+) 홀딩 (저MDD 최적화)",
            "weight_tag": "눌림목최적",
            "is_base_weight": False,
            "w1_pct": -35,
            "w5_pct": -10,
            "w20_pct": 50,
        },
        {
            "model_id": 17,
            "model": "Model 17 [최적역추세: 과매도반전]",
            "group_order": 4,
            "strategy_type": "DEFENSIVE_OPT",
            "hold_mode": "MA5_GT_MA20_SLOPE_POS",
            "strategy_label": "역추세·최적(과매도)",
            "strategy_desc": "20일 추세(+40%) 기반 1일(-30%)·5일(-10%) 단기 과매도 되돌림 포착 + 정배열·기울기(+) 홀딩",
            "weight_tag": "과매도최적",
            "is_base_weight": False,
            "w1_pct": -30,
            "w5_pct": -10,
            "w20_pct": 40,
        },
        {
            "model_id": 18,
            "model": "Model 18 [최적횡보장: 박스권회귀]",
            "group_order": 4,
            "strategy_type": "DEFENSIVE_OPT",
            "hold_mode": "MA5_GT_MA20_SLOPE_POS",
            "strategy_label": "횡보·최적(박스권)",
            "strategy_desc": "20일 중립(0%) 박스권에서 5일 반등(+30%) 후 1일 조정(-50%) 진입 (순수·홀딩 모두 고샤프·초저MDD)",
            "weight_tag": "박스권최적",
            "is_base_weight": False,
            "w1_pct": -50,
            "w5_pct": 30,
            "w20_pct": 0,
        },
        {
            "model_id": 19,
            "model": "Model 19 [최적방어: 저변동성]",
            "group_order": 4,
            "strategy_type": "DEFENSIVE_OPT",
            "hold_mode": "MA5_GT_MA20_SLOPE_POS",
            "strategy_label": "방어·최적(저변동)",
            "strategy_desc": "1일 단기급등 배제(-20%) 및 5일(+15%)·20일(+60%) 안정적 우상향 자산 집중 + 정배열·기울기(+) 홀딩",
            "weight_tag": "저변동최적",
            "is_base_weight": False,
            "w1_pct": -20,
            "w5_pct": 15,
            "w20_pct": 60,
        },
        {
            "model_id": 20,
            "model": "Model 20 [최적하이브리드: 추세+역추세]",
            "group_order": 4,
            "strategy_type": "DEFENSIVE_OPT",
            "hold_mode": "MA5_GT_MA20_SLOPE_POS",
            "strategy_label": "하이브리드·최적",
            "strategy_desc": "20일 주도주(+60%)·5일(+30%) 상승추세를 추종하되 당일 조정(-35%)에 진입해 고점 추격 방지 (샤프 최상위)",
            "weight_tag": "하이브리드최적",
            "is_base_weight": False,
            "w1_pct": -35,
            "w5_pct": 30,
            "w20_pct": 60,
        },
    ]
    model_specs.extend(defensive_opt_specs)

    for spec in model_specs:
        w1_pct = spec["w1_pct"]
        w5_pct = spec["w5_pct"]
        w20_pct = spec["w20_pct"]
        
        w1 = w1_pct / 100.0
        w5 = w5_pct / 100.0
        w20 = w20_pct / 100.0
        
        sim_data = get_etf_simulation(
            criteria,
            top_n,
            w1,
            w5,
            w20,
            pivot=pivot,
            precalc=precalc,
            cash_threshold=cash_threshold,
            trend_hold_enabled=(spec["hold_mode"] != "NONE"),
            hold_mode=spec["hold_mode"],
        )
        
        if not sim_data or not sim_data.get('dates'):
            continue
            
        dates = sim_data['dates']
        strategy = sim_data['strategy']
        
        if len(dates) < 2:
            continue
            
        current_date = datetime.strptime(dates[-1], "%Y-%m-%d")
        
        def get_idx_for_months_back(months_back):
            target_date = (current_date - timedelta(days=months_back*30)).strftime("%Y-%m-%d")
            start_idx = 0
            for j, d in enumerate(dates):
                if d >= target_date:
                    start_idx = j
                    break
            if start_idx >= len(strategy):
                start_idx = len(strategy) - 1
            return start_idx

        def get_return(months_back):
            start_idx = get_idx_for_months_back(months_back)
            start_val = strategy[start_idx]
            end_val = strategy[-1]
            if start_val == 0: return 0
            return ((end_val / start_val) - 1) * 100

        def get_slice_metrics(idx_start, idx_end):
            sub = strategy[idx_start:idx_end + 1]
            if len(sub) < 2 or sub[0] <= 0:
                return {"ret": 0.0, "sharpe": 0.0, "mdd": 0.0}
            ret_val = ((sub[-1] / sub[0]) - 1.0) * 100.0
            s_ser = pd.Series(sub)
            d_rets = s_ser.pct_change().dropna()
            s_std = d_rets.std()
            s_mean = d_rets.mean()
            sh_val = float((s_mean / s_std) * (252 ** 0.5)) if (s_std and s_std > 0) else 0.0
            c_max = s_ser.cummax()
            dd = (s_ser - c_max) / c_max
            mdd_val = abs(float(dd.min())) * 100.0
            return {"ret": ret_val, "sharpe": sh_val, "mdd": mdd_val}

        idx_6m = get_idx_for_months_back(6)
        idx_3m = get_idx_for_months_back(3)
        idx_now = len(strategy) - 1

        p1_metrics = get_slice_metrics(idx_6m, idx_3m)     # 6개월 전 ~ 3개월 전 (전반기 3개월)
        p2_metrics = get_slice_metrics(idx_3m, idx_now)    # 3개월 전 ~ 현재 (후반기 3개월)

        ret_3m = get_return(3)
        ret_6m = get_return(6)
        ret_1y = get_return(12)
        
        total_ret = ((strategy[-1] / strategy[0]) - 1) * 100
        
        strategy_series = pd.Series(strategy)
        daily_rets = strategy_series.pct_change().dropna()
        std_dev = daily_rets.std()
        mean_ret = daily_rets.mean()
        if std_dev > 0:
            sharpe_ratio = (mean_ret / std_dev) * (252 ** 0.5)
        else:
            sharpe_ratio = 0
            
        cum_max = strategy_series.cummax()
        drawdown = (strategy_series - cum_max) / cum_max
        mdd = abs(drawdown.min()) * 100
        
        selected_etf = sim_data['selected_etf']
        trades_returns = []
        trade_count = 0
        entry_value = strategy[0]
        
        for j in range(1, len(selected_etf)):
            if selected_etf[j] != selected_etf[j-1]:
                trade_count += 1
                exit_value = strategy[j]
                if entry_value > 0 and "Waiting" not in selected_etf[j-1] and "CASH" not in selected_etf[j-1] and selected_etf[j-1] != "":
                    trade_ret = ((exit_value - entry_value) / entry_value) * 100
                    trades_returns.append(trade_ret)
                entry_value = exit_value
                
        if "Waiting" not in selected_etf[-1] and "CASH" not in selected_etf[-1] and selected_etf[-1] != "" and entry_value > 0:
            exit_value = strategy[-1]
            trade_ret = ((exit_value - entry_value) / entry_value) * 100
            trades_returns.append(trade_ret)
            
        wins = [r for r in trades_returns if r > 0]
        losses = [r for r in trades_returns if r <= 0]
        
        win_rate = (len(wins) / len(trades_returns)) * 100 if trades_returns else 0
        avg_win = sum(wins) / len(wins) if wins else 0
        avg_loss = sum(losses) / len(losses) if losses else 0

        fee_rate = 0.03
        net_ret = total_ret - (trade_count * fee_rate)
            
        def sanitize_float(val):
            if pd.isna(val) or val == float('inf') or val == float('-inf'):
                return 0.0
            return float(val)
            
        models.append({
            "model_id": spec["model_id"],
            "model": spec["model"],
            "group_order": spec.get("group_order", 1),
            "strategy_type": spec["strategy_type"],
            "hold_mode": spec["hold_mode"],
            "strategy_label": spec["strategy_label"],
            "strategy_desc": spec["strategy_desc"],
            "weight_tag": spec.get("weight_tag", ""),
            "is_base_weight": bool(spec.get("is_base_weight", False)),
            "weights": {"w1": w1_pct, "w5": w5_pct, "w20": w20_pct},
            "ret_6m_to_3m": sanitize_float(p1_metrics["ret"]),
            "sharpe_6m_to_3m": sanitize_float(p1_metrics["sharpe"]),
            "mdd_6m_to_3m": sanitize_float(p1_metrics["mdd"]),
            "ret_3m_to_now": sanitize_float(p2_metrics["ret"]),
            "sharpe_3m_to_now": sanitize_float(p2_metrics["sharpe"]),
            "mdd_3m_to_now": sanitize_float(p2_metrics["mdd"]),
            "ret_3m": sanitize_float(ret_3m),
            "ret_6m": sanitize_float(ret_6m),
            "ret_1y": sanitize_float(ret_1y),
            "total_ret": sanitize_float(total_ret),
            "net_ret": sanitize_float(net_ret),
            "trade_count": trade_count,
            "sharpe": sanitize_float(sharpe_ratio),
            "mdd": sanitize_float(mdd),
            "win_rate": sanitize_float(win_rate),
            "avg_win": sanitize_float(avg_win),
            "avg_loss": sanitize_float(avg_loss),
            "dates": dates,
            "strategy": [sanitize_float(s) for s in strategy],
            "kospi": [sanitize_float(k) for k in sim_data.get("kospi", [])],
            "selected_etf": selected_etf,
            "selected_etf_list": sim_data.get("selected_etf_list", [])
        })
        
    if len(_BULK_MODELS_CACHE) > 16:
        _BULK_MODELS_CACHE.clear()
    _BULK_MODELS_CACHE[bulk_cache_sig] = models
    return models


ACTIVE_MODEL_CONFIG_PATH = os.path.join(DATA_DIR, "etf_active_model.json")


def _parse_weights_str(weights_val) -> dict:
    """'w1/w5/w20' 문자열 또는 dict를 소수/퍼센트 가중치 딕셔너리로 변환합니다."""
    if isinstance(weights_val, dict):
        w1 = float(weights_val.get("w1", -0.35))
        w5 = float(weights_val.get("w5", 0.30))
        w20 = float(weights_val.get("w20", 0.60))
    else:
        s = str(weights_val or "").strip()
        parts = [p.strip().replace("%", "") for p in s.split("/") if p.strip()]
        if len(parts) == 3:
            w1, w5, w20 = float(parts[0]), float(parts[1]), float(parts[2])
        else:
            w1, w5, w20 = -35.0, 30.0, 60.0
    if abs(w1) > 1.0 or abs(w5) > 1.0 or abs(w20) > 1.0:
        w1_pct, w5_pct, w20_pct = round(w1, 2), round(w5, 2), round(w20, 2)
        w1_dec, w5_dec, w20_dec = round(w1 / 100.0, 4), round(w5 / 100.0, 4), round(w20 / 100.0, 4)
    else:
        w1_dec, w5_dec, w20_dec = round(w1, 4), round(w5, 4), round(w20, 4)
        w1_pct, w5_pct, w20_pct = round(w1 * 100.0, 2), round(w5 * 100.0, 2), round(w20 * 100.0, 2)
    return {
        "w1": w1_dec,
        "w5": w5_dec,
        "w20": w20_dec,
        "w1_pct": w1_pct,
        "w5_pct": w5_pct,
        "w20_pct": w20_pct,
    }


def _infer_hold_mode_from_model_name(model_name: str, fallback: str = "MA5_GT_MA20_SLOPE_POS") -> str:
    s = str(model_name or "")
    if "순수비중" in s or "NONE" in s.upper():
        return "NONE"
    if "5MA>20MA·기울기" in s or "기울기+" in s or "최적" in s or "역추세" in s or "횡보" in s or "하이브리드" in s or "방어" in s:
        return "MA5_GT_MA20_SLOPE_POS"
    if "5MA>20MA" in s:
        return "MA5_GT_MA20"
    return _normalize_hold_mode(fallback, True)


def get_active_etf_model() -> dict:
    """
    서버에 영구 저장된 현재 운용 ETF 전략 모델을 조회합니다.
    - etf_active_model.json이 없으면 DB model_swaps의 가장 최근 교체 저장 이력에서 자동 복원합니다.
    - 브라우저 새로고침·재접속·타 기기에서도 적용한 모델(예: Model 20)이 영구 유지됩니다.
    """
    import json

    os.makedirs(DATA_DIR, exist_ok=True)
    if os.path.exists(ACTIVE_MODEL_CONFIG_PATH):
        try:
            with open(ACTIVE_MODEL_CONFIG_PATH, "r", encoding="utf-8") as f:
                saved = json.load(f)
            if isinstance(saved, dict) and saved.get("weights"):
                w_norm = _parse_weights_str(saved.get("weights"))
                saved["weights"] = {"w1": w_norm["w1"], "w5": w_norm["w5"], "w20": w_norm["w20"]}
                saved["weights_pct"] = {"w1": w_norm["w1_pct"], "w5": w_norm["w5_pct"], "w20": w_norm["w20_pct"]}
                saved["hold_mode"] = _normalize_hold_mode(saved.get("hold_mode"), True)
                saved["criteria"] = saved.get("criteria") if saved.get("criteria") in ("sharpe", "momentum") else "sharpe"
                saved["top_n"] = max(1, min(3, int(saved.get("top_n") or 1)))
                saved["auto_switch_on_alert"] = bool(saved.get("auto_switch_on_alert", False))
                return saved
        except Exception as e:
            print(f"[ETF Active Model] Read error: {e}")

    # 파일이 없으면 model_swaps 최신 이력에서 복원 (기본값: Model 20 [-35/30/60])
    model_id = 20
    model_name = "Model 20 [최적하이브리드: 추세+역추세]"
    w_norm = _parse_weights_str({"w1": -0.35, "w5": 0.30, "w20": 0.60})
    hold_mode = "MA5_GT_MA20_SLOPE_POS"
    criteria = "sharpe"
    top_n = 1
    updated_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    try:
        hist = get_model_swap_history()
        if hist:
            latest = hist[0]
            to_m = str(latest.get("to_model") or "").strip()
            to_w = latest.get("to_weights")
            if to_m and to_w:
                model_name = to_m
                w_norm = _parse_weights_str(to_w)
                hold_mode = _infer_hold_mode_from_model_name(to_m, "MA5_GT_MA20_SLOPE_POS")
                criteria = latest.get("criteria") if latest.get("criteria") in ("sharpe", "momentum") else "sharpe"
                top_n = max(1, min(3, int(latest.get("top_n") or 1)))
                updated_at = str(latest.get("timestamp") or updated_at)
                # model_id 파싱 (예: "Model 20 [...]")
                import re
                m_num = re.search(r"Model\s+(\d+)", to_m)
                if m_num:
                    model_id = int(m_num.group(1))
    except Exception as e:
        print(f"[ETF Active Model] History restore notice: {e}")

    cfg = {
        "model_id": model_id,
        "model": model_name,
        "weights": {"w1": w_norm["w1"], "w5": w_norm["w5"], "w20": w_norm["w20"]},
        "weights_pct": {"w1": w_norm["w1_pct"], "w5": w_norm["w5_pct"], "w20": w_norm["w20_pct"]},
        "hold_mode": hold_mode,
        "criteria": criteria,
        "top_n": top_n,
        "auto_switch_on_alert": False,
        "updated_at": updated_at,
    }
    try:
        with open(ACTIVE_MODEL_CONFIG_PATH, "w", encoding="utf-8") as f:
            json.dump(cfg, f, ensure_ascii=False, indent=2)
    except Exception:
        pass
    return cfg


def set_active_etf_model(
    model_name: str,
    weights,
    hold_mode: str = None,
    model_id: int = None,
    criteria: str = None,
    top_n: int = None,
    auto_switch_on_alert: bool = None,
) -> dict:
    """
    선택된 운용 모델을 서버(etf_active_model.json) 및 KIS 자동매매 설정(kis_etf_us_config.json)에 동시 영구 저장합니다.
    """
    import json
    import re

    cur = get_active_etf_model()
    w_norm = _parse_weights_str(weights) if weights is not None else _parse_weights_str(cur.get("weights"))
    use_name = str(model_name or cur.get("model") or "Model 20 [최적하이브리드: 추세+역추세]").strip()
    if model_id is None:
        m_num = re.search(r"Model\s+(\d+)", use_name)
        use_id = int(m_num.group(1)) if m_num else int(cur.get("model_id") or 20)
    else:
        use_id = int(model_id)

    use_hold = _normalize_hold_mode(
        hold_mode if hold_mode is not None else _infer_hold_mode_from_model_name(use_name, cur.get("hold_mode", "MA5_GT_MA20_SLOPE_POS")),
        True,
    )
    use_criteria = criteria if criteria in ("sharpe", "momentum") else cur.get("criteria", "sharpe")
    use_top_n = max(1, min(3, int(top_n))) if top_n is not None else int(cur.get("top_n", 1))
    use_auto_switch = bool(cur.get("auto_switch_on_alert", False)) if auto_switch_on_alert is None else bool(auto_switch_on_alert)

    saved = {
        "model_id": use_id,
        "model": use_name,
        "weights": {"w1": w_norm["w1"], "w5": w_norm["w5"], "w20": w_norm["w20"]},
        "weights_pct": {"w1": w_norm["w1_pct"], "w5": w_norm["w5_pct"], "w20": w_norm["w20_pct"]},
        "hold_mode": use_hold,
        "criteria": use_criteria,
        "top_n": use_top_n,
        "auto_switch_on_alert": use_auto_switch,
        "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }
    os.makedirs(DATA_DIR, exist_ok=True)
    with open(ACTIVE_MODEL_CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(saved, f, ensure_ascii=False, indent=2)

    # KIS 자동매매 설정(admin)에도 즉시 동기화하여 전략 화면과 자동주문 시그널이 100% 일치하도록 보장
    try:
        from kis_etf_us_trader import update_kis_etf_us_config
        update_kis_etf_us_config(
            {
                "criteria": use_criteria,
                "top_n": use_top_n,
                "weights": saved["weights"],
                "hold_mode": use_hold,
                "active_model_id": use_id,
                "active_model_name": use_name,
            },
            user_id="admin",
        )
    except Exception as e:
        print(f"[ETF Active Model] KIS config sync notice: {e}")

    return saved


def evaluate_active_model_health(
    criteria: str = None,
    top_n: int = 1,
    cash_threshold: float = 10.0,
    allow_auto_switch: bool = False,
) -> dict:
    """
    현재 영구 적용 중인 ETF 모델의 실전 성과 건강도 및 교체 사유(Replacement Triggers)를 진단합니다.
    - 교체 사유 발생 시 경고 사유 목록(reasons)과 차기 최적 추천 모델(recommended_next_model)을 반환합니다.
    - allow_auto_switch=True이고 auto_switch_on_alert=True이면 자동으로 차기 최적 모델로 스위칭 및 이력 저장을 수행합니다.
    """
    active_cfg = get_active_etf_model()
    use_criteria = criteria if criteria in ("sharpe", "momentum") else active_cfg.get("criteria", "sharpe")
    use_top_n = max(1, min(3, int(top_n or active_cfg.get("top_n", 1))))

    models = run_bulk_simulation(criteria=use_criteria, top_n=use_top_n, cash_threshold=cash_threshold)
    now_kst_str = (datetime.utcnow() + timedelta(hours=9)).strftime("%Y-%m-%d %H:%M:%S KST")

    if not models:
        return {
            "active_model": active_cfg,
            "needs_swap": False,
            "severity": "OK",
            "reasons": [],
            "recommended_next_model": None,
            "auto_switched": False,
            "evaluated_at_kst": now_kst_str,
        }

    # 현재 저장된 활성 모델 정확 매칭 (model_id -> model명 -> weights+hold_mode)
    cur_id = int(active_cfg.get("model_id") or 0)
    cur_name = str(active_cfg.get("model") or "")
    cur_hold = _normalize_hold_mode(active_cfg.get("hold_mode"), True)
    cur_wp = active_cfg.get("weights_pct") or _parse_weights_str(active_cfg.get("weights"))
    cw1 = float(cur_wp.get("w1", cur_wp.get("w1_pct", -35)))
    cw5 = float(cur_wp.get("w5", cur_wp.get("w5_pct", 30)))
    cw20 = float(cur_wp.get("w20", cur_wp.get("w20_pct", 60)))

    cur_model_obj = next((m for m in models if int(m.get("model_id", 0)) == cur_id), None)
    if cur_model_obj is None:
        cur_model_obj = next((m for m in models if m.get("model") == cur_name), None)
    if cur_model_obj is None:
        cur_model_obj = next(
            (
                m for m in models
                if m.get("hold_mode") == cur_hold
                and abs(float(m["weights"]["w1"]) - cw1) <= 1.0
                and abs(float(m["weights"]["w5"]) - cw5) <= 1.0
                and abs(float(m["weights"]["w20"]) - cw20) <= 1.0
            ),
            None,
        )
    if cur_model_obj is None:
        cur_model_obj = models[-1]

    # 차기 후보 모델 종합 스코어링 (전체 샤프 45% + 최근3M 샤프 35% + 최근3M 수익률 안정성 20% - MDD 페널티)
    def _rank_score(m):
        sh_all = float(m.get("sharpe", 0.0))
        sh_3m = float(m.get("sharpe_3m_to_now", 0.0))
        ret_3m = float(m.get("ret_3m_to_now", m.get("ret_3m", 0.0)))
        mdd_all = float(m.get("mdd", 0.0))
        return (sh_all * 45.0) + (sh_3m * 25.0) + (ret_3m * 1.2) - (mdd_all * 0.8)

    ranked_all = sorted(models, key=_rank_score, reverse=True)
    candidates = [m for m in ranked_all if m.get("model_id") != cur_model_obj.get("model_id")]
    best_next = candidates[0] if candidates else None

    cur_ret_3m = float(cur_model_obj.get("ret_3m_to_now", cur_model_obj.get("ret_3m", 0.0)))
    cur_sh_all = float(cur_model_obj.get("sharpe", 0.0))
    cur_sh_3m = float(cur_model_obj.get("sharpe_3m_to_now", 0.0))
    cur_mdd = float(cur_model_obj.get("mdd", 0.0))
    cur_mdd_3m = float(cur_model_obj.get("mdd_3m_to_now", 0.0))
    # 현재 시점 고점 대비 진행 중 낙폭(Current Drawdown): 과거 2020년 코로나 낙폭이 영구 경보로 남지 않도록 실시간 낙폭 사용
    cur_dd_now = 0.0
    try:
        strat_arr = [float(x) for x in (cur_model_obj.get("strategy") or []) if x is not None]
        if strat_arr:
            pk = max(strat_arr)
            if pk > 0:
                cur_dd_now = max(0.0, ((pk - strat_arr[-1]) / pk) * 100.0)
    except Exception:
        cur_dd_now = 0.0

    reasons = []
    severity = "OK"

    # 명확한 모델 변경 3대 기준 (MODEL_SWAP_RULES):
    # - 원칙 ① 절대 리스크 붕괴 (CRITICAL): 최근 3M 수익률 <= -8.0% AND 최근 3M MDD >= 15.0% (또는 현재 고점대비 진행낙폭 >= 22.0%)
    # - 원칙 ② 압도적 우위 교체 (OUTPERFORM): 차기 후보가 (a) 3M 수익률 +10.0%p↑ 우위 AND (b) 전체 샤프 >= 현재 모델 샤프 AND (c) 최근 3M 샤프 >= 0.8
    # - 원칙 ③ 교체 쿨다운 보호: 최근 교체 후 20거래일(약 28일) 이내에는 CRITICAL 리스크 붕괴 외 재교체 보류
    rule1_triggered = (cur_ret_3m <= -8.0 and cur_mdd_3m >= 15.0) or (cur_dd_now >= 22.0)
    if rule1_triggered:
        reasons.append(
            f"[원칙① 절대 리스크 붕괴] 최근 3M 수익률 {cur_ret_3m:+.2f}% / 3M MDD -{cur_mdd_3m:.1f}% / 현재 고점대비 낙폭 -{cur_dd_now:.1f}% 한도 초과"
        )
        severity = "CRITICAL"

    rule2_triggered = False
    nxt_ret_3m = 0.0
    nxt_sh_all = 0.0
    nxt_sh_3m = 0.0
    if best_next is not None:
        nxt_ret_3m = float(best_next.get("ret_3m_to_now", best_next.get("ret_3m", 0.0)))
        nxt_sh_all = float(best_next.get("sharpe", 0.0))
        nxt_sh_3m = float(best_next.get("sharpe_3m_to_now", 0.0))
        if (nxt_ret_3m - cur_ret_3m) >= 10.0 and nxt_sh_all >= cur_sh_all and nxt_sh_3m >= 0.8:
            rule2_triggered = True
            reasons.append(
                f"[원칙② 압도적 우위 교체] 차기 후보({best_next['model']})가 최근 3M 수익률 +{nxt_ret_3m - cur_ret_3m:.1f}%p 우위, 전체 샤프({nxt_sh_all:.2f} ≥ {cur_sh_all:.2f}), 최근 3M 샤프({nxt_sh_3m:.2f} ≥ 0.80) 3조건 동시 충족"
            )
            if severity == "OK":
                severity = "WARNING"

    # 원칙 ③ 최근 교체 후 28일(약 20거래일) 쿨다운 체크
    cooldown_days_left = 0
    try:
        hist_sw = get_model_swap_history()
        if hist_sw:
            last_ts_str = str(hist_sw[0].get("timestamp") or "")[:10]
            if len(last_ts_str) == 10:
                last_dt = datetime.strptime(last_ts_str, "%Y-%m-%d").date()
                elapsed_days = (datetime.utcnow() + timedelta(hours=9)).date() - last_dt
                if elapsed_days.days < 28:
                    cooldown_days_left = 28 - elapsed_days.days
    except Exception:
        cooldown_days_left = 0

    cooldown_blocking = (cooldown_days_left > 0) and (severity != "CRITICAL")
    needs_swap = len(reasons) > 0 and best_next is not None and not cooldown_blocking
    auto_switched = False

    if needs_swap and allow_auto_switch and bool(active_cfg.get("auto_switch_on_alert", False)):
        try:
            from_w = f"{cur_model_obj['weights']['w1']}/{cur_model_obj['weights']['w5']}/{cur_model_obj['weights']['w20']}"
            to_w = f"{best_next['weights']['w1']}/{best_next['weights']['w5']}/{best_next['weights']['w20']}"
            save_model_swap(
                from_model=cur_model_obj["model"],
                from_weights=from_w,
                from_ret=cur_model_obj.get("total_ret", 0.0),
                from_sharpe=cur_model_obj.get("sharpe", 0.0),
                to_model=best_next["model"],
                to_weights=to_w,
                to_ret=best_next.get("total_ret", 0.0),
                to_sharpe=best_next.get("sharpe", 0.0),
                criteria=use_criteria,
                top_n=use_top_n,
                hold_mode=best_next.get("hold_mode", "MA5_GT_MA20_SLOPE_POS"),
                model_id=best_next.get("model_id"),
                swap_reason=" | ".join(reasons),
            )
            active_cfg = get_active_etf_model()
            auto_switched = True
            print(f"[ETF Auto-Model-Switch] 🔄 교체사유 발생으로 자동 스위칭 완료: {cur_model_obj['model']} -> {best_next['model']} ({'; '.join(reasons)})", flush=True)
        except Exception as sw_err:
            print(f"[ETF Auto-Model-Switch] Error: {sw_err}")

    swap_criteria_rules = [
        {
            "code": "RULE_1_CRITICAL_RISK",
            "title": "원칙 ① 절대 리스크 붕괴 (CRITICAL)",
            "condition": "최근 3M 수익률 ≤ -8.0% AND 최근 3M MDD ≥ 15.0% (또는 현재 고점대비 진행낙폭 ≥ 22.0%)",
            "current_status": f"현재 3M 수익 {cur_ret_3m:+.2f}% · 3M MDD -{cur_mdd_3m:.1f}% · 현재 고점대비 낙폭 -{cur_dd_now:.1f}% (역대 MDD -{cur_mdd:.1f}%)",
            "triggered": rule1_triggered,
        },
        {
            "code": "RULE_2_OUTPERFORM",
            "title": "원칙 ② 압도적 우위 교체 (OUTPERFORM)",
            "condition": "차기 후보가 (a) 3M 수익률 +10.0%p↑ 우위 AND (b) 전체 샤프 ≥ 현재 모델 샤프 AND (c) 최근 3M 샤프 ≥ +0.80 동시 충족",
            "current_status": (
                f"차기({best_next['model']}) 3M 격차 {nxt_ret_3m - cur_ret_3m:+.1f}%p · 전체샤프 {nxt_sh_all:.2f} vs {cur_sh_all:.2f} · 3M샤프 {nxt_sh_3m:.2f}"
                if best_next
                else "비교 후보 없음"
            ),
            "triggered": rule2_triggered,
        },
        {
            "code": "RULE_3_COOLDOWN",
            "title": "원칙 ③ 20거래일 쿨다운 & 임의교체 보호",
            "condition": "모델 변경 후 28일(20거래일) 이내 재교체 차단 (CRITICAL 제외) · 자동전환 OFF 시 경고만 표시하고 채택 모델 영구 유지",
            "current_status": (
                f"쿨다운 보호 중 ({cooldown_days_left}일 남음) · 자동전환 {'ON' if active_cfg.get('auto_switch_on_alert') else 'OFF(경고만)'}"
                if cooldown_days_left > 0
                else f"쿨다운 해제 · 자동전환 {'ON' if active_cfg.get('auto_switch_on_alert') else 'OFF(채택 모델 고정 보호)'}"
            ),
            "triggered": False,
        },
    ]

    def _slim_model(m):
        if not m:
            return None
        return {
            "model_id": m.get("model_id"),
            "model": m.get("model"),
            "strategy_type": m.get("strategy_type"),
            "strategy_label": m.get("strategy_label"),
            "hold_mode": m.get("hold_mode"),
            "weights": m.get("weights"),
            "total_ret": round(float(m.get("total_ret", 0.0)), 2),
            "ret_3m": round(float(m.get("ret_3m_to_now", m.get("ret_3m", 0.0))), 2),
            "ret_6m": round(float(m.get("ret_6m", 0.0)), 2),
            "sharpe": round(float(m.get("sharpe", 0.0)), 2),
            "sharpe_3m": round(float(m.get("sharpe_3m_to_now", 0.0)), 2),
            "mdd": round(float(m.get("mdd", 0.0)), 2),
            "mdd_3m": round(float(m.get("mdd_3m_to_now", 0.0)), 2),
            "trade_count": int(m.get("trade_count", 0)),
        }

    cur_rank = next((idx + 1 for idx, m in enumerate(ranked_all) if m.get("model_id") == cur_model_obj.get("model_id")), 1)

    return {
        "active_model": active_cfg,
        "active_metrics": _slim_model(cur_model_obj),
        "active_rank": cur_rank,
        "total_models": len(models),
        "needs_swap": needs_swap,
        "severity": severity,
        "reasons": reasons,
        "cooldown_days_left": cooldown_days_left,
        "swap_criteria_rules": swap_criteria_rules,
        "recommended_next_model": _slim_model(best_next),
        "auto_switched": auto_switched,
        "evaluated_at_kst": now_kst_str,
    }


def save_model_swap(from_model, from_weights, from_ret, from_sharpe, to_model, to_weights, to_ret, to_sharpe, criteria="sharpe", top_n=1, hold_mode=None, model_id=None, swap_reason=""):
    init_db()
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    ts = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    
    c.execute('''
        INSERT INTO model_swaps 
        (timestamp, from_model, from_weights, from_ret, from_sharpe, to_model, to_weights, to_ret, to_sharpe, criteria, top_n, swap_reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ''', (
        ts,
        from_model,
        str(from_weights),
        float(from_ret) if from_ret is not None else 0.0,
        float(from_sharpe) if from_sharpe is not None else 0.0,
        to_model,
        str(to_weights),
        float(to_ret) if to_ret is not None else 0.0,
        float(to_sharpe) if to_sharpe is not None else 0.0,
        criteria,
        int(top_n),
        str(swap_reason or "사용자 수동 채택/교체")
    ))
    conn.commit()
    conn.close()

    # 교체 저장 시 서버 영구 활성 모델 + KIS 설정까지 동시 업데이트
    active_saved = set_active_etf_model(
        model_name=to_model,
        weights=to_weights,
        hold_mode=hold_mode,
        model_id=model_id,
        criteria=criteria,
        top_n=top_n,
    )

    # 모델 교체 시 실제 매매원장(etf_us_kis_order_log)에도 교체 체결(또는 Holding 유지) 이력 자동 기록
    ledger_result = None
    try:
        from kis_etf_us_trader import record_model_swap_to_order_ledger
        ledger_result = record_model_swap_to_order_ledger(
            from_model=from_model,
            to_model=to_model,
            to_weights=to_weights,
            hold_mode=active_saved.get("hold_mode", "MA5_GT_MA20_SLOPE_POS"),
            criteria=criteria,
            top_n=top_n,
            user_id="admin",
        )
    except Exception as leg_err:
        print(f"[ETF Model Swap] Order ledger record notice: {leg_err}")

    return {"status": "success", "timestamp": ts, "active_model": active_saved, "ledger_result": ledger_result}


def get_model_swap_history():
    init_db()
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''
        SELECT id, timestamp, from_model, from_weights, from_ret, from_sharpe, to_model, to_weights, to_ret, to_sharpe, criteria, top_n, swap_reason
        FROM model_swaps ORDER BY id DESC LIMIT 50
    ''')
    rows = c.fetchall()
    conn.close()
    
    history = []
    for r in rows:
        history.append({
            "id": r[0],
            "timestamp": r[1],
            "from_model": r[2],
            "from_weights": r[3],
            "from_ret": r[4],
            "from_sharpe": r[5],
            "to_model": r[6],
            "to_weights": r[7],
            "to_ret": r[8],
            "to_sharpe": r[9],
            "criteria": r[10],
            "top_n": r[11],
            "swap_reason": r[12] if len(r) > 12 and r[12] else "",
        })
    return history


def _calc_equity_stats(equity_krw_series: List[float], initial_capital: float = 50_000_000.0) -> dict:
    """일별 원화 자산 곡선으로부터 최종자산, 누적수익률, CAGR, 샤프지수, MDD를 계산합니다."""
    if not equity_krw_series or len(equity_krw_series) < 2:
        return {
            "final_krw": int(round(initial_capital)),
            "pnl_krw": 0,
            "total_ret_pct": 0.0,
            "cagr_pct": 0.0,
            "sharpe": 0.0,
            "mdd_pct": 0.0,
        }
    arr = np.asarray(equity_krw_series, dtype=float)
    start_v = float(arr[0]) if arr[0] > 0 else initial_capital
    end_v = float(arr[-1])
    total_ret_pct = ((end_v / start_v) - 1.0) * 100.0
    years = max(0.05, (len(arr) - 1) / 252.0)
    cagr_pct = (((end_v / start_v) ** (1.0 / years)) - 1.0) * 100.0 if (end_v > 0 and start_v > 0) else 0.0

    daily_rets = np.diff(arr) / np.where(arr[:-1] > 0, arr[:-1], 1.0)
    std_d = float(np.std(daily_rets, ddof=1)) if len(daily_rets) > 1 else 0.0
    sharpe = (float(np.mean(daily_rets)) / std_d) * math.sqrt(252.0) if std_d > 1e-9 else 0.0

    running_max = np.maximum.accumulate(arr)
    dd = (running_max - arr) / np.where(running_max > 0, running_max, 1.0) * 100.0
    mdd_pct = float(np.max(dd)) if len(dd) > 0 else 0.0

    return {
        "final_krw": int(round(end_v)),
        "pnl_krw": int(round(end_v - initial_capital)),
        "total_ret_pct": round(total_ret_pct, 2),
        "cagr_pct": round(cagr_pct, 2),
        "sharpe": round(sharpe, 2),
        "mdd_pct": round(mdd_pct, 2),
    }


def get_etf_dual_track_record(
    start_date: str = "2020-01-02",
    initial_capital_krw: float = 50_000_000.0,
    criteria: str = None,
    top_n: int = 1,
    cash_threshold: float = 10.0,
    compare_model_id: int = None,
) -> dict:
    """
    2020-01-02 시작 · 기준 원금 5,000만 원으로 두 가지 트랙레코드를 동시에 산출·비교합니다.
    1) 채택/바뀐 단일 모델 단독 트랙레코드 (Adopted Model & Compare Model)
    2) 3대 모델 변경 기준 + 실제 DB model_swaps 이력을 날짜순으로 이어 붙인
       '실제 5,000만 원 변경 스토리 트랙레코드' (Actual Stitched Track Record)
    """
    import re

    active_cfg = get_active_etf_model()
    use_criteria = criteria if criteria in ("sharpe", "momentum") else active_cfg.get("criteria", "sharpe")
    use_top_n = max(1, min(3, int(top_n or active_cfg.get("top_n", 1))))
    init_cap = max(1_000_000.0, float(initial_capital_krw or 50_000_000.0))

    models = run_bulk_simulation(criteria=use_criteria, top_n=use_top_n, cash_threshold=cash_threshold)
    if not models:
        return {"success": False, "error": "시뮬레이션 모델 데이터가 없습니다."}

    # 날짜 축 기준 (start_date="2020-01-02" 이후 슬라이싱)
    full_dates = list(models[0].get("dates") or [])
    if not full_dates:
        return {"success": False, "error": "날짜 시계열이 비어 있습니다."}

    s_idx = 0
    for i, d_s in enumerate(full_dates):
        if str(d_s)[:10] >= start_date:
            s_idx = i
            break
    dates = full_dates[s_idx:]
    n_days = len(dates)
    if n_days < 5:
        return {"success": False, "error": "지정 시작일 이후 데이터가 부족합니다."}

    # 각 모델의 start_date 이후 일별 수익률(daily_ret) 행렬 사전 계산
    model_by_id: Dict[int, dict] = {}
    daily_ret_by_id: Dict[int, np.ndarray] = {}
    cum_idx_by_id: Dict[int, np.ndarray] = {}

    for m in models:
        mid = int(m.get("model_id") or 0)
        raw_strat = np.asarray(m.get("strategy") or [], dtype=float)
        if len(raw_strat) != len(full_dates):
            continue
        sub = raw_strat[s_idx:]
        base_v = float(sub[0]) if sub[0] > 0 else 100.0
        norm_sub = (sub / base_v) * 100.0
        d_ret = np.zeros(n_days, dtype=float)
        d_ret[1:] = (norm_sub[1:] / np.where(norm_sub[:-1] > 0, norm_sub[:-1], 1.0)) - 1.0
        model_by_id[mid] = m
        daily_ret_by_id[mid] = d_ret
        cum_idx_by_id[mid] = norm_sub

    # 현재 채택 모델(adopted_id) 및 비교/차기 모델(compare_id) 결정
    adopted_id = int(active_cfg.get("model_id") or 20)
    if adopted_id not in model_by_id:
        adopted_id = 20 if 20 in model_by_id else sorted(model_by_id.keys())[-1]

    health = evaluate_active_model_health(
        criteria=use_criteria,
        top_n=use_top_n,
        cash_threshold=cash_threshold,
        allow_auto_switch=False,
    )
    if compare_model_id and int(compare_model_id) in model_by_id and int(compare_model_id) != adopted_id:
        cmp_id = int(compare_model_id)
    elif health.get("recommended_next_model") and int(health["recommended_next_model"]["model_id"]) in model_by_id:
        cmp_id = int(health["recommended_next_model"]["model_id"])
    else:
        cmp_id = 18 if (18 in model_by_id and adopted_id != 18) else (20 if adopted_id != 20 else sorted(model_by_id.keys())[0])

    # 벤치마크 SPY 5,000만 원 추이 (etf_daily_prices DB에서 직접 조회 후 dates 정렬·ffill)
    spy_eq = np.full(n_days, init_cap, dtype=float)
    try:
        conn_spy = sqlite3.connect(DB_PATH)
        df_spy = pd.read_sql_query(
            "SELECT date, close FROM etf_daily_prices WHERE ticker = 'SPY' ORDER BY date ASC",
            conn_spy,
        )
        conn_spy.close()
        if not df_spy.empty:
            spy_map = {str(r["date"])[:10]: float(r["close"]) for _, r in df_spy.iterrows() if r["close"] and float(r["close"]) > 0}
            aligned_spy = []
            last_p = None
            for d_s in dates:
                p = spy_map.get(str(d_s)[:10])
                if p is not None and p > 0:
                    last_p = p
                aligned_spy.append(last_p)
            # 앞부분 None이 있으면 첫 유효값으로 채움
            first_valid = next((x for x in aligned_spy if x is not None and x > 0), None)
            if first_valid:
                spy_arr = np.asarray([x if (x is not None and x > 0) else first_valid for x in aligned_spy], dtype=float)
                spy_eq = (spy_arr / spy_arr[0]) * init_cap
    except Exception:
        pass

    # 트랙 A: 채택 단일 모델 단독 5,000만원
    adopted_eq = (cum_idx_by_id[adopted_id] / 100.0) * init_cap
    # 트랙 C: 비교/바뀐 단일 모델 단독 5,000만원
    compare_eq = (cum_idx_by_id[cmp_id] / 100.0) * init_cap

    # 실제 DB model_swaps 이력 매핑 (날짜 -> (to_model_id, reason))
    actual_swaps_by_date: Dict[str, Tuple[int, str]] = {}
    first_actual_swap_date: Optional[str] = None
    try:
        sw_hist = list(reversed(get_model_swap_history()))  # 오래된 순
        for sw in sw_hist:
            d_str = str(sw.get("timestamp") or "")[:10]
            if d_str < dates[0]:
                continue
            to_name = str(sw.get("to_model") or "")
            m_num = re.search(r"Model\s+(\d+)", to_name)
            to_mid = int(m_num.group(1)) if (m_num and int(m_num.group(1)) in model_by_id) else None
            if to_mid is None:
                continue
            # 거래일 매칭 (해당일 또는 직후 첫 거래일)
            match_dt = next((dt for dt in dates if dt >= d_str), dates[-1])
            reason_txt = str(sw.get("swap_reason") or "").strip() or f"실전 원장 교체 ({sw.get('from_model','')} → {to_name})"
            actual_swaps_by_date[match_dt] = (to_mid, reason_txt)
            if first_actual_swap_date is None or match_dt < first_actual_swap_date:
                first_actual_swap_date = match_dt
    except Exception:
        pass

    # 트랙 B: 2020-01-02 ~ 현재 실제 5,000만 원 변경 스토리 연결 트랙레코드 (Walk-Forward, 미래누수 없음)
    # 시작 모델: 채택 모델(Model 20)로 2020-01-02 출발 -> 20거래일마다 3대 변경 기준 점검 + 실제 DB model_swaps 날짜에는 실전 기록 그대로 승계!
    story_eq = np.zeros(n_days, dtype=float)
    story_eq[0] = init_cap
    cur_story_mid = adopted_id
    last_swap_idx = -999
    swap_events_by_idx: Dict[int, str] = {}
    story_segments: List[dict] = []

    def _close_and_record_segment(seg_start_i: int, seg_end_i: int, mid: int, src: str, reason: str):
        m_obj = model_by_id[mid]
        w = m_obj.get("weights") or {}
        st_krw = float(story_eq[seg_start_i])
        en_krw = float(story_eq[seg_end_i])
        seg_ret = ((en_krw / st_krw) - 1.0) * 100.0 if st_krw > 0 else 0.0
        cum_ret = ((en_krw / init_cap) - 1.0) * 100.0
        story_segments.append({
            "segment_no": len(story_segments) + 1,
            "start_date": dates[seg_start_i],
            "end_date": dates[seg_end_i],
            "trading_days": max(1, seg_end_i - seg_start_i),
            "model_id": mid,
            "model_name": m_obj["model"],
            "weights_label": f"{w.get('w1',0)}/{w.get('w5',0)}/{w.get('w20',0)} ({m_obj.get('hold_mode','')})",
            "source": src,
            "swap_reason": reason,
            "start_krw": int(round(st_krw)),
            "end_krw": int(round(en_krw)),
            "segment_ret_pct": round(seg_ret, 2),
            "cum_ret_pct": round(cum_ret, 2),
        })

    seg_start_idx = 0
    seg_source = "INITIAL"
    seg_reason = f"2020-01-02 초기 5,000만 원 운용 개시 ({model_by_id[cur_story_mid]['model']})"
    story_model_ids_by_day = [cur_story_mid] * n_days

    def _window_metrics(mid: int, end_i: int, win: int = 63) -> Tuple[float, float, float, float]:
        """end_i 시점까지의 과거 데이터만으로 최근 3M 수익률, 3M MDD, 3M 샤프, 누적 샤프 계산 (미래 누수 0%)"""
        arr = cum_idx_by_id[mid][: end_i + 1]
        if len(arr) < 25:
            return 0.0, 0.0, 0.0, 0.0
        sub_3m = arr[-min(len(arr), win):]
        ret_3m = ((sub_3m[-1] / sub_3m[0]) - 1.0) * 100.0 if sub_3m[0] > 0 else 0.0
        rmax = np.maximum.accumulate(sub_3m)
        mdd_3m = float(np.max((rmax - sub_3m) / np.where(rmax > 0, rmax, 1.0) * 100.0))
        dr3 = np.diff(sub_3m) / np.where(sub_3m[:-1] > 0, sub_3m[:-1], 1.0)
        sh_3m = (float(np.mean(dr3)) / float(np.std(dr3, ddof=1))) * math.sqrt(252.0) if (len(dr3) > 2 and np.std(dr3, ddof=1) > 1e-9) else 0.0
        dr_all = np.diff(arr) / np.where(arr[:-1] > 0, arr[:-1], 1.0)
        sh_all = (float(np.mean(dr_all)) / float(np.std(dr_all, ddof=1))) * math.sqrt(252.0) if (len(dr_all) > 5 and np.std(dr_all, ddof=1) > 1e-9) else 0.0
        return ret_3m, mdd_3m, sh_3m, sh_all

    for i in range(1, n_days):
        # 전일 확정 모델로 당일 수익률 복리 반영
        story_eq[i] = story_eq[i - 1] * (1.0 + float(daily_ret_by_id[cur_story_mid][i]))
        story_model_ids_by_day[i] = cur_story_mid
        dt_today = dates[i]

        # 1) 실제 DB model_swaps 기록이 있는 날이면 실전 변경 스토리를 최우선 반영
        if dt_today in actual_swaps_by_date:
            nxt_mid, act_reason = actual_swaps_by_date[dt_today]
            if nxt_mid != cur_story_mid:
                _close_and_record_segment(seg_start_idx, i, cur_story_mid, seg_source, seg_reason)
                swap_events_by_idx[i] = f"실전교체: M{cur_story_mid} → M{nxt_mid} ({act_reason})"
                cur_story_mid = nxt_mid
                last_swap_idx = i
                seg_start_idx = i
                seg_source = "ACTUAL_SWAP"
                seg_reason = act_reason
            continue

        # 2) 최초 실전 교체일 이전 구간: 매 20거래일(월간)마다 3대 변경 기준(원칙①②③)으로 자동 변경 스토리 평가
        in_historical_rule_zone = (first_actual_swap_date is None) or (dt_today < first_actual_swap_date)
        if in_historical_rule_zone and i >= 65 and (i % 20 == 0):
            cur_r3, cur_mdd3, cur_sh3, cur_sha = _window_metrics(cur_story_mid, i)
            # 최적 후보 탐색 (과거 시점 i까지의 샤프/최근3M 기준)
            best_cid = None
            best_score = -1e9
            best_stats = (0.0, 0.0, 0.0, 0.0)
            for cid in model_by_id.keys():
                if cid == cur_story_mid:
                    continue
                r3, m3, s3, sa = _window_metrics(cid, i)
                sc = sa * 45.0 + s3 * 25.0 + r3 * 1.2 - m3 * 0.8
                if sc > best_score:
                    best_score = sc
                    best_cid = cid
                    best_stats = (r3, m3, s3, sa)

            if best_cid is not None:
                nr3, nm3, ns3, nsa = best_stats
                is_crit = (cur_r3 <= -8.0 and cur_mdd3 >= 15.0)
                is_outperf = (nr3 - cur_r3 >= 10.0) and (nsa >= cur_sha) and (ns3 >= 0.8) and ((i - last_swap_idx) >= 20)
                if is_crit or is_outperf:
                    why = (
                        f"[원칙① 리스크 붕괴] 3M 수익 {cur_r3:+.1f}% · 3M MDD -{cur_mdd3:.1f}% → M{best_cid} 방어 전환"
                        if is_crit
                        else f"[원칙② 압도적 우위] M{best_cid} 3M +{nr3 - cur_r3:.1f}%p 우위 · 샤프 {nsa:.2f}≥{cur_sha:.2f}"
                    )
                    _close_and_record_segment(seg_start_idx, i, cur_story_mid, seg_source, seg_reason)
                    swap_events_by_idx[i] = f"기준교체: M{cur_story_mid} → M{best_cid} ({why})"
                    cur_story_mid = best_cid
                    last_swap_idx = i
                    seg_start_idx = i
                    seg_source = "RULE_SWAP"
                    seg_reason = why

    # 마지막 현재 구간 마감 기록
    _close_and_record_segment(seg_start_idx, n_days - 1, cur_story_mid, seg_source, seg_reason)

    # 차트 전송 최적화: 전체 일별 시계열 중 최대 420포인트(또는 교체일·시작/종료일 반드시 포함) 샘플링
    step = max(1, n_days // 360)
    keep_indices = sorted(set(list(range(0, n_days, step)) + [0, n_days - 1] + list(swap_events_by_idx.keys())))
    chart_series = []
    for idx in keep_indices:
        mid_day = story_model_ids_by_day[idx]
        chart_series.append({
            "date": dates[idx],
            "adopted_krw": int(round(adopted_eq[idx])),
            "adopted_ret_pct": round(((adopted_eq[idx] / init_cap) - 1.0) * 100.0, 2),
            "story_krw": int(round(story_eq[idx])),
            "story_ret_pct": round(((story_eq[idx] / init_cap) - 1.0) * 100.0, 2),
            "compare_krw": int(round(compare_eq[idx])),
            "compare_ret_pct": round(((compare_eq[idx] / init_cap) - 1.0) * 100.0, 2),
            "spy_krw": int(round(spy_eq[idx])),
            "spy_ret_pct": round(((spy_eq[idx] / init_cap) - 1.0) * 100.0, 2),
            "story_model_id": mid_day,
            "story_model_name": model_by_id[mid_day]["model"],
            "is_swap_day": idx in swap_events_by_idx,
            "swap_note": swap_events_by_idx.get(idx, ""),
        })

    return {
        "success": True,
        "start_date": dates[0],
        "end_date": dates[-1],
        "trading_days": n_days,
        "initial_capital_krw": int(round(init_cap)),
        "adopted_model": {
            "model_id": adopted_id,
            "model": model_by_id[adopted_id]["model"],
            "weights": model_by_id[adopted_id]["weights"],
            "hold_mode": model_by_id[adopted_id].get("hold_mode"),
            **_calc_equity_stats(adopted_eq.tolist(), init_cap),
        },
        "compare_model": {
            "model_id": cmp_id,
            "model": model_by_id[cmp_id]["model"],
            "weights": model_by_id[cmp_id]["weights"],
            "hold_mode": model_by_id[cmp_id].get("hold_mode"),
            **_calc_equity_stats(compare_eq.tolist(), init_cap),
        },
        "actual_story": {
            "current_model_id": cur_story_mid,
            "current_model": model_by_id[cur_story_mid]["model"],
            "swap_count": max(0, len(story_segments) - 1),
            **_calc_equity_stats(story_eq.tolist(), init_cap),
        },
        "spy_benchmark": _calc_equity_stats(spy_eq.tolist(), init_cap),
        "swap_criteria_rules": health.get("swap_criteria_rules") or [],
        "story_segments": story_segments,
        "chart_series": chart_series,
    }


