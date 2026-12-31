'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  StaffUser,
  StaffRole,
  AdminOrder,
  OrderStatus,
  CODVerificationStatus,
  QRBatch,
  ScanAnomaly,
  RedirectRule,
  AdminCategory,
  AdminProduct,
} from '../types/admin';
import {
  STAFF_USERS,
  INITIAL_ORDERS,
  INITIAL_CATEGORIES,
  INITIAL_PRODUCTS,
  INITIAL_QR_BATCHES,
  INITIAL_ANOMALIES,
  INITIAL_REDIRECTS,
} from '../data/admin-data';
import { API_BASE_URL } from '@/lib/api-config';
import { updateGlobalDeliveryFeeConfig } from '@/data/bangladesh-districts';

interface AdminContextType {
  staffUser: StaffUser | null;
  isAuthenticated: boolean;
  isReady: boolean;
  login: (email: string, pass: string) => Promise<{ success: boolean; error?: string }>;
  logout: (reason?: string) => void;
  switchRole: (role: StaffRole) => void;
  hasRole: (allowedRoles: StaffRole[]) => boolean;

  // Orders
  orders: AdminOrder[];
  updateOrderStatus: (
    orderId: string,
    nextStatus: OrderStatus,
    notes?: string,
    trackingCode?: string,
    courier?: 'Pathao' | 'Steadfast',
  ) => Promise<{ success: boolean; message?: string }>;
  saveResellerDispatch: (
    orderId: string,
    payload: {
      supplierName: string;
      supplierOrderRef?: string;
      supplierProductCostBdt: number;
      supplierDeliveryFeeBdt: number;
      supplierPackagingFeeBdt: number;
      trackingCode?: string;
      supplierSettlementStatus?: string;
    },
  ) => Promise<{ success: boolean; order?: any; message?: string }>;
  updateResellerSettlement: (
    orderId: string,
    settlementStatus: 'PENDING' | 'RECEIVABLE' | 'SETTLED' | 'RTO_LOSS',
  ) => Promise<{ success: boolean; message?: string }>;
  updateOrderReturn: (
    orderId: string,
    payload: {
      returnReceiptStatus?: 'NOT_RECEIVED' | 'RECEIVED' | 'CLAIMED';
      returnReason?: string;
      returnNetLossBdt?: number;
      returnedAt?: string;
      returnConsignmentId?: string;
      returnCourierStatus?: string;
    },
  ) => Promise<{ success: boolean; order?: any; message?: string }>;
  syncCourierReturns: () => Promise<{ checked: number; updated: number }>;
  updateCODVerification: (orderId: string, status: CODVerificationStatus, notes?: string) => void;
  assignCourier: (
    orderId: string,
    courier: 'Pathao' | 'Steadfast',
    consignmentId?: string,
  ) => Promise<{ success: boolean; consignmentId?: string; message?: string; courier?: 'Pathao' | 'Steadfast'; failover?: boolean }>;
  smartDispatchCourier: (
    orderId: string,
    preferredCourier?: 'Pathao' | 'Steadfast',
  ) => Promise<{ success: boolean; consignmentId?: string; message?: string; courier?: 'Pathao' | 'Steadfast'; failover?: boolean; primaryError?: string }>;
  addManualOrder: (data: {
    customerName: string;
    customerPhone: string;
    customerEmail?: string;
    shippingAddress: string;
    zone: string;
    district: string;
    items: import('../types/admin').OrderItem[];
    subtotal: number;
    deliveryFee: number;
    discount?: number;
    totalAmount: number;
    paymentMethod: 'COD' | 'BKASH' | 'NAGAD' | 'CARD';
    source?: string;
    status?: OrderStatus;
    advancePaid?: number;
    agentNotes?: string;
  }) => Promise<AdminOrder>;
  createReplacementOrder: (data: {
    sourceOrderId: string;
    items: import('../types/admin').OrderItem[];
    customerName: string;
    customerPhone: string;
    customerEmail?: string;
    shippingAddress: string;
    zone: string;
    district: string;
    defectReason: string;
    agentNotes?: string;
    initialStatus?: 'CONFIRMED' | 'PACKED';
    autoBookCourier?: 'Pathao' | 'Steadfast';
  }) => Promise<AdminOrder>;
  refreshOrders: () => Promise<void>;
  syncPathaoOrders: () => Promise<{ success: boolean; scanned?: number; updatedCount?: number; settledCount?: number; message?: string }>;
  checkPathaoHealth: () => Promise<{ connected: boolean; storeCount?: number; error?: string }>;
  isSyncingOrders: boolean;
  deleteOrder: (orderId: string) => Promise<{ success: boolean; message?: string }>;

  // Categories & Products (Zero-loss sync)
  categories: AdminCategory[];
  addCategory: (cat: Omit<AdminCategory, 'id' | 'productCount'>) => Promise<void>;
  deleteCategory: (categoryId: string) => Promise<boolean>;
  products: AdminProduct[];
  addProduct: (prod: Omit<AdminProduct, 'id' | 'createdAt'>) => Promise<{ success: boolean; error?: string }>;
  addBulkProducts: (prods: AdminProduct[]) => void;
  updateProduct: (productIdOrSlug: string, updatedFields: Partial<AdminProduct>) => Promise<boolean>;
  updateProductState: (productId: string, state: AdminProduct['state']) => Promise<boolean>;
  updateProductPrice: (productId: string, newPriceBdt: number, compareAtPriceBdt?: number) => Promise<boolean>;
  deleteProduct: (productId: string) => Promise<boolean>;
  refreshCatalog: () => Promise<void>;

  // QR Batches & Anomalies
  qrBatches: QRBatch[];
  generateQRBatch: (batch: Omit<QRBatch, 'id' | 'createdAt' | 'downloadUrl'>) => QRBatch;
  anomalies: ScanAnomaly[];
  resolveAnomaly: (id: string, notes?: string) => void;

  // Site Redirects & Edge Cache
  redirects: RedirectRule[];
  addRedirect: (source: string, dest: string, code: 301 | 302, notes: string) => void;
  toggleRedirect: (id: string) => void;
  deleteRedirect: (id: string) => void;
  lastPurgedAt: string | null;
  purgeEdgeCache: (scope: string) => void;

  // Platform Settings (Single Source of Truth)
  platformSettings: AdminPlatformSettings;
  updatePlatformSettings: (settings: Partial<AdminPlatformSettings>) => void;
}

export interface AdminPlatformSettings {
  supportPhone: string;
  supportWhatsApp: string;
  supportMessenger?: string;
  supportInstagram?: string;
  supportFacebook?: string;
  standardDeliveryDhakaBdt?: number;
  standardDeliveryOutsideBdt?: number;
  freeDeliveryThresholdBdt?: number;
  isVatEnabled?: boolean;
  vatRatePercent?: number;
}

const AdminContext = createContext<AdminContextType | undefined>(undefined);

const STORAGE_KEYS = {
  STAFF: 'seyven_admin_staff_profile_v3',
  TOKEN: 'seyven_admin_jwt_v3',
  REFRESH_TOKEN: 'seyven_admin_refresh_token_v3',
  LOGIN_AT: 'seyven_admin_login_at_v3',
  LAST_ACTIVE_AT: 'seyven_admin_last_active_at_v3',
  ORDERS: 'seyven_admin_orders_v3',
  CATEGORIES: 'seyven_admin_categories_v3',
  PRODUCTS: 'seyven_admin_products_v3',
  QR_BATCHES: 'seyven_admin_qr_batches_v3',
  ANOMALIES: 'seyven_admin_anomalies_v3',
  REDIRECTS: 'seyven_admin_redirects_v3',
  PURGED: 'seyven_admin_cache_purged_v3',
};

// Security Constraints: 1-hour Inactivity auto-logout & 8-hour Hard Shift Limit
export const INACTIVITY_TIMEOUT_MS = 60 * 60 * 1000; // 1 Hour
export const MAX_SESSION_LIFETIME_MS = 8 * 60 * 60 * 1000; // 8 Hours

