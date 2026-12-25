import sqlite3
import os
import json
from typing import Optional

DB_FILE = os.path.join(os.path.dirname(__file__), "stock_data.sqlite3")

def get_db_connection():
    conn = sqlite3.connect(DB_FILE, timeout=30.0)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
    except Exception:
        pass
    return conn

def init_db():
    conn = get_db_connection()
    c = conn.cursor()
    
    # 주식 기본 정보 테이블
    c.execute('''
        CREATE TABLE IF NOT EXISTS stocks (
            ticker TEXT PRIMARY KEY,
            name TEXT,
            price REAL,
            outstanding_shares REAL,
            par_value REAL,
            capital REAL,
            market_cap REAL,
            volume REAL,
            foreign_net_buy REAL,
            dividend REAL,
            description TEXT
        )
    ''')
    
    for col in ['market_cap REAL', 'volume REAL', 'foreign_net_buy REAL', 'dividend REAL', 'description TEXT']:
        try:
            c.execute(f'ALTER TABLE stocks ADD COLUMN {col}')
        except sqlite3.OperationalError:
            pass # Column already exists
    
    # 재무 정보 테이블 (연도별/분기별 혼합 사용 가능하도록 period 필드 사용. 예: "2023", "2024Q1")
    c.execute('''
        CREATE TABLE IF NOT EXISTS financials (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ticker TEXT,
            period TEXT,
            operating_profit REAL,
            net_profit REAL,
            equity REAL,
            total_debt REAL,
            eps REAL,
            bps REAL,
            per REAL,
            pbr REAL,
            roe REAL,
            FOREIGN KEY(ticker) REFERENCES stocks(ticker)
        )
    ''')
    
    # DART 재무 정보 테이블
    c.execute('''
        CREATE TABLE IF NOT EXISTS dart_financials (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ticker TEXT,
            year TEXT,
            quarter TEXT,
            assets REAL,
            equity REAL,
            liabilities REAL,
            revenue REAL,
            operating_profit REAL,
            net_profit REAL,
            revenue_ttm REAL DEFAULT 0,
            operating_profit_ttm REAL DEFAULT 0,
            net_profit_ttm REAL DEFAULT 0,
            roe_ttm REAL DEFAULT 0,
            op_margin_ttm REAL DEFAULT 0,
            UNIQUE(ticker, year, quarter)
        )
    ''')

    # 테트리스 ROE / PBR / PER 및 전분기 대비(QoQ) 개선 스크리너 전용 테이블 (전 상장사 2,577개 종목)
    c.execute('''
        CREATE TABLE IF NOT EXISTS tetris_roe_pbr_screener (
            ticker TEXT PRIMARY KEY,
            name TEXT,
            market TEXT,
            sector TEXT,
            style TEXT,
            price REAL,
            market_cap_eok REAL,
            roe REAL,
            prev_q_roe REAL,
            qoq_roe_diff REAL,
            roe_2312 REAL,
            roe_2403 REAL,
            roe_2406 REAL,
            roe_2412_est REAL,
            pbr REAL,
            prev_q_pbr REAL,
            qoq_pbr_diff REAL,
            qoq_pbr_growth_pct REAL,
            per REAL,
            prev_q_per REAL,
            bps REAL,
            prev_q_bps REAL,
            eps REAL,
            div_yield REAL,
            roe_pbr_ratio REAL,
            qoq_price_growth_pct REAL,
            yoy_price_growth_pct REAL,
            quarter_label TEXT
        )
    ''')
    
    # 동적 컬럼 덧붙이기 (기존 테이블 마이그레이션)
    ttm_cols = [
        ("revenue_ttm", "REAL DEFAULT 0"),
        ("operating_profit_ttm", "REAL DEFAULT 0"),
        ("net_profit_ttm", "REAL DEFAULT 0"),
        ("roe_ttm", "REAL DEFAULT 0"),
        ("op_margin_ttm", "REAL DEFAULT 0")
    ]
    for col_name, col_type in ttm_cols:
        try:
            c.execute(f"ALTER TABLE dart_financials ADD COLUMN {col_name} {col_type}")
        except Exception:
            pass
    
    # 일자별 실현손익 테이블 (회원별 user_id 분리)
    c.execute('''
        CREATE TABLE IF NOT EXISTS pnl_history (
            user_id TEXT DEFAULT 'admin',
            date TEXT,
            realized_pnl REAL,
            PRIMARY KEY (user_id, date)
        )
    ''')
    try:
        c.execute("PRAGMA table_info(pnl_history)")
        pnl_cols = [r[1] for r in c.fetchall()]
        if "user_id" not in pnl_cols:
            c.execute("ALTER TABLE pnl_history RENAME TO pnl_history_legacy")
            c.execute('''
                CREATE TABLE pnl_history (
                    user_id TEXT DEFAULT 'admin',
                    date TEXT,
                    realized_pnl REAL,
                    PRIMARY KEY (user_id, date)
                )
            ''')
            c.execute("INSERT OR IGNORE INTO pnl_history (user_id, date, realized_pnl) SELECT 'admin', date, realized_pnl FROM pnl_history_legacy")
            c.execute("DROP TABLE pnl_history_legacy")
    except Exception as e:
        print("[DB Migration] pnl_history:", e)

    # 사용자 승인 요청 및 비밀번호 관리 테이블
    c.execute('''
        CREATE TABLE IF NOT EXISTS user_access_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            login_id TEXT,
            name TEXT NOT NULL,
            phone TEXT NOT NULL,
            email TEXT,
            requested_password TEXT NOT NULL,
            email_verified INTEGER DEFAULT 0,
            status TEXT DEFAULT 'pending',
            created_at TEXT,
            approved_at TEXT
        )
    ''')
    try:
        c.execute("ALTER TABLE user_access_requests ADD COLUMN login_id TEXT")
    except Exception:
        pass
    try:
        c.execute("ALTER TABLE user_access_requests ADD COLUMN email_verified INTEGER DEFAULT 0")
    except Exception:
        pass

    # 시스템 전역 인증/SMTP 설정 테이블 (관리자 마스터 비밀번호 영구 저장 및 이메일 SMTP 설정)
    c.execute('''
        CREATE TABLE IF NOT EXISTS auth_system_config (
            config_key TEXT PRIMARY KEY,
            config_value TEXT,
            updated_at TEXT
        )
    ''')

    # 회원가입 이메일 인증코드 테이블
    c.execute('''
        CREATE TABLE IF NOT EXISTS email_verifications (
            email TEXT PRIMARY KEY,
            code TEXT NOT NULL,
            expires_at REAL NOT NULL,
            verified INTEGER DEFAULT 0,
            created_at TEXT
        )
    ''')

    # 실시간 접속 세션 테이블 (현재 접속 중인 유저 추적)
    c.execute('''
        CREATE TABLE IF NOT EXISTS user_presence_sessions (
            session_id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            login_id TEXT,
            user_name TEXT,
            is_admin INTEGER DEFAULT 0,
            ip_address TEXT,
            user_agent TEXT,
            current_tab TEXT,
            login_at TEXT,
            last_seen_at TEXT,
            last_seen_epoch REAL DEFAULT 0,
            is_active INTEGER DEFAULT 1
        )
    ''')
    c.execute('CREATE INDEX IF NOT EXISTS idx_presence_active_epoch ON user_presence_sessions (is_active, last_seen_epoch)')

    # 일별 접속 유저 집계 테이블 (KST 날짜별 접속 현황)
    c.execute('''
        CREATE TABLE IF NOT EXISTS user_daily_access_logs (
            access_date TEXT NOT NULL,
            user_id TEXT NOT NULL,
            login_id TEXT,
            user_name TEXT,
            is_admin INTEGER DEFAULT 0,
            first_seen_at TEXT,
            last_seen_at TEXT,
            login_count INTEGER DEFAULT 1,
            heartbeat_count INTEGER DEFAULT 1,
            last_ip TEXT,
            last_user_agent TEXT,
            last_tab TEXT,
            PRIMARY KEY (access_date, user_id)
        )
    ''')
    c.execute('CREATE INDEX IF NOT EXISTS idx_daily_access_date ON user_daily_access_logs (access_date)')

    # 회원별 개별 증권사 계좌 연동 및 운용 설정 테이블 (관리자 및 개별 회원 비밀 계좌 분리)
    c.execute('''
        CREATE TABLE IF NOT EXISTS user_trading_accounts (
            user_id TEXT PRIMARY KEY,
            user_name TEXT,
            broker_code TEXT DEFAULT 'KIS',
            broker_name TEXT DEFAULT '한국투자증권',
            account_mode TEXT DEFAULT 'PAPER',
            account_no TEXT DEFAULT '',
            acnt_prdt_cd TEXT DEFAULT '01',
            app_key TEXT DEFAULT '',
            app_secret TEXT DEFAULT '',
            max_total_capital REAL DEFAULT 100000000,
            max_per_stock_capital REAL DEFAULT 5000000,
            etf_order_budget_krw REAL DEFAULT 50000000,
            etf_order_qty INTEGER DEFAULT 100,
            etf_auto_trade INTEGER DEFAULT 1,
            is_connected INTEGER DEFAULT 0,
            updated_at TEXT
        )
    ''')
    try:
        c.execute("ALTER TABLE user_trading_accounts ADD COLUMN etf_order_budget_krw REAL DEFAULT 50000000")
    except Exception:
        pass

    # 보유 잔고 테이블 (회원별 user_id 분리)
    c.execute('''
        CREATE TABLE IF NOT EXISTS holdings (
            user_id TEXT DEFAULT 'admin',
            ticker TEXT,
            name TEXT,
            buy_price REAL,
            qty INTEGER,
            PRIMARY KEY (user_id, ticker)
        )
    ''')
    try:
        c.execute("PRAGMA table_info(holdings)")
        h_cols = [r[1] for r in c.fetchall()]
        if "user_id" not in h_cols:
            c.execute("ALTER TABLE holdings RENAME TO holdings_legacy")
            c.execute('''
                CREATE TABLE holdings (
                    user_id TEXT DEFAULT 'admin',
                    ticker TEXT,
                    name TEXT,
                    buy_price REAL,
                    qty INTEGER,
                    PRIMARY KEY (user_id, ticker)
                )
            ''')
            c.execute("INSERT OR IGNORE INTO holdings (user_id, ticker, name, buy_price, qty) SELECT 'admin', ticker, name, buy_price, qty FROM holdings_legacy")
            c.execute("DROP TABLE holdings_legacy")
    except Exception as e:
        print("[DB Migration] holdings:", e)
    
    # 상세 거래원장 테이블 (회원별 user_id 분리)
    c.execute('''
        CREATE TABLE IF NOT EXISTS trade_ledger (
            user_id TEXT DEFAULT 'admin',
            date TEXT,
            total_buy REAL,
            total_sell REAL,
            fees REAL,
            tax REAL,
            net_pnl REAL,
            return_rate REAL,
            PRIMARY KEY (user_id, date)
        )
    ''')
    try:
        c.execute("PRAGMA table_info(trade_ledger)")
        tl_cols = [r[1] for r in c.fetchall()]
        if "user_id" not in tl_cols:
            c.execute("ALTER TABLE trade_ledger RENAME TO trade_ledger_legacy")
            c.execute('''
                CREATE TABLE trade_ledger (
                    user_id TEXT DEFAULT 'admin',
                    date TEXT,
                    total_buy REAL,
                    total_sell REAL,
                    fees REAL,
                    tax REAL,
                    net_pnl REAL,
                    return_rate REAL,
                    PRIMARY KEY (user_id, date)
                )
            ''')
            c.execute('''
                INSERT OR IGNORE INTO trade_ledger (user_id, date, total_buy, total_sell, fees, tax, net_pnl, return_rate)
                SELECT 'admin', date, total_buy, total_sell, fees, tax, net_pnl, return_rate FROM trade_ledger_legacy
            ''')
            c.execute("DROP TABLE trade_ledger_legacy")
    except Exception as e:
        print("[DB Migration] trade_ledger:", e)
    
    # AI 목표가 일자별 테이블
    c.execute('''
        CREATE TABLE IF NOT EXISTS ai_targets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT,
            ticker TEXT,
            name TEXT,
            target_price REAL,
            valuation_json TEXT,
            UNIQUE(date, ticker)
        )
    ''')
    
    # 애널리스트 목표가 추이 (네이버 파이낸스 등)
    c.execute('''
        CREATE TABLE IF NOT EXISTS analyst_targets_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ticker TEXT,
            date TEXT,
            target_price REAL,
            text TEXT,
            UNIQUE(ticker, date)
        )
    ''')
    
    # 해외주식 재무제표 캐시
    c.execute('''
        CREATE TABLE IF NOT EXISTS foreign_financials_cache (
            ticker TEXT PRIMARY KEY,
            updated_at TEXT,
            financials_json TEXT
        )
    ''')
    

    # Analyst Reports Cache
    c.execute('''
        CREATE TABLE IF NOT EXISTS analyst_reports (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT,
            title TEXT,
            item_code TEXT,
            item_name TEXT,
            target_price TEXT,
            opinion TEXT,
            broker TEXT,
            pdf_url TEXT,
            UNIQUE(date, title)
        )
    ''')
    # Trading Ledger (회원별 user_id 분리)
    c.execute('''
        CREATE TABLE IF NOT EXISTS trading_ledger (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT DEFAULT 'admin',
            trade_date TEXT,
            ticker TEXT,
            name TEXT,
            buy_price REAL,
            sell_price REAL,
            qty INTEGER,
            pnl REAL,
            status TEXT,
            batch_id TEXT,
            created_at TEXT
        )
    ''')
    for extra_col in ["user_id TEXT DEFAULT 'admin'", "batch_id TEXT", "created_at TEXT"]:
        try:
            c.execute(f"ALTER TABLE trading_ledger ADD COLUMN {extra_col}")
        except Exception:
            pass
    try:
        c.execute("UPDATE trading_ledger SET user_id = 'admin' WHERE user_id IS NULL OR user_id = ''")
    except Exception:
        pass
    
    conn.commit()
    conn.close()

def insert_analyst_report(date, title, item_code, item_name, target_price, opinion, broker, pdf_url):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('''
        INSERT OR IGNORE INTO analyst_reports (date, title, item_code, item_name, target_price, opinion, broker, pdf_url)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ''', (date, title, item_code, item_name, target_price, opinion, broker, pdf_url))
    conn.commit()
    conn.close()

def get_analyst_reports_from_db(keyword: str, start_date: str):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('''
        SELECT * FROM analyst_reports 
        WHERE (item_code = ? OR item_name = ?) AND date >= ? 
        ORDER BY date DESC
    ''', (keyword, keyword, start_date))
    rows = c.fetchall()
    conn.close()
    return [dict(row) for row in rows]

def insert_stock(ticker, name, price, outstanding_shares, par_value, capital, market_cap=None, volume=None, foreign_net_buy=None, dividend=None, description=None):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('''
        INSERT INTO stocks (ticker, name, price, outstanding_shares, par_value, capital, market_cap, volume, foreign_net_buy, dividend, description)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(ticker) DO UPDATE SET
            name=excluded.name,
            price=excluded.price,
            outstanding_shares=excluded.outstanding_shares,
            par_value=excluded.par_value,
            capital=excluded.capital,
            market_cap=COALESCE(excluded.market_cap, stocks.market_cap),
            volume=COALESCE(excluded.volume, stocks.volume),
            foreign_net_buy=COALESCE(excluded.foreign_net_buy, stocks.foreign_net_buy),
            dividend=COALESCE(excluded.dividend, stocks.dividend),
            description=COALESCE(excluded.description, stocks.description)
    ''', (ticker, name, price, outstanding_shares, par_value, capital, market_cap, volume, foreign_net_buy, dividend, description))
    conn.commit()
    conn.close()

def insert_financials(ticker, period, op, np, equity, debt, eps, bps, per, pbr, roe):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('''
        INSERT INTO financials (ticker, period, operating_profit, net_profit, equity, total_debt, eps, bps, per, pbr, roe)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ''', (ticker, period, op, np, equity, debt, eps, bps, per, pbr, roe))
    conn.commit()
    conn.close()

def get_stock(ticker):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('SELECT * FROM stocks WHERE ticker = ?', (ticker,))
    row = c.fetchone()
    conn.close()
    return dict(row) if row else None

def get_financials(ticker):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('SELECT * FROM financials WHERE ticker = ? ORDER BY period ASC', (ticker,))
    rows = c.fetchall()
    conn.close()
    return [dict(row) for row in rows]

def prune_old_dart_financials_12quarters(ticker: str, max_quarters: int = 12):
    """
    개별 기업별로 최신 12개 분기(3년 분량) 데이터만 보관하고,
    12분기를 초과하는 가장 오래된 과거 분기 데이터는 DB에서 자동 삭제합니다.
    """
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('''
        SELECT id, year, quarter FROM dart_financials
        WHERE ticker = ?
        ORDER BY year DESC, quarter DESC
    ''', (ticker,))
    rows = c.fetchall()
    
    if len(rows) > max_quarters:
        old_ids = [r['id'] for r in rows[max_quarters:]]
        placeholders = ','.join(['?'] * len(old_ids))
        c.execute(f"DELETE FROM dart_financials WHERE id IN ({placeholders})", old_ids)
        conn.commit()
        
    conn.close()

def insert_dart_financials(
    ticker,
    year,
    quarter,
    assets,
    equity,
    liabilities,
    revenue,
    operating_profit,
    net_profit,
    revenue_ttm=None,
    operating_profit_ttm=None,
    net_profit_ttm=None,
):
    conn = get_db_connection()
    c = conn.cursor()
    rev_t = revenue_ttm if revenue_ttm is not None else revenue
    op_t = operating_profit_ttm if operating_profit_ttm is not None else operating_profit
    np_t = net_profit_ttm if net_profit_ttm is not None else net_profit
    roe_t = (np_t / equity * 100.0) if (equity and equity > 0 and np_t is not None) else 0.0
    opm_t = (op_t / rev_t * 100.0) if (rev_t and rev_t > 0 and op_t is not None) else 0.0
    c.execute('''
        INSERT INTO dart_financials (
            ticker, year, quarter, assets, equity, liabilities,
            revenue, operating_profit, net_profit,
            revenue_ttm, operating_profit_ttm, net_profit_ttm, roe_ttm, op_margin_ttm
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(ticker, year, quarter) DO UPDATE SET
            assets=excluded.assets,
            equity=excluded.equity,
            liabilities=excluded.liabilities,
            revenue=excluded.revenue,
            operating_profit=excluded.operating_profit,
            net_profit=excluded.net_profit,
            revenue_ttm=excluded.revenue_ttm,
            operating_profit_ttm=excluded.operating_profit_ttm,
            net_profit_ttm=excluded.net_profit_ttm,
            roe_ttm=excluded.roe_ttm,
            op_margin_ttm=excluded.op_margin_ttm
    ''', (ticker, year, quarter, assets, equity, liabilities, revenue, operating_profit, net_profit, rev_t, op_t, np_t, roe_t, opm_t))
    conn.commit()
    conn.close()
    
    # 최신 12분기 보관 유지 (12분기 초과 구 데이터 자동 삭제)
    try:
        prune_old_dart_financials_12quarters(ticker, max_quarters=12)
    except Exception:
        pass

def calculate_and_save_ttm_financials(ticker: str):
    """
    특정 종목의 dart_financials 행들을 시간 오름차순(연도 -> 1Q/2Q/3Q/4Q)으로 정렬하여
    단일 분기 실적(revenue, operating_profit, net_profit)의 직전 4개 분기 롤링 합계(TTM)를 산출하고 DB에 업데이트합니다.
    """
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("SELECT * FROM dart_financials WHERE ticker = ?", (ticker,))
    rows = [dict(r) for r in c.fetchall()]
    
    if not rows:
        conn.close()
        return

    q_weight = {'11013': 1, '11012': 2, '11014': 3, '11011': 4}
    rows.sort(key=lambda r: (int(r.get('year') or 0), q_weight.get(str(r.get('quarter')), 0)))

    for idx, r in enumerate(rows):
        window = rows[max(0, idx - 3) : idx + 1]
        factor = 4.0 / len(window) if window else 1.0
        rev_ttm = sum(float(w.get('revenue') or 0.0) for w in window) * factor
        op_ttm = sum(float(w.get('operating_profit') or 0.0) for w in window) * factor
        np_ttm = sum(float(w.get('net_profit') or 0.0) for w in window) * factor

        equity = float(r.get('equity') or 0.0)
        roe_ttm = (np_ttm / equity * 100.0) if equity > 0 else 0.0
        op_margin_ttm = (op_ttm / rev_ttm * 100.0) if rev_ttm > 0 else 0.0

        c.execute('''
            UPDATE dart_financials SET
                revenue_ttm = ?,
                operating_profit_ttm = ?,
                net_profit_ttm = ?,
                roe_ttm = ?,
                op_margin_ttm = ?
            WHERE id = ?
        ''', (rev_ttm, op_ttm, np_ttm, roe_ttm, op_margin_ttm, r['id']))

    conn.commit()
    conn.close()

def get_dart_financials(ticker):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('SELECT * FROM dart_financials WHERE ticker = ? ORDER BY year ASC, quarter ASC', (ticker,))
    rows = c.fetchall()
    conn.close()
    return [dict(row) for row in rows]
    
