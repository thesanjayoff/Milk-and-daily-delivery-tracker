import { describe, expect, it } from 'vitest';
import {
  appendLedgerEvent,
  canTransitionStatement,
  mergeLedgerLogs,
  resolveEffectiveEvent,
  transitionStatementStatus,
  verifyLedgerIntegrity,
} from '../src/modules/ledger';
import {
  decryptJsonWithKeyBase64,
  decryptJsonWithPassphrase,
  encryptJsonWithKeyBase64,
  encryptJsonWithPassphrase,
  generateHumanInviteCode,
  generateRoomKeyBase64,
} from '../src/modules/crypto';

describe('append-only ledger', () => {
  it('appends immutable events and detects tampering', () => {
    let log = appendLedgerEvent<{ qty: number }>([], {
      id: 'evt_1',
      streamId: 'hh1',
      deviceId: 'dev_a',
      type: 'delivery',
      actorId: 'vendor_1',
      actorRole: 'vendor_owner',
      effectiveDate: '2026-11-01',
      recordedAt: '2026-11-01T06:00:00Z',
      payload: { qty: 1000 },
    });

    expect(verifyLedgerIntegrity(log).valid).toBe(true);

    // Simulate silent tamper
    const tampered = [{ ...log[0], payload: { qty: 2000 } }];
    expect(verifyLedgerIntegrity(tampered).valid).toBe(false);
    expect(verifyLedgerIntegrity(tampered).tamperedEventIds).toEqual(['evt_1']);
  });

  it('requires supersedesId and reason for corrections', () => {
    expect(() =>
      appendLedgerEvent([], {
        streamId: 'hh1',
        deviceId: 'dev_a',
        type: 'correction',
        actorId: 'vendor_1',
        actorRole: 'vendor_owner',
        effectiveDate: '2026-11-01',
        payload: { qty: 0 },
      }),
    ).toThrow(/supersedesId/);

    expect(() =>
      appendLedgerEvent([], {
        streamId: 'hh1',
        deviceId: 'dev_a',
        type: 'correction',
        actorId: 'vendor_1',
        actorRole: 'vendor_owner',
        effectiveDate: '2026-11-01',
        supersedesId: 'evt_1',
        reason: '',
        payload: { qty: 0 },
      }),
    ).toThrow(/reason/);
  });

  it('merges offline logs idempotently and flags concurrent corrections', () => {
    const base = appendLedgerEvent<{ qty: number }>([], {
      id: 'evt_base',
      streamId: 'hh1',
      deviceId: 'dev_v',
      type: 'delivery',
      actorId: 'vendor',
      actorRole: 'vendor_owner',
      effectiveDate: '2026-11-02',
      recordedAt: '2026-11-02T06:00:00Z',
      payload: { qty: 1000 },
    });

    const vendorLog = appendLedgerEvent(base, {
      id: 'evt_corr_v',
      streamId: 'hh1',
      deviceId: 'dev_v',
      type: 'correction',
      actorId: 'vendor',
      actorRole: 'vendor_owner',
      effectiveDate: '2026-11-02',
      recordedAt: '2026-11-03T07:00:00Z',
      supersedesId: 'evt_base',
      reason: 'Short by 500 ml',
      payload: { qty: 500 },
    });

    const householdLog = appendLedgerEvent(base, {
      id: 'evt_corr_h',
      streamId: 'hh1',
      deviceId: 'dev_h',
      type: 'correction',
      actorId: 'hh_owner',
      actorRole: 'household_owner',
      effectiveDate: '2026-11-02',
      recordedAt: '2026-11-03T07:05:00Z',
      supersedesId: 'evt_base',
      reason: 'Not received at gate',
      payload: { qty: 0 },
    });

    const res1 = mergeLedgerLogs(vendorLog, householdLog);
    const res2 = mergeLedgerLogs(householdLog, vendorLog);
    expect(res1.merged.map((e) => e.id)).toEqual(res2.merged.map((e) => e.id));
    expect(res1.merged).toHaveLength(3);
    expect(res1.conflictPairs).toHaveLength(1);
    expect(res1.conflictPairs[0].supersedesId).toBe('evt_base');

    const effective = resolveEffectiveEvent(res1.merged);
    expect(effective.correctionCount).toBe(2);
    expect(effective.effective?.id).toBe('evt_corr_h');
  });

  it('locks statements immutably after lock transition', () => {
    expect(canTransitionStatement('draft', 'pending_confirmation')).toBe(true);
    expect(transitionStatementStatus('pending_confirmation', 'confirmed')).toBe('confirmed');
    expect(transitionStatementStatus('confirmed', 'locked')).toBe('locked');
    expect(() => transitionStatementStatus('locked', 'draft')).toThrow();
    expect(() => transitionStatementStatus('locked', 'disputed')).toThrow();
  });
});

describe('crypto module', () => {
  it('round-trips AES-256-GCM room key encryption', async () => {
    const key = await generateRoomKeyBase64();
    const secret = { household: 'Asha', note: 'பால் 1 பாக்கெட்', amountPaise: 3200 };
    const env = await encryptJsonWithKeyBase64(secret, key);
    expect(JSON.stringify(env)).not.toContain('Asha');
    const out = await decryptJsonWithKeyBase64<typeof secret>(env, key);
    expect(out).toEqual(secret);
  });

  it('round-trips passphrase backup encryption and rejects wrong passphrase', async () => {
    const payload = { ledgerCount: 42, ok: true };
    const env = await encryptJsonWithPassphrase(payload, 'vanakkam-2026');
    const restored = await decryptJsonWithPassphrase<typeof payload>(env, 'vanakkam-2026');
    expect(restored).toEqual(payload);
    await expect(decryptJsonWithPassphrase(env, 'wrong-pass')).rejects.toThrow();
  });

  it('generates formatted human invite codes', () => {
    const code = generateHumanInviteCode();
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
  });
});
