'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Search,
  X,
  PhoneCall,
  ShieldAlert,
  ShieldCheck,
  AlertCircle,
  Trash2,
} from 'lucide-react';
import { AdminOrder, OrderStatus } from '@/types/admin';
import { getDhakaTodayKey, getOrderDateKey } from '@/lib/order-date';
import { formatBdt } from '@/lib/formatters';

interface OrdersCalendarViewProps {
  /** Orders pre-filtered by the page's Channel filter only (never by List view's searchQuery). */
  orders: AdminOrder[];
  onSelectOrder: (order: AdminOrder) => void;
  onVerifyCod?: (order: AdminOrder) => void;
  onAdvanceStatus?: (order: AdminOrder, nextStatus: OrderStatus) => void | Promise<void>;
  onRequestDelete?: (order: AdminOrder) => void;
  getPreviousReturns?: (order: AdminOrder) => AdminOrder[];
}

const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const STATUS_BADGE_CLS: Record<OrderStatus, string> = {
  PLACED: 'bg-amber-100 text-amber-900 border border-amber-300',
  CONFIRMED: 'bg-blue-100 text-blue-900 border border-blue-300',
  PACKED: 'bg-indigo-100 text-indigo-900 border border-indigo-300',
  SHIPPED: 'bg-purple-100 text-purple-900 border border-purple-300',
  DELIVERED: 'bg-emerald-100 text-emerald-900 border border-emerald-300',
  RETURNED: 'bg-rose-100 text-rose-900 border border-rose-300',
  CANCELLED: 'bg-stone-200 text-stone-700 border border-stone-300',
};

/** Ordered left-to-right inside each day's thin bar: most fulfilled → least fulfilled. */
const STATUS_SEGMENTS: { status: OrderStatus; bar: string; dot: string; label: string }[] = [
  { status: 'DELIVERED', bar: 'bg-emerald-500', dot: 'bg-emerald-500', label: 'Delivered' },
  { status: 'SHIPPED', bar: 'bg-purple-500', dot: 'bg-purple-500', label: 'Shipped' },
  { status: 'PACKED', bar: 'bg-indigo-500', dot: 'bg-indigo-500', label: 'Packed' },
  { status: 'CONFIRMED', bar: 'bg-blue-400', dot: 'bg-blue-400', label: 'Confirmed' },
  { status: 'PLACED', bar: 'bg-amber-400', dot: 'bg-amber-400', label: 'Placed' },
  { status: 'RETURNED', bar: 'bg-rose-500', dot: 'bg-rose-500', label: 'Returned' },
  { status: 'CANCELLED', bar: 'bg-stone-300', dot: 'bg-stone-300', label: 'Cancelled' },
];

const FILTER_TABS: { value: 'ALL' | OrderStatus; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'PLACED', label: 'Placed' },
  { value: 'CONFIRMED', label: 'Confirmed' },
  { value: 'PACKED', label: 'Packed' },
  { value: 'SHIPPED', label: 'Shipped' },
  { value: 'DELIVERED', label: 'Delivered' },
  { value: 'RETURNED', label: 'Returned' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

const PIPELINE_STATUSES: OrderStatus[] = ['PLACED', 'CONFIRMED', 'PACKED', 'SHIPPED'];

const DHAKA_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Dhaka',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

const STORAGE_KEY = 'seyven_orders_calendar_view_v1';

interface CalendarViewState {
  year: number;
  month: number; // 0-indexed
  selectedDay: string; // 'YYYY-MM-DD'
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatOrderTime(value?: string): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return DHAKA_TIME_FORMATTER.format(d);
}

function formatDayHeading(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || !d) return key;
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(y, m - 1, d));
}

