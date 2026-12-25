import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildMonthlyStatement, buildUpiDeepLink, computePrepaidBalance, isBillableStatus } from '../src/domain/billing';
import { getRateInForce } from '../src/domain/schedule';
import { appendLedgerEvent, type LedgerEvent } from '../src/modules/ledger';
import type {
  CatalogueItem,
  DeliveryEventPayload,
  ExtraOrder,
  Household,
  PauseOrChange,
  PaymentRecord,
  RateEntry,
  Subscription,
} from '../src/types/domain';
import { computeLineAmountPaise, sumPaise } from '../src/utils/money';

const items: CatalogueItem[] = [
  {
    id: 'milk',
    vendorId: 'v1',
    nameEn: 'Milk',
    nameTa: 'பால்',
    category: 'milk',
    unit: 'packet',
    active: true,
    variants: [{ id: 'toned-500', labelEn: 'Toned 500 ml', labelTa: 'டோன்ட் 500 மி.லி', unit: 'packet', defaultQtyMilli: 1000 }],
  },
];

const household: Household = {
  id: 'hh1',
  vendorId: 'v1',
  name: 'Test Home',
  streetLabel: 'Street 1',
  routeOrder: 1,
  hasApp: true,
  preferredLanguage: 'ta',
  members: [{ id: 'u1', name: 'Owner', role: 'household_owner' }],
  openingBalancePaise: 0,
  depositPaise: 50000,
  prepaidEnabled: false,
  prepaidLowThresholdPaise: 10000,
  active: true,
  createdAt: '2026-01-01T00:00:00Z',
};

