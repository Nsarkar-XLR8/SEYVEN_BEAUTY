'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ShoppingBag,
  Truck,
  ShieldCheck,
  Lock,
  ArrowLeft,
  ArrowRight,
  AlertCircle,
  MessageCircle,
} from 'lucide-react';
import { useCart } from '@/context/cart-context';
import { useAuth } from '@/context/auth-context';
import { CheckoutPaymentSelector } from '@/components/checkout/checkout-payment-selector';
import { CheckoutOrderSummary } from '@/components/checkout/checkout-order-summary';
import { CheckoutLoyaltySlider } from '@/components/checkout/checkout-loyalty-slider';
import { CheckoutSuccessView } from '@/components/checkout/checkout-success-view';
import { BRAND } from '@/lib/constants';
import { formatBdt } from '@/lib/formatters';
import { buildWhatsAppUrl, sanitizeMessengerUrl } from '@/lib/concierge';
import { trackInitiateCheckout, trackPurchase } from '@/lib/analytics/meta-pixel';
import { detectDistrictFromAddress, BD_ALL_DISTRICT_OPTIONS } from '@/lib/district-resolver';

export default function CheckoutPage() {
  const router = useRouter();
  const { items, subtotalBdt, discountBdt, clearCart, settings } = useCart();
  const { user } = useAuth();

  // Primary customer form states
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [isInsideDhaka, setIsInsideDhaka] = useState(true);
  const [streetAddress, setStreetAddress] = useState('');
  const [detectedDistrictName, setDetectedDistrictName] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'COD' | 'BKASH' | 'SSLCOMMERZ'>('COD');
  const [loyaltyDiscountBdt, setLoyaltyDiscountBdt] = useState(0);

  // Non-destructive prefill for signed-in clients: only fills fields still empty, runs once per session mount
  const hasPrefilledFromProfileRef = React.useRef(false);
  const streetAddressRef = React.useRef(streetAddress);
  streetAddressRef.current = streetAddress;

  useEffect(() => {
    if (hasPrefilledFromProfileRef.current || !user) return;
    hasPrefilledFromProfileRef.current = true;

    if (user.fullName) setFullName((prev) => (prev.trim() ? prev : (user.fullName || '')));
    if (user.email) setEmail((prev) => (prev.trim() ? prev : (user.email || '')));
    if (user.phone) setPhone((prev) => (prev.trim() ? prev : user.phone));

    const defaultAddr = user.addresses?.find((a) => a.isDefault) || user.addresses?.[0];
    if (defaultAddr && !streetAddressRef.current.trim()) {
      const parts = [defaultAddr.streetAddress];
      if (
        defaultAddr.thanaArea &&
        !defaultAddr.streetAddress.toLowerCase().includes(defaultAddr.thanaArea.toLowerCase())
      ) {
        parts.push(defaultAddr.thanaArea);
      }
      if (
        defaultAddr.district &&
        !parts.join(' ').toLowerCase().includes(defaultAddr.district.toLowerCase())
      ) {
        parts.push(defaultAddr.district);
      }
      setStreetAddress(parts.join(', '));
      if (defaultAddr.district) {
        setIsInsideDhaka(defaultAddr.district.toLowerCase() === 'dhaka');
      }
    }
  }, [user]);

  // Submission & UI feedback states
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [orderSuccessData, setOrderSuccessData] = useState<any | null>(null);

  // Restore persisted active order on page load
  useEffect(() => {
    if (typeof window !== 'undefined' && items.length === 0) {
      try {
        const rawSession = sessionStorage.getItem('seyven_active_order');
        const rawSaved = rawSession || localStorage.getItem('seyven_last_order');
        if (rawSaved) {
          const parsed = JSON.parse(rawSaved);
          if (parsed && parsed.orderId && parsed.createdAt) {
            const ageMs = Date.now() - new Date(parsed.createdAt).getTime();
            if (ageMs < 4 * 60 * 60 * 1000) {
              setOrderSuccessData(parsed);
            }
          }
        }
      } catch {}
    }
  }, [items.length]);

  // Auto-generate Idempotency Key per session
  const [idempotencyKey, setIdempotencyKey] = useState('');
  useEffect(() => {
    setIdempotencyKey(`idemp_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`);
  }, []);

  // Meta Pixel: Track InitiateCheckout once when checkout mounts with items
  const hasTrackedCheckoutRef = React.useRef(false);
  useEffect(() => {
    if (items.length > 0 && !hasTrackedCheckoutRef.current) {
      hasTrackedCheckoutRef.current = true;
      trackInitiateCheckout(items, subtotalBdt);
    }
  }, [items, subtotalBdt]);

  // Delivery Destination Zone Name
  const activeDistrictName = detectedDistrictName || (isInsideDhaka ? 'Inside Dhaka' : 'Outside Dhaka (Nationwide)');

  // Dynamic Delivery Fee strictly matches selected destination & admin threshold
  const standardFeeDhaka = Number(settings?.standardDeliveryDhakaBdt) || 70;
  const standardFeeOutside = Number(settings?.standardDeliveryOutsideBdt) || 130;
  const freeThreshold = Number(settings?.freeDeliveryThresholdBdt) || 3000;
  const isFreeDeliveryEligible = Math.max(0, subtotalBdt - discountBdt) >= freeThreshold;
  const deliveryFeeBdt = isFreeDeliveryEligible ? 0 : (isInsideDhaka ? standardFeeDhaka : standardFeeOutside);

  // Business rule: Campaign discount (7%) and repeat client loyalty (5%) do not stack
  const effectiveLoyaltyDiscount = discountBdt > 0 ? 0 : loyaltyDiscountBdt;
  const netPayableBdt = Math.max(0, subtotalBdt - discountBdt - effectiveLoyaltyDiscount + deliveryFeeBdt);

  const isMessengerConcierge = settings?.primaryConciergeChannel === 'MESSENGER';
  const conciergeMessage = `Hi SEYVEN Concierge! I want to confirm my order:\n\n• Items: ${items.map((i) => `${i.titleEn} (x${i.quantity})`).join(', ')}\n• Total: ${formatBdt(netPayableBdt)}\n• Area: ${activeDistrictName}\n\nPlease take my address.`;
  const conciergeCheckoutUrl = isMessengerConcierge
    ? sanitizeMessengerUrl(settings?.supportMessenger || BRAND.supportMessenger)
    : (buildWhatsAppUrl(settings?.supportWhatsApp || BRAND.supportWhatsApp, conciergeMessage) || sanitizeMessengerUrl(settings?.supportMessenger || BRAND.supportMessenger));

  // Handle Order Placement
  const handleCommitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    // Form validations
    if (!fullName.trim()) {
      setErrorMessage('Please enter your full name.');
      return;
    }

    const cleanPhone = phone.trim().replace(/\s+/g, '');
    const isBdPhone = /^(\+?8801|01)[3-9]\d{8}$/.test(cleanPhone);
    if (!isBdPhone) {
      setErrorMessage('Please enter a valid 11-digit Bangladeshi mobile number (e.g. 01700 000000).');
      return;
    }

    if (!streetAddress.trim() || streetAddress.trim().length < 8) {
      setErrorMessage('Please provide your full detailed address (House, Road, Area).');
      return;
    }

    setIsSubmitting(true);

    try {
      await new Promise((resolve) => setTimeout(resolve, 800));

      const now = new Date();
      const orderTrackingId = `SYV-${now.getFullYear()}${(now.getMonth() + 1)
        .toString()
        .padStart(2, '0')}${now.getDate().toString().padStart(2, '0')}-${Math.random()
        .toString(36)
        .substring(2, 6)
        .toUpperCase()}`;

      const finalDistrict = detectedDistrictName || (isInsideDhaka ? 'Dhaka' : 'Outside Dhaka');
      const finalZone = detectedDistrictName ? `${detectedDistrictName} District` : (isInsideDhaka ? 'Dhaka Metro' : 'Outside Dhaka (Nationwide)');

      const successPayload = {
        orderId: orderTrackingId,
        eventId: orderTrackingId,
        customerName: fullName.trim(),
        phone: cleanPhone,
        email: email.trim(),
        address: streetAddress.trim(),
        districtName: finalDistrict,
        zone: finalZone,
        paymentMethod,
        totalBdt: netPayableBdt,
        subtotalBdt,
        deliveryFeeBdt,
        discountBdt: discountBdt + effectiveLoyaltyDiscount,
        items: items.map((it) => ({
          id: it.id,
          variantId: it.variantId,
          productId: it.productId,
          titleEn: it.titleEn,
          volume: it.volume,
          priceBdt: it.priceBdt,
          quantity: it.quantity,
        })),
        createdAt: now.toISOString(),
        estimatedDays: isInsideDhaka ? '1-2 Days' : '2-3 Days',
        supportPhone: settings?.supportPhone || '',
        supportWhatsApp: settings?.supportWhatsApp || '',
      };

      // Dispatch live order to backend with strict 5s client-side timeout (guarantees zero UI freezing)
      const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'https://seyven-beauty-backend.onrender.com/api/v1';
      try {
        const storedToken = typeof window !== 'undefined' ? localStorage.getItem('seyven_access_token') : null;
        const dispatchHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
        if (storedToken && !storedToken.startsWith('demo_')) {
          dispatchHeaders['Authorization'] = `Bearer ${storedToken}`;
        }
        await fetch(`${apiUrl}/orders/direct`, {
          method: 'POST',
          headers: dispatchHeaders,
          body: JSON.stringify(successPayload),
          signal: AbortSignal.timeout(5000),
        });
      } catch (err) {
        console.warn('Backend order dispatch notice:', err);
      }

      // Immediately sync to Admin Portal localStorage for instantaneous visibility
      try {
        const rawAdminOrders = localStorage.getItem('seyven_admin_orders_v2');
        const adminOrders = rawAdminOrders ? JSON.parse(rawAdminOrders) : [];
        const existingIdx = adminOrders.findIndex((o: any) => o.id === orderTrackingId);
        if (existingIdx === -1) {
          adminOrders.unshift({
            id: orderTrackingId,
            referenceNo: `ORD-${orderTrackingId.slice(-4)}`,
            customerName: fullName.trim(),
            customerPhone: cleanPhone,
            customerEmail: email.trim(),
            shippingAddress: streetAddress.trim(),
            zone: finalZone,
            district: finalDistrict,
            items: items.map((it) => ({
              id: it.id,
              sku: `SKU-${it.id.slice(0, 6)}`,
              title: it.titleEn,
              brand: 'SEYVEN',
              variant: it.volume || 'Standard',
              quantity: it.quantity,
              unitPrice: it.priceBdt,
              totalPrice: it.priceBdt * it.quantity,
            })),
            subtotal: subtotalBdt,
            deliveryFee: deliveryFeeBdt,
            discount: discountBdt + loyaltyDiscountBdt,
            totalAmount: netPayableBdt,
            paymentMethod: 'COD',
            status: 'PLACED',
            codVerification: 'PENDING',
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
          });
          localStorage.setItem('seyven_admin_orders_v2', JSON.stringify(adminOrders.slice(0, 100)));
        }
      } catch {}

      // Save client order to local recognition history for automatic repeat client courtesy
      try {
        const rawHistory = localStorage.getItem('seyven_client_order_history');
        const history: any[] = rawHistory ? JSON.parse(rawHistory) : [];
        history.unshift({
          orderId: orderTrackingId,
          phone: cleanPhone,
          email: email.trim(),
          name: fullName.trim(),
          date: now.toISOString(),
        });
        localStorage.setItem('seyven_client_order_history', JSON.stringify(history.slice(0, 10)));
      } catch {}

      // Persist active order for guest user resilience against F5 refresh
      if (typeof window !== 'undefined') {
        try {
          sessionStorage.setItem('seyven_active_order', JSON.stringify(successPayload));
          localStorage.setItem('seyven_last_order', JSON.stringify(successPayload));
        } catch {}
      }

      // Meta Pixel: Track Purchase with identical eventId for deduplication
      try {
        trackPurchase(
          {
            orderNumber: orderTrackingId,
            totalAmount: netPayableBdt,
            subtotal: subtotalBdt,
            items: items.map((it) => ({
              id: it.id,
              quantity: it.quantity,
              unitPrice: it.priceBdt,
            })),
          },
          orderTrackingId,
        );
      } catch (err) {
        console.warn('Meta Pixel Purchase tracking notice:', err);
      }

      setOrderSuccessData(successPayload);
      clearCart();
    } catch {
      setErrorMessage('Order placement was interrupted. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOrderMore = () => {
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem('seyven_active_order');
    }
    setOrderSuccessData(null);
    router.push('/catalog');
  };

  // Render Order Confirmation if placed
  if (orderSuccessData) {
    return <CheckoutSuccessView orderData={orderSuccessData} onOrderMore={handleOrderMore} />;
  }

  // Render Empty State if cart is empty
  if (items.length === 0) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center text-center px-4 py-20 space-y-4">
        <div className="w-14 h-14 rounded-full bg-[#E6DFD5]/40 flex items-center justify-center text-[#C7A97B]">
          <ShoppingBag className="w-7 h-7" />
        </div>
        <h1 className="text-2xl font-serif uppercase tracking-[0.2em] text-[#1C1917] font-light">
          YOUR SANCTUARY BAG IS EMPTY
        </h1>
        <p className="text-xs text-[#1C1917]/70 max-w-md font-light leading-relaxed">
          Explore our curated collection of genuine international skincare to illuminate your daily routine.
        </p>
        <Link
          href="/catalog"
          className="group mt-2 inline-flex items-center justify-center space-x-2 px-8 py-3.5 bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] text-xs uppercase tracking-[0.24em] font-medium transition-all duration-300 shadow-sm rounded-none border-0"
        >
          <span>EXPLORE COLLECTION</span>
          <ArrowRight className="w-3.5 h-3.5 transition-transform duration-300 group-hover:translate-x-1" />
        </Link>
      </div>
    );
  }

  return (
    <div className="w-full min-h-screen max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-8 pb-40 lg:pb-16 touch-auto">
      {/* Top Header */}
      <div className="flex items-center justify-between border-b border-[#E6DFD5] pb-4">
        <div className="flex items-center space-x-3">
          <Link
            href="/catalog"
            className="text-xs uppercase tracking-wider text-[#1C1917]/60 hover:text-[#1C1917] flex items-center space-x-1"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">CONTINUE SHOPPING</span>
          </Link>
          <span className="text-[#E6DFD5]">•</span>
          <span className="text-xs font-serif uppercase tracking-[0.2em] font-medium text-[#1C1917]">
            EXPRESS 1-PAGE CHECKOUT
          </span>
        </div>

        <div className="flex items-center space-x-3 text-[9px] uppercase tracking-wider font-medium">
          {user && (
            <span className="text-emerald-800 hidden sm:inline">Signed in • Saved to My Orders</span>
          )}
          <span className="flex items-center space-x-1.5 text-[#C7A97B]">
            <Lock className="w-3.5 h-3.5" />
            <span>CONFIDENTIAL & SECURE</span>
          </span>
        </div>
      </div>

      <form onSubmit={handleCommitOrder} className="w-full">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          
          {/* ========================================================================= */}
          {/* LEFT COLUMN: CONTACT, ZONE RESOLVER, PAYMENT (7 cols) */}
          {/* ========================================================================= */}
          <div className="lg:col-span-7 space-y-8">
            
            {/* 1. Recipient Identity Section */}
            <section className="space-y-4">
              <div className="flex items-center space-x-2 text-xs uppercase tracking-[0.2em] font-medium text-[#1C1917]">
                <span className="w-5 h-5 rounded-full bg-[#1C1917] text-[#F9F6F0] flex items-center justify-center text-[10px] font-mono">
                  1
                </span>
                <span>RECIPIENT & CONTACT DETAILS</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Full Name */}
                <div className="space-y-1 sm:col-span-2">
                  <label htmlFor="full-name" className="text-[10px] uppercase tracking-[0.2em] text-[#1C1917]/70 block font-medium">
                    FULL NAME (REQUIRED)
                  </label>
                  <input
                    id="full-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full bg-[#F9F6F0] border-b border-[#E6DFD5] focus:border-[#C7A97B] py-2.5 text-base sm:text-xs text-[#1C1917] placeholder:text-[#1C1917]/35 focus:outline-hidden transition-colors"
                  />
                </div>

                {/* Mobile Phone (E.164 Bangladeshi) */}
                <div className="space-y-1">
                  <label htmlFor="phone" className="text-[10px] uppercase tracking-[0.2em] text-[#1C1917]/70 block font-medium">
                    BANGLADESHI MOBILE PHONE (REQUIRED)
                  </label>
                  <input
                    id="phone"
                    type="tel"
                    inputMode="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01700 000000"
                    className="w-full bg-[#F9F6F0] border-b border-[#E6DFD5] focus:border-[#C7A97B] py-2.5 text-base sm:text-xs font-mono text-[#1C1917] placeholder:text-[#1C1917]/35 focus:outline-hidden transition-colors"
                  />
                  <span className="text-[9px] text-[#1C1917]/50 block">
                    Used for courier delivery confirmation.
                  </span>
                </div>

                {/* Optional Email */}
                <div className="space-y-1">
                  <label htmlFor="email" className="text-[10px] uppercase tracking-[0.2em] text-[#1C1917]/70 block font-medium">
                    EMAIL (OPTIONAL — FOR ORDER RECEIPT)
                  </label>
                  <input
                    id="email"
                    type="email"
                    inputMode="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@gmail.com"
                    className="w-full bg-[#F9F6F0] border-b border-[#E6DFD5] focus:border-[#C7A97B] py-2.5 text-base sm:text-xs text-[#1C1917] placeholder:text-[#1C1917]/35 focus:outline-hidden transition-colors"
                  />
                  <span className="text-[9px] text-[#1C1917]/50 block">
                    Order receipt and courier tracking link will be sent here.
                  </span>
                </div>
              </div>
            </section>

            {/* 2. Simplified Delivery Destination & Address */}
            <section className="space-y-4 pt-4 border-t border-[#E6DFD5]">
              <div className="flex items-center space-x-2 text-xs uppercase tracking-[0.2em] font-medium text-[#1C1917]">
                <span className="w-5 h-5 rounded-full bg-[#1C1917] text-[#F9F6F0] flex items-center justify-center text-[10px] font-mono">
                  2
                </span>
                <span>DELIVERY DESTINATION & ADDRESS</span>
              </div>

              {/* 1-Tap Inside / Outside Dhaka Selector */}
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setIsInsideDhaka(true)}
                    className={`p-3.5 text-left border transition-all cursor-pointer ${
                      isInsideDhaka
                        ? 'border-[#C7A97B] bg-[#F9F6F0] ring-1 ring-[#C7A97B]'
                        : 'border-[#E6DFD5] bg-transparent hover:border-[#1C1917]/30'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-serif uppercase tracking-wider text-[#1C1917] font-medium">
                        INSIDE DHAKA
                      </span>
                      <span className="text-xs font-mono font-medium text-[#C7A97B]">৳{standardFeeDhaka}</span>
                    </div>
                    <p className="text-[10px] text-[#1C1917]/55 mt-1 font-light">
                      1–2 Days Express Delivery
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsInsideDhaka(false)}
                    className={`p-3.5 text-left border transition-all cursor-pointer ${
                      !isInsideDhaka
                        ? 'border-[#C7A97B] bg-[#F9F6F0] ring-1 ring-[#C7A97B]'
                        : 'border-[#E6DFD5] bg-transparent hover:border-[#1C1917]/30'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-serif uppercase tracking-wider text-[#1C1917] font-medium">
                        OUTSIDE DHAKA
                      </span>
                      <span className="text-xs font-mono font-medium text-[#C7A97B]">৳{standardFeeOutside}</span>
                    </div>
                    <p className="text-[10px] text-[#1C1917]/55 mt-1 font-light">
                      2–3 Days Nationwide Courier
                    </p>
                  </button>
                </div>

                {/* Explicit District Selector Dropdown */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 pt-1">
                  <span className="text-[10px] uppercase tracking-[0.15em] text-[#1C1917]/70 font-medium">
                    District / জেলা (Auto-detects or select):
                  </span>
                  <select
                    value={detectedDistrictName || (isInsideDhaka ? 'Dhaka' : '')}
                    onChange={(e) => {
                      const sel = e.target.value;
                      if (!sel) return;
                      setDetectedDistrictName(sel);
                      setIsInsideDhaka(sel === 'Dhaka');
                    }}
                    className="bg-[#F9F6F0] border border-[#E6DFD5] px-2.5 py-1.5 text-xs text-[#1C1917] rounded-none focus:outline-hidden focus:border-[#C7A97B] font-sans"
                  >
                    <option value="">-- Auto-detect from address or select --</option>
                    {BD_ALL_DISTRICT_OPTIONS.map((d) => (
                      <option key={d.id} value={d.name}>
                        {d.name} ({d.nameBn}) {d.isDhaka ? `— ৳${standardFeeDhaka}` : `— ৳${standardFeeOutside}`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Detailed Street Address */}
              <div className="space-y-1 pt-1">
                <div className="flex items-center justify-between">
                  <label htmlFor="street-address" className="text-[10px] uppercase tracking-[0.2em] text-[#1C1917]/70 block font-medium">
                    FULL DELIVERY ADDRESS (HOUSE, ROAD, AREA, THANA, DISTRICT)
                  </label>
                  {detectedDistrictName && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#C7A97B]/20 text-[#8C6D3B] font-semibold">
                      ✓ {detectedDistrictName} ({isInsideDhaka ? `Inside Dhaka · ৳${standardFeeDhaka}` : `Outside Dhaka · ৳${standardFeeOutside}`})
                    </span>
                  )}
                </div>
                <textarea
                  id="street-address"
                  required
                  rows={2}
                  value={streetAddress}
                  onChange={(e) => {
                    const val = e.target.value;
                    setStreetAddress(val);
                    const detected = detectDistrictFromAddress(val, {
                      insideDhakaFee: standardFeeDhaka,
                      outsideDhakaFee: standardFeeOutside,
                    });
                    if (detected) {
                      setDetectedDistrictName(detected.district);
                      setIsInsideDhaka(detected.isDhakaCity);
                    }
                  }}
                  placeholder={
                    isInsideDhaka
                      ? 'e.g. House 24, Road 11, Block D, Banani, Dhaka'
                      : 'e.g. গ্রাম: চর হিজুলী, মানিকগঞ্জ সদর, মানিকগঞ্জ'
                  }
                  className="w-full bg-[#F9F6F0] border border-[#E6DFD5] p-3 text-base sm:text-xs text-[#1C1917] placeholder:text-[#1C1917]/35 focus:outline-hidden focus:border-[#C7A97B] transition-colors resize-none"
                />
              </div>

              {/* Special Delivery Notes */}
              <div className="space-y-1">
                <label htmlFor="delivery-notes" className="text-[10px] uppercase tracking-[0.2em] text-[#1C1917]/70 block">
                  SPECIAL INSTRUCTIONS FOR COURIER (OPTIONAL)
                </label>
                <input
                  id="delivery-notes"
                  type="text"
                  value={deliveryNotes}
                  onChange={(e) => setDeliveryNotes(e.target.value)}
                  placeholder="e.g. Call before arrival or leave with lobby reception"
                  className="w-full bg-[#F9F6F0] border-b border-[#E6DFD5] focus:border-[#C7A97B] py-2 text-base sm:text-xs text-[#1C1917] placeholder:text-[#1C1917]/35 focus:outline-hidden transition-colors"
                />
              </div>
            </section>

            {/* 3. Esteemed Client Privilege */}
            {discountBdt === 0 && (
              <section className="pt-2">
                <CheckoutLoyaltySlider
                  maxSubtotalBdt={subtotalBdt}
                  phone={phone}
                  email={email}
                  onClientRecognized={(recognizedName) => {
                    if (!fullName.trim() && recognizedName) {
                      setFullName(recognizedName);
                    }
                  }}
                  onRedeemChange={(val) => setLoyaltyDiscountBdt(val)}
                />
              </section>
            )}

            {/* 4. Payment Selection */}
            <section className="pt-4 border-t border-[#E6DFD5]">
              <CheckoutPaymentSelector
                selectedMethod={paymentMethod}
                onChangeMethod={(m) => setPaymentMethod(m)}
              />
            </section>

            {/* Reassuring Guarantee Notice */}
            <section className="pt-2">
              <p className="text-[10px] text-[#1C1917]/65 text-center leading-relaxed">
                By placing your order, you enjoy SEYVEN complimentary 7-day exchange and direct parcel tracking.
              </p>

              {errorMessage && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center space-x-2 mt-3">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}
            </section>

            {/* Desktop Action Button */}
            <div className="hidden lg:block pt-4 space-y-3">
              <button
                type="submit"
                disabled={isSubmitting}
                className="group w-full py-4 bg-[#1C1917] hover:bg-[#8C6D3B] disabled:opacity-50 text-[#FAF8F5] text-xs uppercase tracking-[0.24em] font-medium transition-all duration-300 shadow-sm flex items-center justify-center space-x-2.5 cursor-pointer rounded-none border-0"
              >
                <ShieldCheck className="w-4 h-4 text-[#C7A97B] group-hover:text-[#FAF8F5] transition-colors" />
                <span>
                  {isSubmitting
                    ? 'PLACING YOUR ORDER...'
                    : `COMPLETE SECURE ORDER — ${formatBdt(netPayableBdt)}`}
                </span>
              </button>

              <div className="text-center pt-1">
                <a
                  href={conciergeCheckoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center space-x-1.5 text-[11px] uppercase tracking-[0.18em] text-[#1C1917]/70 hover:text-[#C7A97B] transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5 text-[#C7A97B]" />
                  <span>
                    {isMessengerConcierge
                      ? 'PREFER ASSISTED MESSENGER CHECKOUT? TAP HERE'
                      : 'PREFER ASSISTED WHATSAPP CHECKOUT? TAP HERE'}
                  </span>
                </a>
              </div>
            </div>

          </div>

          {/* ========================================================================= */}
          {/* RIGHT COLUMN: REAL-TIME FINANCIAL SUMMARY (5 cols) */}
          {/* ========================================================================= */}
          <div className="lg:col-span-5 lg:sticky lg:top-28">
            <CheckoutOrderSummary
              deliveryFeeBdt={deliveryFeeBdt}
              loyaltyDiscountBdt={effectiveLoyaltyDiscount}
            />

            {/* Reassurance Badge Block */}
            <div className="mt-4 p-4 bg-[#F9F6F0] border border-[#E6DFD5] space-y-2.5 text-[11px] text-[#1C1917]/80">
              <div className="flex items-center space-x-2">
                <Truck className="w-3.5 h-3.5 text-[#C7A97B] shrink-0" />
                <span>
                  <strong>{isInsideDhaka ? 'Inside Dhaka' : 'Outside Dhaka (Nationwide)'}:</strong>{' '}
                  {isInsideDhaka ? '1-2 Days Express Delivery' : '2-3 Days Nationwide Courier'}
                </span>
              </div>
              <div className="flex items-center space-x-2">
                <ShieldCheck className="w-3.5 h-3.5 text-[#C7A97B] shrink-0" />
                <span>
                  Direct brand imports in original sealed packaging.
                </span>
              </div>
            </div>
          </div>

        </div>

        {/* ========================================================================= */}
        {/* MOBILE STICKY BOTTOM CHECKOUT ACTION BAR (100% Mobile Optimized) */}
        {/* ========================================================================= */}
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#F9F6F0]/95 backdrop-blur-md border-t border-[#E6DFD5] p-3 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-2xl flex items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0 pr-1">
            <span className="text-[9px] uppercase tracking-wider text-[#1C1917]/60 block">
              NET TOTAL
            </span>
            <span className="text-base font-serif font-medium text-[#1C1917]">
              {formatBdt(netPayableBdt)}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-1 max-w-[240px]">
            <a
              href={conciergeCheckoutUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="p-3 bg-[#F9F6F0] border border-[#C7A97B]/70 hover:bg-[#E6DFD5]/40 text-[#1C1917] transition-all flex items-center justify-center shrink-0 cursor-pointer"
              aria-label={isMessengerConcierge ? 'Order on Messenger' : 'Order on WhatsApp'}
              title={isMessengerConcierge ? 'Order on Messenger' : 'Order on WhatsApp'}
            >
              <MessageCircle className="w-4 h-4 text-[#C7A97B]" />
            </a>

            <button
              type="submit"
              disabled={isSubmitting}
              className="flex-1 py-3 px-3 bg-[#1C1917] hover:bg-[#8C6D3B] active:bg-[#8C6D3B]/90 disabled:opacity-50 text-[#FAF8F5] text-xs uppercase tracking-[0.2em] font-medium transition-all duration-300 flex items-center justify-center space-x-1.5 shadow-sm rounded-none border-0 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#C7A97B]" />
              <span>{isSubmitting ? 'COMMITTING...' : 'CONFIRM'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
