import type {
  CatalogueItem,
  DeliveryEventPayload,
  DeliveryStatus,
  DisputeFlag,
  ExtraOrder,
  Household,
  MonthlyStatement,
  PauseOrChange,
  PaymentRecord,
  RateBandSummary,
  RateEntry,
  StatementLineItem,
  StatementStatus,
  Subscription,
  VendorHoliday,
} from '../types/domain';
import { computeCanonicalDigest, type LedgerEvent } from '../modules/ledger';
import { listDatesInMonth } from '../utils/dates';
import { assertIntegerPaise, computeLineAmountPaise, formatPaisePlainNumber, sumPaise } from '../utils/money';
import { isValidUpiId } from '../utils/sanitize';
import { expandSubscriptionRange, getItemAndVariant, getRateInForce } from './schedule';

export interface BuildStatementInput {
  vendorId: string;
  household: Household;
  month: string; // YYYY-MM
  items: CatalogueItem[];
  rates: RateEntry[];
  subscriptions: Subscription[];
  pauses: PauseOrChange[];
  holidays: VendorHoliday[];
  extras: ExtraOrder[];
  ledgerEvents: ReadonlyArray<LedgerEvent<DeliveryEventPayload>>;
  payments: PaymentRecord[];
  disputes: DisputeFlag[];
  previousBalancePaise: number;
  status?: StatementStatus;
  /** Default rule: if no explicit delivery event exists for a scheduled past/today slot, treat as delivered as scheduled (principle 1). */
  assumeDeliveredByDefault?: boolean;
  /** Optional cutoff date YYYY-MM-DD (defaults to end of month). Scheduled dates strictly after this date are not billed yet. */
  asOfDate?: string;
}

export function isBillableStatus(status: DeliveryStatus): boolean {
  return status === 'delivered' || status === 'short' || status === 'extra' || status === 'disputed';
}

