'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Package,
  MapPin,
  User,
  Truck,
  MessageCircle,
  LogOut,
  ArrowUpRight,
} from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useCart } from '@/context/cart-context';
import { getPrimaryConciergeAction } from '@/lib/concierge';

interface CustomerDashboardShellProps {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { href: '/customer/account', label: 'Overview', icon: LayoutDashboard },
  { href: '/customer/orders', label: 'My Orders', icon: Package },
  { href: '/customer/addresses', label: 'Addresses', icon: MapPin },
  { href: '/customer/profile', label: 'Profile', icon: User },
];

export function CustomerDashboardShell({
  eyebrow = 'SEYVEN SANCTUARY',
  title,
  subtitle,
  actions,
  children,
}: CustomerDashboardShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, isAuthenticated, isLoading, logout, openAuthModal } = useAuth();
  const { settings } = useCart();
  const concierge = getPrimaryConciergeAction(settings);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (mounted && !isLoading && !isAuthenticated) {
      router.replace('/');
      openAuthModal();
    }
  }, [mounted, isLoading, isAuthenticated, router, openAuthModal]);

  const handleLogout = async () => {
    await logout();
    router.push('/');
  };

  if (!mounted || isLoading) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center bg-white">
        <div className="flex flex-col items-center gap-4">
          <div className="w-8 h-8 border-2 border-[#C7A97B] border-t-transparent animate-spin rounded-full" />
          <span className="text-[10px] uppercase tracking-[0.25em] text-[#1C1917]/50">
            Opening your sanctuary
          </span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-sm text-[#1C1917]/70 font-light">
          Please sign in to view your private account sanctuary.
        </p>
        <button
          type="button"
          onClick={openAuthModal}
          className="px-8 py-3 bg-[#1C1917] hover:bg-[#8C6D3B] text-[#FAF8F5] text-xs uppercase tracking-[0.22em] transition-colors"
        >
          Sign In
        </button>
      </div>
    );
  }

  const isNavActive = (href: string) =>
    pathname === href || (href !== '/customer/account' && pathname.startsWith(`${href}/`));

  const initials = (user.fullName || user.phone || 'S')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

  return (
    <div className="w-full min-h-[80vh] bg-white">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[#E6DFD5]">
          <div className="space-y-2">
            <span className="text-[10px] uppercase tracking-[0.28em] text-[#C7A97B] font-medium">
              {eyebrow}
            </span>
            <h1 className="text-2xl sm:text-3xl font-serif uppercase tracking-[0.16em] font-light text-[#1C1917]">
              {title}
            </h1>
            {subtitle && (
              <p className="text-xs text-[#1C1917]/65 font-light tracking-wide leading-relaxed">
                {subtitle}
              </p>
            )}
          </div>
          {actions && <div className="shrink-0">{actions}</div>}
        </div>

        {/* Mobile Navigation */}
        <div className="lg:hidden -mx-4 px-4 overflow-x-auto pb-1">
          <nav className="flex items-center gap-2 min-w-max">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = isNavActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 text-[11px] uppercase tracking-[0.15em] border transition-colors ${
                    active
                      ? 'bg-[#1C1917] text-[#FAF8F5] border-[#1C1917]'
                      : 'bg-[#F9F6F0] text-[#1C1917] border-[#E6DFD5] hover:border-[#C7A97B]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 stroke-[1.6]" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
            <Link
              href="/track-order"
              className="inline-flex items-center gap-2 px-4 py-2.5 text-[11px] uppercase tracking-[0.15em] border bg-[#F9F6F0] text-[#1C1917] border-[#E6DFD5] hover:border-[#C7A97B]"
            >
              <Truck className="w-3.5 h-3.5 stroke-[1.6]" />
              <span>Track</span>
            </Link>
          </nav>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Desktop Sidebar */}
          <aside className="hidden lg:block lg:col-span-3">
            <div className="bg-[#F9F6F0] border border-[#E6DFD5] p-5 sticky top-28 space-y-6">
              <div className="flex items-center gap-3 pb-5 border-b border-[#E6DFD5]">
                <div className="w-11 h-11 rounded-full bg-[#1C1917] text-[#C7A97B] flex items-center justify-center text-sm font-serif tracking-widest shrink-0">
                  {initials || 'S'}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-serif text-[#1C1917] truncate">
                    {user.fullName || 'Valued Client'}
                  </p>
                  <p className="text-[11px] text-[#1C1917]/60 font-mono truncate">{user.phone}</p>
                </div>
              </div>

              <nav className="space-y-1">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = isNavActive(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`flex items-center gap-3 px-3.5 py-3 text-xs tracking-[0.12em] uppercase transition-all ${
                        active
                          ? 'bg-[#1C1917] text-[#FAF8F5] font-medium'
                          : 'text-[#1C1917]/75 hover:bg-white hover:text-[#1C1917]'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 stroke-[1.5] ${
                          active ? 'text-[#C7A97B]' : 'text-[#C7A97B]'
                        }`}
                      />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}

                <Link
                  href="/track-order"
                  className="flex items-center justify-between px-3.5 py-3 text-xs tracking-[0.12em] uppercase text-[#1C1917]/75 hover:bg-white hover:text-[#1C1917] transition-all"
                >
                  <span className="flex items-center gap-3">
                    <Truck className="w-4 h-4 stroke-[1.5] text-[#C7A97B]" />
                    <span>Track Parcel</span>
                  </span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-[#1C1917]/40" />
                </Link>
              </nav>

              <div className="pt-4 border-t border-[#E6DFD5] space-y-2">
                <a
                  href={concierge.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between px-3.5 py-3 text-xs tracking-[0.12em] uppercase text-[#8C6D3B] hover:bg-white transition-all"
                >
                  <span className="flex items-center gap-3">
                    <MessageCircle className="w-4 h-4 stroke-[1.5]" />
                    <span>Concierge</span>
                  </span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full flex items-center gap-3 px-3.5 py-3 text-xs tracking-[0.12em] uppercase text-stone-500 hover:text-[#1C1917] hover:bg-white transition-all text-left"
                >
                  <LogOut className="w-4 h-4 stroke-[1.5]" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          </aside>

          {/* Main Content */}
          <div className="lg:col-span-9 space-y-6 min-w-0">
            {children}
            <div className="flex lg:hidden items-center justify-between pt-4 border-t border-[#E6DFD5] text-[11px] uppercase tracking-[0.15em]">
              <a
                href={concierge.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-[#8C6D3B]"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>{concierge.shortLabel} Concierge</span>
              </a>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-2 text-stone-500"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
