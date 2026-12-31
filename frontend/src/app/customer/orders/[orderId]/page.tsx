'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  MapPin,
  MessageCircle,
  Package,
  ShieldAlert,
  Truck,
} from 'lucide-react';
import { CustomerDashboardShell } from '@/components/customer/customer-dashboard-shell';
import { ReorderButton } from '@/components/customer/reorder-button';
import { useCart } from '@/context/cart-context';
import { apiFetch } from '@/lib/api-client';
import { formatBdt } from '@/lib/formatters';
import {
  CustomerOrder,
  buildOrderTimeline,
  formatOrderAddress,
  formatOrderDate,
  formatOrderDateTime,
  getCourierTrackingUrl,
  getOrderConciergeUrl,
  getOrderReference,
  getOrderStatusMeta,
  getOrderTotals,
  getOrderTrackHref,
} from '@/lib/customer-orders';

export default function CustomerOrderDetailPage() {
  const params = useParams<{ orderId: string }>();
  const rawParam = Array.isArray(params?.orderId) ? params.orderId[0] : params?.orderId;
  let orderId = '';
  try {
    orderId = decodeURIComponent(rawParam || '');
  } catch {
    orderId = rawParam || '';
  }

  const { settings } = useCart();
  const [order, setOrder] = useState<CustomerOrder | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadOrder = useCallback(async () => {
    if (!orderId) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiFetch<CustomerOrder>(`/orders/${encodeURIComponent(orderId)}`);
      setOrder(res);
    } catch (err: any) {
      if (err?.status === 404 || err?.status === 403 || err?.status === 401) {
        setError('We could not find this order in your account.');
      } else {
        setError('We could not load this order right now. Please check your connection and try again.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const publicTrackUrl = orderId ? `/track-order?id=${encodeURIComponent(orderId)}` : '/track-order';

  if (isLoading) {
    return (
      <CustomerDashboardShell title="Order Details" subtitle="Retrieving your order securely...">
        <div className="border border-[#E6DFD5] p-10 bg-[#F9F6F0] flex flex-col items-center justify-center gap-4">
          <div className="w-8 h-8 border-2 border-[#C7A97B] border-t-transparent animate-spin rounded-full" />
          <span className="text-[10px] uppercase tracking-[0.22em] text-[#1C1917]/50">
            Loading your order
          </span>
        </div>
      </CustomerDashboardShell>
    );
  }

  if (error || !order) {
    return (
      <CustomerDashboardShell title="Order Details" eyebrow="ORDER SANCTUARY">
        <div className="border border-[#E6DFD5] bg-[#F9F6F0] p-8 sm:p-10 text-center space-y-5">
          <div className="w-12 h-12 rounded-full bg-white border border-[#E6DFD5] flex items-center justify-center mx-auto">
            <Package className="w-5 h-5 text-[#C7A97B] stroke-[1.5]" />
          </div>
          <h2 className="text-lg font-serif text-[#1C1917]">
            {error || 'Order not available'}
          </h2>
          <p className="text-xs text-[#1C1917]/65 font-light max-w-md mx-auto leading-relaxed">
            If you placed this order as a guest with a different phone number, you can still track it
            instantly using our public tracking page.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              href="/customer/orders"
              className="px-6 py-3 bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] text-[10px] uppercase tracking-[0.2em] transition-colors inline-flex items-center gap-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to My Orders</span>
            </Link>
            <Link
              href={publicTrackUrl}
              className="px-6 py-3 bg-white border border-[#E6DFD5] hover:border-[#C7A97B] text-[#1C1917] text-[10px] uppercase tracking-[0.2em] transition-colors"
            >
              Public Track Order
            </Link>
            <button
              type="button"
              onClick={loadOrder}
              className="px-4 py-3 text-[10px] uppercase tracking-[0.2em] text-[#8C6D3B] hover:text-[#1C1917]"
            >
              Retry
            </button>
          </div>
        </div>
      </CustomerDashboardShell>
    );
  }

  const ref = getOrderReference(order);
  const meta = getOrderStatusMeta(order.status);
  const timeline = buildOrderTimeline(order);
  const totals = getOrderTotals(order);
  const address = formatOrderAddress(order);
  const items = order.items || [];
  const courierUrl = getCourierTrackingUrl(order);
  const trackingId = order.trackingCode || order.courierBookingId || '';
  const conciergeOrderUrl = getOrderConciergeUrl(settings, order);
  const providerName = order.courierProvider
    ? order.courierProvider.charAt(0).toUpperCase() + order.courierProvider.slice(1)
    : 'Courier Partner';

  return (
    <CustomerDashboardShell
      eyebrow="ORDER DETAILS"
      title={ref}
      subtitle={`Placed on ${formatOrderDate(order.createdAt)} • ${
        totals.isPaid ? 'Paid' : 'Cash on Delivery'
      }`}
      actions={
        <Link
          href="/customer/orders"
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-[#E6DFD5] hover:border-[#C7A97B] text-[#1C1917] text-[10px] uppercase tracking-[0.18em] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>All Orders</span>
        </Link>
      }
    >
      {/* Status Banner */}
      <div className="bg-[#F9F6F0] border border-[#E6DFD5] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span
            className={`inline-flex items-center gap-2 px-3 py-1 text-xs uppercase tracking-[0.16em] border font-medium ${meta.badgeClass}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
            {meta.label}
          </span>
          {order.paymentStatus && (
            <span className="text-[11px] text-[#1C1917]/60 font-light">
              Payment: {order.paymentStatus === 'PAID' ? 'Paid' : order.paymentStatus === 'PENDING' ? 'Cash on Delivery' : order.paymentStatus}
            </span>
          )}
        </div>
        {order.status !== 'CANCELLED' && (
          <Link
            href={getOrderTrackHref(order)}
            className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-[#8C6D3B] hover:text-[#1C1917] font-medium"
          >
            <Truck className="w-3.5 h-3.5" />
            <span>Open Live Tracker</span>
            <ArrowUpRight className="w-3 h-3" />
          </Link>
        )}
      </div>

      {/* Special Cancelled / Returned Notice */}
      {timeline.special && (
        <div className="border border-amber-200 bg-amber-50/60 p-5 flex items-start gap-3.5">
          <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5 stroke-[1.6]" />
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-[0.18em] font-medium text-amber-900">
              {timeline.special.label}
              {timeline.special.date ? ` • ${formatOrderDateTime(timeline.special.date)}` : ''}
            </p>
            <p className="text-xs text-amber-900/80 font-light leading-relaxed">
              {timeline.special.message}
            </p>
          </div>
        </div>
      )}

      {/* Timeline Card */}
      <section className="bg-white border border-[#E6DFD5] p-6 sm:p-8 space-y-6">
        <h2 className="text-xs uppercase tracking-[0.22em] text-[#1C1917] font-medium">
          Delivery Journey
        </h2>

        {/* Desktop Horizontal Timeline */}
        <div className="hidden sm:block">
          <div className="grid grid-cols-5">
            {timeline.steps.map((step, idx) => {
              const isDone = step.state === 'completed';
              const isCurrent = step.state === 'current';
              return (
                <div key={step.key} className="relative flex flex-col items-center text-center px-2">
                  {/* Connector Line */}
                  {idx < timeline.steps.length - 1 && (
                    <div
                      className={`absolute top-4 h-px ${
                        isDone ? 'bg-[#C7A97B]' : 'bg-[#E6DFD5]'
                      }`}
                      style={{ left: '50%', width: '100%' }}
                    />
                  )}

                  <div
                    className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center border transition-all ${
                      isDone
                        ? 'bg-[#1C1917] border-[#1C1917] text-[#C7A97B]'
                        : isCurrent
                        ? 'bg-white border-[#C7A97B] text-[#8C6D3B] ring-4 ring-[#C7A97B]/15'
                        : 'bg-[#F9F6F0] border-[#E6DFD5] text-[#1C1917]/30'
                    }`}
                  >
                    {isDone ? (
                      <Check className="w-4 h-4 stroke-[2]" />
                    ) : (
                      <span className="text-[10px] font-mono">{idx + 1}</span>
                    )}
                  </div>
                  <p
                    className={`mt-3 text-[11px] uppercase tracking-[0.14em] font-medium ${
                      step.state === 'upcoming' ? 'text-[#1C1917]/40' : 'text-[#1C1917]'
                    }`}
                  >
                    {step.title}
                  </p>
                  <p className="mt-1 text-[10px] text-[#1C1917]/55 font-light leading-snug">
                    {step.date ? formatOrderDate(step.date) : step.state === 'current' ? 'In progress' : '—'}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Mobile Vertical Timeline */}
        <div className="sm:hidden space-y-0">
          {timeline.steps.map((step, idx) => {
            const isDone = step.state === 'completed';
            const isCurrent = step.state === 'current';
            const isLast = idx === timeline.steps.length - 1;
            return (
              <div key={step.key} className="relative flex gap-4 pb-6 last:pb-0">
                {!isLast && (
                  <div
                    className={`absolute left-4 top-8 bottom-0 w-px -translate-x-1/2 ${
                      isDone ? 'bg-[#C7A97B]' : 'bg-[#E6DFD5]'
                    }`}
                  />
                )}
                <div
                  className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center border shrink-0 ${
                    isDone
                      ? 'bg-[#1C1917] border-[#1C1917] text-[#C7A97B]'
                      : isCurrent
                      ? 'bg-white border-[#C7A97B] text-[#8C6D3B] ring-4 ring-[#C7A97B]/15'
                      : 'bg-[#F9F6F0] border-[#E6DFD5] text-[#1C1917]/30'
                  }`}
                >
                  {isDone ? <Check className="w-4 h-4" /> : <span className="text-[10px] font-mono">{idx + 1}</span>}
                </div>
                <div className="pt-1 space-y-0.5">
                  <p
                    className={`text-xs uppercase tracking-[0.16em] font-medium ${
                      step.state === 'upcoming' ? 'text-[#1C1917]/40' : 'text-[#1C1917]'
                    }`}
                  >
                    {step.title}
                  </p>
                  <p className="text-[11px] text-[#1C1917]/55 font-light">{step.description}</p>
                  {step.date && (
                    <p className="text-[10px] text-[#C7A97B] font-medium pt-0.5">
                      {formatOrderDateTime(step.date)}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Details Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Items + Summary */}
        <div className="lg:col-span-7 space-y-6">
          <section className="bg-white border border-[#E6DFD5] p-6 space-y-5">
            <h2 className="text-xs uppercase tracking-[0.22em] text-[#1C1917] font-medium">
              Your Formulations ({items.reduce((s, i) => s + (i.quantity || 1), 0)})
            </h2>

            {items.length === 0 ? (
              <p className="text-xs text-[#1C1917]/60 font-light">Item details will appear shortly.</p>
            ) : (
              <ul className="divide-y divide-[#E6DFD5]">
                {items.map((it, idx) => {
                  const unit = Number(it.priceBdt ?? it.unitPrice ?? 0);
                  const line = Number(it.totalPrice ?? unit * (it.quantity || 1));
                  return (
                    <li key={it.id || idx} className="py-4 first:pt-0 last:pb-0 flex items-start gap-4">
                      <div className="relative w-16 h-16 bg-[#F9F6F0] border border-[#E6DFD5] flex items-center justify-center shrink-0 overflow-hidden">
                        <Package className="w-5 h-5 text-[#C7A97B]" />
                        {it.image && (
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
                      <div className="flex-1 min-w-0 space-y-1">
                        <p className="text-sm font-serif text-[#1C1917] leading-snug">
                          {it.title || it.titleEn || 'SEYVEN Formulation'}
                        </p>
                        <p className="text-[11px] text-[#1C1917]/60 font-light">
                          {it.volume || it.variant || 'Standard'} • Qty {it.quantity || 1}
                        </p>
                        {it.isAvailable === false && (
                          <p className="text-[10px] text-amber-700 font-light">
                            Currently unavailable for online reorder
                          </p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-serif text-[#1C1917]">{formatBdt(line)}</p>
                        {(it.quantity || 1) > 1 && (
                          <p className="text-[10px] text-[#1C1917]/50">{formatBdt(unit)} each</p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {/* Price Breakdown */}
            <div className="pt-5 border-t border-[#E6DFD5] space-y-2.5 text-xs">
              <div className="flex justify-between text-[#1C1917]/70">
                <span className="font-light">Subtotal</span>
                <span>{formatBdt(totals.subtotal)}</span>
              </div>
              {totals.discount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span className="font-light">Courtesy / Discount</span>
                  <span>- {formatBdt(totals.discount)}</span>
                </div>
              )}
              <div className="flex justify-between text-[#1C1917]/70">
                <span className="font-light">Delivery Fee</span>
                <span>{totals.deliveryFee === 0 ? 'Complimentary' : formatBdt(totals.deliveryFee)}</span>
              </div>
              {totals.vat > 0 && (
                <div className="flex justify-between text-[#1C1917]/70">
                  <span className="font-light">VAT</span>
                  <span>{formatBdt(totals.vat)}</span>
                </div>
              )}
              {totals.advancePaid > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span className="font-light">Advance Paid</span>
                  <span>- {formatBdt(totals.advancePaid)}</span>
                </div>
              )}
              <div className="pt-3 mt-3 border-t border-[#E6DFD5] flex justify-between items-baseline">
                <span className="text-[11px] uppercase tracking-[0.2em] text-[#1C1917] font-medium">
                  Order Total
                </span>
                <span className="text-xl font-serif text-[#1C1917]">{formatBdt(totals.total)}</span>
              </div>
              {!totals.isPaid && totals.codDue > 0 && order.status !== 'CANCELLED' && (
                <p className="text-[11px] text-[#8C6D3B] text-right font-light">
                  Amount due on delivery: {formatBdt(totals.codDue)}
                </p>
              )}
            </div>
          </section>

          {/* Reorder Card */}
          {items.length > 0 && (
            <section className="bg-[#F9F6F0] border border-[#E6DFD5] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-xs uppercase tracking-[0.2em] font-serif text-[#1C1917]">
                  Love this ritual?
                </h3>
                <p className="text-[11px] text-[#1C1917]/65 font-light">
                  Add these formulations straight to your bag. Current prices apply.
                </p>
              </div>
              <ReorderButton order={order} variant="dark" />
            </section>
          )}
        </div>

        {/* Right: Courier, Address, Concierge */}
        <div className="lg:col-span-5 space-y-6">
          {/* Courier Tracking Card */}
          <section className="bg-white border border-[#E6DFD5] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Truck className="w-4 h-4 text-[#C7A97B] stroke-[1.6]" />
              <h2 className="text-xs uppercase tracking-[0.22em] text-[#1C1917] font-medium">
                Courier & Tracking
              </h2>
            </div>

            {trackingId || order.courierProvider ? (
              <div className="space-y-4">
                <div className="space-y-1">
                  <span className="text-[10px] uppercase tracking-[0.18em] text-[#1C1917]/50">
                    Courier Partner
                  </span>
                  <p className="text-sm font-serif text-[#1C1917]">{providerName}</p>
                </div>

                {trackingId && (
                  <div className="space-y-1.5">
                    <span className="text-[10px] uppercase tracking-[0.18em] text-[#1C1917]/50">
                      Consignment / Tracking ID
                    </span>
                    <div className="flex items-center justify-between gap-2 bg-[#F9F6F0] border border-[#E6DFD5] px-3 py-2.5">
                      <span className="font-mono text-xs text-[#1C1917] break-all">{trackingId}</span>
                      <button
                        type="button"
                        onClick={() => handleCopy(trackingId)}
                        className="shrink-0 text-[#8C6D3B] hover:text-[#1C1917] p-1"
                        aria-label="Copy tracking number"
                      >
                        {copied ? <Check className="w-4 h-4 text-emerald-700" /> : <Copy className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-2 pt-1">
                  {courierUrl && (
                    <a
                      href={courierUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] text-[10px] uppercase tracking-[0.2em] transition-colors"
                    >
                      <span>Track on {providerName}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  <Link
                    href={getOrderTrackHref(order)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 bg-[#F9F6F0] hover:bg-[#E6DFD5]/40 text-[#1C1917] border border-[#E6DFD5] text-[10px] uppercase tracking-[0.2em] transition-colors"
                  >
                    <span>SEYVEN Live Tracker</span>
                  </Link>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-xs text-[#1C1917]/65 font-light leading-relaxed">
                  {order.status === 'CANCELLED'
                    ? 'This order was cancelled before courier dispatch.'
                    : 'Your courier tracking number will appear here as soon as our concierge team books your parcel.'}
                </p>
                {order.status !== 'CANCELLED' && (
                  <Link
                    href={getOrderTrackHref(order)}
                    className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-[#8C6D3B] hover:text-[#1C1917]"
                  >
                    <span>Check Public Tracker</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </Link>
                )}
              </div>
            )}
          </section>

          {/* Delivery Address Card */}
          <section className="bg-white border border-[#E6DFD5] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <MapPin className="w-4 h-4 text-[#C7A97B] stroke-[1.6]" />
              <h2 className="text-xs uppercase tracking-[0.22em] text-[#1C1917] font-medium">
                Delivery Address
              </h2>
            </div>
            <div className="space-y-1.5 text-xs text-[#1C1917]/80 font-light leading-relaxed">
              {address.name && <p className="font-serif text-sm text-[#1C1917]">{address.name}</p>}
              {address.lines.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
              {address.phone && <p className="font-mono text-[11px] pt-1 text-[#1C1917]/65">{address.phone}</p>}
            </div>
          </section>

          {/* Concierge Help Card */}
          <section className="bg-[#F9F6F0] border border-[#E6DFD5] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <MessageCircle className="w-4 h-4 text-[#C7A97B] stroke-[1.6]" />
              <h2 className="text-xs uppercase tracking-[0.22em] text-[#1C1917] font-medium">
                Concierge Help
              </h2>
            </div>
            <p className="text-xs text-[#1C1917]/70 font-light leading-relaxed">
              Need to update a delivery detail or ask about this order? Our client care team is one tap
              away.
            </p>
            <a
              href={conciergeOrderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 bg-white hover:bg-[#1C1917] hover:text-[#FAF8F5] text-[#1C1917] border border-[#C7A97B]/60 text-[10px] uppercase tracking-[0.2em] transition-colors"
            >
              <span>Message Concierge</span>
              <ArrowUpRight className="w-3 h-3" />
            </a>
          </section>
        </div>
      </div>
    </CustomerDashboardShell>
  );
}
