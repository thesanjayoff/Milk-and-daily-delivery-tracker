import { describe, expect, it } from 'vitest';
import {
  doesSubscriptionMatchDate,
  expandSubscriptionRange,
  forecastDateQuantities,
  getRateChangesInRange,
  getRateInForce,
} from '../src/domain/schedule';
import type { CatalogueItem, ExtraOrder, PauseOrChange, RateEntry, Subscription, VendorHoliday } from '../src/types/domain';

const baseSub: Subscription = {
  id: 'sub-1',
  vendorId: 'v-1',
  householdId: 'hh-1',
  itemId: 'milk',
  variantId: 'toned-500',
  qtyMilli: 1000,
  schedule: { frequency: 'daily' },
  startDate: '2026-11-01',
  deliverySlot: '06:00-07:00',
  depositPaise: 0,
  active: true,
};

const items: CatalogueItem[] = [
  {
    id: 'milk',
    vendorId: 'v-1',
    nameEn: 'Milk',
    nameTa: 'பால்',
    category: 'milk',
    unit: 'packet',
    active: true,
    variants: [{ id: 'toned-500', labelEn: 'Toned 500 ml', labelTa: 'டோன்ட் 500 மி.லி', unit: 'packet', defaultQtyMilli: 1000 }],
  },
];

