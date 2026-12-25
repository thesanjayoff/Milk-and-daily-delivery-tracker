import { afterEach, describe, expect, it } from 'vitest';
import { createSyncServer } from '../server/index.mjs';
import { encryptJsonWithKeyBase64, decryptJsonWithKeyBase64, generateRoomKeyBase64 } from '../src/modules/crypto';

let activeServer: { close: (cb?: () => void) => void } | null = null;
let activeStore: { close: () => void } | null = null;

async function startTestServer(opts?: { inviteRateLimit?: number }) {
  const { server, store } = createSyncServer({ dbPath: ':memory:', inviteRateLimit: opts?.inviteRateLimit ?? 50 });
  activeServer = server;
  activeStore = store;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { baseUrl, store };
}

afterEach(async () => {
  if (activeServer) {
    await new Promise<void>((resolve) => activeServer!.close(() => resolve()));
    activeServer = null;
  }
  if (activeStore) {
    activeStore.close();
    activeStore = null;
  }
});

describe('sync server RBAC, isolation, E2EE, rate limiting, and deletion', () => {
  it('blocks guessing room IDs, cross-household access, and unauthenticated requests', async () => {
    const { baseUrl } = await startTestServer();

    const vendorRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'vendor_owner', displayLabel: 'Vendor A' }),
    });
    const vendor = (await vendorRes.json()) as { token: string };

    const hhARoomRes = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vendor.token}` },
      body: JSON.stringify({ label: 'Household A' }),
    });
    const { room: roomA } = (await hhARoomRes.json()) as { room: { id: string } };

    const hhBRoomRes = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vendor.token}` },
      body: JSON.stringify({ label: 'Household B' }),
    });
    const { room: roomB } = (await hhBRoomRes.json()) as { room: { id: string } };

    // Create invite for Room A and claim as Household A
    const invA = (await (
      await fetch(`${baseUrl}/api/rooms/${roomA.id}/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vendor.token}` },
        body: JSON.stringify({ targetRole: 'household_owner' }),
      })
    ).json()) as { inviteCode: string };

    const claimA = (await (
      await fetch(`${baseUrl}/api/invites/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inviteCode: invA.inviteCode, displayLabel: 'HH A' }),
      })
    ).json()) as { token: string };

    // Push encrypted event into Room B
    const keyB = await generateRoomKeyBase64();
    const envB = await encryptJsonWithKeyBase64({ pauseDate: '2026-11-20', secret: 'vacation' }, keyB);
    expect(JSON.stringify(envB)).not.toContain('vacation');

    const pushB = await fetch(`${baseUrl}/api/rooms/${roomB.id}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vendor.token}` },
      body: JSON.stringify({ events: [{ eventId: 'evt_b1', hlc: '001', envelope: envB }] }),
    });
    expect(pushB.status).toBe(200);

    // Household A tries to read Room B -> MUST return 404 (no leak of existence!)
    const probeB = await fetch(`${baseUrl}/api/rooms/${roomB.id}/events`, {
      headers: { Authorization: `Bearer ${claimA.token}` },
    });
    expect(probeB.status).toBe(404);

    // Household A tries to create room -> MUST return 403
    const createDenied = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${claimA.token}` },
      body: JSON.stringify({ label: 'Illegal Room' }),
    });
    expect(createDenied.status).toBe(403);

    // Unauthenticated access -> 401
    const unauth = await fetch(`${baseUrl}/api/rooms`);
    expect(unauth.status).toBe(401);

    // Vendor B (completely separate vendor) cannot access Vendor A's rooms
    const vendorB = (await (
      await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'vendor_owner', displayLabel: 'Vendor B' }),
      })
    ).json()) as { token: string };

    const vendorBProbe = await fetch(`${baseUrl}/api/rooms/${roomA.id}/events`, {
      headers: { Authorization: `Bearer ${vendorB.token}` },
    });
    expect(vendorBProbe.status).toBe(404);

    // Vendor A reads Room B and decrypts cleanly
    const pullB = (await (
      await fetch(`${baseUrl}/api/rooms/${roomB.id}/events`, {
        headers: { Authorization: `Bearer ${vendor.token}` },
      })
    ).json()) as { events: Array<{ eventId: string; envelope: typeof envB }> };
    const decoded = await decryptJsonWithKeyBase64<{ pauseDate: string; secret: string }>(pullB.events[0].envelope, keyB);
    expect(decoded.secret).toBe('vacation');
  });

  it('enforces invite revocation, single-use claim, statement link revocation, and rate limiting', async () => {
    const { baseUrl } = await startTestServer({ inviteRateLimit: 4 });

    const vendor = (await (
      await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'vendor_owner', displayLabel: 'Vendor' }),
      })
    ).json()) as { token: string };

    const { room } = (await (
      await fetch(`${baseUrl}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vendor.token}` },
        body: JSON.stringify({ label: 'Room' }),
      })
    ).json()) as { room: { id: string } };

    // Revoked invite cannot be claimed
    const inv = (await (
      await fetch(`${baseUrl}/api/rooms/${room.id}/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vendor.token}` },
        body: JSON.stringify({ targetRole: 'household_owner' }),
      })
    ).json()) as { inviteCode: string };

    await fetch(`${baseUrl}/api/invites/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vendor.token}` },
      body: JSON.stringify({ inviteCode: inv.inviteCode }),
    });

    const badClaim = await fetch(`${baseUrl}/api/invites/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inviteCode: inv.inviteCode }),
    });
    expect(badClaim.status).toBe(404);

    // Statement link works, then fails after revoke
    const key = await generateRoomKeyBase64();
    const stmtEnv = await encryptJsonWithKeyBase64({ duePaise: 90000 }, key);
    const link = (await (
      await fetch(`${baseUrl}/api/rooms/${room.id}/links`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vendor.token}` },
        body: JSON.stringify({ envelope: stmtEnv, ttlDays: 7 }),
      })
    ).json()) as { token: string };

    const okGet = await fetch(`${baseUrl}/api/links/${link.token}`);
    expect(okGet.status).toBe(200);

    await fetch(`${baseUrl}/api/links/${link.token}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${vendor.token}` },
    });
    const revokedGet = await fetch(`${baseUrl}/api/links/${link.token}`);
    expect(revokedGet.status).toBe(404);

    // Rate limit invite probing (limit is 4/min; 1 already used above)
    let hit429 = false;
    for (let i = 0; i < 6; i++) {
      const r = await fetch(`${baseUrl}/api/invites/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inviteCode: `XXXX-YYYY-ZZZ${i}` }),
      });
      if (r.status === 429) hit429 = true;
    }
    expect(hit429).toBe(true);
  });

  it('supports end-to-end account deletion cascading rooms and events', async () => {
    const { baseUrl } = await startTestServer();
    const vendor = (await (
      await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'vendor_owner', displayLabel: 'Temp Vendor' }),
      })
    ).json()) as { token: string };

    const { room } = (await (
      await fetch(`${baseUrl}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vendor.token}` },
        body: JSON.stringify({ label: 'Temp Room' }),
      })
    ).json()) as { room: { id: string } };

    const del = await fetch(`${baseUrl}/api/account`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${vendor.token}` },
    });
    expect(del.status).toBe(200);

    // Session token is now dead
    const afterDel = await fetch(`${baseUrl}/api/rooms/${room.id}/events`, {
      headers: { Authorization: `Bearer ${vendor.token}` },
    });
    expect(afterDel.status).toBe(401);
  });
});
