import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Mic,
  PauseCircle,
  Plus,
  History,
  Camera,
} from 'lucide-react';
import type { AppStateData } from '../data/demo';
import { buildMonthlyStatement } from '../domain/billing';
import { getTranslations } from '../i18n';
import type { DeliveryStatus, LocaleCode } from '../types/domain';
import {
  addDays,
  currentYearMonth,
  formatMonthLabel,
  getDayOfWeek,
  isAfterPreviousDayCutoff,
  listDatesInMonth,
  shiftYearMonth,
  todayIsoDate,
} from '../utils/dates';
import { formatPaise, formatQtyMilli } from '../utils/money';
import { stripImageMetadata } from '../utils/sanitize';

interface HouseholdCalendarViewProps {
  state: AppStateData;
  locale: LocaleCode;
  activeHouseholdId: string;
  onSelectHousehold: (hhId: string) => void;
  onQuickConfirmToday: (householdId: string, date: string) => void;
  onRaiseDispute: (params: {
    householdId: string;
    serviceDate: string;
    itemId: string;
    variantId: string;
    claimedStatus: DeliveryStatus;
    claimedQtyMilli: number;
    note: string;
    photoDataUrl?: string;
  }) => void;
  onAddPause: (params: {
    householdId: string;
    kind: 'pause' | 'qty_change';
    startDate: string;
    endDate: string;
    overrideQtyMilli?: number;
    reason?: string;
  }) => void;
  onAddExtra: (params: {
    householdId: string;
    itemId: string;
    variantId: string;
    date: string;
    qtyMilli: number;
    note?: string;
  }) => void;
  onAcknowledgeRate: (rateId: string, householdId: string) => void;
  onOpenVoice: () => void;
}

