import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Lock,
  MessageCircle,
  Printer,
  QrCode,
  ReceiptIndianRupee,
  AlertTriangle,
  Wallet,
} from 'lucide-react';
import type { AppStateData } from '../data/demo';
import {
  buildMonthlyStatement,
  buildUpiDeepLink,
  classifyAgeingBucket,
  computePrepaidBalance,
} from '../domain/billing';
import {
  buildWhatsAppClickToChatUrl,
  buildWhatsAppStatementText,
  downloadStatementCsv,
  downloadStatementXlsx,
  openPrintableStatement,
} from '../domain/exports';
import { getTranslations } from '../i18n';
import { draftPoliteMessage } from '../modules/ai';
import { canSendPolitePaymentReminder } from '../modules/reminders';
import type { LocaleCode, PaymentMode, StatementStatus } from '../types/domain';
import {
  currentYearMonth,
  formatMonthLabel,
  formatShortDate,
  shiftYearMonth,
  todayIsoDate,
} from '../utils/dates';
import { formatPaise, formatQtyMilli, parseRupeesToPaise } from '../utils/money';
import { QrBox } from './QrBox';

interface StatementsViewProps {
  state: AppStateData;
  locale: LocaleCode;
  activeHouseholdId: string;
  onSelectHousehold: (hhId: string) => void;
  onUpdateStatementStatus: (householdId: string, month: string, next: StatementStatus) => void;
  onResolveDispute: (disputeId: string, action: 'accept_correction' | 'respond', note: string) => void;
  onRecordPayment: (params: {
    householdId: string;
    amountPaise: number;
    mode: PaymentMode;
    date: string;
    isAdvanceTopUp?: boolean;
    isDeposit?: boolean;
    referenceNote?: string;
  }) => void;
  onConfirmPaymentReceipt: (paymentId: string) => void;
  onLogPoliteReminderSent: (householdId: string, dateIso: string) => void;
}

