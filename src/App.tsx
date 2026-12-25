import { useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  ClipboardList,
  ReceiptIndianRupee,
  Settings,
  WifiOff,
  Languages,
} from 'lucide-react';
import { APP_CONFIG } from './config/app';
import { getTranslations } from './i18n';
import { useAppState } from './store/useAppState';
import type { ParsedVoiceCommand } from './modules/voice';
import type { UserRole } from './types/domain';
import { VendorRouteView } from './components/VendorRouteView';
import { HouseholdCalendarView } from './components/HouseholdCalendarView';
import { StatementsView } from './components/StatementsView';
import { InsightsView } from './components/InsightsView';
import { SettingsView } from './components/SettingsView';
import { VoiceEntryModal } from './components/VoiceEntryModal';
import { AppLockGate } from './components/AppLockGate';

type TabId = 'route' | 'calendar' | 'statements' | 'insights' | 'settings';

export function App() {
  const {
    state,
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
  } = useAppState();

  const locale = state.settings.locale;
  const t = getTranslations(locale);
  const isVendor = state.settings.activeRole.startsWith('vendor');

  const [tab, setTab] = useState<TabId>(isVendor ? 'route' : 'calendar');
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [unlocked, setUnlocked] = useState(false);

  if (state.settings.appLockEnabled && !unlocked) {
    return (
      <AppLockGate
        onVerify={verifyAppLockPin}
        onUnlocked={() => setUnlocked(true)}
      />
    );
  }

  const handleVoiceConfirm = (cmd: ParsedVoiceCommand) => {
    const hhId = state.settings.activeHouseholdId;
    const sub = state.subscriptions.find(
      (s) => s.householdId === hhId && (!cmd.itemHint || state.items.find((i) => i.id === s.itemId)?.category === cmd.itemHint),
    ) ?? state.subscriptions.find((s) => s.householdId === hhId);

    if (cmd.action === 'pause') {
      addPauseOrChange({
        householdId: hhId,
        kind: 'pause',
        startDate: cmd.targetDate,
        endDate: cmd.endDate ?? cmd.targetDate,
        reason: `Voice: "${cmd.rawTranscript}"`,
      });
    } else if (cmd.action === 'extra' && sub) {
      addExtraOrder({
        householdId: hhId,
        itemId: sub.itemId,
        variantId: sub.variantId,
        date: cmd.targetDate,
        qtyMilli: cmd.qtyMilli || 1000,
        note: `Voice: "${cmd.rawTranscript}"`,
      });
    } else if ((cmd.action === 'delivered' || cmd.action === 'missed') && sub) {
      recordDeliveryEvent({
        householdId: hhId,
        subscriptionId: sub.id,
        itemId: sub.itemId,
        variantId: sub.variantId,
        serviceDate: cmd.targetDate,
        status: cmd.action,
        scheduledQtyMilli: sub.qtyMilli,
        actualQtyMilli: cmd.action === 'missed' ? 0 : cmd.qtyMilli || sub.qtyMilli,
        note: `Voice: "${cmd.rawTranscript}"`,
      });
    } else if (cmd.action === 'qty_change') {
      addPauseOrChange({
        householdId: hhId,
        kind: 'qty_change',
        startDate: cmd.targetDate,
        endDate: cmd.targetDate,
        overrideQtyMilli: cmd.qtyMilli,
        reason: `Voice: "${cmd.rawTranscript}"`,
      });
    }
    setVoiceOpen(false);
  };

  const handleQuickConfirmToday = (householdId: string, date: string) => {
    const hhSubs = state.subscriptions.filter((s) => s.householdId === householdId && s.active);
    for (const s of hhSubs) {
      recordDeliveryEvent({
        householdId,
        subscriptionId: s.id,
        itemId: s.itemId,
        variantId: s.variantId,
        serviceDate: date,
        status: 'delivered',
        scheduledQtyMilli: s.qtyMilli,
        actualQtyMilli: s.qtyMilli,
        note: 'Quick-confirmed by household',
      });
    }
  };

  return (
    <div
      className="app-shell"
      data-font-scale={state.settings.fontScale}
      data-contrast={state.settings.highContrast ? 'high' : 'normal'}
    >
      <header className="topbar">
        <div className="brand-wrap">
          <img src="/icon.svg" alt="" className="brand-logo" />
          <div>
            <div className="brand-title">
              {locale === 'ta' ? APP_CONFIG.appNameTa : APP_CONFIG.appName}
            </div>
            <div className="brand-sub">
              {locale === 'ta' ? APP_CONFIG.appName : APP_CONFIG.appNameTa}
            </div>
          </div>
        </div>

        <div className="topbar-controls">
          <select
            className="role-select"
            value={state.settings.activeRole}
            onChange={(e) => {
              const role = e.target.value as UserRole;
              updateSettings({ activeRole: role });
              if (role.startsWith('household') && tab === 'route') {
                setTab('calendar');
              }
            }}
            aria-label={t.roles.switchRole}
          >
            <option value="vendor_owner">{t.roles.vendor_owner}</option>
            <option value="vendor_helper">{t.roles.vendor_helper}</option>
            <option value="household_owner">{t.roles.household_owner}</option>
            <option value="household_editor">{t.roles.household_editor}</option>
          </select>

          <button
            className="pill-btn"
            onClick={() => updateSettings({ locale: locale === 'ta' ? 'en' : 'ta' })}
            aria-label="Toggle language"
          >
            <Languages size={15} /> {locale === 'ta' ? 'EN' : 'தமிழ்'}
          </button>
        </div>
      </header>

      {state.isDemoData && (
        <div className="demo-strip">
          <span>{t.common.demoBanner}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <WifiOff size={13} /> {t.common.offline}
          </span>
        </div>
      )}

      <main className="main-content">
        {tab === 'route' && (
          <VendorRouteView
            state={state}
            locale={locale}
            onRecordDelivery={recordDeliveryEvent}
            onBulkMarkDelivered={bulkMarkDelivered}
            onDecidePause={decidePauseRequest}
            onDecideExtra={decideExtraRequest}
            onAddExtra={addExtraOrder}
            onOpenVoice={() => setVoiceOpen(true)}
          />
        )}

        {tab === 'calendar' && (
          <HouseholdCalendarView
            state={state}
            locale={locale}
            activeHouseholdId={state.settings.activeHouseholdId}
            onSelectHousehold={(hhId) => updateSettings({ activeHouseholdId: hhId })}
            onQuickConfirmToday={handleQuickConfirmToday}
            onRaiseDispute={raiseDispute}
            onAddPause={addPauseOrChange}
            onAddExtra={addExtraOrder}
            onAcknowledgeRate={acknowledgeRate}
            onOpenVoice={() => setVoiceOpen(true)}
          />
        )}

        {tab === 'statements' && (
          <StatementsView
            state={state}
            locale={locale}
            activeHouseholdId={state.settings.activeHouseholdId}
            onSelectHousehold={(hhId) => updateSettings({ activeHouseholdId: hhId })}
            onUpdateStatementStatus={updateStatementStatus}
            onResolveDispute={resolveDispute}
            onRecordPayment={recordPayment}
            onConfirmPaymentReceipt={confirmPaymentReceipt}
            onLogPoliteReminderSent={logPoliteReminderSent}
          />
        )}

        {tab === 'insights' && (
          <InsightsView
            state={state}
            locale={locale}
            activeHouseholdId={state.settings.activeHouseholdId}
            onAddPause={addPauseOrChange}
          />
        )}

        {tab === 'settings' && (
          <SettingsView
            state={state}
            locale={locale}
            onUpdateSettings={updateSettings}
            onUpdateVendor={updateVendorProfile}
            onAddRateChange={addRateChange}
            onAddCatalogueItem={addCatalogueItem}
            onAddVendorHoliday={addVendorHoliday}
            onAddHousehold={addHousehold}
            onRegenerateInvite={regenerateInviteCode}
            onRevokeInvite={revokeInviteCode}
            onSetAppLockPin={setAppLockPin}
            onRestoreState={replaceStateFromRestore}
            onResetDemo={resetToFreshDemo}
            onWipeAllData={wipeAllData}
          />
        )}

        <footer className="footer-disclaimer">
          {locale === 'ta' ? APP_CONFIG.disclaimerShortTa : APP_CONFIG.disclaimerShortEn}
        </footer>
      </main>

      <nav className="bottom-nav" aria-label="Main navigation">
        <div className="bottom-nav-inner">
          <button
            className={`nav-tab ${tab === 'route' ? 'active' : ''}`}
            onClick={() => setTab('route')}
          >
            <ClipboardList size={21} />
            <span>{t.nav.route}</span>
          </button>
          <button
            className={`nav-tab ${tab === 'calendar' ? 'active' : ''}`}
            onClick={() => setTab('calendar')}
          >
            <CalendarDays size={21} />
            <span>{t.nav.calendar}</span>
          </button>
          <button
            className={`nav-tab ${tab === 'statements' ? 'active' : ''}`}
            onClick={() => setTab('statements')}
          >
            <ReceiptIndianRupee size={21} />
            <span>{t.nav.statements}</span>
          </button>
          <button
            className={`nav-tab ${tab === 'insights' ? 'active' : ''}`}
            onClick={() => setTab('insights')}
          >
            <BarChart3 size={21} />
            <span>{t.nav.insights}</span>
          </button>
          <button
            className={`nav-tab ${tab === 'settings' ? 'active' : ''}`}
            onClick={() => setTab('settings')}
          >
            <Settings size={21} />
            <span>{t.nav.settings}</span>
          </button>
        </div>
      </nav>

      {voiceOpen && (
        <VoiceEntryModal
          locale={locale}
          settings={state.settings}
          onConfirm={handleVoiceConfirm}
          onClose={() => setVoiceOpen(false)}
        />
      )}
    </div>
  );
}
export default App;
