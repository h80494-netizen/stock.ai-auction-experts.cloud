import os
import re
import time
import json
import sqlite3
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from typing import Dict, List, Optional, Tuple

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
FOREIGN_DB_PATH = os.path.join(DATA_DIR, "foreign_targets.db")
CACHE_TTL_SECONDS = 6 * 3600  # 6시간 캐시

# 주요 외국계 증권사(IB) 정규화 매핑 (정규명 -> 별칭 목록)
FOREIGN_BROKERS: Dict[str, List[str]] = {
    "모건스탠리": ["모건스탠리", "모건 스탠리", "Morgan Stanley"],
    "골드만삭스": ["골드만삭스", "골드만 삭스", "Goldman Sachs", "골드만"],
    "번스타인": ["번스타인", "AB번스타인", "Bernstein"],
    "JP모건": ["JP모건", "J.P.모건", "제이피모건", "JP모간", "JPMorgan", "JP Morgan", "J.P. Morgan"],
    "씨티증권": ["씨티그룹", "씨티증권", "씨티은행", "씨티글로벌", "씨티", "Citigroup", "Citi"],
    "노무라": ["노무라증권", "노무라", "Nomura"],
    "UBS": ["UBS", "유비에스"],
    "맥쿼리": ["맥쿼리증권", "맥쿼리", "Macquarie"],
    "CLSA": ["CLSA", "씨엘에스에이"],
    "바클레이스": ["바클레이스", "바클레이즈", "Barclays"],
    "뱅크오브아메리카": ["뱅크오브아메리카", "BoA", "BofA", "메릴린치", "Bank of America"],
    "HSBC": ["HSBC"],
    "제프리스": ["제프리스", "Jefferies"],
    "도이치방크": ["도이치방크", "도이치증권", "Deutsche Bank"],
    "다이와": ["다이와증권", "다이와", "Daiwa"],
    "미즈호": ["미즈호증권", "미즈호", "Mizuho"],
    "BNP파리바": ["BNP파리바", "BNP Paribas"],
    "소시에테제네랄": ["소시에테제네랄", "Societe Generale"],
}

# 한국 주요 대형주 기사 축약 별칭 (동시 보도 기사에서 타 종목 목표가 오인식 차단용)
STOCK_ALIAS_MAP: Dict[str, List[str]] = {
    "000660": ["SK하이닉스", "SK하닉", "에스케이하이닉스", "하이닉스", "하닉", "닉스"],
    "005930": ["삼성전자", "삼전"],
    "005380": ["현대차", "현대자동차"],
    "000270": ["기아", "기아차"],
    "373220": ["LG에너지솔루션", "LG엔솔", "엘지엔솔"],
    "035420": ["NAVER", "네이버"],
    "035720": ["카카오"],
    "068270": ["셀트리온"],
    "207940": ["삼성바이오로직스", "삼바", "삼성바이오"],
    "005490": ["POSCO홀딩스", "포스코홀딩스", "포스코"],
    "006400": ["삼성SDI", "삼성에스디아이"],
    "051910": ["LG화학", "엘지화학"],
    "009150": ["삼성전기"],
    "012450": ["한화에어로스페이스", "한화에어로"],
    "329180": ["HD현대중공업", "현대중공업"],
    "042660": ["한화오션"],
    "034020": ["두산에너빌리티", "두산에너"],
    "105560": ["KB금융"],
    "055550": ["신한지주"],
    "028260": ["삼성물산"],
    "012330": ["현대모비스"],
    "003670": ["포스코퓨처엠"],
    "086520": ["에코프로"],
    "247540": ["에코프로비엠"],
    "066570": ["LG전자"],
    "000810": ["삼성화재"],
    "032830": ["삼성생명"],
    "015760": ["한국전력", "한전"],
}

# 축약 접미사 매핑 (예: "470만닉스", "67만전자")
SHORTHAND_SUFFIX_TO_CODE: Dict[str, str] = {
    "닉스": "000660",
    "하닉": "000660",
    "전자": "005930",
    "삼전": "005930",
}

_MEM_CACHE: Dict[str, Tuple[float, List[dict]]] = {}