export function StatementsView({
  state,
  locale,
  activeHouseholdId,
  onSelectHousehold,
  onUpdateStatementStatus,
  onResolveDispute,
  onRecordPayment,
  onConfirmPaymentReceipt,
  onLogPoliteReminderSent,
}: StatementsViewProps) {
  const t = getTranslations(locale);
  const [month, setMonth] = useState(currentYearMonth());
  const [showQrModal, setShowQrModal] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payMode, setPayMode] = useState<PaymentMode>('upi');
  const [payNote, setPayNote] = useState('');
  const [payIsAdvance, setPayIsAdvance] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [disputeReplyMap, setDisputeReplyMap] = useState<Record<string, string>>({});
  const [showAllLines, setShowAllLines] = useState(false);
  const [showCollections, setShowCollections] = useState(false);

  const isVendorView = state.settings.activeRole.startsWith('vendor');
  const household = state.households.find((h) => h.id === activeHouseholdId) ?? state.households[0];
  const stmtKey = `${state.vendor.id}::${household.id}::${month}`;
  const status: StatementStatus = state.statementStatuses[stmtKey] ?? 'draft';

  const statement = useMemo(
    () =>
      buildMonthlyStatement({
        vendorId: state.vendor.id,
        household,
        month,
        items: state.items,
        rates: state.rates,
        subscriptions: state.subscriptions,
        pauses: state.pauses,
        holidays: state.vendor.holidays,
        extras: state.extras,
        ledgerEvents: state.ledgerEvents,
        payments: state.payments,
        disputes: state.disputes,
        previousBalancePaise: household.openingBalancePaise,
        status,
      }),
    [state, household, month, status],
  );

  const openDisputes = state.disputes.filter(
    (d) => d.householdId === household.id && d.month === month && d.status === 'open',
  );

  const hhPayments = state.payments
    .filter((p) => p.householdId === household.id && p.date.slice(0, 7) === month)
    .sort((a, b) => (a.date < b.date ? 1 : -1));

  // Prepaid balance computation across both months
  const prepaidSummary = useMemo(() => {
    const prevMonth = shiftYearMonth(month, -1);
    const prevStmt = buildMonthlyStatement({
      vendorId: state.vendor.id,
      household,
      month: prevMonth,
      items: state.items,
      rates: state.rates,
      subscriptions: state.subscriptions,
      pauses: state.pauses,
      holidays: state.vendor.holidays,
      extras: state.extras,
      ledgerEvents: state.ledgerEvents,
      payments: [],
      disputes: state.disputes,
      previousBalancePaise: 0,
    });
    const totalCharged = prevStmt.subtotalChargePaise + statement.subtotalChargePaise;
    const avgDaily = Math.max(1, Math.round(statement.subtotalChargePaise / Math.max(1, statement.lines.length)));
    return computePrepaidBalance({
      household,
      payments: state.payments,
      totalChargedPaise: totalCharged,
      avgDailyChargePaise: avgDaily,
    });
  }, [state, household, month, statement]);

  // Collection tracker for vendor across all 40 households
  const collectionRows = useMemo(() => {
    if (!isVendorView || !showCollections) return [];
    const todayDay = Number(todayIsoDate().slice(8, 10));
    return state.households.map((hh) => {
      const s = buildMonthlyStatement({
        vendorId: state.vendor.id,
        household: hh,
        month,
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
      });
      const ageDays = s.amountDuePaise > 0 ? todayDay + (hh.openingBalancePaise > 0 ? 30 : 0) : 0;
      const bucket = classifyAgeingBucket(s.amountDuePaise, ageDays);
      const sentDates = state.settings.lastPoliteReminderDates[hh.id] ?? [];
      const reminderCheck = canSendPolitePaymentReminder({
        sentDatesIso: sentDates,
        month,
        nowDate: todayIsoDate(),
      });
      return { hh, statement: s, bucket, ageDays, reminderCheck };
    });
  }, [isVendorView, showCollections, state, month]);

  const upiUri = useMemo(() => {
    if (!state.vendor.upiId) return null;
    try {
      return buildUpiDeepLink({
        upiId: state.vendor.upiId,
        payeeName: state.vendor.upiPayeeName ?? state.vendor.name,
        amountPaise: statement.amountDuePaise > 0 ? statement.amountDuePaise : undefined,
        note: `Pal Kanakku ${month} ${household.name.slice(0, 18)}`,
      });
    } catch {
      return null;
    }
  }, [state.vendor, statement.amountDuePaise, month, household.name]);

  const waUrl = useMemo(() => {
    const text = buildWhatsAppStatementText(statement, household, state.vendor, locale);
    return buildWhatsAppClickToChatUrl(text, household.phone);
  }, [statement, household, state.vendor, locale]);

  const handleRecordPaymentSubmit = () => {
    setPayError(null);
    try {
      const paise = parseRupeesToPaise(payAmount);
      if (paise <= 0) throw new Error('Amount must be positive.');
      onRecordPayment({
        householdId: household.id,
        amountPaise: paise,
        mode: payMode,
        date: todayIsoDate(),
        isAdvanceTopUp: payMode === 'advance_adjust' || payIsAdvance,
        referenceNote: payNote,
      });
      setPayAmount('');
      setPayNote('');
      setPayIsAdvance(false);
      setShowPaymentModal(false);
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Invalid amount');
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t.statements.title}</h1>
          <p className="page-sub">{t.statements.subtitle}</p>
        </div>
        <div className="btn-row">
          {isVendorView && (
            <>
              <select
                value={household.id}
                onChange={(e) => onSelectHousehold(e.target.value)}
                aria-label="Select household"
              >
                {state.households.map((h) => (
                  <option key={h.id} value={h.id}>
                    #{h.routeOrder} {locale === 'ta' ? h.nameTa ?? h.name : h.name}
                  </option>
                ))}
              </select>
              <button
                className={`btn btn-sm ${showCollections ? 'btn-primary' : ''}`}
                onClick={() => setShowCollections(!showCollections)}
              >
                {t.statements.collectionTracker}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Month switcher & status */}
      <div className="card">
        <div className="card-header">
          <div className="btn-row">
            <button className="btn btn-sm" onClick={() => setMonth(shiftYearMonth(month, -1))} aria-label="Previous month">
              <ChevronLeft size={18} />
            </button>
            <strong style={{ alignSelf: 'center' }}>{formatMonthLabel(month, locale)}</strong>
            <button className="btn btn-sm" onClick={() => setMonth(shiftYearMonth(month, 1))} aria-label="Next month">
              <ChevronRight size={18} />
            </button>
          </div>
          <span
            className={`badge ${
              status === 'locked'
                ? 'badge-info'
                : status === 'confirmed'
                  ? 'badge-ok'
                  : status === 'disputed'
                    ? 'badge-bad'
                    : 'badge-warn'
            }`}
          >
            {status === 'locked' && <Lock size={12} />} {status.toUpperCase()}
          </span>
        </div>

        {/* Summary KPI grid */}
        <div className="kpi-grid">
          <div className="kpi-box">
            <div className="kpi-label">{t.statements.deliveriesTotal}</div>
            <div className="kpi-value">{formatPaise(statement.deliveryTotalPaise)}</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">{t.statements.extrasTotal}</div>
            <div className="kpi-value">{formatPaise(statement.extrasTotalPaise)}</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">{t.statements.paymentsRecorded}</div>
            <div className="kpi-value" style={{ color: 'var(--ok)' }}>
              {formatPaise(statement.paymentsReceivedPaise + statement.advanceAppliedPaise)}
            </div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">{t.statements.amountDue}</div>
            <div
              className="kpi-value"
              style={{ color: statement.amountDuePaise > 0 ? 'var(--bad)' : 'var(--ok)' }}
            >
              {formatPaise(statement.amountDuePaise)}
            </div>
          </div>
        </div>

        <div className="btn-row" style={{ marginTop: 10, fontSize: '0.8rem', color: 'var(--muted)' }}>
          <span>{t.common.delivered}: <strong>{statement.counts.delivered}</strong></span>
          <span>{t.common.missed}: <strong>{statement.counts.missed}</strong></span>
          <span>{t.common.paused}: <strong>{statement.counts.paused}</strong></span>
          <span>{t.common.short}: <strong>{statement.counts.short}</strong></span>
          <span>{t.common.extra}: <strong>{statement.counts.extras}</strong></span>
          {statement.depositHeldPaise > 0 && (
            <span>{t.statements.depositHeld}: <strong>{formatPaise(statement.depositHeldPaise)}</strong></span>
          )}
        </div>

        {/* Rate change split banner */}
        {statement.hasRateChange && (
          <div className="notice-box notice-warn" style={{ marginTop: 10 }}>
            <div>
              <strong>{t.statements.rateSplitNotice}</strong> ({statement.rateChangeDates.join(', ')})
            </div>
          </div>
        )}

        {/* Confirm / Lock / Export action bar */}
        <div className="btn-row" style={{ marginTop: 12 }}>
          {status !== 'locked' && (
            <button
              className="btn btn-ok"
              onClick={() => onUpdateStatementStatus(household.id, month, 'confirmed')}
            >
              <CheckCircle2 size={18} /> {t.statements.confirmMonth}
            </button>
          )}
          {isVendorView && status === 'confirmed' && (
            <button
              className="btn btn-primary"
              onClick={() => onUpdateStatementStatus(household.id, month, 'locked')}
            >
              <Lock size={16} /> {t.statements.lockStatement}
            </button>
          )}
          <button
            className="btn"
            onClick={() => {
              setPayAmount(statement.amountDuePaise > 0 ? (statement.amountDuePaise / 100).toFixed(2) : '');
              setShowPaymentModal(true);
            }}
          >
            <ReceiptIndianRupee size={18} /> {t.statements.recordPayment}
          </button>
          {upiUri && (
            <button className="btn" onClick={() => setShowQrModal(true)}>
              <QrCode size={18} /> UPI QR
            </button>
          )}
        </div>

        <div className="btn-row" style={{ marginTop: 10 }}>
          <button className="btn btn-sm" onClick={() => openPrintableStatement(statement, household, state.vendor, locale)}>
            <Printer size={15} /> {t.common.printPdf}
          </button>
          <a className="btn btn-sm btn-ok-soft" href={waUrl} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={15} /> {t.common.whatsapp}
          </a>
          <button className="btn btn-sm" onClick={() => downloadStatementCsv(statement, household, locale)}>
            <Download size={15} /> {t.common.exportCsv}
          </button>
          <button className="btn btn-sm" onClick={() => downloadStatementXlsx(statement, household, locale)}>
            <FileSpreadsheet size={15} /> {t.common.exportXlsx}
          </button>
        </div>

        <div className="route-meta" style={{ marginTop: 8 }}>
          Hash: <code>{statement.snapshotHash}</code> · {t.common.noPaymentsNote}
        </div>
      </div>

      {/* Prepaid card / advance balance card */}
      {household.prepaidEnabled && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Wallet size={18} color="var(--primary)" /> {t.statements.prepaidBalance}
            </h3>
            {prepaidSummary.isLowBalance && (
              <span className="badge badge-bad">{t.statements.lowBalance}</span>
            )}
          </div>
          <div className="kpi-grid">
            <div className="kpi-box">
              <div className="kpi-label">Top-ups</div>
              <div className="kpi-value">{formatPaise(prepaidSummary.totalTopUpsPaise)}</div>
            </div>
            <div className="kpi-box">
              <div className="kpi-label">Used (2 mo)</div>
              <div className="kpi-value">{formatPaise(prepaidSummary.totalConsumedPaise)}</div>
            </div>
            <div className="kpi-box">
              <div className="kpi-label">Current balance</div>
              <div className="kpi-value" style={{ color: prepaidSummary.isLowBalance ? 'var(--bad)' : 'var(--ok)' }}>
                {formatPaise(prepaidSummary.currentBalancePaise)}
              </div>
            </div>
            <div className="kpi-box">
              <div className="kpi-label">Est. days left</div>
              <div className="kpi-value">{prepaidSummary.estimatedDaysLeft ?? '—'}</div>
            </div>
          </div>
        </div>
      )}

      {/* Open disputes / confirm-or-flag panel */}
      {openDisputes.length > 0 && (
        <div className="card" style={{ borderColor: 'var(--bad)' }}>
          <h3 className="card-title" style={{ color: 'var(--bad)', marginBottom: 10 }}>
            <AlertTriangle size={18} /> {t.common.disputed} ({openDisputes.length})
          </h3>
          {openDisputes.map((d) => (
            <div key={d.id} className="notice-box notice-bad" style={{ marginBottom: 8, flexDirection: 'column', alignItems: 'stretch' }}>
              <div>
                <strong>{d.serviceDate}:</strong> {d.note}
              </div>
              {isVendorView && (
                <>
                  <input
                    value={disputeReplyMap[d.id] ?? ''}
                    onChange={(e) => setDisputeReplyMap((prev) => ({ ...prev, [d.id]: e.target.value }))}
                    placeholder="Optional response / correction reason..."
                  />
                  <div className="btn-row">
                    <button
                      className="btn btn-ok btn-sm"
                      onClick={() => onResolveDispute(d.id, 'accept_correction', disputeReplyMap[d.id] ?? 'Accepted flag')}
                    >
                      {t.statements.acceptCorrection}
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => onResolveDispute(d.id, 'respond', disputeReplyMap[d.id] ?? 'Checked delivery log')}
                    >
                      {t.statements.respondNote}
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Rate-period breakdown table */}
      <div className="card">
        <h3 className="card-title" style={{ marginBottom: 8 }}>
          {locale === 'ta' ? 'விலை வாரியான கணக்குப் பிரிவு' : 'Rate-Period Breakdown'}
        </h3>
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Period</th>
                <th className="num">Days</th>
                <th className="num">{t.common.qty}</th>
                <th className="num">Rate</th>
                <th className="num">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {statement.rateBands.map((b, idx) => (
                <tr key={idx}>
                  <td>
                    {locale === 'ta' ? b.itemNameTa : b.itemNameEn}
                    <div className="route-meta">{locale === 'ta' ? b.variantLabelTa : b.variantLabelEn}</div>
                  </td>
                  <td>
                    {formatShortDate(b.fromDate, locale)} – {formatShortDate(b.toDate, locale)}
                  </td>
                  <td className="num">{b.deliveredDays}</td>
                  <td className="num">{formatQtyMilli(b.totalQtyMilli)}</td>
                  <td className="num">{formatPaise(b.ratePaise)}</td>
                  <td className="num"><strong>{formatPaise(b.subtotalPaise)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recorded payment notes */}
      <div className="card">
        <h3 className="card-title" style={{ marginBottom: 8 }}>
          {t.statements.paymentsRecorded} ({hhPayments.length})
        </h3>
        {hhPayments.length === 0 ? (
          <p className="route-meta">No payments noted for this month yet.</p>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t.common.date}</th>
                  <th>{t.statements.paymentMode}</th>
                  <th>{t.common.note}</th>
                  <th className="num">{t.common.amount}</th>
                  <th>{t.common.status}</th>
                </tr>
              </thead>
              <tbody>
                {hhPayments.map((p) => (
                  <tr key={p.id}>
                    <td>{formatShortDate(p.date, locale)}</td>
                    <td>{t.statements[p.mode]}</td>
                    <td>{p.referenceNote ?? '—'}</td>
                    <td className="num"><strong>{formatPaise(p.amountPaise)}</strong></td>
                    <td>
                      {p.vendorConfirmed ? (
                        <span className="badge badge-ok">{t.statements.receivedConfirmed}</span>
                      ) : isVendorView ? (
                        <button className="btn btn-ok btn-sm" onClick={() => onConfirmPaymentReceipt(p.id)}>
                          {t.statements.vendorConfirmReceipt}
                        </button>
                      ) : (
                        <span className="badge badge-warn">Pending vendor confirm</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Expandable line-by-line record */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            {locale === 'ta' ? 'நாள் வாரியான விவரம்' : 'Day-by-Day Lines'} ({statement.lines.length})
          </h3>
          <button className="btn btn-sm" onClick={() => setShowAllLines(!showAllLines)}>
            {showAllLines ? 'Hide' : 'Show all'}
          </button>
        </div>
        {showAllLines && (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t.common.date}</th>
                  <th>Item</th>
                  <th>{t.common.status}</th>
                  <th className="num">{t.common.qty}</th>
                  <th className="num">Rate</th>
                  <th className="num">{t.common.amount}</th>
                </tr>
              </thead>
              <tbody>
                {statement.lines.map((l, i) => (
                  <tr key={`${l.serviceDate}-${i}`}>
                    <td>{formatShortDate(l.serviceDate, locale)}</td>
                    <td>{locale === 'ta' ? l.itemNameTa : l.itemNameEn}</td>
                    <td>
                      {l.status}
                      {l.isCorrected ? ' *' : ''}
                    </td>
                    <td className="num">{formatQtyMilli(l.qtyMilli)}</td>
                    <td className="num">{formatPaise(l.ratePaise)}</td>
                    <td className="num">{formatPaise(l.amountPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Vendor private collection tracker */}
      {isVendorView && showCollections && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">{t.statements.collectionTracker} ({collectionRows.length})</h3>
            <span className="route-meta">Private to vendor — no shaming, polite capped reminders</span>
          </div>
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Household</th>
                  <th>Bucket</th>
                  <th className="num">Due</th>
                  <th>Reminder</th>
                </tr>
              </thead>
              <tbody>
                {collectionRows.map(({ hh, statement: s, bucket, reminderCheck }) => {
                  const politeMsg = draftPoliteMessage({
                    kind: 'gentle_reminder',
                    locale: hh.preferredLanguage,
                    householdName: hh.name,
                    vendorName: state.vendor.name,
                    monthLabel: formatMonthLabel(month, hh.preferredLanguage),
                    amountFormatted: formatPaise(s.amountDuePaise),
                  });
                  return (
                    <tr key={hh.id}>
                      <td>
                        <button
                          className="btn btn-sm"
                          style={{ border: 'none', padding: 0, minHeight: 'auto', textAlign: 'left', color: 'var(--primary)' }}
                          onClick={() => onSelectHousehold(hh.id)}
                        >
                          {locale === 'ta' ? hh.nameTa ?? hh.name : hh.name}
                        </button>
                      </td>
                      <td>
                        <span className={`badge ${bucket === 'paid' ? 'badge-ok' : bucket === '0_15' ? 'badge-warn' : 'badge-bad'}`}>
                          {bucket === 'paid' ? 'Paid' : `${bucket.replace('_', '–')} d`}
                        </span>
                      </td>
                      <td className="num"><strong>{formatPaise(s.amountDuePaise)}</strong></td>
                      <td>
                        {s.amountDuePaise <= 0 ? (
                          '—'
                        ) : reminderCheck.allowed ? (
                          <a
                            className="btn btn-sm btn-ok-soft"
                            href={buildWhatsAppClickToChatUrl(politeMsg, hh.phone)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => onLogPoliteReminderSent(hh.id, todayIsoDate())}
                          >
                            <MessageCircle size={14} /> {locale === 'ta' ? 'அனுப்பு' : 'Polite nudge'}
                          </a>
                        ) : (
                          <span className="route-meta">{t.statements.reminderCapped}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* UPI QR Modal */}
      {showQrModal && upiUri && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel">
            <h3 className="card-title" style={{ marginBottom: 8 }}>{t.statements.upiQrTitle}</h3>
            <p className="route-meta" style={{ marginTop: 0 }}>
              {state.vendor.upiPayeeName ?? state.vendor.name} · <code>{state.vendor.upiId}</code>
              {statement.amountDuePaise > 0 ? ` · ${formatPaise(statement.amountDuePaise)}` : ''}
            </p>
            <QrBox value={upiUri} size={210} label="Vendor UPI QR code" />
            <p className="route-meta" style={{ marginTop: 10 }}>
              {t.common.noPaymentsNote} After paying in your own UPI app, record a note so the vendor can tap "{t.statements.vendorConfirmReceipt}".
            </p>
            <div className="btn-row" style={{ marginTop: 10 }}>
              <a className="btn btn-primary" href={upiUri}>Open UPI App</a>
              <button className="btn" onClick={() => setShowQrModal(false)}>{t.common.close}</button>
            </div>
          </div>
        </div>
      )}

      {/* Record payment note modal */}
      {showPaymentModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel">
            <h3 className="card-title" style={{ marginBottom: 10 }}>{t.statements.recordPayment}</h3>
            <p className="route-meta" style={{ marginTop: 0 }}>{t.common.noPaymentsNote}</p>
            <div className="field">
              <label>{t.common.amount} (₹)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                placeholder="e.g. 840.00"
              />
            </div>
            <div className="field">
              <label>{t.statements.paymentMode}</label>
              <select value={payMode} onChange={(e) => setPayMode(e.target.value as PaymentMode)}>
                <option value="upi">{t.statements.upi}</option>
                <option value="cash">{t.statements.cash}</option>
                <option value="bank_transfer">{t.statements.bank_transfer}</option>
                <option value="advance_adjust">{t.statements.advance_adjust}</option>
                <option value="refund">{t.statements.refund}</option>
              </select>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: '0.88rem' }}>
              <input
                type="checkbox"
                checked={payIsAdvance}
                onChange={(e) => setPayIsAdvance(e.target.checked)}
                style={{ minHeight: 'auto', width: 20, height: 20 }}
              />
              Credit to prepaid / advance balance
            </label>
            <div className="field">
              <label>{t.common.note}</label>
              <input value={payNote} onChange={(e) => setPayNote(e.target.value)} placeholder="UPI ref / cash handed to helper..." />
            </div>
            {payError && <div className="notice-box notice-bad" style={{ marginBottom: 10 }}>{payError}</div>}
            <div className="btn-row">
              <button className="btn btn-primary" onClick={handleRecordPaymentSubmit}>{t.common.save}</button>
              <button className="btn" onClick={() => setShowPaymentModal(false)}>{t.common.cancel}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
