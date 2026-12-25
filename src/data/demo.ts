/**
 * Clearly fictional demo dataset so the app works on first run with zero real personal data.
 * - 1 fictional vendor
 * - 40 fictional households in route order
 * - 3 items with clearly fictional rates (Milk, Curd, Water Can)
 * - Mid-current-month rate change on Milk Toned 500 ml with notice
 * - Household pauses, pending late request, vendor holiday, extras
 * - 1 open disputed day + 1 corrected day in the append-only ledger
 * - Prepaid card households (hh-01 and hh-05)
 * - 2 months of data (previous month & current month)
 */

import { appendLedgerEvent, type LedgerEvent } from '../modules/ledger';
import { generateHumanInviteCode } from '../modules/crypto';
import type {
  AppSettings,
  AuditEntry,
  CatalogueItem,
  DeliveryEventPayload,
  DisputeFlag,
  ExtraOrder,
  Household,
  PauseOrChange,
  PaymentRecord,
  RateEntry,
  StatementStatus,
  Subscription,
  VendorProfile,
} from '../types/domain';
import { APP_CONFIG } from '../config/app';
import { addDays, currentYearMonth, shiftYearMonth, todayIsoDate } from '../utils/dates';

export interface AppStateData {
  version: 1;
  deviceId: string;
  isDemoData: boolean;
  vendor: VendorProfile;
  items: CatalogueItem[];
  rates: RateEntry[];
  households: Household[];
  subscriptions: Subscription[];
  pauses: PauseOrChange[];
  extras: ExtraOrder[];
  ledgerEvents: LedgerEvent<DeliveryEventPayload>[];
  payments: PaymentRecord[];
  disputes: DisputeFlag[];
  statementStatuses: Record<string, StatementStatus>;
  statementMeta: Record<
    string,
    {
      confirmedByHouseholdAt?: string;
      confirmedByHouseholdId?: string;
      confirmedByVendorAt?: string;
      confirmedByVendorId?: string;
      lockedAt?: string;
    }
  >;
  auditLog: AuditEntry[];
  settings: AppSettings;
  appLockSalt?: string;
  appLockHash?: string;
}

