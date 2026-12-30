'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  RefreshCw,
  ShoppingBag,
  PhoneCall,
  PackageCheck,
  Truck,
  CheckCircle2,
  Clock,
  ChevronRight,
  RotateCcw,
  Wallet,
} from 'lucide-react';
import { useAdmin } from '@/context/admin-context';
import { formatBdt } from '@/lib/formatters';
import { AdminOrder, OrderStatus } from '@/types/admin';

type QueueTab = 'action' | 'transit' | 'recent';

const STATUS_LABELS: Record<OrderStatus, string> = {
  PLACED: 'Placed',
  CONFIRMED: 'Confirmed',
  PACKED: 'Packed',
  SHIPPED: 'Shipped',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  RETURNED: 'Returned',
};

const STATUS_STYLES: Record<OrderStatus, string> = {
  PLACED: 'bg-amber-50 text-amber-800 border-amber-200',
  CONFIRMED: 'bg-sky-50 text-sky-800 border-sky-200',
  PACKED: 'bg-violet-50 text-violet-800 border-violet-200',
  SHIPPED: 'bg-[#FBF7F1] text-[#8C6D3B] border-[#E8DCCB]',
  DELIVERED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  CANCELLED: 'bg-stone-100 text-stone-600 border-stone-200',
  RETURNED: 'bg-rose-50 text-rose-800 border-rose-200',
};

const PIPELINE_STEPS: { key: OrderStatus; label: string; bar: string }[] = [
  { key: 'PLACED', label: 'Placed', bar: 'bg-amber-400' },
  { key: 'CONFIRMED', label: 'Confirmed', bar: 'bg-sky-400' },
  { key: 'PACKED', label: 'Packed', bar: 'bg-violet-400' },
  { key: 'SHIPPED', label: 'Shipped', bar: 'bg-[#C7A97B]' },
  { key: 'DELIVERED', label: 'Delivered', bar: 'bg-emerald-500' },
];

function getDhakaDateKey(iso?: string) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}

function formatDhakaDate(iso?: string) {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Dhaka',
  });
}

function formatDhakaTime(iso?: string) {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Dhaka',
  });
}

function nextActionFor(order: AdminOrder): { label: string; href: string } {
  switch (order.status) {
    case 'PLACED':
      return { label: 'Review Order', href: '/orders' };
    case 'CONFIRMED':
      return { label: 'Open Warehouse', href: '/warehouse' };
    case 'PACKED':
      return { label: 'Dispatch', href: '/dispatch' };
    case 'SHIPPED':
      return { label: 'Track Dispatch', href: '/dispatch' };
    case 'RETURNED':
      return { label: 'View Return', href: '/returns' };
    default:
      return { label: 'View Details', href: '/orders' };
  }
}

function paymentLabel(method: AdminOrder['paymentMethod']) {
  if (method === 'COD') return 'Cash on Delivery';
  return method;
}

