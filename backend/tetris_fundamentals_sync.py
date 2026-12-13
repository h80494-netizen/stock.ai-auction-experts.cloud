#!/usr/bin/env python3
"""
전종목(2,500+개) 실시간 주가, 시가총액(억원), 최신 확정 4분기(TTM) 재무비율
(현재/전분기 ROE, ΔROE, PBR, PER, BPS, EPS, 배당수익률, ROE/PBR 가성비)
일괄 수집 및 tetris_roe_pbr_screener DB 동기화 모듈.

- 1단계 (약 2~3초): 네이버 금융 KOSPI/KOSDAQ 시가총액 전종목 API로 실시간 현재가 & 시가총액 일괄 수집
- 2단계 (약 25~35초): 네이버 금융 /integration + /finance/quarter 병렬 수집 (20 workers)
  * isConsensus == 'N' 확정 실적 분기 중 최신(cur_q: 예 2026.09) vs 직전(prev_q: 예 2026.06) 사용
  * 실시간 현재가 ÷ 최신 BPS/EPS 기준 PBR·PER 정밀 산출
- 3단계: 최신 시가총액(market_cap_eok) 기준으로 기존 20일·5일 누적 외국인 순매수 강도(%) 및 가속도(%p) 자동 재계산
"""
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import requests

from database import get_db_connection

_FUND_SYNC_LOCK = threading.Lock()
_FUND_SYNC_STATE: Dict[str, Any] = {
    "running": False,
    "phase": "idle",
    "progress": 0,
    "total": 0,
    "updated_count": 0,
    "failed_count": 0,
    "last_started_at": None,
    "last_finished_at": None,
    "elapsed_sec": 0.0,
    "last_error": None,
}

KST = timezone(timedelta(hours=9))


def _now_kst() -> str:
    return datetime.now(KST).strftime("%Y-%m-%d %H:%M:%S")


def ensure_tetris_fundamentals_columns():
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("PRAGMA table_info(tetris_roe_pbr_screener)")
    existing = {row[1] for row in c.fetchall()}
    for col_name, col_def in [
        ("fundamentals_updated_at", "TEXT DEFAULT ''"),
        ("target_price", "REAL DEFAULT 0"),
        ("target_upside_pct", "REAL DEFAULT 0"),
        ("target_price_source", "TEXT DEFAULT ''"),
        ("price_change_20d_pct", "REAL DEFAULT 0"),
        ("dps", "REAL DEFAULT 0"),
        ("payout_ratio", "REAL DEFAULT 0"),
    ]:
        if col_name not in existing:
            try:
                c.execute(f"ALTER TABLE tetris_roe_pbr_screener ADD COLUMN {col_name} {col_def}")
            except Exception:
                pass
    conn.commit()
    conn.close()


def _parse_num(raw: Any) -> Optional[float]:
    if raw is None:
        return None
    s = str(raw).replace(",", "").replace("배", "").replace("원", "").replace("%", "").replace("+", "").strip()
    if not s or s in ("-", "N/A", "nan", "None"):
        return None
    try:
        v = float(s)
        if not math.isfinite(v):
            return None
        return v
    except Exception:
        return None


def _parse_market_value_eok(raw: Any) -> Optional[float]:
    """'1,119조 5,624억' 또는 '11,172,238' 형태를 억원(float)으로 변환."""
    if raw is None:
        return None
    s = str(raw).replace(",", "").strip()
    if not s or s == "-":
        return None
    if "조" in s:
        parts = s.split("조")
        jo = _parse_num(parts[0]) or 0.0
        eok_str = parts[1].replace("억", "").strip() if len(parts) > 1 else ""
        eok = _parse_num(eok_str) or 0.0
        val = jo * 10000.0 + eok
        return val if val > 0 else None
    s_clean = s.replace("억", "").strip()
    v = _parse_num(s_clean)
    return v if (v is not None and v > 0) else None


