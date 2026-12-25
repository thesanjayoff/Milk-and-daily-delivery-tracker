import { useCallback, useEffect, useState } from 'react';
import { APP_CONFIG } from '../config/app';
import { createDemoState, type AppStateData } from '../data/demo';
import {
  generateHighEntropyToken,
  generateHumanInviteCode,
  loadEncryptedLocalState,
  saveEncryptedLocalState,
  sha256Hex,
  wipeEncryptedLocalState,
} from '../modules/crypto';
import { appendLedgerEvent, canTransitionStatement, generateEventId } from '../modules/ledger';
import type {
  AppSettings,
  AuditEntry,
  CatalogueItem,
  DeliveryStatus,
  DisputeFlag,
  ExtraOrder,
  Household,
  PauseOrChange,
  PaymentMode,
  RateEntry,
  StatementStatus,
  Subscription,
  UserRole,
  VendorHoliday,
} from '../types/domain';
import { addDays, isAfterPreviousDayCutoff, todayIsoDate } from '../utils/dates';
import { sanitizeText } from '../utils/sanitize';

const STORAGE_KEY = 'app-state';

function makeAudit(
  actorId: string,
  actorRole: UserRole,
  category: AuditEntry['category'],
  summary: string,
  targetId?: string,
): AuditEntry {
  return {
    id: generateEventId('aud'),
    timestamp: new Date().toISOString(),
    actorId,
    actorRole,
    category,
    summary: sanitizeText(summary, 280),
    targetId,
  };
}

