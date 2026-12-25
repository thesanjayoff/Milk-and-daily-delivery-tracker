import type {
  CatalogueItem,
  ExtraOrder,
  ItemVariant,
  PauseOrChange,
  RateEntry,
  Subscription,
  VendorHoliday,
} from '../types/domain';
import { diffDays, getDayOfMonth, getDayOfWeek, isDateInRange, listDatesInRange } from '../utils/dates';

export interface ExpandedScheduleSlot {
  date: string; // YYYY-MM-DD
  subscriptionId: string;
  vendorId: string;
  householdId: string;
  itemId: string;
  variantId: string;
  scheduledQtyMilli: number;
  baseQtyMilli: number;
  deliverySlot: string;
  paused: boolean;
  pauseSource?: 'household' | 'vendor_holiday' | 'qty_change';
  pauseReason?: string;
  specialNotes?: string;
  isLateOverridePending?: boolean;
}

/**
 * Determine if a single subscription's recurrence rule matches a given ISO date.
 */
export function doesSubscriptionMatchDate(sub: Subscription, date: string): boolean {
  if (!sub.active) return false;
  if (!isDateInRange(date, sub.startDate, sub.endDate)) return false;

  const { frequency, daysOfWeek, dayOfMonth, anchorDate } = sub.schedule;
  switch (frequency) {
    case 'daily':
      return true;
    case 'weekdays': {
      const dow = getDayOfWeek(date);
      return dow >= 1 && dow <= 5;
    }
    case 'alternate_days': {
      const anchor = anchorDate ?? sub.startDate;
      const delta = diffDays(anchor, date);
      return delta >= 0 && delta % 2 === 0;
    }
    case 'weekly': {
      if (!daysOfWeek || daysOfWeek.length === 0) return false;
      return daysOfWeek.includes(getDayOfWeek(date));
    }
    case 'monthly': {
      const targetDay = dayOfMonth ?? Number(sub.startDate.slice(8, 10));
      return getDayOfMonth(date) === targetDay;
    }
    case 'on_request':
      return false;
    default:
      return false;
  }
}

export function findVendorHolidayOnDate(holidays: VendorHoliday[], date: string): VendorHoliday | undefined {
  return holidays.find((h) => isDateInRange(date, h.date, h.endDate ?? h.date));
}

export function findPauseOrChangeOnDate(
  pauses: PauseOrChange[],
  householdId: string,
  subscriptionId: string,
  date: string,
): PauseOrChange | undefined {
  // Latest approved pause/change matching this household, date, and optional subscription wins.
  const matching = pauses
    .filter(
      (p) =>
        p.status === 'approved' &&
        p.householdId === householdId &&
        (!p.subscriptionId || p.subscriptionId === subscriptionId) &&
        isDateInRange(date, p.startDate, p.endDate),
    )
    .sort((a, b) => (a.requestedAt < b.requestedAt ? 1 : a.requestedAt > b.requestedAt ? -1 : 0));

  return matching[0];
}

/**
 * Expand a single subscription over an inclusive date range [startDate, endDate],
 * applying vendor holidays and approved household pauses/quantity changes.
 */
export function expandSubscriptionRange(
  sub: Subscription,
  startDate: string,
  endDate: string,
  options?: {
    pauses?: PauseOrChange[];
    holidays?: VendorHoliday[];
  },
): ExpandedScheduleSlot[] {
  const pauses = options?.pauses ?? [];
  const holidays = options?.holidays ?? [];
  const dates = listDatesInRange(startDate, endDate);
  const slots: ExpandedScheduleSlot[] = [];

  for (const date of dates) {
    if (!doesSubscriptionMatchDate(sub, date)) continue;

    const holiday = findVendorHolidayOnDate(holidays, date);
    if (holiday && holiday.kind !== 'route_change') {
      slots.push({
        date,
        subscriptionId: sub.id,
        vendorId: sub.vendorId,
        householdId: sub.householdId,
        itemId: sub.itemId,
        variantId: sub.variantId,
        scheduledQtyMilli: 0,
        baseQtyMilli: sub.qtyMilli,
        deliverySlot: sub.deliverySlot,
        paused: true,
        pauseSource: 'vendor_holiday',
        pauseReason: holiday.reasonEn,
        specialNotes: sub.specialNotes,
      });
      continue;
    }

    const change = findPauseOrChangeOnDate(pauses, sub.householdId, sub.id, date);
    if (change?.kind === 'pause') {
      slots.push({
        date,
        subscriptionId: sub.id,
        vendorId: sub.vendorId,
        householdId: sub.householdId,
        itemId: sub.itemId,
        variantId: sub.variantId,
        scheduledQtyMilli: 0,
        baseQtyMilli: sub.qtyMilli,
        deliverySlot: sub.deliverySlot,
        paused: true,
        pauseSource: 'household',
        pauseReason: change.reason,
        specialNotes: sub.specialNotes,
      });
      continue;
    }

    if (change?.kind === 'qty_change' && typeof change.overrideQtyMilli === 'number') {
      const paused = change.overrideQtyMilli <= 0;
      slots.push({
        date,
        subscriptionId: sub.id,
        vendorId: sub.vendorId,
        householdId: sub.householdId,
        itemId: sub.itemId,
        variantId: sub.variantId,
        scheduledQtyMilli: Math.max(0, change.overrideQtyMilli),
        baseQtyMilli: sub.qtyMilli,
        deliverySlot: sub.deliverySlot,
        paused,
        pauseSource: 'qty_change',
        pauseReason: change.reason,
        specialNotes: sub.specialNotes,
      });
      continue;
    }

    slots.push({
      date,
      subscriptionId: sub.id,
      vendorId: sub.vendorId,
      householdId: sub.householdId,
      itemId: sub.itemId,
      variantId: sub.variantId,
      scheduledQtyMilli: sub.qtyMilli,
      baseQtyMilli: sub.qtyMilli,
      deliverySlot: sub.deliverySlot,
      paused: false,
      specialNotes: sub.specialNotes,
    });
  }

  return slots;
}

