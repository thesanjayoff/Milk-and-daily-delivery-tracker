/**
 * Reusable append-only event ledger & statement confirmation state machine.
 * Designed so any daily-record or khata project can reuse it directly.
 *
 * Invariants:
 * 1. Events are immutable once appended. Never overwrite or delete an existing event.
 * 2. Corrections append a new event with `supersedesId` pointing to the prior event ID,
 *    carrying who, when, and why.
 * 3. Merging event logs from offline devices is commutative, associative, and idempotent
 *    by unique `id`.
 */

import type { StatementStatus, UserRole } from '../../types/domain';

export interface LedgerEvent<TPayload = unknown> {
  id: string;
  streamId: string;
  deviceId: string;
  /** Monotonic wall-clock + counter hybrid logical clock string for deterministic total ordering. */
  hlc: string;
  type: 'delivery' | 'correction' | 'payment' | 'rate_change' | 'pause' | 'extra' | 'dispute' | 'statement_lock' | 'audit';
  actorId: string;
  actorRole: UserRole;
  recordedAt: string; // ISO-8601
  effectiveDate: string; // YYYY-MM-DD
  /** If this event corrects or supersedes an earlier event, reference its ID explicitly. */
  supersedesId?: string;
  reason?: string;
  payload: TPayload;
  prevHash: string;
  hash: string;
}

/**
 * Deterministic, synchronous FNV-1a + mixing 64-bit hex digest for fast chain integrity
 * checks in both browser & Node without async overhead. (Use SHA-256 via Web Crypto for
 * cryptographic E2EE envelopes and signatures.)
 */