export default function AdminOverviewPage() {
  const { orders, staffUser, refreshOrders, isSyncingOrders } = useAdmin();
  const [queueTab, setQueueTab] = useState<QueueTab>('action');
  const [isRefreshing, setIsRefreshing] = useState(false);

  const todayKey = getDhakaDateKey();

  const metrics = useMemo(() => {
    const placed = orders.filter((o) => o.status === 'PLACED');
    const confirmed = orders.filter((o) => o.status === 'CONFIRMED');
    const packed = orders.filter((o) => o.status === 'PACKED');
    const shipped = orders.filter((o) => o.status === 'SHIPPED');
    const delivered = orders.filter((o) => o.status === 'DELIVERED');
    const cancelled = orders.filter((o) => o.status === 'CANCELLED');
    const returned = orders.filter((o) => o.status === 'RETURNED');

    const codPending = orders.filter(
      (o) => o.paymentMethod === 'COD' && o.codVerification === 'PENDING' && o.status === 'PLACED',
    );

    const deliveredRevenue = delivered
      .filter((o) => o.fulfillmentChannel !== 'RESELLER')
      .reduce((sum, o) => sum + (Number(o.totalAmount) || 0), 0);

    const todayOrders = orders.filter((o) => getDhakaDateKey(o.createdAt) === todayKey);
    const todayRevenue = todayOrders
      .filter((o) => o.status !== 'CANCELLED')
      .reduce((sum, o) => sum + (Number(o.totalAmount) || 0), 0);

    const returnsAwaitingReceipt = returned.filter(
      (o) => !o.returnReceiptStatus || o.returnReceiptStatus === 'NOT_RECEIVED',
    );

    const actionCount = placed.length + confirmed.length + packed.length;

    return {
      placed,
      confirmed,
      packed,
      shipped,
      delivered,
      cancelled,
      returned,
      codPending,
      deliveredRevenue,
      todayOrders,
      todayRevenue,
      returnsAwaitingReceipt,
      actionCount,
    };
  }, [orders, todayKey]);

  const queueOrders = useMemo(() => {
    const sorted = [...orders].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    if (queueTab === 'action') {
      return sorted.filter((o) => ['PLACED', 'CONFIRMED', 'PACKED'].includes(o.status));
    }
    if (queueTab === 'transit') {
      return sorted.filter((o) => o.status === 'SHIPPED');
    }
    return sorted;
  }, [orders, queueTab]);

  const visibleQueue = queueOrders.slice(0, 8);
  const firstName = staffUser?.name?.split(' ')[0] || 'Administrator';

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await refreshOrders();
    } finally {
      setIsRefreshing(false);
    }
  };

  const kpis = [
    {
      label: 'Awaiting COD Verification',
      value: metrics.codPending.length,
      note: 'Placed orders requiring a confirmation call',
      href: '/orders',
      icon: PhoneCall,
      iconTone: 'text-amber-600 bg-amber-50 border-amber-100',
      valueTone: 'text-[#1C1917]',
    },
    {
      label: 'Ready for Packing',
      value: metrics.confirmed.length,
      note: 'Confirmed orders waiting in warehouse flow',
      href: '/warehouse',
      icon: PackageCheck,
      iconTone: 'text-sky-700 bg-sky-50 border-sky-100',
      valueTone: 'text-[#1C1917]',
    },
    {
      label: 'In Transit',
      value: metrics.shipped.length,
      note: 'Parcels currently with courier partners',
      href: '/dispatch',
      icon: Truck,
      iconTone: 'text-[#8C6D3B] bg-[#FBF7F1] border-[#EDE3D4]',
      valueTone: 'text-[#1C1917]',
    },
    {
      label: 'Delivered Revenue',
      value: formatBdt(metrics.deliveredRevenue),
      note: `${metrics.delivered.length} delivered orders · excluding reseller channel`,
      href: '/orders',
      icon: CheckCircle2,
      iconTone: 'text-emerald-700 bg-emerald-50 border-emerald-100',
      valueTone: 'text-[#1C1917]',
      isCurrency: true,
    },
  ];

  const attentionItems = [
    {
      label: 'COD calls pending',
      count: metrics.codPending.length,
      detail: 'Verify before fulfillment',
      href: '/orders',
      tone: metrics.codPending.length > 0 ? 'text-amber-700' : 'text-[#1C1917]/35',
      dot: metrics.codPending.length > 0 ? 'bg-amber-500' : 'bg-[#D8D0C4]',
    },
    {
      label: 'Confirmed, awaiting pack',
      count: metrics.confirmed.length,
      detail: 'Ready for warehouse desk',
      href: '/warehouse',
      tone: metrics.confirmed.length > 0 ? 'text-sky-700' : 'text-[#1C1917]/35',
      dot: metrics.confirmed.length > 0 ? 'bg-sky-500' : 'bg-[#D8D0C4]',
    },
    {
      label: 'Packed, awaiting dispatch',
      count: metrics.packed.length,
      detail: 'Assign courier & handover',
      href: '/dispatch',
      tone: metrics.packed.length > 0 ? 'text-violet-700' : 'text-[#1C1917]/35',
      dot: metrics.packed.length > 0 ? 'bg-violet-500' : 'bg-[#D8D0C4]',
    },
    {
      label: 'Returns awaiting receipt',
      count: metrics.returnsAwaitingReceipt.length,
      detail: 'Receive and reconcile RTO parcels',
      href: '/returns',
      tone: metrics.returnsAwaitingReceipt.length > 0 ? 'text-rose-700' : 'text-[#1C1917]/35',
      dot: metrics.returnsAwaitingReceipt.length > 0 ? 'bg-rose-500' : 'bg-[#D8D0C4]',
    },
  ];

  const pipelineMax = Math.max(...PIPELINE_STEPS.map((step) => {
    const countMap: Record<string, number> = {
      PLACED: metrics.placed.length,
      CONFIRMED: metrics.confirmed.length,
      PACKED: metrics.packed.length,
      SHIPPED: metrics.shipped.length,
      DELIVERED: metrics.delivered.length,
    };
    return countMap[step.key] || 0;
  }), 1);

  const queueTabs: { key: QueueTab; label: string; count: number }[] = [
    { key: 'action', label: 'Needs Action', count: metrics.actionCount },
    { key: 'transit', label: 'In Transit', count: metrics.shipped.length },
    { key: 'recent', label: 'Recent', count: orders.length },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col gap-5 border-b border-[#E6DFD5] pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-2">
          <div className="flex items-center gap-3">
            <p className="text-[10px] font-mono uppercase tracking-[0.28em] text-[#C7A97B]">
              Operations Overview
            </p>
            <span className="hidden h-px w-8 bg-[#DCCFB9] sm:inline-block" />
            <span className="inline-flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.18em] text-[#1C1917]/45">
              <span className={`h-1.5 w-1.5 rounded-full ${isSyncingOrders || isRefreshing ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'}`} />
              {isSyncingOrders || isRefreshing ? 'Syncing' : 'Synced'}
            </span>
          </div>

          <div>
            <h1 className="font-serif text-3xl font-light tracking-wide text-[#1C1917] sm:text-4xl">
              Welcome back, <span className="font-normal">{firstName}</span>
            </h1>
            <p className="mt-2 text-sm font-light text-[#1C1917]/55">
              {formatDhakaDate()}
              <span className="mx-2 text-[#C7A97B]">·</span>
              <span className="font-mono text-[12px] text-[#1C1917]/65">
                {metrics.todayOrders.length} order{metrics.todayOrders.length === 1 ? '' : 's'} today
              </span>
              <span className="mx-2 text-[#C7A97B]">·</span>
              <span className="font-mono text-[12px] text-[#1C1917]/65">
                {formatBdt(metrics.todayRevenue)} today
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isSyncingOrders || isRefreshing}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#E6DFD5] bg-white px-4 py-2.5 text-xs font-mono uppercase tracking-wider text-[#1C1917] transition-colors hover:border-[#C7A97B] hover:bg-[#FCFAF7] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 text-[#C7A97B] ${(isSyncingOrders || isRefreshing) ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <Link
            href="/orders"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1C1917] px-5 py-2.5 text-xs font-mono uppercase tracking-wider text-[#F9F6F0] shadow-sm transition-colors hover:bg-[#2A2623]"
          >
            <ShoppingBag className="h-4 w-4 text-[#C7A97B]" />
            <span>Open Orders</span>
          </Link>
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Link
              key={kpi.label}
              href={kpi.href}
              className="group relative flex min-h-[156px] flex-col justify-between rounded-xl border border-[#E6DFD5] bg-white p-5 shadow-[0_1px_2px_rgba(28,25,23,0.04)] transition-all hover:-translate-y-0.5 hover:border-[#C7A97B]/60 hover:shadow-[0_8px_24px_rgba(28,25,23,0.06)]"
            >
              <div className="flex items-start justify-between gap-4">
                <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-[#1C1917]/55">
                  {kpi.label}
                </p>
                <span className={`inline-flex h-9 w-9 items-center justify-center rounded-full border ${kpi.iconTone}`}>
                  <Icon className="h-4 w-4" />
                </span>
              </div>

              <div className="mt-5">
                <div className={`font-sans font-semibold tracking-tight tabular-nums ${kpi.isCurrency ? 'text-2xl sm:text-[28px]' : 'text-3xl sm:text-4xl'} ${kpi.valueTone}`}>
                  {kpi.value}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-[#1C1917]/55">
                  {kpi.note}
                </p>
              </div>

              <ArrowUpRight className="absolute bottom-4 right-4 h-4 w-4 text-[#1C1917]/20 transition-colors group-hover:text-[#C7A97B]" />
            </Link>
          );
        })}
      </div>

      {/* Main grid: Attention + Pipeline */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Attention */}
        <section className="xl:col-span-5 rounded-xl border border-[#E6DFD5] bg-white p-5 sm:p-6 shadow-[0_1px_2px_rgba(28,25,23,0.04)]">
          <div className="flex items-start justify-between gap-4 border-b border-[#EFE8DD] pb-4">
            <div>
              <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-[#C7A97B]">Priority</p>
              <h2 className="mt-2 font-serif text-2xl font-light tracking-wide text-[#1C1917]">
                Needs attention
              </h2>
              <p className="mt-1 text-sm font-light text-[#1C1917]/55">
                The few things that keep fulfillment moving.
              </p>
            </div>
            <div className="rounded-full border border-[#EAE2D6] bg-[#FBF8F3] px-3 py-1 text-[10px] font-mono uppercase tracking-wider text-[#1C1917]/55">
              {metrics.actionCount} active
            </div>
          </div>

          <div className="mt-4 divide-y divide-[#EFE8DD]">
            {attentionItems.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                className="group flex items-center gap-4 py-4 transition-colors hover:bg-[#FCFAF7] -mx-2 px-2 rounded-lg"
              >
                <span className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${item.dot}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-medium text-[#1C1917]">{item.label}</p>
                    <span className={`font-mono text-lg font-semibold tabular-nums ${item.tone}`}>
                      {item.count}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#1C1917]/50">{item.detail}</p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#1C1917]/20 transition-transform group-hover:translate-x-0.5 group-hover:text-[#C7A97B]" />
              </Link>
            ))}
          </div>

          <div className="mt-4 rounded-lg border border-[#EFE8DD] bg-[#FBF8F3] px-4 py-3">
            <div className="flex items-center gap-2 text-[11px] text-[#1C1917]/65">
              <Wallet className="h-3.5 w-3.5 text-[#C7A97B]" />
              <span>
                COD pending value:
                <span className="ml-1 font-mono font-semibold text-[#1C1917]">
                  {formatBdt(metrics.codPending.reduce((s, o) => s + (Number(o.totalAmount) || 0), 0))}
                </span>
              </span>
            </div>
          </div>
        </section>

        {/* Pipeline */}
        <section className="xl:col-span-7 rounded-xl border border-[#E6DFD5] bg-white p-5 sm:p-6 shadow-[0_1px_2px_rgba(28,25,23,0.04)]">
          <div className="flex items-start justify-between gap-4 border-b border-[#EFE8DD] pb-4">
            <div>
              <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-[#C7A97B]">Pipeline</p>
              <h2 className="mt-2 font-serif text-2xl font-light tracking-wide text-[#1C1917]">
                Fulfillment flow
              </h2>
              <p className="mt-1 text-sm font-light text-[#1C1917]/55">
                Where current orders sit across the delivery journey.
              </p>
            </div>
            <Link
              href="/orders"
              className="inline-flex items-center gap-1 text-[11px] font-mono uppercase tracking-wider text-[#8C6D3B] hover:text-[#1C1917] transition-colors"
            >
              <span>All orders</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="mt-6 space-y-4">
            {PIPELINE_STEPS.map((step) => {
              const countMap: Record<string, number> = {
                PLACED: metrics.placed.length,
                CONFIRMED: metrics.confirmed.length,
                PACKED: metrics.packed.length,
                SHIPPED: metrics.shipped.length,
                DELIVERED: metrics.delivered.length,
              };
              const count = countMap[step.key] || 0;
              const width = Math.max((count / pipelineMax) * 100, count > 0 ? 6 : 0);

              return (
                <div key={step.key} className="grid grid-cols-[96px_1fr_52px] items-center gap-3 sm:grid-cols-[120px_1fr_64px]">
                  <div className="flex items-center gap-2">
                    <span className={`h-2 w-2 rounded-full ${step.bar}`} />
                    <span className="text-[11px] font-mono uppercase tracking-wider text-[#1C1917]/65">
                      {step.label}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#F3EEE7] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${step.bar} transition-all duration-500`}
                      style={{ width: `${width}%` }}
                    />
                  </div>
                  <div className="text-right font-mono text-sm font-semibold tabular-nums text-[#1C1917]">
                    {count}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[#EFE8DD] pt-5 sm:grid-cols-4">
            <div className="rounded-lg bg-[#FBF8F3] px-3 py-3">
              <p className="text-[9px] font-mono uppercase tracking-[0.16em] text-[#1C1917]/45">Placed</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#1C1917]">{metrics.placed.length}</p>
            </div>
            <div className="rounded-lg bg-[#FBF8F3] px-3 py-3">
              <p className="text-[9px] font-mono uppercase tracking-[0.16em] text-[#1C1917]/45">Packed</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#1C1917]">{metrics.packed.length}</p>
            </div>
            <div className="rounded-lg bg-[#FBF8F3] px-3 py-3">
              <p className="text-[9px] font-mono uppercase tracking-[0.16em] text-[#1C1917]/45">Returned</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#1C1917]">{metrics.returned.length}</p>
            </div>
            <div className="rounded-lg bg-[#FBF8F3] px-3 py-3">
              <p className="text-[9px] font-mono uppercase tracking-[0.16em] text-[#1C1917]/45">Cancelled</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#1C1917]">{metrics.cancelled.length}</p>
            </div>
          </div>
        </section>
      </div>

      {/* Action Queue */}
      <section className="rounded-xl border border-[#E6DFD5] bg-white p-5 sm:p-6 shadow-[0_1px_2px_rgba(28,25,23,0.04)]">
        <div className="flex flex-col gap-4 border-b border-[#EFE8DD] pb-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-[#C7A97B]">Queue</p>
            <h2 className="mt-2 font-serif text-2xl font-light tracking-wide text-[#1C1917]">
              Action queue
            </h2>
            <p className="mt-1 text-sm font-light text-[#1C1917]/55">
              Prioritised orders that need the next human step.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-[#E6DFD5] bg-[#FBF8F3] p-1">
              {queueTabs.map((tab) => {
                const active = queueTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setQueueTab(tab.key)}
                    className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-[11px] font-mono uppercase tracking-wider transition-colors ${
                      active
                        ? 'bg-white text-[#1C1917] shadow-sm border border-[#E6DFD5]'
                        : 'text-[#1C1917]/55 hover:text-[#1C1917]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className={`tabular-nums ${active ? 'text-[#8C6D3B]' : 'text-[#1C1917]/40'}`}>
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <Link
              href="/orders"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-mono uppercase tracking-wider text-[#8C6D3B] hover:bg-[#FBF8F3] hover:text-[#1C1917] transition-colors"
            >
              <span>View all</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Mobile queue cards */}
        <div className="mt-4 space-y-3 lg:hidden">
          {visibleQueue.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#E6DFD5] bg-[#FBF8F3] px-5 py-10 text-center">
              <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-white border border-[#EAE2D6]">
                <CheckCircle2 className="h-5 w-5 text-[#C7A97B]" />
              </div>
              <p className="font-serif text-lg text-[#1C1917]">All clear</p>
              <p className="mt-1 text-sm text-[#1C1917]/55">
                {queueTab === 'action'
                  ? 'No orders need action right now.'
                  : queueTab === 'transit'
                    ? 'No parcels are currently in transit.'
                    : 'No orders found.'}
              </p>
            </div>
          ) : (
            visibleQueue.map((o) => {
              const action = nextActionFor(o);
              return (
                <div key={o.id} className="rounded-lg border border-[#EAE2D6] bg-[#FCFAF7] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-semibold text-[#1C1917]">{o.id}</p>
                      <p className="mt-0.5 text-[11px] text-[#1C1917]/45">
                        {formatDhakaDate(o.createdAt)} · {formatDhakaTime(o.createdAt)}
                      </p>
                    </div>
                    <span className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-[10px] font-mono font-semibold uppercase tracking-wider ${STATUS_STYLES[o.status]}`}>
                      {STATUS_LABELS[o.status]}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                    <div className="min-w-0">
                      <p className="text-[10px] font-mono uppercase tracking-wider text-[#1C1917]/40">Customer</p>
                      <p className="mt-1 truncate font-medium text-[#1C1917]">{o.customerName}</p>
                      <a href={`tel:${o.customerPhone}`} className="mt-0.5 block truncate font-mono text-[11px] text-[#8C6D3B] hover:underline">
                        {o.customerPhone}
                      </a>
                    </div>
                    <div className="min-w-0 text-right">
                      <p className="text-[10px] font-mono uppercase tracking-wider text-[#1C1917]/40">Total</p>
                      <p className="mt-1 font-mono font-semibold text-[#1C1917]">{formatBdt(o.totalAmount)}</p>
                      <p className="mt-0.5 text-[11px] text-[#1C1917]/50">{paymentLabel(o.paymentMethod)}</p>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-3 border-t border-[#EAE2D6] pt-3">
                    <p className="truncate text-[11px] text-[#1C1917]/55">
                      {o.items?.[0]?.title || 'Order items'}
                      {o.items?.length > 1 ? <span className="text-[#1C1917]/40"> +{o.items.length - 1} more</span> : null}
                    </p>
                    <Link
                      href={action.href}
                      className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-md border border-[#E6DFD5] bg-white px-3 py-1.5 text-[10px] font-mono uppercase tracking-wider text-[#1C1917] hover:border-[#C7A97B] transition-colors"
                    >
                      <span>{action.label}</span>
                      <ChevronRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop queue table */}
        <div className="mt-4 hidden overflow-x-auto lg:block">
          <table className="w-full min-w-[920px] text-left">
            <thead>
              <tr className="border-b border-[#E6DFD5] text-[10px] font-mono uppercase tracking-[0.16em] text-[#1C1917]/45">
                <th className="px-3 py-3 font-medium">Order</th>
                <th className="px-3 py-3 font-medium">Customer</th>
                <th className="px-3 py-3 font-medium">Items</th>
                <th className="px-3 py-3 font-medium">Payment</th>
                <th className="px-3 py-3 font-medium">Total</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="px-3 py-3 font-medium text-right">Next Step</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE8DD]">
              {visibleQueue.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-14">
                    <div className="mx-auto max-w-sm text-center">
                      <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#FBF8F3] border border-[#EAE2D6]">
                        <CheckCircle2 className="h-5 w-5 text-[#C7A97B]" />
                      </div>
                      <p className="font-serif text-xl text-[#1C1917]">All clear</p>
                      <p className="mt-1 text-sm text-[#1C1917]/55">
                        {queueTab === 'action'
                          ? 'No orders need action right now.'
                          : queueTab === 'transit'
                            ? 'No parcels are currently in transit.'
                            : 'No orders found.'}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                visibleQueue.map((o) => {
                  const action = nextActionFor(o);
                  return (
                    <tr key={o.id} className="hover:bg-[#FCFAF7] transition-colors">
                      <td className="px-3 py-4 align-top">
                        <p className="font-mono text-sm font-semibold text-[#1C1917]">{o.id}</p>
                        <p className="mt-1 text-[11px] text-[#1C1917]/45">{formatDhakaTime(o.createdAt)}</p>
                      </td>
                      <td className="px-3 py-4 align-top">
                        <p className="text-sm font-medium text-[#1C1917]">{o.customerName}</p>
                        <a href={`tel:${o.customerPhone}`} className="mt-1 inline-block font-mono text-[11px] text-[#8C6D3B] hover:underline">
                          {o.customerPhone}
                        </a>
                      </td>
                      <td className="px-3 py-4 align-top">
                        <p className="max-w-[260px] truncate text-sm text-[#1C1917]/80">
                          {o.items?.[0]?.title || 'Order items'}
                        </p>
                        <p className="mt-1 text-[11px] text-[#1C1917]/45">
                          {o.items?.length || 0} item{o.items?.length === 1 ? '' : 's'}
                          {o.district ? ` · ${o.district}` : ''}
                        </p>
                      </td>
                      <td className="px-3 py-4 align-top">
                        <p className="text-sm text-[#1C1917]/80">{paymentLabel(o.paymentMethod)}</p>
                        {o.paymentMethod === 'COD' && (
                          <p className={`mt-1 text-[11px] font-mono ${o.codVerification === 'VERIFIED' ? 'text-emerald-700' : o.codVerification === 'PENDING' ? 'text-amber-700' : 'text-[#1C1917]/45'}`}>
                            {o.codVerification || 'PENDING'}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-4 align-top">
                        <p className="font-mono text-sm font-semibold tabular-nums text-[#1C1917]">
                          {formatBdt(o.totalAmount)}
                        </p>
                      </td>
                      <td className="px-3 py-4 align-top">
                        <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-mono font-semibold uppercase tracking-wider ${STATUS_STYLES[o.status]}`}>
                          {STATUS_LABELS[o.status]}
                        </span>
                      </td>
                      <td className="px-3 py-4 align-top text-right">
                        <Link
                          href={action.href}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#E6DFD5] bg-[#FBF8F3] px-3 py-1.5 text-[10px] font-mono uppercase tracking-wider text-[#1C1917] hover:border-[#C7A97B] hover:bg-white transition-colors"
                        >
                          <span>{action.label}</span>
                          <ChevronRight className="h-3 w-3" />
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Footer meta */}
        <div className="mt-5 flex flex-col gap-2 border-t border-[#EFE8DD] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] text-[#1C1917]/45">
            Showing <span className="font-mono text-[#1C1917]/65">{visibleQueue.length}</span> of{' '}
            <span className="font-mono text-[#1C1917]/65">{queueOrders.length}</span> orders in this view.
          </p>
          <div className="flex items-center gap-4 text-[11px] text-[#1C1917]/45">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-[#C7A97B]" />
              <span>Times shown in BST</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <RotateCcw className="h-3.5 w-3.5 text-[#C7A97B]" />
              <span>{orders.length} total orders in system</span>
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
