'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Building2,
  CheckCircle2,
  ExternalLink,
  Wallet,
  TrendingUp,
  Package,
  AlertTriangle,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import { useAdmin } from '@/context/admin-context';
import { formatBdt } from '@/lib/formatters';
import { AdminOrder } from '@/types/admin';

export default function ResellingHubPage() {
  const { orders, updateResellerSettlement, refreshOrders, isSyncingOrders } = useAdmin();
  const [selectedSupplier, setSelectedSupplier] = useState<string>('ALL');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Strictly isolated Reseller orders — never mixed with In-House
  const resellerOrders = orders.filter((o) => o.fulfillmentChannel === 'RESELLER');
  const suppliers = Array.from(
    new Set(resellerOrders.map((o) => o.supplierName || 'Unknown Supplier')),
  );

  const filteredOrders =
    selectedSupplier === 'ALL'
      ? resellerOrders
      : resellerOrders.filter((o) => (o.supplierName || 'Unknown Supplier') === selectedSupplier);

  // Isolated financial calculations (Returned orders are strictly excluded from Sales & Profit)
  const activeOrders = filteredOrders.filter(
    (o) => o.status !== 'CANCELLED' && o.status !== 'RETURNED' && o.supplierSettlementStatus !== 'RTO_LOSS',
  );
  const totalCodCollected = activeOrders.reduce((s, o) => s + Number(o.totalAmount || 0), 0);
  const totalSupplierCost = activeOrders.reduce(
    (s, o) =>
      s +
      Number(o.supplierProductCostBdt || 0) +
      Number(o.supplierDeliveryFeeBdt || 0) +
      Number(o.supplierPackagingFeeBdt || 0),
    0,
  );

  const receivableDue = filteredOrders
    .filter((o) => o.supplierSettlementStatus === 'RECEIVABLE' || (o.status === 'DELIVERED' && o.supplierSettlementStatus !== 'SETTLED' && o.supplierSettlementStatus !== 'RTO_LOSS'))
    .reduce((s, o) => s + Number(o.resellerProfitBdt || 0), 0);

  const settledProfit = filteredOrders
    .filter((o) => o.supplierSettlementStatus === 'SETTLED')
    .reduce((s, o) => s + Number(o.resellerProfitBdt || 0), 0);

  const pendingTransitProfit = filteredOrders
    .filter((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED' && o.status !== 'RETURNED' && o.supplierSettlementStatus !== 'SETTLED' && o.supplierSettlementStatus !== 'RTO_LOSS')
    .reduce((s, o) => s + Number(o.resellerProfitBdt || 0), 0);

  const handleSettlementChange = async (
    order: AdminOrder,
    nextStatus: 'RECEIVABLE' | 'SETTLED' | 'RTO_LOSS',
  ) => {
    setUpdatingId(order.id);
    try {
      const res = await updateResellerSettlement(order.id, nextStatus);
      if (!res.success) {
        showToast(`⚠️ ${res.message || 'Failed to update settlement'}`);
        return;
      }
      showToast(`✅ ${order.id} marked as ${nextStatus}.`);
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-6 select-none">
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 p-4 rounded bg-[#1C1917] text-[#C7A97B] font-mono text-xs font-bold shadow-2xl flex items-center gap-2 border border-[#C7A97B]/40">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E6DFD5]">
        <div>
          <div className="flex items-center space-x-2 text-[10px] uppercase font-mono tracking-[0.25em] text-[#C7A97B] font-semibold mb-1">
            <Building2 className="w-3.5 h-3.5" />
            <span>Isolated Reseller & Importer Accounting</span>
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl text-[#1C1917] tracking-wide font-light">
            Reselling & Suppliers Hub
          </h1>
          <p className="text-xs text-[#1C1917]/60 font-light mt-0.5">
            Track orders dispatched from Azan Wholesale & other suppliers separately from In-House warehouse profit.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => refreshOrders()}
            disabled={isSyncingOrders}
            className="min-h-[40px] px-3.5 py-2 bg-white hover:bg-[#F9F6F0] border border-[#E6DFD5] text-[#1C1917] text-xs font-mono uppercase rounded flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#C7A97B] ${isSyncingOrders ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>
          <Link
            href="/orders"
            className="min-h-[40px] px-4 py-2 bg-[#1C1917] text-[#C7A97B] text-xs font-mono font-bold uppercase rounded flex items-center gap-1.5"
          >
            <span>Orders Desk</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Isolated KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 sm:p-5 bg-white border border-[#E6DFD5] rounded-lg space-y-1.5 shadow-xs">
          <div className="flex items-center justify-between text-[10px] uppercase font-mono text-stone-500">
            <span>Receivable Due (Delivered)</span>
            <Wallet className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-sans font-bold text-amber-900 tabular-nums">
            {formatBdt(receivableDue)}
          </div>
          <div className="text-[11px] font-mono text-stone-500">
            Suppliers owe you for delivered orders
          </div>
        </div>

        <div className="p-4 sm:p-5 bg-white border border-[#E6DFD5] rounded-lg space-y-1.5 shadow-xs">
          <div className="flex items-center justify-between text-[10px] uppercase font-mono text-stone-500">
            <span>Settled Reseller Profit</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-sans font-bold text-emerald-800 tabular-nums">
            {formatBdt(settledProfit)}
          </div>
          <div className="text-[11px] font-mono text-stone-500">
            Payout already received from suppliers
          </div>
        </div>

        <div className="p-4 sm:p-5 bg-white border border-[#E6DFD5] rounded-lg space-y-1.5 shadow-xs">
          <div className="flex items-center justify-between text-[10px] uppercase font-mono text-stone-500">
            <span>In-Transit Expected Profit</span>
            <TrendingUp className="w-4 h-4 text-[#C7A97B]" />
          </div>
          <div className="text-2xl font-sans font-bold text-[#1C1917] tabular-nums">
            {formatBdt(pendingTransitProfit)}
          </div>
          <div className="text-[11px] font-mono text-stone-500">
            Awaiting delivery confirmation
          </div>
        </div>

        <div className="p-4 sm:p-5 bg-white border border-[#E6DFD5] rounded-lg space-y-1.5 shadow-xs">
          <div className="flex items-center justify-between text-[10px] uppercase font-mono text-stone-500">
            <span>Supplier COD vs Cost</span>
            <Package className="w-4 h-4 text-stone-500" />
          </div>
          <div className="text-lg font-sans font-bold text-[#1C1917] tabular-nums">
            {formatBdt(totalCodCollected)} <span className="text-xs font-normal text-stone-500">COD</span>
          </div>
          <div className="text-[11px] font-mono text-stone-500">
            Supplier Deducted: {formatBdt(totalSupplierCost)}
          </div>
        </div>
      </div>

      {/* Supplier Filter Pills */}
      {suppliers.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs font-mono">
          <button
            type="button"
            onClick={() => setSelectedSupplier('ALL')}
            className={`px-3.5 py-1.5 rounded-full whitespace-nowrap cursor-pointer ${
              selectedSupplier === 'ALL'
                ? 'bg-[#1C1917] text-[#C7A97B] font-bold'
                : 'bg-white border border-[#E6DFD5] text-stone-600'
            }`}
          >
            All Suppliers ({resellerOrders.length})
          </button>
          {suppliers.map((sup) => {
            const count = resellerOrders.filter((o) => (o.supplierName || 'Unknown Supplier') === sup).length;
            return (
              <button
                key={sup}
                type="button"
                onClick={() => setSelectedSupplier(sup)}
                className={`px-3.5 py-1.5 rounded-full whitespace-nowrap cursor-pointer ${
                  selectedSupplier === sup
                    ? 'bg-[#1C1917] text-[#C7A97B] font-bold'
                    : 'bg-white border border-[#E6DFD5] text-stone-600'
                }`}
              >
                {sup} ({count})
              </button>
            );
          })}
        </div>
      )}

      {/* Reseller Orders Ledger */}
      {filteredOrders.length === 0 ? (
        <div className="p-10 bg-white border border-[#E6DFD5] rounded-lg text-center space-y-2">
          <Building2 className="w-8 h-8 text-[#C7A97B] mx-auto opacity-70" />
          <h3 className="font-serif text-lg text-[#1C1917]">No Reselling Orders Yet</h3>
          <p className="text-xs text-stone-500 max-w-md mx-auto">
            Open any order in the Orders Desk and click &ldquo;Dispatch via Reseller&rdquo; to link Azan Wholesale or any other supplier without affecting In-House warehouse stock.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Mobile Card View (< md) */}
          <div className="grid grid-cols-1 gap-3 md:hidden">
            {filteredOrders.map((o) => {
              const cost =
                Number(o.supplierProductCostBdt || 0) +
                Number(o.supplierDeliveryFeeBdt || 0) +
                Number(o.supplierPackagingFeeBdt || 0);
              const profit = Number(o.resellerProfitBdt || 0);
              return (
                <div key={o.id} className="p-4 bg-white border border-[#E6DFD5] rounded-lg space-y-3 text-xs font-mono">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-bold text-[#1C1917]">{o.id}</div>
                      <div className="text-[11px] text-[#8C6D3B] font-semibold">
                        {o.supplierName} {o.supplierOrderRef ? `· ${o.supplierOrderRef}` : ''}
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      o.supplierSettlementStatus === 'SETTLED'
                        ? 'bg-emerald-100 text-emerald-800'
                        : o.supplierSettlementStatus === 'RTO_LOSS'
                        ? 'bg-rose-100 text-rose-800'
                        : o.supplierSettlementStatus === 'RECEIVABLE' || o.status === 'DELIVERED'
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-stone-100 text-stone-700'
                    }`}>
                      {o.supplierSettlementStatus || 'PENDING'}
                    </span>
                  </div>

                  <div className="text-stone-700">
                    {o.customerName} · {o.customerPhone}
                  </div>

                  <div className="grid grid-cols-3 gap-2 p-2.5 bg-[#FAF8F5] border border-[#E6DFD5] rounded text-[11px]">
                    <div>
                      <span className="text-stone-400 block text-[9px]">COD</span>
                      <span className="font-bold">{formatBdt(o.totalAmount)}</span>
                    </div>
                    <div>
                      <span className="text-stone-400 block text-[9px]">Supplier Cost</span>
                      <span className="font-bold">{formatBdt(cost)}</span>
                    </div>
                    <div>
                      <span className="text-stone-400 block text-[9px]">Net Profit</span>
                      <span className={`font-bold ${profit <= 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                        {formatBdt(profit)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    {o.consignmentId ? (
                      <a
                        href={o.courierTrackingUrl || `https://merchant.pathao.com/tracking?consignment_id=${o.consignmentId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] text-[#8C6D3B] hover:underline flex items-center gap-1"
                      >
                        <span>#{o.consignmentId}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      <span className="text-stone-400 text-[10px]">No Tracking ID</span>
                    )}

                    <div className="flex items-center gap-1.5">
                      {o.supplierSettlementStatus !== 'SETTLED' && o.supplierSettlementStatus !== 'RTO_LOSS' && (
                        <button
                          type="button"
                          disabled={updatingId === o.id}
                          onClick={() => handleSettlementChange(o, 'SETTLED')}
                          className="px-2.5 py-1 bg-[#1C1917] text-[#C7A97B] rounded text-[10px] font-bold cursor-pointer"
                        >
                          Mark Settled
                        </button>
                      )}
                      {o.supplierSettlementStatus !== 'RTO_LOSS' && (
                        <button
                          type="button"
                          disabled={updatingId === o.id}
                          onClick={() => handleSettlementChange(o, 'RTO_LOSS')}
                          className="px-2 py-1 bg-rose-50 text-rose-700 border border-rose-200 rounded text-[10px] cursor-pointer"
                        >
                          RTO
                        </button>
                      )}
                    </div>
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
                  <th className="p-3.5">Order / Customer</th>
                  <th className="p-3.5">Supplier & Ref</th>
                  <th className="p-3.5">Cost Breakdown</th>
                  <th className="p-3.5">Customer COD</th>
                  <th className="p-3.5">Net Profit</th>
                  <th className="p-3.5">Settlement</th>
                  <th className="p-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DFD5]">
                {filteredOrders.map((o) => {
                  const pCost = Number(o.supplierProductCostBdt || 0);
                  const dFee = Number(o.supplierDeliveryFeeBdt || 0);
                  const pkgFee = Number(o.supplierPackagingFeeBdt || 0);
                  const totalCost = pCost + dFee + pkgFee;
                  const profit = Number(o.resellerProfitBdt || 0);

                  return (
                    <tr key={o.id} className="hover:bg-[#FAF8F5]/60">
                      <td className="p-3.5">
                        <div className="font-bold text-[#1C1917]">{o.id}</div>
                        <div className="text-[11px] text-stone-600">{o.customerName}</div>
                        <div className="text-[10px] text-stone-400">{o.status}</div>
                      </td>
                      <td className="p-3.5">
                        <div className="font-bold text-[#8C6D3B]">{o.supplierName}</div>
                        {o.supplierOrderRef && (
                          <div className="text-[10px] text-stone-500">{o.supplierOrderRef}</div>
                        )}
                        {o.consignmentId && (
                          <a
                            href={o.courierTrackingUrl || `https://merchant.pathao.com/tracking?consignment_id=${o.consignmentId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[10px] text-emerald-700 hover:underline inline-flex items-center gap-1 mt-0.5"
                          >
                            <span>#{o.consignmentId}</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        )}
                      </td>
                      <td className="p-3.5 text-[11px] text-stone-600">
                        <div>Prod: {formatBdt(pCost)} · Del: {formatBdt(dFee)} · Pkg: {formatBdt(pkgFee)}</div>
                        <div className="font-bold text-stone-800">Total Deducted: {formatBdt(totalCost)}</div>
                      </td>
                      <td className="p-3.5 font-bold text-[#1C1917]">
                        {formatBdt(o.totalAmount)}
                      </td>
                      <td className="p-3.5">
                        <span className={`font-bold ${profit <= 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {formatBdt(profit)}
                        </span>
                      </td>
                      <td className="p-3.5">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          o.supplierSettlementStatus === 'SETTLED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : o.supplierSettlementStatus === 'RTO_LOSS'
                            ? 'bg-rose-100 text-rose-800'
                            : o.supplierSettlementStatus === 'RECEIVABLE' || o.status === 'DELIVERED'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-stone-100 text-stone-700'
                        }`}>
                          {o.supplierSettlementStatus || 'PENDING'}
                        </span>
                      </td>
                      <td className="p-3.5 text-right space-x-1.5">
                        {o.supplierSettlementStatus !== 'SETTLED' && o.supplierSettlementStatus !== 'RTO_LOSS' && (
                          <button
                            type="button"
                            disabled={updatingId === o.id}
                            onClick={() => handleSettlementChange(o, 'SETTLED')}
                            className="px-2.5 py-1 bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] rounded text-[10px] font-bold cursor-pointer transition-colors"
                          >
                            Mark Settled
                          </button>
                        )}
                        {o.supplierSettlementStatus !== 'RTO_LOSS' && (
                          <button
                            type="button"
                            disabled={updatingId === o.id}
                            onClick={() => handleSettlementChange(o, 'RTO_LOSS')}
                            className="px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded text-[10px] cursor-pointer"
                          >
                            RTO
                          </button>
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
