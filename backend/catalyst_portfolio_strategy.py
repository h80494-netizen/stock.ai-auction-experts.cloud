"""
실시간 뉴스·리포트 모멘텀 TOP × 5/20MA 갭-홀드(Gap-Hold) & 파격 교체(Breakout-Swap) 운용전략 엔진
=============================================================================================
- 잦은 매매를 방지하기 위해 보유 종목이 5일 MA > 20일 MA 갭(+1.0% 이상)과 5일선 상승 기울기를
  유지하는 동안에는 뉴스 점수가 일시 소강되더라도 강제 홀드(HOLD)합니다.
- 5/20MA 갭 이탈(EXIT_TREND_BREAK), 긴급 악재/손절(EMERGENCY_EXIT), 또는 압도적 점수로
  급부상한 파격 주도주 출현 시(BREAKOUT_SWAP, 1일 최대 1종목)에만 정교하게 종목을 대체하고
  매매 원장(ledger)에 영속 기록합니다.
"""

import concurrent.futures
import json
import os
import re
import threading
import time
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

import requests

import database as db
from catalyst_momentum_engine import (
    _fetch_naver_bulk_realtime_quotes,
    get_catalyst_radar,
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
os.makedirs(DATA_DIR, exist_ok=True)
STATE_FILE = os.path.join(DATA_DIR, "catalyst_portfolio_state.json")

_LOCK = threading.Lock()
_MA_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}  # ticker -> (ts, ma_dict)
_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
    "Referer": "https://finance.naver.com/",
}

DEFAULT_CONFIG: Dict[str, Any] = {
    "max_slots": 5,                 # 최대 동시 보유 종목 수 (동일비중 20%)
    "capital_krw": 50_000_000,      # 기준 운용 원금 (5,000만원)
    "min_momentum_entry": 70.0,     # 신규 편입 최소 모멘텀 지수
    "require_positive_roe": True,   # 흑자 기업(ROE > 0%) 안전망
    "min_trading_value_eok": 30.0,  # 최소 일 거래대금 (억원)
    "max_entry_day_gain_pct": 15.0, # 당일 과열 급등(+15%↑) 추격매수 금지
    "max_entry_disparity_20": 122.0,# 20일 이격도 과열(+122%↑) 편입 보류
    "hold_gap_pct": 1.0,            # 5/20MA 갭-홀드 안전 기준 (+1.0% 이상)
    "exit_gap_pct": 0.5,            # 5/20MA 갭 이탈 청산 기준 (+0.5% 미만)
    "min_hold_days": 3,             # 최소 보유 거래일 (잦은 교체 방지)
    "breakout_min_score": 88.0,     # 파격 급부상 신규 후보 최소 모멘텀
    "breakout_score_gap": 22.0,     # 신규 후보 - 보유 종목 최소 점수 격차
    "breakout_weak_hold_cap": 68.0, # 기존 보유 모멘텀이 이 미만(또는 갭 축소)일 때 교체 허용
    "max_daily_swaps": 1,           # 하루 최대 파격 교체 종목 수
    "emergency_momentum_cut": 42.0, # 긴급 악재 청산 모멘텀 임계값
    "hard_stop_pct": -7.0,          # 매수가 대비 하드 손절 (%)
    "trailing_stop_pct": -9.0,      # 보유 중 최고가 대비 트레일링 스탑 (%)
    "cooldown_days": 5,             # 손절/이탈 종목 재진입 금지 기간 (일)
}


def _now_kst() -> datetime:
    return datetime.utcnow() + timedelta(hours=9)


def _today_kst() -> str:
    return _now_kst().strftime("%Y-%m-%d")


def _now_kst_str() -> str:
    return _now_kst().strftime("%Y-%m-%d %H:%M:%S KST")


def _load_state() -> Dict[str, Any]:
    with _LOCK:
        if os.path.exists(STATE_FILE):
            try:
                with open(STATE_FILE, "r", encoding="utf-8") as f:
                    st = json.load(f)
                if isinstance(st, dict):
                    cfg = {**DEFAULT_CONFIG, **(st.get("config") or {})}
                    st["config"] = cfg
                    st.setdefault("positions", [])
                    st.setdefault("ledger", [])
                    st.setdefault("cooldowns", {})
                    st.setdefault("momentum_prev_map", {})
                    st.setdefault("last_swap_date", "")
                    st.setdefault("daily_swaps_count", 0)
                    return st
            except Exception:
                pass
        return {
            "config": dict(DEFAULT_CONFIG),
            "positions": [],
            "ledger": [],
            "cooldowns": {},
            "momentum_prev_map": {},
            "last_swap_date": "",
            "daily_swaps_count": 0,
            "created_at_kst": _now_kst_str(),
            "updated_at_kst": _now_kst_str(),
        }


def _save_state(st: Dict[str, Any]) -> None:
    st["updated_at_kst"] = _now_kst_str()
    with _LOCK:
        tmp = STATE_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(st, f, ensure_ascii=False, indent=2)
        os.replace(tmp, STATE_FILE)


def _business_days_between(start_date_str: str, end_date_str: str) -> int:
    try:
        d1 = datetime.strptime(start_date_str[:10], "%Y-%m-%d").date()
        d2 = datetime.strptime(end_date_str[:10], "%Y-%m-%d").date()
        if d2 <= d1:
            return 0
        days = 0
        cur = d1 + timedelta(days=1)
        while cur <= d2:
            if cur.weekday() < 5:
                days += 1
            cur += timedelta(days=1)
        return days
    except Exception:
        return 0


