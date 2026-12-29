'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChevronLeft, ChevronRight, RotateCcw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { AdminOrder, OrderStatus } from '@/types/admin';
import { getDhakaTodayKey, getOrderDateKey } from '@/lib/order-date';
import { formatBdt } from '@/lib/formatters';

interface OrdersCalendarProps {
  orders: AdminOrder[];
  onSelectOrder?: (order: AdminOrder) => void;
  variant?: 'dashboard' | 'page';
}

const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const STATUS_BADGE: Record<string, string> = {
  PLACED: 'bg-amber-100 text-amber-900 border-amber-300',
  CONFIRMED: 'bg-blue-100 text-blue-900 border-blue-300',
  SHIPPED: 'bg-purple-100 text-purple-900 border-purple-300',
  DELIVERED: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  RETURNED: 'bg-rose-100 text-rose-900 border-rose-300',
  CANCELLED: 'bg-rose-100 text-rose-900 border-rose-300',
};

function statusDotClass(status: OrderStatus): string {
  if (status === 'DELIVERED') return 'bg-emerald-500';
  if (status === 'RETURNED' || status === 'CANCELLED') return 'bg-rose-500';
  return 'bg-[#C7A97B]';
}

export function OrdersCalendar({ orders, onSelectOrder, variant = 'dashboard' }: OrdersCalendarProps) {
  const todayKey = getDhakaTodayKey();
  const [viewYear, setViewYear] = useState(() => Number(todayKey.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(() => Number(todayKey.slice(5, 7)) - 1);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const isPage = variant === 'page';
  const monthKey = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
  const monthLabel = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
  }).format(new Date(viewYear, viewMonth, 1));

  const { dayGroups, monthOrders, deliveredCount, returnedCount, pipelineCount } = useMemo(() => {
    const groups = new Map<string, AdminOrder[]>();
    const list: AdminOrder[] = [];
    let delivered = 0;
    let returned = 0;
    let pipeline = 0;

    for (const order of orders) {
      const key = getOrderDateKey(order.createdAt, order.id);
      if (!key || !key.startsWith(monthKey)) continue;
      const dayList = groups.get(key) || [];
      dayList.push(order);
      groups.set(key, dayList);
      list.push(order);
      if (order.status === 'DELIVERED') delivered++;
      else if (order.status === 'RETURNED') returned++;
      else pipeline++;
    }

    list.sort((a, b) => {
      const ka = getOrderDateKey(a.createdAt, a.id) || '';
      const kb = getOrderDateKey(b.createdAt, b.id) || '';
      return kb.localeCompare(ka) || b.id.localeCompare(a.id);
    });

    return {
      dayGroups: groups,
      monthOrders: list,
      deliveredCount: delivered,
      returnedCount: returned,
      pipelineCount: pipeline,
    };
  }, [orders, monthKey]);

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
    setSelectedDay(null);
  };

  const goToday = () => {
    const key = getDhakaTodayKey();
    setViewYear(Number(key.slice(0, 4)));
    setViewMonth(Number(key.slice(5, 7)) - 1);
    setSelectedDay(null);
  };

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const leadingBlanks = new Date(viewYear, viewMonth, 1).getDay();
  const cells: (number | null)[] = [
    ...Array.from({ length: leadingBlanks }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const selectedOrders = selectedDay ? dayGroups.get(selectedDay) || [] : [];
  const visibleOrders = selectedDay ? selectedOrders : monthOrders;

  /* ========================================================================= */
  /* DASHBOARD VARIANT — compact widget, unchanged                              */
  /* ========================================================================= */
  if (!isPage) {
    return (
      <div className="p-4 bg-white border border-[#E6DFD5] rounded-lg shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
              className="w-7 h-7 flex items-center justify-center rounded border border-[#E6DFD5] text-[#1C1917] hover:bg-[#F9F6F0] cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <h2 className="font-serif text-lg text-[#1C1917] min-w-[145px] text-center">
              {monthLabel}
            </h2>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
              className="w-7 h-7 flex items-center justify-center rounded border border-[#E6DFD5] text-[#1C1917] hover:bg-[#F9F6F0] cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={goToday}
              className="h-7 px-2 border border-[#C7A97B]/60 text-[#1C1917] hover:bg-[#F9F6F0] rounded text-[10px] font-mono uppercase tracking-wider flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3 text-[#C7A97B]" />
              Today
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="px-2 py-1 rounded bg-[#F9F6F0] border border-[#E6DFD5] text-[#1C1917]">
              Orders <strong className="ml-1">{monthOrders.length}</strong>
            </span>
            <span className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-800">
              Delivered <strong className="ml-1">{deliveredCount}</strong>
            </span>
            <span className="px-2 py-1 rounded bg-rose-50 border border-rose-200 text-rose-800">
              Returned <strong className="ml-1">{returnedCount}</strong>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1">
          {WEEKDAYS_SHORT.map((day) => (
            <div
              key={day}
              className="text-center text-[9px] font-mono uppercase tracking-wider text-[#1C1917]/50 py-1"
            >
              {day}
            </div>
          ))}
          {cells.map((day, index) => {
            if (day === null) return <div key={`blank-${index}`} className="min-h-[36px] sm:min-h-[44px]" />;
            const key = `${monthKey}-${String(day).padStart(2, '0')}`;
            const dayOrders = dayGroups.get(key) || [];
            const delivered = dayOrders.filter((o) => o.status === 'DELIVERED').length;
            const returned = dayOrders.filter((o) => o.status === 'RETURNED').length;
            const isToday = key === todayKey;
            const isSelected = key === selectedDay;
            const badgeClass =
              returned > 0
                ? 'bg-rose-100 text-rose-800'
                : delivered > 0
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-[#1C1917]/10 text-[#1C1917]';

            return (
              <button
                key={key}
                type="button"
                title={`${key}: ${dayOrders.length} orders · ${delivered} delivered · ${returned} returned`}
                onClick={() => setSelectedDay(isSelected ? null : key)}
                className={`min-h-[36px] sm:min-h-[44px] p-1 rounded border text-left flex flex-col justify-between transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#1C1917] border-[#1C1917] text-[#F9F6F0]'
                    : isToday
                    ? 'bg-[#F9F6F0] border-[#C7A97B] text-[#1C1917]'
                    : 'bg-white border-[#E6DFD5] text-[#1C1917] hover:border-[#C7A97B]'
                }`}
              >
                <span className="font-mono text-[10px] sm:text-[11px] font-semibold">{day}</span>
                {dayOrders.length > 0 && (
                  <span
                    className={`self-end text-[9px] font-mono font-bold px-1 rounded ${
                      isSelected ? 'bg-[#C7A97B] text-[#141211]' : badgeClass
                    }`}
                  >
                    {dayOrders.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {selectedDay && (
          <div className="pt-2 border-t border-[#E6DFD5] space-y-2">
            <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#1C1917]/70">
              <span>
                {selectedDay} · {selectedOrders.length} order{selectedOrders.length === 1 ? '' : 's'}
              </span>
              <button
                type="button"
                onClick={() => setSelectedDay(null)}
                className="text-[#9A7B4F] hover:text-[#1C1917] cursor-pointer"
              >
                Close
              </button>
            </div>
            {selectedOrders.length === 0 ? (
              <p className="text-[11px] font-mono text-[#1C1917]/50">No orders this day.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {selectedOrders.map((order) =>
                  onSelectOrder ? (
                    <button
                      key={order.id}
                      type="button"
                      onClick={() => onSelectOrder(order)}
                      className="px-2 py-1 rounded border border-[#E6DFD5] hover:border-[#C7A97B] bg-[#F9F6F0] text-[10px] font-mono flex items-center gap-1.5 cursor-pointer"
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${statusDotClass(order.status)}`} />
                      <span className="font-bold text-[#1C1917]">{order.id}</span>
                      <span className="text-[#1C1917]/50">{order.status}</span>
                    </button>
                  ) : (
                    <Link
                      key={order.id}
                      href="/orders"
                      className="px-2 py-1 rounded border border-[#E6DFD5] hover:border-[#C7A97B] bg-[#F9F6F0] text-[10px] font-mono flex items-center gap-1.5"
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${statusDotClass(order.status)}`} />
                      <span className="font-bold text-[#1C1917]">{order.id}</span>
                      <span className="text-[#1C1917]/50">{order.status}</span>
                    </Link>
                  ),
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  /* ========================================================================= */
  /* PAGE VARIANT — full-page calendar + orders below                           */
  /* ========================================================================= */
  const sectionLabel = selectedDay
    ? new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric' }).format(
        new Date(Number(selectedDay.slice(0, 4)), Number(selectedDay.slice(5, 7)) - 1, Number(selectedDay.slice(8, 10))),
      )
    : monthLabel;

  return (
    <div className="space-y-5">
      <div className="p-4 sm:p-5 bg-white border border-[#E6DFD5] rounded-xl shadow-xs space-y-4">
        {/* Month switcher + stat pills */}
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[#E6DFD5]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
              className="w-9 h-9 flex items-center justify-center rounded-lg border border-[#E6DFD5] bg-[#F9F6F0] text-[#1C1917] hover:border-[#C7A97B] cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="px-1">
              <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-[#9A7B4F]">
                Monthly Overview
              </p>
              <h2 className="font-serif text-2xl sm:text-[28px] leading-tight text-[#1C1917]">
                {monthLabel}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
              className="w-9 h-9 flex items-center justify-center rounded-lg border border-[#E6DFD5] bg-[#F9F6F0] text-[#1C1917] hover:border-[#C7A97B] cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={goToday}
              className="h-9 px-3 ml-1 border border-[#C7A97B]/70 text-[#1C1917] hover:bg-[#F9F6F0] rounded-lg text-[10px] font-mono uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#C7A97B]" />
              Today
            </button>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto">
            <div className="px-3 py-2 rounded-lg bg-[#F9F6F0] border border-[#E6DFD5] min-w-[96px]">
              <p className="text-[9px] font-mono uppercase tracking-wider text-[#1C1917]/55">Orders</p>
              <p className="font-mono text-lg font-bold text-[#1C1917] leading-tight">{monthOrders.length}</p>
            </div>
            <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 min-w-[96px]">
              <p className="text-[9px] font-mono uppercase tracking-wider text-emerald-800/70">Delivered</p>
              <p className="font-mono text-lg font-bold text-emerald-800 leading-tight">{deliveredCount}</p>
            </div>
            <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 min-w-[96px]">
              <p className="text-[9px] font-mono uppercase tracking-wider text-rose-800/70">Returned</p>
              <p className="font-mono text-lg font-bold text-rose-800 leading-tight">{returnedCount}</p>
            </div>
            <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 min-w-[96px]">
              <p className="text-[9px] font-mono uppercase tracking-wider text-amber-800/70">Pipeline</p>
              <p className="font-mono text-lg font-bold text-amber-800 leading-tight">{pipelineCount}</p>
            </div>
          </div>
        </div>

        {/* Legend */}
        <div className="flex flex-wrap items-center gap-4 text-[10px] font-mono text-[#1C1917]/60">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500" /> Delivered
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-rose-500" /> Returned
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#C7A97B]" /> In Pipeline
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm border border-[#C7A97B] bg-[#F9F6F0]" /> Today
          </span>
          <span className="ml-auto text-[#1C1917]/45">Click a day to filter orders below</span>
        </div>

        {/* Full-size calendar grid */}
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {WEEKDAYS_FULL.map((day) => (
            <div
              key={day}
              className="text-center text-[10px] font-mono uppercase tracking-wider text-[#1C1917]/55 py-1.5 hidden sm:block"
            >
              {day}
            </div>
          ))}
          {WEEKDAYS_SHORT.map((day) => (
            <div
              key={day}
              className="text-center text-[10px] font-mono uppercase tracking-wider text-[#1C1917]/55 py-1.5 sm:hidden"
            >
              {day}
            </div>
          ))}
          {cells.map((day, index) => {
            if (day === null) {
              return <div key={`blank-${index}`} className="min-h-[64px] sm:min-h-[88px] rounded-lg bg-[#F9F6F0]/40" />;
            }
            const key = `${monthKey}-${String(day).padStart(2, '0')}`;
            const dayOrders = dayGroups.get(key) || [];
            const delivered = dayOrders.filter((o) => o.status === 'DELIVERED').length;
            const returned = dayOrders.filter((o) => o.status === 'RETURNED').length;
            const pipeline = dayOrders.length - delivered - returned;
            const isToday = key === todayKey;
            const isSelected = key === selectedDay;
            const tintClass =
              returned > 0
                ? 'bg-rose-50/70 border-rose-200'
                : delivered > 0
                ? 'bg-emerald-50/50 border-emerald-200/80'
                : 'bg-white border-[#E6DFD5]';

            return (
              <button
                key={key}
                type="button"
                title={`${key}: ${dayOrders.length} orders · ${delivered} delivered · ${returned} returned`}
                onClick={() => setSelectedDay(isSelected ? null : key)}
                className={`min-h-[64px] sm:min-h-[88px] p-1.5 sm:p-2 rounded-lg border text-left flex flex-col justify-between transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-[#1C1917] border-[#1C1917] text-[#F9F6F0] shadow-sm'
                    : `${tintClass} text-[#1C1917] hover:border-[#C7A97B] ${
                        isToday ? 'ring-1 ring-[#C7A97B] border-[#C7A97B]' : ''
                      }`
                }`}
              >
                <span
                  className={`font-mono text-[11px] sm:text-xs font-semibold ${
                    isToday && !isSelected ? 'text-[#9A7B4F]' : ''
                  }`}
                >
                  {day}
                  {isToday && (
                    <span className="ml-1 text-[8px] uppercase tracking-wider font-bold hidden sm:inline">
                      Today
                    </span>
                  )}
                </span>
                {dayOrders.length > 0 && (
                  <div className="flex flex-wrap gap-1 justify-start">
                    {delivered > 0 && (
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] sm:text-[10px] font-mono font-bold ${
                          isSelected ? 'bg-emerald-500/20 text-emerald-200' : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                        {delivered}
                      </span>
                    )}
                    {returned > 0 && (
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] sm:text-[10px] font-mono font-bold ${
                          isSelected ? 'bg-rose-500/25 text-rose-200' : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                        {returned}
                      </span>
                    )}
                    {pipeline > 0 && (
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] sm:text-[10px] font-mono font-bold ${
                          isSelected ? 'bg-[#C7A97B]/25 text-[#E3CBA3]' : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-[#C7A97B]" />
                        {pipeline}
                      </span>
                    )}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Orders below calendar */}
      <div className="bg-white border border-[#E6DFD5] rounded-xl shadow-xs overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#E6DFD5] bg-[#F9F6F0]/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h3 className="font-serif text-lg text-[#1C1917]">{sectionLabel}</h3>
            <span className="px-2 py-0.5 rounded-full bg-[#1C1917] text-[#F9F6F0] text-[10px] font-mono font-bold">
              {visibleOrders.length} order{visibleOrders.length === 1 ? '' : 's'}
            </span>
          </div>
          {selectedDay && (
            <button
              type="button"
              onClick={() => setSelectedDay(null)}
              className="px-2.5 py-1 rounded border border-[#C7A97B]/70 text-[10px] font-mono uppercase tracking-wider text-[#1C1917] hover:bg-white flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3 h-3 text-[#9A7B4F]" />
              Full month
            </button>
          )}
        </div>

        {visibleOrders.length === 0 ? (
          <p className="py-10 text-center text-xs font-mono text-[#1C1917]/50">
            No orders{selectedDay ? ' on this day' : ' this month'}.
          </p>
        ) : (
          <div className="divide-y divide-[#E6DFD5]">
            {visibleOrders.map((order) => {
              const rowClass =
                'w-full px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-left hover:bg-[#F9F6F0] transition-colors cursor-pointer';
              const content = (
                <>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                    {!selectedDay && (
                      <span className="text-[10px] font-mono text-[#9A7B4F] bg-[#F9F6F0] border border-[#E6DFD5] px-1.5 py-0.5 rounded shrink-0">
                        {getOrderDateKey(order.createdAt, order.id)}
                      </span>
                    )}
                    <span className="font-mono text-xs font-bold text-[#1C1917]">{order.id}</span>
                    <span className="text-xs font-medium text-[#1C1917]">{order.customerName}</span>
                    {order.customerPhone && (
                      <span className="text-[10px] font-mono text-[#1C1917]/50">{order.customerPhone}</span>
                    )}
                    {order.items[0]?.title && (
                      <span className="text-[11px] text-[#1C1917]/55 truncate max-w-[200px]">
                        {order.items[0].title}
                        {order.items.length > 1 ? ` +${order.items.length - 1}` : ''}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    {order.fraudAnalysis && (
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase border ${
                          order.fraudAnalysis.riskLevel === 'HIGH_RISK'
                            ? 'bg-rose-100 text-rose-800 border-rose-300'
                            : order.fraudAnalysis.riskLevel === 'MEDIUM_RISK'
                            ? 'bg-amber-100 text-amber-800 border-amber-300'
                            : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        }`}
                      >
                        {order.fraudAnalysis.riskLevel === 'LOW_RISK' ? (
                          <ShieldCheck className="w-3 h-3" />
                        ) : (
                          <ShieldAlert className="w-3 h-3" />
                        )}
                        {order.fraudAnalysis.riskLevel === 'HIGH_RISK'
                          ? `Fake (${order.fraudAnalysis.riskScore})`
                          : order.fraudAnalysis.riskLevel === 'MEDIUM_RISK'
                          ? `Review (${order.fraudAnalysis.riskScore})`
                          : 'Safe'}
                      </span>
                    )}
                    <span className="font-mono text-xs font-semibold text-[#1C1917]">
                      {formatBdt(order.totalAmount)}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold uppercase ${
                        STATUS_BADGE[order.status] || STATUS_BADGE.PLACED
                      }`}
                    >
                      {order.status}
                    </span>
                  </div>
                </>
              );
              return onSelectOrder ? (
                <button key={order.id} type="button" onClick={() => onSelectOrder(order)} className={rowClass}>
                  {content}
                </button>
              ) : (
                <Link key={order.id} href="/orders" className={rowClass}>
                  {content}
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
