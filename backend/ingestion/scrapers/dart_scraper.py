import os
import time
import threading
from datetime import datetime
from concurrent.futures import ThreadPoolExecutor, as_completed
import requests
from requests.adapters import HTTPAdapter
import zipfile
import io
import xml.etree.ElementTree as ET
import json
from typing import Dict, List, Optional
from dotenv import load_dotenv

# .env 로드 경로 보장
env_candidates = [
    os.path.join(os.path.dirname(__file__), "..", "..", ".env"),
    os.path.join(os.getcwd(), ".env"),
    os.path.join(os.getcwd(), "backend", ".env")
]
for p in env_candidates:
    if os.path.exists(p):
        load_dotenv(p)
        break

DART_API_KEY = os.environ.get("DART_API_KEY")

class DartScraper:
    def __init__(self, api_key: str = None):
        self.api_key = api_key or os.environ.get("DART_API_KEY")
        self.corp_codes: Dict[str, str] = {}  # ticker -> corp_code
        self._session = requests.Session()
        adapter = HTTPAdapter(pool_connections=12, pool_maxsize=12)
        self._session.mount("https://", adapter)
        self._session.mount("http://", adapter)
        self._locks_guard = threading.Lock()
        self._ticker_locks: Dict[str, threading.Lock] = {}
        self._recent_fetch_ts: Dict[str, float] = {}
        self.load_corp_codes()

    def _get_ticker_lock(self, ticker: str) -> threading.Lock:
        with self._locks_guard:
            lock = self._ticker_locks.get(ticker)
            if lock is None:
                lock = threading.Lock()
                self._ticker_locks[ticker] = lock
            return lock

    def is_recently_fetched(self, ticker: str, cooldown_sec: int = 600) -> bool:
        ts = self._recent_fetch_ts.get(str(ticker))
        return bool(ts and (time.time() - ts) < cooldown_sec)

    def mark_fetched(self, ticker: str):
        self._recent_fetch_ts[str(ticker)] = time.time()

    def load_corp_codes(self):
        """DART 고유번호 ZIP을 다운로드하고 파싱하여 ticker -> corp_code 맵을 만듭니다."""
        try:
            cache_file = os.path.join(os.path.dirname(__file__), "dart_corp_codes.json")
            if os.path.exists(cache_file):
                with open(cache_file, "r", encoding="utf-8") as f:
                    self.corp_codes = json.load(f)
                return

            if not self.api_key:
                return

            print("Downloading DART corp codes...")
            url = f"https://opendart.fss.or.kr/api/corpCode.xml?crtfc_key={self.api_key}"
            res = requests.get(url, timeout=30)
            res.raise_for_status()

            with zipfile.ZipFile(io.BytesIO(res.content)) as z:
                with z.open("CORPCODE.xml") as f:
                    tree = ET.parse(f)
                    root = tree.getroot()
                    
                    for list_node in root.findall("list"):
                        corp_code = list_node.findtext("corp_code")
                        stock_code = list_node.findtext("stock_code")
                        
                        if corp_code and stock_code and stock_code.strip():
                            self.corp_codes[stock_code.strip()] = corp_code.strip()
            
            with open(cache_file, "w", encoding="utf-8") as f:
                json.dump(self.corp_codes, f, ensure_ascii=False)
                
            print(f"Loaded {len(self.corp_codes)} DART corp codes.")
        except Exception as e:
            print(f"Failed to load DART corp codes: {e}")

    def get_raw_report_accounts(self, ticker: str, year: str, reprt_code: str) -> Optional[Dict]:
        """
        특정 분기 보고서의 주요 계정 원본(당기금액, 누적금액)을 가져옵니다.
        """
        corp_code = self.corp_codes.get(ticker)
        if not corp_code:
            return None

        url = "https://opendart.fss.or.kr/api/fnlttSinglAcnt.json"
        params = {
            "crtfc_key": self.api_key,
            "corp_code": corp_code,
            "bsns_year": str(year),
            "reprt_code": reprt_code
        }
        
        try:
            res = self._session.get(url, params=params, timeout=4.5)
            res.raise_for_status()
            data = res.json()
            
            if data.get("status") != "000":
                return None
                
            accounts = {}
            for item in data.get("list", []):
                acc_nm = item.get("account_nm", "")
                amount_str = item.get("thstrm_amount", "")
                add_amount_str = item.get("thstrm_add_amount", "")
                fs_div = item.get("fs_div")
                
                if not amount_str:
                    continue
                    
                def parse_val(v):
                    if not v or v == "-":
                        return 0
                    try:
                        return int(v.replace(",", ""))
                    except Exception:
                        return 0
                        
                thstrm = parse_val(amount_str)
                thstrm_add = parse_val(add_amount_str) if add_amount_str else thstrm
                
                # 표준화된 계정 키 결정
                std_key = None
                if "자산총계" in acc_nm:
                    std_key = "assets"
                elif "자본총계" in acc_nm:
                    std_key = "equity"
                elif "부채총계" in acc_nm:
                    std_key = "liabilities"
                elif "매출액" in acc_nm or "수익(매출액)" in acc_nm or acc_nm == "영업수익":
                    std_key = "revenue"
                elif "영업이익" in acc_nm:
                    std_key = "operating_profit"
                elif "당기순이익" in acc_nm or "분기순이익" in acc_nm or "반기순이익" in acc_nm:
                    std_key = "net_profit"

                if std_key:
                    if std_key not in accounts or fs_div == 'CFS':
                        accounts[std_key] = {
                            "amount": thstrm,
                            "accumulated": thstrm_add,
                            "fs_div": fs_div
                        }
                    
            if not accounts:
                return None
                
            return {
                "year": str(year),
                "quarter": reprt_code,
                "assets": accounts.get("assets", {}).get("amount", 0),
                "equity": accounts.get("equity", {}).get("amount", 0),
                "liabilities": accounts.get("liabilities", {}).get("amount", 0),
                "revenue_raw": accounts.get("revenue", {}).get("amount", 0),
                "revenue_add": accounts.get("revenue", {}).get("accumulated", 0),
                "op_raw": accounts.get("operating_profit", {}).get("amount", 0),
                "op_add": accounts.get("operating_profit", {}).get("accumulated", 0),
                "np_raw": accounts.get("net_profit", {}).get("amount", 0),
                "np_add": accounts.get("net_profit", {}).get("accumulated", 0),
            }
        except Exception as e:
            return None

    def get_financials(self, ticker: str, year: str, reprt_code: str = "11011") -> Optional[Dict]:
        """단일 보고서 간이 조회"""
        raw = self.get_raw_report_accounts(ticker, year, reprt_code)
        if not raw:
            return None
        return {
            "year": raw["year"],
            "quarter": raw["quarter"],
            "assets": raw["assets"],
            "equity": raw["equity"],
            "liabilities": raw["liabilities"],
            "revenue": raw["revenue_raw"],
            "operating_profit": raw["op_raw"],
            "net_profit": raw["np_raw"]
        }

    def get_financials_12quarters(self, ticker: str) -> List[Dict]:
        """
        최근 3년 전부터 최근 분기까지 12개 분기 데이터를 병렬 수집하고,
        4분기 롤링 합계(TTM)를 산출하여 빠르게 반환합니다.
        """
        corp_code = self.corp_codes.get(ticker)
        if not corp_code:
            print(f"DART corp code not found for {ticker}")
            self.mark_fetched(ticker)
            return []

        ticker_lock = self._get_ticker_lock(ticker)
        with ticker_lock:
            # 분기 코드: 11013 (1Q), 11012 (2Q), 11014 (3Q), 11011 (4Q)
            now = datetime.now()
            current_year = now.year
            current_month = now.month
            years_to_check = [current_year - i for i in range(4)]  # 최근 4개년 (최대 16분기)
            quarter_codes = [
                ("11011", "4Q"),
                ("11014", "3Q"),
                ("11012", "2Q"),
                ("11013", "1Q"),
            ]

            # 아직 공시될 수 없는 미래 분기 제외하여 불필요한 API 호출 절감
            candidate_tasks = []
            for y in years_to_check:
                for q_code, _ in quarter_codes:
                    if y == current_year:
                        if q_code == "11011":  # 당해연도 사업보고서는 익년 3월 공시
                            continue
                        if q_code == "11014" and current_month < 11:
                            continue
                        if q_code == "11012" and current_month < 8:
                            continue
                        if q_code == "11013" and current_month < 5:
                            continue
                    candidate_tasks.append((str(y), q_code))

            collected_reports = {}  # (year, q_code) -> raw data

            def _fetch_one(task):
                y_str, q_c = task
                return (y_str, q_c), self.get_raw_report_accounts(ticker, y_str, q_c)

            # 최대 6개 스레드로 병렬 조회 (전체 상한 8초 내 완료)
            executor = ThreadPoolExecutor(max_workers=6)
            try:
                futures = [executor.submit(_fetch_one, t) for t in candidate_tasks]
                try:
                    for fut in as_completed(futures, timeout=8.0):
                        try:
                            key, raw = fut.result()
                            if raw:
                                collected_reports[key] = raw
                        except Exception:
                            pass
                except Exception:
                    # 일부 요청 타임아웃 시 확보된 분기 데이터만으로 계산 진행
                    pass
            finally:
                executor.shutdown(wait=False, cancel_futures=True)

            self.mark_fetched(ticker)

            if not collected_reports:
                return []

            # 시간 오름차순 정렬 (연도 오름차순, 분기 오름차순) 후 4분기 롤링 합계(TTM) 산출
            quarter_sort_weight = {"11013": 1, "11012": 2, "11014": 3, "11011": 4}
            sorted_keys = sorted(
                collected_reports.keys(),
                key=lambda k: (int(k[0]), quarter_sort_weight.get(k[1], 0)),
            )

            discrete_items = []
            for y, q_code in sorted_keys:
                r = collected_reports[(y, q_code)]
                if q_code == "11011":
                    fy_rev = r["revenue_raw"]
                    fy_op = r["op_raw"]
                    fy_np = r["np_raw"]
                    q3_rep = collected_reports.get((y, "11014"))
                    if q3_rep and q3_rep["revenue_add"] > 0:
                        q4_rev = max(0, fy_rev - q3_rep["revenue_add"])
                        q4_op = fy_op - q3_rep["op_add"]
                        q4_np = fy_np - q3_rep["np_add"]
                    else:
                        q4_rev = fy_rev / 4.0
                        q4_op = fy_op / 4.0
                        q4_np = fy_np / 4.0
                    discrete_rev, discrete_op, discrete_np = q4_rev, q4_op, q4_np
                else:
                    discrete_rev = r["revenue_raw"]
                    discrete_op = r["op_raw"]
                    discrete_np = r["np_raw"]

                q_label = "1Q" if q_code == "11013" else "2Q" if q_code == "11012" else "3Q" if q_code == "11014" else "4Q"
                discrete_items.append({
                    "ticker": ticker,
                    "year": y,
                    "quarter": q_code,
                    "quarter_label": q_label,
                    "assets": r["assets"],       # 해당 분기말 시점 자산총계 (절대 합산 안 함)
                    "equity": r["equity"],       # 해당 분기말 시점 자본총계 (절대 합산 안 함)
                    "liabilities": r["liabilities"],
                    "discrete_revenue": discrete_rev,
                    "discrete_operating_profit": discrete_op,
                    "discrete_net_profit": discrete_np,
                })

            calculated_list = []
            for idx, item in enumerate(discrete_items):
                win = discrete_items[max(0, idx - 3) : idx + 1]
                factor = 4.0 / len(win) if win else 1.0
                ttm_rev = sum(w["discrete_revenue"] for w in win) * factor
                ttm_op = sum(w["discrete_operating_profit"] for w in win) * factor
                ttm_np = sum(w["discrete_net_profit"] for w in win) * factor
                calculated_list.append({
                    **item,
                    "revenue": ttm_rev,              # 최근 4분기 롤링 합계 (TTM, 예: 작년 4Q~금년 3Q)
                    "operating_profit": ttm_op,      # 최근 4분기 롤링 합계 (TTM)
                    "net_profit": ttm_np,            # 최근 4분기 롤링 합계 (TTM)
                })

            # 최근 12개 분기만 슬라이싱
            recent_12 = calculated_list[-12:]
            return recent_12

dart_scraper = DartScraper()
