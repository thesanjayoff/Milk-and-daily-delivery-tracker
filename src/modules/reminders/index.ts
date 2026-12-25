/**
 * Reusable gentle reminder module.
 * - Enforces quiet hours (including midnight wraparound, e.g., 21:30–05:30).
 * - Enforces polite caps for payment reminders (no nagging, no shaming).
 * - Exports RFC 5545 iCalendar (.ics) events for reliable OS-level reminders
 *   where browser PWA background notifications are restricted (e.g. iOS Safari).
 */

import { isWithinQuietHours } from '../../utils/dates';

export type ReminderCategory =
  | 'pause_cutoff'
  | 'missing_delivery'
  | 'rate_change'
  | 'low_balance'
  | 'polite_payment';

export interface ReminderItem {
  id: string;
  category: ReminderCategory;
  titleEn: string;
  titleTa: string;
  bodyEn: string;
  bodyTa: string;
  scheduledHHMM?: string;
  householdId?: string;
  targetDate?: string; // YYYY-MM-DD
}

export interface QuietHoursConfig {
  enabled: boolean;
  startHHMM: string;
  endHHMM: string;
}

export function shouldSuppressForQuietHours(config: QuietHoursConfig, now = new Date()): boolean {
  if (!config.enabled) return false;
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return isWithinQuietHours(`${hh}:${mm}`, config.startHHMM, config.endHHMM);
}

/**
 * Check if a polite payment reminder may be sent to a household without exceeding caps.
 */
export function canSendPolitePaymentReminder(params: {
  sentDatesIso: string[];
  month: string; // YYYY-MM
  nowDate: string; // YYYY-MM-DD
  maxPerMonth?: number;
  minDaysBetween?: number;
}): { allowed: boolean; reason?: 'monthly_cap_reached' | 'cooldown_active' } {
  const maxPerMonth = params.maxPerMonth ?? 3;
  const minDaysBetween = params.minDaysBetween ?? 5;

  const inMonth = params.sentDatesIso.filter((d) => d.slice(0, 7) === params.month);
  if (inMonth.length >= maxPerMonth) {
    return { allowed: false, reason: 'monthly_cap_reached' };
  }

  const latest = [...params.sentDatesIso].sort().pop();
  if (latest) {
    const a = Date.parse(`${latest.slice(0, 10)}T00:00:00Z`);
    const b = Date.parse(`${params.nowDate}T00:00:00Z`);
    const daysSince = Math.round((b - a) / 86_400_000);
    if (daysSince < minDaysBetween) {
      return { allowed: false, reason: 'cooldown_active' };
    }
  }

  return { allowed: true };
}

/**
 * Attempt to show a gentle local browser/SW notification respecting quiet hours.
 */
export async function showGentleNotification(
  reminder: ReminderItem,
  locale: 'ta' | 'en',
  quietHours: QuietHoursConfig,
  now = new Date(),
): Promise<{ delivered: boolean; channel: 'service_worker' | 'notification_api' | 'suppressed_quiet_hours' | 'permission_needed' }> {
  if (shouldSuppressForQuietHours(quietHours, now)) {
    return { delivered: false, channel: 'suppressed_quiet_hours' };
  }
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { delivered: false, channel: 'permission_needed' };
  }
  if (Notification.permission !== 'granted') {
    return { delivered: false, channel: 'permission_needed' };
  }

  const title = locale === 'ta' ? reminder.titleTa : reminder.titleEn;
  const body = locale === 'ta' ? reminder.bodyTa : reminder.bodyEn;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/icon.svg',
          badge: '/icon.svg',
          tag: reminder.id,
        });
        return { delivered: true, channel: 'service_worker' };
      }
    }
  } catch {
    // Fall back to direct Notification constructor
  }

  new Notification(title, { body, icon: '/icon.svg', tag: reminder.id });
  return { delivered: true, channel: 'notification_api' };
}

function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function toIcsDateTime(dateIso: string, hhmm: string): string {
  const [y, m, d] = dateIso.split('-');
  const [hh, mm] = hhmm.split(':');
  return `${y}${m}${d}T${hh}${mm}00`;
}

/**
 * Generate an RFC 5545 .ics calendar file for recurring daily pause-cutoff reminders.
 * Useful on iOS & battery-restricted Android phones where PWA alarms are unreliable.
 */
export function generateReminderIcs(params: {
  appName: string;
  title: string;
  description: string;
  startDate: string; // YYYY-MM-DD
  hhmm: string; // HH:MM
  recurringDaily?: boolean;
}): string {
  const dtStart = toIcsDateTime(params.startDate, params.hhmm);
  const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const uid = `reminder-${params.startDate}-${params.hhmm.replace(':', '')}@local`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${escapeIcsText(params.appName)}//Reminders//EN`,
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    'DURATION:PT15M',
    `SUMMARY:${escapeIcsText(params.title)}`,
    `DESCRIPTION:${escapeIcsText(params.description)}`,
    ...(params.recurringDaily ? ['RRULE:FREQ=DAILY'] : []),
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(params.title)}`,
    'TRIGGER:-PT10M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.join('\r\n') + '\r\n';
}
