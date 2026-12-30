export type StaffRole =
  | 'SUPER_ADMIN'
  | 'FULFILLMENT_OPERATOR'
  | 'CATALOG_MANAGER'
  | 'FINANCE_OFFICER'
  | 'SUPPORT_AGENT';

export interface StaffUser {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  avatar: string;
  title: string;
}

export type OrderStatus =
  | 'PLACED'
  | 'CONFIRMED'
  | 'PACKED'
  | 'SHIPPED'
  | 'DELIVERED'
  | 'RETURNED'
  | 'CANCELLED';

export type CODVerificationStatus = 'PENDING' | 'VERIFIED' | 'FAILED' | 'FLAGGED';

export interface FraudAnalysisResult {
  riskScore: number;
  riskLevel: 'LOW_RISK' | 'MEDIUM_RISK' | 'HIGH_RISK';
  reasons: string[];
  clientIp: string;
  ipCity?: string;
  ipRegion?: string;
  ipCountry?: string;
  ipIsp?: string;
  ipCoordinates?: [number, number];
  ipMapsUrl?: string;
  addressMapsUrl: string;
  isLocationMismatch: boolean;
  isSuspiciousPhone: boolean;
  isGibberishAddress: boolean;
  analyzedAt: string;
}

export interface OrderItem {
  id: string;
  sku: string;
  title: string;
  brand: string;
  variant: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  image?: string;
  isGwp?: boolean;
  weightGrams?: number;
}

export interface AdminOrder {
  id: string;
  orderNumber?: string;
  referenceNo: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  shippingAddress: string;
  zone: string;
  district: string;
  items: OrderItem[];
  subtotal: number;
  deliveryFee: number;
  discount: number;
  totalAmount: number;
  paymentMethod: 'COD' | 'BKASH' | 'NAGAD' | 'CARD';
  status: OrderStatus;
  codVerification: CODVerificationStatus;
  fraudAnalysis?: FraudAnalysisResult;
  courier?: 'Pathao' | 'Steadfast';
  courierProvider?: 'PATHAO' | 'STEADFAST' | string | null;
  courierPaymentStatus?: 'PENDING' | 'PAID' | string | null;
  courierInvoiceId?: string | null;
  courierDeliveryFeeBdt?: number | null;
  courierCodFeeBdt?: number | null;
  consignmentId?: string;
  courierTrackingUrl?: string;
  agentNotes?: string;
  source?: string;
  advancePaid?: number;
  replacementOrderId?: string;
  parentOrderId?: string;
  isReplacement?: boolean;
  defectReason?: string;
  fulfillmentChannel?: 'IN_HOUSE' | 'RESELLER';
  supplierName?: string | null;
  supplierOrderRef?: string | null;
  supplierProductCostBdt?: number | null;
  supplierDeliveryFeeBdt?: number | null;
  supplierPackagingFeeBdt?: number | null;
  resellerProfitBdt?: number | null;
  supplierSettlementStatus?: 'PENDING' | 'RECEIVABLE' | 'SETTLED' | 'RTO_LOSS' | null;
  returnReceiptStatus?: 'NOT_RECEIVED' | 'RECEIVED' | 'CLAIMED' | null;
  returnReason?: string | null;
  returnNetLossBdt?: number | null;
  returnReceivedAt?: string | null;
  returnedAt?: string | null;
  returnConsignmentId?: string | null;
  returnCourierStatus?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface QRBatch {
  id: string;
  batchNumber: string;
  productName: string;
  sku: string;
  quantity: number;
  createdAt: string;
  downloadUrl?: string;
  scannedCount: number;
}

export interface ScanAnomaly {
  id: string;
  serialNumber: string;
  productTitle: string;
  firstScannedLocation: string;
  secondScannedLocation: string;
  firstScannedAt: string;
  secondScannedAt: string;
  timeDeltaMinutes: number;
  severity: 'CRITICAL' | 'WARNING';
  resolved: boolean;
  notes?: string;
}

export interface RedirectRule {
  id: string;
  sourcePath: string;
  destinationPath: string;
  statusCode: 301 | 302;
  isActive: boolean;
  notes: string;
  createdAt: string;
}

export interface AdminCategory {
  id: string;
  nameEn: string;
  nameBn: string;
  slug: string;
  sortOrder: number;
  iconName: string;
  productCount: number;
  isActive: boolean;
  parentId?: string | null;
  children?: AdminCategory[];
}

export interface AdminProductVariant {
  id?: string;
  volume: string;
  priceBdt: number;
  sku?: string;
  weightGrams?: number;
  inStock?: boolean;
  stockCount?: number;
  titleEn?: string;
  titleBn?: string;
}

export interface AdminProduct {
  id: string;
  slug?: string;
  titleEn: string;
  titleBn: string;
  brand: string;
  category: string;
  state: 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'ARCHIVED';
  variantsCount: number;
  priceRangeBdt: string;
  priceBdt?: number;
  weightGrams?: number;
  bstiApproved: boolean;
  imageUrl?: string;
  images?: string[];
  volume?: string;
  variants?: AdminProductVariant[];
  routineStep?: string;
  routinePeriod?: string;
  originCountry?: string;
  isPregnancySafe?: boolean;
  purposeTagEn?: string;
  purposeTagBn?: string;
  dermalStoryEn?: string;
  dermalStoryBn?: string;
  keyActives?: any;
  usageSteps?: any;
  fullInci?: any;
  storageGuidanceEn?: string;
  storageGuidanceBn?: string;
  skinTypes?: string[];
  shortDescriptionEn?: string;
  shortDescriptionBn?: string;
  createdAt: string;
}
