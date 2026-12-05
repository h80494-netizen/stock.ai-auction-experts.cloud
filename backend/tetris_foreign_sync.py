#!/usr/bin/env python3
"""
전종목(2,500+개) 최근 20거래일 / 5거래일 누적 외국인 순매수금액 및
시가총액 대비 외국인 순매수 강도(%) · 강도 변화율(%p) 일괄 수집/동기화 모듈.

- 데이터 소스: 네이버 금융 모바일 투자자 매매동향 API
  https://m.stock.naver.com/api/stock/{code}/trend?pageSize=25&page=1
- 계산식:
  * 일별 외국인 순매수금액(억원) = (foreignerPureBuyQuant * closePrice) / 1e8
  * foreign_net_20d_eok = 최근 20거래일 일별 순매수금액 합계 (억원)
  * foreign_net_5d_eok  = 최근 5거래일 일별 순매수금액 합계 (억원)
  * foreign_intensity_20d_pct = (foreign_net_20d_eok / market_cap_eok) * 100
  * foreign_intensity_5d_pct  = (foreign_net_5d_eok  / market_cap_eok) * 100
  * foreign_intensity_change_pct = foreign_intensity_5d_pct - (foreign_intensity_20d_pct / 4.0)
    (최근 5일 시총대비 외국인 순매수 강도가 20일 평균 5일 페이스 대비 얼마나 가속 증가했는지 %p)
"""
import os
import sqlite3
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from typing import Dict, Any, Tuple

import requests

from database import get_db_connection

_SYNC_LOCK = threading.Lock()
_SYNC_STATE: Dict[str, Any] = {
    "running": False,
    "progress": 0,
    "total": 0,
    "updated_count": 0,
    "failed_count": 0,
    "last_started_at": None,
    "last_finished_at": None,
    "elapsed_sec": 0.0,
    "last_error": None,
}

FOREIGN_COLUMNS_DDL = [
    ("foreign_net_20d_eok", "REAL DEFAULT 0"),
    ("foreign_net_5d_eok", "REAL DEFAULT 0"),
    ("foreign_intensity_20d_pct", "REAL DEFAULT 0"),
    ("foreign_intensity_5d_pct", "REAL DEFAULT 0"),
    ("foreign_intensity_change_pct", "REAL DEFAULT 0"),
    ("foreign_hold_ratio", "REAL DEFAULT 0"),
    ("foreign_hold_diff_20d", "REAL DEFAULT 0"),
    ("foreign_updated_at", "TEXT DEFAULT ''"),
]


def ensure_tetris_foreign_columns():
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("PRAGMA table_info(tetris_roe_pbr_screener)")
    existing = {row[1] for row in c.fetchall()}
    for col_name, col_def in FOREIGN_COLUMNS_DDL:
        if col_name not in existing:
            try:
                c.execute(f"ALTER TABLE tetris_roe_pbr_screener ADD COLUMN {col_name} {col_def}")
            except Exception:
                pass
    conn.commit()
    conn.close()


def _parse_int(raw: Any) -> int:
    if raw is None:
        return 0
    s = str(raw).replace(",", "").replace("+", "").strip()
    if not s:
        return 0
    try:
        return int(float(s))
    except Exception:
        return 0


def _parse_float(raw: Any) -> float:
    if raw is None:
        return 0.0
    s = str(raw).replace(",", "").replace("%", "").replace("+", "").strip()
    if not s:
        return 0.0
    try:
        return float(s)
    except Exception:
        return 0.0


def _fetch_stock_foreign_metrics(args: Tuple[str, float]) -> Tuple[str, Dict[str, float]]:
    ticker, mcap_eok = args
    clean_code = str(ticker).replace("KRX:", "").replace(".KS", "").replace(".KQ", "").strip().zfill(6)
    url = f"https://m.stock.naver.com/api/stock/{clean_code}/trend?pageSize=25&page=1"
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Referer": f"https://m.stock.naver.com/domestic/stock/{clean_code}/total",
    }

    try:
        resp = requests.get(url, headers=headers, timeout=6.0)
        if resp.status_code != 200:
            return ticker, {}
        arr = resp.json()
        if not isinstance(arr, list) or not arr:
            return ticker, {}

        # arr[0]이 최신 거래일, arr[19]가 20거래일 전
        days_20 = arr[:20]
        days_5 = arr[:5]

        net_20d_won = 0.0
        for row in days_20:
            qty = _parse_int(row.get("foreignerPureBuyQuant"))
            px = _parse_int(row.get("closePrice"))
            net_20d_won += float(qty) * float(px)

        net_5d_won = 0.0
        for row in days_5:
            qty = _parse_int(row.get("foreignerPureBuyQuant"))
            px = _parse_int(row.get("closePrice"))
            net_5d_won += float(qty) * float(px)

        net_20d_eok = net_20d_won / 1e8
        net_5d_eok = net_5d_won / 1e8

        safe_mcap = max(10.0, float(mcap_eok or 0.0))
        int_20d_pct = (net_20d_eok / safe_mcap) * 100.0
        int_5d_pct = (net_5d_eok / safe_mcap) * 100.0
        # 20일 누적 강도의 5일 평균 페이스(int_20d_pct / 4.0) 대비 최근 5일 강도 증감(%p)
        int_change_pct = int_5d_pct - (int_20d_pct / 4.0)

        latest_hold = _parse_float(arr[0].get("foreignerHoldRatio"))
        prev_hold = _parse_float(days_20[-1].get("foreignerHoldRatio")) if days_20 else latest_hold
        hold_diff_20d = latest_hold - prev_hold

        return ticker, {
            "foreign_net_20d_eok": round(net_20d_eok, 2),
            "foreign_net_5d_eok": round(net_5d_eok, 2),
            "foreign_intensity_20d_pct": round(int_20d_pct, 3),
            "foreign_intensity_5d_pct": round(int_5d_pct, 3),
            "foreign_intensity_change_pct": round(int_change_pct, 3),
            "foreign_hold_ratio": round(latest_hold, 2),
            "foreign_hold_diff_20d": round(hold_diff_20d, 2),
        }
    except Exception:
        return ticker, {}


