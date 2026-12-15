"""
실시간 뉴스·증권사 리포트·OpenDART 대형계약·밸류체인 모멘텀 엔진 (Catalyst Momentum Engine)
---------------------------------------------------------------------------------
1) 16대 핵심 밸류체인(K-반도체/AI데이터센터, 전력기기, 원전/SMR, K-방산, K-조선, 로봇/액추에이터,
   전고체/2차전지소재, 냉각/공조, 유가[정유+/항공-], K-푸드, K-뷰티, K-POP/엔터, K-약국/바이오,
   양자내성암호(PQC)/양자보안, 항공/해운, 자동차/자율주행) 실시간 스팟뉴스·증권사 리포트·OpenDART 공시 수집
2) 이벤트 중요도 × 방향성(수혜+/피해-) × 확정성(체결/우선협상/가능성) × 밸류체인 연관도 × 시간감쇠(Time-Decay) 산출
3) 스팟뉴스 연동 국내 상장 테마 ETF(KRX 전체 1,195개 실시간 API) 동시 관찰
4) 네이버 실시간 KOSPI/KOSDAQ 활성 상장 목록 기반 상장폐지·정리매매·스팩·시총0 종목 자동 삭제
5) 종목필터링(tetris_roe_pbr_screener) 및 종목조회(StockDashboard) 분석자료에 실시간 모멘텀 지수 제공
"""

from __future__ import annotations

import concurrent.futures
import email.utils
import json
import math
import os
import re
import sqlite3
import threading
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

import requests
from dotenv import load_dotenv

import database as db

_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(_BACKEND_DIR, ".env"))

DATA_DIR = os.path.join(_BACKEND_DIR, "data")
os.makedirs(DATA_DIR, exist_ok=True)
CACHE_PATH = os.path.join(DATA_DIR, "catalyst_momentum_cache.json")

_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8",
}

_STATE_LOCK = threading.Lock()
_RADAR_CACHE: Dict[str, Any] = {}
_RADAR_UPDATED_TS: float = 0.0
_REFRESH_RUNNING: bool = False
_BG_WORKER_STARTED: bool = False


