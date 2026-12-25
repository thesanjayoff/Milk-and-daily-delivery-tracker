import { useMemo, useState } from 'react';
import {
  Check,
  CheckCheck,
  AlertTriangle,
  Mic,
  Plus,
  Search,
  ChevronLeft,
  ChevronRight,
  Clock,
  PauseCircle,
  XCircle,
} from 'lucide-react';
import { expandSubscriptionRange, getItemAndVariant } from '../domain/schedule';
import { getTranslations } from '../i18n';
import type { AppStateData } from '../data/demo';
import type { DeliveryStatus, LocaleCode } from '../types/domain';
import { addDays, formatShortDate, todayIsoDate } from '../utils/dates';
import { formatQtyMilli } from '../utils/money';

interface VendorRouteViewProps {
  state: AppStateData;
  locale: LocaleCode;
  onRecordDelivery: (params: {
    householdId: string;
    subscriptionId?: string;
    itemId: string;
    variantId: string;
    serviceDate: string;
    status: DeliveryStatus;
    scheduledQtyMilli: number;
    actualQtyMilli: number;
    note?: string;
    reason?: string;
  }) => void;
  onBulkMarkDelivered: (
    slots: Array<{
      householdId: string;
      subscriptionId?: string;
      itemId: string;
      variantId: string;
      serviceDate: string;
      scheduledQtyMilli: number;
    }>,
  ) => void;
  onDecidePause: (pauseId: string, decision: 'approved' | 'declined') => void;
  onDecideExtra: (extraId: string, decision: 'approved' | 'declined') => void;
  onAddExtra: (params: {
    householdId: string;
    itemId: string;
    variantId: string;
    date: string;
    qtyMilli: number;
    note?: string;
  }) => void;
  onOpenVoice: () => void;
}