def _fetch_stock_ma_metrics_single(ticker: str, live_quote: Optional[Dict[str, float]] = None) -> Optional[Dict[str, Any]]:
    """
    네이버 공식 일봉 API(fchart)로 최근 45거래일 일봉을 조회하고,
    실시간 현재가를 마지막 봉에 반영하여 5일 MA, 20일 MA, 갭(%), 5일선 기울기, 이격도를 산출합니다.
    """
    clean_tk = str(ticker or "").replace("KRX:", "").strip()
    if not (clean_tk.isdigit() and len(clean_tk) == 6):
        return None

    now_ts = time.time()
    cached = _MA_CACHE.get(clean_tk)
    bars: Optional[List[Tuple[str, float, float]]] = None  # (date, close, volume)
    if cached and (now_ts - cached[0]) < 300.0:
        bars = cached[1].get("bars")

    if bars is None:
        try:
            url = f"https://fchart.stock.naver.com/sise.nhn?symbol={clean_tk}&timeframe=day&count=45&requestType=0"
            r = requests.get(url, headers=_HEADERS, timeout=5)
            if r.status_code == 200:
                parsed: List[Tuple[str, float, float]] = []
                for m in re.finditer(r'data="(\d{8})\|([^|]+)\|([^|]+)\|([^|]+)\|([^|]+)\|([^"]+)"', r.text):
                    dt_s = m.group(1)
                    close_v = float(m.group(5) or 0.0)
                    vol_v = float(m.group(6) or 0.0)
                    if close_v > 0:
                        parsed.append((f"{dt_s[:4]}-{dt_s[4:6]}-{dt_s[6:8]}", close_v, vol_v))
                if len(parsed) >= 21:
                    bars = parsed
                    _MA_CACHE[clean_tk] = (now_ts, {"bars": bars})
        except Exception:
            bars = None

    if not bars or len(bars) < 21:
        return None

    closes = [b[1] for b in bars]
    vols = [b[2] for b in bars]
    today_str = _today_kst()
    last_bar_date = bars[-1][0]

    # 실시간 시세가 있으면 당일 종가로 실시간 반영
    live_price = float(live_quote["price"]) if (live_quote and live_quote.get("price", 0) > 0) else closes[-1]
    live_chg_pct = float(live_quote["change_pct"]) if (live_quote is not None and live_quote.get("change_pct") is not None) else None

    if last_bar_date == today_str:
        closes[-1] = live_price
    elif live_quote and live_quote.get("price", 0) > 0 and _now_kst().weekday() < 5 and _now_kst().hour >= 9:
        closes.append(live_price)
        vols.append(vols[-1])

    if len(closes) < 22:
        return None

    ma5_now = sum(closes[-5:]) / 5.0
    ma5_prev = sum(closes[-6:-1]) / 5.0
    ma5_prev2 = sum(closes[-7:-2]) / 5.0 if len(closes) >= 7 else ma5_prev
    ma20_now = sum(closes[-20:]) / 20.0
    ma20_prev = sum(closes[-21:-1]) / 20.0

    if ma20_now <= 0 or ma20_prev <= 0:
        return None

    ma_gap_pct = ((ma5_now - ma20_now) / ma20_now) * 100.0
    prev_ma_gap_pct = ((ma5_prev - ma20_prev) / ma20_prev) * 100.0
    ma5_slope_pct = ((ma5_now - ma5_prev) / ma5_prev) * 100.0 if ma5_prev > 0 else 0.0
    prev_ma5_slope_pct = ((ma5_prev - ma5_prev2) / ma5_prev2) * 100.0 if ma5_prev2 > 0 else 0.0
    disparity_20 = (live_price / ma20_now) * 100.0

    if live_chg_pct is None and len(closes) >= 2 and closes[-2] > 0:
        live_chg_pct = ((closes[-1] - closes[-2]) / closes[-2]) * 100.0

    # 최근 5일 평균 일거래대금 (억원)
    recent_tv_list = [(closes[-k] * vols[-k]) / 1e8 for k in range(1, min(6, len(closes)))]
    avg_tv_eok = sum(recent_tv_list) / max(1, len(recent_tv_list))

    return {
        "ticker": clean_tk,
        "price": int(round(live_price)),
        "change_pct": round(float(live_chg_pct or 0.0), 2),
        "ma5": round(ma5_now, 1),
        "ma20": round(ma20_now, 1),
        "ma_gap_pct": round(ma_gap_pct, 2),
        "prev_ma_gap_pct": round(prev_ma_gap_pct, 2),
        "ma_gap_delta": round(ma_gap_pct - prev_ma_gap_pct, 2),
        "ma5_slope_pct": round(ma5_slope_pct, 2),
        "prev_ma5_slope_pct": round(prev_ma5_slope_pct, 2),
        "neg_slope_2days": bool(ma5_slope_pct < 0 and prev_ma5_slope_pct < 0),
        "disparity_20": round(disparity_20, 1),
        "avg_trading_value_eok": round(avg_tv_eok, 1),
        "is_golden_aligned": bool(ma5_now > ma20_now),
    }


