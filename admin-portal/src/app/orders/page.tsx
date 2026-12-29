'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  ShoppingBag,
  Search,
  Filter,
  PhoneCall,
  CheckCircle2,
  Clock,
  Printer,
  Truck,
  ArrowRight,
  X,
  FileText,
  User,
  MapPin,
  AlertCircle,
  ShieldAlert,
  ShieldCheck,
  Plus,
  RefreshCw,
  MessageCircle,
  Send,
  ExternalLink,
  Trash2,
  Edit2,
  Check,
  RotateCcw,
  Gift,
  Building2,
  Copy,
  CalendarDays,
  List,
} from 'lucide-react';
import { useAdmin } from '@/context/admin-context';
import { AdminOrder, OrderStatus, CODVerificationStatus } from '@/types/admin';
import { formatBdt } from '@/lib/formatters';
import { ManualOrderModal } from '@/components/orders/manual-order-modal';
import { ReplacementOrderModal } from '@/components/orders/replacement-order-modal';
import { OrdersCalendarView } from '@/components/orders/orders-calendar-view';

export default function AdminOrdersDeskPage() {
  const { orders, updateOrderStatus, saveResellerDispatch, updateOrderReturn, updateCODVerification, assignCourier, deleteOrder, refreshOrders, isSyncingOrders } = useAdmin();

  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [viewMode, setViewMode] = useState<'calendar' | 'list'>('list');
  const [fulfillmentFilter, setFulfillmentFilter] = useState<'ALL' | 'IN_HOUSE' | 'RESELLER'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<AdminOrder | null>(null);
  const [isManualOrderOpen, setIsManualOrderOpen] = useState(false);
  const [isReplacementModalOpen, setIsReplacementModalOpen] = useState(false);
  const [isBookingPathao, setIsBookingPathao] = useState(false);
  const [confirmDeleteOrder, setConfirmDeleteOrder] = useState<AdminOrder | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // COD Phone Verification Modal State
  const [verifyingOrder, setVerifyingOrder] = useState<AdminOrder | null>(null);
  const [callNotes, setCallNotes] = useState('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Manual Consignment / Tracking Attachment State
  const [isEditingConsignment, setIsEditingConsignment] = useState(false);
  const [editConsignmentId, setEditConsignmentId] = useState('');
  const [editCourier, setEditCourier] = useState<'Pathao' | 'Steadfast'>('Pathao');
  const [isSavingConsignment, setIsSavingConsignment] = useState(false);

  // Reseller / Importer Dropship Dispatch State
  const [isResellerOpen, setIsResellerOpen] = useState(false);
  const [resellerSupplier, setResellerSupplier] = useState('Azan Wholesale');
  const [resellerRef, setResellerRef] = useState('');
  const [resellerProductCost, setResellerProductCost] = useState('');
  const [resellerDeliveryFee, setResellerDeliveryFee] = useState('80');
  const [resellerPackagingFee, setResellerPackagingFee] = useState('15');
  const [resellerTrackingCode, setResellerTrackingCode] = useState('');
  const [isSavingReseller, setIsSavingReseller] = useState(false);
  const [copiedForSupplier, setCopiedForSupplier] = useState(false);

  // Mark Returned (RTO) State
  const [isMarkingReturn, setIsMarkingReturn] = useState(false);
  const [markReturnReason, setMarkReturnReason] = useState('');
  const [markReturnLoss, setMarkReturnLoss] = useState('');
  const [markReturnDate, setMarkReturnDate] = useState('');
  const [markReturnRsId, setMarkReturnRsId] = useState('');
  const [markReturnCourierStatus, setMarkReturnCourierStatus] = useState('Return In Transit');
  const [isSavingReturn, setIsSavingReturn] = useState(false);

  useEffect(() => {
    setIsResellerOpen(false);
    setIsEditingConsignment(false);
    setIsMarkingReturn(false);
  }, [selectedOrder?.id]);

  const getPreviousReturns = (order: AdminOrder) => {
    const cleanPhone = (order.customerPhone || '').replace(/\D/g, '').slice(-10);
    if (!cleanPhone || cleanPhone.length < 8) return [];
    return orders.filter(
      (o) =>
        o.id !== order.id &&
        o.status === 'RETURNED' &&
        (o.customerPhone || '').replace(/\D/g, '').slice(-10) === cleanPhone,
    );
  };

  const knownSuppliers = Array.from(
    new Set([
      'Azan Wholesale',
      ...orders.map((o) => o.supplierName).filter((s): s is string => Boolean(s && s.trim())),
    ]),
  );

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4500);
  };

  const handleDeleteOrder = async (order: AdminOrder) => {
    setIsDeleting(true);
    try {
      const res = await deleteOrder(order.id);
      if (res && res.success) {
        showToast(`🗑️ ${res.message || 'Order permanently deleted'}`);
        if (selectedOrder?.id === order.id) {
          setSelectedOrder(null);
        }
        setConfirmDeleteOrder(null);
        refreshOrders();
      } else {
        showToast(`⚠️ ${res?.message || 'Failed to delete order'}`);
      }
    } catch (err: any) {
      showToast(`⚠️ Error: ${err?.message || 'Delete failed'}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleBookWithPathao = async (order: AdminOrder) => {
    setIsBookingPathao(true);
    try {
      const res = await assignCourier(order.id, 'Pathao');
      if (res && !res.success) {
        showToast(`⚠️ ${res.message || 'Pathao booking failed'}`);
      } else {
        showToast(`✅ Pathao Consignment Created: #${res?.consignmentId || ''}`);
        setSelectedOrder((prev) =>
          prev
            ? {
                ...prev,
                courier: 'Pathao',
                consignmentId: res?.consignmentId,
                status: 'SHIPPED',
                courierTrackingUrl: `https://merchant.pathao.com/tracking?consignment_id=${res?.consignmentId}`,
              }
            : null
        );
      }
    } catch (err: any) {
      showToast(`⚠️ Error: ${err?.message || 'Booking failed'}`);
    } finally {
      setIsBookingPathao(false);
    }
  };

  const handleSaveConsignment = async (order: AdminOrder) => {
    const trimmed = editConsignmentId.trim();
    if (!trimmed) {
      setIsEditingConsignment(false);
      return;
    }
    const nextStatus = order.status === 'PACKED' || order.status === 'CONFIRMED' ? 'SHIPPED' : order.status;
    const trackingUrl = editCourier === 'Steadfast'
      ? `https://steadfast.com.bd/t/${trimmed}`
      : `https://merchant.pathao.com/tracking?consignment_id=${trimmed}`;

    setIsSavingConsignment(true);
    try {
      const res = await updateOrderStatus(order.id, nextStatus, `Consignment ID attached: ${trimmed}`, trimmed, editCourier);
      if (!res.success) {
        showToast(`⚠️ Failed to save Consignment ID: ${res.message || 'Server error'}`);
        return;
      }
      setSelectedOrder((prev) =>
        prev && prev.id === order.id
          ? {
              ...prev,
              status: nextStatus,
              courier: editCourier,
              consignmentId: trimmed,
              courierTrackingUrl: trackingUrl,
            }
          : prev
      );
      showToast(`✅ Consignment #${trimmed} saved for ${order.id}.`);
      setIsEditingConsignment(false);
      setEditConsignmentId('');
    } finally {
      setIsSavingConsignment(false);
    }
  };

  const openResellerPanel = (order: AdminOrder) => {
    const isOutside = (order.zone || order.district || '').toLowerCase().includes('outside');
    setResellerSupplier(order.supplierName || 'Azan Wholesale');
    setResellerRef(order.supplierOrderRef || '');
    setResellerProductCost(order.supplierProductCostBdt != null ? String(order.supplierProductCostBdt) : '');
    setResellerDeliveryFee(order.supplierDeliveryFeeBdt != null ? String(order.supplierDeliveryFeeBdt) : (isOutside ? '130' : '80'));
    setResellerPackagingFee(order.supplierPackagingFeeBdt != null ? String(order.supplierPackagingFeeBdt) : '15');
    setResellerTrackingCode(order.consignmentId || '');
    setIsResellerOpen(true);
  };

  const handleCopyForSupplier = (order: AdminOrder) => {
    const itemsText = order.items.map((it) => `${it.title} (${it.variant}) x${it.quantity}`).join(', ');
    const text = [
      `Name: ${order.customerName}`,
      `Phone: ${order.customerPhone}`,
      `Address: ${order.shippingAddress}`,
      `District/Zone: ${order.district || order.zone}`,
      `Items: ${itemsText}`,
      `COD Amount: ${order.totalAmount} BDT`,
    ].join('\n');
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedForSupplier(true);
      setTimeout(() => setCopiedForSupplier(false), 2000);
      showToast('📋 Customer details copied! Paste directly in supplier portal.');
    }).catch(() => {});
  };

  const handleSaveReseller = async (order: AdminOrder) => {
    if (!resellerSupplier.trim()) {
      showToast('⚠️ Please enter Supplier Name.');
      return;
    }
    const pCost = Number(resellerProductCost || 0);
    const dFee = Number(resellerDeliveryFee || 0);
    const pkgFee = Number(resellerPackagingFee || 0);

    setIsSavingReseller(true);
    try {
      const res = await saveResellerDispatch(order.id, {
        supplierName: resellerSupplier.trim(),
        supplierOrderRef: resellerRef.trim() || undefined,
        supplierProductCostBdt: pCost,
        supplierDeliveryFeeBdt: dFee,
        supplierPackagingFeeBdt: pkgFee,
        trackingCode: resellerTrackingCode.trim() || undefined,
      });

      if (!res.success) {
        showToast(`⚠️ ${res.message || 'Failed to save reseller dispatch'}`);
        return;
      }

      const netProfit = order.totalAmount - (pCost + dFee + pkgFee);
      setSelectedOrder((prev) =>
        prev && prev.id === order.id
          ? {
              ...prev,
              status: (res.order?.status as OrderStatus) || prev.status,
              fulfillmentChannel: 'RESELLER',
              supplierName: resellerSupplier.trim(),
              supplierOrderRef: resellerRef.trim() || null,
              supplierProductCostBdt: pCost,
              supplierDeliveryFeeBdt: dFee,
              supplierPackagingFeeBdt: pkgFee,
              resellerProfitBdt: netProfit,
              supplierSettlementStatus: res.order?.supplierSettlementStatus || 'PENDING',
              ...(resellerTrackingCode.trim()
                ? {
                    consignmentId: resellerTrackingCode.trim(),
                    courierTrackingUrl: `https://merchant.pathao.com/tracking?consignment_id=${resellerTrackingCode.trim()}`,
                  }
                : {}),
            }
          : prev
      );
      setIsResellerOpen(false);
      showToast(`✅ Reseller order linked via ${resellerSupplier.trim()} (Net Profit: ৳${netProfit}).`);
    } finally {
      setIsSavingReseller(false);
    }
  };

  const statusTabs: { label: string; value: string; count: number; isAlert?: boolean }[] = [
    { label: 'All Orders', value: 'ALL', count: orders.length },
    {
      label: '⚠️ Flagged / High Risk',
      value: 'FLAGGED',
      count: orders.filter((o) => o.codVerification === 'FLAGGED' || o.fraudAnalysis?.riskLevel === 'HIGH_RISK').length,
      isAlert: true,
    },
    { label: 'Placed', value: 'PLACED', count: orders.filter((o) => o.status === 'PLACED').length },
    { label: 'Confirmed', value: 'CONFIRMED', count: orders.filter((o) => o.status === 'CONFIRMED').length },
    { label: 'Packed', value: 'PACKED', count: orders.filter((o) => o.status === 'PACKED').length },
    { label: 'Shipped', value: 'SHIPPED', count: orders.filter((o) => o.status === 'SHIPPED').length },
    { label: 'Delivered', value: 'DELIVERED', count: orders.filter((o) => o.status === 'DELIVERED').length },
    { label: 'Returned', value: 'RETURNED', count: orders.filter((o) => o.status === 'RETURNED').length },
  ];

  const calendarOrders = orders.filter((o) => {
    const matchesChannel =
      fulfillmentFilter === 'ALL'
        ? true
        : fulfillmentFilter === 'RESELLER'
        ? o.fulfillmentChannel === 'RESELLER'
        : o.fulfillmentChannel !== 'RESELLER';
    const matchesSearch =
      o.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
      o.customerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      o.customerPhone.includes(searchQuery) ||
      (o.supplierName && o.supplierName.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (o.consignmentId && o.consignmentId.toLowerCase().includes(searchQuery.toLowerCase()));
    return matchesChannel && matchesSearch;
  });

  const filteredOrders = calendarOrders.filter((o) =>
    selectedStatus === 'ALL'
      ? true
      : selectedStatus === 'FLAGGED'
      ? o.codVerification === 'FLAGGED' || o.fraudAnalysis?.riskLevel === 'HIGH_RISK'
      : o.status === selectedStatus,
  );

  const handleAdvanceStatus = async (order: AdminOrder, nextStatus: OrderStatus) => {
    const res = await updateOrderStatus(order.id, nextStatus, `Advanced stage to ${nextStatus}`);
    if (!res.success) {
      showToast(`⚠️ ${res.message || 'Status update failed'}`);
      return;
    }
    if (selectedOrder?.id === order.id) {
      setSelectedOrder((prev) => (prev ? { ...prev, status: nextStatus } : null));
    }
    showToast(`Order ${order.id} transitioned to [${nextStatus}].`);
  };

  const handleConfirmVerification = (status: CODVerificationStatus) => {
    if (!verifyingOrder) return;
    updateCODVerification(verifyingOrder.id, status, callNotes || `COD call marked ${status}`);
    if (status === 'VERIFIED') {
      updateOrderStatus(verifyingOrder.id, 'CONFIRMED', 'Customer confirmed order by phone.');
    }
    setVerifyingOrder(null);
    setCallNotes('');
    showToast(`COD Phone verification updated for ${verifyingOrder.id}.`);
  };

  return (
    <div className="space-y-6 sm:space-y-8 select-none">
      {/* Toast Alert */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 p-4 rounded bg-[#1C1917] text-[#C7A97B] font-mono text-xs font-bold shadow-2xl flex items-center gap-2 border border-[#C7A97B]/40">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-[#C7A97B]" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E6DFD5]">
        <div>
          <div className="flex items-center space-x-2 text-[10px] uppercase font-mono tracking-[0.25em] text-[#C7A97B] font-semibold mb-1">
            <ShoppingBag className="w-4 h-4 text-[#C7A97B]" />
            <span>Orders Governance Desk</span>
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl text-[#1C1917] tracking-wide font-light">
            Monotonic Fulfillment Pipeline
          </h1>
          <p className="text-xs text-[#1C1917]/60 font-light mt-0.5">
            Strict pipeline state machine: Placed → Confirmed → Packed → Shipped → Delivered.
          </p>
        </div>

        {/* Header Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Refresh Button */}
          <button
            type="button"
            onClick={() => {
              refreshOrders();
              showToast('Syncing orders with live engine...');
            }}
            disabled={isSyncingOrders}
            className="min-h-[44px] px-3 py-2 bg-white hover:bg-[#F9F6F0] border border-[#E6DFD5] text-[#1C1917] text-xs font-mono uppercase tracking-wider rounded flex items-center gap-1.5 transition-colors shadow-xs"
            title="Refresh orders from server"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C7A97B] ${isSyncingOrders ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{isSyncingOrders ? 'Syncing...' : 'Live Sync'}</span>
          </button>

          {/* Book Manual Order (F-Commerce) */}
          <button
            type="button"
            onClick={() => setIsManualOrderOpen(true)}
            className="min-h-[44px] px-4 py-2 bg-[#1C1917] hover:bg-[#2C2724] text-[#C7A97B] border border-[#C7A97B]/50 text-xs font-mono font-bold uppercase tracking-wider rounded flex items-center gap-2 transition-all shadow-md active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4 text-[#C7A97B]" />
            <span>+ Book F-Commerce Order</span>
          </button>

          {/* Quick Link to Warehouse */}
          <Link
            href="/warehouse"
            className="min-h-[44px] px-4 py-2 bg-white hover:bg-[#F9F6F0] border border-[#E6DFD5] text-[#1C1917] text-xs font-mono uppercase tracking-wider rounded flex items-center gap-2 transition-colors shadow-xs"
          >
            <Printer className="w-4 h-4 text-[#C7A97B]" />
            <span className="hidden md:inline">Warehouse 4x6</span>
          </Link>
        </div>
      </div>

      {/* Channel Filter + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 bg-white border border-[#E6DFD5] rounded-lg text-[11px] font-mono self-start">
          {([
            { id: 'ALL', label: 'All Channels' },
            { id: 'IN_HOUSE', label: 'In-House Warehouse' },
            { id: 'RESELLER', label: 'Reselling (Suppliers)' },
          ] as const).map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => setFulfillmentFilter(ch.id)}
              className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer ${
                fulfillmentFilter === ch.id
                  ? 'bg-[#1C1917] text-[#C7A97B] font-bold'
                  : 'text-[#1C1917]/70 hover:text-[#1C1917]'
              }`}
            >
              {ch.label}
            </button>
          ))}
        </div>

        {/* View Switcher (segmented control) */}
        <div className="inline-flex items-center p-1 bg-white border border-[#E6DFD5] rounded-lg text-[11px] font-mono self-start">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer flex items-center gap-1.5 ${
              viewMode === 'list'
                ? 'bg-[#1C1917] text-[#C7A97B] font-bold'
                : 'text-[#1C1917]/70 hover:text-[#1C1917]'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            <span>List View</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('calendar')}
            className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer flex items-center gap-1.5 ${
              viewMode === 'calendar'
                ? 'bg-[#1C1917] text-[#C7A97B] font-bold'
                : 'text-[#1C1917]/70 hover:text-[#1C1917]'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            <span>Calendar View</span>
          </button>
        </div>
      </div>

      {viewMode === 'list' && (
      <>
      {/* Filter Tabs */}
      <div className="flex items-center space-x-2 overflow-x-auto pb-2 border-b border-[#E6DFD5] text-xs font-mono">
        {statusTabs.map((tab) => (
          <button
            key={tab.value}
            type="button"
            onClick={() => setSelectedStatus(tab.value)}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-full whitespace-nowrap transition-all flex items-center space-x-1.5 ${
              selectedStatus === tab.value
                ? 'bg-[#1C1917] text-[#F9F6F0] font-semibold shadow-xs'
                : 'bg-white border border-[#E6DFD5] text-[#1C1917]/70 hover:text-[#1C1917]'
            }`}
          >
            <span>{tab.label}</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                tab.isAlert && tab.count > 0
                  ? 'bg-rose-500 text-white font-bold'
                  : selectedStatus === tab.value
                  ? 'bg-[#C7A97B] text-[#141211] font-bold'
                  : 'bg-[#F9F6F0]'
              }`}
            >
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {/* Search Input */}
      <div className="relative w-full sm:w-80">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#1C1917]/40" />
        <input
          type="text"
          placeholder="Search by order ID, customer, phone..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full pl-9 pr-3 py-2 bg-white border border-[#E6DFD5] text-xs font-mono text-[#1C1917] rounded focus:border-[#C7A97B] focus:outline-none"
        />
      </div>

      </>
      )}

      {/* Monthly Calendar View — channel filter shared, status & search isolated inside calendar */}
      {viewMode === 'calendar' && (
        <OrdersCalendarView
          orders={orders.filter((o) =>
            fulfillmentFilter === 'ALL'
              ? true
              : fulfillmentFilter === 'RESELLER'
              ? o.fulfillmentChannel === 'RESELLER'
              : o.fulfillmentChannel !== 'RESELLER',
          )}
          onSelectOrder={setSelectedOrder}
          onVerifyCod={setVerifyingOrder}
          onAdvanceStatus={handleAdvanceStatus}
          onRequestDelete={setConfirmDeleteOrder}
          getPreviousReturns={getPreviousReturns}
        />
      )}

      {viewMode === 'list' && (
      <>
      {/* ========================================================================= */}
      {/* 1. MOBILE CARD VIEW (<640px)                                              */}
      {/* ========================================================================= */}
      <div className="block lg:hidden space-y-3">
        {filteredOrders.map((o) => (
          <div key={o.id} className="p-4 bg-white border border-[#E6DFD5] rounded-lg space-y-3 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-mono font-bold text-[#1C1917] text-sm">{o.id}</span>
                {o.fulfillmentChannel === 'RESELLER' && (
                  <span className="px-1.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 rounded text-[9px] font-mono font-bold uppercase">
                    RESELLER · {o.supplierName || 'Supplier'}
                  </span>
                )}
                {getPreviousReturns(o).length > 0 && (
                  <span className="px-1.5 py-0.5 bg-rose-100 text-rose-800 border border-rose-300 rounded text-[9px] font-mono font-bold uppercase">
                    ⚠️ PREV RETURN ({getPreviousReturns(o).length}x)
                  </span>
                )}
              </div>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                  o.status === 'PLACED'
                    ? 'bg-amber-100 text-amber-900 border border-amber-300'
                    : o.status === 'CONFIRMED'
                    ? 'bg-blue-100 text-blue-900 border border-blue-300'
                    : o.status === 'SHIPPED'
                    ? 'bg-purple-100 text-purple-900 border border-purple-300'
                    : 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                }`}
              >
                {o.status}
              </span>
            </div>

            <div>
              <div className="font-medium text-[#1C1917]">{o.customerName}</div>
              <div className="text-[11px] text-[#1C1917]/60 truncate">{o.shippingAddress}</div>
              {/* 1-Tap Mobile Call */}
              <a
                href={`tel:${o.customerPhone}`}
                className="mt-1 inline-flex items-center space-x-1 text-[#C7A97B] font-mono font-semibold text-xs py-1"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>Call {o.customerPhone}</span>
              </a>
            </div>

            <div className="flex items-center justify-between text-xs pt-2 border-t border-[#E6DFD5] font-mono">
              <span className="text-[#1C1917]/60">{o.paymentMethod} · {o.items.length} items</span>
              <span className="font-bold text-[#1C1917]">{formatBdt(o.totalAmount)}</span>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              {o.status === 'PLACED' && (
                <button
                  type="button"
                  onClick={() => setVerifyingOrder(o)}
                  className="min-h-[40px] px-3 py-1.5 bg-[#C7A97B] hover:bg-[#D4B98D] text-[#141211] text-[11px] font-mono font-bold rounded flex items-center justify-center space-x-1"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  <span>Verify Call</span>
                </button>
              )}
              {o.status === 'CONFIRMED' && (
                <button
                  type="button"
                  onClick={() => handleAdvanceStatus(o, 'PACKED')}
                  className="min-h-[40px] px-3 py-1.5 bg-[#1C1917] text-[#F9F6F0] text-[11px] font-mono rounded flex items-center justify-center space-x-1"
                >
                  <Printer className="w-3.5 h-3.5 text-[#C7A97B]" />
                  <span>Pack & Label</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedOrder(o)}
                className="min-h-[40px] px-3 py-1.5 bg-[#F9F6F0] border border-[#E6DFD5] text-[#1C1917] text-[11px] font-mono rounded flex items-center justify-center"
              >
                Inspect
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* ========================================================================= */}
      {/* 2. DESKTOP / LAPTOP TABLE VIEW (>=1024px)                                 */}
      {/* ========================================================================= */}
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
            {filteredOrders.map((o) => (
              <tr key={o.id} className="hover:bg-[#F9F6F0]/60 transition-colors">
                <td className="p-3.5 font-mono font-semibold text-[#1C1917]">
                  <button
                    type="button"
                    onClick={() => setSelectedOrder(o)}
                    className="hover:text-[#C7A97B] text-left block"
                  >
                    {o.id}
                  </button>
                  {o.replacementOrderId && (
                    <span className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-mono bg-amber-100 text-amber-900 border border-amber-300 font-bold">
                      <RotateCcw className="w-2.5 h-2.5 text-amber-700" />
                      <span>REPLACED</span>
                    </span>
                  )}
                  {(o.isReplacement || o.id.endsWith('-REP')) && (
                    <span className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-mono bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold">
                      <ShieldCheck className="w-2.5 h-2.5 text-emerald-700" />
                      <span>REPLACEMENT (৳0)</span>
                    </span>
                  )}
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
                      title="Check delivery success ratio and fraud score on Steadfast"
                    >
                      🛡️ Risk
                    </Link>
                  </div>
                </td>
                <td className="p-3.5">
                  <div className="truncate max-w-xs">{o.items[0]?.title}</div>
                  <span className="text-[10px] text-[#1C1917]/50 font-mono">
                    {o.items.length > 1 ? `+${o.items.length - 1} more items` : o.items[0]?.variant}
                  </span>
                </td>
                <td className="p-3.5 font-mono font-semibold">
                  {formatBdt(o.totalAmount)}
                </td>
                <td className="p-3.5 font-mono">{o.paymentMethod}</td>
                <td className="p-3.5">
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                      o.status === 'PLACED'
                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                        : o.status === 'CONFIRMED'
                        ? 'bg-blue-100 text-blue-900 border border-blue-300'
                        : o.status === 'SHIPPED'
                        ? 'bg-purple-100 text-purple-900 border border-purple-300'
                        : 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                    }`}
                  >
                    {o.status}
                  </span>
                </td>
                <td className="p-3.5">
                  <div className="space-y-1.5">
                    {/* Fraud Risk Indicator Badge */}
                    {o.fraudAnalysis ? (
                      <div>
                        <span
                          className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase shadow-2xs ${
                            o.fraudAnalysis.riskLevel === 'HIGH_RISK' || o.codVerification === 'FLAGGED'
                              ? 'bg-rose-100 text-rose-800 border border-rose-300'
                              : o.fraudAnalysis.riskLevel === 'MEDIUM_RISK'
                              ? 'bg-amber-100 text-amber-800 border border-amber-300'
                              : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                          }`}
                        >
                          {o.fraudAnalysis.riskLevel === 'HIGH_RISK' || o.codVerification === 'FLAGGED' ? (
                            <>
                              <ShieldAlert className="w-3 h-3 text-rose-600 shrink-0" />
                              <span>Fake ({o.fraudAnalysis.riskScore})</span>
                            </>
                          ) : o.fraudAnalysis.riskLevel === 'MEDIUM_RISK' ? (
                            <>
                              <AlertCircle className="w-3 h-3 text-amber-600 shrink-0" />
                              <span>Review ({o.fraudAnalysis.riskScore})</span>
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="w-3 h-3 text-emerald-600 shrink-0" />
                              <span>Safe</span>
                            </>
                          )}
                        </span>
                      </div>
                    ) : o.codVerification === 'FLAGGED' ? (
                      <div>
                        <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-rose-100 text-rose-800 border border-rose-300">
                          <ShieldAlert className="w-3 h-3 text-rose-600 shrink-0" />
                          <span>Flagged</span>
                        </span>
                      </div>
                    ) : null}

                    {/* COD Call Verification Action */}
                    <div>
                      {o.codVerification === 'PENDING' ? (
                        <button
                          type="button"
                          onClick={() => setVerifyingOrder(o)}
                          className="px-2 py-0.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-mono rounded flex items-center space-x-1 transition-colors"
                        >
                          <PhoneCall className="w-3 h-3 text-amber-600" />
                          <span>Verify Call</span>
                        </button>
                      ) : (
                        <span className="text-[10px] font-mono text-emerald-800 font-bold block">
                          {o.codVerification}
                        </span>
                      )}
                    </div>
                  </div>
                </td>
                <td className="p-3.5 text-right space-x-1.5">
                  {o.status === 'PLACED' && (
                    <button
                      type="button"
                      onClick={() => handleAdvanceStatus(o, 'CONFIRMED')}
                      className="px-2.5 py-1 bg-[#1C1917] hover:bg-[#2A2623] text-[#F9F6F0] text-[10px] font-mono uppercase rounded transition-colors"
                    >
                      Confirm Order
                    </button>
                  )}
                  {o.status === 'CONFIRMED' && (
                    <button
                      type="button"
                      onClick={() => handleAdvanceStatus(o, 'PACKED')}
                      className="px-2.5 py-1 bg-[#1C1917] hover:bg-[#2A2623] text-[#F9F6F0] text-[10px] font-mono uppercase rounded transition-colors"
                    >
                      Pack & Box
                    </button>
                  )}
                  {o.status === 'PACKED' && (
                    <Link
                      href="/dispatch"
                      className="px-2.5 py-1 bg-[#C7A97B] hover:bg-[#D4B98D] text-[#141211] text-[10px] font-mono font-bold uppercase rounded transition-colors inline-block"
                    >
                      Dispatch
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedOrder(o)}
                    className="px-2 py-1 bg-[#F9F6F0] hover:bg-[#E6DFD5] border border-[#E6DFD5] text-[#1C1917] text-[10px] font-mono rounded"
                  >
                    View
                  </button>
                  <button
                    type="button"
                    title="Delete Order"
                    onClick={() => setConfirmDeleteOrder(o)}
                    className="p-1 text-stone-400 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 rounded transition-colors inline-flex items-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </>
      )}

      {/* ========================================================================= */}
      {/* 3. SLIDE-OVER INSPECTION DRAWER (LAPTOP & MOBILE ADAPTIVE)                */}
      {/* ========================================================================= */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-sm transition-opacity"
            onClick={() => setSelectedOrder(null)}
          />
          <div className="relative w-full max-w-lg bg-white border-l border-[#E6DFD5] shadow-2xl p-6 overflow-y-auto space-y-6 z-10 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-[#E6DFD5]">
                <div>
                  <span className="text-[10px] uppercase font-mono tracking-wider text-[#C7A97B]">
                    Order Inspection Desk
                  </span>
                  <h2 className="font-serif text-xl font-bold text-[#1C1917]">
                    {selectedOrder.id}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOrder(null)}
                  className="p-1.5 text-[#1C1917]/50 hover:text-[#1C1917]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Customer Card */}
              <div className="p-4 bg-[#F9F6F0] border border-[#E6DFD5] rounded space-y-2 text-xs">
                <div className="flex items-center space-x-2 text-[10px] uppercase font-mono text-[#1C1917]/60 font-semibold">
                  <User className="w-3.5 h-3.5 text-[#C7A97B]" />
                  <span>Recipient & Delivery Address</span>
                </div>
                <div className="font-semibold text-[#1C1917]">{selectedOrder.customerName}</div>
                <div className="flex items-center gap-2">
                  <a href={`tel:${selectedOrder.customerPhone}`} className="text-[#C7A97B] font-mono block">
                    {selectedOrder.customerPhone}
                  </a>
                  <Link
                    href={`/dispatch/steadfast?phone=${selectedOrder.customerPhone}`}
                    className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 flex items-center gap-1 font-semibold"
                  >
                    🛡️ Check Delivery Risk
                  </Link>
                </div>
                <div className="text-[11px] text-[#1C1917]/70 leading-relaxed">
                  {selectedOrder.shippingAddress} · {selectedOrder.district}
                </div>
              </div>

              {/* Repeat Returner Customer Warning */}
              {(() => {
                const prevReturns = getPreviousReturns(selectedOrder);
                if (prevReturns.length === 0) return null;
                return (
                  <div className="p-3 bg-rose-50 border border-rose-300 rounded text-xs font-mono space-y-1">
                    <div className="flex items-center gap-1.5 text-rose-800 font-bold">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>⚠️ REPEAT RETURN WARNING ({prevReturns.length} Previous Return{prevReturns.length > 1 ? 's' : ''})</span>
                    </div>
                    <p className="text-[11px] text-rose-700 font-sans">
                      এই ফোন নাম্বার থেকে আগে রিটার্ন হয়েছে — ডিসপ্যাচের আগে অ্যাডভান্স ডেলিভারি চার্জ নিন অথবা ডাবল-ভেরিফাই করুন:
                    </p>
                    <div className="text-[10px] text-rose-900 space-y-0.5 pt-0.5">
                      {prevReturns.slice(0, 3).map((pr) => (
                        <div key={pr.id}>
                          • <strong>{pr.id}</strong> {pr.returnReason ? `(${pr.returnReason})` : ''}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Linked Replacement Badges */}
              {selectedOrder.replacementOrderId && (
                <div className="p-3 bg-amber-50 border border-amber-300 rounded text-xs font-mono flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <RotateCcw className="w-4 h-4 text-amber-700 shrink-0" />
                    <div>
                      <span className="font-bold text-amber-950 block">Replacement Parcel Issued</span>
                      <span className="text-[10px] text-amber-800">Linked Order: #{selectedOrder.replacementOrderId}</span>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-amber-200 text-amber-900 font-bold text-[10px]">
                    ৳0 COD
                  </span>
                </div>
              )}
              {selectedOrder.parentOrderId && (
                <div className="p-3 bg-emerald-50 border border-emerald-300 rounded text-xs font-mono flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                    <div>
                      <span className="font-bold text-emerald-950 block">Complimentary Replacement Parcel</span>
                      <span className="text-[10px] text-emerald-800">Original Order: #{selectedOrder.parentOrderId}</span>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-emerald-200 text-emerald-900 font-bold text-[10px]">
                    WARRANTY
                  </span>
                </div>
              )}

              {/* Security & Geolocation Intelligence Card */}
              <div className="p-4 bg-white border border-[#E6DFD5] rounded-lg space-y-3 text-xs shadow-xs">
                <div className="flex items-center justify-between border-b border-[#E6DFD5]/60 pb-2.5">
                  <div className="flex items-center space-x-1.5 text-[10px] uppercase font-mono tracking-wider font-bold text-[#1C1917]">
                    <ShieldAlert className="w-4 h-4 text-[#C7A97B]" />
                    <span>Security & Geo Intelligence</span>
                  </div>
                  {/* Risk Badge */}
                  {selectedOrder.fraudAnalysis ? (
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase shadow-2xs ${
                        selectedOrder.fraudAnalysis.riskLevel === 'HIGH_RISK' || selectedOrder.codVerification === 'FLAGGED'
                          ? 'bg-rose-100 text-rose-800 border border-rose-300'
                          : selectedOrder.fraudAnalysis.riskLevel === 'MEDIUM_RISK'
                          ? 'bg-amber-100 text-amber-800 border border-amber-300'
                          : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                      }`}
                    >
                      {selectedOrder.fraudAnalysis.riskLevel.replace('_', ' ')} ({selectedOrder.fraudAnalysis.riskScore}/100)
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-stone-100 text-stone-700">
                      Standard COD
                    </span>
                  )}
                </div>

                {/* Location Mismatch Alert Banner */}
                {selectedOrder.fraudAnalysis?.isLocationMismatch && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-rose-900 text-[11px] font-mono flex items-start space-x-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <strong className="block font-bold">⚠️ Location Mismatch Detected:</strong>
                      Customer stated delivery in <u>{selectedOrder.district}</u>, but device network is located in <u>{selectedOrder.fraudAnalysis.ipCity || 'another region'}</u>!
                    </div>
                  </div>
                )}

                {/* Network & IP Details Grid */}
                <div className="grid grid-cols-2 gap-2 p-2.5 bg-[#F9F6F0] rounded text-[11px] font-mono border border-[#E6DFD5]/60">
                  <div>
                    <span className="text-[9px] uppercase text-[#1C1917]/50 block">Device IP Address</span>
                    <span className="font-semibold text-[#1C1917] truncate block">
                      {selectedOrder.fraudAnalysis?.clientIp || 'Captured on Submit'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] uppercase text-[#1C1917]/50 block">Detected Location</span>
                    <span className="font-semibold text-[#1C1917] truncate block">
                      {selectedOrder.fraudAnalysis?.ipCity
                        ? `${selectedOrder.fraudAnalysis.ipCity}, ${selectedOrder.fraudAnalysis.ipCountry || 'BD'}`
                        : selectedOrder.district || 'Bangladesh'}
                    </span>
                  </div>
                  {selectedOrder.fraudAnalysis?.ipIsp && (
                    <div className="col-span-2 pt-1 border-t border-[#E6DFD5]/40">
                      <span className="text-[9px] uppercase text-[#1C1917]/50 block">Network / ISP</span>
                      <span className="text-[#1C1917]/80 truncate block">{selectedOrder.fraudAnalysis.ipIsp}</span>
                    </div>
                  )}
                </div>

                {/* Triggered Reasons List (if any) */}
                {selectedOrder.fraudAnalysis?.reasons && selectedOrder.fraudAnalysis.reasons.length > 0 && (
                  <div className="space-y-1.5 p-2.5 bg-amber-50/50 border border-amber-200/60 rounded">
                    <span className="text-[9px] uppercase font-mono text-amber-900 font-bold block">
                      Audit Risk Factors ({selectedOrder.fraudAnalysis.reasons.length}):
                    </span>
                    <ul className="space-y-1 text-[11px] font-mono text-stone-700">
                      {selectedOrder.fraudAnalysis.reasons.map((r, idx) => (
                        <li key={idx} className="flex items-start space-x-1.5">
                          <span className="text-amber-600 font-bold">•</span>
                          <span>{r}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 100% Free Google Maps Pin Buttons */}
                {(() => {
                  const cleanFallbackAddr = (selectedOrder.shippingAddress || '')
                    .replace(/[#&/\\;:]+/g, ' ')
                    .replace(/\s+/g, ' ')
                    .trim();
                  const fallbackDistrict =
                    selectedOrder.district === 'Inside Dhaka' || cleanFallbackAddr.toLowerCase().includes('dhaka')
                      ? 'Dhaka'
                      : selectedOrder.district === 'Outside Dhaka'
                      ? ''
                      : selectedOrder.district || '';
                  const fallbackAddressQuery = encodeURIComponent(
                    [cleanFallbackAddr, fallbackDistrict, 'Bangladesh'].filter(Boolean).join(', '),
                  );
                  const effectiveAddressMapsUrl =
                    selectedOrder.fraudAnalysis?.addressMapsUrl ||
                    `https://www.google.com/maps/search/?api=1&query=${fallbackAddressQuery}`;

                  return (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 font-mono text-[11px]">
                      {selectedOrder.fraudAnalysis?.ipMapsUrl ? (
                        <a
                          href={selectedOrder.fraudAnalysis.ipMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-2 bg-white hover:bg-stone-50 text-stone-800 border border-stone-300 rounded font-semibold flex flex-col items-center justify-center shadow-2xs transition-colors text-center"
                        >
                          <div className="flex items-center space-x-1.5 text-stone-900 font-bold">
                            <MapPin className="w-3.5 h-3.5 text-rose-600" />
                            <span>Device IP on Maps ↗</span>
                          </div>
                          <span className="text-[9px] text-stone-500 font-normal">
                            (Broadband / Network Tower)
                          </span>
                        </a>
                      ) : (
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                            (fallbackDistrict || 'Bangladesh') + ', Bangladesh',
                          )}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-2 bg-white hover:bg-stone-50 text-stone-800 border border-stone-300 rounded font-semibold flex flex-col items-center justify-center shadow-2xs transition-colors text-center"
                        >
                          <div className="flex items-center space-x-1.5 text-stone-900 font-bold">
                            <MapPin className="w-3.5 h-3.5 text-rose-600" />
                            <span>District on Maps ↗</span>
                          </div>
                          <span className="text-[9px] text-stone-500 font-normal">
                            ({selectedOrder.district || 'Regional City'})
                          </span>
                        </a>
                      )}

                      <a
                        href={effectiveAddressMapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-2 bg-white hover:bg-stone-50 text-stone-800 border border-stone-300 rounded font-semibold flex flex-col items-center justify-center shadow-2xs transition-colors text-center"
                      >
                        <div className="flex items-center space-x-1.5 text-stone-900 font-bold">
                          <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Delivery Address on Maps ↗</span>
                        </div>
                        <span className="text-[9px] text-stone-500 font-normal">
                          (Customer's Stated Street / Home)
                        </span>
                      </a>
                    </div>
                  );
                })()}

                {/* 1-Click WhatsApp Quick Verification */}
                <div className="pt-1">
                  <a
                    href={`https://wa.me/${selectedOrder.customerPhone.replace(/\D/g, '').replace(/^0/, '880')}?text=${encodeURIComponent(
                      `Hi ${selectedOrder.customerName}, this is SEYVEN Concierge. We are preparing Order #${selectedOrder.id} (${formatBdt(
                        selectedOrder.totalAmount,
                      )}) for delivery at ${selectedOrder.shippingAddress}. Kindly reply to confirm your shipment.`,
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded font-mono text-[11px] font-bold flex items-center justify-center space-x-1.5 transition-colors"
                  >
                    <MessageCircle className="w-3.5 h-3.5 text-emerald-700" />
                    <span>WhatsApp 1-Click Verify</span>
                  </a>
                </div>
              </div>

              {/* Courier Consignment Tracking Badge & Manual Attachment */}
              <div className="space-y-2">
                {isEditingConsignment ? (
                  <div className="p-3 bg-white border border-[#C7A97B] rounded text-xs font-mono space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase text-[#1C1917]">
                        Attach / Edit Courier Consignment ID
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsEditingConsignment(false)}
                        className="text-stone-400 hover:text-stone-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setEditCourier('Pathao')}
                        className={`py-1 px-2 text-[10px] font-bold rounded ${
                          editCourier === 'Pathao' ? 'bg-rose-900 text-white' : 'bg-stone-100 text-stone-700'
                        }`}
                      >
                        Pathao
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditCourier('Steadfast')}
                        className={`py-1 px-2 text-[10px] font-bold rounded ${
                          editCourier === 'Steadfast' ? 'bg-emerald-900 text-white' : 'bg-stone-100 text-stone-700'
                        }`}
                      >
                        Steadfast
                      </button>
                    </div>

                    <input
                      type="text"
                      value={editConsignmentId}
                      onChange={(e) => setEditConsignmentId(e.target.value)}
                      placeholder="Paste Consignment ID (e.g. 68XXXXXX)"
                      className="w-full px-2.5 py-1.5 border border-[#E6DFD5] rounded text-xs font-mono focus:outline-none focus:border-[#C7A97B]"
                      autoFocus
                    />

                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setIsEditingConsignment(false)}
                        className="px-3 py-1 bg-stone-100 text-stone-700 text-[11px] rounded"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isSavingConsignment}
                        onClick={() => handleSaveConsignment(selectedOrder)}
                        className="px-3.5 py-1 bg-[#1C1917] text-[#C7A97B] text-[11px] font-bold rounded flex items-center gap-1 disabled:opacity-50"
                      >
                        <Check className="w-3 h-3" />
                        <span>{isSavingConsignment ? 'Saving...' : 'Save Tracking'}</span>
                      </button>
                    </div>
                  </div>
                ) : selectedOrder.consignmentId ? (
                  <div className="p-3 bg-emerald-50/80 border border-emerald-200 rounded flex items-center justify-between text-xs font-mono">
                    <div>
                      <span className="text-[10px] text-emerald-800 uppercase block font-bold">
                        {selectedOrder.courier || 'Pathao'} Consignment
                      </span>
                      <span className="font-bold text-emerald-950">#{selectedOrder.consignmentId}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingConsignment(true);
                          setEditConsignmentId(selectedOrder.consignmentId || '');
                          setEditCourier((selectedOrder.courier?.toLowerCase().includes('steadfast') ? 'Steadfast' : 'Pathao') as any);
                        }}
                        className="px-2 py-1 bg-white hover:bg-stone-100 border border-emerald-300 text-stone-700 rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Edit2 className="w-2.5 h-2.5 text-[#C7A97B]" />
                        <span>Edit ID</span>
                      </button>
                      <a
                        href={selectedOrder.courierTrackingUrl || `https://merchant.pathao.com/tracking?consignment_id=${selectedOrder.consignmentId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded text-[11px] font-semibold flex items-center gap-1 transition-colors"
                      >
                        <span>Track</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 bg-[#FAF8F5] border border-[#E6DFD5] rounded flex items-center justify-between text-xs font-mono">
                    <div>
                      <span className="text-[10px] text-stone-600 uppercase block font-bold">Courier Tracking ID</span>
                      <span className="text-stone-400">Not attached yet</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditingConsignment(true);
                        setEditConsignmentId('');
                        setEditCourier((selectedOrder.courier?.toLowerCase().includes('steadfast') ? 'Steadfast' : 'Pathao') as any);
                      }}
                      className="px-2.5 py-1 bg-[#1C1917] hover:bg-[#2A2623] text-[#C7A97B] rounded text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Edit2 className="w-3 h-3" />
                      <span>+ Attach Consignment ID</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Reseller / Importer Dropship Dispatch Panel (Separated from In-House) */}
              <div className="space-y-2">
                {selectedOrder.fulfillmentChannel === 'RESELLER' && !isResellerOpen ? (
                  <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded space-y-2 text-xs font-mono">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-amber-900 font-bold">
                        <Building2 className="w-3.5 h-3.5 text-[#8C6D3B]" />
                        <span>RESELLER · {selectedOrder.supplierName}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => openResellerPanel(selectedOrder)}
                        className="px-2 py-0.5 bg-white border border-amber-300 text-amber-900 rounded text-[10px] font-semibold cursor-pointer"
                      >
                        Edit Reseller
                      </button>
                    </div>
                    {selectedOrder.supplierOrderRef && (
                      <div className="text-[11px] text-stone-600">
                        Supplier Ref: <span className="font-bold text-stone-900">{selectedOrder.supplierOrderRef}</span>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-amber-200/70 text-[11px]">
                      <div>Product: {formatBdt(Number(selectedOrder.supplierProductCostBdt || 0))}</div>
                      <div>Delivery: {formatBdt(Number(selectedOrder.supplierDeliveryFeeBdt || 0))}</div>
                      <div>Packaging: {formatBdt(Number(selectedOrder.supplierPackagingFeeBdt || 0))}</div>
                      <div className="font-bold text-emerald-800">
                        Net Profit: {formatBdt(Number(selectedOrder.resellerProfitBdt || 0))}
                      </div>
                    </div>
                  </div>
                ) : !isResellerOpen ? (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopyForSupplier(selectedOrder)}
                      className="flex-1 py-2 px-3 bg-white hover:bg-[#FAF8F5] border border-[#E6DFD5] text-[#1C1917] rounded text-[11px] font-mono font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {copiedForSupplier ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-[#C7A97B]" />}
                      <span>{copiedForSupplier ? 'Copied for Supplier' : 'Copy Customer Info'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openResellerPanel(selectedOrder)}
                      className="flex-1 py-2 px-3 bg-[#FAF8F5] hover:bg-amber-50 border border-[#C7A97B]/60 text-[#8C6D3B] rounded text-[11px] font-mono font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      <span>Dispatch via Reseller</span>
                    </button>
                  </div>
                ) : (
                  <div className="p-3.5 bg-[#FAF8F5] border border-[#C7A97B] rounded space-y-2.5 text-xs font-mono">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase text-[#8C6D3B] flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5" />
                        <span>Reseller / Supplier Dispatch</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyForSupplier(selectedOrder)}
                        className="px-2 py-0.5 bg-white border border-[#E6DFD5] rounded text-[10px] flex items-center gap-1 cursor-pointer"
                      >
                        <Copy className="w-3 h-3 text-[#C7A97B]" />
                        <span>{copiedForSupplier ? 'Copied!' : 'Copy Info'}</span>
                      </button>
                    </div>

                    {/* Quick Supplier Chips */}
                    <div className="flex flex-wrap gap-1.5">
                      {knownSuppliers.map((sup) => (
                        <button
                          key={sup}
                          type="button"
                          onClick={() => setResellerSupplier(sup)}
                          className={`px-2 py-0.5 rounded text-[10px] border cursor-pointer ${
                            resellerSupplier === sup
                              ? 'bg-[#1C1917] text-[#C7A97B] border-[#1C1917] font-bold'
                              : 'bg-white text-stone-700 border-[#E6DFD5]'
                          }`}
                        >
                          {sup}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-stone-500 block mb-0.5">Supplier Name</label>
                        <input
                          type="text"
                          value={resellerSupplier}
                          onChange={(e) => setResellerSupplier(e.target.value)}
                          placeholder="e.g. Azan Wholesale"
                          className="w-full px-2.5 py-1.5 bg-white border border-[#E6DFD5] rounded text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-stone-500 block mb-0.5">Supplier Order ID</label>
                        <input
                          type="text"
                          value={resellerRef}
                          onChange={(e) => setResellerRef(e.target.value)}
                          placeholder="ORD-20261203-..."
                          className="w-full px-2.5 py-1.5 bg-white border border-[#E6DFD5] rounded text-xs"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="text-[10px] text-stone-500 block mb-0.5">Product (৳)</label>
                        <input
                          type="number"
                          value={resellerProductCost}
                          onChange={(e) => setResellerProductCost(e.target.value)}
                          placeholder="330"
                          className="w-full px-2 py-1.5 bg-white border border-[#E6DFD5] rounded text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-stone-500 block mb-0.5">Delivery (৳)</label>
                        <input
                          type="number"
                          value={resellerDeliveryFee}
                          onChange={(e) => setResellerDeliveryFee(e.target.value)}
                          placeholder="80"
                          className="w-full px-2 py-1.5 bg-white border border-[#E6DFD5] rounded text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-stone-500 block mb-0.5">Packaging (৳)</label>
                        <input
                          type="number"
                          value={resellerPackagingFee}
                          onChange={(e) => setResellerPackagingFee(e.target.value)}
                          placeholder="15"
                          className="w-full px-2 py-1.5 bg-white border border-[#E6DFD5] rounded text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-[10px] text-stone-500 block mb-0.5">Courier Consignment ID (from Supplier)</label>
                      <input
                        type="text"
                        value={resellerTrackingCode}
                        onChange={(e) => setResellerTrackingCode(e.target.value)}
                        placeholder="e.g. DA031226H84M6L"
                        className="w-full px-2.5 py-1.5 bg-white border border-[#E6DFD5] rounded text-xs"
                      />
                    </div>

                    {/* Live Profit Calculation Preview */}
                    {(() => {
                      const totalCost =
                        Number(resellerProductCost || 0) +
                        Number(resellerDeliveryFee || 0) +
                        Number(resellerPackagingFee || 0);
                      const netProfit = selectedOrder.totalAmount - totalCost;
                      return (
                        <div className={`p-2 rounded text-[11px] flex items-center justify-between ${
                          netProfit < 50 ? 'bg-rose-50 text-rose-800 border border-rose-200' : 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                        }`}>
                          <span>COD: {formatBdt(selectedOrder.totalAmount)} − Cost: {formatBdt(totalCost)}</span>
                          <span className="font-bold">Net Profit: {formatBdt(netProfit)}</span>
                        </div>
                      );
                    })()}

                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setIsResellerOpen(false)}
                        className="px-3 py-1.5 bg-stone-100 text-stone-700 rounded text-[11px] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isSavingReseller}
                        onClick={() => handleSaveReseller(selectedOrder)}
                        className="px-3.5 py-1.5 bg-[#1C1917] text-[#C7A97B] font-bold rounded text-[11px] flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        <span>{isSavingReseller ? 'Saving...' : 'Save Reseller Dispatch'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Items List */}
              <div className="space-y-2">
                <span className="text-[10px] uppercase font-mono text-[#1C1917]/60 font-semibold block">
                  Curation Items ({selectedOrder.items.length})
                </span>
                <div className="border border-[#E6DFD5] rounded divide-y divide-[#E6DFD5] text-xs">
                  {selectedOrder.items.map((it) => (
                    <div key={it.id} className="p-3 flex items-center justify-between">
                      <div>
                        <div className="font-medium text-[#1C1917]">{it.title}</div>
                        <div className="text-[10px] text-[#1C1917]/60 font-mono">
                          SKU: {it.sku} · Qty: {it.quantity}
                        </div>
                      </div>
                      <div className="font-mono font-semibold">{formatBdt(it.totalPrice)}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Financial Breakdown */}
              <div className="p-4 bg-[#F9F6F0] border border-[#E6DFD5] rounded text-xs font-mono space-y-1.5">
                <div className="flex justify-between">
                  <span>Subtotal:</span>
                  <span>{formatBdt(selectedOrder.subtotal)}</span>
                </div>
                {selectedOrder.discount > 0 && (
                  <div className="flex justify-between text-emerald-800 font-bold">
                    <span>Privilege Courtesy Discount:</span>
                    <span>-{formatBdt(selectedOrder.discount)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Delivery Fee:</span>
                  <span>{formatBdt(selectedOrder.deliveryFee)}</span>
                </div>
                <div className="flex justify-between font-bold text-sm text-[#1C1917] pt-2 border-t border-[#E6DFD5]">
                  <span>Collectible Total:</span>
                  <span>{formatBdt(selectedOrder.totalAmount)}</span>
                </div>
              </div>
            </div>

            {/* Advance Status Controls */}
            <div className="pt-4 border-t border-[#E6DFD5] space-y-2">
              <span className="text-[10px] uppercase font-mono text-[#1C1917]/50 block">
                Advance Pipeline State
              </span>
              <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                {selectedOrder.status === 'PLACED' && (
                  <button
                    type="button"
                    onClick={() => handleAdvanceStatus(selectedOrder, 'CONFIRMED')}
                    className="w-full py-2.5 bg-[#1C1917] text-[#F9F6F0] rounded font-semibold"
                  >
                    Confirm Order
                  </button>
                )}
                {selectedOrder.status === 'CONFIRMED' && (
                  <button
                    type="button"
                    onClick={() => handleAdvanceStatus(selectedOrder, 'PACKED')}
                    className="w-full py-2.5 bg-[#1C1917] text-[#F9F6F0] rounded font-semibold"
                  >
                    Pack in Warehouse
                  </button>
                )}
                {selectedOrder.status === 'PACKED' && (
                  <>
                    <button
                      type="button"
                      disabled={isBookingPathao}
                      onClick={() => handleBookWithPathao(selectedOrder)}
                      className="w-full py-2.5 bg-[#1C1917] hover:bg-[#2A2623] text-[#F9F6F0] rounded font-semibold flex items-center justify-center space-x-1.5 transition-colors disabled:opacity-50"
                    >
                      <Send className={`w-3.5 h-3.5 text-[#C7A97B] ${isBookingPathao ? 'animate-pulse' : ''}`} />
                      <span>{isBookingPathao ? 'Connecting Pathao...' : 'Book with Pathao'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdvanceStatus(selectedOrder, 'SHIPPED')}
                      className="w-full py-2.5 bg-[#C7A97B]/20 hover:bg-[#C7A97B]/30 border border-[#C7A97B] text-[#141211] font-semibold rounded text-xs"
                    >
                      Manual Mark Shipped
                    </button>
                  </>
                )}
                {selectedOrder.status === 'SHIPPED' && !isMarkingReturn && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleAdvanceStatus(selectedOrder, 'DELIVERED')}
                      className="w-full py-2.5 bg-emerald-800 hover:bg-emerald-700 text-white font-bold rounded cursor-pointer"
                    >
                      Mark Delivered
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMarkReturnReason('');
                        setMarkReturnLoss('');
                        setMarkReturnDate(new Date().toISOString().slice(0, 10));
                        setMarkReturnRsId('');
                        setMarkReturnCourierStatus('Return In Transit');
                        setIsMarkingReturn(true);
                      }}
                      className="w-full py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 font-bold rounded cursor-pointer"
                    >
                      Mark Returned (RTO)
                    </button>
                  </>
                )}
                {selectedOrder.status === 'SHIPPED' && isMarkingReturn && (
                  <div className="col-span-2 p-3 bg-rose-50/70 border border-rose-200 rounded space-y-2">
                    <div className="text-[11px] font-bold text-rose-900 uppercase">
                      Mark Parcel as Returned (Not Received Yet)
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[9px] text-rose-800 block mb-0.5">Return Date (Courier)</label>
                        <input
                          type="date"
                          value={markReturnDate}
                          onChange={(e) => setMarkReturnDate(e.target.value)}
                          className="w-full px-2 py-1.5 bg-white border border-rose-200 rounded text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[9px] text-rose-800 block mb-0.5">Return ID (e.g. RS...)</label>
                        <input
                          type="text"
                          value={markReturnRsId}
                          onChange={(e) => setMarkReturnRsId(e.target.value)}
                          placeholder="RS181226WGSFY7"
                          className="w-full px-2 py-1.5 bg-white border border-rose-200 rounded text-xs"
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      value={markReturnCourierStatus}
                      onChange={(e) => setMarkReturnCourierStatus(e.target.value)}
                      placeholder="Current Status (e.g. Return In Transit)"
                      className="w-full px-2.5 py-1.5 bg-white border border-rose-200 rounded text-xs"
                    />
                    <input
                      type="text"
                      value={markReturnReason}
                      onChange={(e) => setMarkReturnReason(e.target.value)}
                      placeholder="Return Reason (e.g. Paid Return - Nibe na)"
                      className="w-full px-2.5 py-1.5 bg-white border border-rose-200 rounded text-xs"
                    />
                    <input
                      type="number"
                      value={markReturnLoss}
                      onChange={(e) => setMarkReturnLoss(e.target.value)}
                      placeholder="Net Courier Loss ৳ (Optional — invoice asle diben)"
                      className="w-full px-2.5 py-1.5 bg-white border border-rose-200 rounded text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setIsMarkingReturn(false)}
                        className="px-3 py-1 bg-white border border-stone-200 text-stone-700 rounded text-[11px] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isSavingReturn}
                        onClick={async () => {
                          setIsSavingReturn(true);
                          try {
                            const res = await updateOrderReturn(selectedOrder.id, {
                              returnReceiptStatus: 'NOT_RECEIVED',
                              returnReason: markReturnReason.trim() || 'Courier Return',
                              ...(markReturnDate ? { returnedAt: markReturnDate } : {}),
                              ...(markReturnRsId.trim() ? { returnConsignmentId: markReturnRsId.trim() } : {}),
                              ...(markReturnCourierStatus.trim() ? { returnCourierStatus: markReturnCourierStatus.trim() } : {}),
                              ...(markReturnLoss !== '' ? { returnNetLossBdt: Number(markReturnLoss) } : {}),
                            });
                            if (!res.success) {
                              showToast(`⚠️ ${res.message || 'Failed to mark returned'}`);
                              return;
                            }
                            setSelectedOrder((prev) =>
                              prev ? {
                                ...prev,
                                status: 'RETURNED',
                                returnReceiptStatus: 'NOT_RECEIVED',
                                returnReason: markReturnReason.trim() || 'Courier Return',
                                returnedAt: markReturnDate || new Date().toISOString(),
                                returnConsignmentId: markReturnRsId.trim() || null,
                                returnCourierStatus: markReturnCourierStatus.trim() || 'Return In Transit',
                              } : null,
                            );
                            setIsMarkingReturn(false);
                            showToast(`📦 ${selectedOrder.id} marked RETURNED & added to Return Products (/returns).`);
                          } finally {
                            setIsSavingReturn(false);
                          }
                        }}
                        className="px-3 py-1 bg-rose-700 text-white font-bold rounded text-[11px] cursor-pointer disabled:opacity-50"
                      >
                        {isSavingReturn ? 'Saving...' : 'Confirm Return'}
                      </button>
                    </div>
                  </div>
                )}
                {(selectedOrder.status === 'DELIVERED' || selectedOrder.status === 'SHIPPED') && (
                  <button
                    type="button"
                    onClick={() => setIsReplacementModalOpen(true)}
                    className="w-full py-2.5 bg-[#1C1917] hover:bg-[#2A2623] text-[#C7A97B] border border-[#C7A97B]/50 font-bold rounded flex items-center justify-center space-x-1.5 transition-all shadow-sm col-span-2 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Issue Complimentary Replacement</span>
                  </button>
                )}
              </div>
            </div>

            {/* Danger Zone: Permanent Delete */}
            <div className="pt-4 border-t border-rose-200 space-y-2">
              <span className="text-[10px] uppercase font-mono text-rose-600 font-bold block tracking-wider">
                Danger Zone
              </span>
              <button
                type="button"
                onClick={() => setConfirmDeleteOrder(selectedOrder)}
                className="w-full py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded font-semibold text-xs flex items-center justify-center space-x-1.5 transition-colors font-mono"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                <span>Delete Order Permanently</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 4. COD PHONE VERIFICATION MODAL                                           */}
      {/* ========================================================================= */}
      {verifyingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white border border-[#E6DFD5] max-w-md w-full p-6 rounded-lg space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-[#E6DFD5]">
              <div className="flex items-center space-x-2">
                <PhoneCall className="w-4 h-4 text-amber-500" />
                <h3 className="font-serif text-base font-bold text-[#1C1917]">
                  COD Customer Call Verification
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setVerifyingOrder(null)}
                className="p-1 text-[#1C1917]/50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-[#F9F6F0] border border-[#E6DFD5] rounded text-xs space-y-1">
              <div>Customer: <span className="font-semibold">{verifyingOrder.customerName}</span></div>
              <div>Phone: <a href={`tel:${verifyingOrder.customerPhone}`} className="text-[#C7A97B] font-mono font-bold hover:underline">{verifyingOrder.customerPhone} (Click to Call)</a></div>
              <div>Collectible: <span className="font-mono font-bold">{formatBdt(verifyingOrder.totalAmount)}</span></div>
              <div className="text-[11px] text-[#1C1917]/70">{verifyingOrder.shippingAddress}</div>
            </div>

            <div className="space-y-1 text-xs font-mono">
              <label className="text-[10px] uppercase text-[#1C1917]/60 block">Operator Call Log Notes</label>
              <textarea
                rows={3}
                value={callNotes}
                onChange={(e) => setCallNotes(e.target.value)}
                placeholder="e.g. Customer acknowledged order and confirmed evening delivery at Gulshan residence."
                className="w-full p-2 bg-[#F9F6F0] border border-[#E6DFD5] rounded focus:border-[#C7A97B] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs font-mono pt-2">
              <button
                type="button"
                onClick={() => handleConfirmVerification('FAILED')}
                className="py-2.5 bg-rose-50 text-rose-800 border border-rose-200 rounded font-semibold"
              >
                Call Unreachable
              </button>
              <button
                type="button"
                onClick={() => handleConfirmVerification('VERIFIED')}
                className="py-2.5 bg-[#1C1917] text-[#F9F6F0] rounded font-bold uppercase tracking-wider"
              >
                Confirm Order
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* 5. CONFIRM DELETE PERMANENTLY MODAL                                       */}
      {/* ========================================================================= */}
      {confirmDeleteOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white border border-rose-200 max-w-md w-full p-6 rounded-lg space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-rose-100">
              <div className="flex items-center space-x-2 text-rose-600">
                <AlertCircle className="w-5 h-5 text-rose-600" />
                <h3 className="font-serif text-base font-bold text-[#1C1917]">
                  Delete Order Permanently
                </h3>
              </div>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setConfirmDeleteOrder(null)}
                className="p-1 text-[#1C1917]/50 hover:text-[#1C1917]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-stone-600 leading-relaxed font-sans">
              Are you sure you want to permanently delete order{' '}
              <strong className="text-stone-900 font-mono font-bold">
                {confirmDeleteOrder.orderNumber || confirmDeleteOrder.id}
              </strong>{' '}
              ({confirmDeleteOrder.customerName})? This will purge the order and all related items from the database. This action <strong className="text-rose-600 font-semibold">cannot be undone</strong>.
            </p>

            <div className="p-3 bg-stone-50 border border-stone-200 rounded text-xs space-y-1 font-mono">
              <div>Customer: <span className="font-semibold text-stone-800">{confirmDeleteOrder.customerName}</span></div>
              <div>Phone: <span className="font-semibold text-stone-800">{confirmDeleteOrder.customerPhone}</span></div>
              <div>Amount: <span className="font-semibold text-stone-800">{formatBdt(confirmDeleteOrder.totalAmount)}</span></div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs font-mono pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setConfirmDeleteOrder(null)}
                className="py-2.5 bg-stone-100 hover:bg-stone-200 text-stone-700 border border-stone-200 rounded font-semibold transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => handleDeleteOrder(confirmDeleteOrder)}
                className="py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded font-bold uppercase tracking-wider flex items-center justify-center space-x-1.5 transition-colors disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeleting ? 'Deleting...' : 'Delete Permanently'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Assisted Order Booking Desk (F-Commerce / WhatsApp / Phone) */}
      <ManualOrderModal
        isOpen={isManualOrderOpen}
        onClose={() => setIsManualOrderOpen(false)}
        onOrderCreated={(orderId, consignmentId) => {
          if (consignmentId) {
            showToast(`✅ Order ${orderId} created & dispatched with Pathao (Consignment: #${consignmentId})!`);
          } else {
            showToast(`✅ Order ${orderId} booked & confirmed!`);
          }
          refreshOrders();
        }}
      />

      {/* Complimentary Replacement & Brand Recovery Desk */}
      {selectedOrder && (
        <ReplacementOrderModal
          isOpen={isReplacementModalOpen}
          onClose={() => setIsReplacementModalOpen(false)}
          sourceOrder={selectedOrder}
          onSuccess={(newOrder) => {
            showToast(`✅ Complimentary Replacement #${newOrder.id} dispatched to Warehouse (৳0 COD)!`);
            setSelectedOrder(null);
            refreshOrders();
          }}
        />
      )}
    </div>
  );
}