/**
 * Look up the dated rate in force on `serviceDate` for `(itemId, variantId)`.
 * Never guesses or falls back to a fabricated price; returns undefined if no rate exists on or before that date.
 */
export function getRateInForce(
  rates: RateEntry[],
  itemId: string,
  variantId: string,
  serviceDate: string,
): RateEntry | undefined {
  const candidates = rates
    .filter(
      (r) =>
        r.itemId === itemId &&
        r.variantId === variantId &&
        r.effectiveFrom <= serviceDate,
    )
    .sort((a, b) => {
      if (a.effectiveFrom !== b.effectiveFrom) {
        return a.effectiveFrom < b.effectiveFrom ? 1 : -1;
      }
      return a.createdAt < b.createdAt ? 1 : -1;
    });

  return candidates[0];
}

/**
 * Return all rate changes effective inside `[startDate, endDate]` for an item/variant.
 */
export function getRateChangesInRange(
  rates: RateEntry[],
  itemId: string,
  variantId: string,
  startDate: string,
  endDate: string,
): RateEntry[] {
  return rates
    .filter(
      (r) =>
        r.itemId === itemId &&
        r.variantId === variantId &&
        r.effectiveFrom > startDate &&
        r.effectiveFrom <= endDate,
    )
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
}

export function getItemAndVariant(
  items: CatalogueItem[],
  itemId: string,
  variantId: string,
): { item?: CatalogueItem; variant?: ItemVariant } {
  const item = items.find((i) => i.id === itemId);
  const variant = item?.variants.find((v) => v.id === variantId);
  return { item, variant };
}

/**
 * Forecast tomorrow's (or any target date's) total quantities per item+variant across all households.
 */
export interface ForecastRow {
  itemId: string;
  variantId: string;
  itemNameEn: string;
  itemNameTa: string;
  variantLabelEn: string;
  variantLabelTa: string;
  unit: string;
  scheduledQtyMilli: number;
  pausedQtyMilli: number;
  extraQtyMilli: number;
  netQtyMilli: number;
  householdCount: number;
}

export function forecastDateQuantities(params: {
  date: string;
  items: CatalogueItem[];
  subscriptions: Subscription[];
  pauses: PauseOrChange[];
  holidays: VendorHoliday[];
  extras: ExtraOrder[];
  activeHouseholdIds: Set<string>;
}): ForecastRow[] {
  const { date, items, subscriptions, pauses, holidays, extras, activeHouseholdIds } = params;
  const map = new Map<string, ForecastRow & { hhSet: Set<string> }>();

  const ensureRow = (itemId: string, variantId: string) => {
    const key = `${itemId}::${variantId}`;
    let row = map.get(key);
    if (!row) {
      const { item, variant } = getItemAndVariant(items, itemId, variantId);
      row = {
        itemId,
        variantId,
        itemNameEn: item?.nameEn ?? itemId,
        itemNameTa: item?.nameTa ?? itemId,
        variantLabelEn: variant?.labelEn ?? variantId,
        variantLabelTa: variant?.labelTa ?? variantId,
        unit: variant?.unit ?? item?.unit ?? 'unit',
        scheduledQtyMilli: 0,
        pausedQtyMilli: 0,
        extraQtyMilli: 0,
        netQtyMilli: 0,
        householdCount: 0,
        hhSet: new Set<string>(),
      };
      map.set(key, row);
    }
    return row;
  };

  for (const sub of subscriptions) {
    if (!activeHouseholdIds.has(sub.householdId)) continue;
    const expanded = expandSubscriptionRange(sub, date, date, { pauses, holidays });
    for (const slot of expanded) {
      const row = ensureRow(slot.itemId, slot.variantId);
      row.scheduledQtyMilli += slot.baseQtyMilli;
      if (slot.paused) {
        row.pausedQtyMilli += slot.baseQtyMilli;
      } else {
        row.netQtyMilli += slot.scheduledQtyMilli;
        if (slot.scheduledQtyMilli < slot.baseQtyMilli) {
          row.pausedQtyMilli += slot.baseQtyMilli - slot.scheduledQtyMilli;
        }
        row.hhSet.add(slot.householdId);
      }
    }
  }

  for (const extra of extras) {
    if (extra.status !== 'approved' || extra.date !== date) continue;
    if (!activeHouseholdIds.has(extra.householdId)) continue;
    const row = ensureRow(extra.itemId, extra.variantId);
    row.extraQtyMilli += extra.qtyMilli;
    row.netQtyMilli += extra.qtyMilli;
    row.hhSet.add(extra.householdId);
  }

  return Array.from(map.values())
    .map(({ hhSet, ...rest }) => ({ ...rest, householdCount: hhSet.size }))
    .sort((a, b) => a.itemNameEn.localeCompare(b.itemNameEn));
}