def _fetch_ma_metrics_batch(tickers: List[str]) -> Dict[str, Dict[str, Any]]:
    clean_tks = [str(t or "").replace("KRX:", "").strip() for t in tickers]
    clean_tks = [t for t in dict.fromkeys(clean_tks) if t.isdigit() and len(t) == 6]
    if not clean_tks:
        return {}
    live_q = _fetch_naver_bulk_realtime_quotes(clean_tks)
    out: Dict[str, Dict[str, Any]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        futs = {ex.submit(_fetch_stock_ma_metrics_single, tk, live_q.get(tk)): tk for tk in clean_tks}
        for f in concurrent.futures.as_completed(futs):
            tk = futs[f]
            try:
                res = f.result()
                if res:
                    out[tk] = res
            except Exception:
                pass
    return out


def _load_screener_fundamentals_map(tickers: List[str]) -> Dict[str, Dict[str, Any]]:
    if not tickers:
        return {}
    out: Dict[str, Dict[str, Any]] = {}
    try:
        conn = db.get_db_connection()
        c = conn.cursor()
        ph = ",".join("?" for _ in tickers)
        rows = c.execute(
            f"""
            SELECT ticker, name, market, sector, sub_sector, price, market_cap_eok,
                   roe, pbr, div_yield, foreign_intensity_20d_pct,
                   news_momentum_score, catalyst_themes, catalyst_summary
            FROM tetris_roe_pbr_screener
            WHERE ticker IN ({ph})
            """,
            tickers,
        ).fetchall()
        conn.close()
        for r in rows:
            d = dict(r)
            out[str(d["ticker"]).strip()] = d
    except Exception:
        pass
    return out


def _clean_expired_cooldowns(cooldowns: Dict[str, str], today_str: str) -> Dict[str, str]:
    return {tk: until_dt for tk, until_dt in (cooldowns or {}).items() if str(until_dt) >= today_str}


def evaluate_catalyst_portfolio(force_refresh_radar: bool = False) -> Dict[str, Any]:
    """
    현재 보유 포트폴리오(최대 5종목)와 실시간 뉴스·리포트 모멘텀 TOP 후보군에 대해
    5일/20일 이평 갭-홀드 및 파격 급부상 교체 시그널을 실시간 진단합니다.
    """
    st = _load_state()
    cfg = st["config"]
    today_str = _today_kst()
    st["cooldowns"] = _clean_expired_cooldowns(st.get("cooldowns") or {}, today_str)

    radar = get_catalyst_radar(force_refresh=force_refresh_radar, max_age_sec=900)
    mom_index = radar.get("stock_momentum_index") or {}
    top_bullish = radar.get("top_bullish_stocks") or []

    positions = st.get("positions") or []
    held_tickers = [str(p["ticker"]) for p in positions]
    candidate_raw_tickers = [str(s["ticker"]) for s in top_bullish[:25] if str(s["ticker"]) not in held_tickers]

    all_tks = list(dict.fromkeys(held_tickers + candidate_raw_tickers))
    ma_map = _fetch_ma_metrics_batch(all_tks)
    fund_map = _load_screener_fundamentals_map(all_tks)
    target_quant_map = db.get_target_quant_metrics_map()

    prev_mom_map = st.get("momentum_prev_map") or {}

    # 1. 신규 진입 / 파격 급부상 후보군 평가
    evaluated_candidates: List[Dict[str, Any]] = []
    for s in top_bullish[:25]:
        tk = str(s["ticker"])
        if tk in held_tickers:
            continue
        ma = ma_map.get(tk)
        if not ma:
            continue
        fn = fund_map.get(tk) or {}
        base_score = float(s.get("score") or (mom_index.get(tk) or {}).get("score") or 50.0)
        tq = target_quant_map.get(tk)
        has_tq = bool(tq and tq.get("has_target_quant"))
        tq_adj = float(tq.get("momentum_adj") or 0.0) if has_tq else 0.0
        score = max(0.0, min(100.0, round(base_score + tq_adj, 1)))
        prev_score = float(prev_mom_map.get(tk, 50.0))
        score_jump = round(score - prev_score, 1)
        roe = round(float(fn.get("roe") or s.get("roe") or 0.0), 1)
        pbr = round(float(fn.get("pbr") or s.get("pbr") or 0.0), 2)
        in_cooldown = tk in st["cooldowns"]

        reasons_list = (mom_index.get(tk) or {}).get("reasons") or []
        has_confirmed_dart_or_rep = any(
            (r.get("source_type") == "DART" and float(r.get("points") or 0) > 0)
            or (r.get("source_type") == "REPORT" and float(r.get("points") or 0) > 0)
            for r in reasons_list
        ) or bool(has_tq and tq and (tq.get("revision_ratio_30d") or 0) >= 40.0)

        # 진입 4대 안전망 필터 체크
        fail_reasons: List[str] = []
        if in_cooldown:
            fail_reasons.append(f"재진입 쿨다운(~{st['cooldowns'][tk]})")
        if score < float(cfg["min_momentum_entry"]):
            fail_reasons.append(f"모멘텀<{cfg['min_momentum_entry']:.0f}")
        if cfg.get("require_positive_roe") and roe <= 0:
            fail_reasons.append(f"적자(ROE {roe:.1f}%)")
        if not ma["is_golden_aligned"]:
            fail_reasons.append("5MA≤20MA 역배열")
        if ma["ma5_slope_pct"] <= 0:
            fail_reasons.append("5MA 기울기 음수")
        if ma["change_pct"] >= float(cfg["max_entry_day_gain_pct"]):
            fail_reasons.append(f"당일 과열(+{ma['change_pct']:.1f}%)")
        if ma["disparity_20"] > float(cfg["max_entry_disparity_20"]):
            fail_reasons.append(f"이격 과열({ma['disparity_20']:.0f}%)")
        if ma["avg_trading_value_eok"] < float(cfg["min_trading_value_eok"]):
            fail_reasons.append(f"유동성 부족({ma['avg_trading_value_eok']:.0f}억)")

        entry_eligible = len(fail_reasons) == 0
        # 파격 급부상 조건: 목표가 퀀트 보정 포함 모멘텀 ≥ 88점 AND 진입적격 AND (확정 DART/리포트·목표가상향 동반 OR 모멘텀 급등 ≥ +18점)
        is_breakout_star = bool(
            entry_eligible
            and score >= float(cfg["breakout_min_score"])
            and (has_confirmed_dart_or_rep or score_jump >= 18.0 or score >= 92.0)
        )

        evaluated_candidates.append({
            "ticker": tk,
            "name": s.get("name") or fn.get("name") or tk,
            "sector": fn.get("sub_sector") or fn.get("sector") or s.get("sector") or "",
            "themes": s.get("themes") or [],
            "summary": s.get("summary") or "",
            "base_momentum_score": round(base_score, 1),
            "target_quant_adj": round(tq_adj, 1),
            "momentum_score": round(score, 1),
            "has_target_quant": has_tq,
            "target_ma5": float(tq["target_ma5"]) if tq else 0.0,
            "target_revision_ratio_30d": tq.get("revision_ratio_30d") if tq else None,
            "target_rev_up": int(tq.get("rev_up_count") or 0) if tq else 0,
            "target_rev_down": int(tq.get("rev_down_count") or 0) if tq else 0,
            "target_rev_window_days": int(tq.get("rev_window_days") or 30) if tq else 30,
            "target_dispersion_spread_pct": tq.get("dispersion_spread_pct") if tq else None,
            "target_dispersion_ratio": tq.get("dispersion_ratio") if tq else None,
            "target_dispersion_stage": tq.get("dispersion_stage") if tq else "NONE",
            "target_quant_note": tq.get("quant_note") if tq else "",
            "prev_momentum_score": round(prev_score, 1),
            "score_jump": score_jump,
            "has_confirmed_catalyst": has_confirmed_dart_or_rep,
            "roe": roe,
            "pbr": pbr,
            "price": ma["price"],
            "change_pct": ma["change_pct"],
            "ma5": ma["ma5"],
            "ma20": ma["ma20"],
            "ma_gap_pct": ma["ma_gap_pct"],
            "ma5_slope_pct": ma["ma5_slope_pct"],
            "disparity_20": ma["disparity_20"],
            "avg_trading_value_eok": ma["avg_trading_value_eok"],
            "entry_eligible": entry_eligible,
            "is_breakout_star": is_breakout_star,
            "fail_reasons": fail_reasons,
        })

    # 진입 적격 + 파격 급부상 우선 정렬
    evaluated_candidates.sort(
        key=lambda x: (
            1 if x["is_breakout_star"] else 0,
            1 if x["entry_eligible"] else 0,
            x["momentum_score"],
            x["ma_gap_pct"],
        ),
        reverse=True,
    )

    eligible_pool = [c for c in evaluated_candidates if c["entry_eligible"]]
    breakout_stars = [c for c in evaluated_candidates if c["is_breakout_star"]]

    # 2. 현재 보유 포트폴리오 5/20MA 갭-홀드 진단
    evaluated_positions: List[Dict[str, Any]] = []
    state_dirty = False
    total_eval_krw = 0.0
    total_cost_krw = 0.0

    for pos in positions:
        tk = str(pos["ticker"])
        ma = ma_map.get(tk)
        fn = fund_map.get(tk) or {}
        mm = mom_index.get(tk) or {}

        entry_p = float(pos.get("entry_price") or 0.0)
        qty = int(pos.get("qty") or 0)
        cur_p = float(ma["price"]) if ma else float(fn.get("price") or entry_p)
        chg_pct = float(ma["change_pct"]) if ma else 0.0

        # 보유 중 최고가 및 최대 5/20MA 갭 추적
        peak_p = max(float(pos.get("peak_price") or entry_p), cur_p)
        ma_gap = float(ma["ma_gap_pct"]) if ma else 0.0
        prev_ma_gap = float(ma["prev_ma_gap_pct"]) if ma else ma_gap
        ma_gap_delta = float(ma["ma_gap_delta"]) if ma else 0.0
        ma5_slope = float(ma["ma5_slope_pct"]) if ma else 0.0
        peak_gap = max(float(pos.get("peak_ma_gap") or ma_gap), ma_gap)

        if peak_p > float(pos.get("peak_price") or 0.0) or peak_gap > float(pos.get("peak_ma_gap") or -999.0):
            pos["peak_price"] = round(peak_p, 1)
            pos["peak_ma_gap"] = round(peak_gap, 2)
            state_dirty = True

        pnl_pct = round(((cur_p - entry_p) / entry_p) * 100.0, 2) if entry_p > 0 else 0.0
        pnl_krw = round((cur_p - entry_p) * qty, 0)
        peak_dd_pct = round(((cur_p - peak_p) / peak_p) * 100.0, 2) if peak_p > 0 else 0.0
        holding_days = _business_days_between(str(pos.get("entry_date") or today_str), today_str)

        base_cur_mom = round(float(mm.get("score") if mm else 50.0), 1)
        tq_pos = target_quant_map.get(tk)
        has_tq_pos = bool(tq_pos and tq_pos.get("has_target_quant"))
        tq_adj_pos = float(tq_pos.get("momentum_adj") or 0.0) if has_tq_pos else 0.0
        cur_mom = max(0.0, min(100.0, round(base_cur_mom + tq_adj_pos, 1)))
        cur_summary = str(mm.get("summary") or pos.get("entry_reason") or "추세 보유 중")

        # 시그널 판정 (우선순위: 긴급악재/손절 -> 추세이탈 -> 파격교체 후보 -> 갭축소 주의 -> 5/20MA 갭 홀드)
        signal_code = "HOLD"
        signal_label = "🛡️ HOLD (5/20MA 갭 유지)"
        signal_reason = f"5/20MA 갭 {ma_gap:+.2f}% · 5일선 기울기 {ma5_slope:+.2f}% 유지 중 (잦은 매매 방지)"

        if cur_mom <= float(cfg["emergency_momentum_cut"]):
            signal_code = "EMERGENCY_EXIT"
            signal_label = "🚨 긴급 악재 청산"
            signal_reason = f"모멘텀 지수 {cur_mom:.1f}점 (≤{cfg['emergency_momentum_cut']:.0f}점 악재 급락): {cur_summary[:40]}"
        elif pnl_pct <= float(cfg["hard_stop_pct"]):
            signal_code = "EMERGENCY_EXIT"
            signal_label = "🚨 하드 손절 청산"
            signal_reason = f"매수가 대비 {pnl_pct:+.2f}% (손절선 {cfg['hard_stop_pct']}% 이탈)"
        elif peak_dd_pct <= float(cfg["trailing_stop_pct"]) and pnl_pct < 3.0:
            signal_code = "EMERGENCY_EXIT"
            signal_label = "🚨 트레일링 손절"
            signal_reason = f"보유 최고가({int(peak_p):,}원) 대비 {peak_dd_pct:+.2f}% 이탈"
        elif ma and (not ma["is_golden_aligned"] or ma_gap < float(cfg["exit_gap_pct"])):
            signal_code = "EXIT_TREND_BREAK"
            signal_label = "📉 5/20MA 이탈 청산"
            signal_reason = f"5/20MA 갭 {ma_gap:+.2f}% < 이탈 기준 +{cfg['exit_gap_pct']:.1f}% (추세 종료)"
        elif ma and ma["neg_slope_2days"] and peak_gap >= 2.0 and ma_gap <= peak_gap * 0.60:
            signal_code = "EXIT_TREND_BREAK"
            signal_label = "📉 2일 연속 꺾임·갭 축소"
            signal_reason = f"5일선 2거래일 연속 하락 & 최대 갭({peak_gap:+.1f}%) 대비 40%↑ 축소({ma_gap:+.2f}%)"
        elif ma and (ma_gap < float(cfg["hold_gap_pct"]) or ma5_slope < 0):
            signal_code = "WATCH_GAP_SHRINK"
            signal_label = "⚠️ 갭 축소·기울기 주의"
            signal_reason = f"아직 정배열({ma_gap:+.2f}%) 유지 중이나 5일 기울기({ma5_slope:+.2f}%) 둔화 관찰"

        eval_val = cur_p * qty
        cost_val = entry_p * qty
        total_eval_krw += eval_val
        total_cost_krw += cost_val

        evaluated_positions.append({
            "ticker": tk,
            "name": pos.get("name") or fn.get("name") or tk,
            "sector": fn.get("sub_sector") or fn.get("sector") or pos.get("sector") or "",
            "entry_date": pos.get("entry_date"),
            "holding_days": holding_days,
            "entry_price": int(round(entry_p)),
            "price": int(round(cur_p)),
            "change_pct": chg_pct,
            "qty": qty,
            "eval_krw": int(round(eval_val)),
            "pnl_krw": int(round(pnl_krw)),
            "pnl_pct": pnl_pct,
            "peak_price": int(round(peak_p)),
            "peak_dd_pct": peak_dd_pct,
            "ma5": ma["ma5"] if ma else 0.0,
            "ma20": ma["ma20"] if ma else 0.0,
            "ma_gap_pct": ma_gap,
            "prev_ma_gap_pct": prev_ma_gap,
            "ma_gap_delta": ma_gap_delta,
            "peak_ma_gap": round(peak_gap, 2),
            "ma5_slope_pct": ma5_slope,
            "entry_momentum": round(float(pos.get("entry_momentum") or 75.0), 1),
            "base_momentum_score": base_cur_mom,
            "target_quant_adj": round(tq_adj_pos, 1),
            "momentum_score": cur_mom,
            "has_target_quant": has_tq_pos,
            "target_ma5": float(tq_pos["target_ma5"]) if tq_pos else 0.0,
            "target_revision_ratio_30d": tq_pos.get("revision_ratio_30d") if tq_pos else None,
            "target_rev_up": int(tq_pos.get("rev_up_count") or 0) if tq_pos else 0,
            "target_rev_down": int(tq_pos.get("rev_down_count") or 0) if tq_pos else 0,
            "target_rev_window_days": int(tq_pos.get("rev_window_days") or 30) if tq_pos else 30,
            "target_dispersion_spread_pct": tq_pos.get("dispersion_spread_pct") if tq_pos else None,
            "target_dispersion_ratio": tq_pos.get("dispersion_ratio") if tq_pos else None,
            "target_dispersion_stage": tq_pos.get("dispersion_stage") if tq_pos else "NONE",
            "target_quant_note": tq_pos.get("quant_note") if tq_pos else "",
            "themes": mm.get("themes") or pos.get("themes") or [],
            "summary": cur_summary,
            "signal_code": signal_code,
            "signal_label": signal_label,
            "signal_reason": signal_reason,
        })

    # 3. 오늘의 권고 액션 생성 (이탈 청산 -> 파격 급부상 1:1 교체 -> 빈 슬롯 신규 편입)
    recommended_actions: List[Dict[str, Any]] = []
    used_buy_tickers = set()

    # 3-A) 긴급/이탈 청산 대상
    exiting_tickers = set()
    for ep in evaluated_positions:
        if ep["signal_code"] in ("EMERGENCY_EXIT", "EXIT_TREND_BREAK"):
            exiting_tickers.add(ep["ticker"])
            rep_cand = next((c for c in eligible_pool if c["ticker"] not in used_buy_tickers), None)
            if rep_cand:
                used_buy_tickers.add(rep_cand["ticker"])
                recommended_actions.append({
                    "action_type": "REPLACE_EXIT",
                    "sell_ticker": ep["ticker"],
                    "sell_name": ep["name"],
                    "buy_ticker": rep_cand["ticker"],
                    "buy_name": rep_cand["name"],
                    "buy_price": rep_cand["price"],
                    "buy_momentum": rep_cand["momentum_score"],
                    "reason": f"{ep['signal_label']} ({ep['signal_reason']}) → 신규 주도주 {rep_cand['name']}(모멘텀 {rep_cand['momentum_score']}·갭 {rep_cand['ma_gap_pct']:+.1f}%) 대체",
                })
            else:
                recommended_actions.append({
                    "action_type": "SELL_TO_CASH",
                    "sell_ticker": ep["ticker"],
                    "sell_name": ep["name"],
                    "reason": f"{ep['signal_label']} ({ep['signal_reason']}) → 적합 신규 후보 없어 현금화 대기",
                })

    # 3-B) 파격 급부상 1:1 교체 (하루 최대 max_daily_swaps=1종목, 기존 보유 종목의 갭 확대 중이면 교체 금지!)
    swaps_done_today = int(st.get("daily_swaps_count") or 0) if st.get("last_swap_date") == today_str else 0
    remaining_swaps = max(0, int(cfg.get("max_daily_swaps", 1)) - swaps_done_today)

    if remaining_swaps > 0 and breakout_stars and evaluated_positions:
        # 교체 검토 대상 보유 종목: 청산 예정 제외 + 최소 보유일(3일) 경과 + (MA 갭 축소 중 OR 모멘텀 < 68점)
        weak_holdings = [
            ep for ep in evaluated_positions
            if ep["ticker"] not in exiting_tickers
            and ep["holding_days"] >= int(cfg["min_hold_days"])
            and (ep["ma_gap_delta"] < 0 or ep["momentum_score"] < float(cfg["breakout_weak_hold_cap"]))
        ]
        weak_holdings.sort(key=lambda x: (x["momentum_score"], x["ma_gap_delta"], x["ma_gap_pct"]))

        for star in breakout_stars:
            if remaining_swaps <= 0 or not weak_holdings:
                break
            if star["ticker"] in used_buy_tickers:
                continue
            target_weak = weak_holdings[0]
            gap_score = round(star["momentum_score"] - target_weak["momentum_score"], 1)
            if gap_score >= float(cfg["breakout_score_gap"]):
                target_weak["signal_code"] = "SWAP_CANDIDATE"
                target_weak["signal_label"] = f"🔄 파격 교체 제안 ({star['name']})"
                target_weak["signal_reason"] = (
                    f"보유 {target_weak['holding_days']}일 경과·둔화(모멘텀 {target_weak['momentum_score']} / 갭변화 {target_weak['ma_gap_delta']:+.2f}%p) vs "
                    f"파격 급부상 {star['name']}({star['momentum_score']}점, 격차 +{gap_score}점)"
                )
                used_buy_tickers.add(star["ticker"])
                weak_holdings.pop(0)
                remaining_swaps -= 1
                recommended_actions.append({
                    "action_type": "BREAKOUT_SWAP",
                    "sell_ticker": target_weak["ticker"],
                    "sell_name": target_weak["name"],
                    "buy_ticker": star["ticker"],
                    "buy_name": star["name"],
                    "buy_price": star["price"],
                    "buy_momentum": star["momentum_score"],
                    "score_diff": gap_score,
                    "reason": target_weak["signal_reason"],
                })

    # 3-C) 빈 슬롯이 있고 적격 신규 후보가 있으면 신규 편입 권고
    surviving_slots = len(evaluated_positions) - len(exiting_tickers) + sum(
        1 for a in recommended_actions if a["action_type"] == "REPLACE_EXIT"
    )
    open_slots = max(0, int(cfg["max_slots"]) - surviving_slots)
    if open_slots > 0:
        for cand in eligible_pool:
            if open_slots <= 0:
                break
            if cand["ticker"] in used_buy_tickers:
                continue
            used_buy_tickers.add(cand["ticker"])
            open_slots -= 1
            recommended_actions.append({
                "action_type": "BUY_NEW",
                "buy_ticker": cand["ticker"],
                "buy_name": cand["name"],
                "buy_price": cand["price"],
                "buy_momentum": cand["momentum_score"],
                "reason": f"빈 슬롯 편입: 모멘텀 {cand['momentum_score']}점 · 5/20MA 갭 {cand['ma_gap_pct']:+.2f}% · 5일선 기울기 {cand['ma5_slope_pct']:+.2f}%",
            })

    # 당일 모멘텀 스냅샷 갱신(최초 기록 없는 종목만 보강, 하루 단위 기준 유지)
    if state_dirty:
        _save_state(st)

    capital_krw = float(cfg["capital_krw"])
    realized_pnl_krw = sum(float(lg.get("pnl_krw") or 0.0) for lg in (st.get("ledger") or []))
    cash_krw = max(0.0, capital_krw + realized_pnl_krw - total_cost_krw)
    total_asset_krw = cash_krw + total_eval_krw
    total_return_pct = round(((total_asset_krw - capital_krw) / capital_krw) * 100.0, 2) if capital_krw > 0 else 0.0
    unrealized_pnl_krw = total_eval_krw - total_cost_krw

    return {
        "success": True,
        "updated_at_kst": _now_kst_str(),
        "radar_updated_at_kst": radar.get("updated_at_kst", ""),
        "config": cfg,
        "summary": {
            "capital_krw": int(round(capital_krw)),
            "total_asset_krw": int(round(total_asset_krw)),
            "stock_eval_krw": int(round(total_eval_krw)),
            "cash_krw": int(round(cash_krw)),
            "cash_ratio_pct": round((cash_krw / max(1.0, total_asset_krw)) * 100.0, 1),
            "unrealized_pnl_krw": int(round(unrealized_pnl_krw)),
            "realized_pnl_krw": int(round(realized_pnl_krw)),
            "total_pnl_krw": int(round(total_asset_krw - capital_krw)),
            "total_return_pct": total_return_pct,
            "active_slots": len(evaluated_positions),
            "max_slots": int(cfg["max_slots"]),
            "hold_count": sum(1 for p in evaluated_positions if p["signal_code"] in ("HOLD", "WATCH_GAP_SHRINK")),
            "exit_count": sum(1 for p in evaluated_positions if p["signal_code"] in ("EXIT_TREND_BREAK", "EMERGENCY_EXIT")),
            "swap_count": sum(1 for p in evaluated_positions if p["signal_code"] == "SWAP_CANDIDATE"),
            "recommended_action_count": len(recommended_actions),
            "cooldown_count": len(st["cooldowns"]),
        },
        "positions": evaluated_positions,
        "candidates": evaluated_candidates[:15],
        "recommended_actions": recommended_actions,
        "cooldowns": st["cooldowns"],
        "ledger": list(reversed((st.get("ledger") or [])[-60:])),
    }


def _make_position_obj(cand: Dict[str, Any], slot_budget: float, today_str: str, reason: str) -> Dict[str, Any]:
    price = max(1.0, float(cand["price"]))
    qty = max(1, int(slot_budget // price))
    return {
        "ticker": cand["ticker"],
        "name": cand["name"],
        "sector": cand.get("sector", ""),
        "themes": cand.get("themes", []),
        "entry_date": today_str,
        "entry_price": int(round(price)),
        "qty": qty,
        "peak_price": int(round(price)),
        "peak_ma_gap": round(float(cand.get("ma_gap_pct") or 0.0), 2),
        "entry_momentum": round(float(cand.get("momentum_score") or 70.0), 1),
        "entry_reason": reason,
    }


def execute_catalyst_portfolio_action(
    mode: str = "AUTO_RECOMMENDED",
    sell_ticker: Optional[str] = None,
    buy_ticker: Optional[str] = None,
    custom_reason: str = "",
) -> Dict[str, Any]:
    """
    포트폴리오 운용 액션을 실행하고 매매 원장(ledger)에 영속 기록합니다.
    - mode="INIT_TOP5": 현재 모멘텀 TOP × 5/20MA 정배열 적격 종목 상위 N개로 초기 포트폴리오 구성
    - mode="AUTO_RECOMMENDED": 오늘의 권고 시그널(이탈 청산 · 파격 교체 · 빈 슬롯 편입) 일괄 실행
    - mode="MANUAL_SELL": 지정 보유 종목 1건 수동 청산
    - mode="MANUAL_BUY": 지정 후보 종목 1건 수동 편입 (빈 슬롯 있을 때)
    - mode="MANUAL_SWAP": 지정 보유 종목 매도 + 지정 후보 종목 1:1 교체
    - mode="RESET": 보유 포지션·원장·쿨다운 깔끔하게 초기화
    """
    mode_u = str(mode or "AUTO_RECOMMENDED").upper().strip()
    today_str = _today_kst()
    now_str = _now_kst_str()

    if mode_u == "RESET":
        st = _load_state()
        st["positions"] = []
        st["ledger"] = []
        st["cooldowns"] = {}
        st["last_swap_date"] = ""
        st["daily_swaps_count"] = 0
        _save_state(st)
        res = evaluate_catalyst_portfolio(force_refresh_radar=False)
        res["execution_message"] = "✅ 모멘텀 포트폴리오 및 매매 원장을 초기화했습니다."
        return res

    diag = evaluate_catalyst_portfolio(force_refresh_radar=False)
    st = _load_state()
    cfg = st["config"]
    positions = st["positions"]
    ledger = st["ledger"]
    cooldowns = _clean_expired_cooldowns(st.get("cooldowns") or {}, today_str)

    cand_by_tk = {c["ticker"]: c for c in diag["candidates"]}
    eval_pos_by_tk = {p["ticker"]: p for p in diag["positions"]}
    slot_budget = float(cfg["capital_krw"]) / max(1, int(cfg["max_slots"]))
    executed_logs: List[str] = []

    def _sell_pos(tk: str, action_tag: str, reason: str, apply_cooldown: bool = True) -> bool:
        idx = next((i for i, p in enumerate(positions) if p["ticker"] == tk), -1)
        if idx < 0:
            return False
        p = positions.pop(idx)
        ep = eval_pos_by_tk.get(tk) or {}
        sell_p = float(ep.get("price") or p.get("entry_price") or 0)
        entry_p = float(p.get("entry_price") or sell_p)
        qty = int(p.get("qty") or 0)
        pnl_krw = round((sell_p - entry_p) * qty, 0)
        pnl_pct = round(((sell_p - entry_p) / entry_p) * 100.0, 2) if entry_p > 0 else 0.0
        ledger.append({
            "timestamp": now_str,
            "date": today_str,
            "action": action_tag,
            "ticker": tk,
            "name": p.get("name") or tk,
            "price": int(round(sell_p)),
            "qty": qty,
            "amount_krw": int(round(sell_p * qty)),
            "pnl_krw": int(round(pnl_krw)),
            "pnl_pct": pnl_pct,
            "momentum_score": ep.get("momentum_score", 50.0),
            "ma_gap_pct": ep.get("ma_gap_pct", 0.0),
            "reason": reason,
        })
        if apply_cooldown:
            until_dt = (_now_kst() + timedelta(days=int(cfg.get("cooldown_days", 5)))).strftime("%Y-%m-%d")
            cooldowns[tk] = until_dt
        executed_logs.append(f"매도({action_tag}) {p.get('name')} {qty}주 @ {int(sell_p):,}원 ({pnl_pct:+.2f}%)")
        return True

    def _buy_cand(tk: str, action_tag: str, reason: str) -> bool:
        if any(p["ticker"] == tk for p in positions):
            return False
        cand = cand_by_tk.get(tk)
        if not cand or float(cand.get("price") or 0) <= 0:
            return False
        pos_obj = _make_position_obj(cand, slot_budget, today_str, reason)
        positions.append(pos_obj)
        ledger.append({
            "timestamp": now_str,
            "date": today_str,
            "action": action_tag,
            "ticker": tk,
            "name": cand["name"],
            "price": pos_obj["entry_price"],
            "qty": pos_obj["qty"],
            "amount_krw": int(round(pos_obj["entry_price"] * pos_obj["qty"])),
            "pnl_krw": 0,
            "pnl_pct": 0.0,
            "momentum_score": cand["momentum_score"],
            "ma_gap_pct": cand["ma_gap_pct"],
            "reason": reason,
        })
        executed_logs.append(f"매수({action_tag}) {cand['name']} {pos_obj['qty']}주 @ {pos_obj['entry_price']:,}원 (모멘텀 {cand['momentum_score']})")
        return True

    if mode_u == "INIT_TOP5":
        eligible = [c for c in diag["candidates"] if c["entry_eligible"]]
        open_n = max(0, int(cfg["max_slots"]) - len(positions))
        for cand in eligible[:open_n]:
            _buy_cand(
                cand["ticker"],
                "BUY_INIT",
                f"초기 TOP5 편입 (모멘텀 {cand['momentum_score']}점 · 5/20MA 갭 {cand['ma_gap_pct']:+.2f}%)",
            )
    elif mode_u == "AUTO_RECOMMENDED":
        for act in diag["recommended_actions"]:
            at = act["action_type"]
            if at == "SELL_TO_CASH":
                _sell_pos(act["sell_ticker"], "EXIT_SELL", act["reason"], apply_cooldown=True)
            elif at == "REPLACE_EXIT":
                if _sell_pos(act["sell_ticker"], "EXIT_SELL", act["reason"], apply_cooldown=True):
                    _buy_cand(act["buy_ticker"], "REPLACE_BUY", act["reason"])
            elif at == "BREAKOUT_SWAP":
                if _sell_pos(act["sell_ticker"], "SWAP_OUT", act["reason"], apply_cooldown=False):
                    _buy_cand(act["buy_ticker"], "SWAP_IN", act["reason"])
                    if st.get("last_swap_date") == today_str:
                        st["daily_swaps_count"] = int(st.get("daily_swaps_count") or 0) + 1
                    else:
                        st["last_swap_date"] = today_str
                        st["daily_swaps_count"] = 1
            elif at == "BUY_NEW":
                _buy_cand(act["buy_ticker"], "BUY_NEW", act["reason"])
    elif mode_u == "MANUAL_SELL" and sell_ticker:
        _sell_pos(sell_ticker, "MANUAL_SELL", custom_reason or "사용자 수동 청산", apply_cooldown=True)
    elif mode_u == "MANUAL_BUY" and buy_ticker:
        if len(positions) < int(cfg["max_slots"]):
            _buy_cand(buy_ticker, "MANUAL_BUY", custom_reason or "사용자 수동 편입")
    elif mode_u == "MANUAL_SWAP" and sell_ticker and buy_ticker:
        if _sell_pos(sell_ticker, "MANUAL_SWAP_OUT", custom_reason or f"사용자 수동 교체 → {buy_ticker}", apply_cooldown=False):
            _buy_cand(buy_ticker, "MANUAL_SWAP_IN", custom_reason or f"사용자 수동 교체 ← {sell_ticker}")

    # 현재 시점 모멘텀 스냅샷 저장 (다음날 급등폭 계산용)
    radar_idx = (get_catalyst_radar(force_refresh=False).get("stock_momentum_index") or {})
    st["momentum_prev_map"] = {tk: float(v.get("score") or 50.0) for tk, v in radar_idx.items()}
    st["positions"] = positions
    st["ledger"] = ledger[-300:]
    st["cooldowns"] = cooldowns
    _save_state(st)

    refreshed = evaluate_catalyst_portfolio(force_refresh_radar=False)
    refreshed["execution_logs"] = executed_logs
    refreshed["execution_message"] = (
        f"✅ {len(executed_logs)}건 실행 완료: " + " / ".join(executed_logs[:4])
        if executed_logs
        else "ℹ️ 실행할 신규/이탈/교체 시그널이 없습니다 (전 종목 HOLD 유지)."
    )
    return refreshed


def update_catalyst_portfolio_config(new_cfg: Dict[str, Any]) -> Dict[str, Any]:
    st = _load_state()
    cfg = dict(st["config"])
    int_keys = {"max_slots", "capital_krw", "min_hold_days", "max_daily_swaps", "cooldown_days"}
    float_keys = {
        "min_momentum_entry", "min_trading_value_eok", "max_entry_day_gain_pct",
        "max_entry_disparity_20", "hold_gap_pct", "exit_gap_pct",
        "breakout_min_score", "breakout_score_gap", "breakout_weak_hold_cap",
        "emergency_momentum_cut", "hard_stop_pct", "trailing_stop_pct",
    }
    for k, v in (new_cfg or {}).items():
        if k in int_keys:
            try:
                cfg[k] = int(round(float(v)))
            except Exception:
                pass
        elif k in float_keys:
            try:
                cfg[k] = round(float(v), 2)
            except Exception:
                pass
        elif k == "require_positive_roe":
            cfg[k] = bool(v)
    cfg["max_slots"] = max(1, min(10, int(cfg["max_slots"])))
    cfg["capital_krw"] = max(1_000_000, int(cfg["capital_krw"]))
    st["config"] = cfg
    _save_state(st)
    res = evaluate_catalyst_portfolio(force_refresh_radar=False)
    res["execution_message"] = "✅ 5/20MA 갭-홀드 전략 파라미터가 저장되었습니다."
    return res
