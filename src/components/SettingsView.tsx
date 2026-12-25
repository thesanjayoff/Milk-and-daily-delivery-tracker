import { useState } from 'react';
import {
  Bell,
  CalendarPlus,
  Download,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  Server,
} from 'lucide-react';
import { APP_CONFIG } from '../config/app';
import type { AppStateData } from '../data/demo';
import { getTranslations } from '../i18n';
import {
  buildCalendarExtractionPreviewPayload,
  draftPoliteMessage,
  inspectUntrustedOcrText,
} from '../modules/ai';
import {
  decryptJsonWithPassphrase,
  encryptJsonWithPassphrase,
  type EncryptedEnvelope,
} from '../modules/crypto';
import { generateReminderIcs } from '../modules/reminders';
import type { AppSettings, ItemUnit, LocaleCode, VendorHoliday } from '../types/domain';
import { addDays, formatMonthLabel, currentYearMonth, todayIsoDate } from '../utils/dates';
import { formatPaise, parseRupeesToPaise } from '../utils/money';
import { QrBox } from './QrBox';

interface SettingsViewProps {
  state: AppStateData;
  locale: LocaleCode;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onUpdateVendor: (patch: Partial<AppStateData['vendor']>) => void;
  onAddRateChange: (params: { itemId: string; variantId: string; ratePaise: number; effectiveFrom: string; reason: string }) => void;
  onAddCatalogueItem: (
    item: {
      nameEn: string;
      nameTa: string;
      category: 'milk' | 'newspaper' | 'water' | 'curd' | 'flowers' | 'vegetables' | 'tiffin' | 'other';
      unit: ItemUnit;
      variants: Array<{ id: string; labelEn: string; labelTa: string; unit: ItemUnit; defaultQtyMilli: number }>;
      active: boolean;
    },
    initialRatePaise: number,
  ) => void;
  onAddVendorHoliday: (holiday: Omit<VendorHoliday, 'id' | 'createdAt' | 'createdById'>) => void;
  onAddHousehold: (params: {
    name: string;
    streetLabel: string;
    phone?: string;
    hasApp: boolean;
    itemId: string;
    variantId: string;
    qtyMilli: number;
  }) => void;
  onRegenerateInvite: (hhId: string) => void;
  onRevokeInvite: (hhId: string) => void;
  onSetAppLockPin: (pin: string | null) => Promise<void>;
  onRestoreState: (restored: AppStateData) => void;
  onResetDemo: () => void;
  onWipeAllData: () => Promise<void>;
}