describe('billing correctness (property-based)', () => {
  it('ensures exact integer-paise equality across random pauses, extras, rate changes, payments, and corrections', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1000, max: 12000 }), // initial rate paise
        fc.integer({ min: 1000, max: 12000 }), // mid-month new rate paise
        fc.integer({ min: 2, max: 28 }), // rate change day in Nov 2026
        fc.integer({ min: 500, max: 4000 }), // daily qty milli
        fc.integer({ min: -50000, max: 50000 }), // previous balance paise
        fc.array(fc.integer({ min: 1, max: 30 }), { maxLength: 6 }), // paused days
        fc.array(
          fc.record({
            day: fc.integer({ min: 1, max: 30 }),
            qtyMilli: fc.integer({ min: 500, max: 3000 }),
          }),
          { maxLength: 5 },
        ), // extras
        fc.array(fc.integer({ min: 0, max: 100000 }), { maxLength: 4 }), // payments
        fc.integer({ min: 1, max: 30 }), // corrected day
        fc.constantFrom<'missed' | 'short'>('missed', 'short'),
        (r1, r2, changeDay, qtyMilli, prevBal, pauseDays, extraSpecs, payAmounts, corrDay, corrStatus) => {
          const month = '2026-11';
          const pad = (n: number) => String(n).padStart(2, '0');
          const rates: RateEntry[] = [
            {
              id: 'r1',
              itemId: 'milk',
              variantId: 'toned-500',
              ratePaise: r1,
              effectiveFrom: '2026-01-01',
              enteredById: 'v1',
              enteredByRole: 'vendor_owner',
              createdAt: '2026-01-01T00:00:00Z',
              acknowledgedByHouseholdIds: ['hh1'],
            },
            {
              id: 'r2',
              itemId: 'milk',
              variantId: 'toned-500',
              ratePaise: r2,
              effectiveFrom: `${month}-${pad(changeDay)}`,
              enteredById: 'v1',
              enteredByRole: 'vendor_owner',
              createdAt: '2026-11-01T00:00:00Z',
              acknowledgedByHouseholdIds: [],
            },
          ];

          const sub: Subscription = {
            id: 'sub1',
            vendorId: 'v1',
            householdId: 'hh1',
            itemId: 'milk',
            variantId: 'toned-500',
            qtyMilli,
            schedule: { frequency: 'daily' },
            startDate: '2026-11-01',
            deliverySlot: '06:00-07:00',
            depositPaise: 0,
            active: true,
          };

          const pauses: PauseOrChange[] = pauseDays.map((d, idx) => ({
            id: `p_${idx}`,
            vendorId: 'v1',
            householdId: 'hh1',
            kind: 'pause',
            startDate: `${month}-${pad(d)}`,
            endDate: `${month}-${pad(d)}`,
            requestedById: 'u1',
            requestedByRole: 'household_owner',
            requestedAt: '2026-10-25T10:00:00Z',
            isLateRequest: false,
            status: 'approved',
          }));

          const extras: ExtraOrder[] = extraSpecs.map((e, idx) => ({
            id: `e_${idx}`,
            vendorId: 'v1',
            householdId: 'hh1',
            itemId: 'milk',
            variantId: 'toned-500',
            date: `${month}-${pad(e.day)}`,
            qtyMilli: e.qtyMilli,
            requestedById: 'u1',
            requestedByRole: 'household_owner',
            requestedAt: '2026-11-01T08:00:00Z',
            isLateRequest: false,
            status: 'approved',
          }));

          const payments: PaymentRecord[] = payAmounts.map((amt, idx) => ({
            id: `pay_${idx}`,
            vendorId: 'v1',
            householdId: 'hh1',
            date: `${month}-15`,
            amountPaise: amt,
            mode: 'upi',
            recordedById: 'v1',
            recordedByRole: 'vendor_owner',
            recordedAt: '2026-11-15T10:00:00Z',
            vendorConfirmed: true,
          }));

          const corrDate = `${month}-${pad(corrDay)}`;
          let log: LedgerEvent<DeliveryEventPayload>[] = appendLedgerEvent([], {
            id: 'evt_orig',
            streamId: 'hh1',
            deviceId: 'dev_v',
            type: 'delivery',
            actorId: 'v1',
            actorRole: 'vendor_owner',
            effectiveDate: corrDate,
            recordedAt: '2026-11-30T06:00:00Z',
            payload: {
              householdId: 'hh1',
              vendorId: 'v1',
              subscriptionId: 'sub1',
              itemId: 'milk',
              variantId: 'toned-500',
              serviceDate: corrDate,
              status: 'delivered',
              scheduledQtyMilli: qtyMilli,
              actualQtyMilli: qtyMilli,
            },
          });

          log = appendLedgerEvent(log, {
            id: 'evt_corr',
            streamId: 'hh1',
            deviceId: 'dev_v',
            type: 'correction',
            actorId: 'v1',
            actorRole: 'vendor_owner',
            effectiveDate: corrDate,
            recordedAt: '2026-11-30T08:00:00Z',
            supersedesId: 'evt_orig',
            reason: 'Verified household flag',
            payload: {
              householdId: 'hh1',
              vendorId: 'v1',
              subscriptionId: 'sub1',
              itemId: 'milk',
              variantId: 'toned-500',
              serviceDate: corrDate,
              status: corrStatus,
              scheduledQtyMilli: qtyMilli,
              actualQtyMilli: corrStatus === 'missed' ? 0 : Math.floor(qtyMilli / 2),
            },
          });

          const stmt = buildMonthlyStatement({
            vendorId: 'v1',
            household,
            month,
            items,
            rates,
            subscriptions: [sub],
            pauses,
            holidays: [],
            extras,
            ledgerEvents: log,
            payments,
            disputes: [],
            previousBalancePaise: prevBal,
          });

          // 1) All monetary totals are exact safe integers
          expect(Number.isSafeInteger(stmt.deliveryTotalPaise)).toBe(true);
          expect(Number.isSafeInteger(stmt.extrasTotalPaise)).toBe(true);
          expect(Number.isSafeInteger(stmt.subtotalChargePaise)).toBe(true);
          expect(Number.isSafeInteger(stmt.amountDuePaise)).toBe(true);

          // 2) Every line equals exact rate-in-force calculation
          for (const line of stmt.lines) {
            const expectedRate = getRateInForce(rates, line.itemId, line.variantId === 'Toned 500 ml' ? 'toned-500' : line.itemId, line.serviceDate) ?? getRateInForce(rates, line.itemId, 'toned-500', line.serviceDate)!;
            expect(line.ratePaise).toBe(expectedRate.ratePaise);
            const expectedLineAmt = isBillableStatus(line.status) ? computeLineAmountPaise(line.qtyMilli, expectedRate.ratePaise) : 0;
            expect(line.amountPaise).toBe(expectedLineAmt);
          }

          // 3) Sum of lines equals subtotal charge AND rate bands sum equals subtotal charge
          const lineSum = sumPaise(stmt.lines.map((l) => l.amountPaise));
          const bandSum = sumPaise(stmt.rateBands.map((b) => b.subtotalPaise));
          expect(stmt.subtotalChargePaise).toBe(lineSum);
          expect(bandSum).toBe(lineSum);

          // 4) Due equation holds exactly with zero rounding drift
          const paySum = sumPaise(payAmounts);
          expect(stmt.amountDuePaise).toBe(prevBal + lineSum - paySum);

          // 5) Rate change detected accurately when changeDay > 1
          expect(stmt.hasRateChange).toBe(true);
          expect(stmt.rateChangeDates).toEqual([`${month}-${pad(changeDay)}`]);
        },
      ),
      { numRuns: 150 },
    );
  });

  it('computes prepaid card balance, low balance warning, and refund correctly', () => {
    const prepaidHh: Household = { ...household, prepaidEnabled: true, prepaidLowThresholdPaise: 20000 };
    const payments: PaymentRecord[] = [
      {
        id: 'adv1',
        vendorId: 'v1',
        householdId: 'hh1',
        date: '2026-11-01',
        amountPaise: 100000,
        mode: 'upi',
        isAdvanceTopUp: true,
        recordedById: 'v1',
        recordedByRole: 'vendor_owner',
        recordedAt: '2026-11-01T06:00:00Z',
        vendorConfirmed: true,
      },
      {
        id: 'ref1',
        vendorId: 'v1',
        householdId: 'hh1',
        date: '2026-11-20',
        amountPaise: 10000,
        mode: 'refund',
        recordedById: 'v1',
        recordedByRole: 'vendor_owner',
        recordedAt: '2026-11-20T06:00:00Z',
        vendorConfirmed: true,
      },
    ];
    const summary = computePrepaidBalance({
      household: prepaidHh,
      payments,
      totalChargedPaise: 75000,
      avgDailyChargePaise: 3200,
    });
    expect(summary.currentBalancePaise).toBe(15000);
    expect(summary.isLowBalance).toBe(true);
    expect(summary.estimatedDaysLeft).toBe(4);
  });

  it('formats standard UPI deep link and rejects invalid UPI IDs', () => {
    const url = buildUpiDeepLink({
      upiId: 'murugan.milk@okaxis',
      payeeName: 'Murugan Dairy (Demo)',
      amountPaise: 96050,
      note: 'Pal Kanakku Nov 2026',
    });
    expect(url).toContain('upi://pay?');
    expect(url).toContain('pa=murugan.milk%40okaxis');
    expect(url).toContain('am=960.50');
    expect(url).toContain('cu=INR');
    expect(() => buildUpiDeepLink({ upiId: 'not-a-upi', payeeName: 'Test' })).toThrow();
  });
});
