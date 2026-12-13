import requests
from typing import List, Dict, Any
from .base import BaseScraper
import urllib.parse
from datetime import datetime

class NaverScraper(BaseScraper):
    def __init__(self):
        super().__init__("Naver Finance")

    def fetch_news(self, keyword: str) -> List[Dict[str, Any]]:
        # Naver news search for the keyword (usually a company name like "삼성전자")
        encoded_keyword = urllib.parse.quote(keyword)
        url = f"https://search.naver.com/search.naver?where=news&query={encoded_keyword}"
        soup = self.fetch_page(url)
        
        if not soup:
            return []
            
        news_items = []
        # Naver news search results are typically in list items with class 'bx' inside 'list_news'
        articles = soup.find_all('li', class_='bx', limit=10)
        
        for article in articles:
            title_tag = article.find('a', class_='news_tit')
            if not title_tag:
                continue
                
            title = title_tag.get('title') or title_tag.text
            link = title_tag.get('href')
            
            source_tag = article.find('a', class_='info press')
            source = source_tag.text.strip() if source_tag else "Unknown"
            
            # Simple snippet extraction
            snippet_tag = article.find('a', class_='api_txt_lines dsc_txt_wrap')
            snippet = snippet_tag.text.strip() if snippet_tag else ""
            
            news_items.append({
                "title": title,
                "link": link,
                "source": source,
                "snippet": snippet,
                "language": "ko",
                "timestamp": datetime.now().isoformat() # Naver has relative time, using current time for MVP
            })
            
        return news_items

class InvestingKoreaScraper(BaseScraper):
    def __init__(self):
        super().__init__("Investing.co.kr")

    def fetch_news(self, keyword: str) -> List[Dict[str, Any]]:
        # Investing.co.kr requires search by ticker or company name. 
        # Using a general search endpoint for now.
        encoded_keyword = urllib.parse.quote(keyword)
        url = f"https://kr.investing.com/search/?q={encoded_keyword}&tab=news"
        soup = self.fetch_page(url)
        
        if not soup:
            return []
            
        news_items = []
        # Investing.com search results format
        articles = soup.find_all('div', class_='articleItem', limit=10)
        
        for article in articles:
            title_tag = article.find('a', class_='title')
            if not title_tag:
                continue
                
            title = title_tag.text.strip()
            link = "https://kr.investing.com" + title_tag.get('href') if title_tag.get('href', '').startswith('/') else title_tag.get('href')
            
            details = article.find('div', class_='articleDetails')
            source = "Investing.com"
            if details:
                spans = details.find_all('span')
                if len(spans) > 0:
                    source = spans[0].text.strip()
            
            snippet_tag = article.find('p')
            snippet = snippet_tag.text.strip() if snippet_tag else ""
            
            news_items.append({
                "title": title,
                "link": link,
                "source": source,
                "snippet": snippet,
                "language": "ko",
                "timestamp": datetime.now().isoformat()
            })
            
        return news_items

