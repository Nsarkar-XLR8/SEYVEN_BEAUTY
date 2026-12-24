'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  RotateCcw,
  RefreshCw,
  Download,
  Printer,
  CheckCircle2,
  ExternalLink,
  AlertTriangle,
  PackageCheck,
  Truck,
  Edit2,
  Check,
  ArrowRight,
} from 'lucide-react';
import { useAdmin } from '@/context/admin-context';
import { formatBdt } from '@/lib/formatters';
import { AdminOrder } from '@/types/admin';

function resolveCourierType(order: AdminOrder): 'Pathao' | 'Steadfast' {
  const c = (order.courier || '').toLowerCase();
  const cid = (order.consignmentId || '').toLowerCase();
  if (c.includes('steadfast') || cid.startsWith('sf')) return 'Steadfast';
  return 'Pathao';
}

function getReturnDateSource(order: AdminOrder): string {
  return order.returnedAt || order.updatedAt || order.createdAt || '';
}

function getDaysPending(dateStr?: string | null): number {
  if (!dateStr) return 0;
  const parsed = new Date(dateStr);
  if (isNaN(parsed.getTime())) return 0;
  const now = new Date();
  const returnMidnight = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.max(0, Math.floor((todayMidnight - returnMidnight) / 86400000));
}

function toInputDate(dateStr?: string | null): string {
  if (!dateStr) return new Date().toISOString().slice(0, 10);
  const parsed = new Date(dateStr);
  if (isNaN(parsed.getTime())) return new Date().toISOString().slice(0, 10);
  return parsed.toISOString().slice(0, 10);
}