export function VendorRouteView({
  state,
  locale,
  onRecordDelivery,
  onBulkMarkDelivered,
  onDecidePause,
  onDecideExtra,
  onAddExtra,
  onOpenVoice,
}: VendorRouteViewProps) {
  const t = getTranslations(locale);
  const [selectedDate, setSelectedDate] = useState(todayIsoDate());
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'unmarked' | 'exceptions'>('all');
  const [extraModalHh, setExtraModalHh] = useState<string | null>(null);
  const [extraItemId, setExtraItemId] = useState(state.items[0]?.id ?? '');
  const [extraQty, setExtraQty] = useState('1');
  const [extraNote, setExtraNote] = useState('');
  const [noteModal, setNoteModal] = useState<{
    householdId: string;
    subscriptionId?: string;
    itemId: string;
    variantId: string;
    scheduledQtyMilli: number;
    status: DeliveryStatus;
  } | null>(null);
  const [noteText, setNoteText] = useState('');
  const [shortQty, setShortQty] = useState('0.5');

  const routeStops = useMemo(() => {
    const ordered = [...state.households]
      .filter((h) => h.active)
      .sort((a, b) => a.routeOrder - b.routeOrder);

    return ordered.map((hh) => {
      const hhSubs = state.subscriptions.filter((s) => s.householdId === hh.id && s.active);
      const slots = hhSubs.flatMap((sub) =>
        expandSubscriptionRange(sub, selectedDate, selectedDate, {
          pauses: state.pauses,
          holidays: state.vendor.holidays,
        }).map((slot) => {
          const { item, variant } = getItemAndVariant(state.items, slot.itemId, slot.variantId);
          const events = state.ledgerEvents
            .filter(
              (e) =>
                e.payload.householdId === hh.id &&
                e.payload.serviceDate === selectedDate &&
                e.payload.itemId === slot.itemId &&
                e.payload.variantId === slot.variantId &&
                (!e.payload.subscriptionId || e.payload.subscriptionId === slot.subscriptionId),
            )
            .sort((a, b) => (a.hlc < b.hlc ? -1 : 1));
          const latest = events[events.length - 1];
          return {
            slot,
            itemName: locale === 'ta' ? item?.nameTa ?? slot.itemId : item?.nameEn ?? slot.itemId,
            variantLabel: locale === 'ta' ? variant?.labelTa ?? '' : variant?.labelEn ?? '',
            latestEvent: latest,
            status: latest ? latest.payload.status : slot.paused ? ('paused' as DeliveryStatus) : ('unmarked' as const),
          };
        }),
      );

      const dayExtras = state.extras.filter(
        (e) => e.householdId === hh.id && e.date === selectedDate && e.status === 'approved',
      );

      const hasUnmarked = slots.some((s) => s.status === 'unmarked');
      const hasException = slots.some(
        (s) => s.status === 'missed' || s.status === 'short' || s.status === 'quality_issue' || s.status === 'disputed',
      );

      return { hh, slots, dayExtras, hasUnmarked, hasException };
    });
  }, [state, selectedDate, locale]);

  const filteredStops = useMemo(() => {
    const q = search.trim().toLowerCase();
    return routeStops.filter((stop) => {
      if (filterMode === 'unmarked' && !stop.hasUnmarked) return false;
      if (filterMode === 'exceptions' && !stop.hasException) return false;
      if (!q) return true;
      return (
        stop.hh.name.toLowerCase().includes(q) ||
        (stop.hh.nameTa ?? '').toLowerCase().includes(q) ||
        stop.hh.streetLabel.toLowerCase().includes(q)
      );
    });
  }, [routeStops, search, filterMode]);

  const stats = useMemo(() => {
    let totalActive = 0;
    let marked = 0;
    let paused = 0;
    let exceptions = 0;
    for (const s of routeStops) {
      for (const sl of s.slots) {
        if (sl.status === 'paused') {
          paused++;
          continue;
        }
        totalActive++;
        if (sl.status !== 'unmarked') marked++;
        if (sl.status === 'missed' || sl.status === 'short' || sl.status === 'quality_issue') exceptions++;
      }
    }
    return { totalActive, marked, unmarked: Math.max(0, totalActive - marked), paused, exceptions };
  }, [routeStops]);

  const pendingPauses = state.pauses.filter((p) => p.status === 'pending');
  const pendingExtras = state.extras.filter((e) => e.status === 'pending');

  const handleBulkDeliver = () => {
    const unmarkedSlots = routeStops.flatMap((s) =>
      s.slots
        .filter((sl) => sl.status === 'unmarked')
        .map((sl) => ({
          householdId: s.hh.id,
          subscriptionId: sl.slot.subscriptionId,
          itemId: sl.slot.itemId,
          variantId: sl.slot.variantId,
          serviceDate: selectedDate,
          scheduledQtyMilli: sl.slot.scheduledQtyMilli,
        })),
    );
    if (unmarkedSlots.length > 0) {
      onBulkMarkDelivered(unmarkedSlots);
    }
  };

  const submitException = () => {
    if (!noteModal) return;
    const actualQty =
      noteModal.status === 'short'
        ? Math.max(0, Math.round((Number(shortQty) || 0.5) * 1000))
        : 0;
    onRecordDelivery({
      householdId: noteModal.householdId,
      subscriptionId: noteModal.subscriptionId,
      itemId: noteModal.itemId,
      variantId: noteModal.variantId,
      serviceDate: selectedDate,
      status: noteModal.status,
      scheduledQtyMilli: noteModal.scheduledQtyMilli,
      actualQtyMilli: actualQty,
      note: noteText || noteModal.status,
      reason: noteText || `Marked ${noteModal.status} on route`,
    });
    setNoteModal(null);
    setNoteText('');
  };

  const submitExtra = () => {
    if (!extraModalHh || !extraItemId) return;
    const item = state.items.find((i) => i.id === extraItemId);
    const variantId = item?.variants[0]?.id ?? '';
    const qtyMilli = Math.max(250, Math.round((Number(extraQty) || 1) * 1000));
    onAddExtra({
      householdId: extraModalHh,
      itemId: extraItemId,
      variantId,
      date: selectedDate,
      qtyMilli,
      note: extraNote,
    });
    setExtraModalHh(null);
    setExtraNote('');
    setExtraQty('1');
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t.route.title}</h1>
          <p className="page-sub">{t.route.subtitle}</p>
        </div>
        <div className="btn-row">
          <button className="btn btn-sm" onClick={() => setSelectedDate(addDays(selectedDate, -1))} aria-label="Previous day">
            <ChevronLeft size={18} />
          </button>
          <span className="btn btn-sm" style={{ cursor: 'default' }}>
            {formatShortDate(selectedDate, locale)}
          </span>
          <button className="btn btn-sm" onClick={() => setSelectedDate(addDays(selectedDate, 1))} aria-label="Next day">
            <ChevronRight size={18} />
          </button>
          <button className="btn btn-primary btn-sm" onClick={onOpenVoice}>
            <Mic size={16} /> {locale === 'ta' ? 'குரல்' : 'Voice'}
          </button>
        </div>
      </div>

      {/* End-of-route sweep summary */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <CheckCheck size={20} color="var(--primary)" /> {t.route.sweepTitle}
          </div>
          <button
            className="btn btn-ok btn-sm"
            onClick={handleBulkDeliver}
            disabled={stats.unmarked === 0}
          >
            <Check size={16} /> {t.route.markAll} ({stats.unmarked})
          </button>
        </div>

        <div className="kpi-grid">
          <div className="kpi-box">
            <div className="kpi-label">{t.common.delivered} / Marked</div>
            <div className="kpi-value" style={{ color: 'var(--ok)' }}>
              {stats.marked} / {stats.totalActive}
            </div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">{t.route.unmarked}</div>
            <div className="kpi-value" style={{ color: stats.unmarked > 0 ? 'var(--accent)' : 'var(--ok)' }}>
              {stats.unmarked}
            </div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">{t.common.paused}</div>
            <div className="kpi-value">{stats.paused}</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">{t.common.missed} / {t.common.short}</div>
            <div className="kpi-value" style={{ color: stats.exceptions > 0 ? 'var(--bad)' : 'var(--muted)' }}>
              {stats.exceptions}
            </div>
          </div>
        </div>

        {stats.unmarked === 0 && stats.totalActive > 0 && (
          <div className="notice-box notice-ok" style={{ marginTop: 10 }}>
            {t.route.allMarked}
          </div>
        )}
      </div>

      {/* Pending late pause / extra requests */}
      {(pendingPauses.length > 0 || pendingExtras.length > 0) && (
        <div className="card">
          <div className="card-title" style={{ marginBottom: 8 }}>
            <Clock size={18} color="var(--accent)" /> {t.route.pendingRequests} ({pendingPauses.length + pendingExtras.length})
          </div>
          {pendingPauses.map((p) => {
            const hh = state.households.find((h) => h.id === p.householdId);
            return (
              <div key={p.id} className="notice-box notice-warn" style={{ marginBottom: 8 }}>
                <div>
                  <strong>{locale === 'ta' ? hh?.nameTa ?? hh?.name : hh?.name}</strong> — {p.kind} ({p.startDate}
                  {p.endDate !== p.startDate ? ` → ${p.endDate}` : ''})
                  {p.reason ? ` · ${p.reason}` : ''}
                </div>
                <div className="btn-row">
                  <button className="btn btn-ok btn-sm" onClick={() => onDecidePause(p.id, 'approved')}>
                    {t.route.accept}
                  </button>
                  <button className="btn btn-bad-soft btn-sm" onClick={() => onDecidePause(p.id, 'declined')}>
                    {t.route.decline}
                  </button>
                </div>
              </div>
            );
          })}
          {pendingExtras.map((e) => {
            const hh = state.households.find((h) => h.id === e.householdId);
            return (
              <div key={e.id} className="notice-box notice-warn" style={{ marginBottom: 8 }}>
                <div>
                  <strong>{locale === 'ta' ? hh?.nameTa ?? hh?.name : hh?.name}</strong> — {t.common.extra} {formatQtyMilli(e.qtyMilli)} ({e.date})
                </div>
                <div className="btn-row">
                  <button className="btn btn-ok btn-sm" onClick={() => onDecideExtra(e.id, 'approved')}>
                    {t.route.accept}
                  </button>
                  <button className="btn btn-bad-soft btn-sm" onClick={() => onDecideExtra(e.id, 'declined')}>
                    {t.route.decline}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Search & filter controls */}
      <div className="btn-row" style={{ alignItems: 'center' }}>
        <div style={{ flex: 1, minWidth: 200, position: 'relative' }}>
          <Search size={16} style={{ position: 'absolute', left: 11, top: 14, color: 'var(--muted)' }} />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.common.search}
            style={{ width: '100%', paddingLeft: 34 }}
          />
        </div>
        <button
          className={`btn btn-sm ${filterMode === 'all' ? 'btn-primary' : ''}`}
          onClick={() => setFilterMode('all')}
        >
          {t.common.all} ({routeStops.length})
        </button>
        <button
          className={`btn btn-sm ${filterMode === 'unmarked' ? 'btn-primary' : ''}`}
          onClick={() => setFilterMode('unmarked')}
        >
          {t.route.unmarked}
        </button>
        <button
          className={`btn btn-sm ${filterMode === 'exceptions' ? 'btn-primary' : ''}`}
          onClick={() => setFilterMode('exceptions')}
        >
          <AlertTriangle size={14} /> {t.common.missed}
        </button>
      </div>

      {/* Route stops */}
      <div className="route-list">
        {filteredStops.map(({ hh, slots, dayExtras }) => {
          const allPaused = slots.length > 0 && slots.every((s) => s.status === 'paused');
          const allDone = slots.length > 0 && slots.every((s) => s.status === 'delivered' || s.status === 'paused');
          const anyMissed = slots.some((s) => s.status === 'missed' || s.status === 'quality_issue');

          return (
            <div
              key={hh.id}
              className={`route-stop ${allPaused ? 'paused' : anyMissed ? 'missed' : allDone ? 'done' : ''}`}
            >
              <div className="route-stop-top">
                <div>
                  <div className="route-name">
                    #{hh.routeOrder} · {locale === 'ta' ? hh.nameTa ?? hh.name : hh.name}
                  </div>
                  <div className="route-meta">
                    {hh.streetLabel}
                    {!hh.hasApp && (
                      <span className="badge badge-muted" style={{ marginLeft: 6 }}>
                        WhatsApp / PDF
                      </span>
                    )}
                    {hh.prepaidEnabled && (
                      <span className="badge badge-info" style={{ marginLeft: 6 }}>
                        Prepaid
                      </span>
                    )}
                  </div>
                  {hh.specialNotes && (
                    <div className="route-meta" style={{ color: 'var(--accent)', fontWeight: 700, marginTop: 2 }}>
                      {hh.specialNotes}
                    </div>
                  )}
                </div>
                <button className="btn btn-sm" onClick={() => setExtraModalHh(hh.id)}>
                  <Plus size={16} /> {t.route.extraBtn}
                </button>
              </div>

              {slots.map((sl) => (
                <div
                  key={sl.slot.subscriptionId}
                  style={{
                    borderTop: '1px solid var(--border)',
                    paddingTop: 8,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <div>
                      <strong>
                        {sl.itemName} · {sl.variantLabel}
                      </strong>{' '}
                      <span className="badge badge-info">
                        × {formatQtyMilli(sl.latestEvent ? sl.latestEvent.payload.actualQtyMilli : sl.slot.scheduledQtyMilli)}
                      </span>
                    </div>
                    {sl.status === 'paused' ? (
                      <span className="badge badge-muted">
                        <PauseCircle size={13} /> {t.common.paused} {sl.slot.pauseReason ? `(${sl.slot.pauseReason})` : ''}
                      </span>
                    ) : sl.status === 'delivered' ? (
                      <span className="badge badge-ok">
                        <Check size={13} /> {t.common.delivered}
                      </span>
                    ) : sl.status === 'missed' || sl.status === 'quality_issue' ? (
                      <span className="badge badge-bad">
                        <XCircle size={13} /> {t.common[sl.status]}
                      </span>
                    ) : sl.status === 'short' ? (
                      <span className="badge badge-warn">{t.common.short}</span>
                    ) : (
                      <span className="badge badge-warn">{t.route.unmarked}</span>
                    )}
                  </div>

                  {sl.status !== 'paused' && (
                    <div className="route-actions">
                      <button
                        className={`btn btn-sm ${sl.status === 'delivered' ? 'btn-ok' : 'btn-ok-soft'}`}
                        onClick={() =>
                          onRecordDelivery({
                            householdId: hh.id,
                            subscriptionId: sl.slot.subscriptionId,
                            itemId: sl.slot.itemId,
                            variantId: sl.slot.variantId,
                            serviceDate: selectedDate,
                            status: 'delivered',
                            scheduledQtyMilli: sl.slot.scheduledQtyMilli,
                            actualQtyMilli: sl.slot.scheduledQtyMilli,
                          })
                        }
                      >
                        <Check size={16} /> {t.route.markDelivered}
                      </button>
                      <button
                        className="btn btn-sm btn-bad-soft"
                        onClick={() => {
                          setNoteText('');
                          setNoteModal({
                            householdId: hh.id,
                            subscriptionId: sl.slot.subscriptionId,
                            itemId: sl.slot.itemId,
                            variantId: sl.slot.variantId,
                            scheduledQtyMilli: sl.slot.scheduledQtyMilli,
                            status: 'missed',
                          });
                        }}
                      >
                        {t.route.notHome}
                      </button>
                      <button
                        className="btn btn-sm btn-warn-soft"
                        onClick={() => {
                          setShortQty('0.5');
                          setNoteText('');
                          setNoteModal({
                            householdId: hh.id,
                            subscriptionId: sl.slot.subscriptionId,
                            itemId: sl.slot.itemId,
                            variantId: sl.slot.variantId,
                            scheduledQtyMilli: sl.slot.scheduledQtyMilli,
                            status: 'short',
                          });
                        }}
                      >
                        {t.route.shortBtn}
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => {
                          setNoteText('');
                          setNoteModal({
                            householdId: hh.id,
                            subscriptionId: sl.slot.subscriptionId,
                            itemId: sl.slot.itemId,
                            variantId: sl.slot.variantId,
                            scheduledQtyMilli: sl.slot.scheduledQtyMilli,
                            status: 'quality_issue',
                          });
                        }}
                      >
                        {t.route.qualityBtn}
                      </button>
                    </div>
                  )}
                </div>
              ))}

              {dayExtras.length > 0 && (
                <div className="route-meta">
                  {dayExtras.map((e) => {
                    const it = state.items.find((i) => i.id === e.itemId);
                    return (
                      <span key={e.id} className="badge badge-warn" style={{ marginRight: 6 }}>
                        +{formatQtyMilli(e.qtyMilli)} {locale === 'ta' ? it?.nameTa ?? e.itemId : it?.nameEn ?? e.itemId} ({t.common.extra})
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Exception note modal */}
      {noteModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel">
            <h3 className="card-title" style={{ marginBottom: 10 }}>
              {t.common[noteModal.status]} — {selectedDate}
            </h3>
            {noteModal.status === 'short' && (
              <div className="field">
                <label>{t.common.qty} (actual delivered)</label>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={shortQty}
                  onChange={(e) => setShortQty(e.target.value)}
                />
              </div>
            )}
            <div className="field">
              <label>{t.common.reason} / {t.common.note}</label>
              <textarea
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder={locale === 'ta' ? 'காரணம் எழுதவும்...' : 'Enter visible reason / note...'}
              />
            </div>
            <div className="btn-row">
              <button className="btn btn-primary" onClick={submitException}>
                {t.common.save}
              </button>
              <button className="btn" onClick={() => setNoteModal(null)}>
                {t.common.cancel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Extra order modal */}
      {extraModalHh && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel">
            <h3 className="card-title" style={{ marginBottom: 10 }}>
              {t.route.addExtraTitle} — {selectedDate}
            </h3>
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
            <div className="field">
              <label>{t.common.qty}</label>
              <input type="number" min="0.5" step="0.5" value={extraQty} onChange={(e) => setExtraQty(e.target.value)} />
            </div>
            <div className="field">
              <label>{t.common.note}</label>
              <input value={extraNote} onChange={(e) => setExtraNote(e.target.value)} />
            </div>
            <div className="btn-row">
              <button className="btn btn-primary" onClick={submitExtra}>
                {t.common.save}
              </button>
              <button className="btn" onClick={() => setExtraModalHh(null)}>
                {t.common.cancel}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
