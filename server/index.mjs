/**
 * Zero-dependency, single-container self-hostable E2EE sync server.
 * Zero analytics, zero trackers, strict RBAC, rate limiting, and security headers.
 */
import http from 'node:http';
import { URL } from 'node:url';
import { SyncStore } from './store.mjs';

const MAX_BODY_BYTES = 1_048_576; // 1 MB

export function createRateLimiter({ windowMs = 60_000, maxHits = 30 } = {}) {
  const buckets = new Map();
  return function check(key) {
    const now = Date.now();
    const list = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
    if (list.length >= maxHits) {
      buckets.set(key, list);
      return false;
    }
    list.push(now);
    buckets.set(key, list);
    return true;
  };
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function getBearerToken(req) {
  const auth = req.headers.authorization ?? '';
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]+)$/.exec(auth);
  return m ? m[1] : null;
}

export function createSyncServer(options = {}) {
  const store = options.store ?? new SyncStore(options.dbPath ?? process.env.SYNC_DB_PATH ?? './data/sync.sqlite');
  const authLimiter = createRateLimiter({ windowMs: 60_000, maxHits: options.authRateLimit ?? 25 });
  const inviteLimiter = createRateLimiter({ windowMs: 60_000, maxHits: options.inviteRateLimit ?? 10 });
  const linkLimiter = createRateLimiter({ windowMs: 60_000, maxHits: options.linkRateLimit ?? 20 });

  const server = http.createServer(async (req, res) => {
    const ip = req.socket.remoteAddress ?? 'unknown';
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;

    try {
      if (method === 'GET' && path === '/api/health') {
        return sendJson(res, 200, { ok: true, e2ee: true, tracking: false });
      }

      if (method === 'POST' && path === '/api/auth/register') {
        if (!authLimiter(ip)) return sendJson(res, 429, { error: 'Too many requests' });
        const body = await readJsonBody(req);
        const role = body.role === 'vendor_owner' ? 'vendor_owner' : 'household_owner';
        const displayLabel = typeof body.displayLabel === 'string' && body.displayLabel.trim()
          ? body.displayLabel.trim()
          : 'User';
        const created = store.createUserAndSession({ role, displayLabel });
        return sendJson(res, 201, created);
      }

      if (method === 'POST' && path === '/api/invites/claim') {
        if (!inviteLimiter(ip)) return sendJson(res, 429, { error: 'Too many invite attempts' });
        const body = await readJsonBody(req);
        const result = store.claimInvite(body.inviteCode, body.displayLabel ?? 'Household Member');
        if (result.error) return sendJson(res, result.status, { error: result.error });
        return sendJson(res, 201, result);
      }

      const linkGetMatch = /^\/api\/links\/([A-Za-z0-9_-]+)$/.exec(path);
      if (method === 'GET' && linkGetMatch) {
        if (!linkLimiter(ip)) return sendJson(res, 429, { error: 'Too many link checks' });
        const result = store.getStatementLink(linkGetMatch[1]);
        if (result.error) return sendJson(res, result.status, { error: result.error });
        return sendJson(res, 200, result);
      }

      // All remaining endpoints require a valid session token
      const token = getBearerToken(req);
      const user = store.getUserByToken(token);
      if (!user) return sendJson(res, 401, { error: 'Authentication required' });

      if (method === 'GET' && path === '/api/me') {
        return sendJson(res, 200, { user });
      }

      if (method === 'DELETE' && path === '/api/account') {
        const result = store.deleteUserAccount(user);
        return sendJson(res, 200, result);
      }

      if (method === 'GET' && path === '/api/rooms') {
        return sendJson(res, 200, { rooms: store.listRoomsForUser(user) });
      }

      if (method === 'POST' && path === '/api/rooms') {
        const body = await readJsonBody(req);
        const result = store.createRoom(user, body.label ?? 'Household');
        if (result.error) return sendJson(res, result.status, { error: result.error });
        return sendJson(res, 201, result);
      }

      const roomMatch = /^\/api\/rooms\/([A-Za-z0-9_-]+)$/.exec(path);
      if (method === 'DELETE' && roomMatch) {
        const result = store.deleteRoom(user, roomMatch[1]);
        if (result.error) return sendJson(res, result.status, { error: result.error });
        return sendJson(res, 200, result);
      }

      const roomInvitesMatch = /^\/api\/rooms\/([A-Za-z0-9_-]+)\/invites$/.exec(path);
      if (method === 'POST' && roomInvitesMatch) {
        const body = await readJsonBody(req);
        const result = store.createInvite(
          user,
          roomInvitesMatch[1],
          body.targetRole ?? 'household_owner',
          Number(body.ttlHours) || 72,
        );
        if (result.error) return sendJson(res, result.status, { error: result.error });
        return sendJson(res, 201, result);
      }

      if (method === 'POST' && path === '/api/invites/revoke') {
        const body = await readJsonBody(req);
        const result = store.revokeInvite(user, body.inviteCode ?? '');
        if (result.error) return sendJson(res, result.status, { error: result.error });
        return sendJson(res, 200, result);
      }

      const eventsMatch = /^\/api\/rooms\/([A-Za-z0-9_-]+)\/events$/.exec(path);
      if (eventsMatch && method === 'POST') {
        const body = await readJsonBody(req);
        const result = store.pushEvents(user, eventsMatch[1], body.events);
        if (result.error) return sendJson(res, result.status, { error: result.error });
        return sendJson(res, 200, result);
      }
      if (eventsMatch && method === 'GET') {
        const sinceHlc = url.searchParams.get('sinceHlc') ?? '';
        const result = store.pullEvents(user, eventsMatch[1], sinceHlc);
        if (result.error) return sendJson(res, result.status, { error: result.error });
        return sendJson(res, 200, result);
      }

      const roomLinksMatch = /^\/api\/rooms\/([A-Za-z0-9_-]+)\/links$/.exec(path);
      if (method === 'POST' && roomLinksMatch) {
        const body = await readJsonBody(req);
        const result = store.createStatementLink(user, roomLinksMatch[1], body.envelope, Number(body.ttlDays) || 30);
        if (result.error) return sendJson(res, result.status, { error: result.error });
        return sendJson(res, 201, result);
      }

      if (method === 'DELETE' && linkGetMatch) {
        const result = store.revokeStatementLink(user, linkGetMatch[1]);
        if (result.error) return sendJson(res, result.status, { error: result.error });
        return sendJson(res, 200, result);
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const status = err && typeof err.status === 'number' ? err.status : 500;
      return sendJson(res, status, { error: status === 500 ? 'Internal server error' : err.message });
    }
  });

  return { server, store };
}

const isDirectRun = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));
if (isDirectRun) {
  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? '0.0.0.0';
  const { server } = createSyncServer();
  server.listen(port, host, () => {
    console.log(`Pal Kanakku E2EE sync server listening on http://${host}:${port}`);
  });
}
