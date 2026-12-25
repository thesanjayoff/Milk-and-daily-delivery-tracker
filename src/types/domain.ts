export type UserRole =
  | 'household_owner'
  | 'household_editor'
  | 'vendor_owner'
  | 'vendor_helper';

export type LocaleCode = 'ta' | 'en';

export type ItemUnit = 'ml' | 'litre' | 'packet' | 'copy' | 'can' | 'bunch' | 'kg' | 'piece';

export type ScheduleFrequency =
  | 'daily'
  | 'weekdays'
  | 'alternate_days'
  | 'weekly'
  | 'monthly'
  | 'on_request';

export type DeliveryStatus =
  | 'scheduled'
  | 'delivered'
  | 'missed'
  | 'short'
  | 'extra'
  | 'paused'
  | 'quality_issue'
  | 'disputed';

export type PauseRequestStatus = 'approved' | 'pending' | 'declined' | 'cancelled';

export type StatementStatus =
  | 'draft'
  | 'pending_confirmation'
  | 'disputed'
  | 'confirmed'
  | 'locked';

export type PaymentMode = 'cash' | 'upi' | 'bank_transfer' | 'advance_adjust' | 'refund';

export type DisputeStatus = 'open' | 'accepted' | 'responded' | 'resolved';

export interface RateEntry {
  id: string;
  itemId: string;
  variantId: string;
  /** Integer paise per single unit (e.g. 3200 = ₹32.00). */
  ratePaise: number;
  /** Inclusive ISO date YYYY-MM-DD from which this rate applies. */
  effectiveFrom: string;
  enteredById: string;
  enteredByRole: UserRole;
  createdAt: string;
  noticeTextEn?: string;
  noticeTextTa?: string;
  /** Household IDs that have explicitly acknowledged this rate change. */
  acknowledgedByHouseholdIds: string[];
  reason?: string;
}

export interface ItemVariant {
  id: string;
  labelEn: string;
  labelTa: string;
  unit: ItemUnit;
  /** Default integer quantity in thousandths (1000 = 1 unit, 500 = 0.5 unit). */
  defaultQtyMilli: number;
}

export interface CatalogueItem {
  id: string;
  vendorId: string;
  nameEn: string;
  nameTa: string;
  category: 'milk' | 'newspaper' | 'water' | 'curd' | 'flowers' | 'vegetables' | 'tiffin' | 'other';
  unit: ItemUnit;
  variants: ItemVariant[];
  active: boolean;
}

export interface VendorHoliday {
  id: string;
  date: string; // YYYY-MM-DD
  endDate?: string; // inclusive YYYY-MM-DD
  reasonEn: string;
  reasonTa: string;
  kind: 'holiday' | 'shortage' | 'route_change';
  createdAt: string;
  createdById: string;
}

export interface VendorProfile {
  id: string;
  name: string;
  nameTa?: string;
  serviceArea: string;
  serviceAreaTa?: string;
  phone?: string;
  upiId?: string;
  upiPayeeName?: string;
  pauseCutoffHHMM: string; // e.g. "20:00" previous evening
  orderCutoffHHMM: string; // e.g. "21:00" previous evening
  deliveryWindows: string[]; // e.g. ["05:30-07:30", "17:00-18:30"]
  languages: LocaleCode[];
  holidays: VendorHoliday[];
  helpers: Array<{ id: string; name: string; role: 'vendor_helper'; active: boolean }>;
  createdAt: string;
}

export interface HouseholdMember {
  id: string;
  name: string;
  role: 'household_owner' | 'household_editor';
}

