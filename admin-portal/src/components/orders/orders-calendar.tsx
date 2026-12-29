'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { AdminOrder, OrderStatus } from '@/types/admin';
import { formatBdt } from '@/lib/formatters';
import { getDhakaTodayKey, getOrderDateKey } from '@/lib/order-date';

interface OrdersCalendarProps {
  orders: AdminOrder[];
  onSelectOrder?: (order: AdminOrder) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const STATUS_BADGE: Record<OrderStatus, string> = {
  PLACED: 'bg-stone-100 text-stone-700 border-stone-200',
  CONFIRMED: 'bg-amber-50 text-amber-800 border-amber-200',
  PACKED: 'bg-orange-50 text-orange-800 border-orange-200',
  SHIPPED: 'bg-sky-50 text-sky-800 border-sky-200',
  DELIVERED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  RETURNED: 'bg-rose-50 text-rose-800 border-rose-200',
  CANCELLED: 'bg-stone-100 text-stone-500 border-stone-200',
};

function statusDotClass(status: OrderStatus): string {
  if (status === 'DELIVERED') return 'bg-emerald-500';
  if (status === 'RETURNED' || status === 'CANCELLED') return 'bg-rose-500';
  return 'bg-[#C7A97B]';
}

export function OrdersCalendar({ orders, onSelectOrder }: OrdersCalendarProps) {
  const todayKey = getDhakaTodayKey();
  const [viewYear, setViewYear] = useState(() => Number(todayKey.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(() => Number(todayKey.slice(5, 7)) - 1);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const monthKey = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
  const monthLabel = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
  }).format(new Date(viewYear, viewMonth, 1));

  const { monthOrders, dayGroups, deliveredCount, returnedCount, otherCount } = useMemo(() => {
    const groups = new Map<string, AdminOrder[]>();
    let delivered = 0;
    let returned = 0;
    let other = 0;

    for (const order of orders) {
      const key = getOrderDateKey(order.createdAt, order.id);
      if (!key || !key.startsWith(monthKey)) continue;
      const list = groups.get(key) || [];
      list.push(order);
      groups.set(key, list);
      if (order.status === 'DELIVERED') delivered++;
      else if (order.status === 'RETURNED') returned++;
      else other++;
    }

    return {
      monthOrders: orders.filter((o) => {
        const key = getOrderDateKey(o.createdAt, o.id);
        return !!key && key.startsWith(monthKey);
      }),
      dayGroups: groups,
      deliveredCount: delivered,
      returnedCount: returned,
      otherCount: other,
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

  const visibleOrders = selectedDay
    ? dayGroups.get(selectedDay) || []
    : monthOrders;
  const listTitle = selectedDay
    ? `${selectedDay} · ${visibleOrders.length} order${visibleOrders.length === 1 ? '' : 's'}`
    : `${monthLabel} · ${visibleOrders.length} order${visibleOrders.length === 1 ? '' : 's'}`;

  return (
    <div className="space-y-5">
      {/* Month Switcher */}
      <div className="p-4 sm:p-5 bg-white border border-[#E6DFD5] rounded-lg shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
              className="w-9 h-9 flex items-center justify-center rounded border border-[#E6DFD5] text-[#1C1917] hover:bg-[#F9F6F0] cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <h2 className="font-serif text-xl sm:text-2xl text-[#1C1917] min-w-[170px] text-center">
              {monthLabel}
            </h2>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
              className="w-9 h-9 flex items-center justify-center rounded border border-[#E6DFD5] text-[#1C1917] hover:bg-[#F9F6F0] cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={goToday}
            className="min-h-[36px] px-3 py-1.5 border border-[#C7A97B]/60 text-[#1C1917] hover:bg-[#F9F6F0] rounded text-[11px] font-mono uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#C7A97B]" />
            Today
          </button>
        </div>

        {/* Month Summary */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {[
            { label: 'Total Orders', value: monthOrders.length, accent: 'text-[#1C1917]' },
            { label: 'Delivered', value: deliveredCount, accent: 'text-emerald-700' },
            { label: 'Returned', value: returnedCount, accent: 'text-rose-700' },
            { label: 'In Pipeline', value: otherCount, accent: 'text-[#9A7B4F]' },
          ].map((stat) => (
            <div key={stat.label} className="p-3 bg-[#F9F6F0] border border-[#E6DFD5] rounded">
              <div className="text-[9px] uppercase font-mono tracking-[0.15em] text-[#1C1917]/50">
                {stat.label}
              </div>
              <div className={`font-serif text-2xl mt-1 ${stat.accent}`}>{stat.value}</div>
            </div>
          ))}
        </div>

        {/* Calendar Grid */}
        <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
          {WEEKDAYS.map((day) => (
            <div
              key={day}
              className="text-center text-[9px] sm:text-[10px] font-mono uppercase tracking-wider text-[#1C1917]/50 py-1.5"
            >
              {day}
            </div>
          ))}
          {cells.map((day, index) => {
            if (day === null) return <div key={`blank-${index}`} className="min-h-[52px] sm:min-h-[70px]" />;
            const key = `${monthKey}-${String(day).padStart(2, '0')}`;
            const dayOrders = dayGroups.get(key) || [];
            const isToday = key === todayKey;
            const isSelected = key === selectedDay;
            const dots = dayOrders.slice(0, 3);

            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedDay(isSelected ? null : key)}
                className={`min-h-[52px] sm:min-h-[70px] p-1.5 sm:p-2 rounded border text-left flex flex-col justify-between transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#1C1917] border-[#1C1917] text-[#F9F6F0]'
                    : isToday
                    ? 'bg-[#F9F6F0] border-[#C7A97B] text-[#1C1917]'
                    : 'bg-white border-[#E6DFD5] text-[#1C1917] hover:border-[#C7A97B]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-[11px] sm:text-xs font-semibold">{day}</span>
                  {dayOrders.length > 0 && (
                    <span
                      className={`text-[9px] font-mono px-1 rounded ${
                        isSelected ? 'bg-[#C7A97B] text-[#141211]' : 'bg-[#1C1917]/10 text-[#1C1917]'
                      }`}
                    >
                      {dayOrders.length}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  {dots.map((o) => (
                    <span key={o.id} className={`w-1.5 h-1.5 rounded-full ${statusDotClass(o.status)}`} />
                  ))}
                  {dayOrders.length > 3 && (
                    <span className={`text-[9px] font-mono ${isSelected ? 'text-[#F9F6F0]/70' : 'text-[#1C1917]/50'}`}>
                      +{dayOrders.length - 3}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Month / Day Order List */}
      <div className="p-4 sm:p-5 bg-white border border-[#E6DFD5] rounded-lg shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2 border-b border-[#E6DFD5] pb-3">
          <h3 className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#1C1917] font-semibold">
            {listTitle}
          </h3>
          {selectedDay && (
            <button
              type="button"
              onClick={() => setSelectedDay(null)}
              className="text-[10px] font-mono uppercase tracking-wider text-[#9A7B4F] hover:text-[#1C1917] cursor-pointer"
            >
              Show full month
            </button>
          )}
        </div>

        {visibleOrders.length === 0 ? (
          <p className="text-xs text-[#1C1917]/50 font-mono py-6 text-center">
            No orders here.
          </p>
        ) : (
          <div className="divide-y divide-[#E6DFD5]">
            {visibleOrders.map((order) => {
              const rowClass =
                'w-full py-3 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-[#F9F6F0] px-1 rounded transition-colors cursor-pointer';
              const content = (
                <>
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="font-mono text-xs font-bold text-[#1C1917]">{order.id}</span>
                    <span className="text-xs text-[#1C1917]/70">{order.customerName}</span>
                    {!selectedDay && (
                      <span className="font-mono text-[10px] text-[#1C1917]/45">
                        {getOrderDateKey(order.createdAt, order.id)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-xs text-[#1C1917]">{formatBdt(order.totalAmount)}</span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[9px] font-mono font-bold uppercase tracking-wider ${
                        STATUS_BADGE[order.status] || STATUS_BADGE.PLACED
                      }`}
                    >
                      {order.status}
                    </span>
                  </div>
                </>
              );
              return onSelectOrder ? (
                <button
                  key={order.id}
                  type="button"
                  onClick={() => onSelectOrder(order)}
                  className={rowClass}
                >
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
