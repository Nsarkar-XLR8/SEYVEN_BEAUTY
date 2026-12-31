import { buildWhatsAppUrl, getPrimaryConciergeAction } from '@/lib/concierge';
import { BRAND } from '@/lib/constants';
import { PlatformSettingsState } from '@/context/cart-context';

export interface OrderItemView {
  id: string;
  productId?: string | null;
  variantId?: string | null;
  sku?: string;
  title?: string;
  titleEn?: string;
  titleBn?: string;
  slug?: string;
  brand?: string;
  volume?: string;
  variant?: string;
  quantity: number;
  unitPrice?: number;
  priceBdt?: number;
  currentPriceBdt?: number;
  totalPrice?: number;
  image?: string;
  isActive?: boolean;
  isAvailable?: boolean;
  isBundle?: boolean;
}

export interface OrderAuditLogView {
  id?: string;
  action?: string;
  previousStatus?: string | null;
  newStatus?: string | null;
  createdAt: string;
}

export interface CustomerOrder {
  id: string;
  uuid?: string;
  orderNumber?: string;
  referenceNo?: string;
  status: string;
  paymentStatus?: string;
  createdAt: string;
  updatedAt?: string;
  shippingAddress?:
    | string
    | {
        fullName?: string;
        phone?: string;
        address?: string;
        streetAddress?: string;
        district?: string;
        districtName?: string;
        thanaArea?: string;
        zone?: string;
        landmark?: string;
      };
  district?: string;
  zone?: string;
  guestName?: string;
  customerName?: string;
  guestPhone?: string;
  customerPhone?: string;
  courierProvider?: string | null;
  trackingCode?: string | null;
  courierBookingId?: string | null;
  subtotalBdt?: number | string;
  subtotal?: number | string;
  deliveryFeeBdt?: number | string;
  deliveryFee?: number | string;
  discountBdt?: number | string;
  discount?: number | string;
  vatBdt?: number | string;
  totalPayableBdt?: number | string;
  totalAmount?: number | string;
  codDueBdt?: number | string;
  advancePaidBdt?: number | string;
  advancePaid?: number | string;
  items?: OrderItemView[];
  auditLogs?: OrderAuditLogView[];
}

