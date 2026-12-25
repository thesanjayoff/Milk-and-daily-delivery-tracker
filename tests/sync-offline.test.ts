import { describe, expect, it } from 'vitest';
import { appendLedgerEvent, mergeLedgerLogs, type LedgerEvent } from '../src/modules/ledger';
import { buildMonthlyStatement } from '../src/domain/billing';
import type { CatalogueItem, DeliveryEventPayload, Household, RateEntry, Subscription } from '../src/types/domain';

describe('multi-day offline sync simulation', () => {
  it('merges 5 days of divergent vendor and household edits with zero lost or duplicated events', () => {
    const sharedBase = appendLedgerEvent<DeliveryEventPayload>([], {
      id: 'evt_d1',
      streamId: 'hh1',
      deviceId: 'dev_v',
      type: 'delivery',
      actorId: 'v1',
      actorRole: 'vendor_owner',
      effectiveDate: '2026-11-01',
      recordedAt: '2026-11-01T06:00:00Z',
      payload: {
        householdId: 'hh1',
        vendorId: 'v1',
        subscriptionId: 'sub1',
        itemId: 'milk',
        variantId: 'toned',
        serviceDate: '2026-11-01',
        status: 'delivered',
        scheduledQtyMilli: 1000,
        actualQtyMilli: 1000,
      },
    });

    // Vendor works offline days 2..5
    let vendorLog: LedgerEvent<DeliveryEventPayload>[] = [...sharedBase];
    for (let d = 2; d <= 5; d++) {
      const date = `2026-11-0${d}`;
      vendorLog = appendLedgerEvent(vendorLog, {
        id: `evt_v_d${d}`,
        streamId: 'hh1',
        deviceId: 'dev_vendor',
        type: 'delivery',
        actorId: 'v1',
        actorRole: 'vendor_owner',
        effectiveDate: date,
        recordedAt: `${date}T06:15:00Z`,
        payload: {
          householdId: 'hh1',
          vendorId: 'v1',
          subscriptionId: 'sub1',
          itemId: 'milk',
          variantId: 'toned',
          serviceDate: date,
          status: d === 4 ? 'short' : 'delivered',
          scheduledQtyMilli: 1000,
          actualQtyMilli: d === 4 ? 500 : 1000,
        },
      });
    }

    // Household works offline and records a dispute/correction on day 1 and an extra on day 5
    let hhLog: LedgerEvent<DeliveryEventPayload>[] = [...sharedBase];
    hhLog = appendLedgerEvent(hhLog, {
      id: 'evt_h_corr_d1',
      streamId: 'hh1',
      deviceId: 'dev_hh',
      type: 'correction',
      actorId: 'u1',
      actorRole: 'household_owner',
      effectiveDate: '2026-11-01',
      recordedAt: '2026-11-02T08:00:00Z',
      supersedesId: 'evt_d1',
      reason: 'Did not receive on 1st',
      payload: {
        householdId: 'hh1',
        vendorId: 'v1',
        subscriptionId: 'sub1',
        itemId: 'milk',
        variantId: 'toned',
        serviceDate: '2026-11-01',
        status: 'missed',
        scheduledQtyMilli: 1000,
        actualQtyMilli: 0,
      },
    });
    hhLog = appendLedgerEvent(hhLog, {
      id: 'evt_h_extra_d5',
      streamId: 'hh1',
      deviceId: 'dev_hh',
      type: 'delivery',
      actorId: 'u1',
      actorRole: 'household_owner',
      effectiveDate: '2026-11-05',
      recordedAt: '2026-11-05T07:00:00Z',
      payload: {
        householdId: 'hh1',
        vendorId: 'v1',
        itemId: 'milk',
        variantId: 'toned',
        serviceDate: '2026-11-05',
        status: 'extra',
        scheduledQtyMilli: 0,
        actualQtyMilli: 1000,
      },
    });

    // Reconnect and merge both directions + replay twice for idempotency
    const ab = mergeLedgerLogs(vendorLog, hhLog).merged;
    const ba = mergeLedgerLogs(hhLog, vendorLog).merged;
    const replay = mergeLedgerLogs(ab, hhLog).merged;

    expect(ab.map((e) => e.id)).toEqual(ba.map((e) => e.id));
    expect(replay.map((e) => e.id)).toEqual(ab.map((e) => e.id));
    expect(ab).toHaveLength(7); // 1 base + 4 vendor + 2 household

    // Both devices produce the EXACT same statement total after sync
    const items: CatalogueItem[] = [
      {
        id: 'milk',
        vendorId: 'v1',
        nameEn: 'Milk',
        nameTa: 'பால்',
        category: 'milk',
        unit: 'packet',
        active: true,
        variants: [{ id: 'toned', labelEn: 'Toned', labelTa: 'டோன்ட்', unit: 'packet', defaultQtyMilli: 1000 }],
      },
    ];
    const rates: RateEntry[] = [
      {
        id: 'r1',
        itemId: 'milk',
        variantId: 'toned',
        ratePaise: 3000,
        effectiveFrom: '2026-11-01',
        enteredById: 'v1',
        enteredByRole: 'vendor_owner',
        createdAt: '2026-11-01T00:00:00Z',
        acknowledgedByHouseholdIds: ['hh1'],
      },
    ];
    const hh: Household = {
      id: 'hh1',
      vendorId: 'v1',
      name: 'Sync Home',
      streetLabel: 'Main',
      routeOrder: 1,
      hasApp: true,
      preferredLanguage: 'ta',
      members: [{ id: 'u1', name: 'Owner', role: 'household_owner' }],
      openingBalancePaise: 0,
      depositPaise: 0,
      prepaidEnabled: false,
      prepaidLowThresholdPaise: 0,
      active: true,
      createdAt: '2026-11-01T00:00:00Z',
    };
    const sub: Subscription = {
      id: 'sub1',
      vendorId: 'v1',
      householdId: 'hh1',
      itemId: 'milk',
      variantId: 'toned',
      qtyMilli: 1000,
      schedule: { frequency: 'daily' },
      startDate: '2026-11-01',
      deliverySlot: '06:00',
      depositPaise: 0,
      active: true,
    };

    const stmtVendor = buildMonthlyStatement({
      vendorId: 'v1',
      household: hh,
      month: '2026-11',
      items,
      rates,
      subscriptions: [sub],
      pauses: [],
      holidays: [],
      extras: [],
      ledgerEvents: ab,
      payments: [],
      disputes: [],
      previousBalancePaise: 0,
      asOfDate: '2026-11-05',
    });

    const stmtHh = buildMonthlyStatement({
      vendorId: 'v1',
      household: hh,
      month: '2026-11',
      items,
      rates,
      subscriptions: [sub],
      pauses: [],
      holidays: [],
      extras: [],
      ledgerEvents: ba,
      payments: [],
      disputes: [],
      previousBalancePaise: 0,
      asOfDate: '2026-11-05',
    });

    // Day 1 missed (0) + Day 2 (3000) + Day 3 (3000) + Day 4 short 0.5 (1500) + Day 5 (3000) + Day 5 extra (3000) = 13500
    expect(stmtVendor.amountDuePaise).toBe(13500);
    expect(stmtHh.amountDuePaise).toBe(13500);
  });
});
