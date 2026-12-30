'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
  Truck,
  CheckCircle2,
  ExternalLink,
  Package,
  MapPin,
  ArrowLeft,
  Send,
  Building2,
  RefreshCw,
  Search,
  X,
  Copy,
  Check,
  Phone,
  PackageCheck,
  Wallet,
  AlertCircle,
} from 'lucide-react';
import { useAdmin } from '@/context/admin-context';
import { AdminOrder } from '@/types/admin';
import { formatBdt } from '@/lib/formatters';

type PathaoOrderRecord = AdminOrder & {
  courierBookingId?: string;
  trackingCode?: string;
};

function getTrackingId(order: AdminOrder): string {
  const rec = order as PathaoOrderRecord;
  return order.consignmentId || rec.courierBookingId || rec.trackingCode || '';
}

function isPathaoOrder(order: AdminOrder): boolean {
  const provider = (order.courierProvider || '').toUpperCase();
  if (provider === 'PATHAO') return true;
  if (provider === 'STEADFAST') return false;
  const courier = (order.courier || '').toLowerCase();
  if (courier.includes('pathao')) return true;
  if (courier.includes('steadfast')) return false;
  // Legacy fallback before courierProvider backfill: Pathao consignment IDs start with D (e.g. DS..., DA..., DB...)
  const trackingId = getTrackingId(order).toUpperCase();
  return /^D[A-Z0-9]{6,}$/.test(trackingId);
}