def _fetch_all_live_market_values() -> Dict[str, Dict[str, Any]]:
    """네이버 금융 KOSPI/KOSDAQ 전종목 실시간 현재가 & 시가총액(억원) 일괄 수집."""
    out: Dict[str, Dict[str, Any]] = {}
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    }
    sess = requests.Session()
    sess.headers.update(headers)

    for mkt in ("KOSPI", "KOSDAQ"):
        page = 1
        while page <= 35:
            url = f"https://m.stock.naver.com/api/stocks/marketValue/{mkt}?page={page}&pageSize=100"
            try:
                resp = sess.get(url, timeout=8.0)
                if resp.status_code != 200:
                    break
                data = resp.json()
                stocks = data.get("stocks") or []
                if not stocks:
                    break
                for st in stocks:
                    cd = str(st.get("itemCode") or "").strip().zfill(6)
                    if not cd or not cd.isdigit():
                        continue
                    px = _parse_num(st.get("closePrice"))
                    mcap = _parse_market_value_eok(st.get("marketValue"))
                    fluct = _parse_num(st.get("fluctuationsRatio"))
                    if px and px > 0:
                        out[cd] = {
                            "price": float(px),
                            "market_cap_eok": float(mcap) if mcap else None,
                            "fluctuations_ratio": float(fluct) if fluct is not None else 0.0,
                            "market": "코스피" if mkt == "KOSPI" else "코스닥",
                        }
                if len(stocks) < 100:
                    break
                page += 1
            except Exception:
                break
    return out