export interface Household {
  id: string;
  vendorId: string;
  /** Optional display name (minimal PII). */
  name: string;
  nameTa?: string;
  /** Minimal address label for route delivery only. */
  streetLabel: string;
  routeOrder: number;
  phone?: string;
  /** Whether the household uses the app or receives PDF/WhatsApp statements only. */
  hasApp: boolean;
  preferredLanguage: LocaleCode;
  specialNotes?: string;
  members: HouseholdMember[];
  /** Integer paise opening balance (positive = due, negative = credit/advance). */
  openingBalancePaise: number;
  /** Integer paise refundable deposit held (e.g. water can / milk bottle deposit). */
  depositPaise: number;
  /** Whether this household uses a prepaid card / advance balance. */
  prepaidEnabled: boolean;
  prepaidLowThresholdPaise: number;
  inviteCode?: string;
  inviteExpiresAt?: string;
  inviteRevoked?: boolean;
  active: boolean;
  createdAt: string;
}

export interface SubscriptionSchedule {
  frequency: ScheduleFrequency;
  /** For 'weekly': 0=Sun..6=Sat. */
  daysOfWeek?: number[];
  /** For 'monthly': 1..31. */
  dayOfMonth?: number;
  /** For 'alternate_days': anchor date YYYY-MM-DD (defaults to startDate). */
  anchorDate?: string;
}

export interface Subscription {
  id: string;
  vendorId: string;
  householdId: string;
  itemId: string;
  variantId: string;
  /** Quantity in thousandths (1000 = 1 unit, 2000 = 2 units). */
  qtyMilli: number;
  schedule: SubscriptionSchedule;
  startDate: string; // YYYY-MM-DD
  endDate?: string; // inclusive YYYY-MM-DD
  deliverySlot: string;
  specialNotes?: string;
  depositPaise: number;
  active: boolean;
}

export interface PauseOrChange {
  id: string;
  vendorId: string;
  householdId: string;
  /** Optional subscription scope; empty means all subscriptions for this household with the vendor. */
  subscriptionId?: string;
  kind: 'pause' | 'qty_change';
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string; // YYYY-MM-DD inclusive
  /** Used when kind === 'qty_change'. */
  overrideQtyMilli?: number;
  reason?: string;
  requestedById: string;
  requestedByRole: UserRole;
  requestedAt: string; // ISO timestamp
  isLateRequest: boolean;
  status: PauseRequestStatus;
  decidedById?: string;
  decidedAt?: string;
  decisionNote?: string;
}

export interface ExtraOrder {
  id: string;
  vendorId: string;
  householdId: string;
  itemId: string;
  variantId: string;
  date: string; // YYYY-MM-DD
  qtyMilli: number;
  /** Optional override integer paise per unit; if omitted, uses dated rate in force. */
  overrideRatePaise?: number;
  note?: string;
  requestedById: string;
  requestedByRole: UserRole;
  requestedAt: string;
  isLateRequest: boolean;
  status: PauseRequestStatus;
}

export interface DeliveryEventPayload {
  householdId: string;
  vendorId: string;
  subscriptionId?: string;
  itemId: string;
  variantId: string;
  /** ISO date YYYY-MM-DD of the delivery. */
  serviceDate: string;
  status: DeliveryStatus;
  /** Scheduled quantity in thousandths. */
  scheduledQtyMilli: number;
  /** Actual quantity delivered in thousandths (0 for missed/paused). */
  actualQtyMilli: number;
  /** Optional explicit rate override (integer paise per unit) for one-offs. */
  overrideRatePaise?: number;
  note?: string;
  /** Data URL with EXIF metadata stripped client-side. */
  photoDataUrl?: string;
  /** Reason required for exceptions or corrections. */
  reason?: string;
  /** If true, this event corrects a previous event ID. */
  isCorrection?: boolean;
}

export interface PaymentRecord {
  id: string;
  vendorId: string;
  householdId: string;
  date: string; // YYYY-MM-DD
  /** Integer paise (positive for payment/advance received; positive with mode 'refund' subtracts from advance). */
  amountPaise: number;
  mode: PaymentMode;
  isAdvanceTopUp?: boolean;
  isDeposit?: boolean;
  referenceNote?: string;
  recordedById: string;
  recordedByRole: UserRole;
  recordedAt: string;
  vendorConfirmed: boolean;
  vendorConfirmedAt?: string;
  vendorConfirmedById?: string;
}