const FICTIONAL_NAMES: Array<{ en: string; ta: string; street: string }> = [
  { en: 'Anitha & Karthik (Demo)', ta: 'அனிதா & கார்த்திக் (மாதிரி)', street: 'Lotus Lane 12' },
  { en: 'Suresh Home (Demo)', ta: 'சுரேஷ் இல்லம் (மாதிரி)', street: 'Lotus Lane 14' },
  { en: 'Meenakshi N. (Demo)', ta: 'மீனாட்சி ந. (மாதிரி)', street: 'Lotus Lane 18' },
  { en: 'Prakash Family (Demo)', ta: 'பிரகாஷ் குடும்பம் (மாதிரி)', street: 'Lotus Lane 21' },
  { en: 'Kavitha R. (Demo)', ta: 'கவிதா ரா. (மாதிரி)', street: 'Banyan St 3' },
  { en: 'Murugesan K. (Demo)', ta: 'முருகேசன் க. (மாதிரி)', street: 'Banyan St 7' },
  { en: 'Lakshmi S. (Demo)', ta: 'லட்சுமி சி. (மாதிரி)', street: 'Banyan St 9' },
  { en: 'Aravind & Priya (Demo)', ta: 'அரவிந்த் & பிரியா (மாதிரி)', street: 'Banyan St 15' },
  { en: 'Selvi M. (Demo)', ta: 'செல்வி மு. (மாதிரி)', street: 'Banyan St 20' },
  { en: 'Balaji T. (Demo)', ta: 'பாலாஜி தி. (மாதிரி)', street: 'Banyan St 24' },
  { en: 'Revathi V. (Demo)', ta: 'ரேவதி வே. (மாதிரி)', street: 'Jasmine Rd 1' },
  { en: 'Gopalakrishnan (Demo)', ta: 'கோபாலகிருஷ்ணன் (மாதிரி)', street: 'Jasmine Rd 4' },
  { en: 'Deepa S. (Demo)', ta: 'தீபா ச. (மாதிரி)', street: 'Jasmine Rd 6' },
  { en: 'Senthil Kumar (Demo)', ta: 'செந்தில் குமார் (மாதிரி)', street: 'Jasmine Rd 11' },
  { en: 'Vasanthi P. (Demo)', ta: 'வசந்தி ப. (மாதிரி)', street: 'Jasmine Rd 14' },
  { en: 'Harish & Divya (Demo)', ta: 'ஹரீஷ் & திவ்யா (மாதிரி)', street: 'Jasmine Rd 19' },
  { en: 'Natarajan (Demo)', ta: 'நடராஜன் (மாதிரி)', street: 'Jasmine Rd 22' },
  { en: 'Padma R. (Demo)', ta: 'பத்மா ரா. (மாதிரி)', street: 'Jasmine Rd 26' },
  { en: 'Ramesh Babu (Demo)', ta: 'ரமேஷ் பாபு (மாதிரி)', street: 'Jasmine Rd 30' },
  { en: 'Shanthi K. (Demo)', ta: 'சாந்தி க. (மாதிரி)', street: 'Jasmine Rd 33' },
  { en: 'Vignesh P. (Demo)', ta: 'விக்னேஷ் ப. (மாதிரி)', street: 'Temple View 2' },
  { en: 'Uma Maheswari (Demo)', ta: 'உமா மகேஸ்வரி (மாதிரி)', street: 'Temple View 5' },
  { en: 'Dinesh Kumar (Demo)', ta: 'தினேஷ் குமார் (மாதிரி)', street: 'Temple View 8' },
  { en: 'Kalaivani (Demo)', ta: 'கலைவாணி (மாதிரி)', street: 'Temple View 10' },
  { en: 'Manikandan (Demo)', ta: 'மணிகண்டன் (மாதிரி)', street: 'Temple View 13' },
  { en: 'Gayathri S. (Demo)', ta: 'காயத்ரி சி. (மாதிரி)', street: 'Temple View 16' },
  { en: 'Venkatesh (Demo)', ta: 'வெங்கடேஷ் (மாதிரி)', street: 'Temple View 18' },
  { en: 'Brinda N. (Demo)', ta: 'பிருந்தா ந. (மாதிரி)', street: 'Temple View 21' },
  { en: 'Saravanan (Demo)', ta: 'சரவணன் (மாதிரி)', street: 'Temple View 25' },
  { en: 'Jayanthi (Demo)', ta: 'ஜெயந்தி (மாதிரி)', street: 'Temple View 29' },
  { en: 'Rajendran (Demo)', ta: 'ராஜேந்திரன் (மாதிரி)', street: 'River Cross 1' },
  { en: 'Chitra V. (Demo)', ta: 'சித்ரா வே. (மாதிரி)', street: 'River Cross 3' },
  { en: 'Ashok Kumar (Demo)', ta: 'அசோக் குமார் (மாதிரி)', street: 'River Cross 6' },
  { en: 'Bhavani M. (Demo)', ta: 'பவானி மு. (மாதிரி)', street: 'River Cross 9' },
  { en: 'Nandha G. (Demo)', ta: 'நந்தா கோ. (மாதிரி)', street: 'River Cross 12' },
  { en: 'Suganya (Demo)', ta: 'சுகன்யா (மாதிரி)', street: 'River Cross 15' },
  { en: 'Muthukumar (Demo)', ta: 'முத்துக்குமார் (மாதிரி)', street: 'River Cross 17' },
  { en: 'Radhika S. (Demo)', ta: 'ராதிகா சி. (மாதிரி)', street: 'River Cross 20' },
  { en: 'Sankar R. (Demo)', ta: 'சங்கர் ரா. (மாதிரி)', street: 'River Cross 23' },
  { en: 'Thamarai (Demo)', ta: 'தாமரை (மாதிரி)', street: 'River Cross 27' },
];