export function SettingsView({
  state,
  locale,
  onUpdateSettings,
  onUpdateVendor,
  onAddRateChange,
  onAddCatalogueItem,
  onAddVendorHoliday,
  onAddHousehold,
  onRegenerateInvite,
  onRevokeInvite,
  onSetAppLockPin,
  onRestoreState,
  onResetDemo,
  onWipeAllData,
}: SettingsViewProps) {
  const t = getTranslations(locale);
  const { settings, vendor } = state;

  // Rate change form
  const [rateItemId, setRateItemId] = useState(state.items[0]?.id ?? '');
  const [rateRupees, setRateRupees] = useState('32.00');
  const [rateFrom, setRateFrom] = useState(addDays(todayIsoDate(), 3));
  const [rateReason, setRateReason] = useState('');

  // New item form
  const [newItemEn, setNewItemEn] = useState('');
  const [newItemTa, setNewItemTa] = useState('');
  const [newItemUnit, setNewItemUnit] = useState<ItemUnit>('bunch');
  const [newItemRate, setNewItemRate] = useState('20.00');

  // New household form
  const [hhName, setHhName] = useState('');
  const [hhStreet, setHhStreet] = useState('');
  const [hhPhone, setHhPhone] = useState('');
  const [hhHasApp, setHhHasApp] = useState(false);

  // Holiday form
  const [holDate, setHolDate] = useState(addDays(todayIsoDate(), 5));
  const [holReasonEn, setHolReasonEn] = useState('');

  // Invite preview
  const [inviteHhId, setInviteHhId] = useState(state.households[0]?.id ?? '');
  const inviteHh = state.households.find((h) => h.id === inviteHhId) ?? state.households[0];

  // App lock & backup
  const [pinInput, setPinInput] = useState('');
  const [backupPass, setBackupPass] = useState('');
  const [restorePass, setRestorePass] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Sync server check
  const [syncCheckMsg, setSyncCheckMsg] = useState<string | null>(null);

  // Optional AI preview
  const [ocrSample, setOcrSample] = useState('01/11: 1 pkt delivered\n02/11: X missed\n03/11: 2 pkt extra');
  const [aiPreviewJson, setAiPreviewJson] = useState<string | null>(null);
  const [draftMsg, setDraftMsg] = useState<string | null>(null);

  const injectionCheck = inspectUntrustedOcrText(ocrSample);

  const handleAddRate = () => {
    const it = state.items.find((i) => i.id === rateItemId);
    if (!it || !it.variants[0]) return;
    try {
      const paise = parseRupeesToPaise(rateRupees);
      onAddRateChange({
        itemId: it.id,
        variantId: it.variants[0].id,
        ratePaise: paise,
        effectiveFrom: rateFrom,
        reason: rateReason || `Rate changed to ${formatPaise(paise)} from ${rateFrom}`,
      });
      setRateReason('');
      setStatusMsg('Rate change scheduled (households see a notice to acknowledge).');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Invalid rate');
    }
  };

  const handleAddItem = () => {
    if (!newItemEn.trim()) return;
    try {
      const paise = parseRupeesToPaise(newItemRate);
      onAddCatalogueItem(
        {
          nameEn: newItemEn.trim(),
          nameTa: newItemTa.trim() || newItemEn.trim(),
          category: 'other',
          unit: newItemUnit,
          active: true,
          variants: [
            {
              id: `var_${Date.now().toString(36)}`,
              labelEn: `Standard ${newItemUnit}`,
              labelTa: `சாதாரண ${newItemUnit}`,
              unit: newItemUnit,
              defaultQtyMilli: 1000,
            },
          ],
        },
        paise,
      );
      setNewItemEn('');
      setNewItemTa('');
      setStatusMsg('Item added to catalogue.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Invalid rate');
    }
  };

  const handleAddHh = () => {
    if (!hhName.trim() || !hhStreet.trim() || !state.items[0]) return;
    onAddHousehold({
      name: hhName.trim(),
      streetLabel: hhStreet.trim(),
      phone: hhPhone.trim() || undefined,
      hasApp: hhHasApp,
      itemId: state.items[0].id,
      variantId: state.items[0].variants[0].id,
      qtyMilli: 1000,
    });
    setHhName('');
    setHhStreet('');
    setHhPhone('');
    setStatusMsg('Household added to route.');
  };

  const handleDownloadIcs = () => {
    const ics = generateReminderIcs({
      appName: APP_CONFIG.appName,
      title: locale === 'ta' ? `${APP_CONFIG.appNameTa} நிறுத்த காலக்கெடு` : `${APP_CONFIG.appName} Pause Cutoff`,
      description: `Update tomorrow's milk/delivery pause before ${vendor.pauseCutoffHHMM}`,
      startDate: todayIsoDate(),
      hhmm: vendor.pauseCutoffHHMM,
      recurringDaily: true,
    });
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pal-kanakku-reminder.ics';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleRequestNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setStatusMsg('Notifications API is not available in this browser.');
      return;
    }
    const perm = await Notification.requestPermission();
    onUpdateSettings({ notificationsEnabled: perm === 'granted' });
    setStatusMsg(
      perm === 'granted'
        ? 'Local notifications enabled (quiet hours respected).'
        : 'Permission denied — you can use the .ics phone calendar reminder instead.',
    );
  };

  const handleExportBackup = async () => {
    if (backupPass.length < 4) {
      setStatusMsg('Enter a passphrase (4+ chars) to encrypt the backup.');
      return;
    }
    const env = await encryptJsonWithPassphrase(state, backupPass);
    const blob = new Blob([JSON.stringify(env, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pal-kanakku-backup-${todayIsoDate()}.encrypted.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatusMsg('Encrypted backup downloaded.');
  };

  const handleRestoreFile = async (file: File | undefined) => {
    if (!file) return;
    if (!restorePass) {
      setStatusMsg('Enter the backup passphrase first.');
      return;
    }
    try {
      const text = await file.text();
      const env = JSON.parse(text) as EncryptedEnvelope;
      const restored = await decryptJsonWithPassphrase<AppStateData>(env, restorePass);
      if (restored.version !== 1) throw new Error('Incompatible backup version.');
      onRestoreState(restored);
      setStatusMsg('Backup decrypted and restored successfully.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Restore failed — check passphrase.');
    }
  };

  const handleCheckSyncServer = async () => {
    const base = (settings.syncServerUrl || '').replace(/\/$/, '');
    if (!base) {
      setSyncCheckMsg('Enter your self-hosted sync server URL first (e.g. http://localhost:8787).');
      return;
    }
    try {
      const res = await fetch(`${base}/api/health`);
      const json = (await res.json()) as { ok?: boolean; e2ee?: boolean; tracking?: boolean };
      setSyncCheckMsg(json.ok ? `Connected · E2EE=${String(json.e2ee)} · tracking=${String(json.tracking)}` : 'Unexpected response');
    } catch {
      setSyncCheckMsg('Offline or server unreachable (app keeps working locally!).');
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t.settings.title}</h1>
          <p className="page-sub">{APP_CONFIG.disclaimerShortEn}</p>
        </div>
      </div>

      {statusMsg && <div className="notice-box notice-ok">{statusMsg}</div>}

      {/* Accessibility & Language */}
      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 10 }}>
          {t.settings.language} & Accessibility
        </h2>
        <div className="grid-2">
          <div className="field">
            <label>{t.settings.language}</label>
            <select
              value={settings.locale}
              onChange={(e) => onUpdateSettings({ locale: e.target.value as LocaleCode })}
            >
              <option value="ta">தமிழ் (Tamil)</option>
              <option value="en">English</option>
            </select>
          </div>
          <div className="field">
            <label>{t.settings.textSize}</label>
            <select
              value={settings.fontScale}
              onChange={(e) => onUpdateSettings({ fontScale: e.target.value as AppSettings['fontScale'] })}
            >
              <option value="normal">Normal</option>
              <option value="large">Large (Easy reading)</option>
              <option value="xlarge">Extra Large</option>
            </select>
          </div>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.9rem' }}>
          <input
            type="checkbox"
            checked={settings.highContrast}
            onChange={(e) => onUpdateSettings({ highContrast: e.target.checked })}
            style={{ minHeight: 'auto', width: 20, height: 20 }}
          />
          {t.settings.highContrast}
        </label>
      </div>

      {/* Gentle reminders & quiet hours */}
      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 10 }}>
          <Bell size={18} /> {t.settings.reminders}
        </h2>
        <div className="grid-2">
          <div className="field">
            <label>Quiet hours start</label>
            <input
              type="time"
              value={settings.quietStartHHMM}
              onChange={(e) => onUpdateSettings({ quietStartHHMM: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Quiet hours end</label>
            <input
              type="time"
              value={settings.quietEndHHMM}
              onChange={(e) => onUpdateSettings({ quietEndHHMM: e.target.value })}
            />
          </div>
        </div>
        <div className="btn-row">
          <button className="btn btn-primary btn-sm" onClick={() => void handleRequestNotifications()}>
            Enable browser notifications
          </button>
          <button className="btn btn-sm" onClick={handleDownloadIcs}>
            <CalendarPlus size={16} /> {t.settings.exportIcs}
          </button>
        </div>
        <p className="route-meta" style={{ marginTop: 8 }}>
          PWA trade-off: iOS Safari and aggressive Android battery savers can delay background web notifications. Use the <code>.ics</code> calendar export above for OS-guaranteed cutoff reminders.
        </p>
      </div>

      {/* Vendor profile, catalogue, and dated rate changes */}
      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 10 }}>{t.settings.vendorProfile}</h2>
        <div className="grid-2">
          <div className="field">
            <label>Vendor name</label>
            <input value={vendor.name} onChange={(e) => onUpdateVendor({ name: e.target.value })} />
          </div>
          <div className="field">
            <label>Service area</label>
            <input value={vendor.serviceArea} onChange={(e) => onUpdateVendor({ serviceArea: e.target.value })} />
          </div>
          <div className="field">
            <label>Pause cutoff (prev evening)</label>
            <input
              type="time"
              value={vendor.pauseCutoffHHMM}
              onChange={(e) => onUpdateVendor({ pauseCutoffHHMM: e.target.value })}
            />
          </div>
          <div className="field">
            <label>UPI ID (display only, never processed)</label>
            <input value={vendor.upiId ?? ''} onChange={(e) => onUpdateVendor({ upiId: e.target.value })} />
          </div>
        </div>

        <h3 className="card-title" style={{ fontSize: '0.92rem', margin: '10px 0 6px' }}>
          Schedule dated rate change
        </h3>
        <div className="grid-2">
          <div className="field">
            <label>Item</label>
            <select value={rateItemId} onChange={(e) => setRateItemId(e.target.value)}>
              {state.items.map((it) => (
                <option key={it.id} value={it.id}>
                  {locale === 'ta' ? it.nameTa : it.nameEn}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>New rate (₹)</label>
            <input type="number" step="0.5" value={rateRupees} onChange={(e) => setRateRupees(e.target.value)} />
          </div>
          <div className="field">
            <label>Effective from</label>
            <input type="date" value={rateFrom} onChange={(e) => setRateFrom(e.target.value)} />
          </div>
          <div className="field">
            <label>Notice text</label>
            <input value={rateReason} onChange={(e) => setRateReason(e.target.value)} placeholder="Visible notice to households" />
          </div>
        </div>
        <button className="btn btn-primary btn-sm" onClick={handleAddRate}>
          Save dated rate
        </button>

        <h3 className="card-title" style={{ fontSize: '0.92rem', margin: '14px 0 6px' }}>
          Add catalogue item
        </h3>
        <div className="grid-2">
          <div className="field">
            <label>Name (English)</label>
            <input value={newItemEn} onChange={(e) => setNewItemEn(e.target.value)} placeholder="Flowers / Newspaper" />
          </div>
          <div className="field">
            <label>பெயர் (தமிழ்)</label>
            <input value={newItemTa} onChange={(e) => setNewItemTa(e.target.value)} placeholder="பூ / செய்தித்தாள்" />
          </div>
          <div className="field">
            <label>Unit</label>
            <select value={newItemUnit} onChange={(e) => setNewItemUnit(e.target.value as ItemUnit)}>
              <option value="packet">packet</option>
              <option value="litre">litre</option>
              <option value="ml">ml</option>
              <option value="copy">copy</option>
              <option value="can">can</option>
              <option value="bunch">bunch</option>
              <option value="kg">kg</option>
              <option value="piece">piece</option>
            </select>
          </div>
          <div className="field">
            <label>Initial rate (₹)</label>
            <input type="number" step="0.5" value={newItemRate} onChange={(e) => setNewItemRate(e.target.value)} />
          </div>
        </div>
        <button className="btn btn-sm" onClick={handleAddItem}>
          <Plus size={15} /> Add item
        </button>
      </div>

      {/* Add household & invite codes / QR */}
      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 10 }}>
          <UserPlus size={18} /> {t.settings.inviteHouseholds}
        </h2>
        <div className="grid-2">
          <div className="field">
            <label>Household name</label>
            <input value={hhName} onChange={(e) => setHhName(e.target.value)} placeholder="Name" />
          </div>
          <div className="field">
            <label>Street / route label (minimal PII)</label>
            <input value={hhStreet} onChange={(e) => setHhStreet(e.target.value)} placeholder="Street & door label" />
          </div>
          <div className="field">
            <label>Phone (optional, for WhatsApp)</label>
            <input value={hhPhone} onChange={(e) => setHhPhone(e.target.value)} placeholder="10-digit number" />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, alignSelf: 'center', fontSize: '0.88rem' }}>
            <input
              type="checkbox"
              checked={hhHasApp}
              onChange={(e) => setHhHasApp(e.target.checked)}
              style={{ minHeight: 'auto', width: 20, height: 20 }}
            />
            Household uses app (otherwise PDF/WhatsApp only)
          </label>
        </div>
        <button className="btn btn-primary btn-sm" onClick={handleAddHh} style={{ marginBottom: 14 }}>
          <Plus size={15} /> Add household
        </button>

        {inviteHh && (
          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
            <div className="field">
              <label>Show expiring invite QR for household</label>
              <select value={inviteHh.id} onChange={(e) => setInviteHhId(e.target.value)}>
                {state.households.map((h) => (
                  <option key={h.id} value={h.id}>
                    #{h.routeOrder} {h.name}
                  </option>
                ))}
              </select>
            </div>
            {inviteHh.inviteCode && !inviteHh.inviteRevoked ? (
              <div className="grid-2" style={{ alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 800, letterSpacing: '0.06em' }}>
                    {inviteHh.inviteCode}
                  </div>
                  <div className="route-meta" style={{ marginBottom: 8 }}>
                    Expires: {inviteHh.inviteExpiresAt?.slice(0, 10) ?? '—'}
                  </div>
                  <div className="btn-row">
                    <button className="btn btn-sm" onClick={() => onRegenerateInvite(inviteHh.id)}>
                      <RefreshCw size={14} /> Regenerate
                    </button>
                    <button className="btn btn-bad-soft btn-sm" onClick={() => onRevokeInvite(inviteHh.id)}>
                      Revoke
                    </button>
                  </div>
                </div>
                <QrBox value={`palkanakku://invite/${inviteHh.inviteCode}`} size={140} label="Household invite QR" />
              </div>
            ) : (
              <div className="btn-row">
                <span className="badge badge-bad">Invite revoked</span>
                <button className="btn btn-sm" onClick={() => onRegenerateInvite(inviteHh.id)}>
                  Generate new invite code
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Holidays */}
      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 10 }}>{t.settings.holidays}</h2>
        <div className="grid-2">
          <div className="field">
            <label>Date</label>
            <input type="date" value={holDate} onChange={(e) => setHolDate(e.target.value)} />
          </div>
          <div className="field">
            <label>Reason</label>
            <input value={holReasonEn} onChange={(e) => setHolReasonEn(e.target.value)} placeholder="Pongal holiday / supply outage" />
          </div>
        </div>
        <button
          className="btn btn-sm"
          onClick={() => {
            if (!holReasonEn.trim()) return;
            onAddVendorHoliday({
              date: holDate,
              reasonEn: holReasonEn.trim(),
              reasonTa: holReasonEn.trim(),
              kind: 'holiday',
            });
            setHolReasonEn('');
          }}
        >
          Announce holiday
        </button>
        <div style={{ marginTop: 10 }}>
          {vendor.holidays.map((h) => (
            <div key={h.id} className="route-meta">
              • <strong>{h.date}</strong>: {locale === 'ta' ? h.reasonTa : h.reasonEn}
            </div>
          ))}
        </div>
      </div>

      {/* Voice provider keys */}
      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 10 }}>Tamil Voice Providers (Optional)</h2>
        <div className="grid-2">
          <div className="field">
            <label>Bhashini endpoint URL</label>
            <input
              value={settings.bhashiniEndpoint ?? ''}
              onChange={(e) => onUpdateSettings({ bhashiniEndpoint: e.target.value })}
              placeholder="https://dhruva-api.bhashini.gov.in/..."
            />
          </div>
          <div className="field">
            <label>Bhashini API key (stored encrypted on device)</label>
            <input
              type="password"
              value={settings.bhashiniApiKey ?? ''}
              onChange={(e) => onUpdateSettings({ bhashiniApiKey: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Sarvam AI endpoint URL</label>
            <input
              value={settings.sarvamEndpoint ?? ''}
              onChange={(e) => onUpdateSettings({ sarvamEndpoint: e.target.value })}
              placeholder="https://api.sarvam.ai/speech-to-text"
            />
          </div>
          <div className="field">
            <label>Sarvam API key</label>
            <input
              type="password"
              value={settings.sarvamApiKey ?? ''}
              onChange={(e) => onUpdateSettings({ sarvamApiKey: e.target.value })}
            />
          </div>
        </div>
      </div>

      {/* Optional E2EE Sync Server */}
      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 10 }}>
          <Server size={18} /> {t.settings.syncTitle}
        </h2>
        <div className="field">
          <label>Self-hosted sync server URL</label>
          <input
            value={settings.syncServerUrl ?? ''}
            onChange={(e) => onUpdateSettings({ syncServerUrl: e.target.value })}
            placeholder="http://localhost:8787"
          />
        </div>
        <div className="btn-row">
          <button className="btn btn-sm" onClick={() => void handleCheckSyncServer()}>
            Check health
          </button>
          {syncCheckMsg && <span className="route-meta">{syncCheckMsg}</span>}
        </div>
      </div>

      {/* App lock, encrypted backup & restore, wipe */}
      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 10 }}>
          <Lock size={18} /> {t.settings.security}
        </h2>
        <div className="grid-2">
          <div className="field">
            <label>{t.settings.appLockOn}</label>
            <input
              type="password"
              inputMode="numeric"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="4–6 digit PIN"
            />
          </div>
          <div className="btn-row" style={{ alignItems: 'center' }}>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => {
                if (pinInput.length < 4) {
                  setStatusMsg('PIN must be at least 4 digits.');
                  return;
                }
                void onSetAppLockPin(pinInput).then(() => {
                  setPinInput('');
                  setStatusMsg('App lock enabled.');
                });
              }}
            >
              Set PIN
            </button>
            {settings.appLockEnabled && (
              <button className="btn btn-sm" onClick={() => void onSetAppLockPin(null)}>
                Remove PIN
              </button>
            )}
          </div>
        </div>

        <div className="grid-2" style={{ marginTop: 10 }}>
          <div className="field">
            <label>Backup passphrase</label>
            <input
              type="password"
              value={backupPass}
              onChange={(e) => setBackupPass(e.target.value)}
              placeholder="Passphrase for AES-256-GCM backup"
            />
            <button className="btn btn-sm" onClick={() => void handleExportBackup()} style={{ marginTop: 6 }}>
              <Download size={15} /> {t.settings.exportBackup}
            </button>
          </div>
          <div className="field">
            <label>Restore passphrase & file</label>
            <input
              type="password"
              value={restorePass}
              onChange={(e) => setRestorePass(e.target.value)}
              placeholder="Passphrase"
            />
            <label className="btn btn-sm" style={{ marginTop: 6, cursor: 'pointer' }}>
              <Upload size={15} /> {t.settings.restoreBackup}
              <input
                type="file"
                accept=".json"
                style={{ display: 'none' }}
                onChange={(e) => void handleRestoreFile(e.target.files?.[0])}
              />
            </label>
          </div>
        </div>

        <div className="btn-row" style={{ marginTop: 12 }}>
          <button className="btn btn-sm" onClick={onResetDemo}>
            <RefreshCw size={15} /> Reset demo data
          </button>
          <button
            className="btn btn-bad-soft btn-sm"
            onClick={() => {
              if (window.confirm('Delete ALL local encrypted data on this device?')) {
                void onWipeAllData().then(() => setStatusMsg('Local encrypted data wiped.'));
              }
            }}
          >
            <Trash2 size={15} /> {t.settings.wipeData}
          </button>
        </div>
      </div>

      {/* Optional AI (OFF by default) */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Sparkles size={18} /> {t.settings.aiTitle}
          </h2>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.84rem' }}>
            <input
              type="checkbox"
              checked={settings.aiEnabled}
              onChange={(e) => onUpdateSettings({ aiEnabled: e.target.checked })}
              style={{ minHeight: 'auto', width: 18, height: 18 }}
            />
            Enable (opt-in)
          </label>
        </div>
        <p className="route-meta">{t.settings.aiWarning}</p>

        {settings.aiEnabled && (
          <>
            <div className="field">
              <label>Handwritten calendar OCR text (untrusted input preview)</label>
              <textarea value={ocrSample} onChange={(e) => setOcrSample(e.target.value)} />
            </div>
            {injectionCheck.suspicious && (
              <div className="notice-box notice-bad" style={{ marginBottom: 8 }}>
                Prompt-injection pattern detected & quarantined: {injectionCheck.reasons.join(', ')}
              </div>
            )}
            <div className="btn-row">
              <button
                className="btn btn-sm"
                onClick={() => {
                  const preview = buildCalendarExtractionPreviewPayload({
                    month: currentYearMonth(),
                    untrustedTextOrImageNote: ocrSample,
                    model: settings.aiModel ?? 'llama3.2-vision',
                  });
                  setAiPreviewJson(JSON.stringify(preview, null, 2));
                }}
              >
                Inspect exact payload before sending
              </button>
              <button
                className="btn btn-sm"
                onClick={() =>
                  setDraftMsg(
                    draftPoliteMessage({
                      kind: 'gentle_reminder',
                      locale,
                      householdName: state.households[0]?.name ?? 'Family',
                      vendorName: vendor.name,
                      monthLabel: formatMonthLabel(currentYearMonth(), locale),
                      amountFormatted: '₹840.00',
                    }),
                  )
                }
              >
                Draft polite message (offline)
              </button>
            </div>
            {aiPreviewJson && (
              <pre style={{ background: 'var(--surface-alt)', padding: 10, borderRadius: 8, overflowX: 'auto', fontSize: '0.75rem' }}>
                {aiPreviewJson}
              </pre>
            )}
            {draftMsg && (
              <div className="notice-box notice-ok" style={{ marginTop: 8 }}>{draftMsg}</div>
            )}
          </>
        )}
      </div>

      {/* Plain-language DPDP Privacy Notice */}
      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 8 }}>
          <Shield size={18} color="var(--primary)" /> {t.settings.privacyTitle}
        </h2>
        {locale === 'ta' ? (
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.84rem' }}>
            <li><strong>குறைந்தபட்ச தகவல்:</strong> உங்கள் வீட்டு பெயர்/குறிப்பு, விநியோக அட்டவணை மட்டுமே சேமிக்கப்படுகிறது.</li>
            <li><strong>விளம்பரம் & கண்காணிப்பு இல்லை:</strong> மூன்றாம் தரப்பு டிராக்கர்கள், விளம்பரங்கள், தரவு விற்பனை எதுவும் இல்லை.</li>
            <li><strong>நிறுத்த தேதிகளின் தனியுரிமை:</strong> நீங்கள் ஊரில் இல்லாத தேதிகள் சம்பந்தப்பட்ட விநியோகஸ்தருக்கு மட்டுமே பகிரப்படும்.</li>
            <li><strong>சாதன பாதுகாப்பு:</strong> அனைத்து தரவும் AES-256-GCM மூலம் உங்கள் சாதனத்தில் மறையாக்கப்படும்.</li>
            <li><strong>உங்கள் உரிமைகள்:</strong> எப்போது வேண்டுமானாலும் காப்பு பதிவிறக்கம் (Export) அல்லது முழுமையாக நீக்கம் (Delete) செய்யலாம்.</li>
            <li><em>குறிப்பு: இது எளிய மொழி அறிவிப்பு மட்டுமே; சட்ட ஆலோசனை அல்ல.</em></li>
          </ul>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.84rem' }}>
            <li><strong>Minimum data:</strong> Only delivery labels, schedules, and ledger records needed for daily bills are stored.</li>
            <li><strong>Zero trackers, zero ads:</strong> No third-party analytics, no cookies, no data sales, and zero external font CDNs.</li>
            <li><strong>Pause privacy:</strong> Your travel/absence pause dates are shared only with the vendor serving that schedule.</li>
            <li><strong>Encrypted on device:</strong> Local records use AES-256-GCM; optional sync stores only ciphertext the server cannot read.</li>
            <li><strong>Export & deletion:</strong> Full JSON/CSV/Excel export and one-tap deletion are built in.</li>
            <li><em>Plain-language notice aligned with India&apos;s DPDP Act principles — not legal advice.</em></li>
          </ul>
        )}
      </div>

      {/* Audit Log */}
      <div className="card">
        <h2 className="card-title" style={{ marginBottom: 8 }}>Audit Log (latest {Math.min(15, state.auditLog.length)})</h2>
        {state.auditLog.slice(0, 15).map((a) => (
          <div key={a.id} className="route-meta" style={{ borderBottom: '1px solid var(--border)', padding: '5px 0' }}>
            <strong>[{a.category}]</strong> {a.summary} · <em>{a.actorRole}</em> · {a.timestamp.slice(0, 16).replace('T', ' ')}
          </div>
        ))}
      </div>
    </>
  );
}
