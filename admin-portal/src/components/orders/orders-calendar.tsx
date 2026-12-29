'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { AdminOrder, OrderStatus } from '@/types/admin';
import { getDhakaTodayKey, getOrderDateKey } from '@/lib/order-date';

interface OrdersCalendarProps {
  orders: AdminOrder[];
  onSelectOrder?: (order: AdminOrder) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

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

  const { dayGroups, deliveredCount, returnedCount } = useMemo(() => {
    const groups = new Map<string, AdminOrder[]>();
    let delivered = 0;
    let returned = 0;

    for (const order of orders) {
      const key = getOrderDateKey(order.createdAt, order.id);
      if (!key || !key.startsWith(monthKey)) continue;
      const list = groups.get(key) || [];
      list.push(order);
      groups.set(key, list);
      if (order.status === 'DELIVERED') delivered++;
      else if (order.status === 'RETURNED') returned++;
    }

    return { dayGroups: groups, deliveredCount: delivered, returnedCount: returned };
  }, [orders, monthKey]);

  const monthOrderCount = useMemo(
    () =>
      orders.filter((o) => {
        const key = getOrderDateKey(o.createdAt, o.id);
        return !!key && key.startsWith(monthKey);
      }).length,
    [orders, monthKey],
  );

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

  return (
    <div className="p-4 bg-white border border-[#E6DFD5] rounded-lg shadow-xs space-y-3">
      {/* Month switcher + at-a-glance counts */}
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
            Orders <strong className="ml-1">{monthOrderCount}</strong>
          </span>
          <span className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-800">
            Delivered <strong className="ml-1">{deliveredCount}</strong>
          </span>
          <span className="px-2 py-1 rounded bg-rose-50 border border-rose-200 text-rose-800">
            Returned <strong className="ml-1">{returnedCount}</strong>
          </span>
        </div>
      </div>

      {/* Compact calendar grid */}
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAYS.map((day) => (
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

      {/* Only show orders when a day is clicked — keeps the dashboard compact */}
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
