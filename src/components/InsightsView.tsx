import { useMemo, useState } from 'react';
import { BarChart3, PlaneTakeoff, PackageCheck, ShieldCheck } from 'lucide-react';
import type { AppStateData } from '../data/demo';
import { buildMonthlyStatement } from '../domain/billing';
import {
  computeHouseholdInsights,
  computeVendorInsights,
  estimateTravelPauseSavings,
} from '../domain/insights';
import { getTranslations } from '../i18n';
import type { LocaleCode } from '../types/domain';
import { addDays, currentYearMonth, formatMonthLabel, shiftYearMonth, todayIsoDate } from '../utils/dates';
import { formatPaise, formatQtyMilli } from '../utils/money';

interface InsightsViewProps {
  state: AppStateData;
  locale: LocaleCode;
  activeHouseholdId: string;
  onAddPause: (params: {
    householdId: string;
    kind: 'pause';
    startDate: string;
    endDate: string;
    reason?: string;
  }) => void;
}

export function InsightsView({ state, locale, activeHouseholdId, onAddPause }: InsightsViewProps) {
  const t = getTranslations(locale);
  const today = todayIsoDate();
  const currMonth = currentYearMonth();
  const prevMonth = shiftYearMonth(currMonth, -1);
  const isVendorView = state.settings.activeRole.startsWith('vendor');
  const household = state.households.find((h) => h.id === activeHouseholdId) ?? state.households[0];

  const [travelStart, setTravelStart] = useState(addDays(today, 2));
  const [travelEnd, setTravelEnd] = useState(addDays(today, 6));
  const [savedNotice, setSavedNotice] = useState(false);

  const hhStatements = useMemo(
    () =>
      [prevMonth, currMonth].map((m) =>
        buildMonthlyStatement({
          vendorId: state.vendor.id,
          household,
          month: m,
          items: state.items,
          rates: state.rates,
          subscriptions: state.subscriptions,
          pauses: state.pauses,
          holidays: state.vendor.holidays,
          extras: state.extras,
          ledgerEvents: state.ledgerEvents,
          payments: state.payments,
          disputes: state.disputes,
          previousBalancePaise: m === prevMonth ? 0 : household.openingBalancePaise,
        }),
      ),
    [state, household, prevMonth, currMonth],
  );

  const hhInsights = useMemo(() => computeHouseholdInsights(hhStatements), [hhStatements]);

  const travelSavings = useMemo(
    () =>
      estimateTravelPauseSavings({
        subscriptions: state.subscriptions.filter((s) => s.householdId === household.id),
        rates: state.rates,
        holidays: state.vendor.holidays,
        startDate: travelStart,
        endDate: travelEnd,
      }),
    [state.subscriptions, state.rates, state.vendor.holidays, household.id, travelStart, travelEnd],
  );

  const vendorInsights = useMemo(() => {
    if (!isVendorView) return null;
    const allStmts = state.households.map((hh) =>
      buildMonthlyStatement({
        vendorId: state.vendor.id,
        household: hh,
        month: currMonth,
        items: state.items,
        rates: state.rates,
        subscriptions: state.subscriptions,
        pauses: state.pauses,
        holidays: state.vendor.holidays,
        extras: state.extras,
        ledgerEvents: state.ledgerEvents,
        payments: state.payments,
        disputes: state.disputes,
        previousBalancePaise: hh.openingBalancePaise,
      }),
    );
    return computeVendorInsights({
      todayDate: today,
      households: state.households,
      statements: allStmts,
      items: state.items,
      subscriptions: state.subscriptions,
      pauses: state.pauses,
      holidays: state.vendor.holidays,
      extras: state.extras,
    });
  }, [isVendorView, state, currMonth, today]);

  const maxItemSpend = Math.max(1, ...hhInsights.spendByItem.map((i) => i.amountPaise));
  const maxTrend = Math.max(1, ...hhInsights.monthlyTrend.map((m) => m.amountPaise));

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t.insights.title}</h1>
          <p className="page-sub">{t.insights.noRankingNote}</p>
        </div>
      </div>

      {/* Vendor operational insights + tomorrow stock forecast */}
      {isVendorView && vendorInsights && (
        <>
          <div className="card">
            <div className="card-header">
              <h2 className="card-title">
                <BarChart3 size={18} color="var(--primary)" /> {t.insights.vendorTitle}
              </h2>
              <span className="badge badge-info">{formatMonthLabel(currMonth, locale)}</span>
            </div>
            <div className="kpi-grid">
              <div className="kpi-box">
                <div className="kpi-label">{t.insights.householdsServed}</div>
                <div className="kpi-value">{vendorInsights.householdsServed}</div>
                <div className="route-meta">{vendorInsights.householdsWithApp} on app</div>
              </div>
              <div className="kpi-box">
                <div className="kpi-label">{t.insights.collectionRate}</div>
                <div className="kpi-value" style={{ color: 'var(--ok)' }}>
                  {vendorInsights.collectionRatePct}%
                </div>
              </div>
              <div className="kpi-box">
                <div className="kpi-label">{t.insights.pendingDues}</div>
                <div className="kpi-value" style={{ color: 'var(--bad)' }}>
                  {formatPaise(vendorInsights.pendingDuesPaise, { trimZeroDecimals: true })}
                </div>
              </div>
              <div className="kpi-box">
                <div className="kpi-label">Total Billed</div>
                <div className="kpi-value">
                  {formatPaise(vendorInsights.totalBilledPaise, { trimZeroDecimals: true })}
                </div>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">
                <PackageCheck size={18} color="var(--ok)" /> {t.insights.tomorrowStock} ({addDays(today, 1)})
              </h3>
            </div>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num">Base</th>
                    <th className="num">Paused</th>
                    <th className="num">Extra</th>
                    <th className="num">Order Stock</th>
                  </tr>
                </thead>
                <tbody>
                  {vendorInsights.tomorrowForecast.map((row) => (
                    <tr key={`${row.itemId}-${row.variantId}`}>
                      <td>
                        <strong>{locale === 'ta' ? row.itemNameTa : row.itemNameEn}</strong>
                        <div className="route-meta">{locale === 'ta' ? row.variantLabelTa : row.variantLabelEn}</div>
                      </td>
                      <td className="num">{formatQtyMilli(row.scheduledQtyMilli)}</td>
                      <td className="num">-{formatQtyMilli(row.pausedQtyMilli)}</td>
                      <td className="num">+{formatQtyMilli(row.extraQtyMilli)}</td>
                      <td className="num">
                        <strong style={{ color: 'var(--primary)' }}>{formatQtyMilli(row.netQtyMilli)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <h3 className="card-title" style={{ marginBottom: 10 }}>{t.insights.peakDays}</h3>
            {vendorInsights.peakDays.map((p) => {
              const max = Math.max(1, vendorInsights.peakDays[0]?.qtyMilli ?? 1);
              return (
                <div className="bar-row" key={p.dayOfWeek}>
                  <span>{locale === 'ta' ? p.labelTa : p.labelEn}</span>
                  <div className="bar-track">
                    <div className="bar-fill" style={{ width: `${Math.round((p.qtyMilli * 100) / max)}%` }} />
                  </div>
                  <span className="num">{formatQtyMilli(p.qtyMilli)}</span>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Household summary */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <ShieldCheck size={18} color="var(--primary)" /> {t.insights.hhTitle}
          </h2>
          <span className="route-meta">{locale === 'ta' ? household.nameTa ?? household.name : household.name}</span>
        </div>
        <div className="kpi-grid" style={{ marginBottom: 14 }}>
          <div className="kpi-box">
            <div className="kpi-label">Total (2 months)</div>
            <div className="kpi-value">{formatPaise(hhInsights.totalYearSpendPaise)}</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">{t.insights.missedCount}</div>
            <div className="kpi-value">{hhInsights.totalMissedDays}</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">{t.insights.pausedCount}</div>
            <div className="kpi-value">{hhInsights.totalPausedDays}</div>
          </div>
        </div>

        <h3 className="card-title" style={{ fontSize: '0.92rem', marginBottom: 8 }}>{t.insights.spendByItem}</h3>
        {hhInsights.spendByItem.map((it) => (
          <div className="bar-row" key={it.itemId}>
            <span>{locale === 'ta' ? it.itemNameTa : it.itemNameEn}</span>
            <div className="bar-track">
              <div className="bar-fill" style={{ width: `${Math.round((it.amountPaise * 100) / maxItemSpend)}%` }} />
            </div>
            <span className="num">{formatPaise(it.amountPaise, { trimZeroDecimals: true })}</span>
          </div>
        ))}

        <h3 className="card-title" style={{ fontSize: '0.92rem', margin: '14px 0 8px' }}>{t.insights.monthlyTrend}</h3>
        {hhInsights.monthlyTrend.map((m) => (
          <div className="bar-row" key={m.month}>
            <span>{m.month}</span>
            <div className="bar-track">
              <div
                className="bar-fill"
                style={{ width: `${Math.round((m.amountPaise * 100) / maxTrend)}%`, background: 'var(--accent)' }}
              />
            </div>
            <span className="num">{formatPaise(m.amountPaise, { trimZeroDecimals: true })}</span>
          </div>
        ))}
      </div>

      {/* Simple Pause for travel planner */}
      <div className="card">
        <h3 className="card-title" style={{ marginBottom: 10 }}>
          <PlaneTakeoff size={18} color="var(--primary)" /> {t.insights.travelPlanner}
        </h3>
        <div className="grid-2">
          <div className="field">
            <label>Travel start</label>
            <input type="date" value={travelStart} onChange={(e) => setTravelStart(e.target.value)} />
          </div>
          <div className="field">
            <label>Return date</label>
            <input type="date" value={travelEnd} min={travelStart} onChange={(e) => setTravelEnd(e.target.value)} />
          </div>
        </div>
        <div className="notice-box notice-ok" style={{ marginBottom: 10 }}>
          <span>
            {t.insights.estimatedSavings}: <strong>{formatPaise(travelSavings.estimatedSavingsPaise)}</strong> ({travelSavings.deliveryCount} deliveries skipped)
          </span>
        </div>
        <button
          className="btn btn-primary"
          onClick={() => {
            onAddPause({
              householdId: household.id,
              kind: 'pause',
              startDate: travelStart,
              endDate: travelEnd,
              reason: 'Travel pause planner',
            });
            setSavedNotice(true);
            setTimeout(() => setSavedNotice(false), 3000);
          }}
        >
          Apply travel pause
        </button>
        {savedNotice && <span className="badge badge-ok" style={{ marginLeft: 10 }}>Pause saved!</span>}
      </div>
    </>
  );
}
