/**
 * Single source of truth for application branding and defaults.
 * Rename the app here to rebrand everywhere in UI, exports, PDFs, and messages.
 */
export const APP_CONFIG = {
  appName: 'Pal Kanakku',
  appNameTa: 'பால் கணக்கு',
  shortName: 'Pal Kanakku',
  taglineEn: 'Shared daily-delivery ledger & monthly bill tracker',
  taglineTa: 'வீடு மற்றும் விநியோகஸ்தர்களுக்கான தினசரி விநியோகக் கணக்கு',
  currencyCode: 'INR',
  currencySymbol: '₹',
  defaultLocale: 'ta' as 'ta' | 'en',
  storageDbName: 'pal-kanakku-encrypted-db',
  storageVersion: 1,
  disclaimerShortEn: 'Not accounting, tax, or legal software. Amounts are notes only; no payments are processed.',
  disclaimerShortTa: 'இது கணக்கியல், வரி அல்லது சட்ட மென்பொருள் அல்ல. தொகைகள் குறிப்புகள் மட்டுமே; ஆப்பில் பணம் அனுப்ப முடியாது.',
  defaultQuietHours: {
    enabled: true,
    startHHMM: '21:30',
    endHHMM: '05:30',
  },
  maxPoliteRemindersPerMonth: 3,
  minDaysBetweenPaymentReminders: 5,
  inviteCodeTtlHours: 72,
  statementLinkTtlDays: 30,
} as const;

export type AppLocale = 'ta' | 'en';