def _init_db():
    os.makedirs(DATA_DIR, exist_ok=True)
    conn = sqlite3.connect(FOREIGN_DB_PATH)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS foreign_broker_cache (
            ticker TEXT PRIMARY KEY,
            stock_name TEXT,
            fetched_at REAL,
            payload_json TEXT
        )
        """
    )
    conn.commit()
    conn.close()


def _get_stock_aliases(code: str, stock_name: str) -> List[str]:
    aliases: List[str] = []
    if code in STOCK_ALIAS_MAP:
        aliases.extend(STOCK_ALIAS_MAP[code])
    clean_name = str(stock_name or "").strip()
    if clean_name:
        if clean_name not in aliases:
            aliases.insert(0, clean_name)
        no_sp = clean_name.replace(" ", "")
        if no_sp and no_sp not in aliases:
            aliases.append(no_sp)
    # 긴 별칭 우선 매칭
    return sorted(set(a for a in aliases if len(a) >= 2), key=len, reverse=True)


def _find_brokers_with_pos(title: str) -> List[Tuple[int, str]]:
    found: Dict[str, int] = {}
    t_low = title.lower()
    for canon, alias_list in FOREIGN_BROKERS.items():
        best_pos = None
        for al in alias_list:
            idx = t_low.find(al.lower())
            if idx != -1:
                if best_pos is None or idx < best_pos:
                    best_pos = idx
        if best_pos is not None:
            found[canon] = best_pos
    return sorted([(pos, name) for name, pos in found.items()], key=lambda x: x[0])


def _extract_krw_candidates(title: str, code: str) -> List[Tuple[int, float, str]]:
    """
    기사 제목에서 (문자위치, 원화금액, 원본매치) 리스트를 추출합니다.
    - '160만원', '195만 원', '23.5만원', '15만5천원', '1,950,000원'
    - '470만닉스' / '67만전자' 등은 해당 종목 코드일 때만 허용
    - '코스피 1만', '20조', '40%' 등은 원화 표기 부재로 자동 배제
    """
    results: List[Tuple[int, float, str]] = []
    used_spans: List[Tuple[int, int]] = []

    def _overlaps(s: int, e: int) -> bool:
        return any(not (e <= us or s >= ue) for us, ue in used_spans)

    # 1) N만 M천원 / N만 M원 / N.M만원 / N만원
    for m in re.finditer(
        r"(\d{1,4}(?:\.\d{1,2})?)\s*만\s*(?:(\d{1,4})\s*천\s*)?(?:(\d{1,4})\s*)?원",
        title,
    ):
        s, e = m.span()
        if _overlaps(s, e):
            continue
        # '만원대' 처럼 범위 추측만 있는 경우 제외할지 여부:
        # 정확 수치가 없고 '200만원대'만 있을 수 있으므로 플래그로 구분하되 우선순위를 낮춤
        man = float(m.group(1))
        extra_cheon = float(m.group(2)) * 1000.0 if m.group(2) else 0.0
        extra_won = float(m.group(3)) if m.group(3) else 0.0
        # 예: "23만5000원" -> extra_won=5000, "23만5천원" -> extra_cheon=5000
        val = man * 10000.0 + extra_cheon + extra_won
        if val >= 1000:
            results.append((s, round(val), m.group(0)))
            used_spans.append((s, e))

    # 2) N,NNN,NNN원 (콤마 포함 원화 표기)
    for m in re.finditer(r"(\d{1,3}(?:,\d{3})+)\s*원", title):
        s, e = m.span()
        if _overlaps(s, e):
            continue
        val = float(m.group(1).replace(",", ""))
        if val >= 1000:
            results.append((s, round(val), m.group(0)))
            used_spans.append((s, e))

    # 3) "350만→200만원" 처럼 앞쪽 숫자 뒤에 '만→'이 붙은 경우: 뒤쪽 숫자는 이미 매칭됨
    # 4) 한국 증시 관용어 ("470만닉스", "67만전자") -> 해당 종목 코드 일치 시에만 허용
    for m in re.finditer(r"(\d{2,4})\s*만(닉스|하닉|전자|삼전)", title):
        s, e = m.span()
        if _overlaps(s, e):
            continue
        suf = m.group(2)
        if SHORTHAND_SUFFIX_TO_CODE.get(suf) == code:
            val = float(m.group(1)) * 10000.0
            results.append((s, round(val), m.group(0)))
            used_spans.append((s, e))

    results.sort(key=lambda x: x[0])
    return results


def _detect_action(title: str) -> str:
    if any(k in title for k in ["대폭 하향", "급하향", "줄하향", "하향", "낮춰", "낮췄", "축소", "↓", "반토막", "경고"]):
        return "하향"
    if any(k in title for k in ["대폭 상향", "상향", "높여", "높였", "올려", "올렸", "↑", "눈높이 상향"]):
        return "상향"
    if any(k in title for k in ["유지", "현행"]):
        return "유지"
    return "제시"


def _parse_pubdate_kst(pub_str: str) -> Optional[str]:
    if not pub_str:
        return None
    try:
        dt = parsedate_to_datetime(pub_str)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        kst = dt.astimezone(timezone(timedelta(hours=9)))
        return kst.strftime("%Y-%m-%d")
    except Exception:
        return None


def _is_valid_price(val: float, current_price: float) -> bool:
    if val <= 0:
        return False
    if current_price and current_price > 0:
        # 현재가 대비 0.35배 ~ 4.2배 범위만 허용 (타 종목 가격 혼입 차단)
        return (current_price * 0.35) <= val <= (current_price * 4.2)
    return 1000 <= val <= 20_000_000


def _is_retracted_or_old_price(title: str, pos: int, matched_str: str) -> bool:
    """'350만원 간다더니', '470만닉스 외치던', '470만닉스 목표 철회' 등 과거 철회/회고 목표가 제외"""
    after = title[pos + len(matched_str) : pos + len(matched_str) + 22]
    before = title[max(0, pos - 12) : pos]
    if any(k in after for k in ["간다더니", "부르더니", "외치더니", "했다더니", "더니", "외치던", "부르던", "철회", "포기", "접은", "접고"]):
        return True
    if any(k in before for k in ["기존 ", "종전 ", "당초 "]):
        return True
    return False


def _belongs_to_other_stock_clause(title: str, code: str, stock_aliases: List[str], broker_pos: int, price_pos: int) -> bool:
    """
    '현대차 랠리에 ... UBS 100만원 콜에도 SK하이닉스는 하락' 처럼
    브로커/가격 구절이 명확히 타 종목(예: SK하이닉스)과 결합된 경우 오매핑을 방지합니다.
    """
    # '...' 또는 '…' 기준으로 같은 절(clause)만 분리하여 검사
    pivot = (broker_pos + price_pos) // 2
    clauses = re.split(r"(?:\.{2,}|…)", title)
    offset = 0
    local_seg = title.lower()
    for cl in clauses:
        cl_end = offset + len(cl)
        if offset <= pivot <= cl_end + 3:
            local_seg = cl.lower()
            break
        offset = cl_end + 1

    # 대상 종목 별칭이 같은 절 안에 있으면 정상
    if any(al.lower() in local_seg for al in stock_aliases):
        return False

    # 삼전닉스 동시 보도 문구는 삼성전자/SK하이닉스 양쪽 모두 정상 허용
    if code in ("000660", "005930") and any(k in title for k in ["삼전닉스", "삼전·하닉", "삼전-하닉", "삼성전자·SK하이닉스", "삼성·SK하이닉스"]):
        return False

    # 브로커·가격이 있는 절에 대상 종목은 없는데 다른 주요 종목명이 직접 붙어 있으면 타 종목 리포트로 간주
    for other_code, other_aliases in STOCK_ALIAS_MAP.items():
        if other_code == code:
            continue
        if any(len(oa) >= 3 and oa.lower() in local_seg for oa in other_aliases):
            return True
    return False


def _pick_target_price_for_stock(
    title: str,
    code: str,
    stock_aliases: List[str],
    valid_prices: List[Tuple[int, float, str]],
) -> Optional[Tuple[int, float, str]]:
    """
    단일 외국계 증권사가 복수 종목을 언급한 제목에서 대상 종목에 가장 정확히 매칭되는 목표가를 선택합니다.
    - 예: "노무라 삼성전자·SK하이닉스 67만원·470만원" -> 삼성전자=67만원, SK하이닉스=470만원
    - 예: "번스타인, 삼전 23만원·SK하닉 160만원으로 목표가↓" -> SK하이닉스=160만원
    - 예: "270만원에서 160만원으로 하향" -> '에서 ... 으로' 패턴이면 뒤쪽 신규 목표가(160만원) 선택
    """
    if not valid_prices:
        return None
    if len(valid_prices) == 1:
        return valid_prices[0]

    # 0) '삼전닉스 / 삼성전자·SK하이닉스 ... P1·P2' 동시 보도 순서 매칭
    has_ss = any(k in title for k in ["삼성전자", "삼전"])
    has_sk = any(k in title for k in ["SK하이닉스", "SK하닉", "하이닉스", "하닉", "닉스"])
    if code in ("005930", "000660") and has_ss and has_sk:
        # 두 가격이 '·' 또는 ',' 또는 '/' 로 나란히 표기된 경우 (예: "67만원·470만원", "30만9천원·160만원")
        for idx in range(len(valid_prices) - 1):
            p1, p2 = valid_prices[idx], valid_prices[idx + 1]
            btwn = title[p1[0] + len(p1[2]) : p2[0]]
            if len(btwn) <= 6 and any(sep in btwn for sep in ["·", ",", "/", "와", "및"]):
                ss_pos = min([title.find(k) for k in ["삼성전자", "삼전"] if title.find(k) != -1])
                sk_pos = min([title.find(k) for k in ["SK하이닉스", "SK하닉", "하이닉스", "하닉", "닉스"] if title.find(k) != -1])
                if ss_pos <= sk_pos:
                    return p1 if code == "005930" else p2
                else:
                    return p2 if code == "005930" else p1

    # 1) 대상 종목 별칭 바로 뒤(0~35자 이내)에 나오는 가격 우선 탐색
    alias_positions = []
    t_low = title.lower()
    for al in stock_aliases:
        idx = t_low.find(al.lower())
        if idx != -1:
            alias_positions.append(idx + len(al))

    if alias_positions:
        first_alias_end = min(alias_positions)
        after_alias = [p for p in valid_prices if p[0] >= first_alias_end - 2]
        if after_alias:
            if len(after_alias) >= 2:
                between = title[after_alias[0][0] : after_alias[1][0]]
                if any(tok in between for tok in ["에서", "→", "->", "▶", "~"]):
                    return after_alias[1]
            return after_alias[0]

    # 2) '에서 / →' 패턴이 전체 제목에 있으면 두 번째(신규 목표가) 선택
    between_all = title[valid_prices[0][0] : valid_prices[1][0]]
    if any(tok in between_all for tok in ["에서", "→", "->", "▶"]):
        return valid_prices[1]

    return valid_prices[-1]


def fetch_foreign_broker_targets(
    code: str,
    stock_name: str,
    current_price: float = 0.0,
    days: int = 365,
    force_refresh: bool = False,
) -> List[dict]:
    """
    한국 상장 종목(KRX)에 대한 주요 외국계 증권사(IB) 리포트 목표가를 실시간 Google News RSS에서 수집·파싱합니다.
    반환 항목 예시:
    {
        "time": "2026-12-07",
        "broker": "번스타인",
        "is_foreign": True,
        "action": "하향",
        "value": 1600000.0,
        "text": "🌐 [외국계] 번스타인 목표가 하향: 1,600,000원",
        "headline": "번스타인, 삼전 23만원·SK하닉 160만원으로 목표가↓",
        "source": "뉴시스",
        "url": "https://..."
    }
    """
    code = str(code or "").strip().zfill(6)
    stock_name = str(stock_name or "").strip()
    if not stock_name or len(stock_name) < 2:
        return []

    now_ts = time.time()
    cache_key = f"{code}:{stock_name}"

    if not force_refresh and cache_key in _MEM_CACHE:
        ts, cached_items = _MEM_CACHE[cache_key]
        if (now_ts - ts) < CACHE_TTL_SECONDS:
            return cached_items

    try:
        _init_db()
        if not force_refresh:
            conn = sqlite3.connect(FOREIGN_DB_PATH)
            row = conn.execute(
                "SELECT fetched_at, payload_json FROM foreign_broker_cache WHERE ticker = ?",
                (code,),
            ).fetchone()
            conn.close()
            if row and (now_ts - float(row[0] or 0)) < CACHE_TTL_SECONDS:
                parsed = json.loads(row[1] or "[]")
                _MEM_CACHE[cache_key] = (float(row[0]), parsed)
                return parsed
    except Exception:
        pass

    cutoff_dt = (datetime.now() - timedelta(days=days)).strftime("%Y-%m-%d")
    stock_aliases = _get_stock_aliases(code, stock_name)

    broker_query = (
        "모건스탠리 OR 골드만삭스 OR 번스타인 OR JP모건 OR 씨티 OR 노무라 OR UBS OR "
        "맥쿼리 OR CLSA OR 바클레이스 OR 뱅크오브아메리카 OR BoA OR HSBC OR 제프리스 OR 도이치방크 OR 다이와"
    )
    query_str = f'"{stock_name}" ("목표가" OR "목표주가") ("만원" OR "만 원" OR "원") ({broker_query})'
    url = f"https://news.google.com/rss/search?q={urllib.parse.quote(query_str)}&hl=ko&gl=KR&ceid=KR:ko"

    raw_extracted: List[dict] = []
    try:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                "Accept-Language": "ko-KR,ko;q=0.9",
            },
        )
        with urllib.request.urlopen(req, timeout=5.0) as resp:
            xml_bytes = resp.read()

        root = ET.fromstring(xml_bytes)
        items = root.findall(".//item")

        for it in items[:100]:
            full_title = str(it.findtext("title") or "").strip()
            if not full_title:
                continue

            # 언론사명 분리 ("기사제목 - 언론사")
            source_name = str(it.findtext("source") or "").strip()
            clean_title = full_title
            if " - " in full_title:
                parts = full_title.rsplit(" - ", 1)
                clean_title = parts[0].strip()
                if not source_name:
                    source_name = parts[1].strip()

            # 블로그/커뮤니티 글 배제 (신뢰 언론사 기사만 반영)
            if any(bad in (source_name + " " + clean_title) for bad in ["네이버 블로그", "Naver Blog", "티스토리", "카페", "블로그"]):
                continue

            # 대상 종목 별칭 포함 확인
            if not any(al.lower() in clean_title.lower() for al in stock_aliases):
                continue

            pub_date = _parse_pubdate_kst(it.findtext("pubDate") or "")
            if not pub_date or pub_date < cutoff_dt:
                continue

            brokers_pos = _find_brokers_with_pos(clean_title)
            if not brokers_pos:
                continue

            all_prices = _extract_krw_candidates(clean_title, code)
            # 과거 철회/회고 목표가('간다더니', '부르더니', '철회') 제외 + 정상가 범위 검증
            valid_prices = [
                p for p in all_prices
                if _is_valid_price(p[1], current_price) and not _is_retracted_or_old_price(clean_title, p[0], p[2])
            ]
            if not valid_prices:
                continue

            action = _detect_action(clean_title)
            link_url = str(it.findtext("link") or "").strip()

            # 케이스 A: 복수 외국계 IB와 복수 가격이 한 제목에 함께 등장 (예: "노무라 470만원 vs 모건스탠리 160만원")
            if len(brokers_pos) >= 2 and len(valid_prices) >= 2:
                paired_any = False
                for b_idx, (b_pos, b_name) in enumerate(brokers_pos):
                    next_b_pos = brokers_pos[b_idx + 1][0] if (b_idx + 1) < len(brokers_pos) else len(clean_title) + 1
                    seg_prices = [p for p in valid_prices if b_pos <= p[0] < next_b_pos]
                    if seg_prices:
                        chosen = seg_prices[-1]
                        if len(seg_prices) >= 2:
                            btwn = clean_title[seg_prices[0][0] : seg_prices[1][0]]
                            chosen = seg_prices[1] if any(k in btwn for k in ["에서", "→", "->"]) else seg_prices[0]
                        if _belongs_to_other_stock_clause(clean_title, code, stock_aliases, b_pos, chosen[0]):
                            continue
                        raw_extracted.append(
                            {
                                "time": pub_date,
                                "broker": b_name,
                                "is_foreign": True,
                                "action": action,
                                "value": float(chosen[1]),
                                "text": f"🌐 [외국계] {b_name} 목표가 {action}: {int(chosen[1]):,}원",
                                "headline": clean_title,
                                "source": source_name,
                                "url": link_url,
                            }
                        )
                        paired_any = True
                if paired_any:
                    continue

            # 케이스 B: 단일 외국계 IB (또는 복수 IB가 동일 가격 공유)
            chosen_price = _pick_target_price_for_stock(clean_title, code, stock_aliases, valid_prices)
            if not chosen_price:
                continue

            # 복수 IB가 제목에 나열되었으나 가격은 1개뿐인 경우, 가격에 가장 가까운 IB 1곳만 매핑 (오매핑 방지)
            if len(brokers_pos) > 1:
                closest_bp = min(brokers_pos, key=lambda bp: abs(bp[0] - chosen_price[0]))
                target_brokers_pos = [closest_bp]
            else:
                target_brokers_pos = [brokers_pos[0]]

            for b_pos, b_name in target_brokers_pos:
                if _belongs_to_other_stock_clause(clean_title, code, stock_aliases, b_pos, chosen_price[0]):
                    continue
                raw_extracted.append(
                    {
                        "time": pub_date,
                        "broker": b_name,
                        "is_foreign": True,
                        "action": action,
                        "value": float(chosen_price[1]),
                        "text": f"🌐 [외국계] {b_name} 목표가 {action}: {int(chosen_price[1]):,}원",
                        "headline": clean_title,
                        "source": source_name,
                        "url": link_url,
                    }
                )
    except Exception as e:
        print(f"[foreign_broker_targets] RSS fetch error for {code}({stock_name}): {e}")

    # 중복 기사 통합: 동일 (외국계 증권사, 목표가)가 21일 이내 반복 보도되면 최초 보도일 1건으로 병합
    raw_extracted.sort(key=lambda x: x["time"])  # 오래된 순
    deduped: List[dict] = []
    for item in raw_extracted:
        is_dup = False
        try:
            it_dt = datetime.strptime(item["time"], "%Y-%m-%d")
        except Exception:
            continue
        for existing in deduped:
            if existing["broker"] == item["broker"] and abs(existing["value"] - item["value"]) <= max(1000.0, existing["value"] * 0.01):
                ex_dt = datetime.strptime(existing["time"], "%Y-%m-%d")
                if abs((it_dt - ex_dt).days) <= 21:
                    is_dup = True
                    # 더 구체적인 액션('하향'/'상향')이면 업데이트
                    if existing["action"] == "제시" and item["action"] in ("하향", "상향"):
                        existing["action"] = item["action"]
                        existing["text"] = f"🌐 [외국계] {existing['broker']} 목표가 {existing['action']}: {int(existing['value']):,}원"
                    break
        if not is_dup:
            deduped.append(item)

    deduped.sort(key=lambda x: (x["time"], x["broker"]))

    # 캐시 저장
    _MEM_CACHE[cache_key] = (now_ts, deduped)
    try:
        conn = sqlite3.connect(FOREIGN_DB_PATH)
        conn.execute(
            """
            INSERT OR REPLACE INTO foreign_broker_cache (ticker, stock_name, fetched_at, payload_json)
            VALUES (?, ?, ?, ?)
            """,
            (code, stock_name, now_ts, json.dumps(deduped, ensure_ascii=False)),
        )
        conn.commit()
        conn.close()
    except Exception:
        pass

    return deduped
