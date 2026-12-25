/**
 * Reusable Web Crypto E2EE & local encrypted storage module.
 * - Uses AES-256-GCM authenticated encryption
 * - Uses PBKDF2-SHA256 (120k iterations) for passphrase/PIN key derivation
 * - Zero external dependencies, works offline in browsers and Node 20+
 */

export interface EncryptedEnvelope {
  v: 1;
  alg: 'AES-256-GCM';
  iv: string; // base64
  ct: string; // base64
  salt?: string; // base64, present when passphrase-derived
  iterations?: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function generateHighEntropyToken(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generateHumanInviteCode(): string {
  // High-entropy base32-ish code excluding ambiguous chars (0, O, 1, I, L)
  const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function generateRoomKeyBase64(): Promise<string> {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  return bytesToBase64(raw);
}

async function importAesKeyFromRaw(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', toArrayBuffer(raw), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function deriveAesKeyFromPassphrase(
  passphrase: string,
  salt: Uint8Array,
  iterations = 120_000,
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: toArrayBuffer(salt), iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptJsonWithKeyBase64(payload: unknown, keyBase64: string): Promise<EncryptedEnvelope> {
  const key = await importAesKeyFromRaw(base64ToBytes(keyBase64));
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv) }, key, plaintext);
  return {
    v: 1,
    alg: 'AES-256-GCM',
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptJsonWithKeyBase64<T>(envelope: EncryptedEnvelope, keyBase64: string): Promise<T> {
  const key = await importAesKeyFromRaw(base64ToBytes(keyBase64));
  const iv = base64ToBytes(envelope.iv);
  const ct = base64ToBytes(envelope.ct);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv) }, key, toArrayBuffer(ct));
  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}

export async function encryptJsonWithPassphrase(payload: unknown, passphrase: string): Promise<EncryptedEnvelope> {
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);
  const iterations = 120_000;
  const key = await deriveAesKeyFromPassphrase(passphrase, salt, iterations);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv) }, key, plaintext);
  return {
    v: 1,
    alg: 'AES-256-GCM',
    salt: bytesToBase64(salt),
    iterations,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptJsonWithPassphrase<T>(envelope: EncryptedEnvelope, passphrase: string): Promise<T> {
  if (!envelope.salt) throw new Error('Encrypted backup is missing salt.');
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ct = base64ToBytes(envelope.ct);
  const key = await deriveAesKeyFromPassphrase(passphrase, salt, envelope.iterations ?? 120_000);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv) }, key, toArrayBuffer(ct));
  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}

/**
 * Local encrypted IndexedDB storage helper.
 * Generates a device-local AES-256 key kept in a separate key store, encrypts the app state
 * payload as AES-256-GCM ciphertext before writing to IndexedDB.
 */
const STORE_NAME = 'blobs';
const DEVICE_KEY_NAME = 'pal-kanakku-local-device-key';

function openEncryptedDb(dbName: string, version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, version);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

function getOrCreateLocalKeyBase64(): string {
  try {
    const existing = localStorage.getItem(DEVICE_KEY_NAME);
    if (existing && existing.length > 20) return existing;
    const raw = new Uint8Array(32);
    crypto.getRandomValues(raw);
    const created = bytesToBase64(raw);
    localStorage.setItem(DEVICE_KEY_NAME, created);
    return created;
  } catch {
    const raw = new Uint8Array(32);
    crypto.getRandomValues(raw);
    return bytesToBase64(raw);
  }
}

export async function saveEncryptedLocalState(dbName: string, version: number, recordKey: string, data: unknown): Promise<void> {
  const keyB64 = getOrCreateLocalKeyBase64();
  const envelope = await encryptJsonWithKeyBase64(data, keyB64);

  if (typeof indexedDB === 'undefined') {
    localStorage.setItem(`${dbName}:${recordKey}`, JSON.stringify(envelope));
    return;
  }

  const db = await openEncryptedDb(dbName, version);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(envelope, recordKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to persist encrypted state'));
    });
  } finally {
    db.close();
  }
}

export async function loadEncryptedLocalState<T>(dbName: string, version: number, recordKey: string): Promise<T | null> {
  const keyB64 = localStorage.getItem(DEVICE_KEY_NAME);
  if (!keyB64) return null;

  let envelope: EncryptedEnvelope | null = null;
  if (typeof indexedDB === 'undefined') {
    const raw = localStorage.getItem(`${dbName}:${recordKey}`);
    if (!raw) return null;
    envelope = JSON.parse(raw) as EncryptedEnvelope;
  } else {
    const db = await openEncryptedDb(dbName, version);
    try {
      envelope = await new Promise<EncryptedEnvelope | null>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(recordKey);
        req.onsuccess = () => resolve((req.result as EncryptedEnvelope | undefined) ?? null);
        req.onerror = () => reject(req.error ?? new Error('Failed to read encrypted state'));
      });
    } finally {
      db.close();
    }
  }

  if (!envelope) return null;
  try {
    return await decryptJsonWithKeyBase64<T>(envelope, keyB64);
  } catch {
    return null;
  }
}

export async function wipeEncryptedLocalState(dbName: string, _version: number): Promise<void> {
  try {
    localStorage.removeItem(DEVICE_KEY_NAME);
    localStorage.removeItem(`${dbName}:app-state`);
  } catch {
    // ignore storage errors during wipe
  }
  if (typeof indexedDB !== 'undefined') {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(dbName);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  }
}