describe('schedule expansion', () => {
  it('expands daily schedules respecting start and end dates', () => {
    const sub: Subscription = { ...baseSub, startDate: '2026-11-02', endDate: '2026-11-05' };
    const slots = expandSubscriptionRange(sub, '2026-11-01', '2026-11-10');
    expect(slots.map((s) => s.date)).toEqual(['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']);
  });

  it('expands weekdays only (Mon-Fri)', () => {
    // 2026-11-01 is Sunday
    const sub: Subscription = { ...baseSub, schedule: { frequency: 'weekdays' } };
    const slots = expandSubscriptionRange(sub, '2026-11-01', '2026-11-08');
    expect(slots.map((s) => s.date)).toEqual([
      '2026-11-02',
      '2026-11-03',
      '2026-11-04',
      '2026-11-05',
      '2026-11-06',
    ]);
  });

  it('expands alternate days from anchor date', () => {
    const sub: Subscription = {
      ...baseSub,
      schedule: { frequency: 'alternate_days', anchorDate: '2026-11-01' },
    };
    const slots = expandSubscriptionRange(sub, '2026-11-01', '2026-11-07');
    expect(slots.map((s) => s.date)).toEqual(['2026-11-01', '2026-11-03', '2026-11-05', '2026-11-07']);
  });

  it('expands weekly schedules on chosen days', () => {
    // 0=Sun, 3=Wed, 6=Sat
    const sub: Subscription = { ...baseSub, schedule: { frequency: 'weekly', daysOfWeek: [0, 3, 6] } };
    const slots = expandSubscriptionRange(sub, '2026-11-01', '2026-11-07');
    expect(slots.map((s) => s.date)).toEqual(['2026-11-01', '2026-11-04', '2026-11-07']);
  });

  it('expands monthly schedules on target day', () => {
    const sub: Subscription = { ...baseSub, startDate: '2026-10-01', schedule: { frequency: 'monthly', dayOfMonth: 5 } };
    const slots = expandSubscriptionRange(sub, '2026-10-01', '2026-12-31');
    expect(slots.map((s) => s.date)).toEqual(['2026-10-05', '2026-11-05', '2026-12-05']);
  });

  it('does not auto-schedule on_request subscriptions', () => {
    const sub: Subscription = { ...baseSub, schedule: { frequency: 'on_request' } };
    expect(doesSubscriptionMatchDate(sub, '2026-11-01')).toBe(false);
  });

  it('applies approved household pauses and ignores pending pauses', () => {
    const pauses: PauseOrChange[] = [
      {
        id: 'p-1',
        vendorId: 'v-1',
        householdId: 'hh-1',
        kind: 'pause',
        startDate: '2026-11-02',
        endDate: '2026-11-03',
        reason: 'Travel',
        requestedById: 'u-1',
        requestedByRole: 'household_owner',
        requestedAt: '2026-11-01T10:00:00Z',
        isLateRequest: false,
        status: 'approved',
      },
      {
        id: 'p-2',
        vendorId: 'v-1',
        householdId: 'hh-1',
        kind: 'pause',
        startDate: '2026-11-04',
        endDate: '2026-11-04',
        reason: 'Late unapproved',
        requestedById: 'u-1',
        requestedByRole: 'household_owner',
        requestedAt: '2026-11-04T06:00:00Z',
        isLateRequest: true,
        status: 'pending',
      },
    ];
    const slots = expandSubscriptionRange(baseSub, '2026-11-01', '2026-11-04', { pauses });
    expect(slots.map((s) => ({ d: s.date, paused: s.paused, qty: s.scheduledQtyMilli }))).toEqual([
      { d: '2026-11-01', paused: false, qty: 1000 },
      { d: '2026-11-02', paused: true, qty: 0 },
      { d: '2026-11-03', paused: true, qty: 0 },
      { d: '2026-11-04', paused: false, qty: 1000 },
    ]);
  });

  it('applies vendor holidays and quantity overrides', () => {
    const holidays: VendorHoliday[] = [
      {
        id: 'h-1',
        date: '2026-11-08',
        reasonEn: 'Deepavali holiday',
        reasonTa: 'தீபாவளி விடுமுறை',
        kind: 'holiday',
        createdAt: '2026-11-01T00:00:00Z',
        createdById: 'v-1',
      },
    ];
    const pauses: PauseOrChange[] = [
      {
        id: 'p-q',
        vendorId: 'v-1',
        householdId: 'hh-1',
        kind: 'qty_change',
        startDate: '2026-11-09',
        endDate: '2026-11-09',
        overrideQtyMilli: 2000,
        reason: 'Guests',
        requestedById: 'u-1',
        requestedByRole: 'household_owner',
        requestedAt: '2026-11-08T10:00:00Z',
        isLateRequest: false,
        status: 'approved',
      },
    ];
    const slots = expandSubscriptionRange(baseSub, '2026-11-08', '2026-11-09', { holidays, pauses });
    expect(slots[0].paused).toBe(true);
    expect(slots[0].pauseSource).toBe('vendor_holiday');
    expect(slots[1].paused).toBe(false);
    expect(slots[1].scheduledQtyMilli).toBe(2000);
  });

  it('resolves dated rate history accurately across split months', () => {
    const rates: RateEntry[] = [
      {
        id: 'r-1',
        itemId: 'milk',
        variantId: 'toned-500',
        ratePaise: 3000,
        effectiveFrom: '2026-10-01',
        enteredById: 'v-1',
        enteredByRole: 'vendor_owner',
        createdAt: '2026-10-01T00:00:00Z',
        acknowledgedByHouseholdIds: ['hh-1'],
      },
      {
        id: 'r-2',
        itemId: 'milk',
        variantId: 'toned-500',
        ratePaise: 3200,
        effectiveFrom: '2026-11-16',
        enteredById: 'v-1',
        enteredByRole: 'vendor_owner',
        createdAt: '2026-11-10T00:00:00Z',
        acknowledgedByHouseholdIds: [],
      },
    ];

    expect(getRateInForce(rates, 'milk', 'toned-500', '2026-09-30')).toBeUndefined();
    expect(getRateInForce(rates, 'milk', 'toned-500', '2026-11-15')?.ratePaise).toBe(3000);
    expect(getRateInForce(rates, 'milk', 'toned-500', '2026-11-16')?.ratePaise).toBe(3200);
    expect(getRateChangesInRange(rates, 'milk', 'toned-500', '2026-11-01', '2026-11-30').map((r) => r.id)).toEqual(['r-2']);
  });

  it('computes tomorrow forecast summing schedules, pauses, and extras', () => {
    const extras: ExtraOrder[] = [
      {
        id: 'e-1',
        vendorId: 'v-1',
        householdId: 'hh-1',
        itemId: 'milk',
        variantId: 'toned-500',
        date: '2026-11-10',
        qtyMilli: 1000,
        requestedById: 'u-1',
        requestedByRole: 'household_owner',
        requestedAt: '2026-11-09T10:00:00Z',
        isLateRequest: false,
        status: 'approved',
      },
    ];
    const rows = forecastDateQuantities({
      date: '2026-11-10',
      items,
      subscriptions: [baseSub],
      pauses: [],
      holidays: [],
      extras,
      activeHouseholdIds: new Set(['hh-1']),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].scheduledQtyMilli).toBe(1000);
    expect(rows[0].extraQtyMilli).toBe(1000);
    expect(rows[0].netQtyMilli).toBe(2000);
  });
});
