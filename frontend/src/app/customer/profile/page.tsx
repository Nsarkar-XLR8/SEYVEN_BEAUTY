'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { User, Lock, ShieldCheck, CheckCircle2, AlertCircle, ArrowUpRight } from 'lucide-react';
import { CustomerDashboardShell } from '@/components/customer/customer-dashboard-shell';
import { useAuth } from '@/context/auth-context';
import { apiFetch } from '@/lib/api-client';
import { getApiErrorMessage, isDemoSessionToken } from '@/lib/customer-orders';

export default function CustomerProfilePage() {
  const { user, refreshProfile } = useAuth();

  const [fullName, setFullName] = useState(user?.fullName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setFullName(user?.fullName || '');
    setEmail(user?.email || '');
    // Only reset when switching accounts so background refreshes never overwrite typing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);

    const cleanName = fullName.trim().replace(/\s+/g, ' ');
    const cleanEmail = email.trim();

    if (cleanName.length < 2) {
      setProfileMsg({ type: 'error', text: 'Please enter your full name (at least 2 characters).' });
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setProfileMsg({ type: 'error', text: 'Please enter a valid email address or leave it blank.' });
      return;
    }
    if (isDemoSessionToken()) {
      setProfileMsg({
        type: 'error',
        text: 'Profile changes are unavailable in preview mode. Please sign in with a live account.',
      });
      return;
    }

    setProfileSaving(true);
    try {
      const payload: { fullName: string; email?: string } = { fullName: cleanName };
      if (cleanEmail) payload.email = cleanEmail;

      await apiFetch('/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      await refreshProfile();
      setProfileMsg({ type: 'success', text: 'Your profile has been updated gracefully.' });
    } catch (err) {
      setProfileMsg({
        type: 'error',
        text: getApiErrorMessage(err, 'We could not update your profile right now. Please try again.'),
      });
    } finally {
      setProfileSaving(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);

    if (!currentPassword) {
      setPwMsg({ type: 'error', text: 'Please enter your current password.' });
      return;
    }
    if (newPassword.length < 6) {
      setPwMsg({ type: 'error', text: 'Your new password must be at least 6 characters long.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwMsg({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }
    if (isDemoSessionToken()) {
      setPwMsg({
        type: 'error',
        text: 'Password changes are unavailable in preview mode. Please sign in with a live account.',
      });
      return;
    }

    setPwSaving(true);
    try {
      await apiFetch('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwMsg({ type: 'success', text: 'Your password has been changed successfully.' });
    } catch (err) {
      setPwMsg({
        type: 'error',
        text: getApiErrorMessage(err, 'We could not update your password. Please check and try again.'),
      });
    } finally {
      setPwSaving(false);
    }
  };

  return (
    <CustomerDashboardShell
      eyebrow="ACCOUNT & SECURITY"
      title="My Profile"
      subtitle="Keep your personal details current for a smoother checkout and delivery experience."
    >
      {/* Personal Details */}
      <form onSubmit={handleProfileSubmit} className="bg-white border border-[#E6DFD5] p-6 sm:p-8 space-y-6">
        <div className="flex items-center gap-2.5 pb-4 border-b border-[#E6DFD5]">
          <User className="w-4 h-4 text-[#C7A97B] stroke-[1.6]" />
          <h2 className="text-xs uppercase tracking-[0.22em] text-[#1C1917] font-medium">
            Personal Information
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="space-y-2">
            <label htmlFor="profile-name" className="block text-[10px] uppercase tracking-[0.2em] text-[#1C1917]/70 font-medium">
              Full Name
            </label>
            <input
              id="profile-name"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              maxLength={150}
              placeholder="Your full name"
              className="w-full bg-[#F9F6F0] border border-[#E6DFD5] focus:border-[#C7A97B] px-4 py-3 text-xs text-[#1C1917] placeholder:text-[#1C1917]/35 focus:outline-none transition-colors"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="profile-phone" className="block text-[10px] uppercase tracking-[0.2em] text-[#1C1917]/70 font-medium">
              Mobile Number (Registered)
            </label>
            <input
              id="profile-phone"
              type="text"
              value={user?.phone || ''}
              readOnly
              className="w-full bg-stone-100/70 border border-[#E6DFD5] px-4 py-3 text-xs font-mono text-[#1C1917]/60 cursor-not-allowed"
            />
            <p className="text-[10px] text-[#1C1917]/50 font-light">Used to verify your orders and account security.</p>
          </div>

          <div className="space-y-2 sm:col-span-2">
            <label htmlFor="profile-email" className="block text-[10px] uppercase tracking-[0.2em] text-[#1C1917]/70 font-medium">
              Email Address (Optional)
            </label>
            <input
              id="profile-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full bg-[#F9F6F0] border border-[#E6DFD5] focus:border-[#C7A97B] px-4 py-3 text-xs text-[#1C1917] placeholder:text-[#1C1917]/35 focus:outline-none transition-colors sm:max-w-md"
            />
            <p className="text-[10px] text-[#1C1917]/50 font-light">For receipts and password recovery assistance.</p>
          </div>
        </div>

        {profileMsg && (
          <div
            className={`flex items-start gap-2.5 p-3.5 text-xs font-light border ${
              profileMsg.type === 'success'
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
                : 'bg-red-50/70 border-red-200 text-red-800'
            }`}
          >
            {profileMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{profileMsg.text}</span>
          </div>
        )}

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={profileSaving}
            className="px-8 py-3 bg-[#1C1917] hover:bg-[#8C6D3B] disabled:opacity-50 text-[#FAF8F5] text-[10px] uppercase tracking-[0.22em] font-medium transition-colors cursor-pointer"
          >
            {profileSaving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>

      {/* Change Password */}
      <form onSubmit={handlePasswordSubmit} className="bg-white border border-[#E6DFD5] p-6 sm:p-8 space-y-6">
        <div className="flex items-center gap-2.5 pb-4 border-b border-[#E6DFD5]">
          <Lock className="w-4 h-4 text-[#C7A97B] stroke-[1.6]" />
          <h2 className="text-xs uppercase tracking-[0.22em] text-[#1C1917] font-medium">
            Change Password
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="space-y-2 sm:col-span-2">
            <label htmlFor="current-pw" className="block text-[10px] uppercase tracking-[0.2em] text-[#1C1917]/70 font-medium">
              Current Password
            </label>
            <input
              id="current-pw"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Enter current password"
              className="w-full bg-[#F9F6F0] border border-[#E6DFD5] focus:border-[#C7A97B] px-4 py-3 text-xs text-[#1C1917] placeholder:text-[#1C1917]/35 focus:outline-none transition-colors sm:max-w-md"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="new-pw" className="block text-[10px] uppercase tracking-[0.2em] text-[#1C1917]/70 font-medium">
              New Password
            </label>
            <input
              id="new-pw"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              maxLength={50}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="w-full bg-[#F9F6F0] border border-[#E6DFD5] focus:border-[#C7A97B] px-4 py-3 text-xs text-[#1C1917] placeholder:text-[#1C1917]/35 focus:outline-none transition-colors"
            />
          </div>

          <div className="space-y-2">
            <label htmlFor="confirm-pw" className="block text-[10px] uppercase tracking-[0.2em] text-[#1C1917]/70 font-medium">
              Confirm New Password
            </label>
            <input
              id="confirm-pw"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              maxLength={50}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              className="w-full bg-[#F9F6F0] border border-[#E6DFD5] focus:border-[#C7A97B] px-4 py-3 text-xs text-[#1C1917] placeholder:text-[#1C1917]/35 focus:outline-none transition-colors"
            />
          </div>
        </div>

        <p className="text-[11px] text-[#1C1917]/55 font-light leading-relaxed">
          Signed in with a one-time code instead of a password? Use “Forgot Password” on the sign-in window to
          set one for future logins.
        </p>

        {pwMsg && (
          <div
            className={`flex items-start gap-2.5 p-3.5 text-xs font-light border ${
              pwMsg.type === 'success'
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
                : 'bg-red-50/70 border-red-200 text-red-800'
            }`}
          >
            {pwMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{pwMsg.text}</span>
          </div>
        )}

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={pwSaving}
            className="px-8 py-3 bg-[#1C1917] hover:bg-[#8C6D3B] disabled:opacity-50 text-[#FAF8F5] text-[10px] uppercase tracking-[0.22em] font-medium transition-colors cursor-pointer"
          >
            {pwSaving ? 'Updating...' : 'Update Password'}
          </button>
        </div>
      </form>

      {/* Privacy Footer Link */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-5 bg-[#F9F6F0] border border-[#E6DFD5]">
        <div className="flex items-center gap-3 text-xs text-[#1C1917]/70 font-light">
          <ShieldCheck className="w-4 h-4 text-[#C7A97B] shrink-0" />
          <span>Your personal data is encrypted and never shared outside SEYVEN fulfilment.</span>
        </div>
        <Link
          href="/customer/privacy-center"
          className="inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.18em] text-[#8C6D3B] hover:text-[#1C1917] shrink-0"
        >
          <span>Privacy Center</span>
          <ArrowUpRight className="w-3 h-3" />
        </Link>
      </div>
    </CustomerDashboardShell>
  );
}
