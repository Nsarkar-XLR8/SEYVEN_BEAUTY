'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Package,
  MapPin,
  MessageCircle,
  Sparkles,
  ArrowRight,
  ArrowUpRight,
  Truck,
  User,
} from 'lucide-react';
import { CustomerDashboardShell } from '@/components/customer/customer-dashboard-shell';
import { ReorderButton } from '@/components/customer/reorder-button';
import { useAuth } from '@/context/auth-context';
import { useCart } from '@/context/cart-context';
import { apiFetch } from '@/lib/api-client';
import { formatBdt } from '@/lib/formatters';
import { getPrimaryConciergeAction } from '@/lib/concierge';
import {
  CustomerOrder,
  OrdersListResponse,
  formatOrderDate,
  getOrderDetailHref,
  getOrderReference,
  getOrderStatusMeta,
  getOrderTotals,
  getOrderTrackHref,
  getOrderConciergeUrl,
  isDemoSessionToken,
} from '@/lib/customer-orders';

export default function CustomerAccountPage() {
  const { user } = useAuth();
  const { settings } = useCart();
  const concierge = getPrimaryConciergeAction(settings);
  const conciergeUrl = getOrderConciergeUrl(settings);

  const [latestOrder, setLatestOrder] = useState<CustomerOrder | null>(null);
  const [loadingOrder, setLoadingOrder] = useState(true);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [demoSession, setDemoSession] = useState(false);

  const loadLatestOrder = useCallback(async () => {
    setLoadingOrder(true);
    setOrderError(null);
    if (isDemoSessionToken()) {
      setDemoSession(true);
      setLatestOrder(null);
      setLoadingOrder(false);
      return;
    }
    try {
      const res = await apiFetch<OrdersListResponse>('/orders?limit=1&page=1');
      const list = Array.isArray(res?.items) ? res.items : [];
      setLatestOrder(list[0] || null);
    } catch {
      setOrderError('We could not refresh your latest order right now.');
    } finally {
      setLoadingOrder(false);
    }
  }, []);

  useEffect(() => {
    loadLatestOrder();
  }, [loadLatestOrder]);

  const firstName = (user?.fullName || '').trim().split(/\s+/)[0] || '';
  const defaultAddress = user?.addresses?.find((a) => a.isDefault) || user?.addresses?.[0];
  const isRepeat = Boolean(user?.loyalty?.isRepeatClient);

  return (
    <CustomerDashboardShell
      eyebrow="CLIENT PRIVILEGE"
      title={firstName ? `Welcome, ${firstName}` : 'Your Sanctuary'}
      subtitle="Your orders, delivery details and personal concierge — quietly in one place."
      actions={
        <Link
          href="/catalog"
          className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] text-[11px] uppercase tracking-[0.2em] font-medium transition-colors"
        >
          <span>Continue Shopping</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      }
    >
      {/* Latest Order */}
      <section className="bg-[#F9F6F0] border border-[#E6DFD5] p-6 sm:p-8">
        <div className="flex items-center justify-between gap-4 pb-5 border-b border-[#E6DFD5]">
          <div className="flex items-center gap-2.5">
            <Package className="w-4 h-4 text-[#C7A97B] stroke-[1.6]" />
            <h2 className="text-xs uppercase tracking-[0.22em] font-medium text-[#1C1917]">
              Latest Order
            </h2>
          </div>
          <Link
            href="/customer/orders"
            className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.18em] text-[#8C6D3B] hover:text-[#1C1917] font-medium"
          >
            <span>View All Orders</span>
            <ArrowRight className="w-3 h-3" />
          </Link>
        </div>

        {loadingOrder ? (
          <div className="py-8 space-y-3 animate-pulse">
            <div className="h-4 w-40 bg-[#E6DFD5]" />
            <div className="h-3 w-64 bg-[#E6DFD5]/70" />
            <div className="h-9 w-48 bg-[#E6DFD5]/50 mt-4" />
          </div>
        ) : demoSession ? (
          <div className="py-6 space-y-2">
            <p className="text-sm font-serif text-[#1C1917]">Preview session active</p>
            <p className="text-xs text-[#1C1917]/65 font-light leading-relaxed">
              Sign in with your live SEYVEN account to see synced order history and delivery updates.
            </p>
          </div>
        ) : orderError ? (
          <div className="py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <p className="text-xs text-[#1C1917]/70 font-light">{orderError}</p>
            <button
              type="button"
              onClick={loadLatestOrder}
              className="self-start px-4 py-2 border border-[#C7A97B] text-[10px] uppercase tracking-[0.18em] text-[#8C6D3B] hover:bg-white transition-colors"
            >
              Try Again
            </button>
          </div>
        ) : latestOrder ? (
          <div className="pt-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-base font-serif text-[#1C1917] tracking-wide">
                    {getOrderReference(latestOrder)}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] uppercase tracking-wider border font-medium ${
                      getOrderStatusMeta(latestOrder.status).badgeClass
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        getOrderStatusMeta(latestOrder.status).dotClass
                      }`}
                    />
                    {getOrderStatusMeta(latestOrder.status).label}
                  </span>
                </div>
                <p className="text-xs text-[#1C1917]/60 font-light">
                  Placed on {formatOrderDate(latestOrder.createdAt)}
                  {latestOrder.items?.length
                    ? ` • ${latestOrder.items.reduce((s, i) => s + (i.quantity || 1), 0)} item(s)`
                    : ''}
                </p>
              </div>
              <div className="text-left sm:text-right">
                <span className="block text-[10px] uppercase tracking-[0.2em] text-[#1C1917]/50">
                  Order Total
                </span>
                <span className="text-xl font-serif text-[#1C1917]">
                  {formatBdt(getOrderTotals(latestOrder).total)}
                </span>
              </div>
            </div>

            {latestOrder.items && latestOrder.items.length > 0 && (
              <div className="flex items-center gap-4 p-3.5 bg-white border border-[#E6DFD5]/80">
                <div className="flex -space-x-2 shrink-0">
                  {latestOrder.items.slice(0, 3).map((it, idx) => (
                    <div
                      key={it.id || idx}
                      className="relative w-11 h-11 bg-[#F9F6F0] border border-[#E6DFD5] overflow-hidden flex items-center justify-center"
                    >
                      <Package className="w-4 h-4 text-[#C7A97B]" />
                      {it.image && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={it.image}
                          alt={it.titleEn || it.title || 'Product'}
                          className="absolute inset-0 w-full h-full object-cover bg-white"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      )}
                    </div>
                  ))}
                </div>
                <p className="text-xs text-[#1C1917]/75 font-light leading-relaxed line-clamp-2">
                  {latestOrder.items
                    .slice(0, 2)
                    .map((it) => `${it.title || it.titleEn || 'Formulation'}${it.volume ? ` (${it.volume})` : ''}`)
                    .join(', ')}
                  {latestOrder.items.length > 2
                    ? ` + ${latestOrder.items.length - 2} more`
                    : ''}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <Link
                href={getOrderDetailHref(latestOrder)}
                className="inline-flex items-center gap-2 px-5 py-3 bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] text-[10px] uppercase tracking-[0.2em] font-medium transition-colors"
              >
                <span>View Order Details</span>
                <ArrowRight className="w-3 h-3" />
              </Link>
              {latestOrder.status !== 'CANCELLED' && (
                <Link
                  href={getOrderTrackHref(latestOrder)}
                  className="inline-flex items-center gap-2 px-5 py-3 bg-white hover:bg-[#F9F6F0] text-[#1C1917] border border-[#E6DFD5] hover:border-[#C7A97B] text-[10px] uppercase tracking-[0.2em] transition-colors"
                >
                  <Truck className="w-3.5 h-3.5 text-[#C7A97B]" />
                  <span>Track Parcel</span>
                </Link>
              )}
              <ReorderButton order={latestOrder} variant="outline" label="Reorder" />
            </div>
          </div>
        ) : (
          <div className="pt-6 space-y-4">
            <p className="text-base font-serif text-[#1C1917]">No orders in your sanctuary yet.</p>
            <p className="text-xs text-[#1C1917]/65 font-light leading-relaxed max-w-lg">
              When you place an order while signed in — or using your registered mobile number — it will
              appear here automatically with full tracking.
            </p>
            <div className="flex flex-wrap items-center gap-4 pt-1">
              <Link
                href="/catalog"
                className="inline-flex items-center gap-2 px-6 py-3 bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] text-[10px] uppercase tracking-[0.2em] transition-colors"
              >
                <span>Explore Collection</span>
                <ArrowRight className="w-3 h-3" />
              </Link>
              <Link
                href="/track-order"
                className="text-[11px] uppercase tracking-[0.16em] text-[#8C6D3B] hover:text-[#1C1917] underline underline-offset-4"
              >
                Track a guest order
              </Link>
            </div>
          </div>
        )}
      </section>

      {/* Subtle 5% Repeat Privilege */}
      <section className="border border-[#E6DFD5] bg-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="w-10 h-10 rounded-full bg-[#F9F6F0] flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-[#C7A97B] stroke-[1.5]" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] uppercase tracking-[0.22em] text-[#C7A97B] font-semibold">
                Repeat Client Privilege
              </span>
              <span className="px-2 py-0.5 bg-[#1C1917] text-[#C7A97B] text-[9px] font-mono uppercase tracking-wider">
                {isRepeat ? '5% Active' : '5% Courtesy'}
              </span>
            </div>
            <p className="text-xs text-[#1C1917]/70 font-light leading-relaxed">
              {isRepeat
                ? 'Your 5% client courtesy is recognised on eligible repeat orders and considered automatically at checkout.'
                : 'A 5% courtesy privilege awaits our returning clients on eligible subsequent orders, considered automatically at checkout.'}
              <span className="text-[#1C1917]/50"> (Not combined with active campaign offers.)</span>
            </p>
          </div>
        </div>
        <Link
          href="/care"
          className="shrink-0 inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.18em] text-[#8C6D3B] hover:text-[#1C1917]"
        >
          <span>Client Care</span>
          <ArrowUpRight className="w-3 h-3" />
        </Link>
      </section>

      {/* Quick Actions */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
        <Link
          href="/customer/orders"
          className="p-6 bg-white border border-[#E6DFD5] hover:border-[#C7A97B] transition-colors group flex flex-col justify-between space-y-5"
        >
          <div className="space-y-3">
            <Package className="w-5 h-5 text-[#C7A97B] stroke-[1.5]" />
            <h3 className="text-xs uppercase tracking-[0.2em] font-serif text-[#1C1917]">My Orders</h3>
            <p className="text-[11px] text-[#1C1917]/65 font-light leading-relaxed">
              View past orders, follow delivery milestones and reorder your rituals.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-[#C7A97B] group-hover:text-[#8C6D3B]">
            Open <ArrowRight className="w-3 h-3" />
          </span>
        </Link>

        <Link
          href="/customer/addresses"
          className="p-6 bg-white border border-[#E6DFD5] hover:border-[#C7A97B] transition-colors group flex flex-col justify-between space-y-5"
        >
          <div className="space-y-3">
            <MapPin className="w-5 h-5 text-[#C7A97B] stroke-[1.5]" />
            <h3 className="text-xs uppercase tracking-[0.2em] font-serif text-[#1C1917]">
              Saved Addresses
            </h3>
            <p className="text-[11px] text-[#1C1917]/65 font-light leading-relaxed line-clamp-3">
              {defaultAddress
                ? `Default: ${defaultAddress.streetAddress}, ${defaultAddress.district}`
                : 'Save your delivery address once for a calmer, faster checkout.'}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-[#C7A97B] group-hover:text-[#8C6D3B]">
            Manage <ArrowRight className="w-3 h-3" />
          </span>
        </Link>

        <a
          href={conciergeUrl || concierge.url}
          target="_blank"
          rel="noopener noreferrer"
          className="p-6 bg-white border border-[#E6DFD5] hover:border-[#C7A97B] transition-colors group flex flex-col justify-between space-y-5"
        >
          <div className="space-y-3">
            <MessageCircle className="w-5 h-5 text-[#C7A97B] stroke-[1.5]" />
            <h3 className="text-xs uppercase tracking-[0.2em] font-serif text-[#1C1917]">
              Concierge Help
            </h3>
            <p className="text-[11px] text-[#1C1917]/65 font-light leading-relaxed">
              Personal skincare advice, order assistance or delivery support on {concierge.shortLabel}.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-[#C7A97B] group-hover:text-[#8C6D3B]">
            Chat Now <ArrowUpRight className="w-3 h-3" />
          </span>
        </a>
      </div>

      {/* Gentle Profile Nudge */}
      {(!user?.fullName || !defaultAddress) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 bg-[#F9F6F0]/60 border border-[#E6DFD5]/70">
          <div className="flex items-center gap-3 text-xs text-[#1C1917]/70 font-light">
            <User className="w-4 h-4 text-[#C7A97B] shrink-0" />
            <span>
              {!user?.fullName
                ? 'Add your name to personalise your sanctuary and checkout.'
                : 'Add a saved address to breeze through your next checkout.'}
            </span>
          </div>
          <Link
            href={!user?.fullName ? '/customer/profile' : '/customer/addresses'}
            className="text-[10px] uppercase tracking-[0.2em] text-[#8C6D3B] hover:text-[#1C1917] font-medium shrink-0"
          >
            Complete Now →
          </Link>
        </div>
      )}
    </CustomerDashboardShell>
  );
}