function formatDisplayDate(dateStr?: string | null): string {
  if (!dateStr) return 'N/A';
  const parsed = new Date(dateStr);
  if (isNaN(parsed.getTime())) return String(dateStr);
  return parsed.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function escapeCsvCell(val: string | number): string {
  const str = String(val ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export default function ReturnProductsPage() {
  const { orders, updateOrderReturn, syncCourierReturns, isSyncingOrders } = useAdmin();

  const [courierFilter, setCourierFilter] = useState<'ALL' | 'Pathao' | 'Steadfast'>('ALL');
  const [receiptFilter, setReceiptFilter] = useState<'NOT_RECEIVED' | 'RECEIVED' | 'ALL'>('NOT_RECEIVED');
  const [isSyncingCourier, setIsSyncingCourier] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // Return details & 1-field Net Courier Loss editor state
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [editLossValue, setEditLossValue] = useState('');
  const [editReasonValue, setEditReasonValue] = useState('');
  const [editReturnDateValue, setEditReturnDateValue] = useState('');
  const [editRsIdValue, setEditRsIdValue] = useState('');
  const [editStatusValue, setEditStatusValue] = useState('');

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4500);
  };

  const returnedOrders = orders.filter((o) => o.status === 'RETURNED');
  const notReceivedOrders = returnedOrders.filter((o) => (o.returnReceiptStatus || 'NOT_RECEIVED') !== 'RECEIVED');
  const receivedOrders = returnedOrders.filter((o) => o.returnReceiptStatus === 'RECEIVED');

  const pathaoPendingCount = notReceivedOrders.filter((o) => resolveCourierType(o) === 'Pathao').length;
  const steadfastPendingCount = notReceivedOrders.filter((o) => resolveCourierType(o) === 'Steadfast').length;
  const totalNetLoss = returnedOrders.reduce((s, o) => s + Number(o.returnNetLossBdt || 0), 0);

  const filteredOrders = returnedOrders.filter((o) => {
    const matchesCourier = courierFilter === 'ALL' ? true : resolveCourierType(o) === courierFilter;
    const isReceived = o.returnReceiptStatus === 'RECEIVED';
    const matchesReceipt =
      receiptFilter === 'ALL'
        ? true
        : receiptFilter === 'RECEIVED'
        ? isReceived
        : !isReceived;
    return matchesCourier && matchesReceipt;
  });

  const openEditor = (o: AdminOrder) => {
    setEditingOrderId(o.id);
    setEditLossValue(o.returnNetLossBdt != null ? String(o.returnNetLossBdt) : '');
    setEditReasonValue(o.returnReason || '');
    setEditReturnDateValue(toInputDate(getReturnDateSource(o)));
    setEditRsIdValue(o.returnConsignmentId || '');
    setEditStatusValue(o.returnCourierStatus || 'Return In Transit');
  };

  const handleSyncCourier = async () => {
    setIsSyncingCourier(true);
    try {
      const res = await syncCourierReturns();
      showToast(`🔄 Checked ${res.checked} shipped parcel(s). Updated ${res.updated} status(es).`);
    } finally {
      setIsSyncingCourier(false);
    }
  };

  const handleMarkReceived = async (order: AdminOrder) => {
    setUpdatingId(order.id);
    try {
      const res = await updateOrderReturn(order.id, { returnReceiptStatus: 'RECEIVED' });
      if (!res.success) {
        showToast(`⚠️ ${res.message || 'Failed to mark received'}`);
        return;
      }
      showToast(`✅ ${order.id} marked as Received at Warehouse.`);
    } finally {
      setUpdatingId(null);
    }
  };

  const handleMarkClaimed = async (order: AdminOrder) => {
    setUpdatingId(order.id);
    try {
      const res = await updateOrderReturn(order.id, { returnReceiptStatus: 'CLAIMED' });
      if (!res.success) {
        showToast(`⚠️ ${res.message || 'Failed to mark claimed'}`);
        return;
      }
      showToast(`📋 ${order.id} marked as Claimed with ${resolveCourierType(order)}.`);
    } finally {
      setUpdatingId(null);
    }
  };

  const handleSaveDetails = async (order: AdminOrder) => {
    setUpdatingId(order.id);
    try {
      const res = await updateOrderReturn(order.id, {
        returnNetLossBdt: editLossValue !== '' ? Number(editLossValue) : 0,
        returnReason: editReasonValue.trim() || undefined,
        returnedAt: editReturnDateValue || undefined,
        returnConsignmentId: editRsIdValue.trim(),
        returnCourierStatus: editStatusValue.trim() || 'Return In Transit',
      });
      if (!res.success) {
        showToast(`⚠️ ${res.message || 'Failed to save return details'}`);
        return;
      }
      setEditingOrderId(null);
      showToast(`✅ Saved return details & loss for ${order.id}.`);
    } finally {
      setUpdatingId(null);
    }
  };

  // Separate Excel (UTF-8 BOM CSV) Download per Courier — STRICTLY "Not Received" parcels only, privacy-safe 8 columns
  const handleDownloadExcel = (targetCourier: 'Pathao' | 'Steadfast') => {
    const list = notReceivedOrders.filter((o) => resolveCourierType(o) === targetCourier);
    if (list.length === 0) {
      showToast(`ℹ️ No unreceived ${targetCourier} return parcels to export.`);
      return;
    }

    const headers = [
      'Consignment ID',
      'Return Consignment ID',
      'Order ID',
      'Return Date',
      'Days Pending',
      'Current Status',
      'Product & Qty',
      'Return Reason',
    ];

    const rows = list.map((o) => {
      const dateSrc = getReturnDateSource(o);
      const formattedDate = formatDisplayDate(dateSrc);
      const daysPending = getDaysPending(dateSrc);
      const productsSummary = (o.items || [])
        .map((it) => `${it.title}${it.variant ? ` (${it.variant})` : ''} x${it.quantity}`)
        .join(' | ');

      return [
        escapeCsvCell(o.consignmentId || 'N/A'),
        escapeCsvCell(o.returnConsignmentId || 'Pending RS'),
        escapeCsvCell(o.id),
        escapeCsvCell(formattedDate),
        daysPending, // Pure integer so Excel can sort numerically!
        escapeCsvCell(o.returnCourierStatus || 'Return In Transit'),
        escapeCsvCell(productsSummary),
        escapeCsvCell(o.returnReason || 'Courier Return'),
      ].join(',');
    });

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${targetCourier.toLowerCase()}-unreceived-returns-${dateStamp}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast(`📥 Downloaded ${targetCourier} Excel (${list.length} unreceived parcel${list.length > 1 ? 's' : ''}).`);
  };

  return (
    <div className="space-y-6 select-none">
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 p-4 rounded bg-[#1C1917] text-[#C7A97B] font-mono text-xs font-bold shadow-2xl flex items-center gap-2 border border-[#C7A97B]/40 print:hidden">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E6DFD5]">
        <div>
          <div className="flex items-center space-x-2 text-[10px] uppercase font-mono tracking-[0.25em] text-[#C7A97B] font-semibold mb-1">
            <RotateCcw className="w-3.5 h-3.5" />
            <span>RTO Recovery & Courier Claims</span>
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl text-[#1C1917] tracking-wide font-light">
            Return Products Desk
          </h1>
          <p className="text-xs text-[#1C1917]/60 font-light mt-0.5">
            Track returned parcels pending from Pathao & Steadfast, export separate courier Excel sheets, and log actual Net Courier Loss.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={handleSyncCourier}
            disabled={isSyncingCourier || isSyncingOrders}
            className="min-h-[40px] px-3.5 py-2 bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] text-xs font-mono uppercase rounded flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncingCourier ? 'animate-spin' : ''}`} />
            <span>{isSyncingCourier ? 'Syncing...' : 'Sync Courier Status'}</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[40px] px-3.5 py-2 bg-white hover:bg-[#F9F6F0] border border-[#E6DFD5] text-[#1C1917] text-xs font-mono uppercase rounded flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-[#C7A97B]" />
            <span>Print</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 bg-white border border-[#E6DFD5] rounded-lg space-y-1 shadow-xs">
          <div className="flex items-center justify-between text-[10px] uppercase font-mono text-stone-500">
            <span>Not Received Yet</span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-sans font-bold text-amber-900 tabular-nums">
            {notReceivedOrders.length}
          </div>
          <div className="text-[11px] font-mono text-stone-500">
            Claim recommended after 7+ days
          </div>
        </div>

        <div className="p-4 bg-white border border-[#E6DFD5] rounded-lg space-y-1 shadow-xs">
          <div className="flex items-center justify-between text-[10px] uppercase font-mono text-stone-500">
            <span>Pending by Courier</span>
            <Truck className="w-4 h-4 text-[#C7A97B]" />
          </div>
          <div className="text-lg font-sans font-bold text-[#1C1917] tabular-nums">
            Pathao: {pathaoPendingCount} · Steadfast: {steadfastPendingCount}
          </div>
          <div className="text-[11px] font-mono text-stone-500">
            Unreceived return parcels
          </div>
        </div>

        <div className="p-4 bg-white border border-[#E6DFD5] rounded-lg space-y-1 shadow-xs">
          <div className="flex items-center justify-between text-[10px] uppercase font-mono text-stone-500">
            <span>Received at Warehouse</span>
            <PackageCheck className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-sans font-bold text-emerald-800 tabular-nums">
            {receivedOrders.length}
          </div>
          <div className="text-[11px] font-mono text-stone-500">
            Physically recovered parcels
          </div>
        </div>

        <div className="p-4 bg-white border border-[#E6DFD5] rounded-lg space-y-1 shadow-xs">
          <div className="flex items-center justify-between text-[10px] uppercase font-mono text-stone-500">
            <span>Total Net Courier Loss</span>
            <RotateCcw className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-2xl font-sans font-bold text-rose-700 tabular-nums">
            {formatBdt(totalNetLoss)}
          </div>
          <div className="text-[11px] font-mono text-stone-500">
            Excluded from Sales & Profit
          </div>
        </div>
      </div>

      {/* Filters + Separate Download Excel Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-4 bg-white border border-[#E6DFD5] rounded-lg print:hidden">
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          {/* Receipt Filter */}
          <div className="inline-flex p-1 bg-[#FAF8F5] border border-[#E6DFD5] rounded-lg">
            {([
              { id: 'NOT_RECEIVED', label: `Not Received (${notReceivedOrders.length})` },
              { id: 'RECEIVED', label: `Received (${receivedOrders.length})` },
              { id: 'ALL', label: `All (${returnedOrders.length})` },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setReceiptFilter(tab.id)}
                className={`px-3 py-1 rounded text-[11px] cursor-pointer transition-colors ${
                  receiptFilter === tab.id
                    ? 'bg-[#1C1917] text-[#C7A97B] font-bold'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Courier Filter */}
          <div className="inline-flex p-1 bg-[#FAF8F5] border border-[#E6DFD5] rounded-lg">
            {(['ALL', 'Pathao', 'Steadfast'] as const).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCourierFilter(c)}
                className={`px-3 py-1 rounded text-[11px] cursor-pointer transition-colors ${
                  courierFilter === c
                    ? 'bg-[#1C1917] text-[#C7A97B] font-bold'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {c === 'ALL' ? 'All Couriers' : c}
              </button>
            ))}
          </div>
        </div>

        {/* Separate Download Excel Buttons (Never mixes Pathao & Steadfast) */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          {(courierFilter === 'ALL' || courierFilter === 'Pathao') && (
            <button
              type="button"
              onClick={() => handleDownloadExcel('Pathao')}
              className="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-900 border border-rose-200 rounded font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-rose-700" />
              <span>Download Excel (Pathao · {pathaoPendingCount})</span>
            </button>
          )}
          {(courierFilter === 'ALL' || courierFilter === 'Steadfast') && (
            <button
              type="button"
              onClick={() => handleDownloadExcel('Steadfast')}
              className="px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 rounded font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-emerald-700" />
              <span>Download Excel (Steadfast · {steadfastPendingCount})</span>
            </button>
          )}
        </div>
      </div>

      {/* Returned Parcels List */}
      {filteredOrders.length === 0 ? (
        <div className="p-10 bg-white border border-[#E6DFD5] rounded-lg text-center space-y-2">
          <RotateCcw className="w-8 h-8 text-[#C7A97B] mx-auto opacity-70" />
          <h3 className="font-serif text-lg text-[#1C1917]">No Return Parcels in This View</h3>
          <p className="text-xs text-stone-500 max-w-md mx-auto">
            Click &ldquo;Sync Courier Status&rdquo; above to check Pathao/Steadfast for Paid Returns, or mark any shipped parcel as Returned inside the Orders Desk.
          </p>
          <div className="pt-2">
            <Link
              href="/orders"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#1C1917] text-[#C7A97B] text-xs font-mono font-bold rounded"
            >
              <span>Go to Orders Desk</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Mobile Card View (< md) */}
          <div className="grid grid-cols-1 gap-3 md:hidden">
            {filteredOrders.map((o) => {
              const courier = resolveCourierType(o);
              const dateSrc = getReturnDateSource(o);
              const daysPending = getDaysPending(dateSrc);
              const isReceived = o.returnReceiptStatus === 'RECEIVED';
              const isEditing = editingOrderId === o.id;
              const trackIdForUrl = o.returnConsignmentId || o.consignmentId;

              return (
                <div key={o.id} className="p-4 bg-white border border-[#E6DFD5] rounded-lg space-y-3 text-xs font-mono">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-bold text-[#1C1917]">{o.consignmentId || 'No Consignment ID'}</div>
                      {o.returnConsignmentId && (
                        <div className="text-[11px] font-bold text-[#8C6D3B]">Return ID: {o.returnConsignmentId}</div>
                      )}
                      <div className="text-[11px] text-stone-500">Order: {o.id} · {courier}</div>
                    </div>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      isReceived
                        ? 'bg-emerald-100 text-emerald-800'
                        : o.returnReceiptStatus === 'CLAIMED'
                        ? 'bg-purple-100 text-purple-800'
                        : 'bg-amber-100 text-amber-900'
                    }`}>
                      {o.returnReceiptStatus || 'NOT_RECEIVED'}
                    </span>
                  </div>

                  <div className="text-[11px] text-stone-700">
                    {(o.items || []).map((it) => `${it.title} x${it.quantity}`).join(', ')}
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-stone-500">
                    <span>{o.returnCourierStatus || 'Return In Transit'} · {formatDisplayDate(dateSrc)}</span>
                    {!isReceived && (
                      <span className={`font-bold ${daysPending > 7 ? 'text-rose-700' : 'text-amber-800'}`}>
                        {daysPending}d {daysPending > 7 ? '· Claim Ready' : ''}
                      </span>
                    )}
                  </div>

                  {isEditing ? (
                    <div className="p-2.5 bg-[#FAF8F5] border border-[#C7A97B] rounded space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[9px] text-stone-500 block">Return Date</label>
                          <input
                            type="date"
                            value={editReturnDateValue}
                            onChange={(e) => setEditReturnDateValue(e.target.value)}
                            className="w-full px-2 py-1 bg-white border border-[#E6DFD5] rounded text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-[9px] text-stone-500 block">Net Loss (৳)</label>
                          <input
                            type="number"
                            value={editLossValue}
                            onChange={(e) => setEditLossValue(e.target.value)}
                            placeholder="115.5"
                            className="w-full px-2 py-1 bg-white border border-[#E6DFD5] rounded text-xs"
                          />
                        </div>
                      </div>
                      <input
                        type="text"
                        value={editRsIdValue}
                        onChange={(e) => setEditRsIdValue(e.target.value)}
                        placeholder="Return Consignment ID (e.g. RS181226WGSFY7)"
                        className="w-full px-2 py-1.5 bg-white border border-[#E6DFD5] rounded text-xs"
                      />
                      <input
                        type="text"
                        value={editStatusValue}
                        onChange={(e) => setEditStatusValue(e.target.value)}
                        placeholder="Current Status (e.g. Return In Transit)"
                        className="w-full px-2 py-1.5 bg-white border border-[#E6DFD5] rounded text-xs"
                      />
                      <input
                        type="text"
                        value={editReasonValue}
                        onChange={(e) => setEditReasonValue(e.target.value)}
                        placeholder="Return Reason"
                        className="w-full px-2 py-1.5 bg-white border border-[#E6DFD5] rounded text-xs"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingOrderId(null)}
                          className="px-2.5 py-1 bg-stone-100 rounded text-[10px]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={updatingId === o.id}
                          onClick={() => handleSaveDetails(o)}
                          className="px-3 py-1 bg-[#1C1917] text-[#C7A97B] font-bold rounded text-[10px]"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between p-2.5 bg-[#FAF8F5] border border-[#E6DFD5] rounded">
                      <div>
                        <span className="text-[9px] text-stone-400 block">NET COURIER LOSS</span>
                        <span className="font-bold text-rose-700">
                          {o.returnNetLossBdt != null ? formatBdt(o.returnNetLossBdt) : 'Pending Invoice (৳0)'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => openEditor(o)}
                        className="px-2 py-1 bg-white border border-[#E6DFD5] rounded text-[10px] flex items-center gap-1 cursor-pointer"
                      >
                        <Edit2 className="w-3 h-3 text-[#C7A97B]" />
                        <span>Edit Details</span>
                      </button>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1">
                    {trackIdForUrl ? (
                      <a
                        href={`https://merchant.pathao.com/tracking?consignment_id=${trackIdForUrl}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] text-[#8C6D3B] hover:underline flex items-center gap-1"
                      >
                        <span>Track {o.returnConsignmentId ? 'RS' : 'Parcel'}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : <span />}

                    {!isReceived && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={updatingId === o.id}
                          onClick={() => handleMarkClaimed(o)}
                          className="px-2 py-1 bg-purple-50 text-purple-800 border border-purple-200 rounded text-[10px] cursor-pointer"
                        >
                          Claimed
                        </button>
                        <button
                          type="button"
                          disabled={updatingId === o.id}
                          onClick={() => handleMarkReceived(o)}
                          className="px-2.5 py-1 bg-emerald-800 text-white rounded text-[10px] font-bold cursor-pointer"
                        >
                          Mark Received
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table View (>= md) */}
          <div className="hidden md:block bg-white border border-[#E6DFD5] rounded-lg overflow-hidden shadow-xs">
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr className="bg-[#FAF8F5] border-b border-[#E6DFD5] text-[10px] uppercase tracking-wider text-stone-500">
                  <th className="p-3.5">Consignment / Return ID</th>
                  <th className="p-3.5">Product & Qty</th>
                  <th className="p-3.5">Return Date & Status</th>
                  <th className="p-3.5">Net Courier Loss</th>
                  <th className="p-3.5">Receipt</th>
                  <th className="p-3.5 text-right print:hidden">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DFD5]">
                {filteredOrders.map((o) => {
                  const courier = resolveCourierType(o);
                  const dateSrc = getReturnDateSource(o);
                  const daysPending = getDaysPending(dateSrc);
                  const isReceived = o.returnReceiptStatus === 'RECEIVED';
                  const isEditing = editingOrderId === o.id;
                  const trackIdForUrl = o.returnConsignmentId || o.consignmentId;

                  return (
                    <tr key={o.id} className="hover:bg-[#FAF8F5]/60">
                      <td className="p-3.5">
                        <div className="font-bold text-[#1C1917] flex items-center gap-1.5">
                          <span>{o.consignmentId || 'N/A'}</span>
                          {trackIdForUrl && (
                            <a
                              href={`https://merchant.pathao.com/tracking?consignment_id=${trackIdForUrl}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[#C7A97B] hover:text-[#1C1917] print:hidden"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                        {o.returnConsignmentId && (
                          <div className="text-[10px] font-bold text-[#8C6D3B]">RS: {o.returnConsignmentId}</div>
                        )}
                        <div className="text-[11px] text-stone-600">{o.id}</div>
                        <span className={`inline-block mt-0.5 px-1.5 py-0.2 rounded text-[9px] font-bold ${
                          courier === 'Pathao' ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'
                        }`}>
                          {courier}
                        </span>
                      </td>
                      <td className="p-3.5 max-w-xs">
                        {(o.items || []).map((it, i) => (
                          <div key={i} className="truncate text-[11px]">
                            {it.title} <span className="text-stone-400">x{it.quantity}</span>
                          </div>
                        ))}
                        <div className="text-[10px] text-stone-500 mt-0.5">Reason: {o.returnReason || 'Courier Return'}</div>
                      </td>
                      <td className="p-3.5">
                        <div className="text-[11px] font-semibold text-stone-800">{formatDisplayDate(dateSrc)}</div>
                        <div className="text-[10px] text-stone-500">{o.returnCourierStatus || 'Return In Transit'}</div>
                        {!isReceived && (
                          <div className={`text-[10px] font-bold mt-0.5 ${daysPending > 7 ? 'text-rose-700' : 'text-amber-800'}`}>
                            Pending: {daysPending} day{daysPending === 1 ? '' : 's'} {daysPending > 7 ? '⚠️ Claim Ready' : ''}
                          </div>
                        )}
                      </td>
                      <td className="p-3.5">
                        {isEditing ? (
                          <div className="space-y-1.5 max-w-[200px]">
                            <input
                              type="date"
                              value={editReturnDateValue}
                              onChange={(e) => setEditReturnDateValue(e.target.value)}
                              className="w-full px-2 py-1 bg-white border border-[#E6DFD5] rounded text-[10px]"
                            />
                            <input
                              type="text"
                              value={editRsIdValue}
                              onChange={(e) => setEditRsIdValue(e.target.value)}
                              placeholder="RS ID (RS181226WGSFY7)"
                              className="w-full px-2 py-1 bg-white border border-[#E6DFD5] rounded text-[10px]"
                            />
                            <input
                              type="text"
                              value={editStatusValue}
                              onChange={(e) => setEditStatusValue(e.target.value)}
                              placeholder="Return In Transit"
                              className="w-full px-2 py-1 bg-white border border-[#E6DFD5] rounded text-[10px]"
                            />
                            <input
                              type="number"
                              value={editLossValue}
                              onChange={(e) => setEditLossValue(e.target.value)}
                              placeholder="Net Loss ৳ (e.g. 115.5)"
                              className="w-full px-2 py-1 bg-white border border-[#C7A97B] rounded text-xs"
                              autoFocus
                            />
                            <input
                              type="text"
                              value={editReasonValue}
                              onChange={(e) => setEditReasonValue(e.target.value)}
                              placeholder="Reason"
                              className="w-full px-2 py-1 bg-white border border-[#E6DFD5] rounded text-[10px]"
                            />
                            <div className="flex gap-1">
                              <button
                                type="button"
                                disabled={updatingId === o.id}
                                onClick={() => handleSaveDetails(o)}
                                className="px-2 py-0.5 bg-[#1C1917] text-[#C7A97B] rounded text-[10px] font-bold flex items-center gap-0.5 cursor-pointer"
                              >
                                <Check className="w-3 h-3" /> Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingOrderId(null)}
                                className="px-2 py-0.5 bg-stone-100 text-stone-600 rounded text-[10px] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <span className={`font-bold ${o.returnNetLossBdt != null ? 'text-rose-700' : 'text-stone-400'}`}>
                              {o.returnNetLossBdt != null ? formatBdt(o.returnNetLossBdt) : 'Pending'}
                            </span>
                            <button
                              type="button"
                              onClick={() => openEditor(o)}
                              className="p-1 text-stone-400 hover:text-[#1C1917] print:hidden cursor-pointer"
                              title="Edit Return Date, RS ID & Loss"
                            >
                              <Edit2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="p-3.5">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          isReceived
                            ? 'bg-emerald-100 text-emerald-800'
                            : o.returnReceiptStatus === 'CLAIMED'
                            ? 'bg-purple-100 text-purple-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}>
                          {o.returnReceiptStatus || 'NOT_RECEIVED'}
                        </span>
                      </td>
                      <td className="p-3.5 text-right space-x-1.5 print:hidden">
                        {!isReceived && (
                          <>
                            <button
                              type="button"
                              disabled={updatingId === o.id}
                              onClick={() => handleMarkClaimed(o)}
                              className="px-2 py-1 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 rounded text-[10px] cursor-pointer"
                            >
                              Claimed
                            </button>
                            <button
                              type="button"
                              disabled={updatingId === o.id}
                              onClick={() => handleMarkReceived(o)}
                              className="px-2.5 py-1 bg-emerald-800 hover:bg-emerald-700 text-white rounded text-[10px] font-bold cursor-pointer"
                            >
                              Mark Received
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