export default function PathaoOperationsDeskPage() {
  const { orders, updateOrderStatus, syncPathaoOrders, checkPathaoHealth } = useAdmin();

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [apiStatus, setApiStatus] = useState<'checking' | 'connected' | 'disconnected'>('checking');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [markingDeliveredId, setMarkingDeliveredId] = useState<string | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    checkPathaoHealth().then((res) => {
      if (active) {
        setApiStatus(res.connected ? 'connected' : 'disconnected');
      }
    });
    return () => {
      active = false;
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Filter orders strictly assigned to Pathao (includes BOOKED + SHIPPED active consignments)
  const pathaoInTransit = useMemo(
    () =>
      orders.filter(
        (o) =>
          ((o.status as string) === 'BOOKED' || o.status === 'SHIPPED') &&
          isPathaoOrder(o)
      ),
    [orders]
  );

  const pathaoDelivered = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status === 'DELIVERED' &&
          isPathaoOrder(o)
      ),
    [orders]
  );

  const pathaoInTransitCod = useMemo(
    () => pathaoInTransit.reduce((sum, o) => sum + (o.totalAmount || 0), 0),
    [pathaoInTransit]
  );

  const filteredInTransit = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return pathaoInTransit;
    return pathaoInTransit.filter((o) => {
      const trackingId = getTrackingId(o).toLowerCase();
      return (
        o.id.toLowerCase().includes(query) ||
        (o.orderNumber || '').toLowerCase().includes(query) ||
        trackingId.includes(query) ||
        o.customerName.toLowerCase().includes(query) ||
        o.customerPhone.toLowerCase().includes(query) ||
        (o.shippingAddress || '').toLowerCase().includes(query)
      );
    });
  }, [pathaoInTransit, searchQuery]);

  const filteredCodTotal = useMemo(
    () => filteredInTransit.reduce((sum, o) => sum + (o.totalAmount || 0), 0),
    [filteredInTransit]
  );

  const pipelineTotal = pathaoInTransit.length + pathaoDelivered.length;
  const inTransitPercent =
    pipelineTotal > 0 ? (pathaoInTransit.length / pipelineTotal) * 100 : 0;
  const deliveredPercent =
    pipelineTotal > 0 ? (pathaoDelivered.length / pipelineTotal) * 100 : 0;

  const showToast = (msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 4000);
  };

  const closeToast = () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage(null);
  };

  const handleMarkDelivered = async (order: AdminOrder) => {
    if (markingDeliveredId) return;
    if (order.status !== 'SHIPPED') {
      showToast(`⚠️ Order ${order.id} must be SHIPPED before marking DELIVERED (current: ${order.status}).`);
      return;
    }
    setMarkingDeliveredId(order.id);
    try {
      const res = await updateOrderStatus(
        order.id,
        'DELIVERED',
        'Delivered by Pathao Courier (COD settlement pending).'
      );
      if (res.success) {
        showToast(`Order ${order.id} marked as DELIVERED (COD settlement pending).`);
      } else {
        showToast(`⚠️ ${res.message || `Could not mark order ${order.id} as delivered.`}`);
      }
    } catch (err) {
      showToast(`⚠️ ${err instanceof Error ? err.message : 'Failed to update order status. Please try again.'}`);
    } finally {
      setMarkingDeliveredId(null);
    }
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      const [health, syncRes] = await Promise.all([
        checkPathaoHealth(),
        syncPathaoOrders(),
      ]);
      setApiStatus(health.connected ? 'connected' : 'disconnected');
      if (syncRes.success) {
        showToast(
          `Pathao synced: ${syncRes.scanned ?? 0} checked, ${syncRes.updatedCount ?? 0} updated, ${syncRes.settledCount ?? 0} COD settled.`
        );
      } else {
        showToast(`⚠️ ${syncRes.message || 'Pathao sync failed'}`);
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleCopyTracking = async (trackingId: string) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(trackingId);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = trackingId;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedId(trackingId);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedId(null), 2000);
      showToast(`Consignment ID ${trackingId} copied.`);
    } catch {
      showToast('Could not copy automatically. Please copy manually.');
    }
  };

  return (
    <div className="space-y-6 sm:space-y-7">
      {/* Toast Notification */}
      {toastMessage && (
        <div
          role={toastMessage.startsWith('⚠️') ? 'alert' : 'status'}
          className={`pathao-toast-enter fixed bottom-5 right-5 left-5 sm:left-auto sm:w-auto sm:max-w-md z-50 rounded-2xl bg-[#1C1917] text-[#F9F6F0] border shadow-2xl shadow-black/20 px-4 py-3.5 flex items-center gap-3 ${
            toastMessage.startsWith('⚠️') ? 'border-rose-400/50' : 'border-[#C7A97B]/30'
          }`}
        >
          <span
            className={`w-7 h-7 rounded-full border flex items-center justify-center shrink-0 ${
              toastMessage.startsWith('⚠️')
                ? 'bg-rose-500/15 border-rose-400/30'
                : 'bg-[#C7A97B]/15 border-[#C7A97B]/30'
            }`}
          >
            {toastMessage.startsWith('⚠️') ? (
              <AlertCircle className="w-4 h-4 text-rose-300" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#C7A97B]" />
            )}
          </span>
          <span className="text-xs font-medium leading-relaxed flex-1 select-text">
            {toastMessage}
          </span>
          <button
            type="button"
            onClick={closeToast}
            aria-label="Dismiss notification"
            className="w-6 h-6 rounded-full flex items-center justify-center text-[#F9F6F0]/50 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <style>{`
        @keyframes pathaoToastIn {
          from { opacity: 0; transform: translateY(12px) scale(0.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        .pathao-toast-enter {
          animation: pathaoToastIn 0.28s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
      `}</style>

      {/* 1. Hero Header Banner */}
      <section className="relative overflow-hidden rounded-2xl bg-white border border-[#E6DFD5] shadow-[0_1px_3px_rgba(28,25,23,0.03)] p-5 sm:p-7">
        <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-rose-800 via-rose-500/50 to-transparent pointer-events-none" />

        <div className="mb-5">
          <Link
            href="/dispatch"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E6DFD5] bg-[#FAF8F4] hover:bg-rose-50/70 hover:border-rose-200 px-3 py-1 text-[11px] font-mono text-[#1C1917]/65 hover:text-rose-800 transition-colors"
          >
            <ArrowLeft className="w-3 h-3" />
            <span>Smart Dispatch</span>
          </Link>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br from-rose-700 to-rose-950 text-white flex items-center justify-center shadow-md shadow-rose-900/15 ring-1 ring-rose-900/20 shrink-0">
              <Send className="w-5 h-5 sm:w-6 sm:h-6 stroke-[1.75]" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-rose-700 font-semibold mb-1.5">
                Hermes Logistics · Operations Desk
              </p>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-serif text-2xl sm:text-3xl text-[#1C1917] tracking-wide font-normal">
                  Pathao Hermes Express
                </h1>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-rose-800 ring-1 ring-rose-200/80 select-none">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
                  Primary Carrier
                </span>
              </div>
              <p className="text-xs sm:text-sm text-[#1C1917]/55 mt-1.5 leading-relaxed">
                Live Hermes Aladdin API integration, store profile and in-transit delivery tracking.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full lg:w-auto shrink-0 select-none">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing}
              className="h-10 px-4 rounded-xl border border-[#E6DFD5] bg-[#FCFBF9] hover:bg-white hover:border-[#C7A97B]/70 text-[#1C1917] text-xs font-mono font-medium flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-rose-600' : 'text-[#1C1917]/60'}`}
              />
              <span>{isRefreshing ? 'Syncing...' : 'Sync API'}</span>
            </button>
            <a
              href="https://merchant.pathao.com/courier/dashboard"
              target="_blank"
              rel="noopener noreferrer"
              className="h-10 px-4 rounded-xl bg-rose-900 hover:bg-rose-950 text-white text-xs font-mono font-semibold flex items-center justify-center gap-2 shadow-sm shadow-rose-900/20 transition-all"
            >
              <span>Open Pathao Portal</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </section>

      {/* 2. Summary KPI Cards */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
        {/* Card 1: In-Transit COD (Dark Luxury Hero) */}
        <div className="relative overflow-hidden rounded-2xl bg-[#1C1917] border border-[#2C2825] p-6 shadow-lg shadow-[#1C1917]/10 flex flex-col justify-between min-h-[172px]">
          <div className="absolute -top-14 -right-14 w-44 h-44 rounded-full bg-[#C7A97B]/10 blur-2xl pointer-events-none" />

          <div className="relative flex items-start justify-between">
            <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-[#C7A97B] font-semibold">
              In-Transit COD Cash
            </span>
            <span className="w-9 h-9 rounded-xl bg-[#C7A97B]/10 border border-[#C7A97B]/20 flex items-center justify-center -mt-1">
              <Wallet className="w-4 h-4 text-[#C7A97B]" />
            </span>
          </div>

          <div className="relative my-3">
            <div className="text-3xl sm:text-4xl font-mono font-bold tracking-tight text-[#F9F6F0] tabular-nums">
              {formatBdt(pathaoInTransitCod)}
            </div>
          </div>

          <div className="relative flex items-center justify-between gap-2 pt-2 border-t border-white/10">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/5 border border-white/10 px-2.5 py-1 text-[11px] font-mono text-[#C7A97B]">
              <Truck className="w-3 h-3" />
              <span>{pathaoInTransit.length} parcels on the road</span>
            </span>
            <span className="text-[10px] font-mono uppercase tracking-wider text-[#F9F6F0]/35">
              Collectible
            </span>
          </div>
        </div>

        {/* Card 2: Delivery Pipeline */}
        <div className="rounded-2xl bg-white border border-[#E6DFD5] p-6 shadow-[0_1px_2px_rgba(28,25,23,0.03)] flex flex-col justify-between min-h-[172px]">
          <div className="flex items-start justify-between">
            <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-[#1C1917]/50 font-semibold">
              Delivery Pipeline
            </span>
            <span className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-100 flex items-center justify-center -mt-1">
              <Package className="w-4 h-4 text-rose-700" />
            </span>
          </div>

          <div className="flex items-end justify-between gap-4 my-3">
            <div>
              <div className="text-3xl font-mono font-bold text-[#1C1917] tabular-nums leading-none">
                {pathaoInTransit.length}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-[#1C1917]/55 mt-2">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                <span>In Transit</span>
              </div>
            </div>
            <div className="text-right">
              <div className="text-3xl font-mono font-bold text-[#1C1917] tabular-nums leading-none">
                {pathaoDelivered.length}
              </div>
              <div className="flex items-center justify-end gap-1.5 text-[11px] text-[#1C1917]/55 mt-2">
                <span>Delivered</span>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
              </div>
            </div>
          </div>

          <div>
            <div className="h-1.5 w-full rounded-full bg-[#F2EDE5] overflow-hidden flex">
              {pipelineTotal === 0 ? (
                <div className="h-full w-full bg-[#E6DFD5]" />
              ) : (
                <>
                  <div
                    className="h-full bg-rose-600 rounded-l-full transition-all duration-500"
                    style={{ width: `${inTransitPercent}%` }}
                  />
                  <div
                    className="h-full bg-emerald-600 transition-all duration-500"
                    style={{ width: `${deliveredPercent}%` }}
                  />
                </>
              )}
            </div>
            <div className="text-[10px] font-mono text-[#1C1917]/40 mt-2 tracking-wide">
              {pipelineTotal} total consignments tracked on this desk
            </div>
          </div>
        </div>

        {/* Card 3: Store & API Status */}
        <div className="rounded-2xl bg-white border border-[#E6DFD5] p-6 shadow-[0_1px_2px_rgba(28,25,23,0.03)] flex flex-col justify-between min-h-[172px]">
          <div className="flex items-start justify-between">
            <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-[#1C1917]/50 font-semibold">
              Store &amp; API Status
            </span>
            <span className="w-9 h-9 rounded-xl bg-[#FAF8F4] border border-[#E6DFD5] flex items-center justify-center -mt-1">
              <Building2 className="w-4 h-4 text-[#1C1917]/70" />
            </span>
          </div>

          <div className="my-2.5">
            <div className="font-serif text-lg font-medium text-[#1C1917]">
              SEYVEN Hub Narayanganj
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#F9F6F0] border border-[#E6DFD5]/80 px-2.5 py-1 text-[11px] font-mono">
                <span className="text-[#1C1917]/45">Store</span>
                <span className="font-semibold text-[#1C1917]">482984</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#F9F6F0] border border-[#E6DFD5]/80 px-2.5 py-1 text-[11px] font-mono">
                <span className="text-[#1C1917]/45">Merchant</span>
                <span className="font-semibold text-[#1C1917]">493639</span>
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#E6DFD5]/70">
            <span
              className={`inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-[10px] font-mono font-semibold ring-1 ${
                apiStatus === 'connected'
                  ? 'bg-emerald-50 text-emerald-700 ring-emerald-200/80'
                  : apiStatus === 'disconnected'
                  ? 'bg-rose-50 text-rose-700 ring-rose-200/80'
                  : 'bg-amber-50 text-amber-700 ring-amber-200/80'
              }`}
            >
              <span className="relative flex h-2 w-2">
                {apiStatus === 'connected' && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60" />
                )}
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${
                    apiStatus === 'connected'
                      ? 'bg-emerald-500'
                      : apiStatus === 'disconnected'
                      ? 'bg-rose-500'
                      : 'bg-amber-500'
                  }`}
                />
              </span>
              {apiStatus === 'connected'
                ? 'API Connected'
                : apiStatus === 'disconnected'
                ? 'API Disconnected'
                : 'Checking API...'}
            </span>
            <span className="text-[10px] font-mono text-[#1C1917]/45 truncate">
              api-hermes.pathao.com
            </span>
          </div>
        </div>
      </section>

      {/* 3. Active Consignments Desk */}
      <section className="rounded-2xl bg-white border border-[#E6DFD5] shadow-[0_1px_2px_rgba(28,25,23,0.03)] overflow-hidden">
        {/* Desk Header + Search */}
        <div className="p-5 sm:p-6 border-b border-[#E6DFD5] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <span className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-100 text-rose-700 flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5" />
            </span>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="font-serif text-lg sm:text-xl font-medium text-[#1C1917]">
                  Active Consignments
                </h2>
                <span className="rounded-full bg-[#F9F6F0] border border-[#E6DFD5] px-2.5 py-0.5 text-xs font-mono font-semibold text-[#1C1917] tabular-nums">
                  {searchQuery.trim()
                    ? `${filteredInTransit.length}/${pathaoInTransit.length}`
                    : pathaoInTransit.length}
                </span>
              </div>
              <p className="text-xs text-[#1C1917]/55 mt-0.5">
                Parcels currently handled by Pathao riders and sorting hubs.
              </p>
            </div>
          </div>

          <div className="relative w-full lg:w-80 shrink-0">
            <Search className="w-3.5 h-3.5 text-[#1C1917]/40 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search order, tracking, customer..."
              aria-label="Search active Pathao consignments"
              className="w-full h-10 pl-9 pr-9 rounded-xl border border-[#E6DFD5] bg-[#FAF8F4] hover:bg-white focus:bg-white text-xs text-[#1C1917] placeholder:text-[#1C1917]/40 focus:outline-none focus:ring-2 focus:ring-rose-900/10 focus:border-rose-800/40 transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-[#E6DFD5]/70 hover:bg-rose-100 text-[#1C1917]/60 hover:text-rose-700 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* Desktop Column Labels */}
        {filteredInTransit.length > 0 && (
          <div className="hidden lg:grid grid-cols-12 gap-4 px-6 py-3 bg-[#FAF8F4]/80 border-b border-[#E6DFD5] text-[10px] font-mono uppercase tracking-[0.16em] text-[#1C1917]/45 select-none">
            <div className="col-span-3">Order &amp; Consignment</div>
            <div className="col-span-4">Recipient</div>
            <div className="col-span-2">COD Amount</div>
            <div className="col-span-3 text-right">Actions</div>
          </div>
        )}

        {/* Rows */}
        {pathaoInTransit.length === 0 ? (
          /* Genuine Empty State */
          <div className="py-16 px-6 text-center">
            <div className="w-16 h-16 mx-auto rounded-full bg-rose-50/80 border border-rose-100 flex items-center justify-center text-rose-700">
              <PackageCheck className="w-7 h-7 stroke-[1.5]" />
            </div>
            <h3 className="font-serif text-xl text-[#1C1917] mt-5 font-medium">
              All clear — nothing in transit
            </h3>
            <p className="text-xs text-[#1C1917]/55 mt-2 max-w-sm mx-auto leading-relaxed">
              No Pathao parcels are currently on the road. Newly dispatched orders will appear here automatically.
            </p>
            <Link
              href="/dispatch"
              className="mt-6 inline-flex items-center gap-2 h-10 px-5 rounded-xl bg-[#1C1917] hover:bg-rose-900 text-white text-xs font-mono font-medium transition-colors shadow-sm"
            >
              <span>Go to Smart Dispatch</span>
              <span aria-hidden="true">→</span>
            </Link>
          </div>
        ) : filteredInTransit.length === 0 ? (
          /* Search No-Results State */
          <div className="py-14 px-6 text-center">
            <div className="w-14 h-14 mx-auto rounded-full bg-[#F9F6F0] border border-[#E6DFD5] flex items-center justify-center text-[#1C1917]/45">
              <Search className="w-6 h-6 stroke-[1.5]" />
            </div>
            <h3 className="font-serif text-lg text-[#1C1917] mt-4 font-medium">
              No matching consignments
            </h3>
            <p className="text-xs text-[#1C1917]/55 mt-1.5 max-w-sm mx-auto leading-relaxed">
              No active Pathao order matches{' '}
              <span className="font-mono font-semibold text-[#1C1917]">&ldquo;{searchQuery.trim()}&rdquo;</span>.
            </p>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="mt-5 inline-flex items-center gap-1.5 h-9 px-4 rounded-xl border border-[#E6DFD5] bg-white hover:bg-[#F9F6F0] text-xs font-mono font-medium text-[#1C1917] transition-colors cursor-pointer"
            >
              Clear Search
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[#E6DFD5]/80">
            {filteredInTransit.map((order) => {
              const trackingId = getTrackingId(order);
              const trackingUrl = `https://merchant.pathao.com/tracking?consignment_id=${trackingId}`;
              const isCopied = copiedId === trackingId && !!trackingId;

              return (
                <div
                  key={order.id}
                  className="group px-5 py-5 sm:px-6 transition-colors duration-150 hover:bg-[#FCFAF7]"
                >
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-4 lg:items-center">
                    {/* Order & Consignment */}
                    <div className="lg:col-span-3 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-sm text-[#1C1917]">
                          {order.id}
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2 py-0.5 text-[9px] font-mono font-semibold tracking-wider text-rose-700 ring-1 ring-rose-200/70 select-none">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                          IN TRANSIT
                        </span>
                      </div>

                      <div className="mt-2 flex items-center gap-1.5">
                        {trackingId ? (
                          <>
                            <span
                              className="font-mono text-xs font-medium text-rose-800 select-all truncate max-w-[210px]"
                              title={trackingId}
                            >
                              #{trackingId}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopyTracking(trackingId)}
                              title={isCopied ? 'Copied!' : 'Copy Consignment ID'}
                              aria-label={`Copy consignment ID ${trackingId}`}
                              className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                                isCopied
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'text-[#1C1917]/35 hover:text-rose-700 hover:bg-rose-50'
                              }`}
                            >
                              {isCopied ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </>
                        ) : (
                          <span className="text-[10px] font-mono text-amber-800 bg-amber-50 border border-amber-200/80 rounded-md px-2 py-0.5">
                            Consignment pending
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Recipient */}
                    <div className="lg:col-span-4 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span className="font-medium text-sm text-[#1C1917]">
                          {order.customerName}
                        </span>
                        <a
                          href={`tel:${order.customerPhone}`}
                          className="inline-flex items-center gap-1 text-xs font-mono text-[#1C1917]/60 hover:text-rose-700 transition-colors"
                        >
                          <Phone className="w-3 h-3" />
                          <span>{order.customerPhone}</span>
                        </a>
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-xs text-[#1C1917]/55">
                        <MapPin className="w-3.5 h-3.5 shrink-0 text-[#1C1917]/35" />
                        <span className="truncate" title={order.shippingAddress}>
                          {order.shippingAddress}
                        </span>
                      </div>
                    </div>

                    {/* COD Amount */}
                    <div className="lg:col-span-2">
                      <div className="text-[10px] font-mono uppercase tracking-wider text-[#1C1917]/40 lg:hidden mb-0.5">
                        COD Amount
                      </div>
                      <div className="font-mono text-base font-bold text-[#1C1917] tabular-nums">
                        {formatBdt(order.totalAmount)}
                      </div>
                      <div className="text-[10px] font-mono mt-0.5">
                        {order.courierPaymentStatus === 'PAID' ? (
                          <span className="text-emerald-700 font-semibold">
                            COD Settled{order.courierInvoiceId ? ` (#${order.courierInvoiceId})` : ''}
                          </span>
                        ) : (
                          <span className="text-[#1C1917]/45">
                            COD Pending
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="lg:col-span-3 flex items-center lg:justify-end gap-2 select-none pt-1 lg:pt-0 border-t border-[#E6DFD5]/50 lg:border-t-0">
                      <a
                        href={`https://wa.me/88${order.customerPhone.replace(/\D/g, '')}?text=${encodeURIComponent(`Assalamu Alaikum ${order.customerName}, SEYVEN theke apnar order #${order.id} Pathao Courier e pathano hoyeche. Tracking: ${order.courierTrackingUrl || trackingUrl}`)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Message customer on WhatsApp"
                        aria-label={`WhatsApp ${order.customerName}`}
                        className="w-9 h-9 rounded-xl border border-emerald-200/90 bg-emerald-50/60 hover:bg-emerald-100 text-emerald-700 flex items-center justify-center transition-colors shrink-0"
                      >
                        <svg
                          viewBox="0 0 24 24"
                          className="w-4 h-4 fill-current"
                          aria-hidden="true"
                        >
                          <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm0 18.15c-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.26 8.26 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24 4.54 0 8.24 3.7 8.24 8.24 0 4.55-3.7 8.24-8.24 8.24zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.17.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.01-.38.11-.51.11-.11.25-.29.37-.43.12-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.57.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.06-.11-.23-.18-.48-.3z" />
                        </svg>
                      </a>

                      <a
                        href={order.courierTrackingUrl || trackingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-9 px-3 flex-1 lg:flex-none justify-center rounded-xl border border-[#E6DFD5] bg-white hover:border-rose-300 hover:bg-rose-50/40 text-[#1C1917] hover:text-rose-800 text-xs font-mono font-medium inline-flex items-center gap-1.5 transition-colors"
                      >
                        <span>Track</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>

                      {order.status === 'SHIPPED' ? (
                        <button
                          type="button"
                          disabled={markingDeliveredId === order.id}
                          onClick={() => handleMarkDelivered(order)}
                          className="h-9 px-3.5 flex-1 lg:flex-none justify-center rounded-xl bg-emerald-900 hover:bg-emerald-800 disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="whitespace-nowrap">
                            {markingDeliveredId === order.id ? 'Updating...' : 'Mark Delivered'}
                          </span>
                        </button>
                      ) : (
                        <span
                          title="Consignment booked with Pathao — becomes deliverable after pickup/in-transit"
                          className="h-9 px-3 flex-1 lg:flex-none justify-center rounded-xl border border-[#E6DFD5] bg-[#FAF8F4] text-[#1C1917]/60 text-[11px] font-mono font-medium inline-flex items-center gap-1.5"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-[#C7A97B]" />
                          <span className="whitespace-nowrap">Pickup Pending</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Table Footer Summary */}
        {filteredInTransit.length > 0 && (
          <div className="px-5 sm:px-6 py-3.5 bg-[#FAF8F4]/80 border-t border-[#E6DFD5] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#1C1917]/55 select-none">
            <span>
              Showing {filteredInTransit.length} of {pathaoInTransit.length} active consignments
            </span>
            <span className="tabular-nums">
              COD in view:{' '}
              <strong className="font-bold text-[#1C1917]">{formatBdt(filteredCodTotal)}</strong>
            </span>
          </div>
        )}
      </section>
    </div>
  );
}