def ensure_tetris_roe_pbr_seeded():
    """
    테트리스U7_240808_decrypted.xlsm (테트리스U 및 분기 시트)에서 전 상장사(2,577개 종목)의
    ROE, 전분기 ROE, 전분기 대비 ROE 증감(QoQ ΔROE), PBR, 전분기 PBR, 전분기 대비 PBR 증감(QoQ ΔPBR),
    PER, ROE/PBR 가성비 비율, 분기 주가 상승률 데이터를 추출하여 tetris_roe_pbr_screener 테이블에 적재합니다.
    """
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('''
        CREATE TABLE IF NOT EXISTS tetris_roe_pbr_screener (
            ticker TEXT PRIMARY KEY,
            name TEXT,
            market TEXT,
            sector TEXT,
            style TEXT,
            price REAL,
            market_cap_eok REAL,
            roe REAL,
            prev_q_roe REAL,
            qoq_roe_diff REAL,
            roe_2312 REAL,
            roe_2403 REAL,
            roe_2406 REAL,
            roe_2412_est REAL,
            pbr REAL,
            prev_q_pbr REAL,
            qoq_pbr_diff REAL,
            qoq_pbr_growth_pct REAL,
            per REAL,
            prev_q_per REAL,
            bps REAL,
            prev_q_bps REAL,
            eps REAL,
            div_yield REAL,
            roe_pbr_ratio REAL,
            qoq_price_growth_pct REAL,
            yoy_price_growth_pct REAL,
            quarter_label TEXT,
            sub_sector TEXT,
            business_desc TEXT
        )
    ''')
    c.execute("PRAGMA table_info(tetris_roe_pbr_screener)")
    existing_cols = {row[1] for row in c.fetchall()}
    if "sub_sector" not in existing_cols:
        c.execute("ALTER TABLE tetris_roe_pbr_screener ADD COLUMN sub_sector TEXT")
    if "business_desc" not in existing_cols:
        c.execute("ALTER TABLE tetris_roe_pbr_screener ADD COLUMN business_desc TEXT")

    c.execute("SELECT COUNT(*) FROM tetris_roe_pbr_screener WHERE sub_sector IS NOT NULL AND sub_sector != ''")
    sub_cnt = c.fetchone()[0]
    if sub_cnt >= 1500:
        conn.close()
        return

    base_dir = os.path.dirname(os.path.abspath(__file__))
    candidates = [
        os.path.join(base_dir, "테트리스U7_240808_decrypted.xlsm"),
        os.path.join(base_dir, "data", "테트리스U7_240808_decrypted.xlsm"),
    ]
    excel_path = next((p for p in candidates if os.path.exists(p)), None)
    if not excel_path:
        conn.close()
        return

    try:
        import openpyxl

        def _f(v, default=None):
            if v is None:
                return default
            try:
                val = float(v)
                if val != val or abs(val) > 1e15:
                    return default
                return val
            except Exception:
                return default

        wb = openpyxl.load_workbook(excel_path, read_only=True, data_only=True)
        ws_u = wb["테트리스U"] if "테트리스U" in wb.sheetnames else wb.active
        ws_q = wb["분기"] if "분기" in wb.sheetnames else None
        ws_c = wb["code"] if "code" in wb.sheetnames else None

        q_map = {}
        if ws_q is not None:
            for qr in ws_q.iter_rows(min_row=2, values_only=True):
                if not qr or not qr[1]:
                    continue
                raw_tk = str(qr[1]).strip()
                tk = raw_tk[1:] if raw_tk.startswith("A") else raw_tk
                q_map[tk] = qr

        c_sub_map = {}
        if ws_c is not None:
            for cr in ws_c.iter_rows(min_row=2, values_only=True):
                if not cr or not cr[0]:
                    continue
                raw_tk = str(cr[0]).strip()
                if raw_tk.startswith("A"):
                    tk = raw_tk[1:]
                    sub_v = str(cr[2] or "").strip()
                    if sub_v and sub_v not in ("0", "#N/A", "None"):
                        c_sub_map[tk] = sub_v

        records = []
        for r in ws_u.iter_rows(min_row=2, values_only=True):
            if not r or not r[0]:
                continue
            raw_tk = str(r[0]).strip()
            if not raw_tk.startswith("A") or len(raw_tk) < 7:
                continue
            tk = raw_tk[1:]
            name = str(r[1] or tk).strip()
            market = str(r[3] or "코스피").strip()
            style = str(r[4] or "").strip()
            sector = str(r[5] or "기타").strip()
            raw_biz = str(r[6] or "").strip()
            business_desc = "" if raw_biz in ("0", "#N/A", "None") else raw_biz

            qr_for_sub = q_map.get(tk)
            sub_from_q = str(qr_for_sub[4] or "").strip() if (qr_for_sub and len(qr_for_sub) > 4) else ""
            if sub_from_q in ("0", "#N/A", "None"):
                sub_from_q = ""
            sub_sector = sub_from_q or c_sub_map.get(tk, "")
            if not sub_sector:
                if "리츠" in name or "부동산" in business_desc:
                    sub_sector = "부동산·리츠"
                elif "스팩" in name or "인수목적" in business_desc:
                    sub_sector = "스팩·금융"
                elif sector and sector != "기타1":
                    sub_sector = sector
                else:
                    sub_sector = "복합산업·기타"
            if sector == "기타1":
                sector = "부동산·리츠" if "리츠" in sub_sector else "기타"

            price_now = _f(r[8], 0.0) or _f(r[197], 0.0) or 0.0
            if price_now <= 0:
                continue

            mcap_eok = _f(r[29], 0.0) or 0.0
            dy_pct = _f(r[10], 0.0) or 0.0
            bps_now = _f(r[14], 0.0) or _f(r[87], 0.0) or _f(r[86], 0.0) or 0.0
            eps_now = _f(r[15], 0.0) or 0.0

            # 테트리스U 분기별 ROE (소수 -> % 변환: 75=2312, 76=2403, 77=2406, 78=2412E)
            u_roe_2309 = (_f(r[74], None) * 100.0) if _f(r[74], None) is not None else None
            u_roe_2312 = (_f(r[75], None) * 100.0) if _f(r[75], None) is not None else None
            u_roe_2403 = (_f(r[76], None) * 100.0) if _f(r[76], None) is not None else None
            u_roe_2406 = (_f(r[77], None) * 100.0) if _f(r[77], None) is not None else None
            u_roe_2412 = (_f(r[78], None) * 100.0) if _f(r[78], None) is not None else None
            u_roe_main = (_f(r[9], None) * 100.0) if _f(r[9], None) is not None else None

            # 테트리스U 분기별 BPS (85=2312, 86=2403, 87=2406) 및 분기말 주가 (197=현재, 198=2406, 199=2403, 200=2312, 202=2306)
            u_bps_2312 = _f(r[85], None)
            u_bps_2403 = _f(r[86], None)
            u_bps_2406 = _f(r[87], None)

            p_2406 = _f(r[198], price_now) or price_now
            p_2403 = _f(r[199], p_2406) or p_2406
            p_2312 = _f(r[200], p_2403) or p_2403
            p_2306 = _f(r[202], p_2312) or p_2312

            qr = q_map.get(tk)
            # 분기 시트: 177=23Q3 ROE, 178=23Q4 ROE, 179=24Q1 ROE / 217=23Q3 PBR, 218=23Q4 PBR, 219=24Q1 PBR / 207=23Q4 PER, 208=24Q1 PER
            q_roe_23q4 = _f(qr[178], None) if qr else None
            q_roe_24q1 = _f(qr[179], None) if qr else None
            q_pbr_23q4 = _f(qr[218], None) if qr else None
            q_pbr_24q1 = _f(qr[219], None) if qr else None
            q_per_23q4 = _f(qr[207], None) if qr else None
            q_per_24q1 = _f(qr[208], None) if qr else None

            # 최신 분기 ROE (cur_roe: 현재 4분기 롤링 TTM [25.4Q~26.3Q]) vs 직전 분기 ROE (prev_q_roe: 전분기 4분기 롤링 TTM [25.3Q~26.2Q]) 결정
            if u_roe_2406 is not None and u_roe_2403 is not None and abs(u_roe_2406 - u_roe_2403) > 1e-4:
                cur_roe = u_roe_2406
                prev_q_roe = u_roe_2403
                q_label = "전분기(25.3Q~26.2Q) → 현재분기(25.4Q~26.3Q)"
            elif q_roe_24q1 is not None and q_roe_23q4 is not None:
                cur_roe = q_roe_24q1
                prev_q_roe = q_roe_23q4
                q_label = "전분기(25.3Q~26.2Q) → 현재분기(25.4Q~26.3Q)"
            else:
                cur_roe = u_roe_main if u_roe_main is not None else (u_roe_2406 or u_roe_2403 or 0.0)
                prev_q_roe = u_roe_2312 if u_roe_2312 is not None else (u_roe_2309 or cur_roe)
                q_label = "전분기(25.3Q~26.2Q) → 현재분기(25.4Q~26.3Q)"

            # 연간/컨센서스 ROE(u_roe_main)가 최신 분기보다 더 최신 특성을 반영할 경우 병행 제공
            qoq_roe_diff = cur_roe - prev_q_roe

            # 최신 PBR 및 직전 분기 PBR 산출
            u_pbr_now = _f(r[11], None)
            pbr_2406 = (p_2406 / u_bps_2406) if (u_bps_2406 and u_bps_2406 > 0) else None
            pbr_2403 = (p_2403 / u_bps_2403) if (u_bps_2403 and u_bps_2403 > 0) else None
            pbr_2312 = (p_2312 / u_bps_2312) if (u_bps_2312 and u_bps_2312 > 0) else None

            if u_pbr_now is not None and u_pbr_now > 0:
                cur_pbr = u_pbr_now
            elif pbr_2406 is not None and pbr_2406 > 0:
                cur_pbr = pbr_2406
            elif q_pbr_24q1 is not None and q_pbr_24q1 > 0:
                cur_pbr = q_pbr_24q1
            else:
                cur_pbr = 0.0

            if pbr_2403 is not None and pbr_2403 > 0 and abs(cur_pbr - pbr_2403) > 1e-4:
                prev_q_pbr = pbr_2403
            elif q_pbr_23q4 is not None and q_pbr_23q4 > 0:
                prev_q_pbr = q_pbr_23q4
            elif pbr_2312 is not None and pbr_2312 > 0:
                prev_q_pbr = pbr_2312
            else:
                prev_q_pbr = cur_pbr

            if cur_pbr <= 0:
                continue

            qoq_pbr_diff = cur_pbr - prev_q_pbr
            qoq_pbr_growth_pct = ((cur_pbr - prev_q_pbr) / prev_q_pbr * 100.0) if prev_q_pbr > 0 else 0.0

            # 최신 PER 및 직전 분기 PER
            u_per_now = _f(r[12], None)
            if q_per_24q1 is not None and 0 < q_per_24q1 < 500:
                cur_per = q_per_24q1
            elif u_per_now is not None and 0 < u_per_now < 500:
                cur_per = u_per_now
            elif eps_now > 0:
                cur_per = price_now / eps_now
            else:
                cur_per = 0.0

            prev_q_per = q_per_23q4 if (q_per_23q4 is not None and q_per_23q4 > 0) else cur_per

            # ROE / PBR 가성비 비율 (PBR 1배당 창출 ROE %, 높을수록 저PBR·고ROE 핵심 우량주)
            roe_pbr_ratio = (cur_roe / cur_pbr) if cur_pbr >= 0.05 else 0.0

            # 분기 주가 상승률 (QoQ) 및 전년동기 대비 주가 상승률 (YoY)
            qoq_price_growth_pct = ((p_2406 - p_2403) / p_2403 * 100.0) if p_2403 > 0 else 0.0
            yoy_price_growth_pct = ((price_now - p_2306) / p_2306 * 100.0) if p_2306 > 0 else 0.0

            records.append((
                tk,
                name,
                market,
                sector,
                style,
                round(price_now, 0),
                round(mcap_eok, 1),
                round(cur_roe, 2),
                round(prev_q_roe, 2),
                round(qoq_roe_diff, 2),
                round(u_roe_2312 if u_roe_2312 is not None else prev_q_roe, 2),
                round(u_roe_2403 if u_roe_2403 is not None else prev_q_roe, 2),
                round(u_roe_2406 if u_roe_2406 is not None else cur_roe, 2),
                round(u_roe_2412 if u_roe_2412 is not None else cur_roe, 2),
                round(cur_pbr, 2),
                round(prev_q_pbr, 2),
                round(qoq_pbr_diff, 2),
                round(qoq_pbr_growth_pct, 2),
                round(cur_per, 2),
                round(prev_q_per, 2),
                round(bps_now, 0),
                round(u_bps_2403 or bps_now, 0),
                round(eps_now, 0),
                round(dy_pct, 2),
                round(roe_pbr_ratio, 2),
                round(qoq_price_growth_pct, 2),
                round(yoy_price_growth_pct, 2),
                q_label,
                sub_sector,
                business_desc,
            ))
        wb.close()

        if records:
            c.executemany(
                '''
                INSERT OR REPLACE INTO tetris_roe_pbr_screener VALUES (
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
                )
                ''',
                records,
            )
            conn.commit()
    except Exception as e:
        print(f"[Tetris Screener Seed Error]: {e}")
    finally:
        conn.close()


CYCLICAL_SECTORS = {
    "반도체", "전기·전자", "철강금속", "화학", "조선", "기계", "건설업",
    "자동차", "자동차부품", "운수·운송", "에너지", "디스플레이", "금융",
    "레저·엔터", "종이·포장", "휴대폰",
}
DEFENSIVE_SECTORS = {
    "식음료", "생활용품", "통신", "제약", "유통", "섬유·패션", "서비스", "미디어·교육",
}


def _classify_cyclical_type(sector: str, sub_sector: str = ""):
    sec = str(sector or "").strip()
    if sec in CYCLICAL_SECTORS:
        return "CYCLICAL", "경기민감"
    if sec in DEFENSIVE_SECTORS:
        return "DEFENSIVE", "경기둔감"
    return "GROWTH", "구조성장"


def _clamp(v: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, float(v)))


_TARGET_QUANT_CACHE: dict = {"ts": 0.0, "data": {}}


def _parse_kr_target_price_num(raw_val) -> float:
    import re
    if raw_val is None:
        return 0.0
    if isinstance(raw_val, (int, float)):
        return float(raw_val) if raw_val > 0 else 0.0
    s = str(raw_val).strip()
    if not s or s in ("-", "N/A", "없음"):
        return 0.0
    nums = re.findall(r"[\d,]+(?:\.\d+)?", s)
    if not nums:
        return 0.0
    try:
        v = float(nums[-1].replace(",", ""))
        return v if v > 0 else 0.0
    except Exception:
        return 0.0


def _norm_target_date_str(raw_dt) -> str:
    s = str(raw_dt or "").strip().replace(".", "-").replace("/", "-")
    if len(s) == 8 and s.isdigit():
        s = f"{s[:4]}-{s[4:6]}-{s[6:8]}"
    return s[:10]


def get_target_quant_metrics_map(max_age_sec: int = 300) -> dict:
    """
    SQLite `analyst_reports` + `analyst_targets_history` 데이터를 기반으로
    전 종목의 목표가 퀀트 지표(5MA, 90일 분산도 괴리폭/배수/CV%, 30일 수정 모멘텀 Revision Ratio,
    모멘텀 TOP 전략 보정 점수[-10 ~ +10])를 일괄 산출하여 캐시 반환합니다.
    """
    import datetime
    import math
    import time

    now_ts = time.time()
    if _TARGET_QUANT_CACHE["data"] and (now_ts - float(_TARGET_QUANT_CACHE["ts"])) < float(max_age_sec):
        return _TARGET_QUANT_CACHE["data"]

    kst_today = (datetime.datetime.utcnow() + datetime.timedelta(hours=9)).date()
    events_by_ticker: dict = {}

    try:
        conn = get_db_connection()
        c = conn.cursor()

        # 1) analyst_reports (국내 증권사 개별 리포트 목표가)
        try:
            c.execute(
                """
                SELECT item_code, date, target_price, broker, opinion, title
                FROM analyst_reports
                WHERE item_code IS NOT NULL AND item_code != ''
                  AND target_price IS NOT NULL AND target_price != '' AND target_price != '-'
                ORDER BY date ASC, id ASC
                """
            )
            for r in c.fetchall():
                tk = str(r["item_code"] or "").replace("KRX:", "").strip()
                if not tk:
                    continue
                val = _parse_kr_target_price_num(r["target_price"])
                dt_s = _norm_target_date_str(r["date"])
                if val <= 0 or len(dt_s) != 10:
                    continue
                try:
                    dt_obj = datetime.date.fromisoformat(dt_s)
                except Exception:
                    continue
                brk = str(r["broker"] or "증권사").strip()
                title = str(r["title"] or "").strip()
                opinion = str(r["opinion"] or "").strip()
                events_by_ticker.setdefault(tk, []).append({
                    "date": dt_s,
                    "dt": dt_obj,
                    "value": val,
                    "broker": brk,
                    "title": title,
                    "opinion": opinion,
                    "is_consensus": any(k in brk.lower() for k in ("컨센서스", "consensus", "네이버", "wisereport")),
                })
        except Exception:
            pass

        # 2) analyst_targets_history (보조 목표가 이력 — 동일 날짜+증권사 중복 제외)
        try:
            c.execute(
                """
                SELECT ticker, date, target_price, text
                FROM analyst_targets_history
                WHERE ticker IS NOT NULL AND target_price > 0
                ORDER BY date ASC, id ASC
                """
            )
            for r in c.fetchall():
                tk = str(r["ticker"] or "").replace("KRX:", "").strip()
                if not tk:
                    continue
                val = float(r["target_price"] or 0.0)
                dt_s = _norm_target_date_str(r["date"])
                txt = str(r["text"] or "").strip()
                if val <= 0 or len(dt_s) != 10:
                    continue
                if any(lbl in txt for lbl in ("1개월전 목표가", "15일전 목표가", "현재 목표가", "저장된 목표가")):
                    continue
                try:
                    dt_obj = datetime.date.fromisoformat(dt_s)
                except Exception:
                    continue
                existing = events_by_ticker.setdefault(tk, [])
                if any(e["date"] == dt_s and abs(e["value"] - val) < 1.0 for e in existing):
                    continue
                brk = txt.split(":", 1)[0].strip()[:24] if ":" in txt else "컨센서스"
                existing.append({
                    "date": dt_s,
                    "dt": dt_obj,
                    "value": val,
                    "broker": brk,
                    "title": txt,
                    "opinion": "",
                    "is_consensus": any(k in brk.lower() for k in ("컨센서스", "consensus", "네이버", "wisereport", "목표가")),
                })
        except Exception:
            pass
        conn.close()
    except Exception:
        return _TARGET_QUANT_CACHE["data"] or {}

    out: dict = {}
    for tk, evs in events_by_ticker.items():
        if not evs:
            continue
        evs.sort(key=lambda x: (x["date"], x["broker"]))

        # 각 개별 리포트의 상향(+1) / 하향(-1) / 유지(0) 방향 판정
        prev_by_broker: dict = {}
        seen_vals: list = []
        rated = []
        for ev in evs:
            val = float(ev["value"])
            brk = ev["broker"]
            title_l = ev["title"].lower()
            prev_v = prev_by_broker.get(brk)
            ma_ref = sum(seen_vals[-5:]) / min(5, len(seen_vals)) if seen_vals else 0.0

            direction = 0
            if "상향" in title_l or "목표가↑" in title_l:
                direction = 1
            elif "하향" in title_l or "목표가↓" in title_l:
                direction = -1
            elif prev_v and prev_v > 0:
                if val > prev_v * 1.005:
                    direction = 1
                elif val < prev_v * 0.995:
                    direction = -1
            elif ma_ref > 0:
                if val > ma_ref * 1.02:
                    direction = 1
                elif val < ma_ref * 0.98:
                    direction = -1

            prev_by_broker[brk] = val
            seen_vals.append(val)
            rated.append({**ev, "dir": direction})

        # 5MA 목표가 & 최근 목표가
        latest_val = rated[-1]["value"]
        latest_dt = rated[-1]["dt"]
        latest_date = rated[-1]["date"]
        ma5_vals = [e["value"] for e in rated[-5:]]
        target_ma5 = round(sum(ma5_vals) / len(ma5_vals), 1)

        # 기준일: 오늘(KST)과 최신 리포트일 중 최근 기준 (시장 휴장/주말 보정)
        ref_date = kst_today if (kst_today - latest_dt).days <= 120 else latest_dt

        # ① 목표가 분산도 (Dispersion): 최근 90일 (부족 시 180일) 개별 증권사 분포
        win90 = [e for e in rated if 0 <= (ref_date - e["dt"]).days <= 90]
        brk90 = [e for e in win90 if not e["is_consensus"]]
        disp_pool = brk90 if len(brk90) >= 2 else win90
        if len(disp_pool) < 2:
            win180 = [e for e in rated if 0 <= (ref_date - e["dt"]).days <= 180]
            brk180 = [e for e in win180 if not e["is_consensus"]]
            disp_pool = brk180 if len(brk180) >= 2 else win180

        disp_ratio = None
        disp_spread_pct = None
        disp_cv_pct = None
        disp_high = None
        disp_low = None
        disp_stage = "NONE"
        if len(disp_pool) >= 2:
            dvals = [e["value"] for e in disp_pool]
            hi = max(dvals)
            lo = min(dvals)
            avg = sum(dvals) / len(dvals)
            var = sum((v - avg) ** 2 for v in dvals) / len(dvals)
            std = math.sqrt(var)
            disp_high = round(hi, 1)
            disp_low = round(lo, 1)
            if lo > 0:
                disp_ratio = round(hi / lo, 2)
                disp_spread_pct = round(((hi - lo) / lo) * 100.0, 1)
            if avg > 0:
                disp_cv_pct = round((std / avg) * 100.0, 1)
            if disp_spread_pct is not None:
                if disp_spread_pct >= 150.0 or (disp_ratio is not None and disp_ratio >= 2.5):
                    disp_stage = "EXTREME_SPREAD"
                elif disp_spread_pct >= 80.0:
                    disp_stage = "WIDE_SPREAD"
                elif disp_spread_pct <= 30.0:
                    disp_stage = "CONVERGED"
                else:
                    disp_stage = "HEALTHY"

        # ② 최근 30일 수정 모멘텀 (Revision Ratio): 공백 시 최근 60일 확장
        def _count_rev(days_win: int):
            w = [e for e in rated if 0 <= (ref_date - e["dt"]).days <= days_win]
            wb = [e for e in w if not e["is_consensus"]]
            pool = wb if wb else w
            u = sum(1 for e in pool if e["dir"] > 0)
            d = sum(1 for e in pool if e["dir"] < 0)
            return u, d, u + d

        rev_win_days = 30
        rev_up, rev_down, rev_total = _count_rev(30)
        if rev_total == 0:
            u60, d60, t60 = _count_rev(60)
            if t60 > 0:
                rev_up, rev_down, rev_total = u60, d60, t60
                rev_win_days = 60

        rev_ratio = round(((rev_up - rev_down) / rev_total) * 100.0, 1) if rev_total > 0 else None
        rev_up_share = round((rev_up / rev_total) * 100.0, 1) if rev_total > 0 else None

        # ③ 모멘텀 TOP 운용전략 점수 보정치 (-10.0 ~ +10.0점)
        rev_adj = 0.0
        if rev_ratio is not None and rev_total > 0:
            win_weight = 1.0 if rev_win_days <= 30 else 0.65
            rev_adj = (rev_ratio / 100.0) * 6.0 * win_weight
            if rev_ratio > 0 and rev_up >= 2 and rev_win_days <= 30:
                rev_adj += 1.0
            rev_adj = _clamp(rev_adj, -6.0, 7.0)

        disp_adj = 0.0
        if disp_stage == "EXTREME_SPREAD":
            # 의견 양극단·고변동성 경고 (단, 강한 상향 수정 동조화 동반 시 완화)
            disp_adj = -1.0 if (rev_ratio is not None and rev_ratio >= 40.0) else -3.5
        elif disp_stage == "WIDE_SPREAD":
            disp_adj = -1.5 if (rev_ratio is None or rev_ratio < 30.0) else 0.0
        elif disp_stage == "HEALTHY":
            disp_adj = 2.5 if (rev_ratio is None or rev_ratio >= 0.0) else 0.5
        elif disp_stage == "CONVERGED":
            disp_adj = 1.0 if (rev_ratio is not None and rev_ratio > 0.0) else -1.5

        has_quant = (rev_total > 0) or (disp_spread_pct is not None)
        momentum_adj = round(_clamp(rev_adj + disp_adj, -10.0, 10.0), 1) if has_quant else 0.0

        notes = []
        if rev_ratio is not None and rev_total > 0:
            notes.append(f"{rev_win_days}D수정 {rev_ratio:+.0f}%(▲{rev_up}/▼{rev_down})")
        if disp_spread_pct is not None and disp_ratio is not None:
            notes.append(f"분산 {disp_ratio:.2f}배({disp_spread_pct:.0f}%)")

        out[tk] = {
            "ticker": tk,
            "target_ma5": target_ma5,
            "latest_target": round(latest_val, 1),
            "latest_target_date": latest_date,
            "report_count": len(rated),
            "has_target_quant": has_quant,
            "dispersion_ratio": disp_ratio,
            "dispersion_spread_pct": disp_spread_pct,
            "dispersion_cv_pct": disp_cv_pct,
            "dispersion_high": disp_high,
            "dispersion_low": disp_low,
            "dispersion_sample_count": len(disp_pool),
            "dispersion_stage": disp_stage,
            "revision_ratio_30d": rev_ratio,
            "rev_up_share_pct": rev_up_share,
            "rev_up_count": rev_up,
            "rev_down_count": rev_down,
            "rev_total_count": rev_total,
            "rev_window_days": rev_win_days,
            "rev_adj": round(rev_adj, 1),
            "disp_adj": round(disp_adj, 1),
            "momentum_adj": momentum_adj,
            "quant_note": " · ".join(notes),
        }

    _TARGET_QUANT_CACHE["ts"] = now_ts
    _TARGET_QUANT_CACHE["data"] = out
    return out