export function computeCanonicalDigest(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export function generateEventId(prefix = 'evt'): string {
  const bytes = new Uint8Array(12);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now().toString(36)}_${hex}`;
}

export function makeHlc(lastHlc: string | undefined, deviceId: string, nowMs = Date.now()): string {
  let prevMs = 0;
  let prevCounter = 0;
  if (lastHlc) {
    const [msPart, ctrPart] = lastHlc.split(':');
    prevMs = Number(msPart) || 0;
    prevCounter = Number(ctrPart) || 0;
  }
  if (nowMs > prevMs) {
    return `${String(nowMs).padStart(15, '0')}:${String(0).padStart(6, '0')}:${deviceId}`;
  }
  return `${String(prevMs).padStart(15, '0')}:${String(prevCounter + 1).padStart(6, '0')}:${deviceId}`;
}

export function computeEventHash<TPayload>(event: Omit<LedgerEvent<TPayload>, 'hash'>): string {
  const material = stableStringify({
    id: event.id,
    streamId: event.streamId,
    deviceId: event.deviceId,
    hlc: event.hlc,
    type: event.type,
    actorId: event.actorId,
    actorRole: event.actorRole,
    recordedAt: event.recordedAt,
    effectiveDate: event.effectiveDate,
    supersedesId: event.supersedesId ?? null,
    reason: event.reason ?? null,
    payload: event.payload,
    prevHash: event.prevHash,
  });
  return computeCanonicalDigest(material);
}

export function appendLedgerEvent<TPayload>(
  log: ReadonlyArray<LedgerEvent<TPayload>>,
  input: {
    id?: string;
    streamId: string;
    deviceId: string;
    type: LedgerEvent<TPayload>['type'];
    actorId: string;
    actorRole: UserRole;
    effectiveDate: string;
    recordedAt?: string;
    supersedesId?: string;
    reason?: string;
    payload: TPayload;
  },
): LedgerEvent<TPayload>[] {
  if (input.type === 'correction' && !input.supersedesId) {
    throw new Error('Correction events must specify supersedesId pointing to the original event.');
  }
  if (input.type === 'correction' && (!input.reason || input.reason.trim().length < 2)) {
    throw new Error('Correction events must include a visible reason.');
  }

  const streamEvents = log.filter((e) => e.streamId === input.streamId);
  const lastEvent = streamEvents[streamEvents.length - 1];
  const prevHash = lastEvent?.hash ?? 'GENESIS';
  const lastHlc = log.reduce<string | undefined>((acc, e) => (!acc || e.hlc > acc ? e.hlc : acc), undefined);
  const recordedAt = input.recordedAt ?? new Date().toISOString();
  const hlc = makeHlc(lastHlc, input.deviceId, Date.parse(recordedAt) || Date.now());

  const unsigned: Omit<LedgerEvent<TPayload>, 'hash'> = {
    id: input.id ?? generateEventId('evt'),
    streamId: input.streamId,
    deviceId: input.deviceId,
    hlc,
    type: input.type,
    actorId: input.actorId,
    actorRole: input.actorRole,
    recordedAt,
    effectiveDate: input.effectiveDate,
    supersedesId: input.supersedesId,
    reason: input.reason?.trim(),
    payload: input.payload,
    prevHash,
  };

  if (log.some((e) => e.id === unsigned.id)) {
    throw new Error(`Duplicate ledger event ID rejected: ${unsigned.id}`);
  }

  const complete: LedgerEvent<TPayload> = {
    ...unsigned,
    hash: computeEventHash(unsigned),
  };

  return [...log, complete];
}

/**
 * Verify per-event integrity hashes inside a ledger log.
 */
export function verifyLedgerIntegrity<TPayload>(log: ReadonlyArray<LedgerEvent<TPayload>>): {
  valid: boolean;
  tamperedEventIds: string[];
} {
  const tampered: string[] = [];
  for (const evt of log) {
    const { hash, ...unsigned } = evt;
    const expected = computeEventHash(unsigned);
    if (hash !== expected) {
      tampered.push(evt.id);
    }
  }
  return { valid: tampered.length === 0, tamperedEventIds: tampered };
}

/**
 * Commutative, associative, idempotent merge of two offline ledger logs.
 * Preserves every distinct event ID (no lost updates, no duplicates) and sorts deterministically by HLC then ID.
 */
export function mergeLedgerLogs<TPayload>(
  localLog: ReadonlyArray<LedgerEvent<TPayload>>,
  remoteLog: ReadonlyArray<LedgerEvent<TPayload>>,
): {
  merged: LedgerEvent<TPayload>[];
  addedCount: number;
  conflictPairs: Array<{ supersedesId: string; eventIds: string[] }>;
} {
  const map = new Map<string, LedgerEvent<TPayload>>();
  for (const e of localLog) map.set(e.id, e);
  let addedCount = 0;
  for (const e of remoteLog) {
    if (!map.has(e.id)) {
      map.set(e.id, e);
      addedCount++;
    }
  }

  const merged = Array.from(map.values()).sort((a, b) => {
    if (a.hlc !== b.hlc) return a.hlc < b.hlc ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  // Detect concurrent corrections pointing to the same event ID so UI can surface them visibly.
  const byTarget = new Map<string, string[]>();
  for (const e of merged) {
    if (e.supersedesId) {
      const list = byTarget.get(e.supersedesId) ?? [];
      list.push(e.id);
      byTarget.set(e.supersedesId, list);
    }
  }
  const conflictPairs = Array.from(byTarget.entries())
    .filter(([, ids]) => ids.length > 1)
    .map(([supersedesId, eventIds]) => ({ supersedesId, eventIds }));

  return { merged, addedCount, conflictPairs };
}

/**
 * Given a list of delivery/correction events for the same logical key, resolve the latest effective
 * event while retaining full correction history for display and audit.
 */
export function resolveEffectiveEvent<TPayload>(
  events: ReadonlyArray<LedgerEvent<TPayload>>,
): {
  effective: LedgerEvent<TPayload> | undefined;
  history: LedgerEvent<TPayload>[];
  correctionCount: number;
} {
  if (events.length === 0) {
    return { effective: undefined, history: [], correctionCount: 0 };
  }
  const sorted = [...events].sort((a, b) => {
    if (a.hlc !== b.hlc) return a.hlc < b.hlc ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const effective = sorted[sorted.length - 1];
  const correctionCount = sorted.filter((e) => e.type === 'correction' || Boolean(e.supersedesId)).length;
  return { effective, history: sorted, correctionCount };
}

/**
 * Reusable Statement Confirmation state machine.
 */
const ALLOWED_STATEMENT_TRANSITIONS: Record<StatementStatus, StatementStatus[]> = {
  draft: ['pending_confirmation', 'disputed'],
  pending_confirmation: ['disputed', 'confirmed', 'locked'],
  disputed: ['pending_confirmation', 'confirmed', 'locked'],
  confirmed: ['locked', 'disputed'],
  locked: [], // Immutable after lock; changes require visible correction entries on the ledger!
};

export function canTransitionStatement(from: StatementStatus, to: StatementStatus): boolean {
  return ALLOWED_STATEMENT_TRANSITIONS[from].includes(to);
}

export function transitionStatementStatus(from: StatementStatus, to: StatementStatus): StatementStatus {
  if (!canTransitionStatement(from, to)) {
    throw new Error(`Invalid statement transition: ${from} -> ${to}`);
  }
  return to;
}
