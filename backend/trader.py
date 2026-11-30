import datetime
import os
import sqlite3
from typing import List, Dict
from dotenv import load_dotenv
from kis_api import KISApiClient

load_dotenv()

DB_FILE = os.path.join(os.path.dirname(__file__), "stock_data.sqlite3")

class BrokerageAPI:
    """
    한국투자증권 OpenAPI Wrapper
    """
    def __init__(self, account_no: str, api_key: str, app_secret: str, is_mock: bool = True):
        self.client = KISApiClient(api_key, app_secret, account_no, is_mock)
        print(f"Brokerage API 연동 완료 (계좌: {account_no})")

    def get_current_price(self, ticker: str) -> int:
        return self.client.get_current_price(ticker)

    def get_closing_price(self, ticker: str) -> int:
        if hasattr(self.client, 'get_closing_price'):
            return self.client.get_closing_price(ticker)
        return self.client.get_current_price(ticker, use_cache=False)
        
    def get_ask_price_1(self, ticker: str) -> int:
        return self.client.get_ask_price_1(ticker)

    def order_buy(self, ticker: str, qty: int, price: int):
        print(f"[주문요청] 매수 종목: {ticker} | 수량: {qty}주 | 단가: {price}원")
        return self.client.order_buy(ticker, qty, price)
        
    def order_sell(self, ticker: str, qty: int, price: int = 0):
        print(f"[주문요청] 매도 종목: {ticker} | 수량: {qty}주 | 단가: {price}원 (0=시장가)")
        return self.client.order_sell(ticker, qty, price)


def record_trade(trade_date: str, ticker: str, name: str, buy_price: float, qty: int, status: str):
    conn = sqlite3.connect(DB_FILE)
    c = conn.cursor()
    c.execute('''
        INSERT INTO trading_ledger (trade_date, ticker, name, buy_price, qty, status)
        VALUES (?, ?, ?, ?, ?, ?)
    ''', (trade_date, ticker, name, buy_price, qty, status))
    conn.commit()
    conn.close()

def update_sell_trade(trade_date: str, ticker: str, sell_price: float, pnl: float):
    conn = sqlite3.connect(DB_FILE)
    c = conn.cursor()
    c.execute('''
        UPDATE trading_ledger 
        SET sell_price = ?, pnl = ?, status = 'SELL'
        WHERE trade_date = ? AND ticker = ? AND status = 'BUY'
    ''', (sell_price, pnl, trade_date, ticker))
    conn.commit()
    conn.close()