export interface OrdersListResponse {
  items: CustomerOrder[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export function isDemoSessionToken(): boolean {
  if (typeof window === 'undefined') return false;
  const token = localStorage.getItem('seyven_access_token') || '';
  return token.startsWith('demo_');
}

export function isUuidValue(value?: string | null): boolean {
  return Boolean(
    value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

export function getOrderReference(order: CustomerOrder): string {
  if (order.orderNumber) return order.orderNumber;
  if (order.id && !isUuidValue(order.id)) return order.id;
  return order.referenceNo || order.uuid || order.id;
}

export function getOrderDetailHref(order: CustomerOrder): string {
  return `/customer/orders/${encodeURIComponent(getOrderReference(order))}`;
}

export function getOrderTrackHref(order: CustomerOrder): string {
  return `/track-order?id=${encodeURIComponent(getOrderReference(order))}`;
}

export function formatOrderDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatOrderDateTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export interface OrderStatusMeta {
  label: string;
  badgeClass: string;
  dotClass: string;
  rank: number;
  group: 'active' | 'delivered' | 'cancelled';
}

const STATUS_MAP: Record<string, OrderStatusMeta> = {
  PLACED: {
    label: 'Order Placed',
    badgeClass: 'bg-[#F9F6F0] text-[#8C6D3B] border-[#C7A97B]/50',
    dotClass: 'bg-[#C7A97B]',
    rank: 0,
    group: 'active',
  },
  CONFIRMED: {
    label: 'Confirmed',
    badgeClass: 'bg-[#F9F6F0] text-[#8C6D3B] border-[#C7A97B]/60',
    dotClass: 'bg-[#C7A97B]',
    rank: 1,
    group: 'active',
  },
  PACKED: {
    label: 'Packed',
    badgeClass: 'bg-stone-100 text-stone-800 border-stone-300',
    dotClass: 'bg-stone-600',
    rank: 2,
    group: 'active',
  },
  BOOKED: {
    label: 'Booked for Dispatch',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-200',
    dotClass: 'bg-sky-600',
    rank: 3,
    group: 'active',
  },
  SHIPPED: {
    label: 'In Transit',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-200',
    dotClass: 'bg-sky-600',
    rank: 3,
    group: 'active',
  },
  DELIVERED: {
    label: 'Delivered',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dotClass: 'bg-emerald-600',
    rank: 4,
    group: 'delivered',
  },
  PARTIALLY_DELIVERED: {
    label: 'Partially Delivered',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dotClass: 'bg-emerald-600',
    rank: 4,
    group: 'delivered',
  },
  RETURNED: {
    label: 'Returned',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
    dotClass: 'bg-amber-600',
    rank: -1,
    group: 'cancelled',
  },
  CANCELLED: {
    label: 'Cancelled',
    badgeClass: 'bg-red-50 text-red-800 border-red-200',
    dotClass: 'bg-red-600',
    rank: -1,
    group: 'cancelled',
  },
  UNFULFILLABLE_PAYMENT_CAPTURED: {
    label: 'Payment Under Review',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
    dotClass: 'bg-amber-600',
    rank: -1,
    group: 'cancelled',
  },
};

export function getOrderStatusMeta(status?: string | null): OrderStatusMeta {
  if (status && STATUS_MAP[status]) return STATUS_MAP[status];
  const pretty = (status || 'Processing')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return {
    label: pretty,
    badgeClass: 'bg-stone-100 text-stone-700 border-stone-300',
    dotClass: 'bg-stone-500',
    rank: 0,
    group: 'active',
  };
}

export interface TimelineStepView {
  key: string;
  title: string;
  description: string;
  date?: string;
  state: 'completed' | 'current' | 'upcoming';
}

export interface OrderTimelineView {
  special: null | { status: string; label: string; message: string; date?: string };
  steps: TimelineStepView[];
}

const CANONICAL_STEPS = [
  { key: 'PLACED', statuses: ['PLACED'], title: 'Order Placed', description: 'We have received your order' },
  { key: 'CONFIRMED', statuses: ['CONFIRMED'], title: 'Confirmed', description: 'Verified by our client care team' },
  { key: 'PACKED', statuses: ['PACKED'], title: 'Packed', description: 'Prepared with care for dispatch' },
  { key: 'SHIPPED', statuses: ['SHIPPED', 'BOOKED'], title: 'On Its Way', description: 'With our courier partner' },
  { key: 'DELIVERED', statuses: ['DELIVERED', 'PARTIALLY_DELIVERED'], title: 'Delivered', description: 'Arriving at your sanctuary' },
];

export function buildOrderTimeline(order: CustomerOrder): OrderTimelineView {
  const logs = (order.auditLogs || [])
    .slice()
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  const findDateFor = (statuses: string[], useLast = false): string | undefined => {
    const matches = logs.filter((l) => l.newStatus && statuses.includes(l.newStatus));
    const found = useLast ? matches[matches.length - 1] : matches[0];
    return found?.createdAt;
  };

  const stepDates: (string | undefined)[] = [
    findDateFor(['PLACED']) || order.createdAt,
    findDateFor(['CONFIRMED']),
    findDateFor(['PACKED']),
    findDateFor(['SHIPPED']) || findDateFor(['BOOKED']),
    findDateFor(['DELIVERED', 'PARTIALLY_DELIVERED']),
  ];

  const meta = getOrderStatusMeta(order.status);

  if (meta.group === 'cancelled') {
    const cancelledAt = findDateFor([order.status], true) || order.updatedAt;
    const message =
      order.status === 'CANCELLED'
        ? 'This order has been cancelled. If this was unexpected, our concierge will be happy to help.'
        : order.status === 'RETURNED'
        ? 'This parcel was returned to our atelier. Please reach out to our concierge if you need assistance.'
        : 'Our team is reviewing the payment for this order and will contact you shortly.';

    // Show progress up to the furthest milestone recorded before the interruption
    let highestLogged = 0;
    CANONICAL_STEPS.forEach((s, idx) => {
      if (stepDates[idx]) highestLogged = Math.max(highestLogged, idx);
    });

    return {
      special: {
        status: order.status,
        label: meta.label,
        message,
        date: cancelledAt,
      },
      steps: CANONICAL_STEPS.map((s, idx) => ({
        key: s.key,
        title: s.title,
        description: s.description,
        date: stepDates[idx],
        state: idx <= highestLogged && stepDates[idx] ? 'completed' : 'upcoming',
      })),
    };
  }

  const isDelivered = meta.group === 'delivered';
  const currentRank = meta.rank;

  return {
    special: null,
    steps: CANONICAL_STEPS.map((s, idx) => {
      let state: TimelineStepView['state'] = 'upcoming';
      if (isDelivered || idx < currentRank) state = 'completed';
      else if (idx === currentRank) state = currentRank === 0 && !stepDates[0] ? 'upcoming' : 'current';

      // Fallback date when order skipped straight to a later milestone (e.g. manual assist)
      let date = stepDates[idx];
      if (!date && (isDelivered || idx <= currentRank) && order.updatedAt) {
        date = idx === 0 ? order.createdAt : undefined;
      }

      return {
        key: s.key,
        title: s.title,
        description: s.description,
        date: state === 'upcoming' ? undefined : date,
        state,
      };
    }),
  };
}

export function formatOrderAddress(order: CustomerOrder): {
  name: string;
  phone: string;
  lines: string[];
  fullText: string;
} {
  const raw = order.shippingAddress;
  const obj = raw && typeof raw === 'object' ? raw : {};
  const street = typeof raw === 'string' ? raw : obj.address || obj.streetAddress || '';

  const district = order.district || obj.district || obj.districtName || '';
  const zone = order.zone || obj.zone || '';
  const thana = obj.thanaArea && obj.thanaArea !== district ? obj.thanaArea : '';

  const parts: string[] = [];
  const pushUnique = (val?: string | null) => {
    const clean = (val || '').trim();
    if (!clean) return;
    const joined = parts.join(' ').toLowerCase();
    if (joined.includes(clean.toLowerCase())) return;
    parts.push(clean);
  };

  pushUnique(street);
  pushUnique(thana);
  pushUnique(district);
  if (zone && !zone.toLowerCase().includes('metro') && zone.toLowerCase() !== (district || '').toLowerCase()) {
    pushUnique(zone);
  }
  if (obj.landmark) pushUnique(`Landmark: ${obj.landmark}`);

  if (parts.length === 0) parts.push('Address confirmed with our team');

  return {
    name: obj.fullName || order.customerName || order.guestName || '',
    phone: obj.phone || order.customerPhone || order.guestPhone || '',
    lines: parts,
    fullText: parts.join(', '),
  };
}

export function getOrderTotals(order: CustomerOrder) {
  const subtotal = Number(order.subtotalBdt ?? order.subtotal ?? 0);
  const deliveryFee = Number(order.deliveryFeeBdt ?? order.deliveryFee ?? 0);
  const discount = Number(order.discountBdt ?? order.discount ?? 0);
  const vat = Number(order.vatBdt ?? 0);
  const advancePaid = Number(order.advancePaidBdt ?? order.advancePaid ?? 0);
  const total = Number(order.totalPayableBdt ?? order.totalAmount ?? 0);
  const codDue = Number(order.codDueBdt ?? Math.max(0, total - advancePaid));

  return {
    subtotal,
    deliveryFee,
    discount,
    vat,
    advancePaid,
    total,
    codDue,
    isPaid: order.paymentStatus === 'PAID' || (order.paymentStatus == null && codDue === 0 && total > 0),
    paymentStatus: order.paymentStatus || 'PENDING',
  };
}

export function getCourierTrackingUrl(order: CustomerOrder): string | null {
  const trackingId = order.trackingCode || order.courierBookingId || '';
  if (!trackingId) return null;
  const provider = (order.courierProvider || '').toLowerCase();
  if (provider.includes('steadfast')) {
    return `https://steadfast.com.bd/t/${encodeURIComponent(trackingId)}`;
  }
  return `https://merchant.pathao.com/tracking?consignment_id=${encodeURIComponent(trackingId)}`;
}

export function getOrderConciergeUrl(
  settings: PlatformSettingsState | undefined,
  order?: CustomerOrder | null
): string {
  const action = getPrimaryConciergeAction(settings);
  if (action.channel === 'WHATSAPP') {
    const phone = settings?.supportWhatsApp || BRAND.supportWhatsApp;
    const message = order
      ? `Hello SEYVEN Concierge, I need assistance with my order ${getOrderReference(order)}.`
      : 'Hello SEYVEN Concierge, I would like some assistance with my account.';
    return buildWhatsAppUrl(phone, message) || action.url;
  }
  return action.url;
}

export function getApiErrorMessage(err: unknown, fallback: string): string {
  if (!err || typeof err !== 'object') return fallback;
  const raw = (err as { message?: unknown }).message;
  if (typeof raw === 'string' && raw.trim() && !raw.startsWith('HTTP ')) {
    // Guard against comma-joined class-validator arrays with long prefixes
    return raw.replace(/,\s*(?=[A-Z][a-z])/g, '. ');
  }
  return fallback;
}