# ==============================================================================
# 1. 16대 핵심 밸류체인 지식그래프 (수혜/피해 전파 + 대표주/부품주 + 테마 ETF 키워드)
# ==============================================================================
THEME_DEFINITIONS: List[Dict[str, Any]] = [
    {
        "id": "K_SEMI_AI_DC",
        "name": "K-반도체 · AI 데이터센터",
        "icon": "💾",
        "category": "TECH",
        "news_keywords": ["반도체", "HBM", "데이터센터", "AI칩", "엔비디아", "파운드리", "CXL", "유리기판", "반도체장비", "온디바이스AI"],
        "stock_keywords": ["반도체", "HBM", "웨이퍼", "노광", "식각", "증착", "패키징", "리드프레임", "PCB", "기판", "테스트소켓", "메모리"],
        "core_tickers": ["005930", "000660", "042700", "403870", "039030", "058470", "084370", "240810", "095340", "007660", "000990"],
        "etf_keywords": ["반도체", "AI반도체"],
        "etf_priority_codes": ["396500", "091160", "0167A0"],
        "negative_themes": [],
        "rss_query": "반도체 HBM OR 데이터센터 반도체장비 OR 엔비디아 수혜",
    },
    {
        "id": "POWER_GRID",
        "name": "전력기기 · 초고압변압기 · 전선",
        "icon": "⚡",
        "category": "INFRA",
        "news_keywords": ["전력기기", "변압기", "초고압", "전력망", "송전", "배전", "전선", "데이터센터 전력", "전력설비", "북미 변압기", "ESS"],
        "stock_keywords": ["변압기", "전력기기", "배전반", "차단기", "초고압", "전선", "케이블", "송전", "전력설비", "개폐기"],
        "core_tickers": ["267260", "010120", "298040", "006260", "001440", "103590", "033100", "004560", "015890"],
        "etf_keywords": ["전력", "전력기기", "전력핵심"],
        "etf_priority_codes": ["487240", "0117V0", "487230"],
        "negative_themes": [],
        "rss_query": "전력기기 변압기 수주 OR 초고압 전선 데이터센터 전력",
    },
    {
        "id": "NUCLEAR_SMR",
        "name": "원전 · SMR 대형수주",
        "icon": "☢️",
        "category": "INFRA",
        "news_keywords": ["원전", "원자력", "SMR", "소형모듈원전", "체코 원전", "불가리아 원전", "폴란드 원전", "원전 수주", "원전 계약", "핵융합"],
        "stock_keywords": ["원자력", "원전", "SMR", "발전설비", "증기발생기", "터빈", "계측제어", "원자로"],
        "core_tickers": ["034020", "000720", "052690", "051600", "015760", "083650", "094820", "032820", "105840", "130660"],
        "etf_keywords": ["원자력", "원전", "SMR"],
        "etf_priority_codes": ["0091P0", "0098F0", "434730"],
        "negative_themes": [],
        "rss_query": "원전 수주 OR SMR 계약 OR 원자력 발전",
    },
    {
        "id": "K_DEFENSE",
        "name": "K-방산 대형수출",
        "icon": "🛡️",
        "category": "K_WAVE",
        "news_keywords": ["K방산", "K-방산", "방산", "방위산업", "천궁", "K2 전차", "K9 자주포", "FA-50", "KF-21", "미사일", "유도무기", "군수", "방산 수출", "방산 계약"],
        "stock_keywords": ["방산", "방위산업", "무기", "유도무기", "전차", "자주포", "항공기", "레이더", "함정", "탄약", "군수"],
        "core_tickers": ["012450", "064350", "079550", "047810", "272210", "003570", "013810", "042660", "103140"],
        "etf_keywords": ["방산", "K방산"],
        "etf_priority_codes": ["0080G0", "449450", "463250"],
        "negative_themes": [],
        "rss_query": "K방산 수주 OR 방산 수출 계약 OR 천궁 K2 K9",
    },
    {
        "id": "K_SHIPBUILDING",
        "name": "K-조선 · 해양 · MRO",
        "icon": "🚢",
        "category": "K_WAVE",
        "news_keywords": ["K조선", "K-조선", "조선", "LNG선", "선박 수주", "미 해군", "MRO", "함정 유지보수", "조선기자재", "선박엔진", "해양플랜트"],
        "stock_keywords": ["조선", "선박", "LNG", "선박엔진", "보냉재", "해양플랜트", "함정", "기자재", "프로펠러"],
        "core_tickers": ["329180", "009540", "010140", "042660", "010620", "082740", "071970", "017960", "033500"],
        "etf_keywords": ["조선"],
        "etf_priority_codes": ["466920", "0115D0"],
        "negative_themes": [],
        "rss_query": "조선 수주 LNG선 OR 미 해군 MRO 조선기자재",
    },
    {
        "id": "ROBOT_ACTUATOR",
        "name": "로봇 · 액추에이터 · 부품",
        "icon": "🤖",
        "category": "TECH",
        "news_keywords": ["로봇", "휴머노이드", "액추에이터", "액츄에이터", "감속기", "협동로봇", "옵티머스", "피지컬AI", "로봇부품", "자율주행로봇"],
        "stock_keywords": ["로봇", "액추에이터", "액츄에이터", "감속기", "서보모터", "자동화", "스마트팩토리", "머신비전", "센서"],
        "core_tickers": ["277810", "454910", "108490", "090710", "056080", "098460", "348340", "140860", "317830", "038500"],
        "etf_keywords": ["로봇", "휴머노이드"],
        "etf_priority_codes": ["0148J0", "0177X0", "445290"],
        "negative_themes": [],
        "rss_query": "휴머노이드 로봇 액추에이터 OR 감속기 로봇부품 피지컬AI",
    },
    {
        "id": "SOLID_STATE_BATTERY",
        "name": "전고체전지 · 2차전지 소재",
        "icon": "🔋",
        "category": "TECH",
        "news_keywords": ["전고체", "전고체전지", "전고체배터리", "황화물계", "고체전해질", "2차전지", "양극재", "음극재", "실리콘음극재", "리튬", "전해액", "ESS 배터리"],
        "stock_keywords": ["2차전지", "이차전지", "전고체", "양극재", "음극재", "전해질", "전해액", "분리막", "동박", "리튬", "배터리"],
        "core_tickers": ["006400", "373220", "003670", "247540", "086520", "066970", "278280", "348370", "121600", "005070", "357780"],
        "etf_keywords": ["2차전지", "배터리"],
        "etf_priority_codes": ["462010", "305720"],
        "negative_themes": [],
        "rss_query": "전고체전지 황화물계 OR 2차전지 소재 ESS 배터리",
    },
    {
        "id": "COOLING_HVAC",
        "name": "냉각 · 공조(HVAC) · 액침냉각",
        "icon": "❄️",
        "category": "INFRA",
        "news_keywords": ["냉각", "공조", "HVAC", "액침냉각", "칠러", "냉동공조", "열관리", "데이터센터 냉각", "냉각업체 인수", "에어컨", "히트펌프"],
        "stock_keywords": ["공조", "냉동", "냉각", "칠러", "열교환기", "열관리", "에어컨", "환기", "히트펌프", "냉매", "온도조절"],
        "core_tickers": ["066570", "067170", "006660", "018880", "083450", "396470", "024830", "044340", "011930", "014620"],
        "etf_keywords": ["기계장비", "전력핵심"],
        "etf_priority_codes": ["102960", "487240"],
        "negative_themes": [],
        "rss_query": "냉각업체 인수 공조 OR 액침냉각 데이터센터 칠러 HVAC",
    },
    {
        "id": "OIL_ENERGY_MACRO",
        "name": "유가 · 정유 · 에너지 [정유+ / 항공-]",
        "icon": "🛢️",
        "category": "MACRO",
        "news_keywords": ["유가 급등", "국제유가", "WTI", "브렌트유", "정유", "정제마진", "OPEC", "중동 긴장", "원유", "셰일", "호르무즈"],
        "stock_keywords": ["정유", "석유", "윤활유", "에너지", "원유", "가스", "정제", "LPG"],
        "core_tickers": ["010950", "096770", "078930", "004090", "017940", "000150", "002960"],
        "bearish_keywords_trigger": ["유가 급등", "원유 급등", "중동 확전", "WTI 급등", "호르무즈 봉쇄", "유가 상승"],
        "bearish_stock_keywords": ["항공", "저비용항공", "LCC", "해운", "석유화학", "나프타"],
        "bearish_tickers": ["003490", "020560", "089590", "272450", "091810", "011200", "011170", "009830"],
        "etf_keywords": ["원유", "에너지화학"],
        "etf_priority_codes": ["261220", "139250", "117460"],
        "negative_themes": ["AIRLINE_SHIPPING"],
        "rss_query": "국제유가 급등 정유 OR 정제마진 WTI 항공사",
    },
    {
        "id": "K_FOOD",
        "name": "K-푸드 (글로벌 식품 수출)",
        "icon": "🍜",
        "category": "K_WAVE",
        "news_keywords": ["K푸드", "K-푸드", "라면 수출", "불닭", "김밥 수출", "식품 수출", "만두 수출", "K식품", "미국 식품", "음식료 수출"],
        "stock_keywords": ["식품", "라면", "음료", "제과", "소스", "만두", "김치", "간편식", "HMR", "식자재", "수산", "제분"],
        "core_tickers": ["003230", "004370", "097950", "271560", "007310", "280360", "005300", "049770", "000080", "005180", "145990"],
        "etf_keywords": ["푸드", "필수소비재"],
        "etf_priority_codes": ["438900"],
        "negative_themes": [],
        "rss_query": "K푸드 수출 OR 라면 수출 삼양식품 농심 오리온",
    },
    {
        "id": "K_BEAUTY",
        "name": "K-뷰티 (화장품 · ODM · 미용기기)",
        "icon": "💄",
        "category": "K_WAVE",
        "news_keywords": ["K뷰티", "K-뷰티", "화장품 수출", "인디브랜드", "화장품 ODM", "미용기기", "에스테틱", "스킨부스터", "올리브영", "아마존 화장품"],
        "stock_keywords": ["화장품", "코스메틱", "스킨케어", "미용기기", "에스테틱", "보톡스", "필러", "ODM", "더마", "뷰티"],
        "core_tickers": ["278470", "090430", "192820", "161890", "257720", "214450", "214150", "051900", "241710", "003350", "182400"],
        "etf_keywords": ["화장품", "뷰티"],
        "etf_priority_codes": ["228790", "0008T0", "479850"],
        "negative_themes": [],
        "rss_query": "K뷰티 화장품 수출 OR 미용기기 에이피알 코스맥스 한국콜마",
    },
    {
        "id": "K_POP_ENT",
        "name": "K-POP · 엔터 · 콘텐츠",
        "icon": "🎤",
        "category": "K_WAVE",
        "news_keywords": ["KPOP", "K-POP", "K팝", "엔터", "월드투어", "컴백", "한한령 해제", "중국 공연", "음원", "콘서트", "엔터테인먼트", "K콘텐츠"],
        "stock_keywords": ["엔터테인먼트", "음반", "음원", "공연", "매니지먼트", "드라마", "콘텐츠", "방송", "미디어", "웹툰"],
        "core_tickers": ["352820", "035900", "041510", "122870", "035760", "253450", "036420", "079160"],
        "etf_keywords": ["POP", "엔터", "미디어"],
        "etf_priority_codes": ["475050", "395290", "228810"],
        "negative_themes": [],
        "rss_query": "KPOP 엔터 월드투어 OR 한한령 해제 하이브 JYP 에스엠",
    },
    {
        "id": "K_PHARMA_BIO",
        "name": "K-약국 · K-바이오 · 제약",
        "icon": "💊",
        "category": "K_WAVE",
        "news_keywords": ["K약국", "K-약국", "K바이오", "K-바이오", "기술수출", "비만치료제", "ADC", "신약 승인", "FDA 승인", "임상 성공", "일반의약품", "외국인 약국", "바이오시밀러"],
        "stock_keywords": ["제약", "바이오", "의약품", "신약", "임상", "항체", "비만", "백신", "진단", "의료기기", "약국", "연고", "더마"],
        "core_tickers": ["207940", "068270", "196170", "000100", "128940", "069620", "006280", "145020", "141080", "087010", "000220", "002320", "003090"],
        "etf_keywords": ["바이오", "헬스케어"],
        "etf_priority_codes": ["462900", "364970", "0168K0"],
        "negative_themes": [],
        "rss_query": "K바이오 기술수출 OR 비만치료제 FDA 승인 OR K약국 일반의약품",
    },
    {
        "id": "QUANTUM_PQC",
        "name": "양자내성암호(PQC) · 양자보안 · 양자컴퓨팅",
        "icon": "🔐",
        "category": "TECH",
        "news_keywords": [
            "양자내성암호", "PQC", "양자암호", "양자보안", "양자컴퓨터", "양자컴퓨팅",
            "QKD", "QRNG", "양자난수", "물리적 복제방지", "PUF", "NIST 표준",
            "국정원 검증", "양자통신", "아이온큐", "디웨이브", "리게티", "사이버보안"
        ],
        "stock_keywords": [
            "양자", "암호", "보안", "인증", "VPN", "방화벽", "망연계",
            "제로트러스트", "정보보호", "광전송", "광통신", "사이버보안"
        ],
        "core_tickers": [
            "456010", "115500", "203650", "042510", "356680", "046970",
            "056360", "053300", "158430", "430690", "263860", "053800",
            "115440", "123010", "192250", "232830", "017670", "032640"
        ],
        "etf_keywords": ["양자", "퀀텀", "사이버보안", "보안"],
        "etf_priority_codes": ["0023A0", "498270", "418670", "0020H0", "0023B0"],
        "negative_themes": [],
        "rss_query": "양자내성암호 PQC OR 양자암호 양자보안 OR 양자컴퓨팅 아이씨티케이 케이씨에스 드림시큐리티",
    },
    {
        "id": "AIRLINE_SHIPPING",
        "name": "항공 · 해운 · 물류 [유가/운임 민감]",
        "icon": "✈️",
        "category": "MACRO",
        "news_keywords": ["항공", "여객 수요", "국제선", "유가 하락", "SCFI", "해상운임", "물류", "화물 운임", "저비용항공", "LCC"],
        "stock_keywords": ["항공", "해운", "물류", "운송", "택배", "화물", "항만"],
        "core_tickers": ["003490", "011200", "020560", "089590", "272450", "028670", "000120", "086280"],
        "etf_keywords": ["운송"],
        "etf_priority_codes": ["140710"],
        "negative_themes": [],
        "rss_query": "대한항공 여객 국제선 OR HMM 해상운임 SCFI",
    },
    {
        "id": "AUTO_AUTONOMOUS",
        "name": "자동차 · 자율주행 · 전장부품",
        "icon": "🚗",
        "category": "TECH",
        "news_keywords": ["자율주행", "SDV", "하이브리드", "전기차", "전장부품", "로보택시", "현대차", "기아", "자동차 수출", "완성차"],
        "stock_keywords": ["자동차", "자동차부품", "전장", "자율주행", "차량용", "배터리팩", "브레이크", "조향", "타이어"],
        "core_tickers": ["005380", "000270", "012330", "204320", "011210", "161390", "009150", "011070", "064350"],
        "etf_keywords": ["자동차"],
        "etf_priority_codes": ["466930", "091180", "464600"],
        "negative_themes": [],
        "rss_query": "자율주행 로보택시 OR 현대차 기아 하이브리드 전장부품",
    },
]

THEME_BY_ID: Dict[str, Dict[str, Any]] = {t["id"]: t for t in THEME_DEFINITIONS}