function formatCompactBdt(amount: number): string {
  const n = Number(amount || 0);
  if (n >= 100000) return `৳${(n / 1000).toFixed(0)}k`;
  if (n >= 1000) return `৳${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
  return `৳${n}`;
}

function sortNewestFirst(a: AdminOrder, b: AdminOrder): number {
  const ta = new Date(a.createdAt || 0).getTime();
  const tb = new Date(b.createdAt || 0).getTime();
  const safeA = Number.isNaN(ta) ? 0 : ta;
  const safeB = Number.isNaN(tb) ? 0 : tb;
  return safeB - safeA || b.id.localeCompare(a.id);
}

export function OrdersCalendarView({
  orders,
  onSelectOrder,
  onVerifyCod,
  onAdvanceStatus,
  onRequestDelete,
  getPreviousReturns,
}: OrdersCalendarViewProps) {
  const todayKey = getDhakaTodayKey();

  const [view, setView] = useState<CalendarViewState>(() => ({
    year: Number(todayKey.slice(0, 4)),
    month: Number(todayKey.slice(5, 7)) - 1,
    selectedDay: todayKey,
  }));
  const [storageRestored, setStorageRestored] = useState(false);

  const [statusFilter, setStatusFilter] = useState<'ALL' | OrderStatus>('ALL');
  const [query, setQuery] = useState('');
  const [showAllDay, setShowAllDay] = useState(false);

  // Restore last viewed month/day after hydration (avoids SSR mismatch)
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          typeof parsed?.year === 'number' &&
          typeof parsed?.month === 'number' &&
          parsed.month >= 0 &&
          parsed.month <= 11 &&
          typeof parsed?.selectedDay === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(parsed.selectedDay)
        ) {
          setView({ year: parsed.year, month: parsed.month, selectedDay: parsed.selectedDay });
        }
      }
    } catch {
      // ignore storage errors
    }
    setStorageRestored(true);
  }, []);

  useEffect(() => {
    if (!storageRestored) return;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(view));
    } catch {
      // ignore storage errors
    }
  }, [view, storageRestored]);

  useEffect(() => {
    setShowAllDay(false);
  }, [view.selectedDay, statusFilter, query]);

  const monthKey = `${view.year}-${pad2(view.month + 1)}`;
  const monthLabel = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
  }).format(new Date(view.year, view.month, 1));

  // Pre-index all orders by Dhaka date key once per orders update
  const allByDay = useMemo(() => {
    const map = new Map<string, AdminOrder[]>();
    for (const order of orders) {
      const key = getOrderDateKey(order.createdAt, order.id);
      if (!key) continue;
      const list = map.get(key);
      if (list) list.push(order);
      else map.set(key, [order]);
    }
    return map;
  }, [orders]);

  const matchesQuery = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (o: AdminOrder) => {
      if (!q) return true;
      return (
        o.id.toLowerCase().includes(q) ||
        (o.orderNumber && o.orderNumber.toLowerCase().includes(q)) ||
        o.customerName.toLowerCase().includes(q) ||
        (o.customerPhone || '').includes(query.trim()) ||
        Boolean(o.supplierName && o.supplierName.toLowerCase().includes(q)) ||
        Boolean(o.consignmentId && o.consignmentId.toLowerCase().includes(q))
      );
    };
  }, [query]);

  // Month orders after search only (for status pill counts — faceted counts)
  const monthSearchOrders = useMemo(() => {
    const result: AdminOrder[] = [];
    allByDay.forEach((list, key) => {
      if (!key.startsWith(monthKey)) return;
      for (const o of list) {
        if (matchesQuery(o)) result.push(o);
      }
    });
    return result;
  }, [allByDay, monthKey, matchesQuery]);

  // Month orders after search + status filter (drives KPIs + grid cells)
  const monthFilteredOrders = useMemo(() => {
    return statusFilter === 'ALL'
      ? monthSearchOrders
      : monthSearchOrders.filter((o) => o.status === statusFilter);
  }, [monthSearchOrders, statusFilter]);

  const filteredByDay = useMemo(() => {
    const map = new Map<string, AdminOrder[]>();
    for (const order of monthFilteredOrders) {
      const key = getOrderDateKey(order.createdAt, order.id);
      if (!key) continue;
      const list = map.get(key);
      if (list) list.push(order);
      else map.set(key, [order]);
    }
    map.forEach((list) => list.sort(sortNewestFirst));
    return map;
  }, [monthFilteredOrders]);

  const statusCounts = useMemo(() => {
    const counts: Record<OrderStatus, number> = {
      PLACED: 0,
      CONFIRMED: 0,
      PACKED: 0,
      SHIPPED: 0,
      DELIVERED: 0,
      RETURNED: 0,
      CANCELLED: 0,
    };
    for (const o of monthSearchOrders) counts[o.status] = (counts[o.status] || 0) + 1;
    return counts;
  }, [monthSearchOrders]);

  const kpis = useMemo(() => {
    let totalAmount = 0;
    let pipeline = 0;
    let delivered = 0;
    let returned = 0;
    for (const o of monthFilteredOrders) {
      totalAmount += Number(o.totalAmount || 0);
      if (PIPELINE_STATUSES.includes(o.status)) pipeline++;
      else if (o.status === 'DELIVERED') delivered++;
      else if (o.status === 'RETURNED') returned++;
    }
    const rtoPercent = returned + delivered > 0 ? Math.round((returned / (returned + delivered)) * 100) : 0;
    return { count: monthFilteredOrders.length, totalAmount, pipeline, delivered, returned, rtoPercent };
  }, [monthFilteredOrders]);

  // Always exactly 42 cells (6 rows x 7 cols) including trailing days
  const cells = useMemo(() => {
    const leading = new Date(view.year, view.month, 1).getDay();
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(view.year, view.month, 1 - leading + i);
      const y = d.getFullYear();
      const m = d.getMonth();
      const day = d.getDate();
      const key = `${y}-${pad2(m + 1)}-${pad2(day)}`;
      return {
        key,
        day,
        year: y,
        month: m,
        inCurrentMonth: y === view.year && m === view.month,
      };
    });
  }, [view.year, view.month]);

  const dayOrders = useMemo(() => filteredByDay.get(view.selectedDay) || [], [filteredByDay, view.selectedDay]);
  const visibleDayOrders = showAllDay ? dayOrders : dayOrders.slice(0, 10);
  const dayTotalAmount = useMemo(
    () => dayOrders.reduce((sum, o) => sum + Number(o.totalAmount || 0), 0),
    [dayOrders],
  );
  const dayDeliveredCount = useMemo(
    () => dayOrders.filter((o) => o.status === 'DELIVERED').length,
    [dayOrders],
  );

  const hasActiveFilters = statusFilter !== 'ALL' || query.trim().length > 0;
  const isCurrentMonth = monthKey === todayKey.slice(0, 7);

  const shiftMonth = (delta: number) => {
    setView((prev) => {
      const d = new Date(prev.year, prev.month + delta, 1);
      const y = d.getFullYear();
      const m = d.getMonth();
      const nextMonthKey = `${y}-${pad2(m + 1)}`;
      return {
        year: y,
        month: m,
        selectedDay: nextMonthKey === todayKey.slice(0, 7) ? todayKey : `${nextMonthKey}-01`,
      };
    });
  };

  const goToday = () => {
    const key = getDhakaTodayKey();
    setView({
      year: Number(key.slice(0, 4)),
      month: Number(key.slice(5, 7)) - 1,
      selectedDay: key,
    });
  };

  const handleCellClick = (cell: { key: string; year: number; month: number; inCurrentMonth: boolean }) => {
    if (cell.inCurrentMonth) {
      setView((prev) => ({ ...prev, selectedDay: cell.key }));
    } else {
      setView({ year: cell.year, month: cell.month, selectedDay: cell.key });
    }
  };

  const resetFilters = () => {
    setStatusFilter('ALL');
    setQuery('');
  };

  const renderRiskAndCod = (o: AdminOrder, compact = false) => {
    const isHigh = o.fraudAnalysis?.riskLevel === 'HIGH_RISK' || o.codVerification === 'FLAGGED';
    const isMed = !isHigh && o.fraudAnalysis?.riskLevel === 'MEDIUM_RISK';
    return (
      <div className="space-y-1.5">
        {(o.fraudAnalysis || o.codVerification === 'FLAGGED') && (
          <div>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                isHigh
                  ? 'bg-rose-100 text-rose-800 border border-rose-300'
                  : isMed
                  ? 'bg-amber-100 text-amber-800 border border-amber-300'
                  : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
              }`}
            >
              {isHigh ? (
                <>
                  <ShieldAlert className="w-3 h-3 text-rose-600 shrink-0" />
                  <span>Fake{o.fraudAnalysis ? ` (${o.fraudAnalysis.riskScore})` : ''}</span>
                </>
              ) : isMed ? (
                <>
                  <AlertCircle className="w-3 h-3 text-amber-600 shrink-0" />
                  <span>Review{o.fraudAnalysis ? ` (${o.fraudAnalysis.riskScore})` : ''}</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-3 h-3 text-emerald-600 shrink-0" />
                  <span>Safe</span>
                </>
              )}
            </span>
          </div>
        )}
        <div>
          {o.codVerification === 'PENDING' ? (
            <button
              type="button"
              onClick={() => (onVerifyCod ? onVerifyCod(o) : onSelectOrder(o))}
              className={`${
                compact ? 'min-h-[40px] px-3 py-1.5 text-[11px] border' : 'px-2 py-0.5 text-[10px]'
              } bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-200 font-mono rounded inline-flex items-center gap-1 transition-colors cursor-pointer`}
            >
              <PhoneCall className="w-3 h-3 text-amber-600" />
              <span>Verify Call</span>
            </button>
          ) : (
            <span className="text-[10px] font-mono text-emerald-800 font-bold block">{o.codVerification}</span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* 1. Month KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="p-3.5 sm:p-4 bg-white border border-[#E6DFD5] rounded-lg shadow-xs">
          <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#1C1917]/60">
            <span>Month Orders</span>
            <span className="w-1.5 h-1.5 rounded-full bg-[#1C1917]" />
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-sans font-semibold text-[#1C1917] tabular-nums tracking-tight">
            {kpis.count}
          </div>
          <div className="mt-1 text-[11px] font-mono text-[#1C1917]/55 tabular-nums">{formatBdt(kpis.totalAmount)}</div>
        </div>

        <div className="p-3.5 sm:p-4 bg-white border border-[#E6DFD5] rounded-lg shadow-xs">
          <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#1C1917]/60">
            <span>In Pipeline</span>
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-sans font-semibold text-[#1C1917] tabular-nums tracking-tight">
            {kpis.pipeline}
          </div>
          <div className="mt-1 text-[11px] font-mono text-[#1C1917]/55">Placed → Shipped</div>
        </div>

        <div className="p-3.5 sm:p-4 bg-white border border-[#E6DFD5] rounded-lg shadow-xs">
          <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#1C1917]/60">
            <span>Delivered</span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-sans font-semibold text-emerald-700 tabular-nums tracking-tight">
            {kpis.delivered}
          </div>
          <div className="mt-1 text-[11px] font-mono text-[#1C1917]/55">Successfully settled</div>
        </div>

        <div className="p-3.5 sm:p-4 bg-white border border-[#E6DFD5] rounded-lg shadow-xs">
          <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[#1C1917]/60">
            <span>Returned</span>
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-sans font-semibold text-rose-700 tabular-nums tracking-tight">
            {kpis.returned}
          </div>
          <div className="mt-1 text-[11px] font-mono text-[#1C1917]/55">{kpis.rtoPercent}% return rate</div>
        </div>
      </div>

      {/* 2. Unified Calendar Sheet */}
      <div className="bg-white border border-[#E6DFD5] rounded-xl shadow-xs overflow-hidden">
        {/* Month navigation header */}
        <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E6DFD5]">
          <div>
            <span className="block text-[10px] font-mono uppercase tracking-[0.2em] text-[#C7A97B] font-semibold">
              Monthly Order Calendar
            </span>
            <h2 className="font-serif text-xl sm:text-2xl text-[#1C1917] font-medium mt-0.5">{monthLabel}</h2>
          </div>

          <div className="flex items-center gap-1.5 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
              className="w-9 h-9 flex items-center justify-center rounded-lg border border-[#E6DFD5] bg-white text-[#1C1917] hover:bg-[#F9F6F0] transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={goToday}
              className={`h-9 px-3.5 rounded-lg border text-[11px] font-mono uppercase tracking-wider transition-colors cursor-pointer ${
                isCurrentMonth && view.selectedDay === todayKey
                  ? 'border-[#C7A97B] bg-[#F9F6F0] text-[#1C1917] font-semibold'
                  : 'border-[#E6DFD5] bg-white text-[#1C1917] hover:bg-[#F9F6F0]'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
              className="w-9 h-9 flex items-center justify-center rounded-lg border border-[#E6DFD5] bg-white text-[#1C1917] hover:bg-[#F9F6F0] transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Calendar's own toolbar — isolated from List view's filter/search */}
        <div className="p-3 sm:px-5 sm:py-3 bg-[#F9F6F0]/50 border-b border-[#E6DFD5] flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 overflow-x-auto flex-nowrap pb-1 lg:pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {FILTER_TABS.map((tab) => {
              const active = statusFilter === tab.value;
              const count = tab.value === 'ALL' ? monthSearchOrders.length : statusCounts[tab.value as OrderStatus];
              return (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setStatusFilter(tab.value)}
                  className={`shrink-0 min-h-[32px] px-3 py-1 rounded-full whitespace-nowrap text-[11px] font-mono transition-colors flex items-center gap-1.5 cursor-pointer ${
                    active
                      ? 'bg-[#1C1917] text-[#F9F6F0] font-semibold shadow-xs'
                      : 'bg-white border border-[#E6DFD5] text-[#1C1917]/70 hover:text-[#1C1917]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 rounded-full text-[10px] tabular-nums ${
                      active ? 'bg-[#C7A97B] text-[#141211] font-bold' : 'bg-[#F9F6F0] text-[#1C1917]/70'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative w-full sm:w-60 lg:w-64">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#1C1917]/40 pointer-events-none" />
              <input
                type="text"
                placeholder="Search ID, name, phone..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full h-9 pl-8 pr-8 bg-white border border-[#E6DFD5] text-xs font-mono text-[#1C1917] rounded-lg focus:border-[#C7A97B] focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-[#1C1917]/40 hover:text-[#1C1917] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="h-9 px-2.5 rounded-lg border border-[#E6DFD5] bg-white hover:bg-[#F9F6F0] text-[11px] font-mono text-[#1C1917]/80 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                title="Reset status and search filters"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {/* Color legend */}
        <div className="px-4 sm:px-5 py-2.5 flex items-center gap-3 overflow-x-auto flex-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden border-b border-[#E6DFD5] bg-white">
          {STATUS_SEGMENTS.map((s) => (
            <span
              key={s.status}
              className="shrink-0 inline-flex items-center gap-1.5 text-[10px] font-mono text-[#1C1917]/60 uppercase tracking-wider"
            >
              <span className={`w-2 h-2 rounded-full ${s.dot}`} />
              {s.label}
            </span>
          ))}
        </div>

        {/* Unified 7-column ledger grid (7 header cells + 42 day cells = perfect alignment) */}
        <div className="grid grid-cols-7 gap-px bg-[#E6DFD5]">
          {WEEKDAYS_SHORT.map((day) => (
            <div
              key={day}
              className="bg-[#F9F6F0] py-2.5 text-center text-[9px] sm:text-[10px] font-mono uppercase tracking-wider text-[#1C1917]/55 font-semibold"
            >
              {day}
            </div>
          ))}

          {cells.map((cell) => {
            const cellOrders = filteredByDay.get(cell.key) || [];
            const count = cellOrders.length;
            const totalAmount = cellOrders.reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);
            const isToday = cell.key === todayKey;
            const isSelected = cell.key === view.selectedDay;
            const hasRisk = cellOrders.some(
              (o) =>
                o.codVerification === 'FLAGGED' ||
                o.fraudAnalysis?.riskLevel === 'HIGH_RISK',
            );

            const breakdownText = STATUS_SEGMENTS.map((s) => {
              const n = cellOrders.filter((o) => o.status === s.status).length;
              return n > 0 ? `${s.label}: ${n}` : null;
            })
              .filter(Boolean)
              .join(' · ');

            const tooltip = cell.inCurrentMonth
              ? `${cell.key}: ${count} order${count === 1 ? '' : 's'}${count > 0 ? ` (${formatBdt(totalAmount)})` : ''}${breakdownText ? `\n${breakdownText}` : ''}`
              : `${cell.key} — click to jump to month`;

            return (
              <button
                key={cell.key}
                type="button"
                onClick={() => handleCellClick(cell)}
                title={tooltip}
                aria-pressed={isSelected}
                className={`relative text-left p-1.5 sm:p-2.5 min-h-[64px] sm:min-h-[92px] lg:min-h-[108px] flex flex-col justify-between transition-colors cursor-pointer focus:outline-none focus-visible:z-20 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#C7A97B] ${
                  !cell.inCurrentMonth
                    ? 'bg-[#FAF8F4] hover:bg-[#F5F1E8]'
                    : isSelected
                    ? 'bg-[#F9F6F0] z-10 shadow-[inset_0_0_0_2px_#1C1917]'
                    : 'bg-white hover:bg-[#F9F6F0]/70'
                }`}
              >
                {/* Date number + risk dot */}
                <div className="flex items-center justify-between gap-0.5">
                  <span
                    className={`font-mono text-xs sm:text-sm font-semibold tabular-nums ${
                      isToday
                        ? 'inline-flex items-center justify-center min-w-[22px] h-[22px] -m-0.5 rounded-full bg-[#1C1917] text-[#C7A97B]'
                        : !cell.inCurrentMonth
                        ? 'text-[#1C1917]/25'
                        : 'text-[#1C1917]'
                    }`}
                  >
                    {cell.day}
                  </span>
                  {hasRisk && count > 0 && (
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" title="High-risk / flagged order on this day" />
                  )}
                </div>

                {/* Mobile count slot (fixed height so rows align) */}
                <div className="sm:hidden h-3 flex items-center">
                  {count > 0 && cell.inCurrentMonth && (
                    <span className="text-[10px] font-mono font-bold text-[#1C1917]/75 leading-none tabular-nums">
                      {count}
                    </span>
                  )}
                </div>

                {/* Tablet/Desktop summary slots (fixed heights so rows align) */}
                <div className="hidden sm:block space-y-0.5">
                  <div className="h-4 flex items-center">
                    {count > 0 && cell.inCurrentMonth && (
                      <span className="text-[11px] font-medium text-[#1C1917]/80 leading-none tabular-nums truncate">
                        {count} {count === 1 ? 'order' : 'orders'}
                      </span>
                    )}
                  </div>
                  <div className="h-3.5 flex items-center">
                    {count > 0 && cell.inCurrentMonth && (
                      <span className="text-[10px] font-mono text-[#1C1917]/50 tabular-nums leading-none truncate">
                        {formatCompactBdt(totalAmount)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Thin multi-color status bar — never tinted, never text chips */}
                <div className="mt-1 h-1 sm:h-1.5 w-full rounded-full bg-[#E6DFD5]/50 flex overflow-hidden">
                  {cell.inCurrentMonth &&
                    count > 0 &&
                    STATUS_SEGMENTS.map((s) => {
                      const segCount = cellOrders.filter((o) => o.status === s.status).length;
                      if (segCount === 0) return null;
                      return (
                        <span
                          key={s.status}
                          className={`h-full ${s.bar}`}
                          style={{ width: `${(segCount / count) * 100}%`, minWidth: '2px' }}
                        />
                      );
                    })}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Selected Day Orders — styled in List View's language, independent code */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-1">
          <div>
            <span className="block text-[10px] font-mono uppercase tracking-[0.2em] text-[#C7A97B] font-semibold">
              Selected Date
            </span>
            <h3 className="font-serif text-lg sm:text-xl text-[#1C1917] font-medium">
              {formatDayHeading(view.selectedDay)}
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="px-2.5 py-1 rounded-md bg-white border border-[#E6DFD5] text-[#1C1917]">
              Orders <strong className="ml-1 tabular-nums">{dayOrders.length}</strong>
            </span>
            <span className="px-2.5 py-1 rounded-md bg-white border border-[#E6DFD5] text-[#1C1917] tabular-nums">
              {formatBdt(dayTotalAmount)}
            </span>
            <span className="px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800">
              Delivered <strong className="ml-1 tabular-nums">{dayDeliveredCount}</strong>
            </span>
          </div>
        </div>

        {dayOrders.length === 0 ? (
          <div className="bg-white border border-dashed border-[#E6DFD5] rounded-lg py-12 px-4 text-center space-y-3 shadow-xs">
            <div className="mx-auto w-10 h-10 rounded-full bg-[#F9F6F0] border border-[#E6DFD5] flex items-center justify-center">
              <CalendarDays className="w-4 h-4 text-[#C7A97B]" />
            </div>
            <div>
              <p className="text-sm font-medium text-[#1C1917]">No orders on this date</p>
              <p className="text-xs text-[#1C1917]/55 mt-1">
                {hasActiveFilters
                  ? 'Your current status or search filter is hiding orders for this day.'
                  : 'Select another day from the calendar above to inspect its orders.'}
              </p>
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1C1917] text-[#C7A97B] text-[11px] font-mono uppercase tracking-wider cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Clear Filters</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="block lg:hidden space-y-3">
              {visibleDayOrders.map((o) => {
                const prevReturns = getPreviousReturns ? getPreviousReturns(o) : [];
                return (
                  <div key={o.id} className="p-4 bg-white border border-[#E6DFD5] rounded-lg space-y-3 shadow-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="font-mono font-bold text-[#1C1917] text-sm break-all">{o.id}</span>
                        {o.fulfillmentChannel === 'RESELLER' && (
                          <span className="px-1.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 rounded text-[9px] font-mono font-bold uppercase">
                            RESELLER
                          </span>
                        )}
                        {prevReturns.length > 0 && (
                          <span className="px-1.5 py-0.5 bg-rose-100 text-rose-800 border border-rose-300 rounded text-[9px] font-mono font-bold uppercase">
                            PREV RETURN ({prevReturns.length}x)
                          </span>
                        )}
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${STATUS_BADGE_CLS[o.status] || ''}`}
                      >
                        {o.status}
                      </span>
                    </div>

                    <div>
                      <div className="font-medium text-[#1C1917] text-xs break-words">{o.customerName}</div>
                      <div className="text-[11px] text-[#1C1917]/60 truncate">{o.shippingAddress}</div>
                      <a
                        href={`tel:${o.customerPhone}`}
                        className="mt-1 inline-flex items-center gap-1 text-[#C7A97B] font-mono font-semibold text-xs py-1"
                      >
                        <PhoneCall className="w-3.5 h-3.5" />
                        <span>Call {o.customerPhone}</span>
                      </a>
                    </div>

                    <div className="text-[11px] text-[#1C1917]/70 truncate">
                      {o.items[0]?.title}
                      {o.items.length > 1 ? ` +${o.items.length - 1} more` : ''}
                    </div>

                    <div className="flex items-center justify-between text-xs pt-2 border-t border-[#E6DFD5] font-mono">
                      <span className="text-[#1C1917]/60">{o.paymentMethod} · {o.items.length} items</span>
                      <span className="font-bold text-[#1C1917] tabular-nums">{formatBdt(o.totalAmount)}</span>
                    </div>

                    <div className="pt-1">{renderRiskAndCod(o, true)}</div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      {o.status === 'PLACED' && onAdvanceStatus && (
                        <button
                          type="button"
                          onClick={() => onAdvanceStatus(o, 'CONFIRMED')}
                          className="flex-1 min-w-[110px] min-h-[40px] px-3 py-1.5 bg-[#1C1917] text-[#F9F6F0] text-[11px] font-mono rounded flex items-center justify-center cursor-pointer"
                        >
                          Confirm Order
                        </button>
                      )}
                      {o.status === 'CONFIRMED' && onAdvanceStatus && (
                        <button
                          type="button"
                          onClick={() => onAdvanceStatus(o, 'PACKED')}
                          className="flex-1 min-w-[110px] min-h-[40px] px-3 py-1.5 bg-[#1C1917] text-[#F9F6F0] text-[11px] font-mono rounded flex items-center justify-center cursor-pointer"
                        >
                          Pack & Box
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onSelectOrder(o)}
                        className="flex-1 min-w-[110px] min-h-[40px] px-3 py-1.5 bg-[#F9F6F0] border border-[#E6DFD5] text-[#1C1917] text-[11px] font-mono rounded flex items-center justify-center cursor-pointer"
                      >
                        Inspect
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop table — mirrors List View's 8-column layout & hierarchy */}
            <div className="hidden lg:block overflow-x-auto border border-[#E6DFD5] rounded-lg bg-white shadow-xs">
              <table className="w-full text-left text-xs text-[#1C1917]">
                <thead className="bg-[#F9F6F0] text-[#1C1917]/70 uppercase font-mono text-[10px] tracking-wider border-b border-[#E6DFD5]">
                  <tr>
                    <th className="p-3.5">Order ID</th>
                    <th className="p-3.5">Customer & Phone</th>
                    <th className="p-3.5">Items Summary</th>
                    <th className="p-3.5">Total (BDT)</th>
                    <th className="p-3.5">Payment</th>
                    <th className="p-3.5">Pipeline Stage</th>
                    <th className="p-3.5">Risk & COD</th>
                    <th className="p-3.5 text-right">Fulfillment Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6DFD5]">
                  {visibleDayOrders.map((o) => {
                    const prevReturns = getPreviousReturns ? getPreviousReturns(o) : [];
                    return (
                      <tr key={o.id} className="hover:bg-[#F9F6F0]/60 transition-colors align-top">
                        <td className="p-3.5 font-mono font-semibold text-[#1C1917]">
                          <button
                            type="button"
                            onClick={() => onSelectOrder(o)}
                            className="hover:text-[#C7A97B] text-left block cursor-pointer"
                          >
                            {o.id}
                          </button>
                          {formatOrderTime(o.createdAt) && (
                            <span className="block text-[10px] font-mono font-normal text-[#1C1917]/45 mt-0.5">
                              {formatOrderTime(o.createdAt)}
                            </span>
                          )}
                          <div className="flex flex-wrap gap-1 mt-1">
                            {o.fulfillmentChannel === 'RESELLER' && (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-amber-100 text-amber-900 border border-amber-300 font-bold">
                                RESELLER
                              </span>
                            )}
                            {o.replacementOrderId && (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-amber-100 text-amber-900 border border-amber-300 font-bold">
                                REPLACED
                              </span>
                            )}
                            {(o.isReplacement || o.id.endsWith('-REP')) && (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold">
                                REPLACEMENT
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-3.5">
                          <div className="font-medium text-[#1C1917]">{o.customerName}</div>
                          <div className="flex items-center gap-2">
                            <a href={`tel:${o.customerPhone}`} className="text-[10px] text-[#C7A97B] font-mono hover:underline">
                              {o.customerPhone}
                            </a>
                            <Link
                              href={`/dispatch/steadfast?phone=${o.customerPhone}`}
                              className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 font-semibold"
                            >
                              Risk
                            </Link>
                          </div>
                          {prevReturns.length > 0 && (
                            <span className="inline-block mt-1 px-1.5 py-0.5 bg-rose-100 text-rose-800 border border-rose-300 rounded text-[9px] font-mono font-bold uppercase">
                              Prev Return ({prevReturns.length}x)
                            </span>
                          )}
                        </td>
                        <td className="p-3.5">
                          <div className="truncate max-w-xs">{o.items[0]?.title}</div>
                          <span className="text-[10px] text-[#1C1917]/50 font-mono">
                            {o.items.length > 1 ? `+${o.items.length - 1} more items` : o.items[0]?.variant}
                          </span>
                        </td>
                        <td className="p-3.5 font-mono font-semibold tabular-nums whitespace-nowrap">
                          {formatBdt(o.totalAmount)}
                        </td>
                        <td className="p-3.5 font-mono">{o.paymentMethod}</td>
                        <td className="p-3.5">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase whitespace-nowrap ${STATUS_BADGE_CLS[o.status] || ''}`}
                          >
                            {o.status}
                          </span>
                        </td>
                        <td className="p-3.5">{renderRiskAndCod(o)}</td>
                        <td className="p-3.5">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {o.status === 'PLACED' && onAdvanceStatus && (
                              <button
                                type="button"
                                onClick={() => onAdvanceStatus(o, 'CONFIRMED')}
                                className="px-2.5 py-1 bg-[#1C1917] hover:bg-[#2A2623] text-[#F9F6F0] text-[10px] font-mono uppercase rounded transition-colors cursor-pointer"
                              >
                                Confirm Order
                              </button>
                            )}
                            {o.status === 'CONFIRMED' && onAdvanceStatus && (
                              <button
                                type="button"
                                onClick={() => onAdvanceStatus(o, 'PACKED')}
                                className="px-2.5 py-1 bg-[#1C1917] hover:bg-[#2A2623] text-[#F9F6F0] text-[10px] font-mono uppercase rounded transition-colors cursor-pointer"
                              >
                                Pack & Box
                              </button>
                            )}
                            {o.status === 'PACKED' && (
                              <Link
                                href="/dispatch"
                                className="px-2.5 py-1 bg-[#C7A97B] hover:bg-[#D4B98D] text-[#141211] text-[10px] font-mono font-bold uppercase rounded transition-colors"
                              >
                                Dispatch
                              </Link>
                            )}
                            <button
                              type="button"
                              onClick={() => onSelectOrder(o)}
                              className="px-2.5 py-1 bg-[#F9F6F0] hover:bg-[#E6DFD5] border border-[#E6DFD5] text-[#1C1917] text-[10px] font-mono rounded cursor-pointer"
                            >
                              Inspect
                            </button>
                            {onRequestDelete && (
                              <button
                                type="button"
                                title="Delete Order"
                                onClick={() => onRequestDelete(o)}
                                className="p-1 text-stone-400 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 rounded transition-colors inline-flex items-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {dayOrders.length > 10 && (
                <div className="px-4 py-3 bg-[#F9F6F0]/60 border-t border-[#E6DFD5] flex items-center justify-between text-xs font-mono">
                  <span className="text-[#1C1917]/60">
                    Showing {visibleDayOrders.length} of {dayOrders.length} orders
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAllDay((prev) => !prev)}
                    className="px-3 py-1.5 rounded bg-white border border-[#E6DFD5] hover:border-[#C7A97B] text-[#1C1917] font-semibold cursor-pointer"
                  >
                    {showAllDay ? 'Show Less' : `Show All (${dayOrders.length})`}
                  </button>
                </div>
              )}
            </div>

            {/* Mobile load-more */}
            {dayOrders.length > 10 && (
              <div className="lg:hidden pt-1 text-center">
                <button
                  type="button"
                  onClick={() => setShowAllDay((prev) => !prev)}
                  className="w-full py-2.5 rounded-lg bg-white border border-[#E6DFD5] text-xs font-mono text-[#1C1917] font-semibold cursor-pointer"
                >
                  {showAllDay ? 'Show Less' : `Show All (${dayOrders.length})`}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