export function useAppState() {
  const [state, setState] = useState<AppStateData>(() => createDemoState());
  const [hydrated, setHydrated] = useState(false);

  // Load encrypted state from IndexedDB on mount
  useEffect(() => {
    let alive = true;
    loadEncryptedLocalState<AppStateData>(APP_CONFIG.storageDbName, APP_CONFIG.storageVersion, STORAGE_KEY)
      .then((loaded) => {
        if (alive && loaded && loaded.version === 1) {
          setState(loaded);
        }
      })
      .finally(() => {
        if (alive) setHydrated(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Persist encrypted state after hydration whenever it changes
  useEffect(() => {
    if (!hydrated) return;
    void saveEncryptedLocalState(APP_CONFIG.storageDbName, APP_CONFIG.storageVersion, STORAGE_KEY, state);
  }, [state, hydrated]);

  const actorIdForRole = (s: AppStateData): string => {
    if (s.settings.activeRole === 'vendor_owner') return s.vendor.id;
    if (s.settings.activeRole === 'vendor_helper') return s.vendor.helpers[0]?.id ?? 'helper_1';
    return `u_${s.settings.activeHouseholdId}`;
  };

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setState((prev) => {
      const nextAudit =
        patch.activeRole && patch.activeRole !== prev.settings.activeRole
          ? [makeAudit(actorIdForRole(prev), prev.settings.activeRole, 'permission_change', `Switched view role to ${patch.activeRole}`), ...prev.auditLog]
          : prev.auditLog;
      return {
        ...prev,
        settings: { ...prev.settings, ...patch },
        auditLog: nextAudit.slice(0, 300),
      };
    });
  }, []);

  const recordDeliveryEvent = useCallback(
    (params: {
      householdId: string;
      subscriptionId?: string;
      itemId: string;
      variantId: string;
      serviceDate: string;
      status: DeliveryStatus;
      scheduledQtyMilli: number;
      actualQtyMilli: number;
      overrideRatePaise?: number;
      note?: string;
      photoDataUrl?: string;
      reason?: string;
      isCorrection?: boolean;
      supersedesId?: string;
    }) => {
      setState((prev) => {
        const actorId = actorIdForRole(prev);
        const existingForSlot = prev.ledgerEvents
          .filter(
            (e) =>
              e.payload.householdId === params.householdId &&
              e.payload.serviceDate === params.serviceDate &&
              e.payload.itemId === params.itemId &&
              e.payload.variantId === params.variantId &&
              (params.subscriptionId ? e.payload.subscriptionId === params.subscriptionId : true),
          )
          .sort((a, b) => (a.hlc < b.hlc ? -1 : 1));

        const latestExisting = existingForSlot[existingForSlot.length - 1];
        const today = todayIsoDate();
        const isPastEdit = params.serviceDate < today && Boolean(latestExisting);
        const shouldCorrect = params.isCorrection || Boolean(params.supersedesId) || isPastEdit;
        const supersedesId = params.supersedesId ?? (shouldCorrect ? latestExisting?.id : undefined);

        const nextLog = appendLedgerEvent(prev.ledgerEvents, {
          streamId: params.householdId,
          deviceId: prev.deviceId,
          type: shouldCorrect && supersedesId ? 'correction' : 'delivery',
          actorId,
          actorRole: prev.settings.activeRole,
          effectiveDate: params.serviceDate,
          supersedesId: shouldCorrect && supersedesId ? supersedesId : undefined,
          reason:
            sanitizeText(params.reason ?? params.note ?? (shouldCorrect ? 'Manual correction recorded' : ''), 200) ||
            (shouldCorrect ? 'Correction recorded' : undefined),
          payload: {
            householdId: params.householdId,
            vendorId: prev.vendor.id,
            subscriptionId: params.subscriptionId,
            itemId: params.itemId,
            variantId: params.variantId,
            serviceDate: params.serviceDate,
            status: params.status,
            scheduledQtyMilli: params.scheduledQtyMilli,
            actualQtyMilli: params.actualQtyMilli,
            overrideRatePaise: params.overrideRatePaise,
            note: params.note ? sanitizeText(params.note, 200) : undefined,
            photoDataUrl: params.photoDataUrl,
            reason: params.reason ? sanitizeText(params.reason, 200) : undefined,
            isCorrection: shouldCorrect && Boolean(supersedesId),
          },
        });

        const nextAudit = shouldCorrect
          ? [
              makeAudit(
                actorId,
                prev.settings.activeRole,
                'correction',
                `Correction for ${params.householdId} on ${params.serviceDate}: ${params.status}`,
                nextLog[nextLog.length - 1].id,
              ),
              ...prev.auditLog,
            ]
          : prev.auditLog;

        return { ...prev, ledgerEvents: nextLog, auditLog: nextAudit.slice(0, 300) };
      });
    },
    [],
  );

  const bulkMarkDelivered = useCallback(
    (
      slots: Array<{
        householdId: string;
        subscriptionId?: string;
        itemId: string;
        variantId: string;
        serviceDate: string;
        scheduledQtyMilli: number;
      }>,
    ) => {
      setState((prev) => {
        const actorId = actorIdForRole(prev);
        let nextLog = prev.ledgerEvents;
        for (const s of slots) {
          const exists = nextLog.some(
            (e) =>
              e.payload.householdId === s.householdId &&
              e.payload.serviceDate === s.serviceDate &&
              e.payload.itemId === s.itemId &&
              e.payload.variantId === s.variantId,
          );
          if (exists) continue;
          nextLog = appendLedgerEvent(nextLog, {
            streamId: s.householdId,
            deviceId: prev.deviceId,
            type: 'delivery',
            actorId,
            actorRole: prev.settings.activeRole,
            effectiveDate: s.serviceDate,
            payload: {
              householdId: s.householdId,
              vendorId: prev.vendor.id,
              subscriptionId: s.subscriptionId,
              itemId: s.itemId,
              variantId: s.variantId,
              serviceDate: s.serviceDate,
              status: 'delivered',
              scheduledQtyMilli: s.scheduledQtyMilli,
              actualQtyMilli: s.scheduledQtyMilli,
            },
          });
        }
        return { ...prev, ledgerEvents: nextLog };
      });
    },
    [],
  );

  const addPauseOrChange = useCallback(
    (params: {
      householdId: string;
      subscriptionId?: string;
      kind: 'pause' | 'qty_change';
      startDate: string;
      endDate: string;
      overrideQtyMilli?: number;
      reason?: string;
    }) => {
      setState((prev) => {
        const nowIso = new Date().toISOString();
        const isVendor = prev.settings.activeRole === 'vendor_owner' || prev.settings.activeRole === 'vendor_helper';
        const isLate = !isVendor && isAfterPreviousDayCutoff(params.startDate, prev.vendor.pauseCutoffHHMM, nowIso);
        const rec: PauseOrChange = {
          id: generateEventId('pause'),
          vendorId: prev.vendor.id,
          householdId: params.householdId,
          subscriptionId: params.subscriptionId,
          kind: params.kind,
          startDate: params.startDate,
          endDate: params.endDate,
          overrideQtyMilli: params.overrideQtyMilli,
          reason: params.reason ? sanitizeText(params.reason, 200) : undefined,
          requestedById: actorIdForRole(prev),
          requestedByRole: prev.settings.activeRole,
          requestedAt: nowIso,
          isLateRequest: isLate,
          status: isLate ? 'pending' : 'approved',
        };
        return { ...prev, pauses: [rec, ...prev.pauses] };
      });
    },
    [],
  );

  const decidePauseRequest = useCallback((pauseId: string, decision: 'approved' | 'declined', note?: string) => {
    setState((prev) => ({
      ...prev,
      pauses: prev.pauses.map((p) =>
        p.id === pauseId
          ? {
              ...p,
              status: decision,
              decidedById: actorIdForRole(prev),
              decidedAt: new Date().toISOString(),
              decisionNote: note ? sanitizeText(note, 160) : undefined,
            }
          : p,
      ),
    }));
  }, []);

  const addExtraOrder = useCallback(
    (params: {
      householdId: string;
      itemId: string;
      variantId: string;
      date: string;
      qtyMilli: number;
      overrideRatePaise?: number;
      note?: string;
    }) => {
      setState((prev) => {
        const nowIso = new Date().toISOString();
        const isVendor = prev.settings.activeRole === 'vendor_owner' || prev.settings.activeRole === 'vendor_helper';
        const isLate = !isVendor && isAfterPreviousDayCutoff(params.date, prev.vendor.orderCutoffHHMM, nowIso);
        const extra: ExtraOrder = {
          id: generateEventId('extra'),
          vendorId: prev.vendor.id,
          householdId: params.householdId,
          itemId: params.itemId,
          variantId: params.variantId,
          date: params.date,
          qtyMilli: params.qtyMilli,
          overrideRatePaise: params.overrideRatePaise,
          note: params.note ? sanitizeText(params.note, 200) : undefined,
          requestedById: actorIdForRole(prev),
          requestedByRole: prev.settings.activeRole,
          requestedAt: nowIso,
          isLateRequest: isLate,
          status: isLate ? 'pending' : 'approved',
        };
        return { ...prev, extras: [extra, ...prev.extras] };
      });
    },
    [],
  );

  const decideExtraRequest = useCallback((extraId: string, decision: 'approved' | 'declined') => {
    setState((prev) => ({
      ...prev,
      extras: prev.extras.map((e) => (e.id === extraId ? { ...e, status: decision } : e)),
    }));
  }, []);

  const raiseDispute = useCallback(
    (params: {
      householdId: string;
      serviceDate: string;
      itemId: string;
      variantId: string;
      claimedStatus: DeliveryStatus;
      claimedQtyMilli: number;
      note: string;
      photoDataUrl?: string;
    }) => {
      setState((prev) => {
        const month = params.serviceDate.slice(0, 7);
        const disp: DisputeFlag = {
          id: generateEventId('disp'),
          vendorId: prev.vendor.id,
          householdId: params.householdId,
          month,
          serviceDate: params.serviceDate,
          itemId: params.itemId,
          variantId: params.variantId,
          raisedById: actorIdForRole(prev),
          raisedByRole: prev.settings.activeRole,
          raisedAt: new Date().toISOString(),
          claimedStatus: params.claimedStatus,
          claimedQtyMilli: params.claimedQtyMilli,
          note: sanitizeText(params.note, 300),
          photoDataUrl: params.photoDataUrl,
          status: 'open',
        };
        const key = `${prev.vendor.id}::${params.householdId}::${month}`;
        const curStatus = prev.statementStatuses[key] ?? 'draft';
        const nextStatus = curStatus === 'locked' ? curStatus : 'disputed';
        return {
          ...prev,
          disputes: [disp, ...prev.disputes],
          statementStatuses: { ...prev.statementStatuses, [key]: nextStatus },
        };
      });
    },
    [],
  );

  const resolveDispute = useCallback(
    (disputeId: string, action: 'accept_correction' | 'respond', note: string) => {
      setState((prev) => {
        const disp = prev.disputes.find((d) => d.id === disputeId);
        if (!disp) return prev;
        const actorId = actorIdForRole(prev);
        let nextLog = prev.ledgerEvents;
        let correctionEventId: string | undefined;

        if (action === 'accept_correction') {
          const prevEvent = [...prev.ledgerEvents]
            .reverse()
            .find(
              (e) =>
                e.payload.householdId === disp.householdId &&
                e.payload.serviceDate === disp.serviceDate &&
                e.payload.itemId === disp.itemId &&
                e.payload.variantId === disp.variantId,
            );

          nextLog = appendLedgerEvent(nextLog, {
            streamId: disp.householdId,
            deviceId: prev.deviceId,
            type: prevEvent ? 'correction' : 'delivery',
            actorId,
            actorRole: prev.settings.activeRole,
            effectiveDate: disp.serviceDate,
            supersedesId: prevEvent?.id,
            reason: sanitizeText(note || `Dispute accepted: ${disp.note}`, 240),
            payload: {
              householdId: disp.householdId,
              vendorId: disp.vendorId,
              itemId: disp.itemId,
              variantId: disp.variantId,
              serviceDate: disp.serviceDate,
              status: disp.claimedStatus,
              scheduledQtyMilli: 1000,
              actualQtyMilli: disp.claimedQtyMilli,
              note: sanitizeText(note || 'Accepted household flag', 200),
              isCorrection: true,
            },
          });
          correctionEventId = nextLog[nextLog.length - 1].id;
        }

        const nextDisputes = prev.disputes.map((d) =>
          d.id === disputeId
            ? {
                ...d,
                status: action === 'accept_correction' ? ('accepted' as const) : ('responded' as const),
                vendorResponseNote: sanitizeText(note, 240),
                resolvedAt: new Date().toISOString(),
                resolvedById: actorId,
                correctionEventId,
              }
            : d,
        );

        const nextAudit = [
          makeAudit(
            actorId,
            prev.settings.activeRole,
            'correction',
            `Dispute ${action === 'accept_correction' ? 'accepted with correction' : 'responded'} for ${disp.householdId} (${disp.serviceDate})`,
            disputeId,
          ),
          ...prev.auditLog,
        ];

        return {
          ...prev,
          ledgerEvents: nextLog,
          disputes: nextDisputes,
          auditLog: nextAudit.slice(0, 300),
        };
      });
    },
    [],
  );

  const updateStatementStatus = useCallback((householdId: string, month: string, next: StatementStatus) => {
    setState((prev) => {
      const key = `${prev.vendor.id}::${householdId}::${month}`;
      const current = prev.statementStatuses[key] ?? 'draft';
      if (current !== next && !canTransitionStatement(current, next)) {
        return prev;
      }
      const actorId = actorIdForRole(prev);
      const nowIso = new Date().toISOString();
      const prevMeta = prev.statementMeta[key] ?? {};
      const nextMeta = {
        ...prevMeta,
        ...(next === 'confirmed' && prev.settings.activeRole.startsWith('household')
          ? { confirmedByHouseholdAt: nowIso, confirmedByHouseholdId: actorId }
          : {}),
        ...(next === 'confirmed' && prev.settings.activeRole.startsWith('vendor')
          ? { confirmedByVendorAt: nowIso, confirmedByVendorId: actorId }
          : {}),
        ...(next === 'locked' ? { lockedAt: nowIso } : {}),
      };
      return {
        ...prev,
        statementStatuses: { ...prev.statementStatuses, [key]: next },
        statementMeta: { ...prev.statementMeta, [key]: nextMeta },
        auditLog: [
          makeAudit(actorId, prev.settings.activeRole, 'statement', `Statement ${month} for ${householdId} → ${next}`, key),
          ...prev.auditLog,
        ].slice(0, 300),
      };
    });
  }, []);

  const recordPayment = useCallback(
    (params: {
      householdId: string;
      amountPaise: number;
      mode: PaymentMode;
      date: string;
      isAdvanceTopUp?: boolean;
      isDeposit?: boolean;
      referenceNote?: string;
    }) => {
      setState((prev) => {
        const isVendor = prev.settings.activeRole.startsWith('vendor');
        const actorId = actorIdForRole(prev);
        const nowIso = new Date().toISOString();
        const payment = {
          id: generateEventId('pay'),
          vendorId: prev.vendor.id,
          householdId: params.householdId,
          date: params.date,
          amountPaise: params.amountPaise,
          mode: params.mode,
          isAdvanceTopUp: params.isAdvanceTopUp,
          isDeposit: params.isDeposit,
          referenceNote: params.referenceNote ? sanitizeText(params.referenceNote, 180) : undefined,
          recordedById: actorId,
          recordedByRole: prev.settings.activeRole,
          recordedAt: nowIso,
          vendorConfirmed: isVendor,
          vendorConfirmedAt: isVendor ? nowIso : undefined,
          vendorConfirmedById: isVendor ? actorId : undefined,
        };
        return {
          ...prev,
          payments: [payment, ...prev.payments],
          auditLog: [
            makeAudit(actorId, prev.settings.activeRole, 'payment', `Payment note (${params.mode}) recorded for ${params.householdId}`, payment.id),
            ...prev.auditLog,
          ].slice(0, 300),
        };
      });
    },
    [],
  );

  const confirmPaymentReceipt = useCallback((paymentId: string) => {
    setState((prev) => ({
      ...prev,
      payments: prev.payments.map((p) =>
        p.id === paymentId
          ? {
              ...p,
              vendorConfirmed: true,
              vendorConfirmedAt: new Date().toISOString(),
              vendorConfirmedById: actorIdForRole(prev),
            }
          : p,
      ),
    }));
  }, []);

  const addRateChange = useCallback(
    (params: { itemId: string; variantId: string; ratePaise: number; effectiveFrom: string; reason: string }) => {
      setState((prev) => {
        const actorId = actorIdForRole(prev);
        const rate: RateEntry = {
          id: generateEventId('rate'),
          itemId: params.itemId,
          variantId: params.variantId,
          ratePaise: params.ratePaise,
          effectiveFrom: params.effectiveFrom,
          enteredById: actorId,
          enteredByRole: prev.settings.activeRole,
          createdAt: new Date().toISOString(),
          noticeTextEn: sanitizeText(params.reason, 200),
          noticeTextTa: sanitizeText(params.reason, 200),
          acknowledgedByHouseholdIds: [],
          reason: sanitizeText(params.reason, 200),
        };
        return {
          ...prev,
          rates: [...prev.rates, rate],
          auditLog: [
            makeAudit(actorId, prev.settings.activeRole, 'rate_change', `Rate updated for ${params.itemId} effective ${params.effectiveFrom}`, rate.id),
            ...prev.auditLog,
          ].slice(0, 300),
        };
      });
    },
    [],
  );

  const acknowledgeRate = useCallback((rateId: string, householdId: string) => {
    setState((prev) => ({
      ...prev,
      rates: prev.rates.map((r) =>
        r.id === rateId && !r.acknowledgedByHouseholdIds.includes(householdId)
          ? { ...r, acknowledgedByHouseholdIds: [...r.acknowledgedByHouseholdIds, householdId] }
          : r,
      ),
    }));
  }, []);

  const addVendorHoliday = useCallback((holiday: Omit<VendorHoliday, 'id' | 'createdAt' | 'createdById'>) => {
    setState((prev) => ({
      ...prev,
      vendor: {
        ...prev.vendor,
        holidays: [
          {
            ...holiday,
            id: generateEventId('hol'),
            createdAt: new Date().toISOString(),
            createdById: actorIdForRole(prev),
          },
          ...prev.vendor.holidays,
        ],
      },
    }));
  }, []);

  const addCatalogueItem = useCallback((item: Omit<CatalogueItem, 'id' | 'vendorId'>, initialRatePaise: number) => {
    setState((prev) => {
      const id = generateEventId('item');
      const full: CatalogueItem = { ...item, id, vendorId: prev.vendor.id };
      const today = todayIsoDate();
      const firstVariant = item.variants[0];
      const newRate: RateEntry | null = firstVariant
        ? {
            id: generateEventId('rate'),
            itemId: id,
            variantId: firstVariant.id,
            ratePaise: initialRatePaise,
            effectiveFrom: today,
            enteredById: actorIdForRole(prev),
            enteredByRole: prev.settings.activeRole,
            createdAt: new Date().toISOString(),
            acknowledgedByHouseholdIds: [],
          }
        : null;
      return {
        ...prev,
        items: [...prev.items, full],
        rates: newRate ? [...prev.rates, newRate] : prev.rates,
      };
    });
  }, []);

  const addHousehold = useCallback(
    (params: { name: string; streetLabel: string; phone?: string; hasApp: boolean; itemId: string; variantId: string; qtyMilli: number }) => {
      setState((prev) => {
        const id = `hh_${generateHighEntropyToken(6)}`;
        const today = todayIsoDate();
        const hh: Household = {
          id,
          vendorId: prev.vendor.id,
          name: sanitizeText(params.name, 80),
          streetLabel: sanitizeText(params.streetLabel, 80),
          routeOrder: prev.households.length + 1,
          phone: params.phone ? sanitizeText(params.phone, 20) : undefined,
          hasApp: params.hasApp,
          preferredLanguage: prev.settings.locale,
          members: [{ id: `u_${id}`, name: sanitizeText(params.name, 80), role: 'household_owner' }],
          openingBalancePaise: 0,
          depositPaise: 0,
          prepaidEnabled: false,
          prepaidLowThresholdPaise: 20000,
          inviteCode: generateHumanInviteCode(),
          inviteExpiresAt: addDays(today, 3) + 'T23:59:59Z',
          active: true,
          createdAt: new Date().toISOString(),
        };
        const sub: Subscription = {
          id: generateEventId('sub'),
          vendorId: prev.vendor.id,
          householdId: id,
          itemId: params.itemId,
          variantId: params.variantId,
          qtyMilli: params.qtyMilli,
          schedule: { frequency: 'daily' },
          startDate: today,
          deliverySlot: prev.vendor.deliveryWindows[0] ?? '06:00–07:30',
          depositPaise: 0,
          active: true,
        };
        return {
          ...prev,
          households: [...prev.households, hh],
          subscriptions: [...prev.subscriptions, sub],
        };
      });
    },
    [],
  );

  const regenerateInviteCode = useCallback((householdId: string) => {
    setState((prev) => ({
      ...prev,
      households: prev.households.map((h) =>
        h.id === householdId
          ? {
              ...h,
              inviteCode: generateHumanInviteCode(),
              inviteExpiresAt: addDays(todayIsoDate(), 3) + 'T23:59:59Z',
              inviteRevoked: false,
            }
          : h,
      ),
    }));
  }, []);

  const revokeInviteCode = useCallback((householdId: string) => {
    setState((prev) => ({
      ...prev,
      households: prev.households.map((h) => (h.id === householdId ? { ...h, inviteRevoked: true, inviteCode: undefined } : h)),
    }));
  }, []);

  const logPoliteReminderSent = useCallback((householdId: string, dateIso: string) => {
    setState((prev) => {
      const existing = prev.settings.lastPoliteReminderDates[householdId] ?? [];
      return {
        ...prev,
        settings: {
          ...prev.settings,
          lastPoliteReminderDates: {
            ...prev.settings.lastPoliteReminderDates,
            [householdId]: [...existing, dateIso],
          },
        },
      };
    });
  }, []);

  const setAppLockPin = useCallback(async (pin: string | null) => {
    if (!pin) {
      setState((prev) => ({
        ...prev,
        appLockSalt: undefined,
        appLockHash: undefined,
        settings: { ...prev.settings, appLockEnabled: false },
      }));
      return;
    }
    const salt = generateHighEntropyToken(12);
    const hash = await sha256Hex(`${salt}:${pin}`);
    setState((prev) => ({
      ...prev,
      appLockSalt: salt,
      appLockHash: hash,
      settings: { ...prev.settings, appLockEnabled: true },
    }));
  }, []);

  const verifyAppLockPin = useCallback(
    async (pin: string): Promise<boolean> => {
      if (!state.appLockSalt || !state.appLockHash) return true;
      const candidate = await sha256Hex(`${state.appLockSalt}:${pin}`);
      return candidate === state.appLockHash;
    },
    [state.appLockSalt, state.appLockHash],
  );

  const replaceStateFromRestore = useCallback((restored: AppStateData) => {
    setState(restored);
  }, []);

  const resetToFreshDemo = useCallback(() => {
    setState(createDemoState());
  }, []);

  const wipeAllData = useCallback(async () => {
    await wipeEncryptedLocalState(APP_CONFIG.storageDbName, APP_CONFIG.storageVersion);
    setState(createDemoState());
  }, []);

  const updateVendorProfile = useCallback((patch: Partial<AppStateData['vendor']>) => {
    setState((prev) => ({ ...prev, vendor: { ...prev.vendor, ...patch } }));
  }, []);

  return {
    state,
    hydrated,
    updateSettings,
    updateVendorProfile,
    recordDeliveryEvent,
    bulkMarkDelivered,
    addPauseOrChange,
    decidePauseRequest,
    addExtraOrder,
    decideExtraRequest,
    raiseDispute,
    resolveDispute,
    updateStatementStatus,
    recordPayment,
    confirmPaymentReceipt,
    addRateChange,
    acknowledgeRate,
    addVendorHoliday,
    addCatalogueItem,
    addHousehold,
    regenerateInviteCode,
    revokeInviteCode,
    logPoliteReminderSent,
    setAppLockPin,
    verifyAppLockPin,
    replaceStateFromRestore,
    resetToFreshDemo,
    wipeAllData,
  };
}