# 확정성 단계 키워드
_STAGE_CONFIRMED_KW = ["체결", "확정", "공시", "수주 성공", "본계약", "최종 승인", "FDA 승인", "인수 완료", "단일판매", "공급계약", "공개매수 개시", "소각 결정"]
_STAGE_MOU_KW = ["우선협상", "MOU", "양해각서", "선정", "예비", "최종 후보", "인수 추진", "계약 임박", "승인 임박", "가계약"]
_STAGE_POSSIBILITY_KW = ["가능성", "추진", "검토", "입찰", "기대감", "전망", "수혜", "부각", "관심", "급등"]

# 긍정 / 부정 방향성 키워드
_POSITIVE_KW = [
    "수주", "계약", "체결", "급등", "상승", "신고가", "목표가 상향", "상향", "호실적",
    "서프라이즈", "흑자전환", "승인", "수출 급증", "사상 최대", "인수", "소각",
    "자기주식취득", "자기주식 취득", "자사주 매입", "배당 확대", "수혜", "강세", "매수",
]
_NEGATIVE_KW = [
    "급락", "하락", "최저가", "신저가", "한파", "약세", "차익실현", "매도", "폭락", "추락",
    "목표가 하향", "하향", "적자", "어닝쇼크", "수주 취소", "계약 해지", "계약해지",
    "유상증자", "전환사채", "교환사채", "신주인수권부사채", "자기주식처분", "자기주식 처분",
    "처분결정", "영업양도", "감자", "오버행", "희석", "불성실공시", "상장폐지", "거래정지",
    "관리종목", "소송", "원가 부담", "악재", "우려", "부진", "둔화", "역성장", "하회", "충격",
]
# 공시·기사 제목에 포함 시 무조건 마이너스(-1, 악재/오버행/희석)로 확정 판정하는 키워드
_FORCE_NEGATIVE_KW = [
    "자기주식처분", "자기주식 처분", "타법인주식및출자증권처분",
    "유상증자", "전환사채", "교환사채", "신주인수권부사채",
    "감자결정", "영업양도", "계약해지", "계약 해지", "수주 취소",
    "어닝쇼크", "불성실공시", "횡령", "배임", "거래정지", "관리종목", "상장폐지",
    "목표가 하향", "최저가", "신저가",
]


# ==============================================================================
# 2. 상장폐지·비활성 종목 자동 감지 및 DB 삭제 (cleanup_delisted_stocks)
# ==============================================================================
def _fetch_live_krx_active_codes() -> set:
    """네이버 금융 KOSPI + KOSDAQ 실시간 시가총액 리스트에서 현재 활성 상장 종목코드 전체를 수집합니다."""
    active_codes = set()
    for market in ("KOSPI", "KOSDAQ"):
        page = 1
        while page <= 35:
            try:
                url = f"https://m.stock.naver.com/api/stocks/marketValue/{market}?page={page}&pageSize=100"
                r = requests.get(url, headers=_HEADERS, timeout=8)
                if r.status_code != 200:
                    break
                js = r.json() or {}
                arr = js.get("stocks") or []
                if not arr:
                    break
                for st in arr:
                    cd = str(st.get("itemCode") or "").strip()
                    nm = str(st.get("stockName") or "").strip()
                    if not cd or not cd.isdigit():
                        continue
                    # 스팩 / 정리매매 / 상장폐지 명칭 제외
                    if any(bad in nm for bad in ("스팩", "정리매매", "상장폐지")):
                        continue
                    active_codes.add(cd)
                if len(arr) < 100:
                    break
                page += 1
            except Exception:
                break
    return active_codes


def cleanup_delisted_stocks() -> Dict[str, Any]:
    """
    네이버 실시간 활성 상장 리스트와 DB(tetris_roe_pbr_screener, stocks)를 대조하여
    상장폐지·정리매매·스팩·시총/주가 0원 종목을 안전하게 삭제합니다.
    """
    active_codes = _fetch_live_krx_active_codes()
    conn = db.get_db_connection()
    c = conn.cursor()

    # 안전장치: 네이버 활성 종목 조회가 1,500개 이상 정상 수집된 경우에만 차집합 삭제 수행
    removed_screener: List[Tuple[str, str]] = []
    removed_stocks: List[str] = []

    try:
        rows = c.execute("SELECT ticker, name, price, market_cap_eok FROM tetris_roe_pbr_screener").fetchall()
    except Exception:
        rows = []

    for r in rows:
        tk = str(r["ticker"] or "").strip()
        clean_tk = tk.replace("KRX:", "").strip()
        nm = str(r["name"] or "").strip()
        pr = float(r["price"] or 0.0)
        mc = float(r["market_cap_eok"] or 0.0)

        is_bad_name = any(bad in nm for bad in ("스팩", "정리매매", "상장폐지"))
        is_zero_dead = (pr <= 0 and mc <= 0)
        is_not_listed = (len(active_codes) >= 1500 and clean_tk.isdigit() and len(clean_tk) == 6 and clean_tk not in active_codes)

        if is_bad_name or is_zero_dead or is_not_listed:
            removed_screener.append((clean_tk, nm))

    if removed_screener:
        del_tks = [x[0] for x in removed_screener]
        for i in range(0, len(del_tks), 200):
            chunk = del_tks[i : i + 200]
            ph = ",".join("?" for _ in chunk)
            c.execute(f"DELETE FROM tetris_roe_pbr_screener WHERE ticker IN ({ph})", chunk)
            c.execute(f"DELETE FROM stocks WHERE ticker IN ({ph}) OR ticker IN ({','.join('?' for _ in chunk)})", chunk + [f"KRX:{x}" for x in chunk])
            removed_stocks.extend(chunk)

    conn.commit()
    remaining_cnt = c.execute("SELECT COUNT(*) FROM tetris_roe_pbr_screener").fetchone()[0]
    conn.close()

    return {
        "success": True,
        "live_krx_active_count": len(active_codes),
        "live_active_count": len(active_codes),
        "removed_count": len(removed_screener),
        "removed_screener_count": len(removed_screener),
        "removed_stocks_count": len(removed_stocks),
        "removed_sample": [{"ticker": t, "name": n} for t, n in removed_screener[:20]],
        "removed_samples": [{"ticker": t, "name": n} for t, n in removed_screener[:20]],
        "remaining_screener_count": int(remaining_cnt),
        "cleaned_at_kst": (datetime.utcnow() + timedelta(hours=9)).strftime("%Y-%m-%d %H:%M:%S KST"),
    }


# ==============================================================================
# 3. 실시간 데이터 수집 (KRX 테마 ETF + 네이버 주요뉴스 + 구글 테마 RSS + OpenDART 공시)
# ==============================================================================
def _fetch_naver_bulk_realtime_quotes(tickers: List[str]) -> Dict[str, Dict[str, float]]:
    """네이버 금융 실시간 벌크 polling API로 최대 수백 종목의 현재가(price) 및 전일대비 등락률(change_pct)을 초고속 조회합니다."""
    clean_list = [str(tk or "").replace("KRX:", "").strip() for tk in tickers]
    clean_list = [tk for tk in dict.fromkeys(clean_list) if tk.isdigit() and len(tk) == 6]
    if not clean_list:
        return {}
    out: Dict[str, Dict[str, float]] = {}
    for i in range(0, len(clean_list), 80):
        chunk = clean_list[i : i + 80]
        try:
            url = f"https://polling.finance.naver.com/api/realtime?query=SERVICE_ITEM:{','.join(chunk)}"
            r = requests.get(url, headers=_HEADERS, timeout=5)
            if r.status_code != 200:
                continue
            areas = ((r.json() or {}).get("result") or {}).get("areas") or []
            for area in areas:
                for d in area.get("datas") or []:
                    cd = str(d.get("cd") or "").strip()
                    nv = float(d.get("nv") or 0.0)
                    cr = abs(float(d.get("cr") or 0.0))
                    rf = str(d.get("rf") or "3")
                    if not cd or nv <= 0:
                        continue
                    if rf in ("1", "2"):
                        signed_cr = round(cr, 2)
                    elif rf in ("4", "5"):
                        signed_cr = round(-cr, 2)
                    else:
                        signed_cr = 0.0
                    out[cd] = {"price": int(round(nv)), "change_pct": signed_cr}
        except Exception:
            continue
    return out


def fetch_live_krx_etf_master() -> List[Dict[str, Any]]:
    """네이버 금융 전체 KRX 상장 ETF(약 1,200개)의 실시간 시세·등락률·거래량·거래대금을 조회합니다."""
    try:
        r = requests.get("https://finance.naver.com/api/sise/etfItemList.nhn", headers=_HEADERS, timeout=10)
        if r.status_code != 200:
            return []
        raw_list = ((r.json() or {}).get("result") or {}).get("etfItemList") or []
        out = []
        for e in raw_list:
            code = str(e.get("itemcode") or "").strip()
            name = str(e.get("itemname") or "").strip()
            if not code or not name:
                continue
            now_val = float(e.get("nowVal") or 0.0)
            chg_rate = float(e.get("changeRate") or 0.0)
            quant = int(e.get("quant") or 0)
            amonut = float(e.get("amonut") or 0.0)  # 백만원 단위
            if now_val <= 0:
                continue
            out.append({
                "code": code,
                "name": name,
                "price": int(round(now_val)),
                "change_pct": round(chg_rate, 2),
                "volume": quant,
                "trading_value_eok": round(amonut / 100.0, 1),  # 억원 환산
                "market_cap_eok": int(e.get("marketSum") or 0),
                "is_leverage_or_inverse": any(x in name for x in ("레버리지", "인버스", "2X", "곱버스")),
            })
        return out
    except Exception as e:
        print(f"[Catalyst] ETF master fetch notice: {e}")
        return []