function safeStorageSet(key: string, value: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err: any) {
    console.warn(`[SafeStorage] Quota or write notice on "${key}":`, err?.message);
    try {
      // For large collections (e.g. 1000+ products), save a lightweight representation without bulky text/data-urls
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        const lightweight = parsed.map((item: any) => {
          if (item && typeof item === 'object') {
            return {
              id: item.id,
              slug: item.slug,
              titleEn: item.titleEn,
              titleBn: item.titleBn,
              brand: item.brand,
              category: item.category,
              priceBdt: item.priceBdt,
              priceRangeBdt: item.priceRangeBdt,
              state: item.state,
              publicationState: item.publicationState,
              volume: item.volume,
              variants: Array.isArray(item.variants)
                ? item.variants.map((v: any) => ({
                    id: v.id,
                    volume: v.volume,
                    priceBdt: v.priceBdt,
                    sku: v.sku,
                    inStock: v.inStock ?? true,
                  }))
                : [],
              variantsCount: item.variantsCount || item.variants?.length || 1,
              imageUrl: typeof item.imageUrl === 'string' && item.imageUrl.length < 500
                ? item.imageUrl
                : '',
              bstiApproved: item.bstiApproved,
              createdAt: item.createdAt,
            };
          }
          return item;
        });
        localStorage.setItem(key, JSON.stringify(lightweight));
        return true;
      }
    } catch {
      // If even lightweight exceeds quota, do NOT delete anything from local memory!
      // The complete product catalog remains intact in React state and is backed by server API.
      return false;
    }
    return false;
  }
}

function isJwtExpired(token: string | null, bufferSeconds = 60): boolean {
  if (!token) return true;
  if (token.startsWith('admin_jwt_')) return false;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    const parsed = JSON.parse(jsonPayload);
    if (!parsed.exp) return false;
    return Date.now() >= (parsed.exp - bufferSeconds) * 1000;
  } catch {
    return false;
  }
}

let activeRefreshPromise: Promise<string | null> | null = null;

async function refreshAdminToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  const refreshToken = localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN);
  if (!refreshToken) return null;

  if (activeRefreshPromise) return activeRefreshPromise;

  activeRefreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (res.ok) {
        const tokens = await res.json();
        if (tokens?.accessToken) {
          safeStorageSet(STORAGE_KEYS.TOKEN, tokens.accessToken);
          if (tokens.refreshToken) {
            safeStorageSet(STORAGE_KEYS.REFRESH_TOKEN, tokens.refreshToken);
          }
          return tokens.accessToken as string;
        }
      }
    } catch (err) {
      console.warn('[AdminContext] Token refresh failed:', err);
    } finally {
      activeRefreshPromise = null;
    }
    return null;
  })();

  return activeRefreshPromise;
}

function getAdminAuthHeader(): string {
  if (typeof window === 'undefined') return 'Bearer admin_jwt_demo';
  const token = localStorage.getItem(STORAGE_KEYS.TOKEN);
  return token ? `Bearer ${token}` : 'Bearer admin_jwt_demo';
}

async function adminFetch(
  input: string,
  init: RequestInit = {},
  onUnauthorized?: () => void
): Promise<Response> {
  let token = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.TOKEN) : null;

  // 1. Proactively refresh if access token is expired
  if (token && isJwtExpired(token)) {
    const freshToken = await refreshAdminToken();
    if (freshToken) {
      token = freshToken;
    } else {
      if (onUnauthorized) onUnauthorized();
    }
  }

  const headers = new Headers(init.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  } else {
    headers.set('Authorization', 'Bearer admin_jwt_demo');
  }

  let res = await fetch(input, { ...init, headers });

  // 2. Reactive retry: if backend returns 401, refresh token and retry request once
  if (res.status === 401) {
    const refreshedToken = await refreshAdminToken();
    if (refreshedToken) {
      headers.set('Authorization', `Bearer ${refreshedToken}`);
      res = await fetch(input, { ...init, headers });
    } else {
      if (onUnauthorized) onUnauthorized();
    }
  }

  return res;
}

function sanitizeProductsForStorage(prods: AdminProduct[]): AdminProduct[] {
  return prods.map((p) => {
    const isBulkyImg = p.imageUrl && p.imageUrl.startsWith('data:image') && p.imageUrl.length > 500;
    const cleanImg = isBulkyImg ? '' : (p.imageUrl || '');
    const cleanImages = p.images?.map((img) =>
      img && img.startsWith('data:image') && img.length > 500 ? '' : img
    ).filter(Boolean) || (cleanImg ? [cleanImg] : []);
    return {
      ...p,
      imageUrl: cleanImg,
      images: cleanImages,
    };
  });
}

const DEFAULT_ADMIN_SETTINGS: AdminPlatformSettings = {
  supportPhone: '+880 1999 181198',
  supportWhatsApp: '+880 1999 181198',
  supportMessenger: 'https://m.me/seyvenofficial',
  supportInstagram: 'https://www.instagram.com/seyven_beauty/',
  supportFacebook: 'https://www.facebook.com/seyvenofficial',
  standardDeliveryDhakaBdt: 70,
  standardDeliveryOutsideBdt: 130,
  freeDeliveryThresholdBdt: 3000,
  isVatEnabled: false,
  vatRatePercent: 5,
};

