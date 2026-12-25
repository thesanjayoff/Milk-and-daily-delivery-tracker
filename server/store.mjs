/**
 * SQLite-backed zero-knowledge E2EE sync store using Node built-in `node:sqlite`.
 * Enforces strict RBAC, high-entropy hashed tokens, expiring/revocable invites & links,
 * append-only ciphertext events, and end-to-end deletion.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function sha256Hex(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

export function generateToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function generateInviteCode() {
  const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  const raw = randomBytes(12);
  const chars = Array.from(raw, (b) => alphabet[b % alphabet.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

export class SyncStore {
  constructor(dbPath = ':memory:') {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL CHECK (role IN ('vendor_owner', 'vendor_helper', 'household_owner', 'household_editor')),
        display_label TEXT NOT NULL,
        vendor_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        vendor_id TEXT NOT NULL,
        label TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS room_members (
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        added_at TEXT NOT NULL,
        PRIMARY KEY (room_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS encrypted_events (
        event_id TEXT NOT NULL,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        hlc TEXT NOT NULL,
        sender_user_id TEXT NOT NULL,
        envelope_json TEXT NOT NULL,
        received_at TEXT NOT NULL,
        PRIMARY KEY (room_id, event_id)
      );
      CREATE INDEX IF NOT EXISTS idx_events_room_hlc ON encrypted_events(room_id, hlc);

      CREATE TABLE IF NOT EXISTS invites (
        code_hash TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        vendor_id TEXT NOT NULL,
        created_by_user_id TEXT NOT NULL,
        target_role TEXT NOT NULL CHECK (target_role IN ('household_owner', 'household_editor', 'vendor_helper')),
        expires_at TEXT NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        claimed_by_user_id TEXT,
        claimed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS statement_links (
        token_hash TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        created_by_user_id TEXT NOT NULL,
        envelope_json TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
    `);
  }

  close() {
    this.db.close();
  }

  createUserAndSession({ role, displayLabel, vendorId = null, ttlHours = 720 }) {
    const allowed = new Set(['vendor_owner', 'vendor_helper', 'household_owner', 'household_editor']);
    if (!allowed.has(role)) throw new Error('Invalid role');

    const userId = `usr_${generateToken(12)}`;
    const resolvedVendorId = role === 'vendor_owner' ? vendorId || `vnd_${generateToken(8)}` : vendorId;
    const token = generateToken(32);
    const now = new Date();
    const expires = new Date(now.getTime() + ttlHours * 3600_000);

    this.db
      .prepare('INSERT INTO users (id, role, display_label, vendor_id, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(userId, role, String(displayLabel).slice(0, 80), resolvedVendorId, now.toISOString());

    this.db
      .prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(sha256Hex(token), userId, now.toISOString(), expires.toISOString());

    return {
      user: { id: userId, role, displayLabel: String(displayLabel).slice(0, 80), vendorId: resolvedVendorId },
      token,
      expiresAt: expires.toISOString(),
    };
  }

  getUserByToken(token) {
    if (!token || typeof token !== 'string' || token.length < 20) return null;
    const row = this.db
      .prepare(
        `SELECT u.id, u.role, u.display_label, u.vendor_id, s.expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`,
      )
      .get(sha256Hex(token));
    if (!row) return null;
    if (Date.parse(row.expires_at) <= Date.now()) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256Hex(token));
      return null;
    }
    return {
      id: row.id,
      role: row.role,
      displayLabel: row.display_label,
      vendorId: row.vendor_id,
    };
  }

  createRoom(user, label = 'Household') {
    if (user.role !== 'vendor_owner') {
      return { error: 'forbidden', status: 403 };
    }
    const roomId = `rm_${generateToken(16)}`;
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT INTO rooms (id, vendor_id, label, created_at) VALUES (?, ?, ?, ?)')
      .run(roomId, user.vendorId, String(label).slice(0, 80), now);
    this.db
      .prepare('INSERT INTO room_members (room_id, user_id, role, added_at) VALUES (?, ?, ?, ?)')
      .run(roomId, user.id, user.role, now);
    return { room: { id: roomId, vendorId: user.vendorId, label: String(label).slice(0, 80), createdAt: now } };
  }

  isMember(roomId, userId) {
    const row = this.db
      .prepare('SELECT 1 AS ok FROM room_members WHERE room_id = ? AND user_id = ?')
      .get(roomId, userId);
    return Boolean(row);
  }

  listRoomsForUser(user) {
    const rows = this.db
      .prepare(
        `SELECT r.id, r.vendor_id AS vendorId, r.label, r.created_at AS createdAt, m.role AS memberRole
         FROM rooms r JOIN room_members m ON m.room_id = r.id
         WHERE m.user_id = ?
         ORDER BY r.created_at DESC`,
      )
      .all(user.id);
    return rows;
  }

  createInvite(user, roomId, targetRole = 'household_owner', ttlHours = 72) {
    if (user.role !== 'vendor_owner') return { status: 403, error: 'Only vendor owner can create invites.' };
    if (!this.isMember(roomId, user.id)) return { status: 404, error: 'Not found' };
    if (!['household_owner', 'household_editor', 'vendor_helper'].includes(targetRole)) {
      return { status: 400, error: 'Invalid target role' };
    }
    const code = generateInviteCode();
    const expiresAt = new Date(Date.now() + ttlHours * 3600_000).toISOString();
    this.db
      .prepare(
        'INSERT INTO invites (code_hash, room_id, vendor_id, created_by_user_id, target_role, expires_at, revoked) VALUES (?, ?, ?, ?, ?, ?, 0)',
      )
      .run(sha256Hex(code), roomId, user.vendorId, user.id, targetRole, expiresAt);
    return { inviteCode: code, roomId, targetRole, expiresAt };
  }

  revokeInvite(user, inviteCode) {
    if (user.role !== 'vendor_owner') return { status: 403, error: 'Only vendor owner can revoke invites.' };
    const codeHash = sha256Hex(String(inviteCode).trim().toUpperCase());
    const inv = this.db.prepare('SELECT room_id FROM invites WHERE code_hash = ?').get(codeHash);
    if (!inv || !this.isMember(inv.room_id, user.id)) return { status: 404, error: 'Not found' };
    this.db.prepare('UPDATE invites SET revoked = 1 WHERE code_hash = ?').run(codeHash);
    return { revoked: true };
  }

  claimInvite(inviteCode, displayLabel = 'Household Member') {
    const normalized = String(inviteCode ?? '').trim().toUpperCase();
    const codeHash = sha256Hex(normalized);
    const inv = this.db
      .prepare('SELECT code_hash, room_id, vendor_id, target_role, expires_at, revoked, claimed_by_user_id FROM invites WHERE code_hash = ?')
      .get(codeHash);
    if (!inv || inv.revoked === 1 || inv.claimed_by_user_id) {
      return { status: 404, error: 'Invite invalid, revoked, or already used.' };
    }
    if (Date.parse(inv.expires_at) <= Date.now()) {
      return { status: 410, error: 'Invite expired.' };
    }

    const created = this.createUserAndSession({
      role: inv.target_role,
      displayLabel,
      vendorId: inv.target_role === 'vendor_helper' ? inv.vendor_id : null,
    });
    const now = new Date().toISOString();
    this.db
      .prepare('INSERT INTO room_members (room_id, user_id, role, added_at) VALUES (?, ?, ?, ?)')
      .run(inv.room_id, created.user.id, inv.target_role, now);
    this.db
      .prepare('UPDATE invites SET claimed_by_user_id = ?, claimed_at = ? WHERE code_hash = ?')
      .run(created.user.id, now, codeHash);

    return { ...created, roomId: inv.room_id };
  }

  /**
   * Append encrypted event envelopes into a room (idempotent by event_id).
   * Rejects non-members with 404 so room IDs cannot be probed.
   */
  pushEvents(user, roomId, events) {
    if (!this.isMember(roomId, user.id)) return { status: 404, error: 'Not found' };
    if (!Array.isArray(events) || events.length > 500) {
      return { status: 400, error: 'Expected array of up to 500 encrypted events.' };
    }
    const insertStmt = this.db.prepare(
      `INSERT OR IGNORE INTO encrypted_events (event_id, room_id, hlc, sender_user_id, envelope_json, received_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    const now = new Date().toISOString();
    let accepted = 0;
    let duplicates = 0;

    for (const evt of events) {
      if (!evt || typeof evt.eventId !== 'string' || typeof evt.hlc !== 'string' || !evt.envelope) {
        return { status: 400, error: 'Malformed event envelope.' };
      }
      if (evt.envelope.alg !== 'AES-256-GCM' || typeof evt.envelope.iv !== 'string' || typeof evt.envelope.ct !== 'string') {
        return { status: 400, error: 'Only AES-256-GCM encrypted envelopes are accepted.' };
      }
      const res = insertStmt.run(
        evt.eventId.slice(0, 128),
        roomId,
        evt.hlc.slice(0, 128),
        user.id,
        JSON.stringify(evt.envelope),
        now,
      );
      if (res.changes > 0) accepted++;
      else duplicates++;
    }
    return { accepted, duplicates };
  }

  pullEvents(user, roomId, sinceHlc = '') {
    if (!this.isMember(roomId, user.id)) return { status: 404, error: 'Not found' };
    const rows = this.db
      .prepare(
        `SELECT event_id AS eventId, hlc, envelope_json AS envelopeJson, received_at AS receivedAt
         FROM encrypted_events
         WHERE room_id = ? AND hlc > ?
         ORDER BY hlc ASC, event_id ASC
         LIMIT 1000`,
      )
      .all(roomId, String(sinceHlc));
    return {
      events: rows.map((r) => ({
        eventId: r.eventId,
        hlc: r.hlc,
        envelope: JSON.parse(r.envelopeJson),
        receivedAt: r.receivedAt,
      })),
    };
  }

  createStatementLink(user, roomId, envelope, ttlDays = 30) {
    if (!this.isMember(roomId, user.id)) return { status: 404, error: 'Not found' };
    if (!envelope || envelope.alg !== 'AES-256-GCM') {
      return { status: 400, error: 'Statement link payload must be E2EE ciphertext.' };
    }
    const token = generateToken(32);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + Math.min(90, Math.max(1, ttlDays)) * 86_400_000).toISOString();
    this.db
      .prepare(
        'INSERT INTO statement_links (token_hash, room_id, created_by_user_id, envelope_json, expires_at, revoked, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
      )
      .run(sha256Hex(token), roomId, user.id, JSON.stringify(envelope), expiresAt, now.toISOString());
    return { token, expiresAt };
  }

  getStatementLink(token) {
    if (!token || token.length < 20) return { status: 404, error: 'Not found' };
    const row = this.db
      .prepare('SELECT envelope_json, expires_at, revoked FROM statement_links WHERE token_hash = ?')
      .get(sha256Hex(token));
    if (!row || row.revoked === 1) return { status: 404, error: 'Not found' };
    if (Date.parse(row.expires_at) <= Date.now()) return { status: 410, error: 'Link expired.' };
    return { envelope: JSON.parse(row.envelope_json), expiresAt: row.expires_at };
  }

  revokeStatementLink(user, token) {
    const hash = sha256Hex(String(token));
    const row = this.db.prepare('SELECT room_id FROM statement_links WHERE token_hash = ?').get(hash);
    if (!row || !this.isMember(row.room_id, user.id)) return { status: 404, error: 'Not found' };
    this.db.prepare('UPDATE statement_links SET revoked = 1 WHERE token_hash = ?').run(hash);
    return { revoked: true };
  }

  deleteRoom(user, roomId) {
    if (user.role !== 'vendor_owner' && !this.isMember(roomId, user.id)) {
      return { status: 404, error: 'Not found' };
    }
    if (!this.isMember(roomId, user.id)) return { status: 404, error: 'Not found' };
    this.db.prepare('DELETE FROM rooms WHERE id = ?').run(roomId);
    return { deleted: true };
  }

  deleteUserAccount(user) {
    // If vendor owner deletes account, cascade-delete rooms they own too
    if (user.role === 'vendor_owner' && user.vendorId) {
      this.db.prepare('DELETE FROM rooms WHERE vendor_id = ?').run(user.vendorId);
    }
    this.db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    return { deleted: true };
  }
}
