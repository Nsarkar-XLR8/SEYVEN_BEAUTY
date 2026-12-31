'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Package, Truck, ArrowRight, ChevronLeft, ChevronRight, ShoppingBag } from 'lucide-react';
import { CustomerDashboardShell } from '@/components/customer/customer-dashboard-shell';
import { ReorderButton } from '@/components/customer/reorder-button';
import { apiFetch } from '@/lib/api-client';
import { formatBdt } from '@/lib/formatters';
import {
  CustomerOrder,
  OrdersListResponse,
  formatOrderDate,
  getOrderDetailHref,
  getOrderReference,
  getOrderStatusMeta,
  getOrderTotals,
  getOrderTrackHref,
  isDemoSessionToken,
} from '@/lib/customer-orders';

type FilterKey = 'all' | 'active' | 'delivered' | 'cancelled';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'In Progress' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'cancelled', label: 'Cancelled & Returned' },
];

export default function CustomerOrdersPage() {
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [demoSession, setDemoSession] = useState(false);

  const loadOrders = useCallback(async (pageNum: number) => {
    setIsLoading(true);
    setError(null);
    if (isDemoSessionToken()) {
      setDemoSession(true);
      setOrders([]);
      setTotal(0);
      setTotalPages(1);
      setIsLoading(false);
      return;
    }
    try {
      const res = await apiFetch<OrdersListResponse>(`/orders?limit=50&page=${pageNum}`);
      setOrders(Array.isArray(res?.items) ? res.items : []);
      setTotal(Number(res?.total ?? res?.items?.length ?? 0));
      setTotalPages(Math.max(1, Number(res?.totalPages) || 1));
    } catch {
      setError('We could not load your orders at the moment. Please try again in a moment.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOrders(page);
  }, [loadOrders, page]);

  const filteredOrders = useMemo(() => {
    if (filter === 'all') return orders;
    return orders.filter((o) => getOrderStatusMeta(o.status).group === filter);
  }, [orders, filter]);

  const counts = useMemo(() => {
    const c: Record<FilterKey, number> = {
      all: orders.length,
      active: 0,
      delivered: 0,
      cancelled: 0,
    };
    for (const o of orders) {
      c[getOrderStatusMeta(o.status).group] += 1;
    }
    return c;
  }, [orders]);

  return (
    <CustomerDashboardShell
      eyebrow="ORDER ARCHIVE"
      title="My Orders"
      subtitle="Your private order history, delivery progress and quick reorders."
      actions={
        <Link
          href="/track-order"
          className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-white border border-[#E6DFD5] hover:border-[#C7A97B] text-[#1C1917] text-[11px] uppercase tracking-[0.18em] transition-colors"
        >
          <Truck className="w-3.5 h-3.5 text-[#C7A97B]" />
          <span>Track a Parcel</span>
        </Link>
      }
    >
      {/* Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1">
        {FILTERS.map((f) => {
          const active = filter === f.key;
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={`shrink-0 px-4 py-2.5 text-[10px] uppercase tracking-[0.16em] border transition-colors cursor-pointer ${
                active
                  ? 'bg-[#1C1917] text-[#FAF8F5] border-[#1C1917]'
                  : 'bg-white text-[#1C1917]/70 border-[#E6DFD5] hover:border-[#C7A97B]'
              }`}
            >
              {f.label} ({counts[f.key]})
            </button>
          );
        })}
      </div>

      {isLoading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="border border-[#E6DFD5] p-6 space-y-4 animate-pulse bg-white"
            >
              <div className="flex justify-between">
                <div className="h-4 w-36 bg-[#E6DFD5]" />
                <div className="h-5 w-24 bg-[#E6DFD5]/80" />
              </div>
              <div className="h-12 w-full bg-[#F9F6F0]" />
            </div>
          ))}
        </div>
      ) : demoSession ? (
        <div className="border border-[#E6DFD5] bg-[#F9F6F0] p-8 text-center space-y-3">
          <ShoppingBag className="w-7 h-7 text-[#C7A97B] mx-auto stroke-[1.4]" />
          <h2 className="text-base font-serif text-[#1C1917]">Preview Session</h2>
          <p className="text-xs text-[#1C1917]/65 font-light max-w-md mx-auto leading-relaxed">
            You are currently in an offline preview session. Sign in with your registered account to view
            your live order history.
          </p>
        </div>
      ) : error ? (
        <div className="border border-[#E6DFD5] bg-[#F9F6F0] p-8 text-center space-y-4">
          <p className="text-xs text-[#1C1917]/75 font-light">{error}</p>
          <button
            type="button"
            onClick={() => loadOrders(page)}
            className="px-6 py-2.5 bg-[#1C1917] text-[#FAF8F5] text-[10px] uppercase tracking-[0.2em] hover:bg-[#8C6D3B] transition-colors"
          >
            Retry
          </button>
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="border border-[#E6DFD5] bg-[#F9F6F0] p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-white border border-[#E6DFD5] flex items-center justify-center mx-auto">
            <Package className="w-5 h-5 text-[#C7A97B] stroke-[1.5]" />
          </div>
          <h2 className="text-lg font-serif text-[#1C1917]">
            {orders.length === 0 ? 'Your order history is empty' : 'No orders in this view'}
          </h2>
          <p className="text-xs text-[#1C1917]/65 font-light max-w-md mx-auto leading-relaxed">
            {orders.length === 0
              ? 'Orders placed while signed in, or with your registered phone number, appear here automatically.'
              : 'Try viewing another filter to find what you are looking for.'}
          </p>
          {orders.length === 0 && (
            <div className="pt-2 flex flex-wrap items-center justify-center gap-4">
              <Link
                href="/catalog"
                className="px-6 py-3 bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] text-[10px] uppercase tracking-[0.2em] transition-colors"
              >
                Explore Collection
              </Link>
              <Link
                href="/track-order"
                className="text-[11px] uppercase tracking-[0.16em] text-[#8C6D3B] hover:text-[#1C1917] underline underline-offset-4"
              >
                Track a guest order
              </Link>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredOrders.map((order) => {
            const ref = getOrderReference(order);
            const meta = getOrderStatusMeta(order.status);
            const totals = getOrderTotals(order);
            const items = order.items || [];
            const itemCount = items.reduce((s, it) => s + (it.quantity || 1), 0);

            return (
              <article
                key={order.uuid || order.id}
                className="bg-white border border-[#E6DFD5] hover:border-[#C7A97B]/70 transition-colors"
              >
                {/* Card Top Strip */}
                <div className="bg-[#F9F6F0]/80 px-5 py-3.5 border-b border-[#E6DFD5] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <Link
                      href={getOrderDetailHref(order)}
                      className="text-sm font-serif text-[#1C1917] hover:text-[#8C6D3B] tracking-wide"
                    >
                      {ref}
                    </Link>
                    <span className="text-[11px] text-[#1C1917]/55 font-light">
                      {formatOrderDate(order.createdAt)}
                    </span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] uppercase tracking-wider border font-medium ${meta.badgeClass}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
                    {meta.label}
                  </span>
                </div>

                <div className="p-5 space-y-4">
                  {/* Items Summary */}
                  <div className="flex items-start gap-4">
                    <div className="flex -space-x-2 shrink-0">
                      {(items.length > 0 ? items.slice(0, 3) : [null]).map((it, idx) => (
                        <div
                          key={it ? it.id || idx : idx}
                          className="relative w-12 h-12 bg-[#F9F6F0] border border-[#E6DFD5] overflow-hidden flex items-center justify-center shrink-0"
                        >
                          <Package className="w-4 h-4 text-[#C7A97B]" />
                          {it?.image && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={it.image}
                              alt={it.titleEn || it.title || 'Formulation'}
                              className="absolute inset-0 w-full h-full object-cover bg-white"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-xs text-[#1C1917] font-light leading-relaxed line-clamp-2">
                        {items.length > 0
                          ? items
                              .slice(0, 2)
                              .map(
                                (it) =>
                                  `${it.title || it.titleEn || 'Formulation'}${
                                    it.volume ? ` (${it.volume})` : ''
                                  } × ${it.quantity || 1}`
                              )
                              .join(', ') +
                            (items.length > 2 ? ` + ${items.length - 2} more` : '')
                          : 'Curated SEYVEN formulation'}
                      </p>
                      <p className="text-[11px] text-[#1C1917]/55 font-light">
                        {itemCount > 0 ? `${itemCount} item(s)` : 'Order'} •{' '}
                        {totals.isPaid ? 'Paid' : 'Cash on Delivery'}
                      </p>
                    </div>
                  </div>

                  {/* Footer */}
                  <div className="pt-4 border-t border-[#E6DFD5]/70 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <span className="text-[9px] uppercase tracking-[0.2em] text-[#1C1917]/50 block">
                        Total
                      </span>
                      <span className="text-lg font-serif text-[#1C1917]">
                        {formatBdt(totals.total)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {items.length > 0 && (
                        <ReorderButton order={order} variant="outline" label="Reorder" />
                      )}
                      {order.status !== 'CANCELLED' && (
                        <Link
                          href={getOrderTrackHref(order)}
                          className="px-4 py-2.5 bg-white hover:bg-[#F9F6F0] text-[#1C1917] border border-[#E6DFD5] hover:border-[#C7A97B] text-[10px] uppercase tracking-[0.18em] transition-colors inline-flex items-center gap-1.5"
                        >
                          <Truck className="w-3.5 h-3.5 text-[#C7A97B]" />
                          <span>Track</span>
                        </Link>
                      )}
                      <Link
                        href={getOrderDetailHref(order)}
                        className="px-4 py-2.5 bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] text-[10px] uppercase tracking-[0.18em] transition-colors inline-flex items-center gap-1.5"
                      >
                        <span>Details</span>
                        <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {!isLoading && totalPages > 1 && (
        <div className="flex items-center justify-between pt-4 border-t border-[#E6DFD5] text-xs">
          <span className="text-[11px] text-[#1C1917]/55 font-light">
            Showing {orders.length} of {total} orders • Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-2 border border-[#E6DFD5] disabled:opacity-40 hover:border-[#C7A97B]"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-2 border border-[#E6DFD5] disabled:opacity-40 hover:border-[#C7A97B]"
              aria-label="Next page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </CustomerDashboardShell>
  );
}