def _compute_tetris_investment_score(
    roe: float,
    prev_q_roe: float,
    qoq_roe_diff: float,
    pbr: float,
    roe_pbr_ratio: float,
    price_chg_60d: float,
    price_chg_20d: float,
    target_upside_pct: float,
    target_price_source: str,
    f_int_20d: float,
    f_int_5d: float,
    f_int_chg: float,
    mcap_tier: str,
    cyclical_type: str,
    roe_turnaround_type: str,
    weights: Optional[dict] = None,
    macro_regime: str = "BALANCED",
    mcap_preference: str = "LARGE_PREF",
    news_momentum_score: float = 50.0,
    target_quant: Optional[dict] = None,
) -> dict:
    """
    8대 멀티팩터 투자순위 정량 스코어링 (0~100점):
    - 1순위: ROE 상승(ΔROE>0)하는데 최근 주가가 하락(60D<0)한 저평가 종목
    - 2순위: 주가가 상승하지만 이익(ROE) 증가폭이 주가 상승률보다 더 큰 종목
    - 목표가 대비 상승여력(잠재력), PBR 저평가, 외국인 20D·5D 순매수 강도, 뉴스·리포트·밸류체인 모멘텀, 대중소형주, 경기민감/둔감 반영
    """
    w = weights or {}
    w_div = float(w.get("divergence", 22.0))
    w_roe = float(w.get("roe", 16.0))
    w_target = float(w.get("target", 14.0))
    w_pbr = float(w.get("pbr", 12.0))
    w_foreign = float(w.get("foreign", 12.0))
    w_momentum = float(w.get("momentum", 12.0))
    w_mcap = float(w.get("mcap", 6.0))
    w_macro = float(w.get("macro", 6.0))
    w_sum = max(1.0, w_div + w_roe + w_target + w_pbr + w_foreign + w_momentum + w_mcap + w_macro)

    # ① 실적-주가 괴리 알파 (1순위: ROE↑ + 주가↓, 2순위: 주가↑이나 이익증가폭이 더 큼)
    # 이익(ROE) 상대 증가율(%) 추정: 전분기 대비 ROE 개선률
    roe_rel_growth_pct = (qoq_roe_diff / max(3.0, abs(prev_q_roe))) * 100.0 if qoq_roe_diff > 0 else qoq_roe_diff * 5.0
    is_roe_rising = (qoq_roe_diff > 0.2 and roe > 0.0) or (roe_turnaround_type == "TURNAROUND_PROFIT")
    eff_price_chg = price_chg_60d if abs(price_chg_60d) > 0.01 else price_chg_20d

    if is_roe_rising and eff_price_chg < 0.0:
        # 🥇 1순위: ROE 상승하는데 주가는 빠진 저평가 괴리 종목
        drop_bonus = min(10.0, abs(eff_price_chg) * 0.35)
        roe_up_bonus = min(10.0, qoq_roe_diff * 1.4)
        score_div = _clamp(80.0 + drop_bonus + roe_up_bonus)
        alpha_code = "PRIORITY_1_ROE_UP_PRICE_DOWN"
        alpha_label = "🥇 1순위: ROE↑·주가↓ 저평가"
    elif is_roe_rising and eff_price_chg >= 0.0 and (roe_rel_growth_pct > eff_price_chg * 1.15 or (qoq_roe_diff * 4.5 > eff_price_chg and pbr <= 2.2)):
        # 🥈 2순위: 주가가 상승하지만 이익(ROE) 증가폭이 주가 상승률보다 더 큰 종목
        outpace_gap = max(0.0, roe_rel_growth_pct - eff_price_chg)
        score_div = _clamp(68.0 + min(20.0, outpace_gap * 0.25 + qoq_roe_diff * 1.2))
        alpha_code = "PRIORITY_2_EARNINGS_OUTPACE_PRICE"
        alpha_label = "🥈 2순위: 이익증가 > 주가상승"
    elif is_roe_rising:
        score_div = _clamp(50.0 + min(15.0, qoq_roe_diff * 1.5) - min(15.0, max(0.0, eff_price_chg - 25.0) * 0.4))
        alpha_code = "ROE_UP_MOMENTUM"
        alpha_label = "📈 ROE 개선 추세"
    elif roe >= 12.0 and eff_price_chg < -5.0:
        score_div = _clamp(52.0 + min(16.0, abs(eff_price_chg) * 0.4))
        alpha_code = "HIGH_ROE_DIP"
        alpha_label = "💎 고ROE 주가조정"
    else:
        score_div = _clamp(32.0 + qoq_roe_diff * 2.5 - max(0.0, eff_price_chg) * 0.4)
        alpha_code = "GENERAL"
        alpha_label = "⚪ 일반"

    # ② ROE 절대수준 & 개선폭
    roe_lvl_s = _clamp((roe / 28.0) * 60.0, 0.0, 60.0) if roe > 0 else _clamp(10.0 + roe * 0.5, 0.0, 10.0)
    roe_diff_s = _clamp(((qoq_roe_diff + 4.0) / 12.0) * 40.0, 0.0, 40.0)
    turn_bonus = 12.0 if roe_turnaround_type == "TURNAROUND_PROFIT" else (-15.0 if roe_turnaround_type == "TURNAROUND_LOSS" else 0.0)
    score_roe = _clamp(roe_lvl_s + roe_diff_s + turn_bonus)

    # ③ PBR 저평가 (밸류에이션 갭)
    if pbr <= 0:
        score_pbr = 20.0
    elif pbr <= 0.5:
        score_pbr = 95.0
    elif pbr <= 1.2:
        score_pbr = 95.0 - ((pbr - 0.5) / 0.7) * 23.0
    elif pbr <= 2.5:
        score_pbr = 72.0 - ((pbr - 1.2) / 1.3) * 27.0
    elif pbr <= 5.0:
        score_pbr = 45.0 - ((pbr - 2.5) / 2.5) * 25.0
    else:
        score_pbr = max(5.0, 20.0 - (pbr - 5.0) * 2.0)
    if roe_pbr_ratio >= 12.0 and roe > 0:
        score_pbr = _clamp(score_pbr + min(10.0, (roe_pbr_ratio - 10.0) * 0.4))

    # ④ 목표가 대비 잠재력 + 30일 수정 모멘텀(Revision Ratio) + 분산도(Dispersion) 통합 퀀트 점수
    if target_price_source == "CONSENSUS":
        base_target_score = _clamp(((target_upside_pct + 15.0) / 115.0) * 88.0 + 10.0)
    elif target_price_source == "RIM_EST":
        base_target_score = _clamp(((target_upside_pct + 15.0) / 125.0) * 72.0)
    else:
        base_target_score = 35.0

    tq_bonus = 0.0
    if isinstance(target_quant, dict) and target_quant.get("has_target_quant"):
        rev_r = target_quant.get("revision_ratio_30d")
        rev_cnt = int(target_quant.get("rev_total_count") or 0)
        rev_win = int(target_quant.get("rev_window_days") or 30)
        if rev_r is not None and rev_cnt > 0:
            win_w = 1.0 if rev_win <= 30 else 0.65
            tq_bonus += (float(rev_r) / 100.0) * 14.0 * win_w
            if float(rev_r) > 0 and int(target_quant.get("rev_up_count") or 0) >= 2 and rev_win <= 30:
                tq_bonus += 2.0

        d_stage = str(target_quant.get("dispersion_stage") or "NONE")
        if d_stage == "HEALTHY":
            tq_bonus += 4.0 if (rev_r is None or float(rev_r) >= 0.0) else 1.0
        elif d_stage == "EXTREME_SPREAD":
            tq_bonus += -2.0 if (rev_r is not None and float(rev_r) >= 40.0) else -6.0
        elif d_stage == "WIDE_SPREAD":
            tq_bonus += -2.5 if (rev_r is None or float(rev_r) < 30.0) else 0.0
        elif d_stage == "CONVERGED":
            tq_bonus += 2.0 if (target_upside_pct >= 20.0 and (rev_r is None or float(rev_r) >= 0.0)) else -3.0

    score_target = _clamp(base_target_score + _clamp(tq_bonus, -18.0, 18.0))

    # ⑤ 외국인 순매수 강도 (20D · 5D · 5D 가속)
    s_f20 = _clamp(50.0 + f_int_20d * 22.0)
    s_f5 = _clamp(50.0 + f_int_5d * 40.0)
    s_fchg = _clamp(50.0 + f_int_chg * 35.0)
    dual_buy_bonus = 10.0 if (f_int_20d > 0.05 and f_int_5d > 0.02) else 0.0
    score_foreign = _clamp(s_f20 * 0.40 + s_f5 * 0.35 + s_fchg * 0.25 + dual_buy_bonus)

    # ⑥ 시가총액 규모 (대·중·소형주 선호)
    mp = str(mcap_preference or "LARGE_PREF").upper()
    if mp == "SMALL_MID_PREF":
        score_mcap = 88.0 if mcap_tier == "SMALL" else (84.0 if mcap_tier == "MID" else 60.0)
    elif mp == "BALANCED":
        score_mcap = 75.0
    else:  # LARGE_PREF
        score_mcap = 90.0 if mcap_tier == "LARGE" else (76.0 if mcap_tier == "MID" else 58.0)

    # ⑦ 경기민감 / 경기둔감 매크로 적합도
    mr = str(macro_regime or "BALANCED").upper()
    if mr == "CYCLICAL_PREF":
        score_macro = 96.0 if cyclical_type == "CYCLICAL" else (74.0 if cyclical_type == "GROWTH" else 52.0)
    elif mr == "DEFENSIVE_PREF":
        score_macro = 96.0 if cyclical_type == "DEFENSIVE" else (68.0 if cyclical_type == "GROWTH" else 50.0)
    else:
        score_macro = 75.0

    # ⑧ 뉴스·리포트·밸류체인 모멘텀 지수 (0~100, 중립 50)
    score_momentum = _clamp(news_momentum_score if news_momentum_score is not None else 50.0)

    total_score = (
        score_div * w_div
        + score_roe * w_roe
        + score_target * w_target
        + score_pbr * w_pbr
        + score_foreign * w_foreign
        + score_momentum * w_momentum
        + score_mcap * w_mcap
        + score_macro * w_macro
    ) / w_sum
    total_score = round(_clamp(total_score), 1)

    if total_score >= 80.0:
        grade = "S"
    elif total_score >= 72.0:
        grade = "A+"
    elif total_score >= 65.0:
        grade = "A"
    elif total_score >= 55.0:
        grade = "B+"
    elif total_score >= 45.0:
        grade = "B"
    else:
        grade = "C"

    return {
        "invest_score": total_score,
        "invest_grade": grade,
        "alpha_priority_code": alpha_code,
        "alpha_priority_label": alpha_label,
        "factor_scores": {
            "divergence": round(score_div, 1),
            "roe": round(score_roe, 1),
            "target": round(score_target, 1),
            "pbr": round(score_pbr, 1),
            "foreign": round(score_foreign, 1),
            "momentum": round(score_momentum, 1),
            "mcap": round(score_mcap, 1),
            "macro": round(score_macro, 1),
        },
    }