const DOW_TA = ['ஞா', 'தி', 'செ', 'பு', 'வி', 'வெ', 'ச'];
const DOW_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function HouseholdCalendarView({
  state,
  locale,
  activeHouseholdId,
  onSelectHousehold,
  onQuickConfirmToday,
  onRaiseDispute,
  onAddPause,
  onAddExtra,
  onAcknowledgeRate,
  onOpenVoice,
}: HouseholdCalendarViewProps) {
  const t = getTranslations(locale);
  const [month, setMonth] = useState(currentYearMonth());
  const today = todayIsoDate();
  const [selectedDate, setSelectedDate] = useState(today);
  const [showPauseModal, setShowPauseModal] = useState(false);
  const [showExtraModal, setShowExtraModal] = useState(false);
  const [showDisputeModal, setShowDisputeModal] = useState(false);

  const [pauseKind, setPauseKind] = useState<'pause' | 'qty_change'>('pause');
  const [pauseStart, setPauseStart] = useState(addDays(today, 1));
  const [pauseEnd, setPauseEnd] = useState(addDays(today, 2));
  const [pauseQty, setPauseQty] = useState('2');
  const [pauseReason, setPauseReason] = useState('');

  const [extraItemId, setExtraItemId] = useState(state.items[0]?.id ?? '');
  const [extraDate, setExtraDate] = useState(addDays(today, 1));
  const [extraQty, setExtraQty] = useState('1');
  const [extraNote, setExtraNote] = useState('');

  const [disputeNote, setDisputeNote] = useState('');
  const [disputePhoto, setDisputePhoto] = useState<string | undefined>();
  const [photoError, setPhotoError] = useState<string | null>(null);

  const household = state.households.find((h) => h.id === activeHouseholdId) ?? state.households[0];
  const isVendorView = state.settings.activeRole.startsWith('vendor');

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
      }),
    [state, household, month],
  );

  const dates = listDatesInMonth(month);
  const leadingBlanks = getDayOfWeek(dates[0]);

  const statusByDate = useMemo(() => {
    const map = new Map<string, DeliveryStatus>();
    for (const line of statement.lines) {
      const existing = map.get(line.serviceDate);
      if (line.isDisputed) {
        map.set(line.serviceDate, 'disputed');
      } else if (line.status === 'missed' || line.status === 'quality_issue') {
        map.set(line.serviceDate, 'missed');
      } else if (line.status === 'extra' && existing !== 'missed') {
        map.set(line.serviceDate, 'extra');
      } else if (!existing) {
        map.set(line.serviceDate, line.status);
      }
    }
    return map;
  }, [statement.lines]);

  const selectedDayLines = statement.lines.filter((l) => l.serviceDate === selectedDate);
  const selectedDayEvents = state.ledgerEvents.filter(
    (e) => e.payload.householdId === household.id && e.payload.serviceDate === selectedDate,
  );
  const selectedDayDisputes = state.disputes.filter(
    (d) => d.householdId === household.id && d.serviceDate === selectedDate,
  );

  // Unacknowledged future/recent rate changes
  const unackRates = state.rates.filter(
    (r) =>
      r.noticeTextEn &&
      !r.acknowledgedByHouseholdIds.includes(household.id),
  );

  const isPauseLate = isAfterPreviousDayCutoff(pauseStart, state.vendor.pauseCutoffHHMM, new Date().toISOString());

  const handlePhotoUpload = async (file: File | undefined) => {
    setPhotoError(null);
    if (!file) return;
    try {
      const cleaned = await stripImageMetadata(file);
      setDisputePhoto(cleaned.dataUrl);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Invalid photo');
    }
  };

  const handleSubmitDispute = () => {
    const primaryLine = selectedDayLines[0];
    const sub = state.subscriptions.find((s) => s.householdId === household.id);
    const itemId = primaryLine?.itemId ?? sub?.itemId ?? state.items[0].id;
    const variantId = sub?.variantId ?? state.items[0].variants[0].id;

    onRaiseDispute({
      householdId: household.id,
      serviceDate: selectedDate,
      itemId,
      variantId,
      claimedStatus: 'missed',
      claimedQtyMilli: 0,
      note: disputeNote || 'Reported not received',
      photoDataUrl: disputePhoto,
    });
    setDisputeNote('');
    setDisputePhoto(undefined);
    setShowDisputeModal(false);
  };

  const handleSubmitPause = () => {
    if (pauseEnd < pauseStart) return;
    onAddPause({
      householdId: household.id,
      kind: pauseKind,
      startDate: pauseStart,
      endDate: pauseEnd,
      overrideQtyMilli: pauseKind === 'qty_change' ? Math.max(0, Math.round((Number(pauseQty) || 0) * 1000)) : undefined,
      reason: pauseReason,
    });
    setPauseReason('');
    setShowPauseModal(false);
  };

  const handleSubmitExtra = () => {
    const it = state.items.find((i) => i.id === extraItemId);
    if (!it) return;
    onAddExtra({
      householdId: household.id,
      itemId: it.id,
      variantId: it.variants[0].id,
      date: extraDate,
      qtyMilli: Math.max(500, Math.round((Number(extraQty) || 1) * 1000)),
      note: extraNote,
    });
    setExtraNote('');
    setShowExtraModal(false);
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t.calendar.title}</h1>
          <p className="page-sub">{t.calendar.subtitle}</p>
        </div>
        <div className="btn-row">
          {isVendorView && (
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
          )}
          <button className="btn btn-primary btn-sm" onClick={onOpenVoice}>
            <Mic size={16} /> {locale === 'ta' ? 'குரல்' : 'Voice'}
          </button>
        </div>
      </div>

      {/* Rate change acknowledgement banner */}
      {unackRates.map((rate) => {
        const item = state.items.find((i) => i.id === rate.itemId);
        return (
          <div key={rate.id} className="notice-box notice-warn">
            <div>
              <strong>{t.calendar.rateNoticeTitle}:</strong>{' '}
              {locale === 'ta' ? rate.noticeTextTa ?? rate.noticeTextEn : rate.noticeTextEn} (
              {locale === 'ta' ? item?.nameTa : item?.nameEn} · {formatPaise(rate.ratePaise)} from {rate.effectiveFrom})
            </div>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => onAcknowledgeRate(rate.id, household.id)}
            >
              {t.calendar.acknowledge}
            </button>
          </div>
        );
      })}

      {/* Quick actions bar */}
      <div className="btn-row">
        <button className="btn btn-ok" onClick={() => onQuickConfirmToday(household.id, today)}>
          <CheckCircle2 size={18} /> {t.calendar.quickConfirm}
        </button>
        <button className="btn btn-warn-soft" onClick={() => setShowPauseModal(true)}>
          <PauseCircle size={18} /> {t.calendar.pauseTitle}
        </button>
        <button className="btn" onClick={() => setShowExtraModal(true)}>
          <Plus size={18} /> {t.calendar.addExtra}
        </button>
      </div>

      {/* Month calendar card */}
      <div className="card">
        <div className="card-header">
          <button className="btn btn-sm" onClick={() => setMonth(shiftYearMonth(month, -1))} aria-label="Previous month">
            <ChevronLeft size={18} />
          </button>
          <div className="card-title">
            <CalendarDays size={18} /> {formatMonthLabel(month, locale)}
          </div>
          <button className="btn btn-sm" onClick={() => setMonth(shiftYearMonth(month, 1))} aria-label="Next month">
            <ChevronRight size={18} />
          </button>
        </div>

        <div className="calendar-grid" style={{ marginBottom: 4 }}>
          {(locale === 'ta' ? DOW_TA : DOW_EN).map((d) => (
            <div key={d} className="cal-dow">{d}</div>
          ))}
        </div>

        <div className="calendar-grid">
          {Array.from({ length: leadingBlanks }).map((_, i) => (
            <div key={`blank_${i}`} />
          ))}
          {dates.map((d) => {
            const st = statusByDate.get(d);
            const dayNum = Number(d.slice(8, 10));
            const mark =
              st === 'delivered'
                ? '✓'
                : st === 'missed'
                  ? '✕'
                  : st === 'paused'
                    ? '⏸'
                    : st === 'extra'
                      ? '+'
                      : st === 'disputed'
                        ? '!'
                        : '';
            return (
              <button
                key={d}
                className={`cal-day ${st ? `status-${st}` : ''} ${d === selectedDate ? 'selected' : ''}`}
                onClick={() => setSelectedDate(d)}
                aria-label={`${d} ${st ?? 'no schedule'}`}
              >
                <span className="cal-num">{dayNum}</span>
                <span className="cal-mark">{mark}</span>
              </button>
            );
          })}
        </div>

        <div className="btn-row" style={{ marginTop: 10 }}>
          <span className="badge badge-ok">✓ {t.common.delivered}</span>
          <span className="badge badge-bad">✕ {t.common.missed}</span>
          <span className="badge badge-muted">⏸ {t.common.paused}</span>
          <span className="badge badge-warn">+ {t.common.extra}</span>
          <span className="badge badge-bad">! {t.common.disputed}</span>
        </div>
      </div>

      {/* Selected day detail & correction history */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">{selectedDate}</h3>
          <button className="btn btn-bad-soft btn-sm" onClick={() => setShowDisputeModal(true)}>
            <AlertCircle size={16} /> {t.calendar.didNotReceive}
          </button>
        </div>

        {selectedDayLines.length === 0 ? (
          <p className="route-meta">No scheduled delivery on this date.</p>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>{t.common.status}</th>
                  <th className="num">{t.common.qty}</th>
                  <th className="num">{t.common.amount}</th>
                </tr>
              </thead>
              <tbody>
                {selectedDayLines.map((l, idx) => (
                  <tr key={`${l.itemId}-${idx}`}>
                    <td>
                      {locale === 'ta' ? l.itemNameTa : l.itemNameEn}
                      <div className="route-meta">{locale === 'ta' ? l.variantLabelTa : l.variantLabelEn}</div>
                    </td>
                    <td>
                      <span className={`badge ${l.isDisputed || l.status === 'missed' ? 'badge-bad' : l.status === 'paused' ? 'badge-muted' : l.isExtra ? 'badge-warn' : 'badge-ok'}`}>
                        {t.common[l.status]}
                      </span>
                      {l.isCorrected && <span className="badge badge-info" style={{ marginLeft: 4 }}>Corrected</span>}
                    </td>
                    <td className="num">{formatQtyMilli(l.qtyMilli)}</td>
                    <td className="num">{formatPaise(l.amountPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {selectedDayDisputes.map((d) => (
          <div key={d.id} className="notice-box notice-bad" style={{ marginTop: 10 }}>
            <div>
              <strong>{t.common.disputed} ({d.status}):</strong> {d.note}
              {d.vendorResponseNote && <div>Vendor note: {d.vendorResponseNote}</div>}
              {d.photoDataUrl && (
                <img
                  src={d.photoDataUrl}
                  alt="Dispute attachment"
                  style={{ maxWidth: 160, borderRadius: 8, marginTop: 6, display: 'block' }}
                />
              )}
            </div>
          </div>
        ))}

        {selectedDayEvents.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <div className="route-meta" style={{ fontWeight: 700, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 5 }}>
              <History size={14} /> {t.calendar.historyTitle}
            </div>
            {selectedDayEvents.map((e) => (
              <div key={e.id} className="route-meta" style={{ borderLeft: '3px solid var(--border)', paddingLeft: 8, marginBottom: 4 }}>
                <strong>{e.type.toUpperCase()}</strong> · {e.payload.status} (qty {formatQtyMilli(e.payload.actualQtyMilli)}) · by {e.actorRole} at {e.recordedAt.slice(0, 16).replace('T', ' ')}
                {e.reason ? ` — "${e.reason}"` : ''}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Pause / qty change modal */}
      {showPauseModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel">
            <h3 className="card-title" style={{ marginBottom: 10 }}>{t.calendar.pauseTitle}</h3>
            <div className="field">
              <label>Action</label>
              <select value={pauseKind} onChange={(e) => setPauseKind(e.target.value as 'pause' | 'qty_change')}>
                <option value="pause">Pause delivery (0 qty)</option>
                <option value="qty_change">Temporary quantity change</option>
              </select>
            </div>
            <div className="grid-2">
              <div className="field">
                <label>From</label>
                <input type="date" value={pauseStart} onChange={(e) => setPauseStart(e.target.value)} />
              </div>
              <div className="field">
                <label>To</label>
                <input type="date" value={pauseEnd} min={pauseStart} onChange={(e) => setPauseEnd(e.target.value)} />
              </div>
            </div>
            {pauseKind === 'qty_change' && (
              <div className="field">
                <label>Temporary quantity</label>
                <input type="number" min="0" step="0.5" value={pauseQty} onChange={(e) => setPauseQty(e.target.value)} />
              </div>
            )}
            <div className="field">
              <label>{t.common.reason}</label>
              <input value={pauseReason} onChange={(e) => setPauseReason(e.target.value)} placeholder="Travel, guests..." />
            </div>
            {isPauseLate && (
              <div className="notice-box notice-warn" style={{ marginBottom: 10 }}>
                {t.calendar.lateRequestNotice} (cutoff {state.vendor.pauseCutoffHHMM})
              </div>
            )}
            <div className="btn-row">
              <button className="btn btn-primary" onClick={handleSubmitPause}>{t.common.save}</button>
              <button className="btn" onClick={() => setShowPauseModal(false)}>{t.common.cancel}</button>
            </div>
          </div>
        </div>
      )}

      {/* Extra request modal */}
      {showExtraModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel">
            <h3 className="card-title" style={{ marginBottom: 10 }}>{t.calendar.addExtra}</h3>
            <div className="field">
              <label>Item</label>
              <select value={extraItemId} onChange={(e) => setExtraItemId(e.target.value)}>
                {state.items.map((it) => (
                  <option key={it.id} value={it.id}>
                    {locale === 'ta' ? it.nameTa : it.nameEn}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid-2">
              <div className="field">
                <label>{t.common.date}</label>
                <input type="date" value={extraDate} onChange={(e) => setExtraDate(e.target.value)} />
              </div>
              <div className="field">
                <label>{t.common.qty}</label>
                <input type="number" min="0.5" step="0.5" value={extraQty} onChange={(e) => setExtraQty(e.target.value)} />
              </div>
            </div>
            <div className="field">
              <label>{t.common.note}</label>
              <input value={extraNote} onChange={(e) => setExtraNote(e.target.value)} />
            </div>
            <div className="btn-row">
              <button className="btn btn-primary" onClick={handleSubmitExtra}>{t.common.save}</button>
              <button className="btn" onClick={() => setShowExtraModal(false)}>{t.common.cancel}</button>
            </div>
          </div>
        </div>
      )}

      {/* Dispute modal with EXIF-stripping photo upload */}
      {showDisputeModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel">
            <h3 className="card-title" style={{ marginBottom: 10 }}>
              {t.calendar.raiseDisputeTitle} — {selectedDate}
            </h3>
            <div className="field">
              <label>{t.common.note}</label>
              <textarea
                value={disputeNote}
                onChange={(e) => setDisputeNote(e.target.value)}
                placeholder={locale === 'ta' ? 'என்ன நடந்தது என்று எழுதுங்கள்...' : 'Describe briefly (app never assigns blame)...'}
              />
            </div>
            <div className="field">
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Camera size={15} /> {t.calendar.photoHint}
              </label>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => void handlePhotoUpload(e.target.files?.[0])}
              />
              {photoError && <span style={{ color: 'var(--bad)', fontSize: '0.8rem' }}>{photoError}</span>}
              {disputePhoto && (
                <img src={disputePhoto} alt="Preview" style={{ maxWidth: 140, borderRadius: 8, marginTop: 6 }} />
              )}
            </div>
            <div className="btn-row">
              <button className="btn btn-bad" onClick={handleSubmitDispute}>{t.common.confirm}</button>
              <button className="btn" onClick={() => setShowDisputeModal(false)}>{t.common.cancel}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
