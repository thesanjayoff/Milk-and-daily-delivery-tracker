import type {
  CatalogueItem,
  ExtraOrder,
  Household,
  MonthlyStatement,
  PauseOrChange,
  Subscription,
  VendorHoliday,
} from '../types/domain';
import { addDays, listDatesInRange } from '../utils/dates';
import { computeLineAmountPaise, sumPaise } from '../utils/money';
import { expandSubscriptionRange, forecastDateQuantities, getRateInForce, type ForecastRow } from './schedule';
import type { RateEntry } from '../types/domain';

export interface HouseholdInsightSummary {
  spendByItem: Array<{
    itemId: string;
    itemNameEn: string;
    itemNameTa: string;
    amountPaise: number;
    qtyMilli: number;
  }>;
  monthlyTrend: Array<{
    month: string;
    amountPaise: number;
    missedDays: number;
  }>;
  totalYearSpendPaise: number;
  totalMissedDays: number;
  totalPausedDays: number;
}

export function computeHouseholdInsights(statements: MonthlyStatement[]): HouseholdInsightSummary {
  const byItem = new Map<string, { itemId: string; itemNameEn: string; itemNameTa: string; amountPaise: number; qtyMilli: number }>();
  const monthlyTrend: HouseholdInsightSummary['monthlyTrend'] = [];
  let totalYearSpendPaise = 0;
  let totalMissedDays = 0;
  let totalPausedDays = 0;

  const sorted = [...statements].sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));

  for (const stmt of sorted) {
    totalYearSpendPaise = sumPaise([totalYearSpendPaise, stmt.subtotalChargePaise]);
    totalMissedDays += stmt.counts.missed;
    totalPausedDays += stmt.counts.paused;
    monthlyTrend.push({
      month: stmt.month,
      amountPaise: stmt.subtotalChargePaise,
      missedDays: stmt.counts.missed,
    });

    for (const line of stmt.lines) {
      if (line.amountPaise <= 0) continue;
      const existing = byItem.get(line.itemId) ?? {
        itemId: line.itemId,
        itemNameEn: line.itemNameEn,
        itemNameTa: line.itemNameTa,
        amountPaise: 0,
        qtyMilli: 0,
      };
      existing.amountPaise = sumPaise([existing.amountPaise, line.amountPaise]);
      existing.qtyMilli += line.qtyMilli;
      byItem.set(line.itemId, existing);
    }
  }

  return {
    spendByItem: Array.from(byItem.values()).sort((a, b) => b.amountPaise - a.amountPaise),
    monthlyTrend,
    totalYearSpendPaise,
    totalMissedDays,
    totalPausedDays,
  };
}

/**
 * Estimate savings when pausing for travel over [startDate, endDate] inclusive.
 */
export function estimateTravelPauseSavings(params: {
  subscriptions: Subscription[];
  rates: RateEntry[];
  holidays: VendorHoliday[];
  startDate: string;
  endDate: string;
}): { deliveryCount: number; estimatedSavingsPaise: number } {
  const { subscriptions, rates, holidays, startDate, endDate } = params;
  let deliveryCount = 0;
  let total = 0;

  for (const sub of subscriptions) {
    const slots = expandSubscriptionRange(sub, startDate, endDate, { holidays });
    for (const slot of slots) {
      if (slot.paused) continue;
      const rate = getRateInForce(rates, slot.itemId, slot.variantId, slot.date);
      deliveryCount++;
      if (rate) {
        total = sumPaise([total, computeLineAmountPaise(slot.scheduledQtyMilli, rate.ratePaise)]);
      }
    }
  }

  return { deliveryCount, estimatedSavingsPaise: total };
}

export interface VendorInsightSummary {
  householdsServed: number;
  householdsWithApp: number;
  totalBilledPaise: number;
  totalCollectedPaise: number;
  pendingDuesPaise: number;
  collectionRatePct: number;
  peakDays: Array<{ dayOfWeek: number; labelEn: string; labelTa: string; qtyMilli: number }>;
  tomorrowForecast: ForecastRow[];
}

const DAY_LABELS = [
  { en: 'Sun', ta: 'ஞாயிறு' },
  { en: 'Mon', ta: 'திங்கள்' },
  { en: 'Tue', ta: 'செவ்வாய்' },
  { en: 'Wed', ta: 'புதன்' },
  { en: 'Thu', ta: 'வியாழன்' },
  { en: 'Fri', ta: 'வெள்ளி' },
  { en: 'Sat', ta: 'சனி' },
];

/**
 * Aggregate vendor operational metrics. Never exposes individual household scores or rankings.
 */
export function computeVendorInsights(params: {
  todayDate: string;
  households: Household[];
  statements: MonthlyStatement[];
  items: CatalogueItem[];
  subscriptions: Subscription[];
  pauses: PauseOrChange[];
  holidays: VendorHoliday[];
  extras: ExtraOrder[];
}): VendorInsightSummary {
  const { todayDate, households, statements, items, subscriptions, pauses, holidays, extras } = params;
  const activeHouseholds = households.filter((h) => h.active);
  const activeIds = new Set(activeHouseholds.map((h) => h.id));

  const totalBilledPaise = sumPaise(statements.map((s) => s.subtotalChargePaise));
  const totalCollectedPaise = sumPaise(statements.map((s) => sumPaise([s.paymentsReceivedPaise, s.advanceAppliedPaise])));
  const pendingDuesPaise = sumPaise(statements.filter((s) => s.amountDuePaise > 0).map((s) => s.amountDuePaise));
  const collectionRatePct =
    totalBilledPaise > 0 ? Math.min(100, Math.round((totalCollectedPaise * 100) / totalBilledPaise)) : 0;

  // Compute 7-day rolling load to identify peak delivery days
  const loadByDow = Array(7).fill(0) as number[];
  const weekDates = listDatesInRange(todayDate, addDays(todayDate, 6));
  for (const d of weekDates) {
    const dt = new Date(`${d}T00:00:00Z`);
    const dow = dt.getUTCDay();
    const forecast = forecastDateQuantities({
      date: d,
      items,
      subscriptions,
      pauses,
      holidays,
      extras,
      activeHouseholdIds: activeIds,
    });
    loadByDow[dow] += forecast.reduce((acc, r) => acc + r.netQtyMilli, 0);
  }

  const peakDays = loadByDow
    .map((qtyMilli, dayOfWeek) => ({
      dayOfWeek,
      labelEn: DAY_LABELS[dayOfWeek].en,
      labelTa: DAY_LABELS[dayOfWeek].ta,
      qtyMilli,
    }))
    .sort((a, b) => b.qtyMilli - a.qtyMilli);

  const tomorrowForecast = forecastDateQuantities({
    date: addDays(todayDate, 1),
    items,
    subscriptions,
    pauses,
    holidays,
    extras,
    activeHouseholdIds: activeIds,
  });

  return {
    householdsServed: activeHouseholds.length,
    householdsWithApp: activeHouseholds.filter((h) => h.hasApp).length,
    totalBilledPaise,
    totalCollectedPaise,
    pendingDuesPaise,
    collectionRatePct,
    peakDays,
    tomorrowForecast,
  };
}
