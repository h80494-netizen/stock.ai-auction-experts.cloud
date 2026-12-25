'use client';
import React, { useState, useEffect } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  Line,
  ComposedChart,
} from 'recharts';

interface FundamentalAnalysisViewProps {
  ticker: string;
  compact?: boolean;
}

const getQuarterLabel = (q: string) => {
  if (q === '11013') return '1Q';
  if (q === '11012') return '2Q';
  if (q === '11014') return '3Q';
  if (q === '11011') return '4Q';
  return q;
};

const qOrder: Record<string, number> = {
  '11013': 1,
  '11012': 2,
  '11014': 3,
  '11011': 4
};

export default function FundamentalAnalysisView({ ticker, compact = false }: FundamentalAnalysisViewProps) {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!ticker) return;
    
    let isMounted = true;
    const fetchData = async () => {
      setLoading(true);
      setError('');
      try {
        const res = await fetch(`/api/dart/fundamentals/${ticker}`);
        if (!res.ok) throw new Error(`API error: ${res.status}`);
        const result = await res.json();
        
        if (result.financials && result.financials.length > 0) {
          // 분기 순서 정렬 (과거 -> 최신)
          const sorted = [...result.financials].sort((a: any, b: any) => {
            const yDiff = parseInt(a.year) - parseInt(b.year);
            if (yDiff !== 0) return yDiff;
            return (qOrder[a.quarter] || 0) - (qOrder[b.quarter] || 0);
          });

          // Format data for Recharts (최근 12분기: 이익은 4분기 롤링 합계 TTM, 자산/자본은 해당 분기말 시점 잔액)
          const recent12 = sorted.slice(-12);
          const chartData = recent12.map((item: any) => {
            const revVal = Number(item.revenue_ttm) ? Number(item.revenue_ttm) : Number(item.revenue || 0);
            const opVal = Number(item.operating_profit_ttm) ? Number(item.operating_profit_ttm) : Number(item.operating_profit || 0);
            const npVal = Number(item.net_profit_ttm) ? Number(item.net_profit_ttm) : Number(item.net_profit || 0);
            return {
              name: `${item.year.slice(2)}.${getQuarterLabel(item.quarter)}`,
              fullName: `${item.year}년 ${getQuarterLabel(item.quarter)}`,
              revenue: Math.round(revVal / 100000000), // 억원 단위 (직전 4분기 롤링 합계 TTM)
              operating_profit: Math.round(opVal / 100000000),
              net_profit: Math.round(npVal / 100000000),
              assets: Math.round(Number(item.assets || 0) / 100000000), // 해당 분기말 시점 자산총계 (비합산)
              equity: Math.round(Number(item.equity || 0) / 100000000), // 해당 분기말 시점 자본총계 (비합산)
              liabilities: Math.round(Number(item.liabilities || 0) / 100000000),
            };
          });
          if (isMounted) setData(chartData);
        } else {
          if (isMounted) setError('재무 데이터가 없습니다.');
        }
      } catch (err: any) {
        if (isMounted) setError(err.message || '데이터를 불러오는 중 오류가 발생했습니다.');
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchData();
    return () => { isMounted = false; };
  }, [ticker]);

  if (loading) return <div className={`p-4 text-gray-500 animate-pulse bg-[#111] rounded border border-gray-800 ${compact ? '' : 'mt-4'}`}>OpenDART 최근 12분기 펀더멘탈 데이터를 분석하는 중...</div>;
  if (error) return <div className={`p-4 text-red-400 bg-[#111] rounded border border-gray-800 ${compact ? '' : 'mt-4'}`}>{error}</div>;
  if (data.length === 0) return null;

  const latest = data[data.length - 1];

  return (
    <div className={`bg-[#111] border border-gray-800 rounded-lg shadow-lg flex flex-col justify-between ${compact ? 'p-3.5' : 'p-4 mt-4'}`}>
      <div className={`flex flex-col sm:flex-row justify-between items-start sm:items-center border-b border-gray-800 gap-2 ${compact ? 'pb-2.5 mb-2.5' : 'pb-3 mb-4'}`}>
        <div>
          <h3 className={`font-bold text-white flex items-center gap-1.5 flex-wrap ${compact ? 'text-sm' : 'text-lg'}`}>
            <span className="text-indigo-400">📊 OpenDART 펀더멘탈 분석</span>
            <span className="text-[10px] bg-indigo-950/80 text-indigo-300 px-1.5 py-0.5 rounded border border-indigo-700/50">
              {compact ? '최근 12분기 (TTM · 자본 잔액)' : '최근 12분기 (이익: 4분기 롤링합계 TTM / 자본·자산: 분기말 시점 잔액)'}
            </span>
          </h3>
          <p className={`text-gray-400 mt-0.5 ${compact ? 'text-[11px]' : 'text-xs'}`}>
            {compact
              ? '매출·영업익·순익: 4Q 롤링합계 / 자본총계: 분기말 잔액'
              : '매출·영업이익·순이익은 직전 4개 분기 롤링 합계(예: 작년 4Q~금년 3Q 합산)로, 자본·자산은 해당 분기말 시점 잔액(비합산)으로 표시합니다.'}
          </p>
        </div>
        {latest && (
          <div className={`flex flex-wrap items-center gap-2 bg-black/40 rounded border border-gray-800 font-mono ${compact ? 'text-[10px] px-2 py-1' : 'text-xs px-3 py-1.5 gap-3'}`}>
            <span className="text-gray-400">{latest.fullName}:</span>
            <span className="text-indigo-300 font-semibold">매출 {latest.revenue.toLocaleString()}억</span>
            <span className="text-emerald-400 font-semibold">영업 {latest.operating_profit.toLocaleString()}억</span>
            <span className="text-amber-400 font-semibold">순익 {latest.net_profit.toLocaleString()}억</span>
          </div>
        )}
      </div>
      
      <div className={`${compact ? 'h-56' : 'h-72'} w-full`}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={data}
            margin={compact ? { top: 10, right: 6, left: -8, bottom: 2 } : { top: 20, right: 30, left: 10, bottom: 5 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#222" />
            <XAxis dataKey="name" stroke="#888" tick={{ fontSize: compact ? 10 : 11, fill: '#aaa' }} interval={compact ? 1 : 0} />
            <YAxis yAxisId="left" stroke="#888" tick={{ fontSize: compact ? 10 : 11, fill: '#aaa' }} width={compact ? 52 : 60} />
            <YAxis yAxisId="right" orientation="right" stroke="#888" tick={{ fontSize: compact ? 10 : 11, fill: '#aaa' }} width={compact ? 52 : 60} />
            <Tooltip 
              contentStyle={{ backgroundColor: '#18181b', borderColor: '#3f3f46', borderRadius: '8px', color: '#fff', fontSize: '12px' }} 
              itemStyle={{ color: '#fff', padding: '2px 0' }}
              labelFormatter={(label, payload) => {
                if (payload && payload.length > 0 && payload[0].payload.fullName) {
                  return payload[0].payload.fullName;
                }
                return label;
              }}
              formatter={(value: any, name?: any) => {
                if (typeof value === 'number') {
                  return [`${value.toLocaleString()}억원`, name || ''];
                }
                return [value, name || ''];
              }}
            />
            <Legend wrapperStyle={{ fontSize: compact ? '10px' : '12px', paddingTop: compact ? '4px' : '10px' }} />
            <Bar yAxisId="left" dataKey="revenue" name="매출액(4Q합)" fill="#4f46e5" radius={[3, 3, 0, 0]} maxBarSize={compact ? 16 : 28} />
            <Bar yAxisId="left" dataKey="operating_profit" name="영업이익(4Q합)" fill="#10b981" radius={[3, 3, 0, 0]} maxBarSize={compact ? 16 : 28} />
            <Bar yAxisId="left" dataKey="net_profit" name="순이익(4Q합)" fill="#f59e0b" radius={[3, 3, 0, 0]} maxBarSize={compact ? 16 : 28} />
            <Line yAxisId="right" type="monotone" dataKey="equity" name="자본총계(분기말)" stroke="#ec4899" strokeWidth={2.2} dot={{ r: compact ? 2.5 : 3, fill: '#ec4899' }} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="flex justify-between items-center text-[10px] text-gray-500 mt-1.5 px-1">
        <span>* 단위: 억원 (이익 4Q 롤링합계 / 자본 분기말 잔액)</span>
        <span>최근 12분기 (3년)</span>
      </div>
    </div>
  );
}