export interface DisputeFlag {
  id: string;
  vendorId: string;
  householdId: string;
  month: string; // YYYY-MM
  serviceDate: string; // YYYY-MM-DD
  itemId: string;
  variantId: string;
  raisedById: string;
  raisedByRole: UserRole;
  raisedAt: string;
  claimedStatus: DeliveryStatus;
  claimedQtyMilli: number;
  note: string;
  photoDataUrl?: string;
  status: DisputeStatus;
  vendorResponseNote?: string;
  resolvedAt?: string;
  resolvedById?: string;
  correctionEventId?: string;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  actorId: string;
  actorRole: UserRole;
  category: 'correction' | 'rate_change' | 'permission_change' | 'statement' | 'payment' | 'privacy' | 'sync';
  summary: string;
  targetId?: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface StatementLineItem {
  serviceDate: string;
  itemId: string;
  itemNameEn: string;
  itemNameTa: string;
  variantLabelEn: string;
  variantLabelTa: string;
  unit: ItemUnit;
  status: DeliveryStatus;
  qtyMilli: number;
  ratePaise: number;
  amountPaise: number;
  rateId: string;
  isExtra: boolean;
  isCorrected: boolean;
  isDisputed: boolean;
  note?: string;
}

export interface RateBandSummary {
  itemId: string;
  variantId: string;
  itemNameEn: string;
  itemNameTa: string;
  variantLabelEn: string;
  variantLabelTa: string;
  fromDate: string;
  toDate: string;
  ratePaise: number;
  deliveredDays: number;
  totalQtyMilli: number;
  subtotalPaise: number;
}

export interface MonthlyStatement {
  id: string;
  vendorId: string;
  householdId: string;
  month: string; // YYYY-MM
  status: StatementStatus;
  generatedAt: string;
  previousBalancePaise: number;
  deliveryTotalPaise: number;
  extrasTotalPaise: number;
  correctionsDeltaPaise: number;
  subtotalChargePaise: number;
  paymentsReceivedPaise: number;
  advanceAppliedPaise: number;
  depositHeldPaise: number;
  /** Integer paise still due (negative means credit carried forward). */
  amountDuePaise: number;
  counts: {
    delivered: number;
    missed: number;
    paused: number;
    short: number;
    extras: number;
    disputed: number;
    corrected: number;
  };
  rateBands: RateBandSummary[];
  lines: StatementLineItem[];
  hasRateChange: boolean;
  rateChangeDates: string[];
  confirmedByHouseholdAt?: string;
  confirmedByHouseholdId?: string;
  confirmedByVendorAt?: string;
  confirmedByVendorId?: string;
  lockedAt?: string;
  snapshotHash: string;
}

export interface AppSettings {
  locale: LocaleCode;
  activeRole: UserRole;
  activeVendorId: string;
  activeHouseholdId: string;
  fontScale: 'normal' | 'large' | 'xlarge';
  highContrast: boolean;
  quietHoursEnabled: boolean;
  quietStartHHMM: string;
  quietEndHHMM: string;
  notificationsEnabled: boolean;
  appLockEnabled: boolean;
  voiceProvider: 'offline' | 'bhashini' | 'sarvam';
  bhashiniEndpoint?: string;
  bhashiniApiKey?: string;
  sarvamEndpoint?: string;
  sarvamApiKey?: string;
  syncServerUrl?: string;
  syncEnabled: boolean;
  aiEnabled: boolean;
  aiProvider: 'local_ollama' | 'custom_openai';
  aiEndpoint?: string;
  aiModel?: string;
  lastPoliteReminderDates: Record<string, string[]>;
  privacyConsentAt?: string;
  dpdpNoticeVersion: string;
}