export function createDemoState(now = new Date()): AppStateData {
  const today = todayIsoDate(now);
  const currMonth = currentYearMonth(now);
  const prevMonth = shiftYearMonth(currMonth, -1);
  const startDate = `${prevMonth}-01`;
  const midChangeDate = `${currMonth}-15`;
  const vendorId = 'vendor_demo_1';
  const deviceId = `dev_${Math.random().toString(36).slice(2, 10)}`;

  const vendor: VendorProfile = {
    id: vendorId,
    name: 'Kaveri Demo Dairy',
    nameTa: 'காவேரி மாதிரி பால்',
    serviceArea: 'Gandhi Nagar (Demo Area)',
    serviceAreaTa: 'காந்தி நகர் (மாதிரிப் பகுதி)',
    phone: '9000000000',
    upiId: 'demo.vendor@upi',
    upiPayeeName: 'Kaveri Demo Dairy',
    pauseCutoffHHMM: '20:00',
    orderCutoffHHMM: '21:00',
    deliveryWindows: ['05:30–07:30', '17:00–18:30'],
    languages: ['ta', 'en'],
    holidays: [
      {
        id: 'hol_demo_1',
        date: `${currMonth}-28`,
        reasonEn: 'Scheduled maintenance (Demo notice)',
        reasonTa: 'பராமரிப்பு விடுமுறை (மாதிரி அறிவிப்பு)',
        kind: 'holiday',
        createdAt: `${currMonth}-01T06:00:00Z`,
        createdById: vendorId,
      },
    ],
    helpers: [
      { id: 'helper_demo_1', name: 'Velu (Demo Helper)', role: 'vendor_helper', active: true },
    ],
    createdAt: `${startDate}T00:00:00Z`,
  };

  const items: CatalogueItem[] = [
    {
      id: 'item_milk',
      vendorId,
      nameEn: 'Milk',
      nameTa: 'பால்',
      category: 'milk',
      unit: 'packet',
      active: true,
      variants: [
        { id: 'var_toned_500', labelEn: 'Toned 500 ml', labelTa: 'டோன்ட் 500 மி.லி', unit: 'packet', defaultQtyMilli: 1000 },
        { id: 'var_full_500', labelEn: 'Full Cream 500 ml', labelTa: 'புல் கிரீம் 500 மி.லி', unit: 'packet', defaultQtyMilli: 1000 },
      ],
    },
    {
      id: 'item_curd',
      vendorId,
      nameEn: 'Curd',
      nameTa: 'தயிர்',
      category: 'curd',
      unit: 'packet',
      active: true,
      variants: [
        { id: 'var_curd_400', labelEn: '400 g Pack', labelTa: '400 கி பாக்கெட்', unit: 'packet', defaultQtyMilli: 1000 },
      ],
    },
    {
      id: 'item_water',
      vendorId,
      nameEn: 'Water Can',
      nameTa: 'தண்ணீர் கேன்',
      category: 'water',
      unit: 'can',
      active: true,
      variants: [
        { id: 'var_can_20l', labelEn: '20 L Can', labelTa: '20 லிட்டர் கேன்', unit: 'can', defaultQtyMilli: 1000 },
      ],
    },
  ];

  // Clearly fictional rates (integer paise)
  const rates: RateEntry[] = [
    {
      id: 'rate_milk_toned_1',
      itemId: 'item_milk',
      variantId: 'var_toned_500',
      ratePaise: 2800, // fictional ₹28.00
      effectiveFrom: startDate,
      enteredById: vendorId,
      enteredByRole: 'vendor_owner',
      createdAt: `${startDate}T00:00:00Z`,
      acknowledgedByHouseholdIds: FICTIONAL_NAMES.map((_, i) => `hh_${String(i + 1).padStart(2, '0')}`),
      reason: 'Initial demo rate (fictional)',
    },
    {
      id: 'rate_milk_toned_2',
      itemId: 'item_milk',
      variantId: 'var_toned_500',
      ratePaise: 3000, // fictional ₹30.00 mid-month rate change
      effectiveFrom: midChangeDate,
      enteredById: vendorId,
      enteredByRole: 'vendor_owner',
      createdAt: `${currMonth}-10T08:00:00Z`,
      noticeTextEn: 'Fictional demo rate change: Toned 500 ml ₹28 → ₹30 from 15th.',
      noticeTextTa: 'கற்பனை மாதிரி விலை மாற்றம்: டோன்ட் 500 மி.லி ₹28 → ₹30 (15 முதல்).',
      acknowledgedByHouseholdIds: ['hh_02', 'hh_03'],
      reason: 'Demo dairy input change (fictional)',
    },
    {
      id: 'rate_milk_full_1',
      itemId: 'item_milk',
      variantId: 'var_full_500',
      ratePaise: 3400, // fictional ₹34.00
      effectiveFrom: startDate,
      enteredById: vendorId,
      enteredByRole: 'vendor_owner',
      createdAt: `${startDate}T00:00:00Z`,
      acknowledgedByHouseholdIds: FICTIONAL_NAMES.map((_, i) => `hh_${String(i + 1).padStart(2, '0')}`),
      reason: 'Initial demo rate (fictional)',
    },
    {
      id: 'rate_curd_1',
      itemId: 'item_curd',
      variantId: 'var_curd_400',
      ratePaise: 2600, // fictional ₹26.00
      effectiveFrom: startDate,
      enteredById: vendorId,
      enteredByRole: 'vendor_owner',
      createdAt: `${startDate}T00:00:00Z`,
      acknowledgedByHouseholdIds: FICTIONAL_NAMES.map((_, i) => `hh_${String(i + 1).padStart(2, '0')}`),
      reason: 'Initial demo rate (fictional)',
    },
    {
      id: 'rate_water_1',
      itemId: 'item_water',
      variantId: 'var_can_20l',
      ratePaise: 4000, // fictional ₹40.00
      effectiveFrom: startDate,
      enteredById: vendorId,
      enteredByRole: 'vendor_owner',
      createdAt: `${startDate}T00:00:00Z`,
      acknowledgedByHouseholdIds: FICTIONAL_NAMES.map((_, i) => `hh_${String(i + 1).padStart(2, '0')}`),
      reason: 'Initial demo rate (fictional)',
    },
  ];

  const households: Household[] = FICTIONAL_NAMES.map((entry, i) => {
    const idx = i + 1;
    const id = `hh_${String(idx).padStart(2, '0')}`;
    const hasWater = idx % 4 === 0;
    const prepaid = idx === 1 || idx === 5;
    return {
      id,
      vendorId,
      name: entry.en,
      nameTa: entry.ta,
      streetLabel: entry.street,
      routeOrder: idx,
      phone: idx <= 6 ? `90000000${String(idx).padStart(2, '0')}` : undefined,
      hasApp: idx % 3 !== 0, // Mix of app users & WhatsApp/PDF-only households
      preferredLanguage: idx % 4 === 0 ? 'en' : 'ta',
      specialNotes:
        idx === 1
          ? 'Keep in steel basket near gate / கேட் கூடைக்குள் வைக்கவும்'
          : idx === 2
            ? 'Ring bell once / ஒரு முறை மணி அடிக்கவும்'
            : undefined,
      members: [{ id: `u_${id}`, name: entry.en, role: 'household_owner' }],
      openingBalancePaise: idx % 7 === 0 ? 15000 : 0,
      depositPaise: hasWater ? 20000 : 0,
      prepaidEnabled: prepaid,
      prepaidLowThresholdPaise: 30000,
      inviteCode: generateHumanInviteCode(),
      inviteExpiresAt: addDays(today, 3) + 'T23:59:59Z',
      active: true,
      createdAt: `${startDate}T00:00:00Z`,
    };
  });

  const subscriptions: Subscription[] = [];
  for (let i = 0; i < households.length; i++) {
    const hh = households[i];
    const idx = i + 1;
    // Everyone gets milk
    subscriptions.push({
      id: `sub_${hh.id}_milk`,
      vendorId,
      householdId: hh.id,
      itemId: 'item_milk',
      variantId: idx % 3 === 0 ? 'var_full_500' : 'var_toned_500',
      qtyMilli: idx % 5 === 0 ? 2000 : 1000,
      schedule:
        idx % 10 === 0
          ? { frequency: 'alternate_days', anchorDate: startDate }
          : idx % 9 === 0
            ? { frequency: 'weekdays' }
            : { frequency: 'daily' },
      startDate,
      deliverySlot: '05:30–07:30',
      specialNotes: hh.specialNotes,
      depositPaise: 0,
      active: true,
    });
    // Half get curd on Mon/Wed/Fri or daily
    if (idx % 2 === 0 || idx === 1) {
      subscriptions.push({
        id: `sub_${hh.id}_curd`,
        vendorId,
        householdId: hh.id,
        itemId: 'item_curd',
        variantId: 'var_curd_400',
        qtyMilli: 1000,
        schedule: idx % 4 === 0 ? { frequency: 'weekly', daysOfWeek: [1, 3, 5] } : { frequency: 'weekly', daysOfWeek: [0, 3] },
        startDate,
        deliverySlot: '05:30–07:30',
        depositPaise: 0,
        active: true,
      });
    }
    // Every 4th household gets water cans weekly
    if (idx % 4 === 0) {
      subscriptions.push({
        id: `sub_${hh.id}_water`,
        vendorId,
        householdId: hh.id,
        itemId: 'item_water',
        variantId: 'var_can_20l',
        qtyMilli: 1000,
        schedule: { frequency: 'weekly', daysOfWeek: [2, 6] },
        startDate,
        deliverySlot: '17:00–18:30',
        depositPaise: 20000,
        active: true,
      });
    }
  }

  const pauses: PauseOrChange[] = [
    {
      id: 'pause_demo_1',
      vendorId,
      householdId: 'hh_01',
      kind: 'pause',
      startDate: `${currMonth}-05`,
      endDate: `${currMonth}-07`,
      reason: 'Family temple trip (Demo)',
      requestedById: 'u_hh_01',
      requestedByRole: 'household_owner',
      requestedAt: `${currMonth}-03T10:00:00Z`,
      isLateRequest: false,
      status: 'approved',
      decidedById: vendorId,
      decidedAt: `${currMonth}-03T11:00:00Z`,
    },
    {
      id: 'pause_demo_2',
      vendorId,
      householdId: 'hh_02',
      kind: 'pause',
      startDate: `${prevMonth}-18`,
      endDate: `${prevMonth}-20`,
      reason: 'Out of town (Demo)',
      requestedById: 'u_hh_02',
      requestedByRole: 'household_owner',
      requestedAt: `${prevMonth}-16T12:00:00Z`,
      isLateRequest: false,
      status: 'approved',
    },
    {
      id: 'pause_demo_pending',
      vendorId,
      householdId: 'hh_03',
      kind: 'pause',
      startDate: addDays(today, 1),
      endDate: addDays(today, 1),
      reason: 'Late morning travel request (Demo)',
      requestedById: 'u_hh_03',
      requestedByRole: 'household_owner',
      requestedAt: new Date().toISOString(),
      isLateRequest: true,
      status: 'pending',
    },
  ];

  const extras: ExtraOrder[] = [
    {
      id: 'extra_demo_1',
      vendorId,
      householdId: 'hh_01',
      itemId: 'item_milk',
      variantId: 'var_toned_500',
      date: `${currMonth}-11`,
      qtyMilli: 1000,
      note: 'Guests arriving (Demo)',
      requestedById: 'u_hh_01',
      requestedByRole: 'household_owner',
      requestedAt: `${currMonth}-10T12:00:00Z`,
      isLateRequest: false,
      status: 'approved',
    },
    {
      id: 'extra_demo_2',
      vendorId,
      householdId: 'hh_04',
      itemId: 'item_curd',
      variantId: 'var_curd_400',
      date: addDays(today, 1),
      qtyMilli: 2000,
      note: 'Festival lunch (Demo)',
      requestedById: 'u_hh_04',
      requestedByRole: 'household_owner',
      requestedAt: new Date().toISOString(),
      isLateRequest: false,
      status: 'approved',
    },
  ];

  // Append-only ledger events including a sample visible correction & missed day
  let ledgerEvents: LedgerEvent<DeliveryEventPayload>[] = [];
  ledgerEvents = appendLedgerEvent(ledgerEvents, {
    id: 'evt_demo_001',
    streamId: 'hh_01',
    deviceId,
    type: 'delivery',
    actorId: vendorId,
    actorRole: 'vendor_owner',
    effectiveDate: `${currMonth}-09`,
    recordedAt: `${currMonth}-09T06:25:00Z`,
    payload: {
      householdId: 'hh_01',
      vendorId,
      subscriptionId: 'sub_hh_01_milk',
      itemId: 'item_milk',
      variantId: 'var_toned_500',
      serviceDate: `${currMonth}-09`,
      status: 'delivered',
      scheduledQtyMilli: 1000,
      actualQtyMilli: 1000,
      note: 'Left at gate basket',
    },
  });

  ledgerEvents = appendLedgerEvent(ledgerEvents, {
    id: 'evt_demo_002',
    streamId: 'hh_01',
    deviceId,
    type: 'correction',
    actorId: vendorId,
    actorRole: 'vendor_owner',
    effectiveDate: `${currMonth}-09`,
    recordedAt: `${currMonth}-09T09:10:00Z`,
    supersedesId: 'evt_demo_001',
    reason: 'Packet leaked — adjusted to missed after mutual check',
    payload: {
      householdId: 'hh_01',
      vendorId,
      subscriptionId: 'sub_hh_01_milk',
      itemId: 'item_milk',
      variantId: 'var_toned_500',
      serviceDate: `${currMonth}-09`,
      status: 'missed',
      scheduledQtyMilli: 1000,
      actualQtyMilli: 0,
      note: 'Corrected after leak report',
      isCorrection: true,
    },
  });

  // Mark a couple of households already logged today so route sweep shows realistic progress
  ledgerEvents = appendLedgerEvent(ledgerEvents, {
    id: 'evt_demo_today_2',
    streamId: 'hh_02',
    deviceId,
    type: 'delivery',
    actorId: vendorId,
    actorRole: 'vendor_owner',
    effectiveDate: today,
    recordedAt: `${today}T06:10:00Z`,
    payload: {
      householdId: 'hh_02',
      vendorId,
      subscriptionId: 'sub_hh_02_milk',
      itemId: 'item_milk',
      variantId: 'var_toned_500',
      serviceDate: today,
      status: 'delivered',
      scheduledQtyMilli: 1000,
      actualQtyMilli: 1000,
    },
  });

  const disputeDate = `${currMonth}-12`;
  const disputes: DisputeFlag[] = [
    {
      id: 'disp_demo_1',
      vendorId,
      householdId: 'hh_01',
      month: currMonth,
      serviceDate: disputeDate,
      itemId: 'item_milk',
      variantId: 'var_toned_500',
      raisedById: 'u_hh_01',
      raisedByRole: 'household_owner',
      raisedAt: `${currMonth}-12T08:30:00Z`,
      claimedStatus: 'missed',
      claimedQtyMilli: 0,
      note: 'Basket was empty at 7:15 AM — could you check? (Demo dispute)',
      status: 'open',
    },
  ];

  // Payments across previous & current months + prepaid top-ups
  const payments: PaymentRecord[] = [
    // Prepaid card top-ups for hh_01 and hh_05
    {
      id: 'pay_adv_1',
      vendorId,
      householdId: 'hh_01',
      date: `${prevMonth}-01`,
      amountPaise: 150000, // fictional ₹1,500 prepaid card
      mode: 'upi',
      isAdvanceTopUp: true,
      referenceNote: 'Prepaid card top-up (Demo)',
      recordedById: vendorId,
      recordedByRole: 'vendor_owner',
      recordedAt: `${prevMonth}-01T08:00:00Z`,
      vendorConfirmed: true,
      vendorConfirmedAt: `${prevMonth}-01T08:05:00Z`,
      vendorConfirmedById: vendorId,
    },
    {
      id: 'pay_adv_5',
      vendorId,
      householdId: 'hh_05',
      date: `${currMonth}-02`,
      amountPaise: 100000, // fictional ₹1,000 prepaid card
      mode: 'cash',
      isAdvanceTopUp: true,
      referenceNote: 'Advance cash (Demo)',
      recordedById: vendorId,
      recordedByRole: 'vendor_owner',
      recordedAt: `${currMonth}-02T07:30:00Z`,
      vendorConfirmed: true,
      vendorConfirmedAt: `${currMonth}-02T07:30:00Z`,
      vendorConfirmedById: vendorId,
    },
  ];

  // Mark most households paid for previous month so ageing & collection rate look realistic
  for (let i = 1; i < households.length; i++) {
    const hh = households[i];
    if (i % 5 !== 0) {
      payments.push({
        id: `pay_prev_${hh.id}`,
        vendorId,
        householdId: hh.id,
        date: `${currMonth}-03`,
        amountPaise: i % 3 === 0 ? 102000 : 84000,
        mode: i % 2 === 0 ? 'upi' : 'cash',
        referenceNote: `Prev month settlement (Demo)`,
        recordedById: vendorId,
        recordedByRole: 'vendor_owner',
        recordedAt: `${currMonth}-03T18:00:00Z`,
        vendorConfirmed: true,
        vendorConfirmedAt: `${currMonth}-03T18:00:00Z`,
        vendorConfirmedById: vendorId,
      });
    }
  }

  const statementStatuses: Record<string, StatementStatus> = {
    [`${vendorId}::hh_01::${prevMonth}`]: 'locked',
    [`${vendorId}::hh_01::${currMonth}`]: 'disputed',
    [`${vendorId}::hh_02::${prevMonth}`]: 'locked',
  };

  const statementMeta: AppStateData['statementMeta'] = {
    [`${vendorId}::hh_01::${prevMonth}`]: {
      confirmedByHouseholdAt: `${currMonth}-02T09:00:00Z`,
      confirmedByHouseholdId: 'u_hh_01',
      confirmedByVendorAt: `${currMonth}-02T10:00:00Z`,
      confirmedByVendorId: vendorId,
      lockedAt: `${currMonth}-02T10:00:00Z`,
    },
  };

  const auditLog: AuditEntry[] = [
    {
      id: 'aud_1',
      timestamp: `${currMonth}-10T08:00:00Z`,
      actorId: vendorId,
      actorRole: 'vendor_owner',
      category: 'rate_change',
      summary: 'Milk Toned 500 ml rate scheduled ₹28 → ₹30 from 15th (Demo)',
      targetId: 'rate_milk_toned_2',
    },
    {
      id: 'aud_2',
      timestamp: `${currMonth}-09T09:10:00Z`,
      actorId: vendorId,
      actorRole: 'vendor_owner',
      category: 'correction',
      summary: 'Corrected hh_01 9th delivery to missed (leaked packet)',
      targetId: 'evt_demo_002',
    },
  ];

  const settings: AppSettings = {
    locale: APP_CONFIG.defaultLocale,
    activeRole: 'vendor_owner',
    activeVendorId: vendorId,
    activeHouseholdId: 'hh_01',
    fontScale: 'normal',
    highContrast: false,
    quietHoursEnabled: APP_CONFIG.defaultQuietHours.enabled,
    quietStartHHMM: APP_CONFIG.defaultQuietHours.startHHMM,
    quietEndHHMM: APP_CONFIG.defaultQuietHours.endHHMM,
    notificationsEnabled: false,
    appLockEnabled: false,
    voiceProvider: 'offline',
    syncEnabled: false,
    aiEnabled: false,
    aiProvider: 'local_ollama',
    aiEndpoint: 'http://127.0.0.1:11434/api/chat',
    aiModel: 'llama3.2-vision',
    lastPoliteReminderDates: {},
    dpdpNoticeVersion: '1.0',
  };

  return {
    version: 1,
    deviceId,
    isDemoData: true,
    vendor,
    items,
    rates,
    households,
    subscriptions,
    pauses,
    extras,
    ledgerEvents,
    payments,
    disputes,
    statementStatuses,
    statementMeta,
    auditLog,
    settings,
  };
}