def get_foreign_sync_status() -> Dict[str, Any]:
    ensure_tetris_foreign_columns()
    conn = get_db_connection()
    c = conn.cursor()
    c.execute(
        """
        SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN foreign_updated_at IS NOT NULL AND foreign_updated_at != '' THEN 1 ELSE 0 END) AS synced,
            MAX(foreign_updated_at) AS latest_updated_at
        FROM tetris_roe_pbr_screener
        """
    )
    row = c.fetchone()
    conn.close()
    return {
        **_SYNC_STATE,
        "db_total": int(row["total"] or 0) if row else 0,
        "db_synced": int(row["synced"] or 0) if row else 0,
        "db_latest_updated_at": row["latest_updated_at"] if row else None,
    }


def sync_all_tetris_foreign_flow(max_workers: int = 16) -> Dict[str, Any]:
    """
    tetris_roe_pbr_screener 전종목(약 2,526개)의 최근 20일·5일 누적 외국인 순매수금액 및
    시총 대비 강도/변화율을 병렬 수집하여 DB에 일괄 업데이트합니다.
    """
    if not _SYNC_LOCK.acquire(blocking=False):
        return {"started": False, "message": "이미 전종목 외국인 수급 동기화가 진행 중입니다.", "status": get_foreign_sync_status()}

    t0 = time.time()
    kst_now = (datetime.utcnow() + timedelta(hours=9)).strftime("%Y-%m-%d %H:%M:%S")
    try:
        ensure_tetris_foreign_columns()
        conn = get_db_connection()
        c = conn.cursor()
        c.execute("SELECT ticker, market_cap_eok FROM tetris_roe_pbr_screener ORDER BY market_cap_eok DESC")
        targets = [(str(r["ticker"]), float(r["market_cap_eok"] or 0.0)) for r in c.fetchall()]
        conn.close()

        _SYNC_STATE.update({
            "running": True,
            "progress": 0,
            "total": len(targets),
            "updated_count": 0,
            "failed_count": 0,
            "last_started_at": kst_now,
            "last_error": None,
        })

        updates = []
        failed = 0
        done_cnt = 0

        with ThreadPoolExecutor(max_workers=max_workers) as ex:
            for tk, metrics in ex.map(_fetch_stock_foreign_metrics, targets):
                done_cnt += 1
                if metrics:
                    updates.append((
                        metrics["foreign_net_20d_eok"],
                        metrics["foreign_net_5d_eok"],
                        metrics["foreign_intensity_20d_pct"],
                        metrics["foreign_intensity_5d_pct"],
                        metrics["foreign_intensity_change_pct"],
                        metrics["foreign_hold_ratio"],
                        metrics["foreign_hold_diff_20d"],
                        kst_now,
                        tk,
                    ))
                else:
                    failed += 1
                if done_cnt % 100 == 0 or done_cnt == len(targets):
                    _SYNC_STATE["progress"] = done_cnt
                    _SYNC_STATE["updated_count"] = len(updates)
                    _SYNC_STATE["failed_count"] = failed

        if updates:
            conn = get_db_connection()
            c = conn.cursor()
            c.executemany(
                """
                UPDATE tetris_roe_pbr_screener
                SET foreign_net_20d_eok = ?,
                    foreign_net_5d_eok = ?,
                    foreign_intensity_20d_pct = ?,
                    foreign_intensity_5d_pct = ?,
                    foreign_intensity_change_pct = ?,
                    foreign_hold_ratio = ?,
                    foreign_hold_diff_20d = ?,
                    foreign_updated_at = ?
                WHERE ticker = ?
                """,
                updates,
            )
            conn.commit()
            conn.close()

        elapsed = round(time.time() - t0, 2)
        kst_end = (datetime.utcnow() + timedelta(hours=9)).strftime("%Y-%m-%d %H:%M:%S")
        _SYNC_STATE.update({
            "running": False,
            "progress": len(targets),
            "updated_count": len(updates),
            "failed_count": failed,
            "last_finished_at": kst_end,
            "elapsed_sec": elapsed,
        })
        print(f"[TetrisForeignSync] Updated {len(updates)}/{len(targets)} stocks in {elapsed}s (failed={failed})", flush=True)
        return {"started": True, "status": get_foreign_sync_status()}
    except Exception as e:
        _SYNC_STATE["running"] = False
        _SYNC_STATE["last_error"] = str(e)
        print(f"[TetrisForeignSync] Error: {e}", flush=True)
        return {"started": False, "error": str(e), "status": get_foreign_sync_status()}
    finally:
        _SYNC_LOCK.release()


def trigger_background_foreign_sync() -> Dict[str, Any]:
    if _SYNC_STATE.get("running"):
        return {"started": False, "message": "이미 전종목 외국인 수급 수집이 진행 중입니다.", "status": get_foreign_sync_status()}
    t = threading.Thread(target=sync_all_tetris_foreign_flow, kwargs={"max_workers": 16}, daemon=True)
    t.start()
    return {"started": True, "message": "전종목(2,526개) 20일·5일 누적 외국인 순매수 수급 수집을 백그라운드에서 시작했습니다 (~30초 소요).", "status": get_foreign_sync_status()}


if __name__ == "__main__":
    res = sync_all_tetris_foreign_flow(max_workers=16)
    print(res)