def _parse_pub_time_hours_ago(pub_str: str) -> float:
    """뉴스/공시 시각 문자열로부터 현재까지 경과 시간(시간 단위)을 계산합니다."""
    if not pub_str:
        return 12.0
    now_utc = datetime.now(timezone.utc)
    s = str(pub_str).strip()
    try:
        dt = email.utils.parsedate_to_datetime(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return max(0.2, (now_utc - dt.astimezone(timezone.utc)).total_seconds() / 3600.0)
    except Exception:
        pass
    for fmt in ("%Y%m%d%H%M%S", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y%m%d", "%Y-%m-%d"):
        try:
            dt = datetime.strptime(s[:len(fmt.replace("%Y", "2026").replace("%m", "01").replace("%d", "01").replace("%H", "00").replace("%M", "00").replace("%S", "00"))], fmt)
            dt_utc = (dt - timedelta(hours=9)).replace(tzinfo=timezone.utc)
            return max(0.2, (now_utc - dt_utc).total_seconds() / 3600.0)
        except Exception:
            continue
    return 18.0


def _format_kst_time(pub_str: str) -> str:
    if not pub_str:
        return (datetime.utcnow() + timedelta(hours=9)).strftime("%Y-%m-%d %H:%M")
    s = str(pub_str).strip()
    try:
        dt = email.utils.parsedate_to_datetime(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        kst = dt.astimezone(timezone(timedelta(hours=9)))
        return kst.strftime("%Y-%m-%d %H:%M")
    except Exception:
        pass
    if len(s) == 8 and s.isdigit():
        return f"{s[:4]}-{s[4:6]}-{s[6:8]} 09:00"
    if len(s) >= 12 and s[:12].isdigit():
        return f"{s[:4]}-{s[4:6]}-{s[6:8]} {s[8:10]}:{s[10:12]}"
    return s[:16]


def _fetch_naver_main_news() -> List[Dict[str, Any]]:
    """네이버 금융 실시간 주요 뉴스를 수집합니다."""
    items: List[Dict[str, Any]] = []
    try:
        r = requests.get(
            "https://m.stock.naver.com/api/news/list?category=mainnews&pageSize=30&page=1",
            headers=_HEADERS,
            timeout=8,
        )
        if r.status_code != 200:
            return []
        arr = r.json()
        if not isinstance(arr, list):
            return []
        for grp in arr:
            sub_list = grp.get("items") if isinstance(grp.get("items"), list) else [grp]
            for it in sub_list:
                title = str(it.get("title") or it.get("tit") or "").strip()
                if not title:
                    continue
                body = str(it.get("body") or it.get("subcontent") or "").strip()
                oid = str(it.get("officeId") or "")
                aid = str(it.get("articleId") or "")
                link = f"https://n.news.naver.com/mnews/article/{oid}/{aid}" if (oid and aid) else "https://finance.naver.com/news/mainnews.naver"
                dt_str = str(it.get("datetime") or it.get("dt") or "")
                office = str(it.get("officeName") or "네이버증권")
                items.append({
                    "source_type": "NEWS",
                    "source_label": office,
                    "title": title,
                    "summary": body[:200],
                    "url": link,
                    "published_at": _format_kst_time(dt_str),
                    "hours_ago": _parse_pub_time_hours_ago(dt_str),
                    "tier_mult": 1.15,
                    "hint_theme": None,
                    "direct_ticker": None,
                })
    except Exception as e:
        print(f"[Catalyst] Naver mainnews notice: {e}")
    return items


def _fetch_google_theme_rss() -> List[Dict[str, Any]]:
    """16대 밸류체인 + 증권사 리포트 목표가 상향 스팟뉴스를 병렬 RSS로 고속 수집합니다."""
    queries: List[Tuple[Optional[str], str, str]] = [
        # (hint_theme, source_type, query)
        (None, "REPORT", "목표가 상향 OR 투자의견 매수 증권사 리포트 주식"),
    ]
    for t in THEME_DEFINITIONS:
        queries.append((t["id"], "NEWS", t["rss_query"]))

    def _fetch_one(args: Tuple[Optional[str], str, str]) -> List[Dict[str, Any]]:
        hint_theme, stype, q = args
        out: List[Dict[str, Any]] = []
        try:
            url = f"https://news.google.com/rss/search?q={quote(q + ' when:7d')}&hl=ko&gl=KR&ceid=KR:ko"
            r = requests.get(url, headers=_HEADERS, timeout=7)
            if r.status_code != 200:
                return []
            root = ET.fromstring(r.content)
            for it in root.findall(".//item")[:14]:
                raw_title = str(it.findtext("title") or "").strip()
                if not raw_title:
                    continue
                # "제목 - 언론사" 분리
                parts = raw_title.rsplit(" - ", 1)
                title = parts[0].strip()
                office = parts[1].strip() if len(parts) == 2 else ("증권사 리포트" if stype == "REPORT" else "스팟뉴스")
                link = str(it.findtext("link") or "").strip()
                pub = str(it.findtext("pubDate") or "").strip()
                is_rep = stype == "REPORT" or any(k in title for k in ("목표가", "투자의견", "증권", "리포트", "커버리지"))
                out.append({
                    "source_type": "REPORT" if is_rep else "NEWS",
                    "source_label": office[:20],
                    "title": title,
                    "summary": "",
                    "url": link,
                    "published_at": _format_kst_time(pub),
                    "hours_ago": _parse_pub_time_hours_ago(pub),
                    "tier_mult": 1.30 if is_rep else 1.05,
                    "hint_theme": hint_theme,
                    "direct_ticker": None,
                })
        except Exception:
            pass
        return out

    all_items: List[Dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for res_list in ex.map(_fetch_one, queries):
            all_items.extend(res_list)
    return all_items


def _fetch_opendart_major_disclosures() -> List[Dict[str, Any]]:
    """OpenDART 최근 7일 공시에서 대형 수주(단일판매·공급계약), M&A, 자사주 소각 등 핵심 촉매 공시를 수집합니다."""
    dart_key = os.getenv("DART_API_KEY", "").strip()
    if not dart_key:
        return []
    out: List[Dict[str, Any]] = []
    important_kw = (
        "단일판매", "공급계약", "합병", "타법인주식", "영업양수", "영업양도",
        "자기주식", "소각", "공개매수", "신규시설투자", "특허", "임상", "품목허가",
        "유상증자", "전환사채", "교환사채", "신주인수권부사채", "감자", "계약해지",
    )
    try:
        now_kst = datetime.utcnow() + timedelta(hours=9)
        bgn = (now_kst - timedelta(days=7)).strftime("%Y%m%d")
        end = now_kst.strftime("%Y%m%d")
        for page_no in (1, 2):
            r = requests.get(
                "https://opendart.fss.or.kr/api/list.json",
                params={"crtfc_key": dart_key, "bgn_de": bgn, "end_de": end, "page_no": page_no, "page_count": 100},
                timeout=8,
            )
            if r.status_code != 200:
                break
            js = r.json() or {}
            if js.get("status") != "000":
                break
            for row in js.get("list") or []:
                stock_code = str(row.get("stock_code") or "").strip()
                if not stock_code or len(stock_code) != 6:
                    continue
                rep_nm = str(row.get("report_nm") or "").strip()
                corp_nm = str(row.get("corp_name") or "").strip()
                if not any(k in rep_nm for k in important_kw):
                    continue
                if "기재정정" in rep_nm and "단일판매" not in rep_nm:
                    continue
                rcept_no = str(row.get("rcept_no") or "").strip()
                rcept_dt = str(row.get("rcept_dt") or end).strip()
                url = f"https://dart.fss.or.kr/dsaf001/main.do?rcpNo={rcept_no}" if rcept_no else "https://dart.fss.or.kr"
                is_corp_specific_cap = any(
                    k in rep_nm
                    for k in ("합병", "타법인주식", "영업양수", "영업양도", "자기주식", "소각", "공개매수", "유상증자", "전환사채", "교환사채", "신주인수권부사채", "감자")
                )
                out.append({
                    "source_type": "DART",
                    "source_label": "OpenDART 공식공시",
                    "title": f"[{corp_nm}] {rep_nm}",
                    "summary": f"{corp_nm}({stock_code}) 주요 경영사항 공시",
                    "url": url,
                    "published_at": _format_kst_time(rcept_dt),
                    "hours_ago": _parse_pub_time_hours_ago(rcept_dt),
                    "tier_mult": 1.50,
                    "hint_theme": None,
                    "direct_only_propagation": is_corp_specific_cap,
                    "direct_ticker": stock_code,
                    "direct_corp_name": corp_nm,
                })
    except Exception as e:
        print(f"[Catalyst] OpenDART fetch notice: {e}")
    return out


# ==============================================================================
# 4. 밸류체인 매핑 · 시간감쇠 스코어링 · DB 반영
# ==============================================================================
def _ensure_screener_momentum_columns(conn: sqlite3.Connection) -> None:
    c = conn.cursor()
    c.execute("PRAGMA table_info(tetris_roe_pbr_screener)")
    cols = {r[1] for r in c.fetchall()}
    add_cols = [
        ("news_momentum_score", "REAL DEFAULT 50.0"),
        ("news_momentum_raw", "REAL DEFAULT 0.0"),
        ("catalyst_themes", "TEXT DEFAULT ''"),
        ("catalyst_summary", "TEXT DEFAULT ''"),
        ("catalyst_updated_at", "TEXT DEFAULT ''"),
    ]
    for col_name, col_def in add_cols:
        if col_name not in cols:
            try:
                c.execute(f"ALTER TABLE tetris_roe_pbr_screener ADD COLUMN {col_name} {col_def}")
            except Exception:
                pass
    conn.commit()


def _load_active_screener_universe() -> Tuple[Dict[str, Dict[str, Any]], Dict[str, str]]:
    """
    tetris_roe_pbr_screener DB에서 상장폐지/스팩을 제외한 전체 활성 상장기업 목록을 로드합니다.
    Returns: (stocks_by_ticker, name_to_ticker)
    """
    conn = db.get_db_connection()
    _ensure_screener_momentum_columns(conn)
    rows = conn.execute(
        """
        SELECT ticker, name, market, sector, sub_sector, business_desc,
               price, market_cap_eok, roe, pbr, div_yield, target_upside_pct,
               foreign_intensity_20d_pct, foreign_intensity_5d_pct, price_change_20d_pct
        FROM tetris_roe_pbr_screener
        WHERE price > 0 AND market_cap_eok > 0
        """
    ).fetchall()
    conn.close()

    by_tk: Dict[str, Dict[str, Any]] = {}
    name_to_tk: Dict[str, str] = {}
    for r in rows:
        tk = str(r["ticker"] or "").replace("KRX:", "").strip()
        nm = str(r["name"] or "").strip()
        if not tk or not nm or any(bad in nm for bad in ("스팩", "정리매매", "상장폐지")):
            continue
        by_tk[tk] = dict(r)
        by_tk[tk]["ticker"] = tk
        if len(nm) >= 2:
            name_to_tk[nm] = tk
    return by_tk, name_to_tk


def _build_theme_stock_memberships(stocks_by_tk: Dict[str, Dict[str, Any]]) -> Dict[str, Dict[str, List[str]]]:
    """
    각 16대 테마별로 [대표 핵심주(core), 1·2차 밸류체인 수혜주(related), 역풍 피해주(bearish)] 종목코드를 매핑합니다.
    """
    memberships: Dict[str, Dict[str, List[str]]] = {}
    for t in THEME_DEFINITIONS:
        tid = t["id"]
        core_set = [tk for tk in t.get("core_tickers", []) if tk in stocks_by_tk]
        bear_set = [tk for tk in t.get("bearish_tickers", []) if tk in stocks_by_tk]
        related_list: List[Tuple[float, str]] = []
        bear_extra: List[Tuple[float, str]] = []
        kws = t.get("stock_keywords", [])
        b_kws = t.get("bearish_stock_keywords", [])

        for tk, st in stocks_by_tk.items():
            blob = f"{st.get('name','')} {st.get('sector','')} {st.get('sub_sector','')} {st.get('business_desc','')}"
            mcap = float(st.get("market_cap_eok") or 0.0)
            if tk not in core_set and kws:
                hits = sum(1 for kw in kws if kw in blob)
                if hits >= 2 or (hits == 1 and any(kw in f"{st.get('sub_sector','')} {st.get('sector','')}" for kw in kws)):
                    related_list.append((hits * 100000.0 + mcap, tk))
            if tk not in bear_set and b_kws:
                bhits = sum(1 for kw in b_kws if kw in blob)
                if bhits >= 1:
                    bear_extra.append((bhits * 100000.0 + mcap, tk))

        related_list.sort(reverse=True)
        bear_extra.sort(reverse=True)
        memberships[tid] = {
            "core": core_set,
            "related": [tk for _, tk in related_list[:25]],
            "bearish": bear_set + [tk for _, tk in bear_extra[:12]],
        }
    return memberships


def _classify_event_item(
    ev: Dict[str, Any],
    name_to_tk: Dict[str, str],
    stocks_by_tk: Dict[str, Dict[str, Any]],
) -> Dict[str, Any]:
    """
    개별 뉴스/리포트/공시에 대해:
    - 매칭 테마(matched_themes)
    - 확정성 단계(stage_label, stage_mult)
    - 방향성(polarity: +1 / -1)
    - 직접 언급 종목(mentioned_tickers)
    - 시간감쇠 적용 중요도(event_score)
    를 산출합니다.
    """
    title = ev.get("title", "")
    text = f"{title} {ev.get('summary', '')}"
    text_low = text.lower()

    # 1. 확정성 단계 판정
    if ev.get("source_type") == "DART" or any(k in text for k in _STAGE_CONFIRMED_KW):
        stage_label = "체결·확정"
        stage_mult = 1.0
    elif any(k in text for k in _STAGE_MOU_KW):
        stage_label = "우선협상·MOU"
        stage_mult = 0.78
    else:
        stage_label = "가능성·모멘텀"
        stage_mult = 0.58

    # 2. 방향성 판정 (자기주식처분·유상증자·CB/BW 발행·최저가 등 강제 악재 우선 판정)
    pos_hits = sum(1 for k in _POSITIVE_KW if k in text)
    neg_hits = sum(1 for k in _NEGATIVE_KW if k in text)
    has_force_neg = any(k in text for k in _FORCE_NEGATIVE_KW)
    if has_force_neg:
        polarity = -1
    elif neg_hits >= 1 and neg_hits >= pos_hits:
        polarity = -1
    else:
        polarity = 1

    # 3. 직접 언급 종목 추출 (DART 직접 종목 우선 + 제목에 등장한 상장사명 매칭)
    mentioned: List[str] = []
    if ev.get("direct_ticker") and ev["direct_ticker"] in stocks_by_tk:
        mentioned.append(ev["direct_ticker"])
    # 리포트 제목 말미의 발행 증권사명("- 대신증권", "- 키움증권" 등)이 추천 종목으로 오매칭되지 않도록 분리
    title_for_match = title.rsplit(" - ", 1)[0].strip() if (" - " in title) else title
    # 시총 상위 및 이름 길이 2자 이상 기업명 제목 매칭 (일반 명사 오매칭 방지)
    ignore_short_names = {"대상", "미래", "신세계", "현대", "삼성", "한화", "대한", "한국", "유진", "동양", "성우", "태양", "제일", "중앙", "남선"}
    for nm, tk in name_to_tk.items():
        if tk in mentioned:
            continue
        # 리포트 기사에서 증권사명이 발행사 인용으로만 등장하는 오매칭 방지
        if ev.get("source_type") == "REPORT" and nm.endswith("증권") and f"- {nm}" in title:
            continue
        if len(nm) >= 3 or (len(nm) == 2 and nm not in ignore_short_names):
            if nm in title_for_match:
                mentioned.append(tk)
                if len(mentioned) >= 4:
                    break

    # 4. 16대 테마 매칭
    matched_themes: List[str] = []
    for t in THEME_DEFINITIONS:
        kws = t["news_keywords"]
        if any(kw.lower() in text_low for kw in kws):
            matched_themes.append(t["id"])
    # 직접 언급 종목이 속한 핵심 테마 연결 (DART 단일판매·공급계약 등)
    if not matched_themes and mentioned:
        for tk in mentioned:
            for t in THEME_DEFINITIONS:
                if tk in t.get("core_tickers", []):
                    matched_themes.append(t["id"])
                    break
    if not matched_themes and ev.get("hint_theme"):
        matched_themes.append(ev["hint_theme"])

    # 유가 급등(정유+ / 항공-) vs 유가 급락·최저(정유- / 항공+) 방향 분기 판정
    is_oil_drop_tailwind = (
        any(k in text for k in ("국제유가", "유가", "WTI", "브렌트", "원유"))
        and any(k in text for k in ("하락", "최저", "급락", "내리막", "뚝", "약세", "안정"))
    )
    is_oil_spike_headwind = (
        not is_oil_drop_tailwind
        and "OIL_ENERGY_MACRO" in matched_themes
        and any(k in text for k in THEME_BY_ID["OIL_ENERGY_MACRO"].get("bearish_keywords_trigger", []))
    )

    # 5. 시간 감쇠(Time-Decay): 반감기 약 4.5일 (108시간)
    hours_ago = float(ev.get("hours_ago") or 12.0)
    decay = math.exp(-0.0065 * min(hours_ago, 360.0))
    tier_mult = float(ev.get("tier_mult") or 1.0)
    raw_impact = round(26.0 * tier_mult * stage_mult * decay * (1.15 if (pos_hits + neg_hits) >= 2 else 1.0), 2)

    return {
        **ev,
        "matched_themes": list(dict.fromkeys(matched_themes))[:3],
        "mentioned_tickers": mentioned,
        "mentioned_names": [stocks_by_tk[tk]["name"] for tk in mentioned if tk in stocks_by_tk],
        "stage_label": stage_label,
        "stage_mult": stage_mult,
        "polarity": polarity,
        "is_oil_spike_headwind": is_oil_spike_headwind,
        "is_oil_drop_tailwind": is_oil_drop_tailwind,
        "impact_score": raw_impact,
        "signed_impact": round(raw_impact * polarity, 2),
    }


def _match_theme_etfs(etf_master: List[Dict[str, Any]], theme: Dict[str, Any]) -> List[Dict[str, Any]]:
    """해당 테마의 대표 상장 ETF 3~5개를 실시간 시세·거래량 기준으로 선정합니다."""
    by_code = {e["code"]: e for e in etf_master}
    picked: List[Dict[str, Any]] = []
    seen = set()

    for code in theme.get("etf_priority_codes", []):
        if code in by_code and code not in seen:
            picked.append(by_code[code])
            seen.add(code)

    kws = [k.lower() for k in theme.get("etf_keywords", [])]
    extra = []
    for e in etf_master:
        if e["code"] in seen or e["is_leverage_or_inverse"]:
            continue
        nm_low = e["name"].lower()
        if any(kw in nm_low for kw in kws):
            extra.append(e)
    extra.sort(key=lambda x: (x["trading_value_eok"], x["volume"]), reverse=True)
    for e in extra[: max(0, 4 - len(picked))]:
        picked.append(e)
        seen.add(e["code"])
    return picked[:4]


def run_catalyst_momentum_scan(clean_delisted: bool = False) -> Dict[str, Any]:
    """
    실시간 뉴스·리포트·OpenDART 공시·KRX 테마 ETF를 통합 스캔하여
    16대 테마 히트보드, 밸류체인 수혜/피해 종목, 실시간 테마 ETF 보드, 종목별 모멘텀 지수를 갱신합니다.
    """
    global _RADAR_CACHE, _RADAR_UPDATED_TS, _REFRESH_RUNNING
    with _STATE_LOCK:
        if _REFRESH_RUNNING and _RADAR_CACHE:
            return _RADAR_CACHE
        _REFRESH_RUNNING = True

    try:
        delist_report = None
        if clean_delisted:
            try:
                delist_report = cleanup_delisted_stocks()
            except Exception as e:
                print(f"[Catalyst] Delist cleanup notice: {e}")

        stocks_by_tk, name_to_tk = _load_active_screener_universe()
        memberships = _build_theme_stock_memberships(stocks_by_tk)

        # 병렬 실시간 소스 수집
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            f_etf = ex.submit(fetch_live_krx_etf_master)
            f_naver = ex.submit(_fetch_naver_main_news)
            f_rss = ex.submit(_fetch_google_theme_rss)
            f_dart = ex.submit(_fetch_opendart_major_disclosures)

            etf_master = f_etf.result()
            raw_events = f_dart.result() + f_naver.result() + f_rss.result()

        # 중복 제목 제거 (정규화 키 기준)
        dedup_events: List[Dict[str, Any]] = []
        seen_titles = set()
        for ev in raw_events:
            norm_t = re.sub(r"\s+", "", str(ev.get("title") or ""))[:36]
            if not norm_t or norm_t in seen_titles:
                continue
            seen_titles.add(norm_t)
            dedup_events.append(_classify_event_item(ev, name_to_tk, stocks_by_tk))

        # 중요도 높은 순으로 정렬
        dedup_events.sort(key=lambda x: (x["impact_score"], -float(x.get("hours_ago", 99))), reverse=True)

        # 테마별 집계 & 종목별 모멘텀 점수 전파
        theme_events: Dict[str, List[Dict[str, Any]]] = {t["id"]: [] for t in THEME_DEFINITIONS}
        stock_direct_pts: Dict[str, float] = {}
        stock_report_pts: Dict[str, float] = {}
        stock_chain_pts: Dict[str, float] = {}
        stock_reasons: Dict[str, List[Dict[str, Any]]] = {}
        stock_themes_map: Dict[str, List[str]] = {}

        def _add_reason(tk: str, ev_obj: Dict[str, Any], role: str, pts: float) -> None:
            lst = stock_reasons.setdefault(tk, [])
            if len(lst) < 10:
                lst.append({
                    "title": ev_obj["title"],
                    "source_type": ev_obj["source_type"],
                    "source_label": ev_obj["source_label"],
                    "stage_label": ev_obj["stage_label"],
                    "published_at": ev_obj["published_at"],
                    "url": ev_obj["url"],
                    "role": role,
                    "points": round(pts, 1),
                })

        for ev in dedup_events:
            # 1) 직접 언급 종목 (Direct / Report)
            for tk in ev["mentioned_tickers"]:
                pts = ev["signed_impact"] * 1.0
                if ev["source_type"] == "REPORT":
                    stock_report_pts[tk] = stock_report_pts.get(tk, 0.0) + pts
                else:
                    stock_direct_pts[tk] = stock_direct_pts.get(tk, 0.0) + pts
                _add_reason(tk, ev, "직접 공시/리포트" if ev["source_type"] in ("DART", "REPORT") else "직접 뉴스", pts)

            # 2) 테마별 이벤트 귀속 & 밸류체인 전파
            # 개별 기업의 고유 자본/지배구조 공시(자기주식처분, 유상증자, 타사 합병 등)는 해당 기업에만 직접 반영하고 무관한 타사(LG, SK 등)로 전파하지 않음
            direct_only = bool(ev.get("direct_only_propagation"))
            for tid in ev["matched_themes"]:
                if tid not in theme_events:
                    continue
                theme_events[tid].append(ev)
                if direct_only:
                    continue
                t_name = THEME_BY_ID[tid]["name"]
                mem = memberships.get(tid, {"core": [], "related": [], "bearish": []})

                # 유가 하락 뉴스 시: 정유 테마는 역풍(-), 항공·운송 테마는 원가절감 수혜(+)로 정확히 반전
                eff_signed = ev["signed_impact"]
                if ev.get("is_oil_drop_tailwind"):
                    if tid == "OIL_ENERGY_MACRO":
                        eff_signed = -abs(ev["impact_score"])
                    elif tid == "AIRLINE_SHIPPING":
                        eff_signed = abs(ev["impact_score"])

                # 핵심 대표주 (0.45x 전파)
                for tk in mem["core"]:
                    if tk in ev["mentioned_tickers"]:
                        continue
                    pts = eff_signed * 0.45
                    stock_chain_pts[tk] = stock_chain_pts.get(tk, 0.0) + pts
                    if t_name not in stock_themes_map.setdefault(tk, []):
                        stock_themes_map[tk].append(t_name)
                    if abs(pts) >= 5.0:
                        _add_reason(tk, ev, f"[{t_name}] 핵심 밸류체인", pts)

                # 1·2차 부품/소재 관련주 (0.28x 전파)
                for tk in mem["related"]:
                    if tk in ev["mentioned_tickers"]:
                        continue
                    pts = eff_signed * 0.28
                    stock_chain_pts[tk] = stock_chain_pts.get(tk, 0.0) + pts
                    if t_name not in stock_themes_map.setdefault(tk, []):
                        stock_themes_map[tk].append(t_name)
                    if abs(pts) >= 4.0:
                        _add_reason(tk, ev, f"[{t_name}] 2차 부품·소재 전파", pts)

                # 유가 급등 등 역풍 피해주 (-0.42x 역전파)
                if ev.get("is_oil_spike_headwind") and mem.get("bearish"):
                    for tk in mem["bearish"]:
                        pts = -abs(ev["impact_score"]) * 0.42
                        stock_chain_pts[tk] = stock_chain_pts.get(tk, 0.0) + pts
                        if "유가급등 역풍(원가부담)" not in stock_themes_map.setdefault(tk, []):
                            stock_themes_map[tk].append("유가급등 역풍(원가부담)")
                        _add_reason(tk, ev, "⚠️ 유가급등 원가 역풍", pts)

        # 종목별 최종 모멘텀 지수 산출 (raw: -100 ~ +100, norm_score: 0 ~ 100 [중립 50])
        stock_momentum_map: Dict[str, Dict[str, Any]] = {}
        touched_tickers = set(stock_direct_pts.keys()) | set(stock_report_pts.keys()) | set(stock_chain_pts.keys())

        for tk in touched_tickers:
            d_pt = max(-60.0, min(60.0, stock_direct_pts.get(tk, 0.0)))
            r_pt = max(-45.0, min(45.0, stock_report_pts.get(tk, 0.0)))
            c_pt = max(-55.0, min(55.0, stock_chain_pts.get(tk, 0.0)))
            # 비선형 포화(tanh)로 극단값 방지, 자연스러운 -100 ~ +100 분포 생성
            raw_sum = d_pt + r_pt + c_pt
            raw_score = round(100.0 * math.tanh(raw_sum / 68.0), 1)
            norm_score = round(max(0.0, min(100.0, 50.0 + raw_score * 0.5)), 1)

            # 소속 테마 보강
            themes_for_tk = list(stock_themes_map.get(tk, []))
            if not themes_for_tk:
                for t in THEME_DEFINITIONS:
                    if tk in memberships.get(t["id"], {}).get("core", []):
                        themes_for_tk.append(t["name"])
            themes_str = " · ".join(themes_for_tk[:3])
            reasons_sorted = sorted(stock_reasons.get(tk, []), key=lambda x: abs(x["points"]), reverse=True)[:8]
            top_summary = reasons_sorted[0]["title"][:68] if reasons_sorted else (themes_str or "밸류체인 모멘텀")

            stock_momentum_map[tk] = {
                "ticker": tk,
                "name": stocks_by_tk[tk]["name"] if tk in stocks_by_tk else tk,
                "score": norm_score,
                "raw_score": raw_score,
                "direction": "BULLISH" if raw_score >= 12 else ("BEARISH" if raw_score <= -12 else "NEUTRAL"),
                "direct_score": round(d_pt, 1),
                "report_score": round(r_pt, 1),
                "chain_score": round(c_pt, 1),
                "themes": themes_for_tk[:3],
                "themes_str": themes_str,
                "summary": top_summary,
                "reasons": reasons_sorted,
            }

        # 16대 테마 히트보드 + 밸류체인 종목 + 실시간 테마 ETF 매칭 결과 구성
        themes_board: List[Dict[str, Any]] = []
        all_theme_etfs_map: Dict[str, Dict[str, Any]] = {}

        # 테마 소속 전체 종목 실시간 현재가·전일대비 등락률 일괄 조회 (네이버 벌크 실시간 API)
        all_needed_tickers: List[str] = []
        for t in THEME_DEFINITIONS:
            mem_t = memberships.get(t["id"], {"core": [], "related": [], "bearish": []})
            all_needed_tickers.extend(mem_t["core"])
            all_needed_tickers.extend(mem_t["related"][:14])
            all_needed_tickers.extend(mem_t["bearish"][:10])
        live_quote_map = _fetch_naver_bulk_realtime_quotes(list(dict.fromkeys(all_needed_tickers)))

        for t_idx, t in enumerate(THEME_DEFINITIONS, start=1):
            tid = t["id"]
            theme_code = f"T{t_idx:02d}"
            t_evs = theme_events.get(tid, [])
            t_etfs = _match_theme_etfs(etf_master, t)
            for ef in t_etfs:
                all_theme_etfs_map[ef["code"]] = {
                    **ef,
                    "theme_id": tid,
                    "theme_code": theme_code,
                    "theme_name": t["name"],
                    "theme_icon": t["icon"],
                }

            etf_avg_chg = round(sum(e["change_pct"] for e in t_etfs) / len(t_etfs), 2) if t_etfs else 0.0
            ev_sum = sum(e["signed_impact"] for e in t_evs[:15])
            ev_count = len(t_evs)
            dart_cnt = sum(1 for e in t_evs if e["source_type"] == "DART")
            report_cnt = sum(1 for e in t_evs if e["source_type"] == "REPORT")
            confirmed_cnt = sum(1 for e in t_evs if e["stage_label"] == "체결·확정")

            # 테마 모멘텀 지수 (0 ~ 100): 뉴스·리포트·공시 강도 + 실시간 테마 ETF 가격 반응 결합
            news_component = 50.0 + 42.0 * math.tanh(ev_sum / 95.0)
            etf_component = max(-10.0, min(10.0, etf_avg_chg * 1.8))
            theme_score = round(max(5.0, min(99.0, news_component + etf_component)), 1)

            mem = memberships.get(tid, {"core": [], "related": [], "bearish": []})

            def _pack_stock(tk: str, role_label: str) -> Optional[Dict[str, Any]]:
                st = stocks_by_tk.get(tk)
                if not st:
                    return None
                mm = stock_momentum_map.get(tk)
                lq = live_quote_map.get(tk)
                eff_price = int(lq["price"]) if (lq and lq.get("price", 0) > 0) else int(round(float(st.get("price") or 0)))
                eff_chg_pct = round(float(lq["change_pct"]), 2) if lq is not None else None
                return {
                    "ticker": tk,
                    "name": st["name"],
                    "market": st.get("market") or "코스피",
                    "sector": st.get("sub_sector") or st.get("sector") or "",
                    "price": eff_price,
                    "change_pct": eff_chg_pct,
                    "market_cap_eok": int(round(float(st.get("market_cap_eok") or 0))),
                    "roe": round(float(st.get("roe") or 0), 1),
                    "pbr": round(float(st.get("pbr") or 0), 2),
                    "div_yield": round(float(st.get("div_yield") or 0), 2),
                    "foreign_20d": round(float(st.get("foreign_intensity_20d_pct") or 0), 2),
                    "price_chg_20d": round(float(st.get("price_change_20d_pct") or 0), 1),
                    "momentum_score": mm["score"] if mm else 50.0,
                    "momentum_raw": mm["raw_score"] if mm else 0.0,
                    "role": role_label,
                    "top_catalyst": mm["summary"] if mm else "",
                }

            core_stocks = [x for x in (_pack_stock(tk, "핵심 대표주") for tk in mem["core"]) if x]
            related_stocks = [x for x in (_pack_stock(tk, "1·2차 부품/소재") for tk in mem["related"][:14]) if x]
            bearish_stocks = [x for x in (_pack_stock(tk, "⚠️ 역풍/피해주") for tk in mem["bearish"][:10]) if x]

            core_stocks.sort(key=lambda x: (x["momentum_score"], x["market_cap_eok"]), reverse=True)
            related_stocks.sort(key=lambda x: (x["momentum_score"], x["market_cap_eok"]), reverse=True)
            bearish_stocks.sort(key=lambda x: x["momentum_score"])

            all_theme_tickers = list(dict.fromkeys(mem["core"] + mem["related"] + mem["bearish"]))

            themes_board.append({
                "id": tid,
                "theme_code": theme_code,
                "name": t["name"],
                "icon": t["icon"],
                "category": t["category"],
                "momentum_score": theme_score,
                "etf_avg_change_pct": etf_avg_chg,
                "event_count": ev_count,
                "dart_count": dart_cnt,
                "report_count": report_cnt,
                "confirmed_count": confirmed_cnt,
                "headline": t_evs[0]["title"] if t_evs else f"{t['name']} 관련 실시간 모니터링 중",
                "etfs": t_etfs,
                "all_tickers": all_theme_tickers,
                "core_stocks": core_stocks[:10],
                "related_stocks": related_stocks[:12],
                "bearish_stocks": bearish_stocks[:8],
                "events": t_evs[:12],
            })

        themes_board.sort(key=lambda x: (x["momentum_score"], x["event_count"]), reverse=True)

        # 스팟뉴스 연동 테마 ETF 전체 관찰 리스트 (거래대금·등락률 기준 정렬)
        spot_theme_etfs = sorted(
            all_theme_etfs_map.values(),
            key=lambda x: (abs(x["change_pct"]) >= 1.5, x["change_pct"], x["trading_value_eok"]),
            reverse=True,
        )

        # tetris_roe_pbr_screener DB에 종목별 모멘텀 지수 일괄 업데이트
        now_kst_str = (datetime.utcnow() + timedelta(hours=9)).strftime("%Y-%m-%d %H:%M:%S KST")
        try:
            conn = db.get_db_connection()
            _ensure_screener_momentum_columns(conn)
            c = conn.cursor()
            # 먼저 기본 중립(50.0) 초기화 후 최신 스캔 종목 일괄 반영
            c.execute(
                "UPDATE tetris_roe_pbr_screener SET news_momentum_score = 50.0, news_momentum_raw = 0.0, catalyst_themes = '', catalyst_summary = '', catalyst_updated_at = ?",
                (now_kst_str,),
            )
            upd_rows = [
                (
                    mm["score"],
                    mm["raw_score"],
                    mm["themes_str"],
                    mm["summary"],
                    now_kst_str,
                    tk,
                )
                for tk, mm in stock_momentum_map.items()
            ]
            if upd_rows:
                c.executemany(
                    """
                    UPDATE tetris_roe_pbr_screener
                    SET news_momentum_score = ?,
                        news_momentum_raw = ?,
                        catalyst_themes = ?,
                        catalyst_summary = ?,
                        catalyst_updated_at = ?
                    WHERE ticker = ?
                    """,
                    upd_rows,
                )
            conn.commit()
            conn.close()
        except Exception as db_err:
            print(f"[Catalyst] DB momentum update notice: {db_err}")

        # 상위 모멘텀 종목 랭킹 (수혜 TOP 20 / 역풍 리스크 TOP 10)
        ranked_bullish = sorted(
            [
                {
                    **mm,
                    "price": int(round(float(stocks_by_tk[tk].get("price") or 0))),
                    "market": stocks_by_tk[tk].get("market") or "코스피",
                    "sector": stocks_by_tk[tk].get("sub_sector") or stocks_by_tk[tk].get("sector") or "",
                    "roe": round(float(stocks_by_tk[tk].get("roe") or 0), 1),
                    "pbr": round(float(stocks_by_tk[tk].get("pbr") or 0), 2),
                }
                for tk, mm in stock_momentum_map.items()
                if tk in stocks_by_tk and mm["raw_score"] > 0
            ],
            key=lambda x: (x["score"], x["raw_score"]),
            reverse=True,
        )[:25]

        ranked_bearish = sorted(
            [
                {
                    **mm,
                    "price": int(round(float(stocks_by_tk[tk].get("price") or 0))),
                    "market": stocks_by_tk[tk].get("market") or "코스피",
                    "sector": stocks_by_tk[tk].get("sub_sector") or stocks_by_tk[tk].get("sector") or "",
                }
                for tk, mm in stock_momentum_map.items()
                if tk in stocks_by_tk and mm["raw_score"] < -5
            ],
            key=lambda x: x["raw_score"],
        )[:12]

        result = {
            "updated_at_kst": now_kst_str,
            "total_events": len(dedup_events),
            "dart_events_count": sum(1 for e in dedup_events if e["source_type"] == "DART"),
            "report_events_count": sum(1 for e in dedup_events if e["source_type"] == "REPORT"),
            "news_events_count": sum(1 for e in dedup_events if e["source_type"] == "NEWS"),
            "scored_stocks_count": len(stock_momentum_map),
            "active_universe_count": len(stocks_by_tk),
            "delist_cleanup": delist_report,
            "themes": themes_board,
            "spot_theme_etfs": spot_theme_etfs,
            "top_bullish_stocks": ranked_bullish,
            "top_bearish_stocks": ranked_bearish,
            "recent_events": dedup_events[:80],
            "stock_momentum_index": {
                tk: {
                    "score": mm["score"],
                    "raw_score": mm["raw_score"],
                    "direction": mm["direction"],
                    "direct_score": mm["direct_score"],
                    "report_score": mm["report_score"],
                    "chain_score": mm["chain_score"],
                    "themes": mm["themes"],
                    "summary": mm["summary"],
                    "reasons": mm["reasons"][:6],
                }
                for tk, mm in stock_momentum_map.items()
            },
        }

        with _STATE_LOCK:
            _RADAR_CACHE = result
            _RADAR_UPDATED_TS = time.time()

        try:
            with open(CACHE_PATH, "w", encoding="utf-8") as f:
                json.dump(result, f, ensure_ascii=False)
        except Exception:
            pass

        return result
    finally:
        with _STATE_LOCK:
            _REFRESH_RUNNING = False


def get_catalyst_radar(force_refresh: bool = False, max_age_sec: int = 900) -> Dict[str, Any]:
    """캐시된 모멘텀 레이더 데이터를 반환하고, 만료(기본 15분) 또는 강제 갱신 시 재스캔합니다."""
    global _RADAR_CACHE, _RADAR_UPDATED_TS
    if not force_refresh:
        with _STATE_LOCK:
            if _RADAR_CACHE and (time.time() - _RADAR_UPDATED_TS) < max_age_sec:
                return _RADAR_CACHE
        if not _RADAR_CACHE and os.path.exists(CACHE_PATH):
            try:
                mtime = os.path.getmtime(CACHE_PATH)
                with open(CACHE_PATH, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                if isinstance(loaded, dict) and loaded.get("themes"):
                    with _STATE_LOCK:
                        _RADAR_CACHE = loaded
                        _RADAR_UPDATED_TS = mtime
                    if (time.time() - mtime) < max_age_sec:
                        return loaded
            except Exception:
                pass
    return run_catalyst_momentum_scan(clean_delisted=False)


def get_stock_catalyst_detail(ticker: str) -> Dict[str, Any]:
    """
    종목조회(StockDashboard)용 개별 종목 뉴스·리포트·밸류체인 모멘텀 심층 분석 데이터를 반환합니다.
    - 캐시된 밸류체인/이벤트 모멘텀 + 해당 종목 실시간 네이버 증권사 리포트(researches) 결합
    """
    clean_tk = str(ticker or "").replace("KRX:", "").strip()
    radar = get_catalyst_radar(force_refresh=False, max_age_sec=1800)
    idx_map = radar.get("stock_momentum_index") or {}
    base_mm = idx_map.get(clean_tk)

    # 개별 종목 실시간 네이버 증권사 리포트 & 종목뉴스 보강
    live_reports: List[Dict[str, Any]] = []
    if clean_tk.isdigit() and len(clean_tk) == 6:
        try:
            r = requests.get(f"https://m.stock.naver.com/api/stock/{clean_tk}/integration", headers=_HEADERS, timeout=5)
            if r.status_code == 200:
                js = r.json() or {}
                for rep in (js.get("researches") or [])[:6]:
                    rid = rep.get("id")
                    live_reports.append({
                        "title": str(rep.get("tit") or "").strip(),
                        "broker": str(rep.get("bnm") or "증권사").strip(),
                        "date": str(rep.get("wdt") or "").strip(),
                        "url": f"https://m.stock.naver.com/domestic/stock/{clean_tk}/research/{rid}" if rid else f"https://finance.naver.com/item/main.naver?code={clean_tk}",
                    })
        except Exception:
            pass

    # 관련 테마 및 연동 테마 ETF 추출
    matched_themes_meta: List[Dict[str, Any]] = []
    related_etfs: List[Dict[str, Any]] = []
    seen_etf = set()
    for th in radar.get("themes") or []:
        t_tks = (
            [s["ticker"] for s in th.get("core_stocks") or []]
            + [s["ticker"] for s in th.get("related_stocks") or []]
            + [s["ticker"] for s in th.get("bearish_stocks") or []]
        )
        if clean_tk in t_tks or (base_mm and th["name"] in (base_mm.get("themes") or [])):
            matched_themes_meta.append({
                "id": th["id"],
                "name": th["name"],
                "icon": th["icon"],
                "momentum_score": th["momentum_score"],
                "etf_avg_change_pct": th["etf_avg_change_pct"],
            })
            for ef in th.get("etfs") or []:
                if ef["code"] not in seen_etf:
                    related_etfs.append(ef)
                    seen_etf.add(ef["code"])

    # 리포트 빈도 가점 보강 (최근 리포트 2건 이상이면 보고서 모멘텀 반영)
    report_bonus = min(15.0, len(live_reports) * 3.5)
    if base_mm:
        score = min(100.0, round(float(base_mm["score"]) + (report_bonus * 0.25 if float(base_mm["report_score"]) == 0 else 0.0), 1))
        raw_score = float(base_mm["raw_score"])
        direct_score = float(base_mm["direct_score"])
        report_score = round(float(base_mm["report_score"]) + (report_bonus if float(base_mm["report_score"]) == 0 else 0.0), 1)
        chain_score = float(base_mm["chain_score"])
        reasons = list(base_mm.get("reasons") or [])
        summary = base_mm.get("summary") or ""
    else:
        raw_score = round(report_bonus, 1)
        score = round(min(100.0, 50.0 + raw_score * 0.5), 1)
        direct_score = 0.0
        report_score = round(report_bonus, 1)
        chain_score = 0.0
        reasons = []
        summary = live_reports[0]["title"] if live_reports else (matched_themes_meta[0]["name"] if matched_themes_meta else "특이 촉매 대기중")

    direction = "BULLISH" if score >= 58 else ("BEARISH" if score <= 42 else "NEUTRAL")

    return {
        "ticker": clean_tk,
        "score": score,
        "raw_score": raw_score,
        "direction": direction,
        "direction_label": "🔥 강한 수혜 모멘텀" if score >= 70 else ("📈 긍정 모멘텀" if score >= 58 else ("⚠️ 역풍·리스크 주의" if score <= 42 else "➖ 중립")),
        "direct_score": direct_score,
        "report_score": report_score,
        "chain_score": chain_score,
        "summary": summary,
        "themes": matched_themes_meta[:4],
        "related_etfs": related_etfs[:4],
        "reasons": reasons[:6],
        "analyst_reports": live_reports[:5],
        "updated_at_kst": radar.get("updated_at_kst", ""),
    }


def ensure_catalyst_background_worker() -> None:
    """장중 15분마다(비장중 30분마다) 뉴스·리포트·테마ETF 모멘텀을 백그라운드 자동 갱신합니다."""
    global _BG_WORKER_STARTED
    with _STATE_LOCK:
        if _BG_WORKER_STARTED:
            return
        _BG_WORKER_STARTED = True

    def _loop():
        time.sleep(15)
        while True:
            try:
                get_catalyst_radar(force_refresh=True)
            except Exception as e:
                print(f"[Catalyst BG] Refresh notice: {e}")
            now_kst = datetime.utcnow() + timedelta(hours=9)
            in_market = now_kst.weekday() < 5 and (8 <= now_kst.hour <= 16)
            time.sleep(900 if in_market else 1800)

    t = threading.Thread(target=_loop, daemon=True)
    t.start()