def execute_morning_buy(broker: BrokerageAPI, limit: int = 3, target_amount_per_stock: float = 5000000.0):
    """
    9시 5분 매수 로직:
    외국계 창구 순매수 비중 5% 이상인 상위 N개 종목을 매도 1호가로 종목당 target_amount 만큼 지정가 매수
    """
    print(f"\n--- [9:05 AM] 외국계 순매수 상위 {limit}개 종목 매수 시작 ---")
    
    # 1. KIS 스캐너를 통해 최신 외국계 순매수 종목 리스트 획득
    from kis_foreign_scanner import get_foreign_net_buy_stocks
    stocks = get_foreign_net_buy_stocks(threshold=5.0, limit=limit)
    
    if not stocks:
        print("조건(외국계 순매수 비중 5% 이상)을 만족하는 종목이 없어 매수를 진행하지 않습니다.")
        return []

    print(f"포착된 매수 대상 종목 수: {len(stocks)}개 (최대 {limit}개)")
    
    today_str = datetime.datetime.now().strftime("%Y-%m-%d")
    results = []
    
    for stock in stocks:
        ticker = stock["clean_ticker"]
        name = stock["name"]
        ratio = stock.get("foreign_ratio", 0.0)
        
        # 9시 5분 비중 5.0% 미만 엄격 제외
        if ratio < 5.0:
            print(f"[{name}({ticker})] 순매수 비중 {ratio}% < 5.0% 미달로 매수 대상에서 제외.")
            continue
        
        # 수량 계산을 위한 현재가/호가 조회
        current_price = broker.get_ask_price_1(ticker)
        if current_price <= 0:
            current_price = stock.get("price", 0)
            
        if current_price <= 0:
            print(f"[{name}] 호가/현재가 조회 실패, 매수 건너뜀.")
            continue
            
        # 수량 계산
        qty = int(target_amount_per_stock // current_price)
        
        if qty > 0:
            print(f"[{name}({ticker})] 9시 5분 순매수 비중 {ratio}% -> 시장가(price=0) 매수 주문 진행")
            # price=0 은 KIS 시장가 주문
            success = broker.order_buy(ticker=ticker, qty=qty, price=0)
            if success:
                # DB 원장에 기록 (체결 기준 가격으로 저장)
                record_trade(today_str, ticker, name, current_price, qty, 'BUY')
                results.append({
                    "ticker": ticker,
                    "name": name,
                    "buy_price": current_price,
                    "qty": qty,
                    "total_amount": current_price * qty
                })
        else:
            print(f"[{name}({ticker})] 1주도 살 수 없는 금액({target_amount_per_stock}원).")
            
    print("--- 매수 주문 완료 ---\n")
    return results

def execute_afternoon_sell_order(broker: BrokerageAPI):
    """
    15시 20분 동시호가 매도 주문 로직:
    당일 매수 포지션에 대해 15:20 장마감 동시호가 시장가 매도 주문을 전송 (15:30 종가 체결 예정)
    * 정산은 아직 체결 전이므로 하지 않고 15:31 종가 확정 후 수행
    """
    print(f"\n--- [15:20 PM] 당일 매수 종목 15:20 동시호가 시장가 매도 주문 전송 시작 ---")
    today_str = datetime.datetime.now().strftime("%Y-%m-%d")
    
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    c = conn.cursor()
    c.execute("SELECT * FROM trading_ledger WHERE trade_date = ? AND status = 'BUY'", (today_str,))
    buy_positions = c.fetchall()
    conn.close()
    
    if not buy_positions:
        print("당일 매수한 미청산 종목이 없습니다.")
        return []
        
    ordered = []
    for pos in buy_positions:
        ticker = pos["ticker"]
        name = pos["name"]
        qty = pos["qty"]
        
        print(f"[{name}({ticker})] 보유수량 {qty}주 -> 15:20 동시호가 시장가 매도 주문 전송 (15:30 종가 체결 대기)")
        try:
            broker.order_sell(ticker=ticker, qty=qty, price=0)
            ordered.append(pos)
        except Exception as e:
            print(f"[{name}({ticker})] 매도 주문 API 호출 예외: {e}")
            
    print(f"--- 15:20 동시호가 매도 주문 {len(ordered)}건 전송 완료 (15:30 종가 체결 대기) ---\n")
    return ordered

def execute_closing_settlement(broker: BrokerageAPI):
    """
    15시 31분 장마감 최종 종가 체결 정산 로직:
    15시 30분 동시호가 단일가 매매로 체결된 당일 최종 종가를 가져와 거래원장에 확정 기록
    """
    print(f"\n--- [15:31 PM] 15:30 장마감 최종 종가 체결 정산 및 거래원장 기록 시작 ---")
    today_str = datetime.datetime.now().strftime("%Y-%m-%d")
    
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    c = conn.cursor()
    c.execute("SELECT * FROM trading_ledger WHERE trade_date = ? AND status = 'BUY'", (today_str,))
    buy_positions = c.fetchall()
    conn.close()
    
    if not buy_positions:
        print("정산할 당일 매수 종목이 없습니다.")
        return []
        
    results = []
    for pos in buy_positions:
        ticker = pos["ticker"]
        name = pos["name"]
        qty = pos["qty"]
        buy_price = pos["buy_price"]
        
        # 15:30 이후 확정된 당일 최종 종가 조회
        sell_price = broker.get_closing_price(ticker)
        if sell_price <= 0:
            sell_price = broker.get_current_price(ticker)
        if sell_price <= 0:
            sell_price = buy_price
            
        pnl = (sell_price - buy_price) * qty
        update_sell_trade(today_str, ticker, sell_price, pnl)
        
        results.append({
            "ticker": ticker,
            "name": name,
            "sell_price": sell_price,
            "qty": qty,
            "pnl": pnl
        })
        print(f"[{name}({ticker})] 15:30 최종 종가 {sell_price:,.0f}원 정산 확정 (손익: {pnl:+,.0f}원)")
            
    print(f"--- 15:30 종가 체결 정산 {len(results)}건 완료 ---\n")
    return results

def execute_afternoon_sell(broker: BrokerageAPI):
    """
    하위 호환성 래퍼:
    현재 시각이 15:30 이전이면 15:20 동시호가 매도 주문만 전송하고,
    15:30 이후이면 종가 체결 정산까지 완료합니다.
    """
    now = datetime.datetime.now()
    if now.hour == 15 and now.minute < 30:
        return execute_afternoon_sell_order(broker)
    elif now.hour > 15 or (now.hour == 15 and now.minute >= 30):
        execute_afternoon_sell_order(broker)
        return execute_closing_settlement(broker)
    else:
        return execute_afternoon_sell_order(broker)

if __name__ == "__main__":
    pass