function getLatestDeliveryEvent(
  events: ReadonlyArray<LedgerEvent<DeliveryEventPayload>>,
  householdId: string,
  serviceDate: string,
  itemId: string,
  variantId: string,
  subscriptionId?: string,
): { event?: LedgerEvent<DeliveryEventPayload>; corrected: boolean; originalQtyMilli?: number } {
  const matching = events
    .filter((e) => {
      if (e.type !== 'delivery' && e.type !== 'correction') return false;
      const p = e.payload;
      if (p.householdId !== householdId) return false;
      if (p.serviceDate !== serviceDate) return false;
      if (p.itemId !== itemId || p.variantId !== variantId) return false;
      if (subscriptionId !== undefined) {
        // Standalone extras (no subscriptionId and status 'extra') must be billed separately,
        // never overriding the scheduled delivery for the same day.
        if (!p.subscriptionId && p.status === 'extra') return false;
        if (p.subscriptionId && p.subscriptionId !== subscriptionId) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.hlc !== b.hlc) return a.hlc < b.hlc ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  if (matching.length === 0) return { event: undefined, corrected: false };
  const latest = matching[matching.length - 1];
  const corrected = matching.length > 1 || latest.type === 'correction' || Boolean(latest.supersedesId);
  return {
    event: latest,
    corrected,
    originalQtyMilli: matching[0].payload.actualQtyMilli,
  };
}

/**
 * Compute a monthly statement purely from schedules, pauses, extras, append-only delivery/correction events,
 * and dated rates in force. All monetary amounts are exact safe integers in paise.
 */
export function buildMonthlyStatement(input: BuildStatementInput): MonthlyStatement {
  const {
    vendorId,
    household,
    month,
    items,
    rates,
    subscriptions,
    pauses,
    holidays,
    extras,
    ledgerEvents,
    payments,
    disputes,
    previousBalancePaise,
    status = 'draft',
    assumeDeliveredByDefault = true,
    asOfDate,
  } = input;

  assertIntegerPaise(previousBalancePaise, 'previousBalancePaise');

  const monthDates = listDatesInMonth(month);
  const startOfMonth = monthDates[0];
  const endOfMonth = monthDates[monthDates.length - 1];
  const effectiveEnd = asOfDate && asOfDate < endOfMonth ? asOfDate : endOfMonth;

  const hhSubs = subscriptions.filter((s) => s.vendorId === vendorId && s.householdId === household.id && s.active);
  const hhDisputes = disputes.filter((d) => d.vendorId === vendorId && d.householdId === household.id && d.month === month);

  const lines: StatementLineItem[] = [];
  const consumedEventIds = new Set<string>();
  const rateChangeDatesSet = new Set<string>();

  const counts = {
    delivered: 0,
    missed: 0,
    paused: 0,
    short: 0,
    extras: 0,
    disputed: 0,
    corrected: 0,
  };

  let deliveryTotalPaise = 0;
  let extrasTotalPaise = 0;
  let correctionsDeltaPaise = 0;

  // Track rate changes inside month for all items subscribed or ordered
  const seenItemVariants = new Set<string>();

  // 1) Expand scheduled slots for this household
  for (const sub of hhSubs) {
    seenItemVariants.add(`${sub.itemId}::${sub.variantId}`);
    const slots = expandSubscriptionRange(sub, startOfMonth, effectiveEnd, { pauses, holidays });

    for (const slot of slots) {
      const { item, variant } = getItemAndVariant(items, slot.itemId, slot.variantId);
      const rateEntry = getRateInForce(rates, slot.itemId, slot.variantId, slot.date);
      const latest = getLatestDeliveryEvent(ledgerEvents, household.id, slot.date, slot.itemId, slot.variantId, sub.id);
      if (latest.event) consumedEventIds.add(latest.event.id);

      const disputeOnDay = hhDisputes.find(
        (d) =>
          d.serviceDate === slot.date &&
          d.itemId === slot.itemId &&
          d.variantId === slot.variantId &&
          d.status === 'open',
      );

      let lineStatus: DeliveryStatus;
      let actualQtyMilli: number;
      let note: string | undefined;

      if (latest.event) {
        lineStatus = latest.event.payload.status;
        actualQtyMilli = latest.event.payload.actualQtyMilli;
        note = latest.event.payload.note ?? latest.event.reason;
      } else if (slot.paused) {
        lineStatus = 'paused';
        actualQtyMilli = 0;
        note = slot.pauseReason;
      } else if (assumeDeliveredByDefault) {
        lineStatus = 'delivered';
        actualQtyMilli = slot.scheduledQtyMilli;
      } else {
        lineStatus = 'scheduled';
        actualQtyMilli = 0;
      }

      if (disputeOnDay && lineStatus !== 'disputed') {
        counts.disputed++;
      }

      const ratePaise = latest.event?.payload.overrideRatePaise ?? rateEntry?.ratePaise ?? 0;
      const rateId = rateEntry?.id ?? 'unrated';
      const billableQty = isBillableStatus(lineStatus) ? actualQtyMilli : 0;
      const amountPaise = computeLineAmountPaise(billableQty, ratePaise);

      if (latest.corrected && latest.originalQtyMilli !== undefined && rateEntry) {
        const origAmount = computeLineAmountPaise(latest.originalQtyMilli, ratePaise);
        correctionsDeltaPaise = sumPaise([correctionsDeltaPaise, amountPaise - origAmount]);
        counts.corrected++;
      }

      if (lineStatus === 'delivered') counts.delivered++;
      else if (lineStatus === 'missed' || lineStatus === 'quality_issue') counts.missed++;
      else if (lineStatus === 'paused') counts.paused++;
      else if (lineStatus === 'short') counts.short++;
      else if (lineStatus === 'extra') counts.extras++;
      else if (lineStatus === 'disputed' && !disputeOnDay) counts.disputed++;

      deliveryTotalPaise = sumPaise([deliveryTotalPaise, amountPaise]);

      lines.push({
        serviceDate: slot.date,
        itemId: slot.itemId,
        itemNameEn: item?.nameEn ?? slot.itemId,
        itemNameTa: item?.nameTa ?? slot.itemId,
        variantLabelEn: variant?.labelEn ?? slot.variantId,
        variantLabelTa: variant?.labelTa ?? slot.variantId,
        unit: variant?.unit ?? item?.unit ?? 'piece',
        status: lineStatus,
        qtyMilli: billableQty,
        ratePaise,
        amountPaise,
        rateId,
        isExtra: false,
        isCorrected: latest.corrected,
        isDisputed: Boolean(disputeOnDay) || lineStatus === 'disputed',
        note,
      });
    }
  }

  // 2) Add approved extras within effective month window
  const hhExtras = extras.filter(
    (e) =>
      e.vendorId === vendorId &&
      e.householdId === household.id &&
      e.status === 'approved' &&
      e.date >= startOfMonth &&
      e.date <= effectiveEnd,
  );

  for (const extra of hhExtras) {
    seenItemVariants.add(`${extra.itemId}::${extra.variantId}`);
    const { item, variant } = getItemAndVariant(items, extra.itemId, extra.variantId);
    const rateEntry = getRateInForce(rates, extra.itemId, extra.variantId, extra.date);
    const ratePaise = extra.overrideRatePaise ?? rateEntry?.ratePaise ?? 0;
    const amountPaise = computeLineAmountPaise(extra.qtyMilli, ratePaise);

    counts.extras++;
    extrasTotalPaise = sumPaise([extrasTotalPaise, amountPaise]);

    lines.push({
      serviceDate: extra.date,
      itemId: extra.itemId,
      itemNameEn: item?.nameEn ?? extra.itemId,
      itemNameTa: item?.nameTa ?? extra.itemId,
      variantLabelEn: variant?.labelEn ?? extra.variantId,
      variantLabelTa: variant?.labelTa ?? extra.variantId,
      unit: variant?.unit ?? item?.unit ?? 'piece',
      status: 'extra',
      qtyMilli: extra.qtyMilli,
      ratePaise,
      amountPaise,
      rateId: rateEntry?.id ?? 'custom',
      isExtra: true,
      isCorrected: false,
      isDisputed: false,
      note: extra.note,
    });
  }

  // 3) Include any standalone delivery/extra ledger events not attached to a scheduled slot
  const standaloneGroups = new Map<string, LedgerEvent<DeliveryEventPayload>[]>();
  for (const evt of ledgerEvents) {
    if (evt.type !== 'delivery' && evt.type !== 'correction') continue;
    const p = evt.payload;
    if (p.vendorId !== vendorId || p.householdId !== household.id) continue;
    if (p.serviceDate < startOfMonth || p.serviceDate > effectiveEnd) continue;
    if (p.subscriptionId) continue;
    if (consumedEventIds.has(evt.id)) continue;
    const key = `${p.serviceDate}::${p.itemId}::${p.variantId}::${evt.supersedesId ?? evt.id}`;
    const list = standaloneGroups.get(key) ?? [];
    list.push(evt);
    standaloneGroups.set(key, list);
  }

  // Also collapse correction chains referencing the same base standalone event
  const rootGroups = new Map<string, LedgerEvent<DeliveryEventPayload>[]>();
  for (const evt of ledgerEvents) {
    if (evt.type !== 'delivery' && evt.type !== 'correction') continue;
    const p = evt.payload;
    if (p.vendorId !== vendorId || p.householdId !== household.id) continue;
    if (p.serviceDate < startOfMonth || p.serviceDate > effectiveEnd) continue;
    if (p.subscriptionId || consumedEventIds.has(evt.id)) continue;
    const groupKey = `${p.serviceDate}::${p.itemId}::${p.variantId}`;
    const list = rootGroups.get(groupKey) ?? [];
    list.push(evt);
    rootGroups.set(groupKey, list);
  }

  for (const [, evts] of rootGroups.entries()) {
    evts.sort((a, b) => (a.hlc < b.hlc ? -1 : a.hlc > b.hlc ? 1 : a.id.localeCompare(b.id)));
    const latest = evts[evts.length - 1];
    const p = latest.payload;
    seenItemVariants.add(`${p.itemId}::${p.variantId}`);
    const { item, variant } = getItemAndVariant(items, p.itemId, p.variantId);
    const rateEntry = getRateInForce(rates, p.itemId, p.variantId, p.serviceDate);
    const ratePaise = p.overrideRatePaise ?? rateEntry?.ratePaise ?? 0;
    const billableQty = isBillableStatus(p.status) ? p.actualQtyMilli : 0;
    const amountPaise = computeLineAmountPaise(billableQty, ratePaise);
    const isCorrected = evts.length > 1 || latest.type === 'correction';

    if (p.status === 'extra') {
      counts.extras++;
      extrasTotalPaise = sumPaise([extrasTotalPaise, amountPaise]);
    } else if (isBillableStatus(p.status)) {
      if (p.status === 'delivered') counts.delivered++;
      else if (p.status === 'short') counts.short++;
      deliveryTotalPaise = sumPaise([deliveryTotalPaise, amountPaise]);
    } else if (p.status === 'missed' || p.status === 'quality_issue') {
      counts.missed++;
    }
    if (isCorrected) counts.corrected++;

    lines.push({
      serviceDate: p.serviceDate,
      itemId: p.itemId,
      itemNameEn: item?.nameEn ?? p.itemId,
      itemNameTa: item?.nameTa ?? p.itemId,
      variantLabelEn: variant?.labelEn ?? p.variantId,
      variantLabelTa: variant?.labelTa ?? p.variantId,
      unit: variant?.unit ?? item?.unit ?? 'piece',
      status: p.status,
      qtyMilli: billableQty,
      ratePaise,
      amountPaise,
      rateId: rateEntry?.id ?? 'custom',
      isExtra: p.status === 'extra',
      isCorrected,
      isDisputed: p.status === 'disputed',
      note: p.note ?? latest.reason,
    });
  }

  // Sort lines chronologically, then by item name
  lines.sort((a, b) => {
    if (a.serviceDate !== b.serviceDate) return a.serviceDate < b.serviceDate ? -1 : 1;
    return a.itemNameEn.localeCompare(b.itemNameEn);
  });

  // 4) Build rate-band breakdown (splits clearly across mid-month rate changes!)
  const bandMap = new Map<string, RateBandSummary>();
  for (const key of seenItemVariants) {
    const [itemId, variantId] = key.split('::');
    const inMonthChanges = rates.filter(
      (r) => r.itemId === itemId && r.variantId === variantId && r.effectiveFrom > startOfMonth && r.effectiveFrom <= endOfMonth,
    );
    for (const ch of inMonthChanges) rateChangeDatesSet.add(ch.effectiveFrom);
  }

  for (const line of lines) {
    if (!isBillableStatus(line.status) || line.qtyMilli <= 0) continue;
    const bandKey = `${line.itemId}::${line.rateId}::${line.ratePaise}`;
    let band = bandMap.get(bandKey);
    if (!band) {
      band = {
        itemId: line.itemId,
        variantId: line.variantLabelEn,
        itemNameEn: line.itemNameEn,
        itemNameTa: line.itemNameTa,
        variantLabelEn: line.variantLabelEn,
        variantLabelTa: line.variantLabelTa,
        fromDate: line.serviceDate,
        toDate: line.serviceDate,
        ratePaise: line.ratePaise,
        deliveredDays: 0,
        totalQtyMilli: 0,
        subtotalPaise: 0,
      };
      bandMap.set(bandKey, band);
    }
    if (line.serviceDate < band.fromDate) band.fromDate = line.serviceDate;
    if (line.serviceDate > band.toDate) band.toDate = line.serviceDate;
    band.deliveredDays += 1;
    band.totalQtyMilli += line.qtyMilli;
    band.subtotalPaise = sumPaise([band.subtotalPaise, line.amountPaise]);
  }

  const rateBands = Array.from(bandMap.values()).sort((a, b) => {
    if (a.itemNameEn !== b.itemNameEn) return a.itemNameEn.localeCompare(b.itemNameEn);
    return a.fromDate < b.fromDate ? -1 : 1;
  });

  // 5) Payments & advances recorded in this month (note: refunds subtract from advance, deposits tracked separately)
  const hhPayments = payments.filter(
    (p) =>
      p.vendorId === vendorId &&
      p.householdId === household.id &&
      p.date >= startOfMonth &&
      p.date <= endOfMonth &&
      !p.isDeposit,
  );

  const paymentsReceivedPaise = sumPaise(
    hhPayments
      .filter((p) => p.mode !== 'advance_adjust' && p.mode !== 'refund' && !p.isAdvanceTopUp)
      .map((p) => p.amountPaise),
  );

  const advanceAppliedPaise = sumPaise(
    hhPayments
      .filter((p) => p.mode === 'advance_adjust' || p.isAdvanceTopUp)
      .map((p) => p.amountPaise),
  );

  const refundsPaise = sumPaise(
    hhPayments
      .filter((p) => p.mode === 'refund')
      .map((p) => p.amountPaise),
  );

  const subtotalChargePaise = sumPaise([deliveryTotalPaise, extrasTotalPaise]);
  const amountDuePaise = sumPaise([
    previousBalancePaise,
    subtotalChargePaise,
    -paymentsReceivedPaise,
    -advanceAppliedPaise,
    refundsPaise,
  ]);

  const rateChangeDates = Array.from(rateChangeDatesSet).sort();

  const snapshotMaterial = JSON.stringify({
    vendorId,
    householdId: household.id,
    month,
    previousBalancePaise,
    deliveryTotalPaise,
    extrasTotalPaise,
    paymentsReceivedPaise,
    advanceAppliedPaise,
    amountDuePaise,
    lineCount: lines.length,
  });

  return {
    id: `stmt_${vendorId}_${household.id}_${month}`,
    vendorId,
    householdId: household.id,
    month,
    status,
    generatedAt: new Date().toISOString(),
    previousBalancePaise,
    deliveryTotalPaise,
    extrasTotalPaise,
    correctionsDeltaPaise,
    subtotalChargePaise,
    paymentsReceivedPaise,
    advanceAppliedPaise,
    depositHeldPaise: household.depositPaise,
    amountDuePaise,
    counts,
    rateBands,
    lines,
    hasRateChange: rateChangeDates.length > 0,
    rateChangeDates,
    snapshotHash: computeCanonicalDigest(snapshotMaterial),
  };
}

/**
 * Prepaid card / advance balance summary for a household.
 */
export interface PrepaidSummary {
  totalTopUpsPaise: number;
  totalConsumedPaise: number;
  totalRefundsPaise: number;
  currentBalancePaise: number;
  isLowBalance: boolean;
  estimatedDaysLeft: number | null;
}

export function computePrepaidBalance(params: {
  household: Household;
  payments: PaymentRecord[];
  totalChargedPaise: number;
  avgDailyChargePaise: number;
}): PrepaidSummary {
  const { household, payments, totalChargedPaise, avgDailyChargePaise } = params;
  const hhPays = payments.filter((p) => p.householdId === household.id && p.vendorId === household.vendorId);

  const totalTopUpsPaise = sumPaise(
    hhPays.filter((p) => p.isAdvanceTopUp && p.mode !== 'refund').map((p) => p.amountPaise),
  );
  const totalRefundsPaise = sumPaise(
    hhPays.filter((p) => p.mode === 'refund').map((p) => p.amountPaise),
  );
  const currentBalancePaise = sumPaise([totalTopUpsPaise, -totalChargedPaise, -totalRefundsPaise]);
  const isLowBalance = household.prepaidEnabled && currentBalancePaise <= household.prepaidLowThresholdPaise;
  const estimatedDaysLeft =
    avgDailyChargePaise > 0 && currentBalancePaise > 0
      ? Math.floor(currentBalancePaise / avgDailyChargePaise)
      : avgDailyChargePaise > 0
        ? 0
        : null;

  return {
    totalTopUpsPaise,
    totalConsumedPaise: totalChargedPaise,
    totalRefundsPaise,
    currentBalancePaise,
    isLowBalance,
    estimatedDaysLeft,
  };
}

/**
 * Build a standard NPCI UPI deep link for QR display ONLY.
 * The app never processes payments or claims reconciliation.
 */
export function buildUpiDeepLink(params: {
  upiId: string;
  payeeName: string;
  amountPaise?: number;
  note?: string;
}): string {
  const upiId = params.upiId.trim();
  if (!isValidUpiId(upiId)) {
    throw new Error(`Invalid UPI ID format: ${upiId}`);
  }
  const query = new URLSearchParams();
  query.set('pa', upiId);
  query.set('pn', params.payeeName.trim().slice(0, 60));
  if (params.amountPaise && params.amountPaise > 0) {
    query.set('am', formatPaisePlainNumber(params.amountPaise));
  }
  query.set('cu', 'INR');
  if (params.note) {
    query.set('tn', params.note.trim().slice(0, 80));
  }
  return `upi://pay?${query.toString()}`;
}

export interface CollectionBucketRow {
  householdId: string;
  householdName: string;
  duePaise: number;
  bucket: 'paid' | '0_15' | '16_30' | '31_60' | '60_plus';
  ageDays: number;
}

export function classifyAgeingBucket(duePaise: number, ageDays: number): CollectionBucketRow['bucket'] {
  if (duePaise <= 0) return 'paid';
  if (ageDays <= 15) return '0_15';
  if (ageDays <= 30) return '16_30';
  if (ageDays <= 60) return '31_60';
  return '60_plus';
}