export function AdminProvider({ children }: { children: React.ReactNode }) {
  const [staffUser, setStaffUser] = useState<StaffUser | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [orders, setOrders] = useState<AdminOrder[]>(INITIAL_ORDERS);
  const [categories, setCategories] = useState<AdminCategory[]>(INITIAL_CATEGORIES);
  const [products, setProducts] = useState<AdminProduct[]>(INITIAL_PRODUCTS);
  const [qrBatches, setQrBatches] = useState<QRBatch[]>(INITIAL_QR_BATCHES);
  const [anomalies, setAnomalies] = useState<ScanAnomaly[]>(INITIAL_ANOMALIES);
  const [redirects, setRedirects] = useState<RedirectRule[]>(INITIAL_REDIRECTS);
  const [platformSettings, setPlatformSettings] = useState<AdminPlatformSettings>(DEFAULT_ADMIN_SETTINGS);
  const [lastPurgedAt, setLastPurgedAt] = useState<string | null>(null);
  const [isSyncingOrders, setIsSyncingOrders] = useState(false);

  // Sync dynamic delivery fees to logistics district resolver
  useEffect(() => {
    if (platformSettings) {
      updateGlobalDeliveryFeeConfig({
        insideDhakaFee: Number(platformSettings.standardDeliveryDhakaBdt) || 70,
        outsideDhakaFee: Number(platformSettings.standardDeliveryOutsideBdt) || 130,
      });
    }
  }, [platformSettings]);

  const updatePlatformSettings = useCallback((newSettings: Partial<AdminPlatformSettings>) => {
    setPlatformSettings((prev) => {
      const merged = { ...prev, ...newSettings };
      if (typeof window !== 'undefined') {
        localStorage.setItem('seyven_platform_settings', JSON.stringify(merged));
      }
      return merged;
    });
  }, []);

  const logout = useCallback((reason?: string) => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(STORAGE_KEYS.STAFF);
      localStorage.removeItem(STORAGE_KEYS.TOKEN);
      localStorage.removeItem(STORAGE_KEYS.REFRESH_TOKEN);
      localStorage.removeItem(STORAGE_KEYS.LOGIN_AT);
      localStorage.removeItem(STORAGE_KEYS.LAST_ACTIVE_AT);
      if (reason) {
        sessionStorage.setItem('seyven_admin_logout_reason', reason);
      }
    }
    setStaffUser(null);
  }, []);

  const handleUnauthorized = useCallback(() => {
    console.warn('[AdminContext] Session expired or invalid. Logging out.');
    logout();
  }, [logout]);

  const refreshOrders = async () => {
    const apiUrl = API_BASE_URL;
    setIsSyncingOrders(true);
    try {
      const limit = 100;
      const firstRes = await adminFetch(`${apiUrl}/orders?limit=${limit}&page=1`, {}, handleUnauthorized);
      if (!firstRes.ok) return;
      const firstData = await firstRes.json();
      const firstList = firstData?.items || (Array.isArray(firstData) ? firstData : null);
      if (!Array.isArray(firstList)) return;

      // Load all pages so older months are never cut off at the 100-order cap
      const allRaw: any[] = [...firstList];
      const totalPages =
        Number(firstData?.totalPages) ||
        Math.ceil(Number(firstData?.total || firstList.length) / limit) ||
        1;
      for (let page = 2; page <= Math.min(totalPages, 20); page++) {
        const res = await adminFetch(`${apiUrl}/orders?limit=${limit}&page=${page}`, {}, handleUnauthorized);
        if (!res.ok) break;
        const data = await res.json();
        const list = data?.items;
        if (!Array.isArray(list) || list.length === 0) break;
        allRaw.push(...list);
      }

      const normalized = allRaw.map((o: any) => {
        const trackId = o.consignmentId || o.courierBookingId || o.trackingCode;
        const providerUpper = String(o.courierProvider || '').toUpperCase();
        const inferredCourier =
          providerUpper === 'PATHAO'
            ? 'Pathao'
            : providerUpper === 'STEADFAST'
            ? 'Steadfast'
            : o.courier;
        const isSteadfast = inferredCourier === 'Steadfast' || providerUpper === 'STEADFAST';
        const isPathao = inferredCourier === 'Pathao' || providerUpper === 'PATHAO';
        const defaultTrackingUrl = trackId
          ? isSteadfast
            ? `https://steadfast.com.bd/t/${trackId}`
            : isPathao
            ? `https://merchant.pathao.com/tracking?consignment_id=${trackId}`
            : undefined
          : undefined;
        return {
          ...o,
          id: o.orderNumber || o.id,
          courier: inferredCourier,
          courierProvider: o.courierProvider || null,
          courierPaymentStatus: o.courierPaymentStatus || null,
          courierInvoiceId: o.courierInvoiceId || null,
          courierDeliveryFeeBdt: o.courierDeliveryFeeBdt != null ? Number(o.courierDeliveryFeeBdt) : null,
          courierCodFeeBdt: o.courierCodFeeBdt != null ? Number(o.courierCodFeeBdt) : null,
          consignmentId: trackId,
          courierTrackingUrl: o.courierTrackingUrl || defaultTrackingUrl,
        };
      });
      setOrders(normalized);
      safeStorageSet(STORAGE_KEYS.ORDERS, JSON.stringify(normalized));
    } catch {
      // Graceful fallback to cached state
    } finally {
      setIsSyncingOrders(false);
    }
  };

  const normalizeProduct = (p: any) => ({
    ...p,
    category: typeof p.category === 'object' && p.category ? (p.category.nameEn || p.category.slug || 'Curated Care') : (p.category || 'Curated Care'),
  });

  const refreshCatalog = async () => {
    const apiUrl = API_BASE_URL;
    try {
      // 1. Fetch real products directly from backend (including DRAFTs for admin desk)
      const pRes = await adminFetch(`${apiUrl}/catalog/products?includeDrafts=true`, { cache: 'no-store' }, handleUnauthorized);
      if (pRes.ok) {
        const pData = await pRes.json();
        if (Array.isArray(pData)) {
          const formatted = pData
            .filter((p) => p && !p.id?.startsWith('dummy-'))
            .map(normalizeProduct);
          setProducts(formatted);
          safeStorageSet(STORAGE_KEYS.PRODUCTS, JSON.stringify(sanitizeProductsForStorage(formatted)));
        }
      }

      // 2. Fetch real categories directly from backend (flat=true allows seamless hierarchical indexing)
      const cRes = await adminFetch(`${apiUrl}/catalog/categories?flat=true`, { cache: 'no-store' }, handleUnauthorized);
      if (cRes.ok) {
        const cData = await cRes.json();
        if (Array.isArray(cData)) {
          const mapped: AdminCategory[] = cData.map((d: any, idx: number) => ({
            id: d.id || `cat-${idx}`,
            nameEn: d.nameEn || '',
            nameBn: d.nameBn || '',
            slug: d.slug || '',
            iconName: 'Sparkles',
            sortOrder: d.sortOrder || idx + 1,
            productCount: d.productCount || 0,
            isActive: true,
            parentId: d.parentId || null,
          }));
          setCategories(mapped);
          safeStorageSet(STORAGE_KEYS.CATEGORIES, JSON.stringify(mapped));
        }
      }
    } catch (err) {
      console.warn('[AdminContext] refreshCatalog warning:', err);
    }
  };

  useEffect(() => {
    let orderPollInterval: NodeJS.Timeout | null = null;

    const initAuthAndData = async () => {
      try {
        if (typeof window !== 'undefined') {
          localStorage.removeItem('seyven_admin_products_v2');
          localStorage.removeItem('seyven_admin_categories_v2');
          localStorage.removeItem('seyven_admin_orders_v2');
          localStorage.removeItem('seyven_admin_products');
          localStorage.removeItem('seyven_admin_categories');
        }

        const savedStaff = localStorage.getItem(STORAGE_KEYS.STAFF);
        const savedToken = localStorage.getItem(STORAGE_KEYS.TOKEN);
        const savedRefreshToken = localStorage.getItem(STORAGE_KEYS.REFRESH_TOKEN);
        const loginAtStr = localStorage.getItem(STORAGE_KEYS.LOGIN_AT);
        const lastActiveStr = localStorage.getItem(STORAGE_KEYS.LAST_ACTIVE_AT);
        const currentTime = Date.now();

        // Security Guard 1: Enforce 8-Hour Maximum Session Lifetime
        if (loginAtStr) {
          const loginAt = parseInt(loginAtStr, 10);
          if (!isNaN(loginAt) && currentTime - loginAt >= MAX_SESSION_LIFETIME_MS) {
            console.warn('[AdminSecurity] Session exceeded 8-hour shift. Enforcing logout on startup.');
            logout('Maximum 8-hour shift expired. For security, please re-authenticate.');
            return;
          }
        }

        // Security Guard 2: Enforce 1-Hour Inactivity Auto-Logout
        if (lastActiveStr) {
          const lastActive = parseInt(lastActiveStr, 10);
          if (!isNaN(lastActive) && currentTime - lastActive >= INACTIVITY_TIMEOUT_MS) {
            console.warn('[AdminSecurity] Session timed out due to 1 hour of inactivity.');
            logout('Session locked due to 1 hour of inactivity. Please log in again.');
            return;
          }
        }

        // Security Guard 3: if staff or both tokens are missing, clean up and redirect to login
        if (!savedStaff || (!savedToken && !savedRefreshToken)) {
          logout();
        } else {
          // If access token is expired, attempt immediate silent background refresh using refresh token
          if (isJwtExpired(savedToken)) {
            const fresh = await refreshAdminToken();
            if (fresh) {
              try {
                setStaffUser(JSON.parse(savedStaff));
                if (!loginAtStr) safeStorageSet(STORAGE_KEYS.LOGIN_AT, currentTime.toString());
                safeStorageSet(STORAGE_KEYS.LAST_ACTIVE_AT, currentTime.toString());
              } catch {
                logout();
              }
            } else {
              // Both access token and refresh token are invalid or expired!
              console.warn('[AdminContext] Session expired on start. Redirecting to login.');
              logout();
            }
          } else {
            try {
              setStaffUser(JSON.parse(savedStaff));
              if (!loginAtStr) safeStorageSet(STORAGE_KEYS.LOGIN_AT, currentTime.toString());
              safeStorageSet(STORAGE_KEYS.LAST_ACTIVE_AT, currentTime.toString());
            } catch {
              logout();
            }
          }
        }

        const savedOrders = localStorage.getItem(STORAGE_KEYS.ORDERS);
        if (savedOrders) setOrders(JSON.parse(savedOrders));

        const savedCategories = localStorage.getItem(STORAGE_KEYS.CATEGORIES);
        if (savedCategories) setCategories(JSON.parse(savedCategories));

        const savedProducts = localStorage.getItem(STORAGE_KEYS.PRODUCTS);
        if (savedProducts) {
          try {
            const parsed = JSON.parse(savedProducts);
            if (Array.isArray(parsed)) {
              const cleaned = parsed
                .filter((p) => p && !p.id?.startsWith('formulation-') && !p.id?.startsWith('dummy-'))
                .map(normalizeProduct);
              setProducts(cleaned);
            }
          } catch {}
        }

        // Initial live sync directly from PostgreSQL database
        await Promise.allSettled([refreshCatalog(), refreshOrders()]);

        // Sync platform settings from localStorage & backend (Single Source of Truth)
        try {
          const cachedSettings = localStorage.getItem('seyven_platform_settings');
          if (cachedSettings) {
            setPlatformSettings((prev) => ({ ...prev, ...JSON.parse(cachedSettings) }));
          }
        } catch {}

        fetch('/api/settings')
          .then((res) => (res.ok ? res.json() : null))
          .then((json) => {
            if (json?.data) {
              setPlatformSettings((prev) => ({ ...prev, ...json.data }));
              if (typeof window !== 'undefined') {
                localStorage.setItem('seyven_platform_settings', JSON.stringify(json.data));
              }
            }
          })
          .catch(() => {});

        orderPollInterval = setInterval(() => {
          refreshOrders();
        }, 12000);
      } catch (err) {
        console.error('[AdminContext] Initialization error:', err);
      } finally {
        setIsReady(true);
      }
    };

    initAuthAndData();

    return () => {
      if (orderPollInterval) clearInterval(orderPollInterval);
    };
  }, [logout]);

  // User Activity Tracker for 1-hour Inactivity & 8-hour Hard Shift Session Limit
  useEffect(() => {
    if (!staffUser || typeof window === 'undefined') return;

    let lastRecorded = Date.now();

    const recordActivity = () => {
      const now = Date.now();
      // Throttle localStorage updates to at most once every 30 seconds
      if (now - lastRecorded > 30000) {
        lastRecorded = now;
        safeStorageSet(STORAGE_KEYS.LAST_ACTIVE_AT, now.toString());
      }
    };

    const events = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click'];
    events.forEach((evt) => window.addEventListener(evt, recordActivity, { passive: true }));

    // Watchdog timer running every 15 seconds to enforce security cutoffs
    const watchdogInterval = setInterval(() => {
      const now = Date.now();

      // 1. Enforce 8-Hour Absolute Lifetime
      const loginAtStr = localStorage.getItem(STORAGE_KEYS.LOGIN_AT);
      if (loginAtStr) {
        const loginAt = parseInt(loginAtStr, 10);
        if (!isNaN(loginAt) && now - loginAt >= MAX_SESSION_LIFETIME_MS) {
          console.warn('[AdminSecurity] Maximum 8-hour shift expired. Enforcing logout.');
          logout('Maximum 8-hour shift expired. For security, please re-authenticate.');
          return;
        }
      }

      // 2. Enforce 1-Hour Inactivity Timeout
      const lastActiveStr = localStorage.getItem(STORAGE_KEYS.LAST_ACTIVE_AT);
      if (lastActiveStr) {
        const lastActive = parseInt(lastActiveStr, 10);
        if (!isNaN(lastActive) && now - lastActive >= INACTIVITY_TIMEOUT_MS) {
          console.warn('[AdminSecurity] Inactivity timeout (1 hour) exceeded. Enforcing logout.');
          logout('Session locked due to 1 hour of inactivity. Please log in again.');
          return;
        }
      }
    }, 15000);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, recordActivity));
      clearInterval(watchdogInterval);
    };
  }, [staffUser, logout]);

  const login = async (identifier: string, pass: string): Promise<{ success: boolean; error?: string }> => {
    const apiUrl = API_BASE_URL;
    const isDev = process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_ENVIRONMENT !== 'production';

    // Demo bypass only allowed in local development
    if (pass === 'demo') {
      if (!isDev) {
        return {
          success: false,
          error: 'Demo access is strictly disabled on live production. Please authenticate with your staff credentials.',
        };
      }
      const found = STAFF_USERS.find((s) => s.email.toLowerCase() === identifier.toLowerCase());
      const staff = found || STAFF_USERS[0];
      setStaffUser(staff);
      safeStorageSet(STORAGE_KEYS.STAFF, JSON.stringify(staff));
      safeStorageSet(STORAGE_KEYS.TOKEN, 'admin_jwt_' + staff.id);
      const now = Date.now().toString();
      safeStorageSet(STORAGE_KEYS.LOGIN_AT, now);
      safeStorageSet(STORAGE_KEYS.LAST_ACTIVE_AT, now);
      if (typeof window !== 'undefined') {
        sessionStorage.removeItem('seyven_admin_logout_reason');
      }
      return { success: true };
    }

    try {
      const res = await fetch(`${apiUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: identifier.trim(), password: pass }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        return {
          success: false,
          error: data?.message || data?.error || 'Authentication failed. Please verify email and password.',
        };
      }

      const user = data.user;
      const role = user?.role;

      if (!role || role === 'CUSTOMER') {
        return {
          success: false,
          error: 'Access restricted: Your account has Customer role. Contact administrator to grant executive staff permissions.',
        };
      }

      const initials = (user.fullName || user.email || 'SM')
        .split(' ')
        .map((n: string) => n[0])
        .join('')
        .substring(0, 2)
        .toUpperCase();

      const staff: StaffUser = {
        id: user.id,
        name: user.fullName || user.email?.split('@')[0] || 'Staff Member',
        email: user.email || identifier,
        role: role as StaffRole,
        avatar: initials || 'SO',
        title: role === 'SUPER_ADMIN' ? 'Managing Director / Super Admin' : `${role.replace('_', ' ')} Operator`,
      };

      setStaffUser(staff);
      safeStorageSet(STORAGE_KEYS.STAFF, JSON.stringify(staff));
      if (data?.tokens?.accessToken) {
        safeStorageSet(STORAGE_KEYS.TOKEN, data.tokens.accessToken);
      }
      if (data?.tokens?.refreshToken) {
        safeStorageSet(STORAGE_KEYS.REFRESH_TOKEN, data.tokens.refreshToken);
      }
      const now = Date.now().toString();
      safeStorageSet(STORAGE_KEYS.LOGIN_AT, now);
      safeStorageSet(STORAGE_KEYS.LAST_ACTIVE_AT, now);
      if (typeof window !== 'undefined') {
        sessionStorage.removeItem('seyven_admin_logout_reason');
      }
      return { success: true };
    } catch {
      if (isDev) {
        const found = STAFF_USERS.find((s) => s.email.toLowerCase() === identifier.toLowerCase());
        if (found) {
          setStaffUser(found);
          safeStorageSet(STORAGE_KEYS.STAFF, JSON.stringify(found));
          safeStorageSet(STORAGE_KEYS.TOKEN, 'admin_jwt_' + found.id);
          const devNow = Date.now().toString();
          safeStorageSet(STORAGE_KEYS.LOGIN_AT, devNow);
          safeStorageSet(STORAGE_KEYS.LAST_ACTIVE_AT, devNow);
          if (typeof window !== 'undefined') {
            sessionStorage.removeItem('seyven_admin_logout_reason');
          }
          return { success: true };
        }
      }
      return {
        success: false,
        error: 'Unable to reach authentication server. Please check internet connection.',
      };
    }
  };


  const switchRole = (role: StaffRole) => {
    if (!staffUser) return;
    const match = STAFF_USERS.find((s) => s.role === role);
    const updated: StaffUser = match || {
      ...staffUser,
      role,
      title: `${role.replace('_', ' ')} Operator`,
    };
    setStaffUser(updated);
    safeStorageSet(STORAGE_KEYS.STAFF, JSON.stringify(updated));
  };

  const hasRole = (allowedRoles: StaffRole[]) => {
    if (!staffUser) return false;
    if (staffUser.role === 'SUPER_ADMIN') return true;
    return allowedRoles.includes(staffUser.role);
  };

  // Orders
  const updateOrderStatus = async (
    orderId: string,
    nextStatus: OrderStatus,
    notes?: string,
    trackingCode?: string,
    courier?: 'Pathao' | 'Steadfast',
  ): Promise<{ success: boolean; message?: string }> => {
    const apiUrl = API_BASE_URL;
    const trackingUrl = courier === 'Steadfast'
      ? `https://steadfast.com.bd/t/${trackingCode || ''}`
      : `https://merchant.pathao.com/tracking?consignment_id=${trackingCode || ''}`;

    try {
      const res = await adminFetch(`${apiUrl}/admin/orders/${orderId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: nextStatus,
          notes,
          ...(trackingCode ? { trackingCode, courierBookingId: trackingCode } : {}),
          ...(courier ? { courierProvider: courier.toUpperCase() } : {}),
        }),
      }, handleUnauthorized);

      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        const msg = errData?.message || `Backend rejected update (HTTP ${res.status})`;
        return { success: false, message: Array.isArray(msg) ? msg.join(', ') : String(msg) };
      }

      const saved = await res.json().catch(() => null);

      setOrders((prev) => {
        const updated = prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                status: saved?.status || nextStatus,
                ...((trackingCode || saved?.trackingCode) ? {
                  consignmentId: saved?.trackingCode || trackingCode,
                  courierTrackingUrl: trackingUrl,
                } : {}),
                ...(courier || saved?.courierProvider
                  ? { courierProvider: saved?.courierProvider || courier?.toUpperCase() }
                  : {}),
                ...(courier ? { courier } : {}),
                ...(saved?.courierPaymentStatus !== undefined && saved?.courierPaymentStatus !== null ? { courierPaymentStatus: saved.courierPaymentStatus } : {}),
                ...(saved?.courierInvoiceId ? { courierInvoiceId: saved.courierInvoiceId } : {}),
                ...(saved?.supplierSettlementStatus ? { supplierSettlementStatus: saved.supplierSettlementStatus } : {}),
                ...(saved?.resellerProfitBdt !== undefined && saved?.resellerProfitBdt !== null ? { resellerProfitBdt: Number(saved.resellerProfitBdt) } : {}),
                agentNotes: notes ? `${o.agentNotes ? o.agentNotes + ' | ' : ''}${notes}` : o.agentNotes,
                updatedAt: new Date().toISOString(),
              }
            : o
        );
        safeStorageSet(STORAGE_KEYS.ORDERS, JSON.stringify(updated));
        return updated;
      });

      return { success: true };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Network error updating order' };
    }
  };

  const saveResellerDispatch = async (
    orderId: string,
    payload: {
      supplierName: string;
      supplierOrderRef?: string;
      supplierProductCostBdt: number;
      supplierDeliveryFeeBdt: number;
      supplierPackagingFeeBdt: number;
      trackingCode?: string;
      supplierSettlementStatus?: string;
    },
  ): Promise<{ success: boolean; order?: any; message?: string }> => {
    try {
      const res = await adminFetch(`${API_BASE_URL}/admin/orders/${orderId}/reseller`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }, handleUnauthorized);

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = data?.message || `Failed to save reseller dispatch (HTTP ${res.status})`;
        return { success: false, message: Array.isArray(msg) ? msg.join(', ') : String(msg) };
      }

      const cleanTrack = payload.trackingCode?.trim();
      const trackingUrl = cleanTrack
        ? `https://merchant.pathao.com/tracking?consignment_id=${cleanTrack}`
        : undefined;

      setOrders((prev) => {
        const updated = prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                status: (data?.status as OrderStatus) || (cleanTrack ? 'SHIPPED' : o.status),
                fulfillmentChannel: 'RESELLER' as const,
                supplierName: data?.supplierName || payload.supplierName,
                supplierOrderRef: data?.supplierOrderRef ?? payload.supplierOrderRef ?? null,
                supplierProductCostBdt: Number(data?.supplierProductCostBdt ?? payload.supplierProductCostBdt),
                supplierDeliveryFeeBdt: Number(data?.supplierDeliveryFeeBdt ?? payload.supplierDeliveryFeeBdt),
                supplierPackagingFeeBdt: Number(data?.supplierPackagingFeeBdt ?? payload.supplierPackagingFeeBdt),
                resellerProfitBdt: Number(data?.resellerProfitBdt ?? 0),
                supplierSettlementStatus: data?.supplierSettlementStatus || 'PENDING',
                ...(cleanTrack ? { consignmentId: cleanTrack, courierTrackingUrl: trackingUrl } : {}),
                updatedAt: new Date().toISOString(),
              }
            : o
        );
        safeStorageSet(STORAGE_KEYS.ORDERS, JSON.stringify(updated));
        return updated;
      });

      return { success: true, order: data };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Network error saving reseller dispatch' };
    }
  };

  const updateResellerSettlement = async (
    orderId: string,
    settlementStatus: 'PENDING' | 'RECEIVABLE' | 'SETTLED' | 'RTO_LOSS',
  ): Promise<{ success: boolean; message?: string }> => {
    try {
      const res = await adminFetch(`${API_BASE_URL}/admin/orders/${orderId}/reseller/settlement`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settlementStatus }),
      }, handleUnauthorized);

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = data?.message || `Failed to update settlement (HTTP ${res.status})`;
        return { success: false, message: Array.isArray(msg) ? msg.join(', ') : String(msg) };
      }

      setOrders((prev) => {
        const updated = prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                supplierSettlementStatus: settlementStatus,
                ...(settlementStatus === 'RTO_LOSS' ? { resellerProfitBdt: 0 } : {}),
              }
            : o
        );
        safeStorageSet(STORAGE_KEYS.ORDERS, JSON.stringify(updated));
        return updated;
      });

      return { success: true };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Network error updating settlement' };
    }
  };

  const updateOrderReturn = async (
    orderId: string,
    payload: {
      returnReceiptStatus?: 'NOT_RECEIVED' | 'RECEIVED' | 'CLAIMED';
      returnReason?: string;
      returnNetLossBdt?: number;
      returnedAt?: string;
      returnConsignmentId?: string;
      returnCourierStatus?: string;
    },
  ): Promise<{ success: boolean; order?: any; message?: string }> => {
    try {
      const res = await adminFetch(`${API_BASE_URL}/admin/orders/${orderId}/return`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }, handleUnauthorized);

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = data?.message || `Failed to update return (HTTP ${res.status})`;
        return { success: false, message: Array.isArray(msg) ? msg.join(', ') : String(msg) };
      }

      setOrders((prev) => {
        const updated = prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                status: (data?.status as OrderStatus) || 'RETURNED',
                returnReceiptStatus: data?.returnReceiptStatus || payload.returnReceiptStatus || 'NOT_RECEIVED',
                returnReason: data?.returnReason !== undefined ? data.returnReason : (payload.returnReason ?? o.returnReason),
                returnNetLossBdt: data?.returnNetLossBdt !== undefined ? data.returnNetLossBdt : (payload.returnNetLossBdt ?? o.returnNetLossBdt),
                returnReceivedAt: data?.returnReceivedAt || o.returnReceivedAt,
                returnedAt: data?.returnedAt || payload.returnedAt || o.returnedAt,
                returnConsignmentId: data?.returnConsignmentId !== undefined ? data.returnConsignmentId : (payload.returnConsignmentId ?? o.returnConsignmentId),
                returnCourierStatus: data?.returnCourierStatus !== undefined ? data.returnCourierStatus : (payload.returnCourierStatus ?? o.returnCourierStatus),
                ...(o.fulfillmentChannel === 'RESELLER'
                  ? { supplierSettlementStatus: 'RTO_LOSS' as const, resellerProfitBdt: 0 }
                  : {}),
                updatedAt: new Date().toISOString(),
              }
            : o
        );
        safeStorageSet(STORAGE_KEYS.ORDERS, JSON.stringify(updated));
        return updated;
      });

      return { success: true, order: data };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Network error updating return' };
    }
  };

  const syncCourierReturns = async (): Promise<{ checked: number; updated: number }> => {
    const shippedWithCode = orders.filter(
      (o) => o.status === 'SHIPPED' && o.consignmentId && o.consignmentId !== 'Assigned on Dispatch',
    );
    let updatedCount = 0;

    for (const ord of shippedWithCode) {
      try {
        const isSteadfast = (ord.courier || '').toLowerCase().includes('steadfast');
        const endpoint = isSteadfast
          ? `${API_BASE_URL}/courier/steadfast/tracking/${encodeURIComponent(ord.consignmentId!)}`
          : `${API_BASE_URL}/courier/pathao/tracking/${encodeURIComponent(ord.consignmentId!)}`;

        const res = await adminFetch(endpoint, {}, handleUnauthorized);
        if (!res.ok) continue;
        const data = await res.json().catch(() => null);
        const rawStatus = String(
          data?.data?.order_status_slug ||
          data?.data?.order_status ||
          data?.delivery_status ||
          data?.status ||
          '',
        ).toLowerCase();

        if (rawStatus.includes('return')) {
          const r = await updateOrderReturn(ord.id, {
            returnReceiptStatus: 'NOT_RECEIVED',
            returnReason: data?.data?.reason || data?.data?.order_status || 'Paid Return / Courier Return',
          });
          if (r.success) updatedCount++;
        } else if (rawStatus === 'delivered') {
          const r = await updateOrderStatus(ord.id, 'DELIVERED', 'Synced as DELIVERED from courier API');
          if (r.success) updatedCount++;
        }
      } catch {
        // Ignore single courier API failure and continue checking remaining parcels
      }
    }

    return { checked: shippedWithCode.length, updated: updatedCount };
  };

  const updateCODVerification = (orderId: string, status: CODVerificationStatus, notes?: string) => {
    setOrders((prev) => {
      const updated = prev.map((o) =>
        o.id === orderId
          ? {
              ...o,
              codVerification: status,
              agentNotes: notes ? `${o.agentNotes ? o.agentNotes + ' | ' : ''}${notes}` : o.agentNotes,
              updatedAt: new Date().toISOString(),
            }
          : o
      );
      safeStorageSet(STORAGE_KEYS.ORDERS, JSON.stringify(updated));
      return updated;
    });
  };

  const assignCourier = async (
    orderId: string,
    courier: 'Pathao' | 'Steadfast',
    consignmentId?: string,
  ): Promise<{ success: boolean; consignmentId?: string; message?: string; courier?: 'Pathao' | 'Steadfast'; failover?: boolean }> => {
    const apiUrl = API_BASE_URL;

    let finalConsignmentId = consignmentId;
    let trackingUrl = courier === 'Pathao'
      ? `https://merchant.pathao.com/tracking?consignment_id=${finalConsignmentId || ''}`
      : `https://steadfast.com.bd/tracking/${finalConsignmentId || ''}`;

    if (courier === 'Pathao' && !consignmentId) {
      try {
        const res = await adminFetch(`${apiUrl}/courier/pathao/book`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ orderId }),
        }, handleUnauthorized);

        const data = await res.json();
        if (res.ok && data?.data?.consignment_id) {
          finalConsignmentId = data.data.consignment_id;
          trackingUrl = `https://merchant.pathao.com/tracking?consignment_id=${finalConsignmentId}`;
        } else {
          const errMsg = data?.message || 'Failed to book with Pathao';
          return { success: false, courier, failover: false, message: Array.isArray(errMsg) ? errMsg.join(', ') : String(errMsg) };
        }
      } catch (err: any) {
        console.error('Error calling Pathao booking API:', err);
        return { success: false, courier, failover: false, message: err?.message || 'Network error reaching Pathao API' };
      }
    } else if (courier === 'Steadfast' && !consignmentId) {
      try {
        const res = await adminFetch(`${apiUrl}/courier/steadfast/book`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ orderId }),
        }, handleUnauthorized);
        const data = await res.json();
        const cid = data?.consignment?.consignment_id || data?.consignment_id || data?.data?.consignment_id;
        if (res.ok && cid) {
          finalConsignmentId = String(cid);
          trackingUrl = `https://steadfast.com.bd/tracking/${finalConsignmentId}`;
        } else {
          const errMsg = data?.message || 'Failed to book with Steadfast';
          return { success: false, courier, failover: false, message: Array.isArray(errMsg) ? errMsg.join(', ') : String(errMsg) };
        }
      } catch (err: any) {
        console.error('Error calling Steadfast booking API:', err);
        return { success: false, courier, failover: false, message: err?.message || 'Network error reaching Steadfast API' };
      }
    }

    if (!finalConsignmentId) {
      finalConsignmentId = `${courier === 'Pathao' ? 'PT' : 'SF'}-${Math.floor(100000 + Math.random() * 900000)}`;
      trackingUrl = `https://${courier.toLowerCase()}.com/track/${finalConsignmentId}`;
    }

    try {
      const patchRes = await adminFetch(`${apiUrl}/admin/orders/${orderId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: 'SHIPPED',
          trackingCode: finalConsignmentId,
          courierProvider: courier.toUpperCase(),
        }),
      }, handleUnauthorized);

      if (!patchRes.ok) {
        const errData = await patchRes.json().catch(() => null);
        const rawMsg = errData?.message || `Backend rejected status update (HTTP ${patchRes.status})`;
        return {
          success: false,
          consignmentId: finalConsignmentId,
          courier,
          failover: false,
          message: Array.isArray(rawMsg) ? rawMsg.join(', ') : String(rawMsg),
        };
      }
    } catch (err: any) {
      return {
        success: false,
        consignmentId: finalConsignmentId,
        courier,
        failover: false,
        message: err?.message || 'Network error while saving consignment to order.',
      };
    }

    setOrders((prev) => {
      const updated = prev.map((o) =>
        o.id === orderId
          ? {
              ...o,
              courier,
              courierProvider: courier.toUpperCase(),
              consignmentId: finalConsignmentId,
              status: 'SHIPPED' as OrderStatus,
              courierTrackingUrl: trackingUrl,
              updatedAt: new Date().toISOString(),
            }
          : o
      );
      safeStorageSet(STORAGE_KEYS.ORDERS, JSON.stringify(updated));
      return updated;
    });

    return {
      success: true,
      consignmentId: finalConsignmentId,
      courier,
      failover: false,
      message: `Consignment booked with ${courier} (#${finalConsignmentId})`,
    };
  };

  const smartDispatchCourier = async (
    orderId: string,
    preferredCourier: 'Pathao' | 'Steadfast' = 'Pathao',
  ): Promise<{ success: boolean; consignmentId?: string; message?: string; courier?: 'Pathao' | 'Steadfast'; failover?: boolean; primaryError?: string }> => {
    const apiUrl = API_BASE_URL;
    try {
      const res = await adminFetch(`${apiUrl}/courier/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, preferredCourier: preferredCourier.toUpperCase() }),
      }, handleUnauthorized);

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        const errMsg = data?.message || `Smart dispatch failed (HTTP ${res.status})`;
        return {
          success: false,
          courier: preferredCourier,
          failover: false,
          message: Array.isArray(errMsg) ? errMsg.join(', ') : String(errMsg),
        };
      }

      const bookedCourier = (String(data.courier || preferredCourier).toUpperCase() === 'STEADFAST' ? 'Steadfast' : 'Pathao') as 'Pathao' | 'Steadfast';
      const consignmentId = data.consignmentId ? String(data.consignmentId) : undefined;
      const trackingUrl =
        data?.data?.trackingUrl ||
        (bookedCourier === 'Pathao'
          ? `https://merchant.pathao.com/tracking?consignment_id=${consignmentId || ''}`
          : `https://steadfast.com.bd/tracking/${consignmentId || ''}`);

      setOrders((prev) => {
        const updated = prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                courier: bookedCourier,
                courierProvider: bookedCourier.toUpperCase(),
                consignmentId: consignmentId || o.consignmentId,
                status: 'SHIPPED' as OrderStatus,
                courierTrackingUrl: trackingUrl,
                updatedAt: new Date().toISOString(),
              }
            : o
        );
        safeStorageSet(STORAGE_KEYS.ORDERS, JSON.stringify(updated));
        return updated;
      });

      const failover = !!data.failover;
      return {
        success: true,
        consignmentId,
        courier: bookedCourier,
        failover,
        primaryError: data.primaryError,
        message: failover
          ? `Failover used: booked with ${bookedCourier} (#${consignmentId || 'N/A'}) after ${preferredCourier} failed.${data.primaryError ? ` Reason: ${data.primaryError}` : ''}`
          : `Consignment booked with ${bookedCourier} (#${consignmentId || 'N/A'}) via smart dispatch.`,
      };
    } catch (err: any) {
      return {
        success: false,
        courier: preferredCourier,
        failover: false,
        message: err?.message || 'Network error reaching smart dispatch API',
      };
    }
  };

  const addManualOrder = async (data: {
    customerName: string;
    customerPhone: string;
    customerEmail?: string;
    shippingAddress: string;
    zone: string;
    district: string;
    items: import('../types/admin').OrderItem[];
    subtotal: number;
    deliveryFee: number;
    discount?: number;
    totalAmount: number;
    paymentMethod: 'COD' | 'BKASH' | 'NAGAD' | 'CARD';
    source?: string;
    status?: OrderStatus;
    advancePaid?: number;
    agentNotes?: string;
  }): Promise<AdminOrder> => {
    const now = new Date();
    const orderId = `SYV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    const refNo = `ORD-${Math.floor(1000 + Math.random() * 9000)}`;

    const newOrder: AdminOrder = {
      id: orderId,
      referenceNo: refNo,
      customerName: data.customerName.trim(),
      customerPhone: data.customerPhone.trim(),
      customerEmail: data.customerEmail?.trim() || '',
      shippingAddress: data.shippingAddress.trim(),
      zone: data.zone,
      district: data.district,
      items: data.items,
      subtotal: data.subtotal,
      deliveryFee: data.deliveryFee,
      discount: data.discount || 0,
      totalAmount: data.totalAmount,
      paymentMethod: data.paymentMethod,
      status: data.status || 'CONFIRMED',
      codVerification: 'VERIFIED',
      source: data.source || 'Facebook Messenger',
      advancePaid: data.advancePaid || 0,
      agentNotes: data.agentNotes || `Manual order booked via ${data.source || 'Facebook Messenger'}`,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    setOrders((prev) => {
      const updated = [newOrder, ...prev];
      safeStorageSet(STORAGE_KEYS.ORDERS, JSON.stringify(updated));
      return updated;
    });

    const apiUrl = API_BASE_URL;
    adminFetch(`${apiUrl}/orders/direct`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId,
        customerName: newOrder.customerName,
        phone: newOrder.customerPhone,
        email: newOrder.customerEmail,
        address: newOrder.shippingAddress,
        districtName: newOrder.district,
        items: newOrder.items.map((it) => ({
          id: it.id,
          sku: it.sku,
          titleEn: it.title,
          brand: it.brand,
          volume: it.variant,
          quantity: it.quantity,
          priceBdt: it.unitPrice,
        })),
        totalBdt: newOrder.totalAmount,
        subtotalBdt: newOrder.subtotal,
        deliveryFeeBdt: newOrder.deliveryFee,
        discountBdt: newOrder.discount,
        paymentMethod: newOrder.paymentMethod,
        source: newOrder.source,
        status: newOrder.status,
        advancePaid: newOrder.advancePaid,
        agentNotes: newOrder.agentNotes,
      }),
    }, handleUnauthorized).catch(() => {});

    return newOrder;
  };

  const createReplacementOrder = async (data: {
    sourceOrderId: string;
    items: import('../types/admin').OrderItem[];
    customerName: string;
    customerPhone: string;
    customerEmail?: string;
    shippingAddress: string;
    zone: string;
    district: string;
    defectReason: string;
    agentNotes?: string;
    initialStatus?: 'CONFIRMED' | 'PACKED';
    autoBookCourier?: 'Pathao' | 'Steadfast';
  }): Promise<AdminOrder> => {
    const now = new Date();
    const cleanParentId = data.sourceOrderId.replace(/-REP(\d*)$/i, '');
    const existingReps = orders.filter(
      (o) => o.id === `${cleanParentId}-REP` || o.id.startsWith(`${cleanParentId}-REP`),
    );
    const replacementId = existingReps.length === 0 ? `${cleanParentId}-REP` : `${cleanParentId}-REP${existingReps.length + 1}`;
    const refNo = `REP-${Math.floor(1000 + Math.random() * 9000)}`;

    const combinedNotes = [
      `[COMPLIMENTARY REPLACEMENT for #${data.sourceOrderId}]`,
      `Reason: ${data.defectReason}`,
      data.agentNotes?.trim() || null,
    ]
      .filter(Boolean)
      .join(' | ');

    const targetStatus = data.initialStatus || 'CONFIRMED';

    const newOrder: AdminOrder = {
      id: replacementId,
      referenceNo: refNo,
      customerName: data.customerName.trim(),
      customerPhone: data.customerPhone.trim(),
      customerEmail: data.customerEmail?.trim() || '',
      shippingAddress: data.shippingAddress.trim(),
      zone: data.zone,
      district: data.district,
      items: data.items,
      subtotal: 0,
      deliveryFee: 0,
      discount: 0,
      totalAmount: 0,
      paymentMethod: 'COD',
      status: targetStatus,
      codVerification: 'VERIFIED',
      source: 'Warranty Replacement',
      advancePaid: 0,
      agentNotes: combinedNotes,
      parentOrderId: data.sourceOrderId,
      isReplacement: true,
      defectReason: data.defectReason,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    setOrders((prev) => {
      const updated = prev.map((ord) => {
        if (ord.id === data.sourceOrderId) {
          return {
            ...ord,
            replacementOrderId: replacementId,
            agentNotes: [ord.agentNotes, `[REPLACEMENT DISPATCHED: #${replacementId}]`]
              .filter(Boolean)
              .join(' | '),
          };
        }
        return ord;
      });
      const finalOrders = [newOrder, ...updated];
      safeStorageSet(STORAGE_KEYS.ORDERS, JSON.stringify(finalOrders));
      return finalOrders;
    });

    const apiUrl = API_BASE_URL;
    adminFetch(
      `${apiUrl}/orders/direct`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: replacementId,
          customerName: newOrder.customerName,
          phone: newOrder.customerPhone,
          email: newOrder.customerEmail,
          address: newOrder.shippingAddress,
          districtName: newOrder.district,
          items: newOrder.items.map((it) => ({
            id: it.id,
            sku: it.sku,
            titleEn: it.title,
            brand: it.brand,
            volume: it.variant,
            quantity: it.quantity,
            priceBdt: 0,
          })),
          totalBdt: 0,
          subtotalBdt: 0,
          deliveryFeeBdt: 0,
          discountBdt: 0,
          paymentMethod: 'COD',
          source: 'REPLACEMENT',
          status: targetStatus,
          advancePaid: 0,
          agentNotes: combinedNotes,
        }),
      },
      handleUnauthorized,
    ).catch(() => {});

    if (data.autoBookCourier) {
      try {
        await assignCourier(replacementId, data.autoBookCourier);
      } catch (e) {
        console.error(`Auto-booking error for replacement (${data.autoBookCourier}):`, e);
      }
    }

    return newOrder;
  };

  const deleteOrder = async (orderId: string): Promise<{ success: boolean; message?: string }> => {
    const apiUrl = API_BASE_URL;
    try {
      const res = await adminFetch(
        `${apiUrl}/orders/${orderId}`,
        { method: 'DELETE' },
        handleUnauthorized,
      );

      if (res.ok) {
        setOrders((prev) => {
          const updated = prev.filter((o) => o.id !== orderId && o.orderNumber !== orderId);
          safeStorageSet(STORAGE_KEYS.ORDERS, JSON.stringify(updated));
          return updated;
        });
        return { success: true, message: `Order ${orderId} permanently deleted` };
      }

      const errData = await res.json().catch(() => ({}));
      return {
        success: false,
        message: errData.message || 'Failed to delete order from server',
      };
    } catch (err: any) {
      return {
        success: false,
        message: err?.message || 'Network error deleting order',
      };
    }
  };

  // Categories & Products
  const addCategory = async (cat: Omit<AdminCategory, 'id' | 'productCount'>) => {
    const apiUrl = API_BASE_URL;
    try {
      const res = await adminFetch(`${apiUrl}/catalog/categories`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          nameEn: cat.nameEn,
          nameBn: cat.nameBn,
          slug: cat.slug,
          description: cat.nameEn,
          parentId: cat.parentId || null,
        }),
      }, handleUnauthorized);

      if (res.ok) {
        const saved = await res.json();
        const newCat: AdminCategory = {
          id: saved.id || `cat-${Date.now().toString(36)}`,
          nameEn: saved.nameEn || cat.nameEn,
          nameBn: saved.nameBn || cat.nameBn,
          slug: saved.slug || cat.slug,
          iconName: 'Sparkles',
          sortOrder: categories.length + 1,
          productCount: 0,
          isActive: true,
          parentId: saved.parentId !== undefined ? saved.parentId : (cat.parentId || null),
        };
        setCategories((prev) => {
          const updated = [...prev, newCat];
          safeStorageSet(STORAGE_KEYS.CATEGORIES, JSON.stringify(updated));
          return updated;
        });
        return;
      }
    } catch (err) {
      console.warn('[addCategory] Direct backend sync notice:', err);
    }

    // Fallback optimistic
    const newCat: AdminCategory = {
      ...cat,
      id: `cat-${Date.now().toString(36)}`,
      productCount: 0,
    };
    setCategories((prev) => {
      const updated = [...prev, newCat];
      safeStorageSet(STORAGE_KEYS.CATEGORIES, JSON.stringify(updated));
      return updated;
    });
  };

  const deleteCategory = async (categoryId: string): Promise<boolean> => {
    try {
      const apiUrl = API_BASE_URL;
      const res = await adminFetch(`${apiUrl}/catalog/categories/${categoryId}`, {
        method: 'DELETE',
      }, handleUnauthorized);

      if (res.ok) {
        setCategories((prev) => {
          const updated = prev.filter((c) => c.id !== categoryId && c.slug !== categoryId);
          safeStorageSet(STORAGE_KEYS.CATEGORIES, JSON.stringify(updated));
          return updated;
        });
        return true;
      }
    } catch (err) {
      console.error('[deleteCategory] Error:', err);
    }
    // Optimistic fallback
    setCategories((prev) => {
      const updated = prev.filter((c) => c.id !== categoryId && c.slug !== categoryId);
      safeStorageSet(STORAGE_KEYS.CATEGORIES, JSON.stringify(updated));
      return updated;
    });
    return true;
  };

  const addProduct = async (prod: Omit<AdminProduct, 'id' | 'createdAt'>): Promise<{ success: boolean; error?: string }> => {
    const apiUrl = API_BASE_URL;
    try {
      const res = await adminFetch(`${apiUrl}/catalog/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(prod),
      }, handleUnauthorized);

      if (res.ok) {
        const saved = await res.json();
        const formatted = normalizeProduct(saved);
        setProducts((prev) => {
          const updated = [formatted, ...prev.filter((p) => p.id !== formatted.id && p.slug !== formatted.slug)];
          safeStorageSet(STORAGE_KEYS.PRODUCTS, JSON.stringify(sanitizeProductsForStorage(updated)));
          return updated;
        });
        return { success: true };
      }

      const errData = await res.json().catch(() => ({}));
      const errorMsg = errData?.message || 'Failed to save formulation in database';
      return { success: false, error: Array.isArray(errorMsg) ? errorMsg.join(', ') : String(errorMsg) };
    } catch (err: any) {
      console.warn('[addProduct] Backend sync notice:', err);
      return { success: false, error: err?.message || 'Network error reaching backend' };
    }
  };

  const deleteProduct = async (productId: string): Promise<boolean> => {
    try {
      const apiUrl = API_BASE_URL;
      const res = await adminFetch(`${apiUrl}/catalog/products/${productId}`, {
        method: 'DELETE',
      }, handleUnauthorized);

      if (res.ok) {
        setProducts((prev) => {
          const updated = prev.filter((p) => p.id !== productId && p.slug !== productId);
          safeStorageSet(STORAGE_KEYS.PRODUCTS, JSON.stringify(sanitizeProductsForStorage(updated)));
          return updated;
        });
        return true;
      }
    } catch (err) {
      console.error('[deleteProduct] Error:', err);
    }

    // Local fallback
    setProducts((prev) => {
      const updated = prev.filter((p) => p.id !== productId && p.slug !== productId);
      safeStorageSet(STORAGE_KEYS.PRODUCTS, JSON.stringify(sanitizeProductsForStorage(updated)));
      return updated;
    });
    return true;
  };

  const addBulkProducts = (newProds: AdminProduct[]) => {
    setProducts((prev) => {
      const updated = [...newProds, ...prev];
      safeStorageSet(STORAGE_KEYS.PRODUCTS, JSON.stringify(sanitizeProductsForStorage(updated)));
      return updated;
    });
  };

  const updateProductState = async (productId: string, state: AdminProduct['state']): Promise<boolean> => {
    // 1. Optimistic local state update
    setProducts((prev) => {
      const updated = prev.map((p) => (p.id === productId || p.slug === productId ? { ...p, state } : p));
      safeStorageSet(STORAGE_KEYS.PRODUCTS, JSON.stringify(sanitizeProductsForStorage(updated)));
      return updated;
    });

    // 2. Direct backend API call to persist in Supabase PostgreSQL & Redis
    try {
      const apiUrl = API_BASE_URL;
      const res = await adminFetch(`${apiUrl}/catalog/products/${productId}/state`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ state }),
      }, handleUnauthorized);

      if (res.ok) {
        return true;
      } else {
        const errJson = await res.json().catch(() => ({}));
        console.warn('[updateProductState] Server notice:', errJson);
      }
    } catch (err) {
      console.warn('[updateProductState] Network notice:', err);
    }
    return false;
  };

  const updateProductPrice = async (productId: string, newPriceBdt: number, compareAtPriceBdt?: number): Promise<boolean> => {
    setProducts((prev) => {
      const updated = prev.map((p) => {
        if (p.id === productId || p.slug === productId) {
          return {
            ...p,
            priceBdt: newPriceBdt,
            priceRangeBdt: `à§³${Number(newPriceBdt).toLocaleString()}`,
          };
        }
        return p;
      });
      safeStorageSet(STORAGE_KEYS.PRODUCTS, JSON.stringify(sanitizeProductsForStorage(updated)));
      return updated;
    });

    try {
      const apiUrl = API_BASE_URL;
      const res = await adminFetch(`${apiUrl}/catalog/products/${productId}/pricing`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          priceBdt: newPriceBdt,
          compareAtPriceBdt,
        }),
      }, handleUnauthorized);
      return res.ok;
    } catch {
      return false;
    }
  };

  const updateProduct = async (productIdOrSlug: string, updatedFields: Partial<AdminProduct>): Promise<boolean> => {
    setProducts((prev) => {
      const updated = prev.map((p) => {
        if (p.id === productIdOrSlug || p.slug === productIdOrSlug) {
          return {
            ...p,
            ...updatedFields,
          };
        }
        return p;
      });
      safeStorageSet(STORAGE_KEYS.PRODUCTS, JSON.stringify(sanitizeProductsForStorage(updated)));
      return updated;
    });

    try {
      const apiUrl = API_BASE_URL;
      const res = await adminFetch(`${apiUrl}/catalog/products/${productIdOrSlug}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(updatedFields),
      }, handleUnauthorized);
      return res.ok;
    } catch {
      return false;
    }
  };

  // QR Batches & Anomalies
  const generateQRBatch = (batchData: Omit<QRBatch, 'id' | 'createdAt' | 'downloadUrl'>): QRBatch => {
    const newBatch: QRBatch = {
      ...batchData,
      id: `batch-${Date.now().toString(36)}`,
      createdAt: new Date().toISOString().split('T')[0],
      downloadUrl: '#',
    };
    setQrBatches((prev) => [newBatch, ...prev]);
    return newBatch;
  };

  const resolveAnomaly = (id: string, notes?: string) => {
    setAnomalies((prev) =>
      prev.map((a) => (a.id === id ? { ...a, resolved: true, notes: notes || 'Resolved by staff curator' } : a))
    );
  };

  // Site Redirects & Edge Cache
  const addRedirect = (source: string, dest: string, code: 301 | 302, notes: string) => {
    const newRule: RedirectRule = {
      id: `red-${Date.now().toString(36)}`,
      sourcePath: source,
      destinationPath: dest,
      statusCode: code,
      isActive: true,
      notes,
      createdAt: new Date().toISOString().split('T')[0],
    };
    setRedirects((prev) => [newRule, ...prev]);
  };

  const toggleRedirect = (id: string) => {
    setRedirects((prev) => prev.map((r) => (r.id === id ? { ...r, isActive: !r.isActive } : r)));
  };

  const deleteRedirect = (id: string) => {
    setRedirects((prev) => prev.filter((r) => r.id !== id));
  };

  const purgeEdgeCache = (_scope: string) => {
    const now = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) + ' BST';
    setLastPurgedAt(now);
  };

  const syncPathaoOrders = async () => {
    try {
      const res = await adminFetch(`${API_BASE_URL}/courier/pathao/sync`, { method: 'POST' }, handleUnauthorized);
      const data = await res.json();
      if (!res.ok) {
        return { success: false, message: data?.message || 'Pathao sync failed' };
      }
      await refreshOrders();
      return {
        success: true,
        scanned: data.scanned || 0,
        updatedCount: data.updatedCount || 0,
        settledCount: data.settledCount || 0,
      };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Network error syncing Pathao' };
    }
  };

  const checkPathaoHealth = async () => {
    try {
      const res = await adminFetch(`${API_BASE_URL}/courier/pathao/health`, {}, handleUnauthorized);
      if (!res.ok) return { connected: false, error: `HTTP ${res.status}` };
      return await res.json();
    } catch (err: any) {
      return { connected: false, error: err?.message || 'Unreachable' };
    }
  };

  return (
    <AdminContext.Provider
      value={{
        staffUser,
        isAuthenticated: !!staffUser,
        isReady,
        login,
        logout,
        switchRole,
        hasRole,
        orders,
        updateOrderStatus,
        saveResellerDispatch,
        updateResellerSettlement,
        updateOrderReturn,
        syncCourierReturns,
        updateCODVerification,
        assignCourier,
        smartDispatchCourier,
        addManualOrder,
        createReplacementOrder,
        refreshOrders,
        syncPathaoOrders,
        checkPathaoHealth,
        isSyncingOrders,
        deleteOrder,
        categories,
        addCategory,
        deleteCategory,
        products,
        addProduct,
        addBulkProducts,
        updateProduct,
        updateProductState,
        updateProductPrice,
        deleteProduct,
        refreshCatalog,
        qrBatches,
        generateQRBatch,
        anomalies,
        resolveAnomaly,
        redirects,
        addRedirect,
        toggleRedirect,
        deleteRedirect,
        lastPurgedAt,
        purgeEdgeCache,
        platformSettings,
        updatePlatformSettings,
      }}
    >
      {children}
    </AdminContext.Provider>
  );
}

export function useAdmin() {
  const context = useContext(AdminContext);
  if (!context) {
    throw new Error('useAdmin must be used within an AdminProvider');
  }
  return context;
}

