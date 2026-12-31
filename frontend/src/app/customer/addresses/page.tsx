'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MapPin, Plus, Pencil, Trash2, CheckCircle2, AlertCircle, Check } from 'lucide-react';
import { CustomerDashboardShell } from '@/components/customer/customer-dashboard-shell';
import { SavedAddress, useAuth } from '@/context/auth-context';
import { apiFetch } from '@/lib/api-client';
import { BD_ALL_DISTRICT_OPTIONS } from '@/lib/district-resolver';
import { getApiErrorMessage, isDemoSessionToken } from '@/lib/customer-orders';

interface AddressFormState {
  district: string;
  thanaArea: string;
  streetAddress: string;
  landmark: string;
  isDefault: boolean;
}

const EMPTY_FORM: AddressFormState = {
  district: 'Dhaka',
  thanaArea: '',
  streetAddress: '',
  landmark: '',
  isDefault: false,
};

export default function CustomerAddressesPage() {
  const { refreshProfile } = useAuth();

  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [demoSession, setDemoSession] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<AddressFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [actionId, setActionId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const formRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = (text: string) => {
    setToast(text);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  };

  const loadAddresses = useCallback(async () => {
    setIsLoading(true);
    setPageError(null);
    if (isDemoSessionToken()) {
      setDemoSession(true);
      setAddresses([]);
      setIsLoading(false);
      return;
    }
    try {
      const list = await apiFetch<SavedAddress[]>('/auth/addresses');
      setAddresses(Array.isArray(list) ? list : []);
    } catch (err) {
      setPageError(getApiErrorMessage(err, 'We could not load your saved addresses right now.'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAddresses();
  }, [loadAddresses]);

  const syncAfterMutation = async () => {
    await loadAddresses();
    try {
      await refreshProfile();
    } catch {
      // Profile refresh is best-effort for checkout prefill
    }
  };

  const openAddForm = () => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, isDefault: addresses.length === 0 });
    setFormError(null);
    setShowForm(true);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 60);
  };

  const openEditForm = (addr: SavedAddress) => {
    setEditingId(addr.id);
    setForm({
      district: addr.district || 'Dhaka',
      thanaArea: addr.thanaArea || '',
      streetAddress: addr.streetAddress || '',
      landmark: addr.landmark || '',
      isDefault: Boolean(addr.isDefault),
    });
    setFormError(null);
    setShowForm(true);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 60);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingId(null);
    setFormError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const district = form.district.trim();
    const streetAddress = form.streetAddress.trim();

    if (!district) {
      setFormError('Please select a district.');
      return;
    }
    if (streetAddress.length < 5) {
      setFormError('Please enter your full house, road and area address (at least 5 characters).');
      return;
    }

    const isDhaka = district.toLowerCase() === 'dhaka';
    const payload = {
      district,
      thanaArea: form.thanaArea.trim(),
      streetAddress,
      landmark: form.landmark.trim(),
      isDefault: form.isDefault,
      division: isDhaka ? 'Dhaka' : 'Bangladesh',
      courierZoneId: isDhaka ? 1 : 2,
    };

    setIsSubmitting(true);
    try {
      if (editingId) {
        await apiFetch(`/auth/addresses/${encodeURIComponent(editingId)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        showToast('Address updated successfully.');
      } else {
        await apiFetch('/auth/addresses', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('New address saved to your sanctuary.');
      }
      closeForm();
      await syncAfterMutation();
    } catch (err) {
      setFormError(getApiErrorMessage(err, 'We could not save this address. Please try again.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSetDefault = async (addr: SavedAddress) => {
    if (addr.isDefault || actionId) return;
    setActionId(addr.id);
    try {
      await apiFetch(`/auth/addresses/${encodeURIComponent(addr.id)}/default`, {
        method: 'PATCH',
        body: JSON.stringify({}),
      });
      await syncAfterMutation();
      showToast('Default delivery address updated.');
    } catch (err) {
      setPageError(getApiErrorMessage(err, 'Could not update default address.'));
    } finally {
      setActionId(null);
    }
  };

  const handleDelete = async (addr: SavedAddress) => {
    if (actionId) return;
    setActionId(addr.id);
    try {
      await apiFetch(`/auth/addresses/${encodeURIComponent(addr.id)}`, {
        method: 'DELETE',
      });
      setConfirmDeleteId(null);
      if (editingId === addr.id) closeForm();
      await syncAfterMutation();
      showToast('Address removed from your saved list.');
    } catch (err) {
      setPageError(getApiErrorMessage(err, 'Could not delete this address.'));
    } finally {
      setActionId(null);
    }
  };

  return (
    <CustomerDashboardShell
      eyebrow="DELIVERY BOOK"
      title="Saved Addresses"
      subtitle="Keep your delivery destinations saved for a calm, one-step checkout."
      actions={
        !demoSession && !showForm ? (
          <button
            type="button"
            onClick={openAddForm}
            className="inline-flex items-center gap-2 px-5 py-3 bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] text-[10px] uppercase tracking-[0.2em] font-medium transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add New Address</span>
          </button>
        ) : undefined
      }
    >
      {toast && (
        <div className="flex items-center gap-2.5 px-4 py-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-light">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Add / Edit Form */}
      {showForm && !demoSession && (
        <div ref={formRef} className="bg-[#F9F6F0] border border-[#C7A97B]/60 p-6 sm:p-8">
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="flex items-center justify-between pb-4 border-b border-[#E6DFD5]">
              <h2 className="text-xs uppercase tracking-[0.22em] text-[#1C1917] font-medium">
                {editingId ? 'Edit Address' : 'New Delivery Address'}
              </h2>
              <button
                type="button"
                onClick={closeForm}
                className="text-[10px] uppercase tracking-[0.18em] text-[#1C1917]/60 hover:text-[#1C1917]"
              >
                Cancel
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label htmlFor="addr-district" className="block text-[10px] uppercase tracking-[0.18em] text-[#1C1917]/70 font-medium">
                  District *
                </label>
                <select
                  id="addr-district"
                  value={form.district}
                  onChange={(e) => setForm((f) => ({ ...f, district: e.target.value }))}
                  className="w-full bg-white border border-[#E6DFD5] focus:border-[#C7A97B] px-3.5 py-3 text-xs text-[#1C1917] focus:outline-none"
                >
                  {BD_ALL_DISTRICT_OPTIONS.map((d) => (
                    <option key={d.id} value={d.name}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label htmlFor="addr-thana" className="block text-[10px] uppercase tracking-[0.18em] text-[#1C1917]/70 font-medium">
                  Area / Thana
                </label>
                <input
                  id="addr-thana"
                  type="text"
                  value={form.thanaArea}
                  onChange={(e) => setForm((f) => ({ ...f, thanaArea: e.target.value }))}
                  placeholder="e.g. Gulshan, Dhanmondi, Banani"
                  className="w-full bg-white border border-[#E6DFD5] focus:border-[#C7A97B] px-4 py-3 text-xs text-[#1C1917] placeholder:text-[#1C1917]/35 focus:outline-none"
                />
              </div>

              <div className="space-y-2 sm:col-span-2">
                <label htmlFor="addr-street" className="block text-[10px] uppercase tracking-[0.18em] text-[#1C1917]/70 font-medium">
                  House, Road & Full Address *
                </label>
                <textarea
                  id="addr-street"
                  rows={3}
                  maxLength={500}
                  value={form.streetAddress}
                  onChange={(e) => setForm((f) => ({ ...f, streetAddress: e.target.value }))}
                  placeholder="House 12, Road 5, Flat 4B..."
                  className="w-full bg-white border border-[#E6DFD5] focus:border-[#C7A97B] px-4 py-3 text-xs text-[#1C1917] placeholder:text-[#1C1917]/35 focus:outline-none resize-y"
                />
              </div>

              <div className="space-y-2 sm:col-span-2">
                <label htmlFor="addr-landmark" className="block text-[10px] uppercase tracking-[0.18em] text-[#1C1917]/70 font-medium">
                  Landmark (Optional — helps courier find you faster)
                </label>
                <input
                  id="addr-landmark"
                  type="text"
                  value={form.landmark}
                  onChange={(e) => setForm((f) => ({ ...f, landmark: e.target.value }))}
                  placeholder="e.g. Beside Gulshan Youth Club, opposite Pink City"
                  className="w-full bg-white border border-[#E6DFD5] focus:border-[#C7A97B] px-4 py-3 text-xs text-[#1C1917] placeholder:text-[#1C1917]/35 focus:outline-none"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2.5 cursor-pointer text-xs text-[#1C1917]/80 font-light">
              <input
                type="checkbox"
                checked={form.isDefault}
                onChange={(e) => setForm((f) => ({ ...f, isDefault: e.target.checked }))}
                className="w-4 h-4 accent-[#1C1917]"
              />
              <span>Set as my default delivery address</span>
            </label>

            {formError && (
              <div className="flex items-start gap-2.5 p-3.5 bg-red-50 border border-red-200 text-red-800 text-xs font-light">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-8 py-3 bg-[#1C1917] hover:bg-[#8C6D3B] disabled:opacity-50 text-[#FAF8F5] text-[10px] uppercase tracking-[0.22em] font-medium transition-colors cursor-pointer"
              >
                {isSubmitting ? 'Saving...' : editingId ? 'Save Changes' : 'Save Address'}
              </button>
              <button
                type="button"
                onClick={closeForm}
                className="px-6 py-3 bg-white border border-[#E6DFD5] text-[10px] uppercase tracking-[0.2em] text-[#1C1917] hover:border-[#C7A97B]"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* List */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2].map((n) => (
            <div key={n} className="h-44 bg-[#F9F6F0] border border-[#E6DFD5] animate-pulse" />
          ))}
        </div>
      ) : demoSession ? (
        <div className="border border-[#E6DFD5] bg-[#F9F6F0] p-8 text-center space-y-2">
          <MapPin className="w-6 h-6 text-[#C7A97B] mx-auto" />
          <p className="text-sm font-serif text-[#1C1917]">Preview session active</p>
          <p className="text-xs text-[#1C1917]/65 font-light">
            Sign in with your live SEYVEN account to manage saved delivery addresses.
          </p>
        </div>
      ) : pageError && addresses.length === 0 ? (
        <div className="border border-[#E6DFD5] bg-[#F9F6F0] p-8 text-center space-y-4">
          <p className="text-xs text-red-800 font-light">{pageError}</p>
          <button
            type="button"
            onClick={loadAddresses}
            className="px-6 py-2.5 bg-[#1C1917] text-[#FAF8F5] text-[10px] uppercase tracking-[0.2em]"
          >
            Try Again
          </button>
        </div>
      ) : addresses.length === 0 ? (
        <div className="border border-[#E6DFD5] bg-[#F9F6F0] p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-white border border-[#E6DFD5] flex items-center justify-center mx-auto">
            <MapPin className="w-5 h-5 text-[#C7A97B] stroke-[1.5]" />
          </div>
          <h2 className="text-lg font-serif text-[#1C1917]">No saved addresses yet</h2>
          <p className="text-xs text-[#1C1917]/65 font-light max-w-sm mx-auto leading-relaxed">
            Save your home or office address once and enjoy faster delivery details at checkout.
          </p>
          {!showForm && (
            <button
              type="button"
              onClick={openAddForm}
              className="mt-2 inline-flex items-center gap-2 px-6 py-3 bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] text-[10px] uppercase tracking-[0.2em] transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Your First Address</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {pageError && (
            <div className="p-3.5 bg-red-50 border border-red-200 text-red-800 text-xs font-light">
              {pageError}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {addresses.map((addr) => (
              <div
                key={addr.id}
                className={`bg-white border p-6 flex flex-col justify-between gap-5 transition-colors ${
                  addr.isDefault ? 'border-[#C7A97B]' : 'border-[#E6DFD5] hover:border-[#C7A97B]/60'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-serif text-[#1C1917]">
                        {addr.district}
                        {addr.thanaArea && addr.thanaArea !== addr.district
                          ? ` • ${addr.thanaArea}`
                          : ''}
                      </p>
                      <p className="text-[10px] uppercase tracking-[0.18em] text-[#1C1917]/45 mt-0.5">
                        {addr.isDefault ? 'Default Delivery Address' : 'Saved Address'}
                      </p>
                    </div>
                    {addr.isDefault && (
                      <span className="px-2.5 py-0.5 bg-[#1C1917] text-[#C7A97B] text-[9px] uppercase tracking-wider font-medium shrink-0">
                        Default
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-[#1C1917]/75 font-light leading-relaxed">
                    <p>{addr.streetAddress}</p>
                    {addr.landmark && (
                      <p className="text-[11px] text-[#1C1917]/55 mt-1">Landmark: {addr.landmark}</p>
                    )}
                  </div>
                </div>

                <div className="pt-4 border-t border-[#E6DFD5] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => openEditForm(addr)}
                        className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.16em] text-[#8C6D3B] hover:text-[#1C1917]"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Edit</span>
                      </button>

                      {confirmDeleteId === addr.id ? (
                        <span className="inline-flex items-center gap-2 text-[10px]">
                          <button
                            type="button"
                            onClick={() => handleDelete(addr)}
                            disabled={actionId === addr.id}
                            className="text-red-700 font-medium uppercase tracking-wider"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-stone-500 uppercase tracking-wider"
                          >
                            No
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(addr.id)}
                          className="inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.16em] text-stone-400 hover:text-red-700"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>

                    {!addr.isDefault && (
                      <button
                        type="button"
                        onClick={() => handleSetDefault(addr)}
                        disabled={actionId === addr.id}
                        className="inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.16em] text-[#1C1917] hover:text-[#8C6D3B] disabled:opacity-50"
                      >
                        <Check className="w-3 h-3 text-[#C7A97B]" />
                        <span>{actionId === addr.id ? 'Updating...' : 'Make Default'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {!showForm && (
            <button
              type="button"
              onClick={openAddForm}
              className="w-full py-4 border border-dashed border-[#C7A97B]/60 text-[10px] uppercase tracking-[0.22em] text-[#8C6D3B] hover:bg-[#F9F6F0] transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Another Address</span>
            </button>
          )}
        </div>
      )}
    </CustomerDashboardShell>
  );
}