def get_dart_screener_results(conditions: dict):
    """
    ROE / PBR / PER 관점의 핵심 종목 필터링 엔진:
    - ROE가 높은 수준(예: ROE >= 8~12%)이거나 전분기 대비 증가(QoQ ΔROE >= +0.5~+2.0%p)하는 상황에서
    - PBR이 낮고(예: PBR <= 1.0~1.5배) 전분기 대비 PBR이 크게 늘어나지 않은(QoQ ΔPBR <= +0.10~+0.20배)
      저평가·고효율(High ROE/PBR Ratio) 종목을 선별합니다.
    """
    ensure_tetris_roe_pbr_seeded()
    try:
        from tetris_foreign_sync import ensure_tetris_foreign_columns
        ensure_tetris_foreign_columns()
    except Exception:
        pass
    try:
        from tetris_fundamentals_sync import ensure_tetris_fundamentals_columns
        ensure_tetris_fundamentals_columns()
    except Exception:
        pass
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("SELECT * FROM tetris_roe_pbr_screener")
    rows = [dict(r) for r in c.fetchall()]
    conn.close()

    # 목표가 분산도·30일 수정 모멘텀 일괄 로드 (캐시 기반 초고속)
    target_quant_map = get_target_quant_metrics_map()

    # 필터 파라미터 파싱
    # 1) ROE 및 전분기 대비 ROE 개선(우상향 기울기) 결합 모드:
    #    - "HIGH_OR_UP" (디폴트 추천): (현재 ROE >= min_roe) OR (전분기 대비 ROE 증감 >= min_qoq_roe_diff & 현재 ROE >= floor_roe)
    #    - "HIGH_AND_UP": (현재 ROE >= min_roe) AND (전분기 대비 ROE 증감 >= min_qoq_roe_diff)
    #    - "GROWTH_UPWARD" (성장주 우상향 전용): PBR 상한 제약과 무관하게 (현재 ROE >= min_roe) 이면서 동시에 전분기 대비 ROE 기울기가 우상향(qoq_roe_diff > 0 & qoq_roe_diff >= min_qoq_roe_diff)인 종목만 채택
    #    - "HIGH_ONLY": 현재 ROE 범위만 체크
    #    - "UP_ONLY": 전분기 대비 ROE 증가만 체크
    roe_mode = str(conditions.get("roe_filter_mode", "HIGH_OR_UP")).upper()
    only_upward_slope = bool(conditions.get("only_upward_slope", False)) or (roe_mode == "GROWTH_UPWARD")

    use_roe = bool(conditions.get("use_roe", True))
    min_roe = float(conditions.get("min_roe", 8.0))
    max_roe = float(conditions.get("max_roe", 100.0))

    use_qoq_roe = bool(conditions.get("use_qoq_roe", True))
    min_qoq_roe_diff = float(conditions.get("min_qoq_roe_diff", 1.0))
    min_roe_floor_for_qoq = float(conditions.get("min_roe_floor_for_qoq", 3.0))

    # 하위 호환: 기존 프론트엔드가 use_yoy_roe_up으로 보낸 경우에도 지원
    if "use_qoq_roe" not in conditions and conditions.get("use_yoy_roe_up", False):
        use_qoq_roe = True
        min_qoq_roe_diff = float(conditions.get("min_yoy_roe_diff", 0.0))

    # 2) PBR 절대 수준 필터 (저PBR)
    use_pbr = bool(conditions.get("use_pbr", True))
    min_pbr = float(conditions.get("min_pbr", 0.1))
    max_pbr = float(conditions.get("max_pbr", 1.5))

    # 3) 전분기 대비 PBR 상승폭 제한 필터 (하위 호환용, 기본 비활성화)
    use_qoq_pbr_limit = bool(conditions.get("use_qoq_pbr_limit", False))
    max_qoq_pbr_diff = float(conditions.get("max_qoq_pbr_diff", 0.15))
    max_qoq_pbr_growth_pct = float(conditions.get("max_qoq_pbr_growth_pct", 20.0))
    if max_qoq_pbr_diff < 0:
        max_qoq_pbr_diff = 0.15
    if max_qoq_pbr_growth_pct < 0:
        max_qoq_pbr_growth_pct = 15.0

    # 4) ④ 시가총액 규모 필터 (대형주 >= 1조 / 중형주 2천억~1조 / 소형주 < 2천억)
    use_mcap_tier = bool(conditions.get("use_mcap_tier", True))
    raw_tiers = conditions.get("mcap_tiers")
    if isinstance(raw_tiers, list) and len(raw_tiers) > 0:
        mcap_tiers = {str(t).upper().strip() for t in raw_tiers}
    else:
        mcap_tiers = {"LARGE", "MID", "SMALL"}

    # 5) ⑤ 배당수익률 (%) 범위 필터 (기존 PER 범위 대체)
    use_div_yield = bool(conditions.get("use_div_yield", False))
    min_div_yield = float(conditions.get("min_div_yield", 0.0))
    max_div_yield = float(conditions.get("max_div_yield", 20.0))

    # 하위 호환용 PER 필터 (기본 비활성화)
    use_per = bool(conditions.get("use_per", False))
    min_per = float(conditions.get("min_per", 0.5))
    max_per = float(conditions.get("max_per", 25.0))

    # 6) ⑥ 외국인 순매수 강도 필터 (시총 대비 20일 · 5일 누적 순매수금액 비율 및 강도 변화율)
    use_foreign_intensity = bool(conditions.get("use_foreign_intensity", False))
    foreign_mode = str(conditions.get("foreign_mode", "BOTH_20D_5D")).upper().strip()
    min_foreign_20d_pct = float(conditions.get("min_foreign_20d_pct", 0.1))
    min_foreign_5d_pct = float(conditions.get("min_foreign_5d_pct", 0.05))
    min_foreign_change_pct = float(conditions.get("min_foreign_change_pct", 0.0))

    # 하위 호환용: ROE/PBR 가성비 비율 (기본 비활성화)
    use_roe_pbr_ratio = bool(conditions.get("use_roe_pbr_ratio", False))
    min_roe_pbr_ratio = float(conditions.get("min_roe_pbr_ratio", 10.0))

    # 보조 필터: 주가 상승률 및 최소 시총
    use_price_change = bool(conditions.get("use_price_change", False)) or bool(conditions.get("use_yoy_price_up", False))
    min_price_change = float(conditions.get("min_price_change", conditions.get("min_yoy_price_growth", -30.0)))
    max_price_change = float(conditions.get("max_price_change", 50.0))

    use_mcap = bool(conditions.get("use_mcap", False))
    min_mcap_eok = float(conditions.get("min_mcap_eok", 0.0))
    max_mcap_eok = float(conditions.get("max_mcap_eok", 0.0))

    market_filter = str(conditions.get("market_filter", "ALL")).upper()
    sector_filter = str(conditions.get("sector_filter", "ALL")).strip()
    sub_sector_filter = str(conditions.get("sub_sector_filter", "ALL")).strip()
    bypass_valuation_filters = bool(conditions.get("bypass_valuation_filters", False))
    turnaround_filter = str(conditions.get("turnaround_filter", "ALL")).upper()
    sort_by = str(conditions.get("sort_by", "SCORE_DESC")).upper()
    score_weights = conditions.get("score_weights") if isinstance(conditions.get("score_weights"), dict) else None
    macro_regime = str(conditions.get("macro_regime", "BALANCED")).upper()
    mcap_preference = str(conditions.get("mcap_preference", "LARGE_PREF")).upper()
    cyclical_filter = str(conditions.get("cyclical_filter", "ALL")).upper()

    results = []
    for r in rows:
        name_raw = str(r.get("name") or "").strip()
        price_val = float(r.get("price") or 0.0)
        mcap_eok = float(r.get("market_cap_eok") or 0.0)
        # 상장폐지·비활성(가격/시총 0원)·스팩·정리매매 종목 자동 제외
        if not name_raw or price_val <= 0 or mcap_eok <= 0:
            continue
        if any(bad_kw in name_raw for bad_kw in ("스팩", "SPAC", "정리매매", "상장폐지")):
            continue

        roe = float(r.get("roe") or 0.0)
        prev_q_roe = float(r.get("prev_q_roe") or 0.0)
        qoq_roe_diff = float(r.get("qoq_roe_diff") or 0.0)
        pbr = float(r.get("pbr") or 0.0)
        prev_q_pbr = float(r.get("prev_q_pbr") or 0.0)
        qoq_pbr_diff = float(r.get("qoq_pbr_diff") or 0.0)
        qoq_pbr_growth_pct = float(r.get("qoq_pbr_growth_pct") or 0.0)
        per = float(r.get("per") or 0.0)
        div_yield = float(r.get("div_yield") or 0.0)
        eps_val = float(r.get("eps") or 0.0)
        dps_val = float(r.get("dps") or 0.0)
        if dps_val <= 0 and div_yield > 0 and price_val > 0:
            dps_val = round(price_val * div_yield / 100.0, 0)
        payout_ratio = float(r.get("payout_ratio") or 0.0)
        if payout_ratio <= 0 and dps_val > 0 and eps_val > 0:
            pr_calc = (dps_val / eps_val) * 100.0
            if 0 < pr_calc <= 300.0:
                payout_ratio = round(pr_calc, 1)
        roe_pbr_ratio = float(r.get("roe_pbr_ratio") or 0.0)
        qoq_price_g = float(r.get("qoq_price_growth_pct") or 0.0)
        yoy_price_g = float(r.get("yoy_price_growth_pct") or 0.0)
        raw_mom_s = r.get("news_momentum_score")
        news_momentum_score = float(raw_mom_s) if raw_mom_s is not None else 50.0
        news_momentum_raw = float(r.get("news_momentum_raw") or 0.0)
        catalyst_themes = str(r.get("catalyst_themes") or "").strip()
        catalyst_summary = str(r.get("catalyst_summary") or "").strip()
        if mcap_eok >= 10000.0:
            mcap_tier = "LARGE"
            mcap_tier_label = "대형주"
        elif mcap_eok >= 2000.0:
            mcap_tier = "MID"
            mcap_tier_label = "중형주"
        else:
            mcap_tier = "SMALL"
            mcap_tier_label = "소형주"

        f_net_20d = float(r.get("foreign_net_20d_eok") or 0.0)
        f_net_5d = float(r.get("foreign_net_5d_eok") or 0.0)
        f_int_20d = float(r.get("foreign_intensity_20d_pct") or 0.0)
        f_int_5d = float(r.get("foreign_intensity_5d_pct") or 0.0)
        f_int_chg = float(r.get("foreign_intensity_change_pct") or 0.0)
        f_hold_ratio = float(r.get("foreign_hold_ratio") or 0.0)
        f_hold_diff_20d = float(r.get("foreign_hold_diff_20d") or 0.0)
        f_updated_at = str(r.get("foreign_updated_at") or "")
        target_price = float(r.get("target_price") or 0.0)
        target_upside_pct = float(r.get("target_upside_pct") or 0.0)
        target_price_source = str(r.get("target_price_source") or "NONE")
        price_change_20d_pct = float(r.get("price_change_20d_pct") or 0.0)

        # 실제 증권사 목표가 5MA·분산도·30일 수정 모멘텀 매핑 및 보강
        clean_tk_code = str(r.get("ticker") or "").replace("KRX:", "").strip()
        tq = target_quant_map.get(clean_tk_code)
        if tq and float(tq.get("target_ma5") or 0.0) > 0 and price_val > 0:
            if target_price <= 0 or target_price_source != "CONSENSUS":
                target_price = float(tq["target_ma5"])
                target_upside_pct = round(((target_price - price_val) / price_val) * 100.0, 1)
                target_price_source = "CONSENSUS"
        elif target_price > 0 and price_val > 0 and abs(target_upside_pct) < 0.001:
            target_upside_pct = round(((target_price - price_val) / price_val) * 100.0, 1)

        mkt = str(r.get("market") or "")
        sec = str(r.get("sector") or "").strip()
        sub_sec = str(r.get("sub_sector") or sec or "기타").strip()
        biz_desc = str(r.get("business_desc") or "").strip()
        cyclical_type, cyclical_label = _classify_cyclical_type(sec, sub_sec)
        if cyclical_filter in ("CYCLICAL", "DEFENSIVE", "GROWTH") and cyclical_type != cyclical_filter:
            continue

        # ROE 적자↔흑자 턴어라운드 / 반전 유형 분류:
        if prev_q_roe < 0 and roe > 0:
            roe_turnaround_type = "TURNAROUND_PROFIT"
        elif prev_q_roe > 0 and roe < 0:
            roe_turnaround_type = "TURNAROUND_LOSS"
        elif prev_q_roe >= 0 and roe >= 0:
            roe_turnaround_type = "PROFIT_UP" if qoq_roe_diff >= 0 else "PROFIT_DOWN"
        else:
            roe_turnaround_type = "CONT_LOSS"

        if market_filter == "KOSPI" and "코스피" not in mkt:
            continue
        if market_filter == "KOSDAQ" and "코스닥" not in mkt:
            continue
        if sector_filter and sector_filter != "ALL" and sec != sector_filter and sub_sec != sector_filter:
            continue
        if sub_sector_filter and sub_sector_filter != "ALL" and sub_sec != sub_sector_filter:
            continue

        # ★ 사용자가 '흑자→적자 반전(TURNAROUND_LOSS)' 전용 조회를 선택한 경우에는 적자(roe < 0) 및 PER<=0 종목도 반드시 통과시켜 확인 가능하게 처리
        if turnaround_filter == "TURNAROUND_PROFIT":
            if roe_turnaround_type != "TURNAROUND_PROFIT":
                continue
        elif turnaround_filter == "TURNAROUND_LOSS":
            if roe_turnaround_type != "TURNAROUND_LOSS":
                continue
        elif turnaround_filter == "BOTH_REVERSAL":
            if roe_turnaround_type not in ("TURNAROUND_PROFIT", "TURNAROUND_LOSS"):
                continue
        elif turnaround_filter == "EXCLUDE_TURNAROUND_LOSS":
            if roe_turnaround_type == "TURNAROUND_LOSS":
                continue

        is_loss_reversal_mode = (
            turnaround_filter in ("TURNAROUND_LOSS", "BOTH_REVERSAL")
            and roe_turnaround_type == "TURNAROUND_LOSS"
        ) or bypass_valuation_filters

        # [핵심 조건 1] ROE 수준 & 전분기 대비 ROE 개선(기울기 우상향) 필터
        cond_high_roe = (min_roe <= roe <= max_roe)
        cond_qoq_roe_up = (qoq_roe_diff >= min_qoq_roe_diff) and (roe >= min_roe_floor_for_qoq) and (roe <= max_roe)

        # 성장주 우상향 전용 모드(only_upward_slope / GROWTH_UPWARD):
        # 반드시 현재분기(25.4Q~26.3Q) ROE 절대수준이 기준치(기본 10%) 이상이면서
        # 전분기(25.3Q~26.2Q) 대비 현재분기 ROE 증감폭(기울기 ΔROE = cur_roe - prev_q_roe)이 양수(> 0) 및 최소 증감폭 이상인 우상향 종목만 채택!
        if not is_loss_reversal_mode:
            if only_upward_slope:
                eff_min_roe = min_roe if use_roe else 10.0
                eff_min_slope = max(0.01, min_qoq_roe_diff if (use_qoq_roe and min_qoq_roe_diff > 0) else 0.01)
                if not (eff_min_roe <= roe <= max_roe and qoq_roe_diff >= eff_min_slope and qoq_roe_diff > 0):
                    continue
            elif use_roe and use_qoq_roe:
                if roe_mode in ("HIGH_AND_UP", "GROWTH_UPWARD"):
                    if not (cond_high_roe and cond_qoq_roe_up and qoq_roe_diff > 0):
                        continue
                else:
                    # HIGH_OR_UP: ROE가 이미 높은 수준이거나, 전분기 대비 뚜렷하게 증가하는 종목 모두 포착
                    if not (cond_high_roe or cond_qoq_roe_up):
                        continue
            elif use_roe:
                if not cond_high_roe:
                    continue
            elif use_qoq_roe:
                if not cond_qoq_roe_up:
                    continue

        # [핵심 조건 2] PBR 절대 수준 필터 (저PBR)
        if use_pbr and not is_loss_reversal_mode:
            if pbr < min_pbr or pbr > max_pbr:
                continue

        # [핵심 조건 3] 전분기 대비 PBR이 크게 늘어나지 않은 종목 필터
        if use_qoq_pbr_limit and not is_loss_reversal_mode:
            if qoq_pbr_diff > max_qoq_pbr_diff:
                continue
            if qoq_pbr_growth_pct > max_qoq_pbr_growth_pct:
                continue

        # [핵심 조건 4] ④ 시가총액 규모 필터 (대형주 / 중형주 / 소형주)
        if use_mcap_tier and not bypass_valuation_filters:
            if mcap_tier not in mcap_tiers:
                continue

        # [핵심 조건 5] ⑤ 배당수익률 (%) 범위 필터
        if use_div_yield and not is_loss_reversal_mode:
            if div_yield < min_div_yield or div_yield > max_div_yield:
                continue

        # [하위 호환] PER 범위 필터
        if use_per and not is_loss_reversal_mode:
            if per <= 0 or per < min_per or per > max_per:
                continue

        # [핵심 조건 6] ⑥ 외국인 순매수 강도 필터 (시총 대비 20일·5일 누적 순매수 증가 및 강도 변화율)
        if use_foreign_intensity and not bypass_valuation_filters:
            if foreign_mode == "BOTH_20D_5D":
                if f_int_20d < min_foreign_20d_pct or f_int_5d < min_foreign_5d_pct:
                    continue
            elif foreign_mode == "ACCEL_5D":
                # 5일 시총대비 순매수 강도가 플러스(+)이면서 20일 평균 5일 페이스 대비 증가(가속)한 종목
                if f_int_5d <= 0.0 or f_int_5d < min_foreign_5d_pct or f_int_chg < max(0.0, min_foreign_change_pct):
                    continue
            elif foreign_mode == "ONLY_20D":
                if f_int_20d < min_foreign_20d_pct:
                    continue
            elif foreign_mode == "ONLY_5D":
                if f_int_5d < min_foreign_5d_pct:
                    continue

        # [하위 호환] ROE / PBR 가성비 지수 필터 (ROE ÷ PBR)
        if use_roe_pbr_ratio and not is_loss_reversal_mode:
            if roe_pbr_ratio < min_roe_pbr_ratio:
                continue

        # [보조 조건] 분기 주가 등락률 범위 필터
        if use_price_change:
            if qoq_price_g < min_price_change or qoq_price_g > max_price_change:
                continue

        # [보조 조건] 직접 시가총액 범위 필터
        if use_mcap:
            if min_mcap_eok > 0 and mcap_eok < min_mcap_eok:
                continue
            if max_mcap_eok > 0 and mcap_eok > max_mcap_eok:
                continue

        score_info = _compute_tetris_investment_score(
            roe=roe,
            prev_q_roe=prev_q_roe,
            qoq_roe_diff=qoq_roe_diff,
            pbr=pbr,
            roe_pbr_ratio=roe_pbr_ratio,
            price_chg_60d=qoq_price_g,
            price_chg_20d=price_change_20d_pct,
            target_upside_pct=target_upside_pct,
            target_price_source=target_price_source,
            f_int_20d=f_int_20d,
            f_int_5d=f_int_5d,
            f_int_chg=f_int_chg,
            mcap_tier=mcap_tier,
            cyclical_type=cyclical_type,
            roe_turnaround_type=roe_turnaround_type,
            weights=score_weights,
            macro_regime=macro_regime,
            mcap_preference=mcap_preference,
            news_momentum_score=news_momentum_score,
            target_quant=tq,
        )

        # 선별 사유 태그 생성
        tags = []
        if score_info["alpha_priority_code"] in ("PRIORITY_1_ROE_UP_PRICE_DOWN", "PRIORITY_2_EARNINGS_OUTPACE_PRICE"):
            tags.append(score_info["alpha_priority_label"])
        tags.append(f"{'🔥' if cyclical_type == 'CYCLICAL' else ('🛡️' if cyclical_type == 'DEFENSIVE' else '🚀')}{cyclical_label}")
        if target_price_source == "CONSENSUS" and target_upside_pct >= 20.0:
            tags.append(f"🎯목표가 +{target_upside_pct:.0f}%")
        if tq and tq.get("revision_ratio_30d") is not None and int(tq.get("rev_total_count") or 0) > 0:
            rr = float(tq["revision_ratio_30d"])
            if rr >= 40.0:
                tags.append(f"🔄목표가상향({rr:+.0f}%)")
            elif rr <= -40.0:
                tags.append(f"📉목표가하향({rr:.0f}%)")
        if tq and tq.get("dispersion_stage") == "EXTREME_SPREAD" and tq.get("dispersion_ratio"):
            tags.append(f"⚠️목표가분산({tq['dispersion_ratio']:.1f}배)")
        if mcap_tier == "LARGE":
            tags.append("🏢대형주")
        elif mcap_tier == "MID":
            tags.append("🏬중형주")
        else:
            tags.append("🏠소형주")
        if f_int_20d > 0.1 and f_int_5d > 0.05:
            tags.append(f"🔥외국인 20D({f_int_20d:+.2f}%)·5D({f_int_5d:+.2f}%) 동시매집")
        elif f_int_5d > 0.05 and f_int_chg > 0.05:
            tags.append(f"🚀외국인 5D강도 가속({f_int_chg:+.2f}%p)")
        elif f_int_20d > 0.2:
            tags.append(f"📈외국인 20D매집({f_int_20d:+.2f}%)")
        if roe_turnaround_type == "TURNAROUND_PROFIT":
            tags.append(f"🔥적자→흑자 전환({prev_q_roe:.1f}%→{roe:.1f}%)")
        elif roe_turnaround_type == "TURNAROUND_LOSS":
            tags.append(f"⚠️흑자→적자 반전({prev_q_roe:.1f}%→{roe:.1f}%)")
        if roe >= 12.0:
            tags.append(f"고ROE({roe:.1f}%)")
        if qoq_roe_diff >= 1.0 and roe_turnaround_type != "TURNAROUND_PROFIT":
            tags.append(f"전분기비 ROE +{qoq_roe_diff:.1f}%p↑")
        if pbr <= 0.8:
            tags.append(f"저PBR({pbr:.2f}배)")
        if div_yield >= 3.0:
            tags.append(f"💰고배당({div_yield:.1f}%)")
        if news_momentum_score >= 65.0:
            tags.append(f"⚡촉매모멘텀({news_momentum_score:.0f})")
        elif news_momentum_score <= 38.0:
            tags.append(f"⚠️역풍주의({news_momentum_score:.0f})")

        results.append({
            "ticker": r["ticker"],
            "name": r["name"],
            "market": mkt,
            "sector": sec,
            "sub_sector": sub_sec,
            "business_desc": biz_desc,
            "cyclical_type": cyclical_type,
            "cyclical_label": cyclical_label,
            "style": r["style"],
            "price": int(r.get("price") or 0),
            "market_cap_eok": round(mcap_eok, 1),
            "mcap_tier": mcap_tier,
            "mcap_tier_label": mcap_tier_label,
            "target_price": int(target_price),
            "target_upside_pct": round(target_upside_pct, 1),
            "target_price_source": target_price_source,
            "has_real_target": bool(target_price > 0 and target_price_source == "CONSENSUS"),
            "target_quant_score": score_info["factor_scores"]["target"],
            "target_ma5": float(tq["target_ma5"]) if tq else 0.0,
            "target_revision_ratio_30d": tq.get("revision_ratio_30d") if tq else None,
            "target_rev_up": int(tq.get("rev_up_count") or 0) if tq else 0,
            "target_rev_down": int(tq.get("rev_down_count") or 0) if tq else 0,
            "target_rev_window_days": int(tq.get("rev_window_days") or 30) if tq else 30,
            "target_dispersion_spread_pct": tq.get("dispersion_spread_pct") if tq else None,
            "target_dispersion_ratio": tq.get("dispersion_ratio") if tq else None,
            "target_dispersion_stage": tq.get("dispersion_stage") if tq else "NONE",
            "target_quant_note": tq.get("quant_note") if tq else "",
            "price_change_20d_pct": round(price_change_20d_pct, 2),
            "invest_score": score_info["invest_score"],
            "invest_grade": score_info["invest_grade"],
            "alpha_priority_code": score_info["alpha_priority_code"],
            "alpha_priority_label": score_info["alpha_priority_label"],
            "factor_scores": score_info["factor_scores"],
            "news_momentum_score": round(news_momentum_score, 1),
            "news_momentum_raw": round(news_momentum_raw, 1),
            "catalyst_themes": catalyst_themes,
            "catalyst_summary": catalyst_summary,
            "foreign_net_20d_eok": round(f_net_20d, 2),
            "foreign_net_5d_eok": round(f_net_5d, 2),
            "foreign_intensity_20d_pct": round(f_int_20d, 3),
            "foreign_intensity_5d_pct": round(f_int_5d, 3),
            "foreign_intensity_change_pct": round(f_int_chg, 3),
            "foreign_hold_ratio": round(f_hold_ratio, 2),
            "foreign_hold_diff_20d": round(f_hold_diff_20d, 2),
            "foreign_updated_at": f_updated_at,
            "roe": round(roe, 2),
            "prev_q_roe": round(prev_q_roe, 2),
            "qoq_roe_diff": round(qoq_roe_diff, 2),
            "roe_turnaround_type": roe_turnaround_type,
            "yoy_roe_diff": round(qoq_roe_diff, 2),  # 하위 호환
            "roe_2312": round(float(r.get("roe_2312") or 0.0), 2),
            "roe_2403": round(float(r.get("roe_2403") or 0.0), 2),
            "roe_2406": round(float(r.get("roe_2406") or 0.0), 2),
            "roe_2412_est": round(float(r.get("roe_2412_est") or 0.0), 2),
            "pbr": round(pbr, 2),
            "prev_q_pbr": round(prev_q_pbr, 2),
            "qoq_pbr_diff": round(qoq_pbr_diff, 2),
            "qoq_pbr_growth_pct": round(qoq_pbr_growth_pct, 1),
            "per": round(per, 2),
            "prev_q_per": round(float(r.get("prev_q_per") or 0.0), 2),
            "bps": int(r.get("bps") or 0),
            "eps": int(r.get("eps") or 0),
            "dps": int(round(dps_val)),
            "div_yield": round(div_yield, 2),
            "payout_ratio": round(payout_ratio, 1),
            "roe_pbr_ratio": round(roe_pbr_ratio, 2),
            "qoq_price_growth_pct": round(qoq_price_g, 2),
            "yoy_price_growth_pct": round(yoy_price_g, 2),
            "quarter_label": "전분기(25.3Q~26.2Q) → 현재분기(25.4Q~26.3Q)",
            "selection_tags": tags,
        })

    if sort_by == "SCORE_DESC":
        results.sort(key=lambda x: (x["invest_score"], x["target_upside_pct"], x["qoq_roe_diff"]), reverse=True)
    elif sort_by in ("NAME_ASC", "NAME"):
        results.sort(key=lambda x: str(x.get("name") or ""))
    elif sort_by == "DIV_YIELD_DESC":
        results.sort(key=lambda x: (x["div_yield"], x["invest_score"]), reverse=True)
    elif sort_by == "DIV_YIELD_ASC":
        results.sort(key=lambda x: (x["div_yield"], -x["invest_score"]))
    elif sort_by == "TARGET_UPSIDE":
        results.sort(key=lambda x: (x["target_upside_pct"], x["invest_score"]), reverse=True)
    elif sort_by == "QOQ_ROE_DIFF":
        results.sort(key=lambda x: (x["qoq_roe_diff"], x["roe_pbr_ratio"]), reverse=True)
    elif sort_by == "ROE_DESC":
        results.sort(key=lambda x: (x["roe"], -x["pbr"]), reverse=True)
    elif sort_by == "PBR_ASC":
        results.sort(key=lambda x: (x["pbr"], -x["roe"]))
    elif sort_by == "PER_ASC":
        results.sort(key=lambda x: (x["per"] if x["per"] > 0 else 9999.0, -x["roe"]))
    elif sort_by == "ROE_PBR_RATIO":
        results.sort(key=lambda x: (x["roe_pbr_ratio"], x["qoq_roe_diff"]), reverse=True)
    elif sort_by == "FOREIGN_20D":
        results.sort(key=lambda x: (x["foreign_intensity_20d_pct"], x["foreign_intensity_5d_pct"]), reverse=True)
    elif sort_by == "FOREIGN_5D":
        results.sort(key=lambda x: (x["foreign_intensity_5d_pct"], x["foreign_intensity_20d_pct"]), reverse=True)
    elif sort_by == "FOREIGN_ACCEL":
        results.sort(key=lambda x: (x["foreign_intensity_change_pct"], x["foreign_intensity_5d_pct"]), reverse=True)
    elif sort_by == "MARKET_CAP_DESC":
        results.sort(key=lambda x: x["market_cap_eok"], reverse=True)
    elif sort_by == "NEWS_MOMENTUM":
        results.sort(key=lambda x: (x["news_momentum_score"], x["invest_score"]), reverse=True)
    else:
        # 기본: 종목명 가나다순 정렬
        results.sort(key=lambda x: str(x.get("name") or ""))

    return results


DEFAULT_TETRIS_SCREENER_CONFIG = {
    "roe_filter_mode": "HIGH_OR_UP",
    "only_upward_slope": False,
    "use_roe": True,
    "min_roe": 10.0,
    "max_roe": 80.0,
    "use_qoq_roe": True,
    "min_qoq_roe_diff": 1.0,
    "min_roe_floor_for_qoq": 4.0,
    "use_pbr": True,
    "min_pbr": 0.15,
    "max_pbr": 1.2,
    "use_qoq_pbr_limit": False,
    "max_qoq_pbr_diff": 0.15,
    "max_qoq_pbr_growth_pct": 15.0,
    "use_mcap_tier": True,
    "mcap_tiers": ["LARGE", "MID", "SMALL"],
    "use_div_yield": False,
    "min_div_yield": 0.0,
    "max_div_yield": 15.0,
    "use_per": False,
    "min_per": 1.0,
    "max_per": 15.0,
    "use_foreign_intensity": False,
    "foreign_mode": "BOTH_20D_5D",
    "min_foreign_20d_pct": 0.1,
    "min_foreign_5d_pct": 0.05,
    "min_foreign_change_pct": 0.0,
    "use_roe_pbr_ratio": False,
    "min_roe_pbr_ratio": 10.0,
    "use_price_change": False,
    "min_price_change": -20.0,
    "max_price_change": 25.0,
    "market_filter": "ALL",
    "sort_by": "NAME_ASC",
}


def get_saved_tetris_screener_config(user_id: str = "admin") -> dict:
    uid = _norm_uid(user_id)
    conn = get_db_connection()
    c = conn.cursor()
    c.execute(
        """
        CREATE TABLE IF NOT EXISTS tetris_screener_saved_config (
            user_id TEXT PRIMARY KEY,
            config_json TEXT,
            updated_at TEXT
        )
        """
    )
    c.execute("SELECT config_json, updated_at FROM tetris_screener_saved_config WHERE user_id = ?", (uid,))
    row = c.fetchone()
    conn.close()
    cfg = dict(DEFAULT_TETRIS_SCREENER_CONFIG)
    updated_at = None
    if row and row["config_json"]:
        try:
            import json
            loaded = json.loads(row["config_json"])
            if isinstance(loaded, dict):
                cfg.update(loaded)
            updated_at = row["updated_at"]
        except Exception:
            pass
    return {"config": cfg, "updated_at": updated_at}