def get_naver_fundamentals(code: str):
    clean_code = str(code).split(':')[-1].replace('.KS', '').replace('.KQ', '').replace('.ks', '').replace('.kq', '').strip()
    headers = {'User-Agent': 'Mozilla/5.0'}
    fund_data = {
        'per': 'N/A', 'per_next': 'N/A',
        'eps': 'N/A', 'eps_next': 'N/A',
        'bps': 'N/A', 'bps_next': 'N/A',
        'pbr': 'N/A', 'pbr_next': 'N/A',
        'roe': 'N/A', 'roe_next': 'N/A',
        'roa': 'N/A', 'eps_trend': [],
        'net_income_trend': [],
        'dps': 0.0,
        'div_yield': 0.0,
        'payout_ratio': 0.0,
        'shares': 0,
        'market_cap': 0,
        'current_price': 0,
        'par_value': 500,
        'name': '',
        'financials_annual': [], 'financials_quarterly': []
    }
    
    try:
        import re as _re

        def _parse_krw_eok_str(raw_s: str) -> float:
            # 예: "1,069조 2,844억" -> (1069*10000 + 2844) * 100000000
            if not raw_s:
                return 0.0
            s = str(raw_s).replace(',', '').strip()
            jo = 0.0
            eok = 0.0
            m_jo = _re.search(r'([\d.]+)\s*조', s)
            if m_jo:
                jo = float(m_jo.group(1))
            m_eok = _re.search(r'([\d.]+)\s*억', s)
            if m_eok:
                eok = float(m_eok.group(1))
            if jo > 0 or eok > 0:
                return (jo * 10000.0 + eok) * 100_000_000.0
            try:
                return float(_re.sub(r'[^0-9.]', '', s)) * 100_000_000.0
            except Exception:
                return 0.0

        # 1. Integration (Current Valuation, Price, MarketCap, Shares, StockName)
        res_int = requests.get(f'https://m.stock.naver.com/api/stock/{clean_code}/integration', headers=headers, timeout=5)
        if res_int.status_code == 200:
            int_json = res_int.json()
            if int_json.get('stockName'):
                fund_data['name'] = str(int_json['stockName']).strip()
            for info in int_json.get('totalInfos', []):
                c_key = info.get('code', '')
                raw_v = str(info.get('value', '')).strip()
                if c_key == 'marketValue':
                    mc_won = _parse_krw_eok_str(raw_v)
                    if mc_won > 0:
                        fund_data['market_cap'] = mc_won
                    continue
                val_str = raw_v.replace(',', '').replace('배', '').replace('원', '').replace('%', '').strip()
                try:
                    v = float(val_str)
                    if c_key == 'lastClosePrice' and v > 0: fund_data['current_price'] = v
                    elif c_key == 'per': fund_data['per'] = v
                    elif c_key == 'eps': fund_data['eps'] = v
                    elif c_key == 'pbr': fund_data['pbr'] = v
                    elif c_key == 'bps': fund_data['bps'] = v
                    elif c_key == 'cnsPer': fund_data['per_next'] = v
                    elif c_key == 'cnsEps': fund_data['eps_next'] = v
                    elif c_key == 'dividend' and v >= 0: fund_data['dps'] = v
                    elif c_key == 'dividendYieldRatio' and v >= 0: fund_data['div_yield'] = v
                except ValueError:
                    pass

        # basic API에서 현재가 보강
        if not fund_data['current_price']:
            try:
                res_b = requests.get(f'https://m.stock.naver.com/api/stock/{clean_code}/basic', headers=headers, timeout=3)
                if res_b.status_code == 200:
                    cp_s = str(res_b.json().get('closePrice', '0')).replace(',', '').strip()
                    if cp_s.replace('.', '').isdigit():
                        fund_data['current_price'] = float(cp_s)
            except Exception:
                pass

        # 발행주식수 산출: 시가총액 / 현재가 (또는 DB/테트리스U 폴백)
        if fund_data['market_cap'] > 0 and fund_data['current_price'] > 0:
            fund_data['shares'] = int(round(fund_data['market_cap'] / fund_data['current_price']))

        # DART 12분기 DB에서 분기별/연간 자본총계(equity), 매출, 영업이익, 순이익 보조 맵 로드 (없으면 비차단/시간제한 DART 수집)
        dart_map_by_ym = {}
        latest_dart_equity = 0.0
        try:
            import threading as _th
            import database as _db
            from ingestion.scrapers.dart_scraper import dart_scraper as _dart_scraper
            d_rows = _db.get_dart_financials(clean_code) or []
            has_2026_3q = any(str(r.get('year')) == '2026' and str(r.get('quarter')) == '11014' for r in d_rows)
            need_dart_refresh = len(d_rows) < 8 or not has_2026_3q
            if d_rows and not need_dart_refresh:
                lf = d_rows[-1]
                r_s = float(lf.get('revenue') or 0)
                r_t = float(lf.get('revenue_ttm') or 0)
                if r_t > 0 and (r_s > r_t * 0.85 or r_t > r_s * 6.5):
                    need_dart_refresh = True
            if need_dart_refresh and not _dart_scraper.is_recently_fetched(clean_code):
                done_evt = _th.Event()

                def _bg_dart_refresh():
                    try:
                        data_12q = _dart_scraper.get_financials_12quarters(clean_code)
                        if data_12q:
                            for d in data_12q:
                                _db.insert_dart_financials(
                                    clean_code,
                                    d['year'],
                                    d['quarter'],
                                    d['assets'],
                                    d['equity'],
                                    d['liabilities'],
                                    d.get('discrete_revenue', d['revenue']),
                                    d.get('discrete_operating_profit', d['operating_profit']),
                                    d.get('discrete_net_profit', d['net_profit']),
                                    revenue_ttm=d['revenue'],
                                    operating_profit_ttm=d['operating_profit'],
                                    net_profit_ttm=d['net_profit'],
                                )
                    except Exception:
                        pass
                    finally:
                        done_evt.set()

                _th.Thread(target=_bg_dart_refresh, daemon=True).start()
                # 최대 3.5초까지만 대기하여 펀더멘털 API 타임아웃(500) 원천 차단; 초과 시 백그라운드에서 DB 캐싱 완료
                if done_evt.wait(timeout=3.5):
                    d_rows = _db.get_dart_financials(clean_code) or []
            q_to_mm = {'11013': '03', '11012': '06', '11014': '09', '11011': '12'}
            for dr in d_rows:
                ym = f"{dr.get('year')}{q_to_mm.get(str(dr.get('quarter')), '12')}"
                dart_map_by_ym[ym] = dr
                if (dr.get('equity') or 0) > 0:
                    latest_dart_equity = float(dr['equity'])
        except Exception:
            pass

        # 2. Financials Helper (네이버 모바일 API: annual 및 quarter)
        def parse_financials(period_type: str):
            api_period = 'quarter' if period_type in ('quarterly', 'quarter') else 'annual'
            res = requests.get(f'https://m.stock.naver.com/api/stock/{clean_code}/finance/{api_period}', headers=headers, timeout=5)
            financials = []
            if res.status_code != 200:
                return financials
            try:
                data = res.json().get('financeInfo', {})
            except Exception:
                return financials

            titles = data.get('trTitleList', [])
            row_list = data.get('rowList', [])
            if not titles or not row_list:
                return financials

            periods = {}
            for t in titles:
                k = t.get('key')
                if not k:
                    continue
                raw_title = str(t.get('title', '')).replace('.', '').strip()
                is_est = (t.get('isConsensus') == 'Y')
                periods[k] = {
                    'raw_ym': raw_title[:6],
                    'period': raw_title + ('(E)' if is_est and not raw_title.endswith('(E)') else ''),
                    'is_estimate': is_est,
                }

            for row in row_list:
                title = str(row.get('title', '')).replace(' ', '').strip()
                for key, col in (row.get('columns') or {}).items():
                    if key not in periods or not isinstance(col, dict):
                        continue
                    val_str = str(col.get('value', '')).replace(',', '').strip()
                    if val_str in ('', '-', 'N/A', 'nan', 'None'):
                        continue
                    try:
                        v = float(val_str)
                    except ValueError:
                        continue

                    if '매출액' in title:
                        periods[key]['revenue'] = v * 100_000_000.0
                    elif title in ('영업이익', '영업이익(발표기준)'):
                        periods[key]['operating_profit'] = v * 100_000_000.0
                    elif title == '당기순이익':
                        periods[key]['net_profit'] = v * 100_000_000.0
                    elif title == '지배주주순이익' and 'net_profit' not in periods[key]:
                        periods[key]['net_profit'] = v * 100_000_000.0
                    elif title in ('EPS', 'EPS(원)'):
                        periods[key]['eps'] = v
                    elif title in ('BPS', 'BPS(원)'):
                        periods[key]['bps'] = v
                    elif title in ('PER', 'PER(배)'):
                        periods[key]['per'] = v
                    elif title in ('PBR', 'PBR(배)'):
                        periods[key]['pbr'] = v
                    elif title in ('ROE', 'ROE(%)'):
                        periods[key]['roe'] = v
                    elif '주당배당금' in title:
                        periods[key]['dps'] = v
                    elif '시가배당률' in title or '배당수익률' in title:
                        periods[key]['div_yield'] = v
                    elif '배당성향' in title:
                        periods[key]['payout_ratio'] = v

            shares = float(fund_data.get('shares') or 0)
            cur_price = float(fund_data.get('current_price') or 0)
            top_bps = float(fund_data['bps']) if isinstance(fund_data.get('bps'), (int, float)) else 0.0

            is_q = (api_period == 'quarter')

            sorted_keys = sorted(list(periods.keys()))
            raw_list = []
            for k in sorted_keys:
                p_obj = periods[k]
                ym = p_obj.get('raw_ym', '')
                d_row = dart_map_by_ym.get(ym)

                # DART DB 값(특히 2026년 3분기 202609 등 네이버에서 '-'로 비어있는 확정 공시 분기)으로 단일 분기 실적 및 4분기 롤링 합계(TTM)/자본총계 즉시 보강
                if d_row:
                    if is_q:
                        if not p_obj.get('revenue') and d_row.get('revenue') is not None:
                            p_obj['revenue'] = float(d_row['revenue'])
                        if not p_obj.get('operating_profit') and d_row.get('operating_profit') is not None:
                            p_obj['operating_profit'] = float(d_row['operating_profit'])
                        if not p_obj.get('net_profit') and d_row.get('net_profit') is not None:
                            p_obj['net_profit'] = float(d_row['net_profit'])
                        if d_row.get('revenue_ttm') is not None and float(d_row.get('revenue_ttm') or 0) != 0:
                            p_obj['dart_revenue_ttm'] = float(d_row['revenue_ttm'])
                        if d_row.get('operating_profit_ttm') is not None and float(d_row.get('operating_profit_ttm') or 0) != 0:
                            p_obj['dart_operating_profit_ttm'] = float(d_row['operating_profit_ttm'])
                        if d_row.get('net_profit_ttm') is not None and float(d_row.get('net_profit_ttm') or 0) != 0:
                            p_obj['dart_net_profit_ttm'] = float(d_row['net_profit_ttm'])
                    else:
                        if not p_obj.get('revenue') and d_row.get('revenue_ttm'):
                            p_obj['revenue'] = float(d_row['revenue_ttm'])
                        if not p_obj.get('operating_profit') and d_row.get('operating_profit_ttm'):
                            p_obj['operating_profit'] = float(d_row['operating_profit_ttm'])
                        if not p_obj.get('net_profit') and d_row.get('net_profit_ttm'):
                            p_obj['net_profit'] = float(d_row['net_profit_ttm'])
                    if not p_obj.get('equity') and d_row.get('equity'):
                        p_obj['equity'] = float(d_row['equity'])
                    p_obj['is_estimate'] = False
                    p_obj['period'] = ym
                raw_list.append(p_obj)

            out_list = []
            for idx, p_obj in enumerate(raw_list):
                np_val = float(p_obj.get('net_profit') or 0.0)
                op_val = float(p_obj.get('operating_profit') or 0.0)
                eq_val = float(p_obj.get('equity') or 0.0)
                eps_val = float(p_obj.get('eps') or 0.0)
                bps_val = float(p_obj.get('bps') or 0.0)
                per_val = float(p_obj.get('per') or 0.0)
                pbr_val = float(p_obj.get('pbr') or 0.0)
                roe_val = float(p_obj.get('roe') or 0.0)

                # 1) 발행주식수가 아직 0이면 (순이익 / EPS) 또는 (자본총계 / BPS)로 역산
                if shares <= 0:
                    if np_val != 0 and eps_val != 0:
                        shares = abs(np_val / eps_val)
                        fund_data['shares'] = int(round(shares))
                    elif eq_val > 0 and bps_val > 0:
                        shares = eq_val / bps_val
                        fund_data['shares'] = int(round(shares))

                # 2) 자본총계(equity) 직접 계산: 해당 분기말 시점 자본총계 (BPS * 발행주식수 또는 DART 분기말 자본총계, 절대 합산하지 않음!)
                if eq_val <= 0:
                    if bps_val > 0 and shares > 0:
                        eq_val = bps_val * shares
                    elif latest_dart_equity > 0:
                        eq_val = latest_dart_equity
                    elif top_bps > 0 and shares > 0:
                        eq_val = top_bps * shares
                if eq_val > 0:
                    p_obj['equity'] = eq_val

                # 3) BPS 직접 계산: 해당 분기말 자본총계 / 발행주식수
                if bps_val <= 0:
                    if eq_val > 0 and shares > 0:
                        bps_val = eq_val / shares
                    elif top_bps > 0:
                        bps_val = top_bps
                if bps_val > 0:
                    p_obj['bps'] = round(bps_val, 0)

                # 4) EPS 직접 계산: 당기순이익 / 발행주식수
                if eps_val == 0 and np_val != 0 and shares > 0:
                    eps_val = np_val / shares
                if eps_val != 0:
                    p_obj['eps'] = round(eps_val, 0)

                # ★ 분기(quarter) 실적의 경우: 직전 4개 분기 롤링 합계(TTM, 예: 3분기는 작년 4Q~금년 3Q 4분기 합산)로
                # net_profit_ttm, operating_profit_ttm, eps_ttm을 산출하고, 자본(equity/bps)은 해당 분기말 시점 값을 사용하여 ROE, PER, PBR을 계산!
                # 특히 DART 12분기 DB에 정확한 4분기 롤링 합계(dart_net_profit_ttm, dart_operating_profit_ttm)가 있으면 이를 최우선 사용하여
                # 네이버 초반 분기(idx < 3)의 불완전 윈도우(1~3개 분기 평균*4) 왜곡을 원천 차단하고 하단 OpenDART 펀더멘탈 차트와 100% 일치시킵니다.
                if is_q:
                    win = raw_list[max(0, idx - 3) : idx + 1]
                    valid_np = [float(w.get('net_profit') or 0.0) for w in win if w.get('net_profit') is not None]
                    valid_op = [float(w.get('operating_profit') or 0.0) for w in win if w.get('operating_profit') is not None]
                    valid_eps = [float(w.get('eps') or 0.0) for w in win if w.get('eps') is not None]

                    if p_obj.get('dart_net_profit_ttm') is not None:
                        ttm_np = float(p_obj['dart_net_profit_ttm'])
                    elif len(valid_np) == 4:
                        ttm_np = sum(valid_np)
                    elif len(valid_np) >= 2:
                        ttm_np = sum(valid_np) * (4.0 / len(valid_np))
                    else:
                        ttm_np = np_val * 4.0

                    if p_obj.get('dart_operating_profit_ttm') is not None:
                        ttm_op = float(p_obj['dart_operating_profit_ttm'])
                    elif len(valid_op) == 4:
                        ttm_op = sum(valid_op)
                    elif len(valid_op) >= 2:
                        ttm_op = sum(valid_op) * (4.0 / len(valid_op))
                    else:
                        ttm_op = op_val * 4.0

                    if shares > 0 and ttm_np != 0:
                        ttm_eps = ttm_np / shares
                    elif len(valid_eps) >= 2:
                        ttm_eps = sum(valid_eps) * (4.0 / len(valid_eps))
                    else:
                        ttm_eps = eps_val * 4.0
                    p_obj['net_profit_ttm'] = ttm_np
                    p_obj['operating_profit_ttm'] = ttm_op
                    p_obj['eps_ttm'] = round(ttm_eps, 0)
                else:
                    ttm_np = np_val
                    ttm_op = op_val
                    ttm_eps = eps_val
                    p_obj['net_profit_ttm'] = ttm_np
                    p_obj['operating_profit_ttm'] = ttm_op
                    p_obj['eps_ttm'] = round(ttm_eps, 0)

                # 5) 해당 기간 기준 주가(ref_price): 네이버 PBR*BPS 또는 현재주가 반영
                ref_price = cur_price
                if pbr_val > 0 and bps_val > 0:
                    ref_price = pbr_val * bps_val
                elif per_val > 0 and ttm_eps > 0:
                    ref_price = per_val * ttm_eps

                # 6) PBR 직접 계산: 주가 / 해당 분기말 BPS
                if pbr_val <= 0 and ref_price > 0 and bps_val > 0:
                    pbr_val = ref_price / bps_val
                if pbr_val > 0:
                    p_obj['pbr'] = round(pbr_val, 2)

                # 7) ROE(%) 직접 계산: (최근 4분기 롤링 합산 순이익 TTM / 해당 분기말 자본총계)*100
                if is_q:
                    if ttm_np != 0 and eq_val > 0:
                        roe_val = (ttm_np / eq_val) * 100.0
                    elif ttm_eps != 0 and bps_val > 0:
                        roe_val = (ttm_eps / bps_val) * 100.0
                elif roe_val == 0:
                    if ttm_np != 0 and eq_val > 0:
                        roe_val = (ttm_np / eq_val) * 100.0
                    elif ttm_eps != 0 and bps_val > 0:
                        roe_val = (ttm_eps / bps_val) * 100.0
                if roe_val != 0:
                    p_obj['roe'] = round(roe_val, 2)

                # 8) PER 직접 계산: 주가 / 최근 4분기 롤링 합산 EPS(TTM)
                if is_q:
                    if ref_price > 0 and ttm_eps != 0:
                        per_val = ref_price / ttm_eps
                    elif pbr_val > 0 and roe_val != 0:
                        per_val = pbr_val / (roe_val / 100.0)
                elif per_val == 0:
                    if ref_price > 0 and ttm_eps != 0:
                        per_val = ref_price / ttm_eps
                    elif pbr_val > 0 and roe_val != 0:
                        per_val = pbr_val / (roe_val / 100.0)
                if per_val != 0:
                    p_obj['per'] = round(per_val, 2)

                # 9) 원시 배당 항목 보존 (연도별 실제 배당성향 기반 일괄 재산정은 연간/분기 파싱 완료 후 수행)
                dps_val = float(p_obj.get('dps') or 0.0)
                if dps_val > 0:
                    p_obj['dps'] = round(dps_val, 0)
                dy_val = float(p_obj.get('div_yield') or 0.0)
                if dy_val > 0:
                    p_obj['div_yield'] = round(dy_val, 2)
                pr_val = float(p_obj.get('payout_ratio') or 0.0)
                eff_eps_for_pr = ttm_eps if is_q else eps_val
                if pr_val <= 0 and not is_q and dps_val > 0 and eff_eps_for_pr > 0:
                    pr_calc = (dps_val / eff_eps_for_pr) * 100.0
                    if 0 < pr_calc <= 300:
                        pr_val = pr_calc
                if pr_val > 0:
                    p_obj['payout_ratio'] = round(pr_val, 1)

                has_any = any(
                    p_obj.get(fld) not in (None, 0, 0.0)
                    for fld in ('operating_profit', 'net_profit', 'revenue', 'eps')
                )
                if has_any:
                    out_list.append(p_obj)
            return out_list

        # 3. Fetch Annual and Quarterly ('quarter' 엔드포인트 사용!)
        fund_data['financials_annual'] = parse_financials('annual')
        fund_data['financials_quarterly'] = parse_financials('quarter')

        # DART DB에는 존재하지만 네이버 분기 리스트(titles)에 없거나 빠져있는 최신 분기(예: 202609 = 2026년 3/4분기 등)를 자동 병합
        if dart_map_by_ym:
            existing_q_yms = {str(r.get('raw_ym') or str(r.get('period', ''))[:6]) for r in fund_data['financials_quarterly']}
            shares = float(fund_data.get('shares') or 0)
            cur_price = float(fund_data.get('current_price') or 0)
            for ym in sorted(dart_map_by_ym.keys())[-6:]:
                if ym in existing_q_yms:
                    continue
                dr = dart_map_by_ym[ym]
                rev_v = float(dr.get('revenue') or 0.0)
                op_v = float(dr.get('operating_profit') or 0.0)
                np_v = float(dr.get('net_profit') or 0.0)
                rev_ttm_v = float(dr.get('revenue_ttm') or (rev_v * 4.0))
                op_ttm_v = float(dr.get('operating_profit_ttm') or (op_v * 4.0))
                np_ttm_v = float(dr.get('net_profit_ttm') or (np_v * 4.0))
                eq_v = float(dr.get('equity') or 0.0)
                if rev_v == 0 and op_v == 0 and np_v == 0 and rev_ttm_v == 0:
                    continue
                eps_v = (np_v / shares) if (shares > 0 and np_v != 0) else 0.0
                eps_ttm_v = (np_ttm_v / shares) if (shares > 0 and np_ttm_v != 0) else (eps_v * 4.0)
                bps_v = (eq_v / shares) if (shares > 0 and eq_v > 0) else 0.0
                pbr_v = (cur_price / bps_v) if (cur_price > 0 and bps_v > 0) else 0.0
                roe_v = (np_ttm_v / eq_v * 100.0) if (eq_v > 0 and np_ttm_v != 0) else 0.0
                per_v = (cur_price / eps_ttm_v) if (cur_price > 0 and eps_ttm_v != 0) else 0.0
                fund_data['financials_quarterly'].append({
                    'raw_ym': ym,
                    'period': ym,
                    'is_estimate': False,
                    'revenue': rev_v,
                    'operating_profit': op_v,
                    'net_profit': np_v,
                    'operating_profit_ttm': op_ttm_v,
                    'net_profit_ttm': np_ttm_v,
                    'eps_ttm': round(eps_ttm_v, 0),
                    'equity': eq_v,
                    'eps': round(eps_v, 0),
                    'bps': round(bps_v, 0),
                    'per': round(per_v, 2),
                    'pbr': round(pbr_v, 2),
                    'roe': round(roe_v, 2),
                    'dps': 0.0,
                    'div_yield': 0.0,
                    'payout_ratio': 0.0,
                })
            fund_data['financials_quarterly'].sort(key=lambda x: str(x.get('raw_ym') or x.get('period') or ''))
            fund_data['financials_quarterly'] = fund_data['financials_quarterly'][-6:]

        # 상단 요약 지표(eps, bps, per, pbr, roe)가 N/A인 경우 최신 연간/분기 실적에서 자동 보충
        ref_rows = [r for r in (fund_data['financials_annual'] + fund_data['financials_quarterly']) if r.get('bps') or r.get('eps')]
        if ref_rows:
            latest_r = ref_rows[-1]
            if fund_data['bps'] == 'N/A' and latest_r.get('bps'):
                fund_data['bps'] = latest_r['bps']
            if fund_data['eps'] == 'N/A' and latest_r.get('eps'):
                fund_data['eps'] = latest_r['eps']
            if fund_data['pbr'] == 'N/A' and latest_r.get('pbr'):
                fund_data['pbr'] = latest_r['pbr']
            if fund_data['per'] == 'N/A' and latest_r.get('per'):
                fund_data['per'] = latest_r['per']
            if fund_data['roe'] == 'N/A' and latest_r.get('roe'):
                fund_data['roe'] = latest_r['roe']

        if fund_data['roe'] == 'N/A' and isinstance(fund_data['eps'], (int, float)) and isinstance(fund_data['bps'], (int, float)) and fund_data['bps'] > 0:
            fund_data['roe'] = round((fund_data['eps'] / fund_data['bps']) * 100, 2)

        # ★ [핵심 배당 산정 원칙]:
        # 배당수익률이 달라지더라도 배당성향은 연도별 실제 배당성향으로 일정하게 유지되어야 함.
        # 1) 확정 연간 실적에서 연도별 실제 배당성향(annual_payout_by_year) 추출
        # 2) 각 연도·분기(4Q 롤링 TTM)는 해당 연도(미확정 연도는 직전 확정 연도)의 실제 배당성향을 적용하여
        #    [추정 DPS = 이익(EPS) × 실제 배당성향(%)] → [현주가 감안 배당수익률 = 추정 DPS / 현재주가 × 100] 산정
        cur_p_for_div = float(fund_data.get('current_price') or 0.0)
        annual_payout_by_year = {}
        confirmed_payout_list = []

        for ann in fund_data['financials_annual']:
            yr = str(ann.get('raw_ym') or ann.get('period') or '')[:4]
            if not yr.isdigit() or ann.get('is_estimate'):
                continue
            pr = float(ann.get('payout_ratio') or 0.0)
            a_dps = float(ann.get('dps') or 0.0)
            a_eps = float(ann.get('eps') or 0.0)
            if pr <= 0 and a_dps > 0 and a_eps > 0:
                pr_c = (a_dps / a_eps) * 100.0
                if 0 < pr_c <= 300:
                    pr = pr_c
            if pr > 0:
                pr_rounded = round(pr, 1)
                ann['payout_ratio'] = pr_rounded
                annual_payout_by_year[yr] = pr_rounded
                confirmed_payout_list.append((yr, pr_rounded))

        # 직전 확정 연도 실제 배당성향 결정 (일회성 순이익 급감으로 200% 초과 시 정상 범위(<=150%) 최근 확정 연도 우선)
        latest_confirmed_payout = 0.0
        if confirmed_payout_list:
            normal_prs = [p for (_, p) in confirmed_payout_list if 0 < p <= 150.0]
            latest_confirmed_payout = normal_prs[-1] if normal_prs else confirmed_payout_list[-1][1]

        def _resolve_year_actual_payout(year_str: str) -> float:
            if year_str in annual_payout_by_year and annual_payout_by_year[year_str] <= 200.0:
                return annual_payout_by_year[year_str]
            # 해당 연도 미확정(예: 진행 중인 2026년)이면 가장 가까운 직전 확정 연도의 실제 배당성향 사용
            if year_str.isdigit() and confirmed_payout_list:
                prior = [p for (y, p) in confirmed_payout_list if y <= year_str and p <= 200.0]
                if prior:
                    return prior[-1]
            return latest_confirmed_payout

        # A. 연간 재무제표 배당수익률·DPS·배당성향 정규화
        for ann in fund_data['financials_annual']:
            yr = str(ann.get('raw_ym') or ann.get('period') or '')[:4]
            a_eps = float(ann.get('eps') or 0.0)
            a_dps = float(ann.get('dps') or 0.0)
            if ann.get('is_estimate'):
                pr_use = _resolve_year_actual_payout(yr)
                if pr_use > 0:
                    ann['payout_ratio'] = round(pr_use, 1)
                    est_dps = round(a_eps * (pr_use / 100.0), 0) if a_eps > 0 else 0.0
                    ann['dps'] = est_dps
                    ann['div_yield'] = round((est_dps / cur_p_for_div) * 100.0, 2) if (est_dps > 0 and cur_p_for_div > 0) else 0.0
                elif a_dps > 0 and cur_p_for_div > 0:
                    ann['div_yield'] = round((a_dps / cur_p_for_div) * 100.0, 2)
            else:
                # 확정 연도: 실제 연도별 배당성향 및 실제 DPS 유지 + 현주가 감안 배당수익률 산정
                if a_dps > 0 and cur_p_for_div > 0:
                    ann['div_yield'] = round((a_dps / cur_p_for_div) * 100.0, 2)
                elif a_dps <= 0 and float(ann.get('payout_ratio') or 0.0) > 0 and a_eps > 0:
                    est_dps = round(a_eps * (float(ann['payout_ratio']) / 100.0), 0)
                    ann['dps'] = est_dps
                    if cur_p_for_div > 0:
                        ann['div_yield'] = round((est_dps / cur_p_for_div) * 100.0, 2)

        # B. 분기(4Q 롤링 TTM) 재무제표: 연도별 실제 배당성향 × TTM EPS(4Q합) 기반 추정 DPS & 현주가 감안 배당수익률 산정
        for q_row in fund_data['financials_quarterly']:
            yr = str(q_row.get('raw_ym') or q_row.get('period') or '')[:4]
            pr_use = _resolve_year_actual_payout(yr)
            q_eps_ttm = float(q_row.get('eps_ttm') or 0.0)
            if q_eps_ttm == 0.0:
                q_eps_ttm = float(q_row.get('eps') or 0.0) * 4.0
            if pr_use > 0:
                q_row['payout_ratio'] = round(pr_use, 1)
                est_dps = round(q_eps_ttm * (pr_use / 100.0), 0) if q_eps_ttm > 0 else 0.0
                q_row['dps'] = est_dps
                q_row['div_yield'] = round((est_dps / cur_p_for_div) * 100.0, 2) if (est_dps > 0 and cur_p_for_div > 0) else 0.0
            else:
                q_row['payout_ratio'] = 0.0
                q_row['dps'] = 0.0
                q_row['div_yield'] = 0.0

        # C. 상단 기본정보 요약 (최신 확정 연간 실제 배당성향 + 최신 4Q TTM 이익 기반 추정 DPS + 현주가 감안 추정 배당수익률)
        actual_q_rows = [q for q in fund_data['financials_quarterly'] if not q.get('is_estimate') and float(q.get('eps_ttm') or 0) != 0]
        latest_ttm_eps = float(actual_q_rows[-1]['eps_ttm']) if actual_q_rows else (
            float(fund_data['eps']) if isinstance(fund_data.get('eps'), (int, float)) else 0.0
        )
        if latest_confirmed_payout > 0:
            fund_data['payout_ratio'] = round(latest_confirmed_payout, 1)
            est_top_dps = round(latest_ttm_eps * (latest_confirmed_payout / 100.0), 0) if latest_ttm_eps > 0 else 0.0
            fund_data['dps'] = est_top_dps
            fund_data['div_yield'] = round((est_top_dps / cur_p_for_div) * 100.0, 2) if (est_top_dps > 0 and cur_p_for_div > 0) else 0.0
        else:
            # 연간 확정 배당성향이 없는 신규상장/리츠 등은 네이버 공식값 폴백
            if float(fund_data.get('div_yield') or 0) <= 0 and float(fund_data.get('dps') or 0) > 0 and cur_p_for_div > 0:
                fund_data['div_yield'] = round((float(fund_data['dps']) / cur_p_for_div) * 100.0, 2)
            elif float(fund_data.get('dps') or 0) <= 0 and float(fund_data.get('div_yield') or 0) > 0 and cur_p_for_div > 0:
                fund_data['dps'] = round(cur_p_for_div * float(fund_data['div_yield']) / 100.0, 0)
            top_dps = float(fund_data.get('dps') or 0)
            if top_dps > 0 and latest_ttm_eps > 0:
                pr_top = (top_dps / latest_ttm_eps) * 100.0
                if 0 < pr_top <= 200:
                    fund_data['payout_ratio'] = round(pr_top, 1)
            elif not isinstance(fund_data.get('payout_ratio'), (int, float)):
                fund_data['payout_ratio'] = 0.0

        # Populate trends
        for ann in fund_data['financials_annual']:
            dt = ann['period'].replace('(E)', '')
            if len(dt) == 6:
                dt = f"{dt[:4]}-{dt[4:]}-31"
            if 'eps' in ann:
                fund_data['eps_trend'].append({
                    'time': dt,
                    'value': ann['eps'],
                    'is_estimate': ann.get('is_estimate', False)
                })
            if 'net_profit' in ann:
                fund_data['net_income_trend'].append({
                    'time': dt,
                    'value': ann['net_profit'],
                    'is_estimate': ann.get('is_estimate', False)
                })

    except Exception as e:
        print(f"Error fetching Naver fundamentals for {code}:", e)

    return fund_data


def get_naver_target_history(code: str) -> list:
    import requests
    import re
    import json
    from datetime import datetime
    url = f'https://navercomp.wisereport.co.kr/v2/company/c1010001.aspx?cmp_cd={code}'
    try:
        res = requests.get(url, headers={'User-Agent': 'Mozilla/5.0'}, timeout=5)
        match = re.search(r'var chartData2 = (\{.*?\});', res.text)
        if match:
            data = json.loads(match.group(1))
            target_price = data.get('target_price', [])
            history = []
            for item in target_price:
                y = item.get('y')
                if y is not None:
                    # Convert JS timestamp (ms) to YYYY-MM-DD
                    dt = datetime.fromtimestamp(item['x'] / 1000.0)
                    history.append({
                        "time": dt.strftime("%Y-%m-%d"),
                        "position": "aboveBar",
                        "color": "#ff9800",
                        "shape": "circle",
                        "text": f"목표가: {int(y):,}",
                        "value": float(y)
                    })
            # Highlight the most recent target price
            if history:
                history[-1]['color'] = "#26a69a"
                history[-1]['text'] = history[-1]['text'].replace("목표가", "최근 목표가")
            return history
    except Exception as e:
        print(f"Failed to fetch Naver target history for {code}: {e}")
    return []