def _fetch_single_fundamentals(
    args: Tuple[str, Optional[Dict[str, Any]], float, float]
) -> Tuple[str, Optional[Dict[str, Any]]]:
    ticker, live_info, old_price, old_mcap = args
    clean_code = str(ticker).replace("KRX:", "").replace(".KS", "").replace(".KQ", "").strip().zfill(6)
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Referer": f"https://m.stock.naver.com/domestic/stock/{clean_code}/finance/quarter/annual",
    }

    price = live_info["price"] if (live_info and live_info.get("price")) else None
    mcap_eok = live_info["market_cap_eok"] if (live_info and live_info.get("market_cap_eok")) else None

    per_live = None
    pbr_live = None
    eps_live = None
    bps_live = None
    dps_live = None
    div_yield = None
    consensus_target = None

    # 1) /integration 에서 공식 PER, PBR, EPS, BPS, 주당배당금(DPS), 배당수익률, 시가총액, 증권사 컨센서스 목표주가 수집
    try:
        r_int = requests.get(
            f"https://m.stock.naver.com/api/stock/{clean_code}/integration",
            headers=headers,
            timeout=6.0,
        )
        if r_int.status_code == 200:
            j_int = r_int.json()
            infos = {x.get("code"): x.get("value") for x in (j_int.get("totalInfos") or [])}
            if not mcap_eok:
                mcap_eok = _parse_market_value_eok(infos.get("marketValue"))
            per_live = _parse_num(infos.get("per"))
            pbr_live = _parse_num(infos.get("pbr"))
            eps_live = _parse_num(infos.get("eps"))
            bps_live = _parse_num(infos.get("bps"))
            dps_live = _parse_num(infos.get("dividend"))
            div_yield = _parse_num(infos.get("dividendYieldRatio"))
            ci = j_int.get("consensusInfo") or {}
            consensus_target = _parse_num(ci.get("priceTargetMean"))
            if not price:
                deals = j_int.get("dealTrendInfos") or []
                if deals:
                    price = _parse_num(deals[0].get("closePrice"))
    except Exception:
        pass

    # 1.5) /trend?pageSize=60 에서 최신 실제 20거래일 / 60거래일(분기) 주가 등락률 수집
    chg_20d = None
    chg_60d = None
    try:
        r_tr = requests.get(
            f"https://m.stock.naver.com/api/stock/{clean_code}/trend?pageSize=60&page=1",
            headers=headers,
            timeout=6.0,
        )
        if r_tr.status_code == 200 and r_tr.text.startswith("["):
            t_arr = r_tr.json()
            if isinstance(t_arr, list) and len(t_arr) >= 2:
                p_now_t = _parse_num(t_arr[0].get("closePrice"))
                p_20_t = _parse_num(t_arr[min(19, len(t_arr) - 1)].get("closePrice"))
                p_60_t = _parse_num(t_arr[-1].get("closePrice"))
                if p_now_t and p_now_t > 0:
                    if p_20_t and p_20_t > 0:
                        chg_20d = round(((p_now_t / p_20_t) - 1.0) * 100.0, 2)
                    if p_60_t and p_60_t > 0:
                        chg_60d = round(((p_now_t / p_60_t) - 1.0) * 100.0, 2)
    except Exception:
        pass

    # 2) /finance/quarter 에서 최신 확정 분기(cur_q) 및 직전 확정 분기(prev_q) ROE / PBR / BPS / EPS 수집
    cur_roe = None
    prev_roe = None
    cur_pbr_q = None
    prev_pbr_q = None
    cur_per_q = None
    prev_per_q = None
    cur_bps_q = None
    prev_bps_q = None
    quarter_label = None

    try:
        r_fin = requests.get(
            f"https://m.stock.naver.com/api/stock/{clean_code}/finance/quarter",
            headers=headers,
            timeout=6.0,
        )
        if r_fin.status_code == 200:
            fi = (r_fin.json() or {}).get("financeInfo") or {}
            title_list = fi.get("trTitleList") or []
            row_list = fi.get("rowList") or []

            # isConsensus == 'N' 인 실제 확정 분기 목록 추출
            actual_cols = [c for c in title_list if str(c.get("isConsensus") or "N").upper() != "Y"]
            if not actual_cols:
                actual_cols = title_list

            row_map: Dict[str, Dict[str, Any]] = {}
            for rw in row_list:
                t_name = str(rw.get("title") or "").strip()
                if t_name:
                    row_map[t_name] = rw.get("columns") or {}

            def _get_col_val(metric: str, col_key: str) -> Optional[float]:
                cols_dict = row_map.get(metric) or {}
                cell = cols_dict.get(col_key)
                if isinstance(cell, dict):
                    return _parse_num(cell.get("value"))
                return None

            # ROE 또는 EPS/BPS 데이터가 실제로 존재하는 가장 최신 확정 분기 찾기
            valid_actual_keys = []
            for col in actual_cols:
                k = str(col.get("key") or "")
                if not k:
                    continue
                has_any = any(
                    _get_col_val(m, k) is not None
                    for m in ("ROE", "BPS", "EPS", "PBR", "매출액")
                )
                if has_any:
                    valid_actual_keys.append(col)

            if valid_actual_keys:
                cur_col = valid_actual_keys[-1]
                prev_col = valid_actual_keys[-2] if len(valid_actual_keys) >= 2 else cur_col
                cur_key = str(cur_col["key"])
                prev_key = str(prev_col["key"])

                cur_roe = _get_col_val("ROE", cur_key)
                prev_roe = _get_col_val("ROE", prev_key)
                cur_pbr_q = _get_col_val("PBR", cur_key)
                prev_pbr_q = _get_col_val("PBR", prev_key)
                cur_per_q = _get_col_val("PER", cur_key)
                prev_per_q = _get_col_val("PER", prev_key)
                cur_bps_q = _get_col_val("BPS", cur_key)
                prev_bps_q = _get_col_val("BPS", prev_key)

                # ROE가 비어있는 소형주는 최근 4개 확정분기 EPS 합계 / 최신 BPS 로 TTM ROE 산출
                if cur_roe is None and cur_bps_q and cur_bps_q > 0 and len(valid_actual_keys) >= 4:
                    eps_4q = [_get_col_val("EPS", str(c["key"])) for c in valid_actual_keys[-4:]]
                    if all(v is not None for v in eps_4q):
                        cur_roe = round((sum(eps_4q) / cur_bps_q) * 100.0, 2)
                if prev_roe is None and prev_bps_q and prev_bps_q > 0 and len(valid_actual_keys) >= 5:
                    eps_prev_4q = [_get_col_val("EPS", str(c["key"])) for c in valid_actual_keys[-5:-1]]
                    if all(v is not None for v in eps_prev_4q):
                        prev_roe = round((sum(eps_prev_4q) / prev_bps_q) * 100.0, 2)

                prev_title = str(prev_col.get("title") or "").strip(".")
                cur_title = str(cur_col.get("title") or "").strip(".")
                if prev_title and cur_title:
                    quarter_label = f"전분기({prev_title}) → 현재분기({cur_title})"
    except Exception:
        pass

    # 2.5) /finance/annual 에서 최신 확정 연도의 실제 배당성향(%) 수집
    annual_actual_payout = None
    try:
        r_ann = requests.get(
            f"https://m.stock.naver.com/api/stock/{clean_code}/finance/annual",
            headers=headers,
            timeout=6.0,
        )
        if r_ann.status_code == 200:
            fi_a = (r_ann.json() or {}).get("financeInfo") or {}
            a_titles = [c for c in (fi_a.get("trTitleList") or []) if str(c.get("isConsensus") or "N").upper() != "Y"]
            a_rows = fi_a.get("rowList") or []
            a_map: Dict[str, Dict[str, Any]] = {}
            for rw in a_rows:
                tn = str(rw.get("title") or "").strip()
                if tn:
                    a_map[tn] = rw.get("columns") or {}

            def _get_ann_val(metric_substr: str, col_key: str) -> Optional[float]:
                for k_name, cols_d in a_map.items():
                    if metric_substr in k_name:
                        cell = (cols_d or {}).get(col_key)
                        if isinstance(cell, dict):
                            v = _parse_num(cell.get("value"))
                            if v is not None:
                                return v
                return None

            confirmed_prs: List[float] = []
            for col in a_titles:
                ck = str(col.get("key") or "")
                if not ck:
                    continue
                pr_a = _get_ann_val("배당성향", ck)
                if pr_a is None or pr_a <= 0:
                    dps_a = _get_ann_val("주당배당금", ck)
                    eps_a = _get_ann_val("EPS", ck)
                    if dps_a and dps_a > 0 and eps_a and eps_a > 0:
                        pr_c = (dps_a / eps_a) * 100.0
                        if 0 < pr_c <= 300.0:
                            pr_a = pr_c
                if pr_a is not None and pr_a > 0:
                    confirmed_prs.append(round(pr_a, 1))
            if confirmed_prs:
                normal_prs = [p for p in confirmed_prs if p <= 150.0]
                annual_actual_payout = normal_prs[-1] if normal_prs else confirmed_prs[-1]
    except Exception:
        pass

    # 실시간 가격도 없고 재무정보도 전혀 못 받았으면 실패 처리
    if price is None and mcap_eok is None and cur_roe is None and pbr_live is None:
        return ticker, None

    final_price = float(price) if (price and price > 0) else float(old_price or 0.0)
    final_mcap = float(mcap_eok) if (mcap_eok and mcap_eok > 0) else float(old_mcap or 0.0)

    final_bps = float(bps_live if bps_live is not None else (cur_bps_q if cur_bps_q is not None else 0.0))
    final_prev_bps = float(prev_bps_q if prev_bps_q is not None else final_bps)
    final_eps = float(eps_live if eps_live is not None else 0.0)

    # 현재가 기반 PBR/PER 우선 사용 (실시간 시세 반영)
    if pbr_live is not None and pbr_live > 0:
        final_pbr = round(pbr_live, 2)
    elif final_price > 0 and final_bps > 0:
        final_pbr = round(final_price / final_bps, 2)
    elif cur_pbr_q is not None and cur_pbr_q > 0:
        final_pbr = round(cur_pbr_q, 2)
    else:
        final_pbr = 0.0

    final_prev_pbr = round(prev_pbr_q, 2) if (prev_pbr_q is not None and prev_pbr_q > 0) else final_pbr
    qoq_pbr_diff = round(final_pbr - final_prev_pbr, 2)
    qoq_pbr_growth_pct = round(((final_pbr / final_prev_pbr) - 1.0) * 100.0, 1) if final_prev_pbr > 0 else 0.0

    if per_live is not None and per_live > 0:
        final_per = round(per_live, 2)
    elif final_price > 0 and final_eps > 0:
        final_per = round(final_price / final_eps, 2)
    elif cur_per_q is not None and cur_per_q > 0:
        final_per = round(cur_per_q, 2)
    else:
        final_per = 0.0

    final_prev_per = round(prev_per_q, 2) if (prev_per_q is not None and prev_per_q > 0) else final_per

    # ROE 최종 결정: 확정 분기 ROE 우선, 없을 때 EPS/BPS*100 보완
    if cur_roe is not None:
        final_roe = round(cur_roe, 2)
    elif final_bps > 0 and final_eps != 0:
        final_roe = round((final_eps / final_bps) * 100.0, 2)
    else:
        final_roe = 0.0

    final_prev_roe = round(prev_roe, 2) if prev_roe is not None else final_roe
    qoq_roe_diff = round(final_roe - final_prev_roe, 2)
    roe_pbr_ratio = round(final_roe / final_pbr, 2) if final_pbr > 0 else 0.0
    # ★ 연도별 실제 확정 배당성향 기반 → 이익(TTM EPS) 기반 추정 DPS → 현주가 감안 배당수익률 산정
    if annual_actual_payout is not None and annual_actual_payout > 0:
        final_payout_ratio = round(float(annual_actual_payout), 1)
        final_dps = round(final_eps * (final_payout_ratio / 100.0), 0) if final_eps > 0 else 0.0
        final_div = round((final_dps / final_price) * 100.0, 2) if (final_dps > 0 and final_price > 0) else 0.0
    else:
        final_div = round(div_yield, 2) if (div_yield is not None and div_yield >= 0) else 0.0
        final_dps = round(dps_live, 0) if (dps_live is not None and dps_live >= 0) else 0.0
        if final_div <= 0 and final_dps > 0 and final_price > 0:
            final_div = round((final_dps / final_price) * 100.0, 2)
        elif final_dps <= 0 and final_div > 0 and final_price > 0:
            final_dps = round(final_price * final_div / 100.0, 0)
        final_payout_ratio = 0.0
        if final_dps > 0 and final_eps > 0:
            pr_val = (final_dps / final_eps) * 100.0
            if 0 < pr_val <= 200.0:
                final_payout_ratio = round(pr_val, 1)

    # 목표주가 및 상승여력(잠재력 %): 증권사 컨센서스 우선, 미보유 시 ROE·BPS 기반 RIM 내재가치 추정
    if consensus_target is not None and consensus_target > 0 and final_price > 0:
        final_target_price = round(consensus_target, 0)
        final_target_upside = round(((final_target_price / final_price) - 1.0) * 100.0, 2)
        final_target_source = "CONSENSUS"
    elif final_bps > 0 and final_roe > 0 and final_price > 0:
        # RIM 보수적 적정가: BPS * (ROE / 9.5%), 상한 3.5배 BPS
        fair_mult = max(0.4, min(3.5, final_roe / 9.5))
        est_target = round(final_bps * fair_mult, 0)
        final_target_price = est_target
        final_target_upside = round(max(-60.0, min(150.0, ((est_target / final_price) - 1.0) * 100.0)), 2)
        final_target_source = "RIM_EST"
    else:
        final_target_price = 0.0
        final_target_upside = 0.0
        final_target_source = "NONE"

    return ticker, {
        "price": round(final_price, 0),
        "market_cap_eok": round(final_mcap, 1),
        "roe": final_roe,
        "prev_q_roe": final_prev_roe,
        "qoq_roe_diff": qoq_roe_diff,
        "pbr": final_pbr,
        "prev_q_pbr": final_prev_pbr,
        "qoq_pbr_diff": qoq_pbr_diff,
        "qoq_pbr_growth_pct": qoq_pbr_growth_pct,
        "per": final_per,
        "prev_q_per": final_prev_per,
        "bps": round(final_bps, 0),
        "prev_q_bps": round(final_prev_bps, 0),
        "eps": round(final_eps, 0),
        "dps": final_dps,
        "div_yield": final_div,
        "payout_ratio": final_payout_ratio,
        "roe_pbr_ratio": roe_pbr_ratio,
        "target_price": final_target_price,
        "target_upside_pct": final_target_upside,
        "target_price_source": final_target_source,
        "price_change_20d_pct": chg_20d if chg_20d is not None else 0.0,
        "qoq_price_growth_pct": chg_60d if chg_60d is not None else (chg_20d if chg_20d is not None else 0.0),
        "quarter_label": quarter_label or "전분기(25.3Q~26.2Q) → 현재분기(25.4Q~26.3Q)",
    }