def save_tetris_screener_config(config_data: dict, user_id: str = "admin") -> dict:
    import json
    from datetime import datetime, timedelta
    uid = _norm_uid(user_id)
    merged = dict(DEFAULT_TETRIS_SCREENER_CONFIG)
    if isinstance(config_data, dict):
        for k in DEFAULT_TETRIS_SCREENER_CONFIG.keys():
            if k in config_data and config_data[k] is not None:
                merged[k] = config_data[k]
    now_str = (datetime.utcnow() + timedelta(hours=9)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_db_connection()
    c = conn.cursor()
    c.execute(
        """
        CREATE TABLE IF NOT EXISTS tetris_screener_saved_config (
            user_id TEXT PRIMARY KEY,
            config_json TEXT,
            updated_at TEXT
        )
        """
    )
    c.execute(
        """
        INSERT INTO tetris_screener_saved_config (user_id, config_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
            config_json = excluded.config_json,
            updated_at = excluded.updated_at
        """,
        (uid, json.dumps(merged, ensure_ascii=False), now_str),
    )
    conn.commit()
    conn.close()
    return {"config": merged, "updated_at": now_str}

def _norm_uid(user_id: str = "admin") -> str:
    if not user_id or not str(user_id).strip():
        return "admin"
    u = str(user_id).strip()
    if u in ("user_1", "황의춘", "주인장", "관리자", "주인장(관리자)", "h80494", "guest"):
        return "admin"
    return u


def _ensure_trading_ledger_columns(c):
    for extra_col in ["user_id TEXT DEFAULT 'admin'", "batch_id TEXT", "created_at TEXT", "sell_type TEXT DEFAULT 'CLOSE'", "sold_at TEXT"]:
        try:
            c.execute(f"ALTER TABLE trading_ledger ADD COLUMN {extra_col}")
        except Exception:
            pass


def add_realized_pnl(date: str, amount: float, user_id: str = "admin"):
    """일자별 실현손익을 회원별(user_id)로 멱등성 있게 확정 기록(덮어쓰기)하여 중복 합산을 방지합니다."""
    uid = _norm_uid(user_id)
    conn = get_db_connection()
    c = conn.cursor()
    c.execute(
        '''
        INSERT INTO pnl_history (user_id, date, realized_pnl)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id, date) DO UPDATE SET realized_pnl = excluded.realized_pnl
        ''',
        (uid, date, amount),
    )
    conn.commit()
    conn.close()


def get_pnl_history(user_id: str = "admin"):
    uid = _norm_uid(user_id)
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('SELECT * FROM pnl_history WHERE user_id = ? ORDER BY date DESC', (uid,))
    rows = c.fetchall()
    conn.close()
    return [dict(row) for row in rows]


def can_execute_initial_buy(trade_date: str, ticker: str = "", batch_id: str = "", user_id: str = "admin") -> tuple:
    """
    당일 최초 매수주문만 허용하고 이후 추가 매수를 원천 차단합니다 (회원별 user_id 독립 적용).
    반환값: (허용여부: bool, 사유: str)
    """
    from datetime import datetime, timedelta
    from trading_config import get_trading_config

    uid = _norm_uid(user_id)
    cfg = get_trading_config()
    max_stocks = int(cfg["max_stocks"])
    window_sec = int(cfg["initial_buy_window_sec"])

    conn = get_db_connection()
    c = conn.cursor()
    _ensure_trading_ledger_columns(c)

    # 1) 이미 당일 정산 완료된 기록이 있으면 추가 매수 불가
    c.execute("SELECT 1 FROM trade_ledger WHERE user_id = ? AND date = ?", (uid, trade_date))
    if c.fetchone():
        conn.close()
        return False, "금일 매매 정산이 이미 완료되어 추가 매수가 불가합니다."

    c.execute(
        "SELECT id, ticker, status, batch_id, created_at FROM trading_ledger WHERE user_id = ? AND trade_date = ? ORDER BY id ASC",
        (uid, trade_date),
    )
    ledger_rows = c.fetchall()

    if any(r["status"] == "SELL" for r in ledger_rows):
        conn.close()
        return False, "금일 매도 정산이 이미 진행되어 추가 매수가 불가합니다."

    # 당일 최초 매수 전이라면 전일 보유잔고(holdings)가 남아있더라도 금일 매수를 차단하지 않도록 정리
    if not ledger_rows:
        if ticker or batch_id:
            c.execute("DELETE FROM holdings WHERE user_id = ?", (uid,))
            conn.commit()
        conn.close()
        return True, "OK"

    # 2) 동일 종목 중복/추가 매수 차단
    if ticker:
        pure_t = ticker.split(":")[-1]
        c.execute("SELECT 1 FROM holdings WHERE user_id = ? AND (ticker = ? OR ticker = ?)", (uid, ticker, pure_t))
        if c.fetchone() or any((r["ticker"] or "").split(":")[-1] == pure_t for r in ledger_rows):
            conn.close()
            return False, f"{pure_t} 종목은 금일 이미 매수되어 추가 매수가 불가합니다."

    # 3) 종목 수 한도 검사 (기본 20종목)
    c.execute("SELECT COUNT(*) AS cnt FROM holdings WHERE user_id = ?", (uid,))
    h_cnt = int(c.fetchone()["cnt"] or 0)
    distinct_tickers = set((r["ticker"] or "").split(":")[-1] for r in ledger_rows if r["ticker"])
    if h_cnt >= max_stocks or len(distinct_tickers) >= max_stocks:
        conn.close()
        return False, f"최대 매수 종목 수({max_stocks}종목) 한도에 도달하여 추가 매수가 불가합니다."

    # 4) 당일 최초 매수 세션 여부 검증
    if ledger_rows:
        if not batch_id:
            conn.close()
            return False, "금일 최초 매수주문 이후 추가 매수는 허용되지 않습니다."

        existing_batches = [r["batch_id"] for r in ledger_rows if r["batch_id"]]
        if not existing_batches or batch_id not in existing_batches:
            conn.close()
            return False, "금일 최초 매수주문 이후 추가 매수는 허용되지 않습니다."

        first_ts_str = next((r["created_at"] for r in ledger_rows if r["created_at"]), None)
        if first_ts_str:
            try:
                first_dt = datetime.fromisoformat(first_ts_str)
                now_kst = datetime.utcnow() + timedelta(hours=9)
                if (now_kst - first_dt).total_seconds() > window_sec:
                    conn.close()
                    return False, "금일 최초 매수주문 가능 시간이 경과하여 추가 매수는 허용되지 않습니다."
            except Exception:
                pass

    conn.close()
    return True, "OK"


def get_today_buy_total(trade_date: str, user_id: str = "admin") -> float:
    """당일 누적 매수금액을 회원별(user_id)로 반환합니다."""
    uid = _norm_uid(user_id)
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("SELECT COALESCE(SUM(buy_price * qty), 0) AS total FROM holdings WHERE user_id = ?", (uid,))
    h_total = float(c.fetchone()["total"] or 0.0)
    c.execute("SELECT COALESCE(SUM(buy_price * qty), 0) AS total FROM trading_ledger WHERE user_id = ? AND trade_date = ?", (uid, trade_date))
    l_total = float(c.fetchone()["total"] or 0.0)
    conn.close()
    return max(h_total, l_total)


def update_holding(ticker: str, name: str, qty: int, price: float, user_id: str = "admin"):
    from trading_config import get_trading_config
    uid = _norm_uid(user_id)
    cfg = get_trading_config()
    max_per_stock = float(cfg["max_per_stock_capital"])
    pure_t = str(ticker).split(":")[-1].strip()
    krx_t = f"KRX:{pure_t}"

    conn = get_db_connection()
    c = conn.cursor()
    c.execute(
        'SELECT * FROM holdings WHERE user_id = ? AND (ticker = ? OR ticker = ? OR ticker = ?)',
        (uid, ticker, pure_t, krx_t),
    )
    row = c.fetchone()
    if row:
        matched_t = row['ticker']
        if qty > 0:
            # 최초 매수 이후 동일 종목 추가 매수(수량 누적) 원천 차단
            conn.close()
            return
        new_qty = int(row['qty'] or 0) + qty
        if new_qty <= 0:
            c.execute(
                'DELETE FROM holdings WHERE user_id = ? AND (ticker = ? OR ticker = ? OR ticker = ?)',
                (uid, matched_t, pure_t, krx_t),
            )
        else:
            c.execute(
                'UPDATE holdings SET qty = ?, buy_price = ? WHERE user_id = ? AND ticker = ?',
                (new_qty, row['buy_price'], uid, matched_t),
            )
    else:
        if qty > 0 and price > 0:
            capped_qty = min(qty, int(max_per_stock // price))
            if capped_qty > 0:
                c.execute(
                    'INSERT INTO holdings (user_id, ticker, name, buy_price, qty) VALUES (?, ?, ?, ?, ?)',
                    (uid, pure_t, name, price, capped_qty),
                )
    conn.commit()
    conn.close()


def sell_single_holding(ticker: str, qty: int, sell_price: float = 0.0, name: str = "", user_id: str = "admin") -> dict:
    """
    장중 개별 보유 종목을 즉시 매도 처리하고, holdings 차감/삭제 및 trading_ledger 상태('SELL') 갱신을 원자적으로 수행합니다.
    (get_holdings() 호출 시 이미 매도된 종목이 다시 복원되는 현상을 완벽히 방지합니다.)
    """
    from datetime import datetime, timedelta
    from trading_config import calculate_settlement_metrics

    uid = _norm_uid(user_id)
    pure_t = str(ticker).split(":")[-1].strip()
    krx_t = f"KRX:{pure_t}"
    today_str = (datetime.utcnow() + timedelta(hours=9)).strftime("%Y-%m-%d")

    conn = get_db_connection()
    c = conn.cursor()
    _ensure_trading_ledger_columns(c)

    # 1. holdings 테이블에서 해당 종목 조회
    c.execute(
        "SELECT ticker, name, buy_price, qty FROM holdings WHERE user_id = ? AND (ticker = ? OR ticker = ? OR ticker = ?)",
        (uid, ticker, pure_t, krx_t),
    )
    h_row = c.fetchone()

    # 2. trading_ledger에서 당일 매수 레코드 조회
    c.execute(
        "SELECT id, ticker, name, buy_price, qty, status FROM trading_ledger WHERE user_id = ? AND trade_date = ? AND (ticker = ? OR ticker = ? OR ticker = ?) ORDER BY id ASC",
        (uid, today_str, ticker, pure_t, krx_t),
    )
    l_rows = c.fetchall()

    held_qty = int(h_row["qty"]) if h_row and h_row["qty"] else (int(l_rows[0]["qty"]) if l_rows and l_rows[0]["qty"] else max(1, int(qty or 1)))
    buy_price = float(h_row["buy_price"]) if h_row and h_row["buy_price"] else (float(l_rows[0]["buy_price"]) if l_rows and l_rows[0]["buy_price"] else float(sell_price or 0.0))
    stock_name = (h_row["name"] if h_row and h_row["name"] else (l_rows[0]["name"] if l_rows and l_rows[0]["name"] else (name or pure_t)))

    exec_sell_price = float(sell_price) if (sell_price and float(sell_price) > 0) else buy_price
    sell_qty = min(held_qty, max(1, int(qty))) if qty and int(qty) > 0 else held_qty
    remaining_qty = max(0, held_qty - sell_qty)
    item_pnl = round((exec_sell_price - buy_price) * sell_qty, 0)

    # 3. holdings 업데이트 또는 삭제
    if remaining_qty <= 0:
        c.execute(
            "DELETE FROM holdings WHERE user_id = ? AND (ticker = ? OR ticker = ? OR ticker = ?)",
            (uid, ticker, pure_t, krx_t),
        )
    else:
        c.execute(
            "UPDATE holdings SET qty = ? WHERE user_id = ? AND (ticker = ? OR ticker = ? OR ticker = ?)",
            (remaining_qty, uid, ticker, pure_t, krx_t),
        )

    # 4. trading_ledger 업데이트 (전량 매도 시 status='SELL', sell_type='INTRADAY', 부분 매도 시 잔여 BUY + 매도분 SELL 분리 기록)
    now_kst_iso = (datetime.utcnow() + timedelta(hours=9)).isoformat(timespec="seconds")
    if l_rows:
        primary_id = l_rows[0]["id"]
        if remaining_qty <= 0:
            c.execute(
                "UPDATE trading_ledger SET name = ?, buy_price = ?, sell_price = ?, qty = ?, pnl = ?, status = 'SELL', sell_type = 'INTRADAY', sold_at = ? WHERE id = ?",
                (stock_name, buy_price, exec_sell_price, sell_qty, item_pnl, now_kst_iso, primary_id),
            )
        else:
            c.execute(
                "UPDATE trading_ledger SET qty = ? WHERE id = ?",
                (remaining_qty, primary_id),
            )
            c.execute(
                """
                INSERT INTO trading_ledger (user_id, trade_date, ticker, name, buy_price, sell_price, qty, pnl, status, sell_type, sold_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SELL', 'INTRADAY', ?)
                """,
                (uid, today_str, pure_t, stock_name, buy_price, exec_sell_price, sell_qty, item_pnl, now_kst_iso),
            )
    else:
        c.execute(
            """
            INSERT INTO trading_ledger (user_id, trade_date, ticker, name, buy_price, sell_price, qty, pnl, status, sell_type, sold_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SELL', 'INTRADAY', ?)
            """,
            (uid, today_str, pure_t, stock_name, buy_price, exec_sell_price, sell_qty, item_pnl, now_kst_iso),
        )

    conn.commit()
    conn.close()

    # 5. 장중 개별 종목 매도 즉시 일자별 매매원장(trade_ledger) 및 실현손익(pnl_history)에 차익 누적 반영
    ledger_summary = sync_daily_realized_ledger(today_str, user_id=uid)

    return {
        "ticker": pure_t,
        "name": stock_name,
        "sold_qty": sell_qty,
        "remaining_qty": remaining_qty,
        "buy_price": buy_price,
        "sell_price": exec_sell_price,
        "pnl": item_pnl,
        "daily_realized_net_pnl": ledger_summary.get("net_pnl", item_pnl),
        "daily_realized_return_rate": ledger_summary.get("return_rate", 0.0),
    }


def sync_daily_realized_ledger(trade_date: str, user_id: str = "admin") -> dict:
    """
    당일(trade_date) trading_ledger에서 매도 확정(status='SELL')된 모든 종목(장중 개별매도 + 장마감 일괄매도)을 합산하여
    일자별 요약 매매원장(trade_ledger) 및 실현손익(pnl_history)에 즉시 반영합니다.
    """
    from trading_config import get_trading_config, calculate_settlement_metrics

    uid = _norm_uid(user_id)
    cfg = get_trading_config()
    max_total = float(cfg["max_total_capital"])

    conn = get_db_connection()
    c = conn.cursor()
    _ensure_trading_ledger_columns(c)
    c.execute(
        "SELECT buy_price, sell_price, qty, pnl FROM trading_ledger WHERE user_id = ? AND trade_date = ? AND status = 'SELL'",
        (uid, trade_date),
    )
    sold_rows = c.fetchall()
    if not sold_rows:
        conn.close()
        return {"total_buy": 0.0, "total_sell": 0.0, "net_pnl": 0.0, "return_rate": 0.0, "sold_count": 0}

    tot_b = sum(float(r["buy_price"] or 0) * int(r["qty"] or 0) for r in sold_rows)
    tot_s = sum(float(r["sell_price"] or r["buy_price"] or 0) * int(r["qty"] or 0) for r in sold_rows)
    if tot_b > max_total and tot_b > 0:
        scale = max_total / tot_b
        tot_b = round(tot_b * scale, 2)
        tot_s = round(tot_s * scale, 2)

    metrics = calculate_settlement_metrics(tot_b, tot_s)
    c.execute(
        """
        INSERT INTO trade_ledger (user_id, date, total_buy, total_sell, fees, tax, net_pnl, return_rate)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, date) DO UPDATE SET
            total_buy = excluded.total_buy,
            total_sell = excluded.total_sell,
            fees = excluded.fees,
            tax = excluded.tax,
            net_pnl = excluded.net_pnl,
            return_rate = excluded.return_rate
        """,
        (uid, trade_date, tot_b, tot_s, metrics["fees"], metrics["tax"], metrics["net_pnl"], metrics["return_rate"]),
    )
    c.execute(
        """
        INSERT INTO pnl_history (user_id, date, realized_pnl)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id, date) DO UPDATE SET realized_pnl = excluded.realized_pnl
        """,
        (uid, trade_date, metrics["net_pnl"]),
    )
    conn.commit()
    conn.close()
    return {
        "total_buy": tot_b,
        "total_sell": tot_s,
        "fees": metrics["fees"],
        "tax": metrics["tax"],
        "net_pnl": metrics["net_pnl"],
        "return_rate": metrics["return_rate"],
        "sold_count": len(sold_rows),
    }


def get_holdings(user_id: str = "admin"):
    from datetime import datetime, timedelta
    uid = _norm_uid(user_id)
    now_kst = datetime.utcnow() + timedelta(hours=9)
    today_str = now_kst.strftime("%Y-%m-%d")
    time_val = now_kst.hour * 60 + now_kst.minute

    conn = get_db_connection()
    c = conn.cursor()

    # 1) 당일 이미 종가/일괄 매도 정산(status='SELL' 또는 trade_ledger 정산)이 완료되었거나,
    #    전일 이전 잔고가 남아있는 경우 holdings를 즉시 비움
    c.execute(
        "SELECT COUNT(*) FROM trading_ledger WHERE user_id = ? AND trade_date = ? AND status = 'SELL'",
        (uid, today_str),
    )
    sold_today_cnt = c.fetchone()[0]
    c.execute(
        "SELECT COUNT(*) FROM trading_ledger WHERE user_id = ? AND trade_date = ? AND status = 'BUY'",
        (uid, today_str),
    )
    active_buy_today_cnt = c.fetchone()[0]

    if sold_today_cnt > 0 and active_buy_today_cnt == 0:
        c.execute("DELETE FROM holdings WHERE user_id = ?", (uid,))
        conn.commit()
        conn.close()
        return []

    c.execute('SELECT ticker, name, buy_price as buyPrice, qty FROM holdings WHERE user_id = ?', (uid,))
    rows = c.fetchall()

    # 전일 미정리 잔고가 남아있고 금일 매수 내역이 아예 없는 경우 정리
    if rows and active_buy_today_cnt == 0 and sold_today_cnt == 0:
        c.execute("SELECT MAX(trade_date) FROM trading_ledger WHERE user_id = ?", (uid,))
        latest_td = (c.fetchone() or [None])[0]
        if latest_td and latest_td < today_str:
            c.execute("DELETE FROM holdings WHERE user_id = ?", (uid,))
            conn.commit()
            rows = []

    # 2) 장중(15:30 이전) 금일 매수 상태(status='BUY')인데 holdings가 비어있는 경우에만 자동 복원
    if not rows and time_val < (15 * 60 + 30) and active_buy_today_cnt > 0:
        c.execute(
            "SELECT ticker, name, buy_price, qty FROM trading_ledger WHERE user_id = ? AND trade_date = ? AND status = 'BUY' ORDER BY id ASC",
            (uid, today_str),
        )
        buy_rows = c.fetchall()
        if buy_rows:
            for br in buy_rows:
                tk = br["ticker"]
                nm = br["name"] or tk
                bp = float(br["buy_price"] or 0)
                qt = int(br["qty"] or 0)
                if tk and bp > 0 and qt > 0:
                    c.execute(
                        "INSERT OR IGNORE INTO holdings (user_id, ticker, name, buy_price, qty) VALUES (?, ?, ?, ?, ?)",
                        (uid, tk, nm, bp, qt),
                    )
            conn.commit()
            c.execute('SELECT ticker, name, buy_price as buyPrice, qty FROM holdings WHERE user_id = ?', (uid,))
            rows = c.fetchall()

    conn.close()
    return [dict(row) for row in rows]


def clear_holdings(user_id: str = "admin"):
    uid = _norm_uid(user_id)
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('DELETE FROM holdings WHERE user_id = ?', (uid,))
    conn.commit()
    conn.close()


def add_ledger_record(date: str, total_buy: float, total_sell: float, fees: float, tax: float, net_pnl: float, return_rate: float, user_id: str = "admin"):
    """
    당일 일괄 매도 정산 결과를 회원별(user_id)로 trade_ledger에 멱등성 있게 덮어쓰기(UPSERT)합니다.
    """
    from trading_config import get_trading_config, calculate_settlement_metrics
    uid = _norm_uid(user_id)
    cfg = get_trading_config()
    max_total = float(cfg["max_total_capital"])

    if total_buy > max_total and total_buy > 0:
        scale = max_total / total_buy
        total_buy = round(total_buy * scale, 2)
        total_sell = round(total_sell * scale, 2)
        metrics = calculate_settlement_metrics(total_buy, total_sell)
        fees = metrics["fees"]
        tax = metrics["tax"]
        net_pnl = metrics["net_pnl"]
        return_rate = metrics["return_rate"]

    conn = get_db_connection()
    c = conn.cursor()
    c.execute(
        '''
        INSERT INTO trade_ledger (user_id, date, total_buy, total_sell, fees, tax, net_pnl, return_rate)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, date) DO UPDATE SET
            total_buy = excluded.total_buy,
            total_sell = excluded.total_sell,
            fees = excluded.fees,
            tax = excluded.tax,
            net_pnl = excluded.net_pnl,
            return_rate = excluded.return_rate
        ''',
        (uid, date, total_buy, total_sell, fees, tax, net_pnl, return_rate),
    )
    conn.commit()
    conn.close()


def record_trading_buy(trade_date: str, ticker: str, name: str, buy_price: float, qty: int, batch_id: str = "", user_id: str = "admin"):
    """
    당일 최초 매수 주문 체결 내역을 회원별(user_id)로 상세 거래원장(trading_ledger)에 단일 기록합니다.
    """
    from datetime import datetime, timedelta
    from trading_config import get_trading_config

    uid = _norm_uid(user_id)
    cfg = get_trading_config()
    max_per_stock = float(cfg["max_per_stock_capital"])
    if buy_price > 0:
        qty = min(qty, int(max_per_stock // buy_price))
    if qty <= 0:
        return

    now_kst_iso = (datetime.utcnow() + timedelta(hours=9)).isoformat(timespec="seconds")

    conn = get_db_connection()
    c = conn.cursor()
    _ensure_trading_ledger_columns(c)
    c.execute("SELECT id FROM trading_ledger WHERE user_id = ? AND trade_date = ? AND ticker = ?", (uid, trade_date, ticker))
    row = c.fetchone()
    if not row:
        c.execute('''
            INSERT INTO trading_ledger (user_id, trade_date, ticker, name, buy_price, qty, status, batch_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'BUY', ?, ?)
        ''', (uid, trade_date, ticker, name, buy_price, qty, batch_id or None, now_kst_iso))
    conn.commit()
    conn.close()


def record_trading_sell_all(trade_date: str, sell_items: list, user_id: str = "admin"):
    """
    일괄 매도시 각 종목의 매도가, 실현손익 및 SELL 상태를 회원별(user_id)로 trading_ledger에 확정 기록합니다.
    (이미 장중 개별매각 sell_type='INTRADAY'로 확정된 종목은 절대 덮어쓰지 않고 보존합니다.)
    """
    from datetime import datetime, timedelta
    uid = _norm_uid(user_id)
    now_kst_iso = (datetime.utcnow() + timedelta(hours=9)).isoformat(timespec="seconds")
    conn = get_db_connection()
    c = conn.cursor()
    _ensure_trading_ledger_columns(c)
    for item in sell_items:
        t = item['ticker']
        sp = item['sell_price']
        pnl = item['pnl']
        bp = item['buy_price']
        qty = item['qty']
        name = item.get('name', t)

        c.execute("SELECT id, status, sell_type FROM trading_ledger WHERE user_id = ? AND trade_date = ? AND ticker = ? ORDER BY id ASC", (uid, trade_date, t))
        rows = c.fetchall()
        if rows:
            if rows[0]['status'] == 'SELL' and (rows[0]['sell_type'] or '') == 'INTRADAY':
                continue
            keep_id = rows[0]['id']
            c.execute(
                "UPDATE trading_ledger SET name = ?, buy_price = ?, sell_price = ?, qty = ?, pnl = ?, status = 'SELL', sell_type = 'CLOSE', sold_at = COALESCE(sold_at, ?) WHERE id = ?",
                (name, bp, sp, qty, pnl, now_kst_iso, keep_id),
            )
            if len(rows) > 1:
                dup_ids = [r['id'] for r in rows[1:]]
                placeholders = ",".join("?" for _ in dup_ids)
                c.execute(f"DELETE FROM trading_ledger WHERE id IN ({placeholders})", dup_ids)
        else:
            c.execute('''
                INSERT INTO trading_ledger (user_id, trade_date, ticker, name, buy_price, sell_price, qty, pnl, status, sell_type, sold_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SELL', 'CLOSE', ?)
            ''', (uid, trade_date, t, name, bp, sp, qty, pnl, now_kst_iso))
    conn.commit()
    conn.close()


def get_ledger_history(user_id: str = "admin"):
    from trading_config import calculate_settlement_metrics
    uid = _norm_uid(user_id)
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('SELECT * FROM trade_ledger WHERE user_id = ? ORDER BY date DESC', (uid,))
    rows = [dict(row) for row in c.fetchall()]

    # trading_ledger에는 내역이 있으나 trade_ledger에 아직 일자별 집계가 없는 날짜가 있다면 즉시 동기화 보강
    existing_dates = {r.get("date") for r in rows}
    c.execute('SELECT DISTINCT trade_date FROM trading_ledger WHERE user_id = ? ORDER BY trade_date DESC', (uid,))
    tl_dates = [r[0] for r in c.fetchall() if r[0]]
    for td in tl_dates:
        if td not in existing_dates:
            c.execute('SELECT buy_price, sell_price, qty, status FROM trading_ledger WHERE user_id = ? AND trade_date = ?', (uid, td))
            d_rows = c.fetchall()
            if d_rows:
                tot_b = sum(float(dr["buy_price"] or 0) * int(dr["qty"] or 0) for dr in d_rows)
                tot_s = sum(float(dr["sell_price"] or dr["buy_price"] or 0) * int(dr["qty"] or 0) for dr in d_rows)
                m = calculate_settlement_metrics(tot_b, tot_s)
                rows.append({
                    "user_id": uid,
                    "date": td,
                    "total_buy": tot_b,
                    "total_sell": tot_s,
                    "fees": m["fees"],
                    "tax": m["tax"],
                    "net_pnl": m["net_pnl"],
                    "return_rate": m["return_rate"],
                })
    conn.close()
    rows.sort(key=lambda x: str(x.get("date") or ""), reverse=True)
    return rows


def get_detailed_trading_ledger(date_str: str = None, user_id: str = "admin"):
    uid = _norm_uid(user_id)
    conn = get_db_connection()
    c = conn.cursor()
    _ensure_trading_ledger_columns(c)
    if date_str:
        c.execute('SELECT * FROM trading_ledger WHERE user_id = ? AND trade_date = ? ORDER BY CASE WHEN sell_type = "INTRADAY" THEN 0 ELSE 1 END, id DESC', (uid, date_str))
    else:
        c.execute('SELECT * FROM trading_ledger WHERE user_id = ? ORDER BY trade_date DESC, CASE WHEN sell_type = "INTRADAY" THEN 0 ELSE 1 END, id DESC', (uid,))
    rows = c.fetchall()
    conn.close()
    return [dict(row) for row in rows]

def get_ai_target(ticker: str, date_str: str):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('SELECT target_price, valuation_json FROM ai_targets WHERE ticker = ? AND date = ?', (ticker, date_str))
    row = c.fetchone()
    conn.close()
    return dict(row) if row else None

def get_all_ai_targets(ticker: str):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('SELECT date as time, target_price as value FROM ai_targets WHERE ticker = ? ORDER BY date ASC', (ticker,))
    rows = c.fetchall()
    conn.close()
    return [dict(row) for row in rows]

def insert_ai_target(ticker: str, name: str, date_str: str, target_price: float, valuation_json: str):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('''
        INSERT OR REPLACE INTO ai_targets (date, ticker, name, target_price, valuation_json)
        VALUES (?, ?, ?, ?, ?)
    ''', (date_str, ticker, name, target_price, valuation_json))
    conn.commit()
    conn.close()

def insert_analyst_target_history(ticker: str, date: str, target_price: float, text: str):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('''
        INSERT OR REPLACE INTO analyst_targets_history (ticker, date, target_price, text)
        VALUES (?, ?, ?, ?)
    ''', (ticker, date, target_price, text))
    conn.commit()
    conn.close()

def get_analyst_target_history(ticker: str):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('SELECT date as time, target_price, text FROM analyst_targets_history WHERE ticker = ? ORDER BY date ASC', (ticker,))
    rows = c.fetchall()
    conn.close()
    return [dict(row) for row in rows]

def set_foreign_financials_cache(ticker: str, updated_at: str, financials_json: str):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('''
        INSERT OR REPLACE INTO foreign_financials_cache (ticker, updated_at, financials_json)
        VALUES (?, ?, ?)
    ''', (ticker, updated_at, financials_json))
    conn.commit()
    conn.close()

def get_foreign_financials_cache(ticker: str):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('SELECT updated_at, financials_json FROM foreign_financials_cache WHERE ticker = ?', (ticker,))
    row = c.fetchone()
    conn.close()
    return dict(row) if row else None

def recalculate_all_ttm_financials():
    """DB에 수집된 모든 기업의 과거 분기 실적으로부터 TTM 4분기 누적 연간 실적을 일괄 산출 및 업데이트"""
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("SELECT DISTINCT ticker FROM dart_financials")
    rows = c.fetchall()
    conn.close()
    
    tickers = [r['ticker'] for r in rows if r['ticker']]
    print(f"[TTM Batch] Recalculating TTM 4-quarter cumulative financials for {len(tickers)} companies...")
    for t in tickers:
        try:
            calculate_and_save_ttm_financials(t)
        except Exception:
            pass
    print(f"[TTM Batch] Recalculation complete!")

def get_system_setting(key: str, default: str = "") -> str:
    try:
        conn = get_db_connection()
        c = conn.cursor()
        c.execute('''
            CREATE TABLE IF NOT EXISTS auth_system_config (
                config_key TEXT PRIMARY KEY,
                config_value TEXT,
                updated_at TEXT
            )
        ''')
        c.execute("SELECT config_value FROM auth_system_config WHERE config_key = ?", (key,))
        row = c.fetchone()
        conn.close()
        if row and row["config_value"] is not None:
            return str(row["config_value"])
    except Exception:
        pass
    return default


def set_system_setting(key: str, value: str):
    import datetime
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('''
        CREATE TABLE IF NOT EXISTS auth_system_config (
            config_key TEXT PRIMARY KEY,
            config_value TEXT,
            updated_at TEXT
        )
    ''')
    now_str = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    c.execute(
        "INSERT OR REPLACE INTO auth_system_config (config_key, config_value, updated_at) VALUES (?, ?, ?)",
        (key, str(value), now_str),
    )
    conn.commit()
    conn.close()


def get_admin_master_password() -> str:
    import os
    db_pw = get_system_setting("admin_master_password", "").strip()
    if db_pw:
        os.environ["ADMIN_MASTER_PASSWORD"] = db_pw
        return db_pw
    env_pw = os.environ.get("ADMIN_MASTER_PASSWORD", "h80494").strip() or "h80494"
    return env_pw


def set_admin_master_password(new_password: str):
    import os
    clean_pw = new_password.strip()
    set_system_setting("admin_master_password", clean_pw)
    os.environ["ADMIN_MASTER_PASSWORD"] = clean_pw


def get_smtp_config() -> dict:
    import os
    host = get_system_setting("smtp_host", os.environ.get("SMTP_HOST", "smtp.gmail.com")).strip() or "smtp.gmail.com"
    port_str = get_system_setting("smtp_port", os.environ.get("SMTP_PORT", "587")).strip() or "587"
    user = get_system_setting("smtp_user", os.environ.get("SMTP_USER", "")).strip()
    password = get_system_setting("smtp_password", os.environ.get("SMTP_PASSWORD", "")).strip()
    sender_name = get_system_setting("smtp_sender_name", "AI Stock Expert 2.0").strip() or "AI Stock Expert 2.0"
    try:
        port = int(port_str)
    except Exception:
        port = 587
    return {
        "smtp_host": host,
        "smtp_port": port,
        "smtp_user": user,
        "smtp_password": password,
        "smtp_sender_name": sender_name,
        "is_configured": bool(host and user and password),
    }


def save_smtp_config(smtp_host: str, smtp_port: int, smtp_user: str, smtp_password: str = "", smtp_sender_name: str = "AI Stock Expert 2.0") -> dict:
    set_system_setting("smtp_host", smtp_host.strip() or "smtp.gmail.com")
    set_system_setting("smtp_port", str(int(smtp_port or 587)))
    set_system_setting("smtp_user", smtp_user.strip())
    if smtp_password and not smtp_password.startswith("••••"):
        set_system_setting("smtp_password", smtp_password.strip())
    set_system_setting("smtp_sender_name", smtp_sender_name.strip() or "AI Stock Expert 2.0")
    cfg = get_smtp_config()
    return {
        "smtp_host": cfg["smtp_host"],
        "smtp_port": cfg["smtp_port"],
        "smtp_user": cfg["smtp_user"],
        "smtp_sender_name": cfg["smtp_sender_name"],
        "is_configured": cfg["is_configured"],
    }


def _ensure_email_verify_security_cols(conn):
    c = conn.cursor()
    c.execute("PRAGMA table_info(email_verifications)")
    cols = {r[1] for r in c.fetchall()}
    if "attempts" not in cols:
        c.execute("ALTER TABLE email_verifications ADD COLUMN attempts INTEGER DEFAULT 0")
    if "sent_at_epoch" not in cols:
        c.execute("ALTER TABLE email_verifications ADD COLUMN sent_at_epoch REAL DEFAULT 0")
    conn.commit()


def consume_email_verification(email: str) -> None:
    clean_email = (email or "").strip().lower()
    if not clean_email:
        return
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("DELETE FROM email_verifications WHERE email = ?", (clean_email,))
    conn.commit()
    conn.close()


def send_email_verification_code(email: str) -> dict:
    import datetime
    import re
    import secrets
    import time
    import smtplib
    from email.mime.text import MIMEText
    from email.mime.multipart import MIMEMultipart
    from email.utils import formataddr

    clean_email = (email or "").strip().lower()
    if not clean_email or not re.match(r"^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$", clean_email):
        return {"success": False, "smtp_sent": False, "message": "유효한 이메일 주소를 입력해 주세요."}

    smtp_cfg = get_smtp_config()
    if not smtp_cfg["is_configured"]:
        return {
            "success": False,
            "smtp_sent": False,
            "message": "이메일 발송 서버(SMTP)가 설정되지 않아 본인인증 메일을 발송할 수 없습니다. 관리자에게 SMTP 설정을 요청해 주세요.",
        }

    now_ts = time.time()
    conn = get_db_connection()
    _ensure_email_verify_security_cols(conn)
    c = conn.cursor()
    c.execute("SELECT sent_at_epoch FROM email_verifications WHERE email = ?", (clean_email,))
    prev = c.fetchone()
    if prev and prev["sent_at_epoch"] and (now_ts - float(prev["sent_at_epoch"])) < 60.0:
        remain = int(60 - (now_ts - float(prev["sent_at_epoch"])))
        conn.close()
        return {
            "success": False,
            "smtp_sent": False,
            "message": f"인증번호는 1분에 한 번만 요청할 수 있습니다. ({max(1, remain)}초 후 재시도)",
        }

    code = f"{secrets.randbelow(900000) + 100000}"
    expires_at = now_ts + 600.0  # 10분 유효
    now_str = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    try:
        msg = MIMEMultipart("alternative")
        msg["Subject"] = "[AI Stock Expert 2.0] 회원가입 본인확인 이메일 인증번호 안내"
        msg["From"] = formataddr((smtp_cfg["smtp_sender_name"], smtp_cfg["smtp_user"]))
        msg["To"] = clean_email

        plain_body = (
            f"안녕하세요, AI Stock Expert 2.0 회원가입 본인확인 인증번호입니다.\n\n"
            f"인증번호 6자리: {code}\n\n"
            f"본 인증번호는 10분간 유효합니다. 가입 화면에 직접 입력해 본인인증을 완료해 주세요."
        )
        html_body = f"""
        <div style="font-family: 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #121318; color: #f3f4f6; border-radius: 16px; border: 1px solid #374151;">
          <h2 style="color: #38bdf8; margin-top: 0;">AI Stock Expert 2.0 본인확인 이메일 인증</h2>
          <p style="font-size: 14px; color: #d1d5db; line-height: 1.6;">
            안녕하세요. 회원가입을 위한 6자리 이메일 본인확인 인증번호입니다.<br/>
            아래 인증번호를 회원가입 화면에 직접 입력해 주세요. (유효시간 10분)
          </p>
          <div style="margin: 20px 0; padding: 18px; background: #1f2937; border: 1px solid #6366f1; border-radius: 12px; text-align: center;">
            <span style="font-size: 28px; font-weight: 800; letter-spacing: 6px; color: #ffffff; font-family: monospace;">{code}</span>
          </div>
          <p style="font-size: 12px; color: #9ca3af;">본인이 요청하지 않은 경우 이 메일을 무시하셔도 됩니다.</p>
        </div>
        """
        msg.attach(MIMEText(plain_body, "plain", "utf-8"))
        msg.attach(MIMEText(html_body, "html", "utf-8"))

        if int(smtp_cfg["smtp_port"]) == 465:
            with smtplib.SMTP_SSL(smtp_cfg["smtp_host"], int(smtp_cfg["smtp_port"]), timeout=12) as server:
                server.login(smtp_cfg["smtp_user"], smtp_cfg["smtp_password"])
                server.sendmail(smtp_cfg["smtp_user"], [clean_email], msg.as_string())
        else:
            with smtplib.SMTP(smtp_cfg["smtp_host"], int(smtp_cfg["smtp_port"]), timeout=12) as server:
                server.ehlo()
                server.starttls()
                server.ehlo()
                server.login(smtp_cfg["smtp_user"], smtp_cfg["smtp_password"])
                server.sendmail(smtp_cfg["smtp_user"], [clean_email], msg.as_string())
    except Exception as e:
        conn.close()
        print(f"[Email Verification SMTP Error] {e}")
        return {
            "success": False,
            "smtp_sent": False,
            "message": f"인증 이메일 발송에 실패했습니다. 이메일 주소를 확인하거나 관리자에게 문의해 주세요. (사유: {str(e)[:80]})",
        }

    # 실제 메일 발송 성공 후에만 DB에 인증코드 저장 (fallback_code 절대 반환 금지)
    c.execute(
        "INSERT OR REPLACE INTO email_verifications (email, code, expires_at, verified, created_at, attempts, sent_at_epoch) VALUES (?, ?, ?, 0, ?, 0, ?)",
        (clean_email, code, expires_at, now_str, now_ts),
    )
    conn.commit()
    conn.close()
    return {
        "success": True,
        "smtp_sent": True,
        "message": f"{clean_email} 메일함으로 6자리 인증번호가 발송되었습니다. 메일함(또는 스팸함)을 확인해 직접 입력해 주세요. (유효시간 10분)",
    }


def verify_email_code(email: str, code: str) -> dict:
    import secrets
    import time
    clean_email = (email or "").strip().lower()
    clean_code = (code or "").strip()
    if not clean_email or not clean_code or len(clean_code) != 6 or not clean_code.isdigit():
        return {"success": False, "message": "이메일과 6자리 숫자 인증번호를 정확히 입력해 주세요."}

    conn = get_db_connection()
    _ensure_email_verify_security_cols(conn)
    c = conn.cursor()
    c.execute("SELECT email, code, expires_at, verified, COALESCE(attempts, 0) as attempts FROM email_verifications WHERE email = ?", (clean_email,))
    row = c.fetchone()
    if not row:
        conn.close()
        return {"success": False, "message": "해당 이메일로 발송된 인증번호 내역이 없습니다. [인증번호 발송]을 먼저 진행해 주세요."}

    if time.time() > float(row["expires_at"]):
        c.execute("DELETE FROM email_verifications WHERE email = ?", (clean_email,))
        conn.commit()
        conn.close()
        return {"success": False, "message": "인증번호 유효시간(10분)이 만료되었습니다. 다시 발송해 주세요."}

    attempts = int(row["attempts"] or 0)
    if attempts >= 5:
        c.execute("DELETE FROM email_verifications WHERE email = ?", (clean_email,))
        conn.commit()
        conn.close()
        return {"success": False, "message": "인증번호 5회 불일치로 기존 코드가 폐기되었습니다. 다시 발송해 주세요."}

    if not secrets.compare_digest(str(row["code"]).strip(), clean_code):
        new_att = attempts + 1
        if new_att >= 5:
            c.execute("DELETE FROM email_verifications WHERE email = ?", (clean_email,))
            conn.commit()
            conn.close()
            return {"success": False, "message": "인증번호 5회 불일치로 코드가 폐기되었습니다. 다시 발송해 주세요."}
        c.execute("UPDATE email_verifications SET attempts = ? WHERE email = ?", (new_att, clean_email))
        conn.commit()
        conn.close()
        return {"success": False, "message": f"인증번호가 일치하지 않습니다. (남은 시도 {5 - new_att}회)"}

    c.execute("UPDATE email_verifications SET verified = 1 WHERE email = ?", (clean_email,))
    conn.commit()
    conn.close()
    return {"success": True, "message": "✅ 이메일 실명 본인인증이 완료되었습니다."}


def is_email_verified(email: str) -> bool:
    import time
    clean_email = (email or "").strip().lower()
    if not clean_email:
        return False
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("SELECT verified, expires_at FROM email_verifications WHERE email = ?", (clean_email,))
    row = c.fetchone()
    conn.close()
    if not row:
        return False
    # 인증 완료 후 30분 이내 가입 허용
    return bool(int(row["verified"] or 0) == 1 and (time.time() <= float(row["expires_at"]) + 1800.0))


def create_user_request(name: str, phone: str, email: str, requested_password: str, login_id: str = "", email_verified: bool = False):
    import datetime
    conn = get_db_connection()
    c = conn.cursor()

    clean_login_id = (login_id or "").strip()
    clean_email = (email or "").strip().lower()
    clean_name = (name or clean_login_id).strip()
    clean_phone = (phone or "-").strip()

    if clean_login_id:
        if clean_login_id.lower() in ("admin", "administrator", "주인장", "관리자"):
            conn.close()
            raise ValueError("해당 아이디(ID)는 관리자 예약어이므로 사용할 수 없습니다.")
        c.execute("SELECT id FROM user_access_requests WHERE lower(login_id) = lower(?)", (clean_login_id,))
        if c.fetchone():
            conn.close()
            raise ValueError(f"이미 사용 중인 아이디({clean_login_id})입니다. 다른 아이디를 입력해 주세요.")

    if clean_email:
        c.execute("SELECT id FROM user_access_requests WHERE lower(email) = lower(?) AND status = 'approved'", (clean_email,))
        if c.fetchone():
            conn.close()
            raise ValueError(f"이미 가입된 이메일({clean_email})입니다.")

    created_at = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    # 이메일 인증을 완료하더라도 반드시 관리자(주인장)가 승인해야만 로그인할 수 있도록 항상 'pending'(승인 대기) 상태로 등록
    status_val = 'pending'
    approved_at = None

    c.execute('''
        INSERT INTO user_access_requests (login_id, name, phone, email, requested_password, email_verified, status, created_at, approved_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ''', (clean_login_id, clean_name, clean_phone, clean_email, requested_password, 1 if email_verified else 0, status_val, created_at, approved_at))
    conn.commit()
    req_id = c.lastrowid
    conn.close()
    return req_id

def get_all_user_requests():
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('SELECT id, login_id, name, phone, email, requested_password, email_verified, status, created_at, approved_at FROM user_access_requests ORDER BY id DESC')
    rows = [dict(row) for row in c.fetchall()]
    conn.close()
    return rows

def update_user_request_status(request_id: int, status: str):
    import datetime
    conn = get_db_connection()
    c = conn.cursor()
    approved_at = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S") if status == 'approved' else None
    c.execute('''
        UPDATE user_access_requests
        SET status = ?, approved_at = ?
        WHERE id = ?
    ''', (status, approved_at, request_id))
    if status in ('rejected', 'pending'):
        c.execute('UPDATE user_presence_sessions SET is_active = 0 WHERE user_id = ?', (f"user_{request_id}",))
    conn.commit()
    conn.close()


def delete_user_request(request_id: int) -> dict:
    """
    [관리자 전용] 가입자(회원)를 완전 삭제하고 연관된 권한 정책·계좌·보유 데이터·활성 세션을 정리합니다.
    관리자(주인장) 계정은 삭제 불가로 보호됩니다.
    """
    conn = get_db_connection()
    c = conn.cursor()
    c.execute(
        'SELECT id, login_id, name, email, status FROM user_access_requests WHERE id = ?',
        (request_id,),
    )
    row = c.fetchone()
    if not row:
        conn.close()
        raise ValueError("해당 가입자 정보를 찾을 수 없습니다.")

    clean_login = (row["login_id"] or "").strip().lower()
    clean_email = (row["email"] or "").strip().lower()
    if int(row["id"]) == 1 or clean_login == "admin" or clean_email == "h80494@gmail.com":
        conn.close()
        raise ValueError("관리자(주인장) 계정은 삭제할 수 없습니다.")

    uid = f"user_{row['id']}"
    display_name = row["name"] or row["login_id"] or uid

    c.execute('DELETE FROM user_access_requests WHERE id = ?', (request_id,))
    # 연관 활성 세션 즉시 종료 및 개별 트레이딩 설정 정리
    for sql, params in [
        ('UPDATE user_presence_sessions SET is_active = 0 WHERE user_id = ?', (uid,)),
        ('DELETE FROM user_trading_accounts WHERE user_id = ?', (uid,)),
        ('DELETE FROM holdings WHERE user_id = ?', (uid,)),
        ('DELETE FROM trade_ledger WHERE user_id = ?', (uid,)),
        ('DELETE FROM trading_ledger WHERE user_id = ?', (uid,)),
        ('DELETE FROM pnl_history WHERE user_id = ?', (uid,)),
        ('DELETE FROM tetris_screener_saved_config WHERE user_id = ?', (uid,)),
    ]:
        try:
            c.execute(sql, params)
        except Exception:
            pass
    if clean_email:
        try:
            c.execute('DELETE FROM email_verifications WHERE email = ?', (clean_email,))
        except Exception:
            pass
    conn.commit()
    conn.close()

    # 메뉴 권한 정책에서도 삭제된 회원 ID 제거
    try:
        policy = get_menu_access_policy()
        allowed_set = set(policy.get("allowed_user_ids") or [])
        blocked_set = set(policy.get("general_blocked_user_ids") or [])
        changed = (uid in allowed_set) or (uid in blocked_set)
        allowed_set.discard(uid)
        blocked_set.discard(uid)
        menu_map = dict(policy.get("menu_allowed_users") or {})
        for m_id in policy.get("restricted_menus") or []:
            s = set(menu_map.get(m_id) or [])
            if uid in s:
                s.discard(uid)
                changed = True
            menu_map[m_id] = list(s)
        if changed:
            save_menu_access_policy({
                "allowed_user_ids": list(allowed_set),
                "menu_allowed_users": menu_map,
                "general_blocked_user_ids": list(blocked_set),
            })
    except Exception:
        pass

    return {
        "success": True,
        "deleted_id": request_id,
        "deleted_user_id": uid,
        "deleted_name": display_name,
        "message": f"🗑️ [{display_name} ({row['login_id'] or uid})] 회원 정보가 영구 삭제되었습니다.",
    }

def verify_user_password(password: str, login_id: str = ""):
    admin_master = get_admin_master_password()
    clean_id = (login_id or "").strip()
    clean_pw = (password or "").strip()

    # 마스터 관리자 비밀번호 (주인장): ID가 비어있거나 admin/주인장/관리자/황의춘/h80494일 때 마스터 비밀번호 일치 시 로그인
    if clean_pw == admin_master and clean_id.lower() in ("", "admin", "주인장", "관리자", "황의춘", "h80494", "h80494@gmail.com"):
        return {
            "authenticated": True,
            "is_admin": True,
            "user_id": "admin",
            "login_id": "admin",
            "name": "주인장(관리자)",
        }

    conn = get_db_connection()
    c = conn.cursor()
    row = None
    if clean_id:
        c.execute('''
            SELECT id, login_id, name, email, requested_password, status FROM user_access_requests
            WHERE (lower(login_id) = lower(?) OR lower(email) = lower(?) OR name = ?)
              AND requested_password = ? AND status = 'approved'
        ''', (clean_id, clean_id, clean_id, clean_pw))
        row = c.fetchone()
    else:
        c.execute('''
            SELECT id, login_id, name, email, requested_password, status FROM user_access_requests
            WHERE requested_password = ? AND status = 'approved'
        ''', (clean_pw,))
        row = c.fetchone()
    conn.close()

    if row:
        # 1번 계정(황의춘 / h80494@gmail.com)은 주인장(관리자) 본인이므로 user_id='admin'으로 통합 매핑
        if int(row["id"]) == 1 or (row["email"] or "").strip().lower() == "h80494@gmail.com":
            return {
                "authenticated": True,
                "is_admin": True,
                "user_id": "admin",
                "login_id": "admin",
                "request_id": row["id"],
                "name": "주인장(관리자)",
            }
        uid = f"user_{row['id']}"
        return {
            "authenticated": True,
            "is_admin": False,
            "user_id": uid,
            "login_id": row["login_id"] or row["name"],
            "request_id": row["id"],
            "name": row["name"] or row["login_id"],
        }

    # 비밀번호·아이디가 일치하지만 승인 대기(pending) 또는 거절(rejected) 상태인 경우 구체적 사유 반환
    conn2 = get_db_connection()
    c2 = conn2.cursor()
    if clean_id:
        c2.execute('''
            SELECT status FROM user_access_requests
            WHERE (lower(login_id) = lower(?) OR lower(email) = lower(?) OR name = ?)
              AND requested_password = ?
            ORDER BY id DESC LIMIT 1
        ''', (clean_id, clean_id, clean_id, clean_pw))
    else:
        c2.execute('''
            SELECT status FROM user_access_requests
            WHERE requested_password = ?
            ORDER BY id DESC LIMIT 1
        ''', (clean_pw,))
    st_row = c2.fetchone()
    conn2.close()
    if st_row:
        st = str(st_row["status"] or "")
        if st == "pending":
            return {
                "authenticated": False,
                "is_admin": False,
                "user_id": None,
                "name": None,
                "reason": "pending",
                "detail": "⏳ 회원가입 신청이 접수되어 관리자 승인 대기 중입니다. 관리자 승인 완료 후 일반화면을 이용하실 수 있습니다.",
            }
        if st == "rejected":
            return {
                "authenticated": False,
                "is_admin": False,
                "user_id": None,
                "name": None,
                "reason": "rejected",
                "detail": "🚫 이용 신청이 승인되지 않았거나 이용이 제한된 계정입니다. 관리자에게 문의해 주세요.",
            }

    return {"authenticated": False, "is_admin": False, "user_id": None, "name": None}


SUPPORTED_BROKERS = {
    "KIS": "한국투자증권 (KIS)",
    "KIWOOM": "키움증권 (영웅문)",
    "MIRAE": "미래에셋증권 (M-STOCK)",
    "SAMSUNG": "삼성증권 (mPOP)",
    "NH": "NH투자증권 (나무/QV)",
    "KB": "KB증권 (M-able)",
    "DAISHIN": "대신증권 (크레온)",
    "TOSS": "토스증권",
}


def get_user_trading_account(user_id: str, include_secrets: bool = False) -> dict:
    """
    회원별 개별 증권사 계좌 연동 설정을 조회합니다.
    - 'admin'(주인장): 기존 한투 모의계좌(44790516-01) 설정을 기본값으로 유지
    - 일반 회원('user_<id>'): 주인장의 계좌나 트레이딩 기록이 전혀 노출되지 않으며,
      본인이 직접 연결한 개별 증권사 계좌만 반환 (미연결 시 is_connected=False, 빈 계좌)
    """
    import datetime
    uid = _norm_uid(user_id)
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("SELECT * FROM user_trading_accounts WHERE user_id = ?", (uid,))
    row = c.fetchone()

    if not row:
        now_str = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        if uid == "admin":
            env_acc = os.environ.get("KIS_ACCOUNT_NO", "44790516-01").strip()
            cano = env_acc.split("-")[0] if "-" in env_acc else env_acc[:8]
            prdt = env_acc.split("-")[1] if "-" in env_acc and len(env_acc.split("-")[1]) == 2 else "01"
            app_k = os.environ.get("KIS_API_KEY", "").strip()
            app_s = os.environ.get("KIS_APP_SECRET", "").strip()
            c.execute(
                """
                INSERT OR REPLACE INTO user_trading_accounts (
                    user_id, user_name, broker_code, broker_name, account_mode,
                    account_no, acnt_prdt_cd, app_key, app_secret,
                    max_total_capital, max_per_stock_capital, etf_order_budget_krw, etf_order_qty, etf_auto_trade,
                    is_connected, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "admin",
                    "주인장(관리자)",
                    "KIS",
                    "한국투자증권 (KIS)",
                    "PAPER",
                    cano,
                    prdt,
                    app_k,
                    app_s,
                    100000000.0,
                    5000000.0,
                    50000000.0,
                    100,
                    1,
                    1,
                    now_str,
                ),
            )
            conn.commit()
            c.execute("SELECT * FROM user_trading_accounts WHERE user_id = ?", ("admin",))
            row = c.fetchone()
        else:
            # 일반 회원의 이름 조회
            u_name = uid
            if uid.startswith("user_") and uid.split("_")[1].isdigit():
                c.execute("SELECT name FROM user_access_requests WHERE id = ?", (int(uid.split("_")[1]),))
                ur = c.fetchone()
                if ur and ur["name"]:
                    u_name = ur["name"]
            conn.close()
            return {
                "user_id": uid,
                "user_name": u_name,
                "broker_code": "KIS",
                "broker_name": SUPPORTED_BROKERS["KIS"],
                "account_mode": "PAPER",
                "account_no": "",
                "acnt_prdt_cd": "01",
                "account_display": "미연결 (계좌 등록 필요)",
                "has_api_keys": False,
                "app_key_masked": "",
                "max_total_capital": 100000000.0,
                "max_per_stock_capital": 5000000.0,
                "etf_order_budget_krw": 50000000,
                "etf_order_qty": 100,
                "etf_auto_trade": True,
                "is_connected": False,
                "updated_at": "",
            }

    conn.close()
    d = dict(row)
    b_code = d.get("broker_code") or "KIS"
    acc_no = (d.get("account_no") or "").strip()
    prdt = (d.get("acnt_prdt_cd") or "01").strip()
    app_k = (d.get("app_key") or "").strip()
    app_s = (d.get("app_secret") or "").strip()
    is_conn = bool(d.get("is_connected")) and bool(acc_no)

    res = {
        "user_id": d["user_id"],
        "user_name": d.get("user_name") or d["user_id"],
        "broker_code": b_code,
        "broker_name": SUPPORTED_BROKERS.get(b_code, d.get("broker_name") or b_code),
        "account_mode": d.get("account_mode") or "PAPER",
        "account_no": acc_no,
        "acnt_prdt_cd": prdt,
        "account_display": f"{acc_no}-{prdt}" if acc_no else "미연결 (계좌 등록 필요)",
        "has_api_keys": bool(app_k and app_s),
        "app_key_masked": (app_k[:4] + "••••" + app_k[-4:]) if len(app_k) >= 8 else ("••••" if app_k else ""),
        "max_total_capital": float(d.get("max_total_capital") or 100000000.0),
        "max_per_stock_capital": float(d.get("max_per_stock_capital") or 5000000.0),
        "etf_order_budget_krw": int(float(d.get("etf_order_budget_krw") or 50000000)),
        "etf_order_qty": int(d.get("etf_order_qty") or 100),
        "etf_auto_trade": bool(d.get("etf_auto_trade", 1)),
        "is_connected": is_conn,
        "updated_at": d.get("updated_at") or "",
    }
    if include_secrets:
        res["app_key"] = app_k
        res["app_secret"] = app_s
    return res


def save_user_trading_account(user_id: str, payload: dict) -> dict:
    """회원 본인의 개별 증권사 계좌 정보 및 운용 한도를 저장합니다."""
    import datetime
    uid = _norm_uid(user_id)
    current = get_user_trading_account(uid, include_secrets=True)

    b_code = str(payload.get("broker_code") or current.get("broker_code") or "KIS").upper().strip()
    b_name = SUPPORTED_BROKERS.get(b_code, str(payload.get("broker_name") or b_code))
    a_mode = str(payload.get("account_mode") or current.get("account_mode") or "PAPER").upper().strip()
    if a_mode not in ("PAPER", "LIVE"):
        a_mode = "PAPER"

    raw_acc = str(payload.get("account_no") if "account_no" in payload else current.get("account_no") or "").strip()
    prdt = str(payload.get("acnt_prdt_cd") if "acnt_prdt_cd" in payload else current.get("acnt_prdt_cd") or "01").strip()
    if "-" in raw_acc:
        parts = raw_acc.split("-", 1)
        raw_acc = parts[0].strip()
        if len(parts[1].strip()) >= 2:
            prdt = parts[1].strip()[:2]

    app_k = str(payload.get("app_key") if "app_key" in payload and payload.get("app_key") is not None else current.get("app_key") or "").strip()
    app_s = str(payload.get("app_secret") if "app_secret" in payload and payload.get("app_secret") is not None else current.get("app_secret") or "").strip()

    max_cap = float(payload.get("max_total_capital") or current.get("max_total_capital") or 100000000.0)
    max_per = float(payload.get("max_per_stock_capital") or round(max_cap / 20.0, 0) or 5000000.0)
    etf_budget_krw = max(100000, min(10000000000, int(float(payload.get("etf_order_budget_krw") or current.get("etf_order_budget_krw") or 50000000))))
    etf_qty = max(1, min(100000, int(payload.get("etf_order_qty") or current.get("etf_order_qty") or 100)))
    etf_auto = 1 if bool(payload.get("etf_auto_trade", current.get("etf_auto_trade", True))) else 0

    disconnect_flag = bool(payload.get("disconnect", False))
    if disconnect_flag:
        is_conn = 0
        raw_acc = ""
        app_k = ""
        app_s = ""
    else:
        is_conn = 1 if bool(raw_acc) else 0

    u_name = str(payload.get("user_name") or current.get("user_name") or uid).strip()
    now_str = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    conn = get_db_connection()
    c = conn.cursor()
    c.execute(
        """
        INSERT OR REPLACE INTO user_trading_accounts (
            user_id, user_name, broker_code, broker_name, account_mode,
            account_no, acnt_prdt_cd, app_key, app_secret,
            max_total_capital, max_per_stock_capital, etf_order_budget_krw, etf_order_qty, etf_auto_trade,
            is_connected, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            uid,
            u_name,
            b_code,
            b_name,
            a_mode,
            raw_acc,
            prdt,
            app_k,
            app_s,
            max_cap,
            max_per,
            float(etf_budget_krw),
            etf_qty,
            etf_auto,
            is_conn,
            now_str,
        ),
    )
    conn.commit()
    conn.close()
    return get_user_trading_account(uid, include_secrets=False)


def get_all_users_trading_overview() -> list:
    """
    [관리자 전용] 전체 회원(주인장 포함)의 개별 증권사 계좌 연결 현황, 국내주식 보유종목·누적손익,
    미국 ETF 보유종목 및 최근 트레이딩 내역을 통합 조회합니다.
    """
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("SELECT id, name, phone, email, status, created_at, approved_at FROM user_access_requests ORDER BY id DESC")
    user_rows = [dict(r) for r in c.fetchall()]
    conn.close()

    # 관리자 + 모든 등록 회원 목록 구성
    targets = [
        {
            "user_id": "admin",
            "request_id": 0,
            "name": "주인장(관리자)",
            "phone": "-",
            "email": "-",
            "status": "approved",
            "is_admin": True,
        }
    ]
    for ur in user_rows:
        targets.append(
            {
                "user_id": f"user_{ur['id']}",
                "request_id": ur["id"],
                "name": ur["name"],
                "phone": ur["phone"],
                "email": ur.get("email") or "-",
                "status": ur["status"],
                "is_admin": False,
            }
        )

    overview = []
    for t in targets:
        uid = t["user_id"]
        acc = get_user_trading_account(uid, include_secrets=False)
        kr_holdings = get_holdings(user_id=uid)
        kr_ledger = get_ledger_history(user_id=uid)
        kr_detailed = get_detailed_trading_ledger(user_id=uid)[:20]
        total_kr_pnl = sum(float(r.get("net_pnl") or 0.0) for r in kr_ledger)

        overview.append(
            {
                **t,
                "account": acc,
                "kr_holdings_count": len(kr_holdings),
                "kr_holdings": kr_holdings,
                "kr_trade_days": len(kr_ledger),
                "kr_total_net_pnl": round(total_kr_pnl, 0),
                "kr_ledger_history": kr_ledger[:15],
                "kr_recent_trades": kr_detailed,
            }
        )
    return overview


def change_user_password(name: str, phone: str, current_password: str, new_password: str, login_id: str = "", is_admin_mode: bool = False):
    admin_master = get_admin_master_password()
    clean_name = (name or "").strip()
    clean_id = (login_id or "").strip()
    clean_curr = (current_password or "").strip()
    clean_new = (new_password or "").strip()

    is_admin_target = (
        is_admin_mode
        or clean_id.lower() in ("admin", "주인장", "관리자")
        or clean_name in ("주인장", "관리자", "주인장(관리자)", "admin", "")
    )

    # 관리자 비밀번호 변경 요청인 경우 (DB에 영구 저장)
    if is_admin_target and clean_curr == admin_master:
        set_admin_master_password(clean_new)
        return {"success": True, "message": "✅ 주인장(관리자) 마스터 비밀번호가 DB에 영구 저장되어 변경되었습니다."}
    elif is_admin_mode and clean_curr != admin_master:
        return {"success": False, "message": "현재 관리자 마스터 비밀번호가 일치하지 않습니다."}

    # 일반 회원 비밀번호 변경 (ID + 현재 비밀번호 또는 성함 + 연락처 + 현재 비밀번호 지원)
    conn = get_db_connection()
    c = conn.cursor()
    row = None
    if clean_id:
        c.execute('''
            SELECT id, login_id, name, phone, requested_password, status FROM user_access_requests
            WHERE (lower(login_id) = lower(?) OR lower(email) = lower(?) OR name = ?)
              AND requested_password = ?
        ''', (clean_id, clean_id, clean_id, clean_curr))
        row = c.fetchone()

    if not row and clean_name and phone.strip():
        c.execute('''
            SELECT id, login_id, name, phone, requested_password, status FROM user_access_requests
            WHERE name = ? AND phone = ? AND requested_password = ?
        ''', (clean_name, phone.strip(), clean_curr))
        row = c.fetchone()

    if not row and clean_name:
        c.execute('''
            SELECT id, login_id, name, phone, requested_password, status FROM user_access_requests
            WHERE (lower(login_id) = lower(?) OR name = ?) AND requested_password = ?
        ''', (clean_name, clean_name, clean_curr))
        row = c.fetchone()

    if not row:
        conn.close()
        return {"success": False, "message": "아이디(또는 성함) 및 현재 비밀번호가 일치하지 않습니다."}

    if row["status"] != "approved":
        conn.close()
        return {"success": False, "message": "아직 승인이 완료되지 않은 계정입니다."}

    c.execute('''
        UPDATE user_access_requests
        SET requested_password = ?
        WHERE id = ?
    ''', (clean_new, row["id"]))
    conn.commit()
    conn.close()
    display_label = row["login_id"] or row["name"]
    return {"success": True, "message": f"✅ {display_label} 님의 비밀번호가 성공적으로 변경되었습니다."}

def admin_update_user_password(request_id: int, new_password: str):
    conn = get_db_connection()
    c = conn.cursor()
    c.execute('''
        UPDATE user_access_requests
        SET requested_password = ?
        WHERE id = ?
    ''', (new_password.strip(), request_id))
    conn.commit()
    conn.close()
    return {"success": True, "message": "회원 비밀번호가 수정되었습니다."}


RESTRICTED_MENU_ITEMS = [
    ("integrated_pnl", "📋 통합관리 (통합손익관리표)"),
    ("futures_sim", "🚀 선물오버나잇"),
    ("order", "🚨 매수주문"),
    ("etf_strategy", "⚡ ETF 로테이션"),
    ("etf_history", "📜 시뮬레이션 히스토리"),
]

GENERAL_MENU_ITEMS = [
    ("etf", "🗺️ ETF/ETN 맵"),
    ("sector_rs", "📈 섹터 상대강도"),
    ("tetris", "🧱 종목 필터링 (Tetris)"),
    ("catalyst", "⚡ 뉴스·테마 모멘텀"),
    ("target", "🎯 AI 목표가/수익률"),
    ("dartlab", "📊 재무분석 (DartLab)"),
    ("reports", "📑 증권사 리포트 요약"),
    ("price", "📈 시세/차트"),
    ("search", "🔍 종목조회"),
    ("globalnews", "🌐 글로벌 뉴스 랭킹"),
    ("heatmap", "🟩 AI 힛맵"),
    ("trending", "🔥 핫 주식"),
    ("sector", "🏭 업종 분석"),
    ("competitor", "⚔️ 경쟁업체 분석"),
    ("global", "🌍 글로벌 지수"),
    ("derivatives", "📊 파생/수급 랩"),
    ("scanner", "🕷️ DB크롤링 스캐너"),
]


def _kst_now():
    import datetime
    return datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9)))


def _parse_ua_summary(ua: str) -> str:
    s = (ua or "").strip()
    if not s:
        return "알 수 없음"
    low = s.lower()
    if "iphone" in low or "ipad" in low:
        device = "iOS"
    elif "android" in low:
        device = "Android"
    elif "windows" in low:
        device = "Windows"
    elif "macintosh" in low or "mac os" in low:
        device = "macOS"
    elif "linux" in low:
        device = "Linux"
    else:
        device = "기타 기기"

    if "edg/" in low:
        browser = "Edge"
    elif "whale/" in low:
        browser = "Whale"
    elif "chrome/" in low and "safari/" in low:
        browser = "Chrome"
    elif "firefox/" in low:
        browser = "Firefox"
    elif "safari/" in low:
        browser = "Safari"
    else:
        browser = "브라우저"
    return f"{device} · {browser}"


def record_user_login_session(
    user_id: str,
    login_id: str = "",
    user_name: str = "",
    is_admin: bool = False,
    ip_address: str = "",
    user_agent: str = "",
    current_tab: str = "",
) -> str:
    """로그인 성공 시 실시간 접속 세션 및 KST 일별 접속 로그를 기록하고 session_id를 반환합니다."""
    import secrets
    import time

    now_dt = _kst_now()
    now_str = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    today_str = now_dt.strftime("%Y-%m-%d")
    now_epoch = time.time()
    session_id = secrets.token_hex(16)

    clean_uid = (user_id or ("admin" if is_admin else "guest")).strip()
    clean_login = (login_id or clean_uid).strip()
    clean_name = (user_name or clean_login).strip()
    clean_ip = (ip_address or "-").strip()[:64]
    clean_ua = (user_agent or "").strip()[:300]
    clean_tab = (current_tab or "").strip()[:64]
    admin_int = 1 if is_admin else 0

    conn = get_db_connection()
    c = conn.cursor()
    c.execute(
        '''
        INSERT INTO user_presence_sessions
            (session_id, user_id, login_id, user_name, is_admin, ip_address, user_agent, current_tab, login_at, last_seen_at, last_seen_epoch, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        ''',
        (session_id, clean_uid, clean_login, clean_name, admin_int, clean_ip, clean_ua, clean_tab, now_str, now_str, now_epoch),
    )

    c.execute(
        'SELECT login_count, heartbeat_count FROM user_daily_access_logs WHERE access_date = ? AND user_id = ?',
        (today_str, clean_uid),
    )
    existing = c.fetchone()
    if existing:
        c.execute(
            '''
            UPDATE user_daily_access_logs
            SET login_id = ?, user_name = ?, is_admin = ?, last_seen_at = ?,
                login_count = COALESCE(login_count, 0) + 1,
                heartbeat_count = COALESCE(heartbeat_count, 0) + 1,
                last_ip = ?, last_user_agent = ?, last_tab = CASE WHEN ? != '' THEN ? ELSE last_tab END
            WHERE access_date = ? AND user_id = ?
            ''',
            (clean_login, clean_name, admin_int, now_str, clean_ip, clean_ua, clean_tab, clean_tab, today_str, clean_uid),
        )
    else:
        c.execute(
            '''
            INSERT INTO user_daily_access_logs
                (access_date, user_id, login_id, user_name, is_admin, first_seen_at, last_seen_at, login_count, heartbeat_count, last_ip, last_user_agent, last_tab)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)
            ''',
            (today_str, clean_uid, clean_login, clean_name, admin_int, now_str, now_str, clean_ip, clean_ua, clean_tab),
        )
    conn.commit()
    conn.close()
    return session_id


def touch_user_heartbeat(
    session_id: str,
    user_id: str,
    login_id: str = "",
    user_name: str = "",
    is_admin: bool = False,
    ip_address: str = "",
    user_agent: str = "",
    current_tab: str = "",
) -> dict:
    """로그인된 유저의 실시간 온라인 상태와 일별 활동 이력을 갱신합니다. 삭제/차단 회원은 force_logout=True를 반환합니다."""
    import secrets
    import time

    clean_uid = (user_id or "").strip()
    if not clean_uid or clean_uid.lower() == "guest":
        return {"ok": False, "force_logout": False}

    # 일반 회원 계정이 삭제되었거나 거절/대기 상태로 전환되었는지 실시간 확인
    resolved_login = (login_id or clean_uid).strip()
    resolved_name = (user_name or resolved_login).strip()
    if not is_admin and clean_uid.startswith("user_"):
        try:
            req_id = int(clean_uid.split("_", 1)[1])
            conn_chk = get_db_connection()
            c_chk = conn_chk.cursor()
            c_chk.execute(
                "SELECT login_id, name, status FROM user_access_requests WHERE id = ?",
                (req_id,),
            )
            r_chk = c_chk.fetchone()
            conn_chk.close()
            if not r_chk or str(r_chk["status"] or "") != "approved":
                close_user_session(session_id, clean_uid)
                return {
                    "ok": False,
                    "force_logout": True,
                    "reason": "deleted" if not r_chk else str(r_chk["status"] or "revoked"),
                }
            resolved_login = (r_chk["login_id"] or resolved_login).strip()
            resolved_name = (r_chk["name"] or resolved_name).strip()
        except Exception:
            pass

    now_dt = _kst_now()
    now_str = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    today_str = now_dt.strftime("%Y-%m-%d")
    now_epoch = time.time()
    clean_sid = (session_id or "").strip() or secrets.token_hex(16)
    clean_ip = (ip_address or "-").strip()[:64]
    clean_ua = (user_agent or "").strip()[:300]
    clean_tab = (current_tab or "").strip()[:64]
    admin_int = 1 if is_admin else 0

    conn = get_db_connection()
    c = conn.cursor()
    c.execute('SELECT session_id FROM user_presence_sessions WHERE session_id = ?', (clean_sid,))
    if c.fetchone():
        c.execute(
            '''
            UPDATE user_presence_sessions
            SET user_id = ?, login_id = ?, user_name = ?, is_admin = ?,
                ip_address = CASE WHEN ? != '' AND ? != '-' THEN ? ELSE ip_address END,
                user_agent = CASE WHEN ? != '' THEN ? ELSE user_agent END,
                current_tab = CASE WHEN ? != '' THEN ? ELSE current_tab END,
                last_seen_at = ?, last_seen_epoch = ?, is_active = 1
            WHERE session_id = ?
            ''',
            (
                clean_uid, resolved_login, resolved_name, admin_int,
                clean_ip, clean_ip, clean_ip,
                clean_ua, clean_ua,
                clean_tab, clean_tab,
                now_str, now_epoch, clean_sid,
            ),
        )
    else:
        c.execute(
            '''
            INSERT INTO user_presence_sessions
                (session_id, user_id, login_id, user_name, is_admin, ip_address, user_agent, current_tab, login_at, last_seen_at, last_seen_epoch, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
            ''',
            (clean_sid, clean_uid, resolved_login, resolved_name, admin_int, clean_ip, clean_ua, clean_tab, now_str, now_str, now_epoch),
        )

    c.execute(
        'SELECT login_count FROM user_daily_access_logs WHERE access_date = ? AND user_id = ?',
        (today_str, clean_uid),
    )
    if c.fetchone():
        c.execute(
            '''
            UPDATE user_daily_access_logs
            SET login_id = ?, user_name = ?, is_admin = ?, last_seen_at = ?,
                heartbeat_count = COALESCE(heartbeat_count, 0) + 1,
                last_ip = CASE WHEN ? != '' AND ? != '-' THEN ? ELSE last_ip END,
                last_user_agent = CASE WHEN ? != '' THEN ? ELSE last_user_agent END,
                last_tab = CASE WHEN ? != '' THEN ? ELSE last_tab END
            WHERE access_date = ? AND user_id = ?
            ''',
            (
                resolved_login, resolved_name, admin_int, now_str,
                clean_ip, clean_ip, clean_ip,
                clean_ua, clean_ua,
                clean_tab, clean_tab,
                today_str, clean_uid,
            ),
        )
    else:
        c.execute(
            '''
            INSERT INTO user_daily_access_logs
                (access_date, user_id, login_id, user_name, is_admin, first_seen_at, last_seen_at, login_count, heartbeat_count, last_ip, last_user_agent, last_tab)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)
            ''',
            (today_str, clean_uid, resolved_login, resolved_name, admin_int, now_str, now_str, clean_ip, clean_ua, clean_tab),
        )

    # 24시간 이상 오래된 비활성 세션 정리
    c.execute('DELETE FROM user_presence_sessions WHERE last_seen_epoch < ?', (now_epoch - 86400.0,))
    conn.commit()
    conn.close()
    return {"ok": True, "session_id": clean_sid, "force_logout": False}


def close_user_session(session_id: str = "", user_id: str = ""):
    clean_sid = (session_id or "").strip()
    clean_uid = (user_id or "").strip()
    if not clean_sid and not clean_uid:
        return
    conn = get_db_connection()
    c = conn.cursor()
    if clean_sid:
        c.execute('UPDATE user_presence_sessions SET is_active = 0 WHERE session_id = ?', (clean_sid,))
    elif clean_uid:
        c.execute('UPDATE user_presence_sessions SET is_active = 0 WHERE user_id = ?', (clean_uid,))
    conn.commit()
    conn.close()


def get_admin_access_analytics(selected_date: str = "", days: int = 30, online_window_sec: int = 120) -> dict:
    """
    [관리자 전용] 실시간 접속 중인 유저 목록 + 최근 N일 일별 접속 요약 + 선택 일자 접속 유저 상세를 반환합니다.
    """
    import time

    now_dt = _kst_now()
    today_str = now_dt.strftime("%Y-%m-%d")
    target_date = (selected_date or "").strip() or today_str
    now_epoch = time.time()
    cutoff_epoch = now_epoch - float(max(30, online_window_sec))
    days_limit = max(1, min(90, int(days or 30)))

    conn = get_db_connection()
    c = conn.cursor()

    # 1) 현재 실시간 접속 중인 유저 (최근 online_window_sec 이내 하트비트 + is_active=1)
    c.execute(
        '''
        SELECT session_id, user_id, login_id, user_name, is_admin, ip_address, user_agent, current_tab, login_at, last_seen_at, last_seen_epoch
        FROM user_presence_sessions
        WHERE is_active = 1 AND last_seen_epoch >= ?
        ORDER BY last_seen_epoch DESC
        ''',
        (cutoff_epoch,),
    )
    raw_online = [dict(r) for r in c.fetchall()]

    # 유저별 최신 세션 기준으로 중복 제거(동시 탭 수 함께 집계)
    online_by_uid = {}
    for row in raw_online:
        uid = row["user_id"]
        if uid not in online_by_uid:
            idle_sec = max(0, int(now_epoch - float(row.get("last_seen_epoch") or now_epoch)))
            online_by_uid[uid] = {
                "user_id": uid,
                "login_id": row.get("login_id") or uid,
                "user_name": row.get("user_name") or row.get("login_id") or uid,
                "is_admin": bool(row.get("is_admin")),
                "ip_address": row.get("ip_address") or "-",
                "device_summary": _parse_ua_summary(row.get("user_agent") or ""),
                "current_tab": row.get("current_tab") or "-",
                "login_at": row.get("login_at") or "",
                "last_seen_at": row.get("last_seen_at") or "",
                "idle_seconds": idle_sec,
                "active_sessions": 1,
            }
        else:
            online_by_uid[uid]["active_sessions"] += 1

    online_users = sorted(
        online_by_uid.values(),
        key=lambda x: (0 if x["is_admin"] else 1, x["idle_seconds"]),
    )
    online_uid_set = set(online_by_uid.keys())

    # 2) 최근 N일 일별 요약
    c.execute(
        '''
        SELECT
            access_date,
            COUNT(DISTINCT user_id) AS total_users,
            SUM(CASE WHEN is_admin = 1 THEN 1 ELSE 0 END) AS admin_users,
            SUM(CASE WHEN is_admin = 0 THEN 1 ELSE 0 END) AS member_users,
            SUM(COALESCE(login_count, 1)) AS total_logins,
            MAX(last_seen_at) AS latest_activity_at
        FROM user_daily_access_logs
        GROUP BY access_date
        ORDER BY access_date DESC
        LIMIT ?
        ''',
        (days_limit,),
    )
    daily_summary = [dict(r) for r in c.fetchall()]

    # 오늘 날짜가 비어있더라도 상단 선택지에 포함되도록 보장
    summary_dates = {d["access_date"] for d in daily_summary}
    if today_str not in summary_dates:
        daily_summary.insert(
            0,
            {
                "access_date": today_str,
                "total_users": 0,
                "admin_users": 0,
                "member_users": 0,
                "total_logins": 0,
                "latest_activity_at": "",
            },
        )

    # 3) 선택된 날짜의 접속 유저 상세 목록
    c.execute(
        '''
        SELECT
            access_date, user_id, login_id, user_name, is_admin,
            first_seen_at, last_seen_at, login_count, heartbeat_count,
            last_ip, last_user_agent, last_tab
        FROM user_daily_access_logs
        WHERE access_date = ?
        ORDER BY last_seen_at DESC
        ''',
        (target_date,),
    )
    selected_rows = []
    for r in c.fetchall():
        d = dict(r)
        selected_rows.append(
            {
                "access_date": d["access_date"],
                "user_id": d["user_id"],
                "login_id": d.get("login_id") or d["user_id"],
                "user_name": d.get("user_name") or d.get("login_id") or d["user_id"],
                "is_admin": bool(d.get("is_admin")),
                "is_online_now": d["user_id"] in online_uid_set,
                "first_seen_at": d.get("first_seen_at") or "",
                "last_seen_at": d.get("last_seen_at") or "",
                "login_count": int(d.get("login_count") or 1),
                "heartbeat_count": int(d.get("heartbeat_count") or 1),
                "last_ip": d.get("last_ip") or "-",
                "device_summary": _parse_ua_summary(d.get("last_user_agent") or ""),
                "last_tab": d.get("last_tab") or "-",
            }
        )

    today_row = next((d for d in daily_summary if d["access_date"] == today_str), None)
    conn.close()

    return {
        "server_time_kst": now_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "today_date": today_str,
        "selected_date": target_date,
        "online_window_sec": online_window_sec,
        "online_count": len(online_users),
        "online_admin_count": sum(1 for u in online_users if u["is_admin"]),
        "online_member_count": sum(1 for u in online_users if not u["is_admin"]),
        "today_unique_users": int(today_row["total_users"]) if today_row else 0,
        "today_member_users": int(today_row["member_users"]) if today_row else 0,
        "today_total_logins": int(today_row["total_logins"]) if today_row else 0,
        "online_users": online_users,
        "daily_summary": daily_summary,
        "selected_date_users": selected_rows,
    }


def _get_valid_admin_tokens() -> list:
    import json
    tokens = []
    raw_list = get_system_setting("admin_session_tokens_json", "").strip()
    if raw_list:
        try:
            parsed = json.loads(raw_list)
            if isinstance(parsed, list):
                tokens.extend([str(t).strip() for t in parsed if str(t).strip()])
        except Exception:
            pass
    legacy = get_system_setting("admin_session_token", "").strip()
    if legacy and legacy not in tokens:
        tokens.append(legacy)
    return tokens


def issue_admin_session_token() -> str:
    """관리자 로그인 시 발급하는 서버 검증용 보안 토큰 (최근 5개 동시 세션 유지, DB 영속 저장)."""
    import json
    import secrets
    token = secrets.token_hex(24)
    tokens = _get_valid_admin_tokens()
    tokens.append(token)
    tokens = tokens[-5:]
    set_system_setting("admin_session_token", token)
    set_system_setting("admin_session_tokens_json", json.dumps(tokens))
    return token


def revoke_admin_session_token(admin_token: str = "") -> None:
    """관리자 로그아웃 시 해당 관리자 세션 토큰을 즉시 폐기합니다."""
    import json
    clean_tok = (admin_token or "").strip()
    if not clean_tok:
        return
    tokens = [t for t in _get_valid_admin_tokens() if t != clean_tok]
    set_system_setting("admin_session_tokens_json", json.dumps(tokens))
    if get_system_setting("admin_session_token", "").strip() == clean_tok:
        set_system_setting("admin_session_token", tokens[-1] if tokens else "")


def verify_admin_credential(admin_password: str = "", admin_token: str = "") -> bool:
    """관리자 마스터 암호 또는 유효한 관리자 세션 토큰 중 하나가 일치하면 True."""
    import secrets
    clean_pw = (admin_password or "").strip()
    clean_tok = (admin_token or "").strip()
    if clean_pw and secrets.compare_digest(clean_pw, get_admin_master_password()):
        return True
    if clean_tok:
        for saved_tok in _get_valid_admin_tokens():
            if saved_tok and secrets.compare_digest(clean_tok, saved_tok):
                return True
    return False


def get_menu_access_policy() -> dict:
    """
    2단계 화면 권한 정책을 조회합니다.
    1) ⭐ 특별화면 5개 (통합관리, 선물오버나잇, 매수주문, ETF 로테이션, 시뮬레이션 히스토리):
       - mode:
         * 'SELECTED_USERS': 관리자 + 특별 지정 회원만 열람 가능 (기본)
         * 'ADMIN_ONLY': 관리자 1인만 열람 가능
         * 'ALL_APPROVED': 승인된 정회원 전체 개방
    2) 📊 일반화면 16개 (나머지 전체 분석/조회 메뉴):
       - general_mode:
         * 'APPROVED_APPLICANTS': 가입 신청 후 관리자가 승인한 일반 회원만 열람 가능 (기본)
         * 'ADMIN_ONLY': 일반화면도 관리자만 긴급 잠금
       - general_enabled_menus: 일반 승인 회원에게 개방할 일반화면 메뉴 ID 목록
       - general_blocked_user_ids: 승인 회원 중 일반화면 접근을 개별 일시 정지한 user_id 목록
    """
    import json
    raw = get_system_setting("menu_access_policy_json", "")
    all_special_ids = [m[0] for m in RESTRICTED_MENU_ITEMS]
    all_general_ids = [m[0] for m in GENERAL_MENU_ITEMS]
    default_notice = (
        "현재 [통합관리 · 선물오버나잇 · 매수주문 · ETF 로테이션 · 시뮬레이션 히스토리] 5개 특별화면은 "
        "관리자가 별도 지정한 특별 회원 전용 메뉴입니다. 일반 승인 회원분들은 일반화면 분석 메뉴를 이용하실 수 있습니다."
    )
    default_policy = {
        "mode": "SELECTED_USERS",
        "restricted_menus": all_special_ids,
        "allowed_user_ids": [],
        "menu_allowed_users": {m_id: [] for m_id in all_special_ids},
        "general_mode": "APPROVED_APPLICANTS",
        "general_menus": all_general_ids,
        "general_enabled_menus": list(all_general_ids),
        "general_blocked_user_ids": [],
        "notice_message": default_notice,
        "general_notice_message": "일반화면은 회원가입 신청 후 관리자 승인을 받은 회원만 이용할 수 있습니다.",
        "updated_at": "",
    }
    if raw:
        try:
            loaded = json.loads(raw)
            if isinstance(loaded, dict):
                default_policy.update(loaded)
        except Exception:
            pass
    mode = str(default_policy.get("mode") or "SELECTED_USERS").upper()
    if mode not in ("ADMIN_ONLY", "SELECTED_USERS", "ALL_APPROVED"):
        mode = "SELECTED_USERS"
    default_policy["mode"] = mode

    g_mode = str(default_policy.get("general_mode") or "APPROVED_APPLICANTS").upper()
    if g_mode not in ("APPROVED_APPLICANTS", "ADMIN_ONLY"):
        g_mode = "APPROVED_APPLICANTS"
    default_policy["general_mode"] = g_mode

    allowed_ids = default_policy.get("allowed_user_ids")
    if not isinstance(allowed_ids, list):
        allowed_ids = []
    default_policy["allowed_user_ids"] = list(dict.fromkeys([str(x).strip() for x in allowed_ids if str(x).strip()]))

    menu_map = default_policy.get("menu_allowed_users")
    if not isinstance(menu_map, dict):
        menu_map = {}
    cleaned_menu_map = {}
    for m_id in all_special_ids:
        m_list = menu_map.get(m_id)
        if not isinstance(m_list, list):
            m_list = list(default_policy["allowed_user_ids"])
        cleaned_menu_map[m_id] = list(dict.fromkeys([str(x).strip() for x in m_list if str(x).strip()]))
    default_policy["menu_allowed_users"] = cleaned_menu_map
    default_policy["restricted_menus"] = all_special_ids

    g_enabled = default_policy.get("general_enabled_menus")
    if not isinstance(g_enabled, list):
        g_enabled = list(all_general_ids)
    valid_g_set = set(all_general_ids)
    default_policy["general_enabled_menus"] = list(
        dict.fromkeys([str(x).strip() for x in g_enabled if str(x).strip() in valid_g_set])
    )
    default_policy["general_menus"] = all_general_ids

    g_blocked = default_policy.get("general_blocked_user_ids")
    if not isinstance(g_blocked, list):
        g_blocked = []
    default_policy["general_blocked_user_ids"] = list(
        dict.fromkeys([str(x).strip() for x in g_blocked if str(x).strip()])
    )

    # 구버전 4대 메뉴 안내 문구를 5개 특별화면 문구로 자동 업그레이드
    cur_notice = str(default_policy.get("notice_message") or "")
    if "통합관리" not in cur_notice and "통합손익" not in cur_notice and "선물오버나잇자동매매 · 매수주문" in cur_notice:
        default_policy["notice_message"] = default_notice

    return default_policy


def save_menu_access_policy(payload: dict) -> dict:
    import json
    import datetime
    current = get_menu_access_policy()
    all_general_set = {m[0] for m in GENERAL_MENU_ITEMS}
    if isinstance(payload, dict):
        if "mode" in payload and payload["mode"]:
            m = str(payload["mode"]).upper().strip()
            if m in ("ADMIN_ONLY", "SELECTED_USERS", "ALL_APPROVED"):
                current["mode"] = m
        if "allowed_user_ids" in payload and isinstance(payload["allowed_user_ids"], list):
            clean_ids = list(dict.fromkeys([str(x).strip() for x in payload["allowed_user_ids"] if str(x).strip()]))
            current["allowed_user_ids"] = clean_ids
            # 5대 특별화면 일괄 지정 시 개별 맵도 동기화
            if "menu_allowed_users" not in payload:
                for m_id, _ in RESTRICTED_MENU_ITEMS:
                    current["menu_allowed_users"][m_id] = list(clean_ids)
        if "menu_allowed_users" in payload and isinstance(payload["menu_allowed_users"], dict):
            for m_id, _ in RESTRICTED_MENU_ITEMS:
                if m_id in payload["menu_allowed_users"] and isinstance(payload["menu_allowed_users"][m_id], list):
                    current["menu_allowed_users"][m_id] = list(
                        dict.fromkeys([str(x).strip() for x in payload["menu_allowed_users"][m_id] if str(x).strip()])
                    )
        if "general_mode" in payload and payload["general_mode"]:
            gm = str(payload["general_mode"]).upper().strip()
            if gm in ("APPROVED_APPLICANTS", "ADMIN_ONLY"):
                current["general_mode"] = gm
        if "general_enabled_menus" in payload and isinstance(payload["general_enabled_menus"], list):
            current["general_enabled_menus"] = list(
                dict.fromkeys([str(x).strip() for x in payload["general_enabled_menus"] if str(x).strip() in all_general_set])
            )
        if "general_blocked_user_ids" in payload and isinstance(payload["general_blocked_user_ids"], list):
            current["general_blocked_user_ids"] = list(
                dict.fromkeys([str(x).strip() for x in payload["general_blocked_user_ids"] if str(x).strip()])
            )
        if "notice_message" in payload and payload["notice_message"] is not None:
            current["notice_message"] = str(payload["notice_message"]).strip()
        if "general_notice_message" in payload and payload["general_notice_message"] is not None:
            current["general_notice_message"] = str(payload["general_notice_message"]).strip()

    now_str = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    current["updated_at"] = now_str
    set_system_setting("menu_access_policy_json", json.dumps(current, ensure_ascii=False))
    return get_menu_access_policy()


def get_user_menu_permissions(user_id: str = "guest", is_admin: bool = False) -> dict:
    policy = get_menu_access_policy()
    raw_uid = str(user_id or "").strip()
    if not raw_uid or raw_uid.lower() == "guest":
        uid = "guest"
        admin_flag = False
    else:
        uid = _norm_uid(raw_uid)
        admin_flag = bool(is_admin and uid == "admin")
    mode = policy["mode"]
    g_mode = policy.get("general_mode", "APPROVED_APPLICANTS")
    allowed_global = set(policy.get("allowed_user_ids") or [])
    menu_map = policy.get("menu_allowed_users") or {}
    g_enabled = set(policy.get("general_enabled_menus") or [m[0] for m in GENERAL_MENU_ITEMS])
    g_blocked = set(policy.get("general_blocked_user_ids") or [])

    # 실제 DB 회원 승인 상태 실시간 확인 (관리자가 승인 취소/정지 시 즉시 반영)
    account_approved = admin_flag
    account_status = "approved" if admin_flag else "guest"
    if not admin_flag and uid.startswith("user_"):
        try:
            req_id = int(uid.split("_", 1)[1])
            conn = get_db_connection()
            c = conn.cursor()
            c.execute("SELECT status FROM user_access_requests WHERE id = ?", (req_id,))
            r = c.fetchone()
            conn.close()
            if r:
                account_status = str(r["status"] or "pending")
                account_approved = (account_status == "approved")
        except Exception:
            account_approved = False

    general_allowed_for_user = admin_flag or (
        account_approved and g_mode == "APPROVED_APPLICANTS" and (uid not in g_blocked)
    )

    permissions = {}
    # 1) ⭐ 특별화면 5개 권한 계산
    for m_id, _ in RESTRICTED_MENU_ITEMS:
        if admin_flag:
            permissions[m_id] = True
        elif not account_approved:
            permissions[m_id] = False
        elif mode == "ALL_APPROVED":
            permissions[m_id] = True
        elif mode == "ADMIN_ONLY":
            permissions[m_id] = False
        else:  # SELECTED_USERS (기본: 지정 회원만)
            m_allowed = set(menu_map.get(m_id) or [])
            permissions[m_id] = (uid in allowed_global) or (uid in m_allowed)

    # 2) 📊 일반화면 16개 권한 계산 (승인된 일반 신청자 전용)
    for g_id, _ in GENERAL_MENU_ITEMS:
        if admin_flag:
            permissions[g_id] = True
        else:
            permissions[g_id] = bool(general_allowed_for_user and (g_id in g_enabled))

    has_any_special = any(bool(permissions.get(m[0])) for m in RESTRICTED_MENU_ITEMS)
    has_any_general = any(bool(permissions.get(m[0])) for m in GENERAL_MENU_ITEMS)

    return {
        "user_id": uid,
        "is_admin": admin_flag,
        "account_approved": account_approved,
        "account_status": account_status,
        "mode": mode,
        "general_mode": g_mode,
        "restricted_menus": [m[0] for m in RESTRICTED_MENU_ITEMS],
        "general_menus": [m[0] for m in GENERAL_MENU_ITEMS],
        "general_enabled_menus": list(policy.get("general_enabled_menus") or []) if admin_flag else [],
        "general_blocked_user_ids": list(policy.get("general_blocked_user_ids") or []) if admin_flag else [],
        "has_any_special": has_any_special,
        "has_any_general": has_any_general,
        "permissions": permissions,
        "allowed_user_ids": (policy.get("allowed_user_ids") or []) if admin_flag else [],
        "menu_allowed_users": menu_map if admin_flag else {},
        "notice_message": policy.get("notice_message") or "",
        "general_notice_message": policy.get("general_notice_message") or "",
        "updated_at": policy.get("updated_at") or "",
    }

# Initialize DB when imported
init_db()