def get_fundamentals_sync_status() -> Dict[str, Any]:
    ensure_tetris_fundamentals_columns()
    conn = get_db_connection()
    c = conn.cursor()
    c.execute(
        """
        SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN fundamentals_updated_at IS NOT NULL AND fundamentals_updated_at != '' THEN 1 ELSE 0 END) AS synced,
            MAX(fundamentals_updated_at) AS latest_updated_at
        FROM tetris_roe_pbr_screener
        """
    )
    row = c.fetchone()
    conn.close()
    return {
        **_FUND_SYNC_STATE,
        "db_total": int(row["total"] or 0) if row else 0,
        "db_synced": int(row["synced"] or 0) if row else 0,
        "db_latest_updated_at": row["latest_updated_at"] if row else None,
    }


def sync_all_tetris_fundamentals(max_workers: int = 20) -> Dict[str, Any]:
    """
    tetris_roe_pbr_screener 전종목의 주가·시가총액·ROE·PBR·PER·BPS·EPS·배당수익률을
    실제 최신 네이버 금융 확정 데이터로 일괄 동기화하고, 최신 시총 기준으로 외국인 순매수 강도를 재계산합니다.
    """
    if not _FUND_SYNC_LOCK.acquire(blocking=False):
        return {
            "started": False,
            "message": "이미 전종목 주가·재무비율 최신화가 진행 중입니다.",
            "status": get_fundamentals_sync_status(),
        }

    t0 = time.time()
    kst_now = _now_kst()
    try:
        ensure_tetris_fundamentals_columns()
        _FUND_SYNC_STATE.update({
            "running": True,
            "phase": "fetching_live_market_cap",
            "progress": 0,
            "total": 0,
            "updated_count": 0,
            "failed_count": 0,
            "last_started_at": kst_now,
            "last_error": None,
        })

        # 1) 전종목 실시간 주가 & 시가총액 일괄 조회
        live_map = _fetch_all_live_market_values()
        print(f"[TetrisFundamentalsSync] Fetched {len(live_map)} live KOSPI/KOSDAQ quotes & market caps.", flush=True)

        conn = get_db_connection()
        c = conn.cursor()
        c.execute("SELECT ticker, price, market_cap_eok FROM tetris_roe_pbr_screener ORDER BY market_cap_eok DESC")
        rows = c.fetchall()
        conn.close()

        targets = [
            (
                str(r["ticker"]),
                live_map.get(str(r["ticker"]).strip().zfill(6)),
                float(r["price"] or 0.0),
                float(r["market_cap_eok"] or 0.0),
            )
            for r in rows
        ]

        _FUND_SYNC_STATE["phase"] = "fetching_quarterly_financials"
        _FUND_SYNC_STATE["total"] = len(targets)

        updates = []
        failed = 0
        done_cnt = 0

        with ThreadPoolExecutor(max_workers=max_workers) as ex:
            for tk, m in ex.map(_fetch_single_fundamentals, targets):
                done_cnt += 1
                if m:
                    updates.append((
                        m["price"],
                        m["market_cap_eok"],
                        m["roe"],
                        m["prev_q_roe"],
                        m["qoq_roe_diff"],
                        m["pbr"],
                        m["prev_q_pbr"],
                        m["qoq_pbr_diff"],
                        m["qoq_pbr_growth_pct"],
                        m["per"],
                        m["prev_q_per"],
                        m["bps"],
                        m["prev_q_bps"],
                        m["eps"],
                        m["dps"],
                        m["div_yield"],
                        m["payout_ratio"],
                        m["roe_pbr_ratio"],
                        m["target_price"],
                        m["target_upside_pct"],
                        m["target_price_source"],
                        m["price_change_20d_pct"],
                        m["qoq_price_growth_pct"],
                        m["quarter_label"],
                        kst_now,
                        tk,
                    ))
                else:
                    failed += 1
                if done_cnt % 100 == 0 or done_cnt == len(targets):
                    _FUND_SYNC_STATE["progress"] = done_cnt
                    _FUND_SYNC_STATE["updated_count"] = len(updates)
                    _FUND_SYNC_STATE["failed_count"] = failed

        if updates:
            conn = get_db_connection()
            c = conn.cursor()
            c.executemany(
                """
                UPDATE tetris_roe_pbr_screener
                SET price = ?,
                    market_cap_eok = ?,
                    roe = ?,
                    prev_q_roe = ?,
                    qoq_roe_diff = ?,
                    pbr = ?,
                    prev_q_pbr = ?,
                    qoq_pbr_diff = ?,
                    qoq_pbr_growth_pct = ?,
                    per = ?,
                    prev_q_per = ?,
                    bps = ?,
                    prev_q_bps = ?,
                    eps = ?,
                    dps = ?,
                    div_yield = ?,
                    payout_ratio = ?,
                    roe_pbr_ratio = ?,
                    target_price = ?,
                    target_upside_pct = ?,
                    target_price_source = ?,
                    price_change_20d_pct = ?,
                    qoq_price_growth_pct = ?,
                    quarter_label = ?,
                    fundamentals_updated_at = ?
                WHERE ticker = ?
                """,
                updates,
            )
            # 최신 시가총액(market_cap_eok) 기준으로 시총 대비 20일·5일 외국인 순매수 강도 및 변화율 즉시 재계산
            c.execute("PRAGMA table_info(tetris_roe_pbr_screener)")
            cols = {row[1] for row in c.fetchall()}
            if {"foreign_net_20d_eok", "foreign_net_5d_eok", "foreign_intensity_20d_pct", "foreign_intensity_5d_pct", "foreign_intensity_change_pct"}.issubset(cols):
                c.execute(
                    """
                    UPDATE tetris_roe_pbr_screener
                    SET foreign_intensity_20d_pct = ROUND((foreign_net_20d_eok / MAX(10.0, market_cap_eok)) * 100.0, 3),
                        foreign_intensity_5d_pct  = ROUND((foreign_net_5d_eok  / MAX(10.0, market_cap_eok)) * 100.0, 3),
                        foreign_intensity_change_pct = ROUND(
                            ((foreign_net_5d_eok / MAX(10.0, market_cap_eok)) * 100.0)
                            - (((foreign_net_20d_eok / MAX(10.0, market_cap_eok)) * 100.0) / 4.0),
                            3
                        )
                    WHERE market_cap_eok > 0
                    """
                )
            conn.commit()
            conn.close()

        elapsed = round(time.time() - t0, 2)
        kst_end = _now_kst()
        _FUND_SYNC_STATE.update({
            "running": False,
            "phase": "done",
            "progress": len(targets),
            "updated_count": len(updates),
            "failed_count": failed,
            "last_finished_at": kst_end,
            "elapsed_sec": elapsed,
        })
        print(
            f"[TetrisFundamentalsSync] Updated {len(updates)}/{len(targets)} stocks in {elapsed}s (failed={failed})",
            flush=True,
        )
        return {"started": True, "status": get_fundamentals_sync_status()}
    except Exception as e:
        _FUND_SYNC_STATE["running"] = False
        _FUND_SYNC_STATE["phase"] = "error"
        _FUND_SYNC_STATE["last_error"] = str(e)
        print(f"[TetrisFundamentalsSync] Error: {e}", flush=True)
        return {"started": False, "error": str(e), "status": get_fundamentals_sync_status()}
    finally:
        _FUND_SYNC_LOCK.release()


def trigger_background_fundamentals_sync() -> Dict[str, Any]:
    if _FUND_SYNC_STATE.get("running"):
        return {
            "started": False,
            "message": "이미 전종목 주가·재무비율 최신화가 진행 중입니다.",
            "status": get_fundamentals_sync_status(),
        }
    t = threading.Thread(target=sync_all_tetris_fundamentals, kwargs={"max_workers": 20}, daemon=True)
    t.start()
    return {
        "started": True,
        "message": "전종목(2,526개) 실시간 주가·시가총액·ROE/PBR/PER 최신화를 백그라운드에서 시작했습니다 (~35초 소요).",
        "status": get_fundamentals_sync_status(),
    }


if __name__ == "__main__":
    print(sync_all_tetris_fundamentals(max_workers=20))
