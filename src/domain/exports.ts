/**
 * Statement and collection export utilities:
 * - CSV (UTF-8 with BOM so Excel renders Tamil Unicode accurately, formula-injection safe)
 * - Genuine OOXML Excel (.xlsx) generated client-side via `fflate` (zero network, full Tamil Unicode)
 * - Printable HTML/PDF statement using the OS HarfBuzz/DirectWrite text shaper for crisp Tamil ligatures
 * - WhatsApp click-to-chat URL (no messaging provider required, opens vendor's own WhatsApp)
 * - Local SVG QR generation (UPI display & high-entropy invite codes)
 */

import { zipSync, strToU8 } from 'fflate';
import QRCode from 'qrcode';
import { APP_CONFIG } from '../config/app';
import type { Household, LocaleCode, MonthlyStatement, VendorProfile } from '../types/domain';
import { formatMonthLabel, formatShortDate } from '../utils/dates';
import { formatPaise, formatQtyMilli } from '../utils/money';
import { escapeCsvCell, escapeHtml, normalizeIndianPhone } from '../utils/sanitize';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function buildStatementCsv(stmt: MonthlyStatement, household: Household, locale: LocaleCode): string {
  const headers = [
    locale === 'ta' ? 'தேதி' : 'Date',
    locale === 'ta' ? 'பொருள்' : 'Item',
    locale === 'ta' ? 'வகை' : 'Variant',
    locale === 'ta' ? 'நிலை' : 'Status',
    locale === 'ta' ? 'அளவு' : 'Qty',
    locale === 'ta' ? 'விலை (₹)' : 'Rate (INR)',
    locale === 'ta' ? 'தொகை (₹)' : 'Amount (INR)',
    locale === 'ta' ? 'குறிப்பு' : 'Note',
  ];

  const rows: string[][] = [
    headers.map((h) => escapeCsvCell(h)),
    ...stmt.lines.map((l) => [
      escapeCsvCell(l.serviceDate),
      escapeCsvCell(locale === 'ta' ? l.itemNameTa : l.itemNameEn),
      escapeCsvCell(locale === 'ta' ? l.variantLabelTa : l.variantLabelEn),
      escapeCsvCell(l.status),
      escapeCsvCell(formatQtyMilli(l.qtyMilli)),
      escapeCsvCell((l.ratePaise / 100).toFixed(2)),
      escapeCsvCell((l.amountPaise / 100).toFixed(2)),
      escapeCsvCell(l.note ?? ''),
    ]),
    [],
    [escapeCsvCell(locale === 'ta' ? 'வீடு' : 'Household'), escapeCsvCell(household.name)],
    [escapeCsvCell(locale === 'ta' ? 'முன் பாக்கி' : 'Previous Balance'), escapeCsvCell((stmt.previousBalancePaise / 100).toFixed(2))],
    [escapeCsvCell(locale === 'ta' ? 'மொத்த விநியோகம்' : 'Total Deliveries'), escapeCsvCell((stmt.subtotalChargePaise / 100).toFixed(2))],
    [escapeCsvCell(locale === 'ta' ? 'பெறப்பட்ட தொகை' : 'Payments Received'), escapeCsvCell((stmt.paymentsReceivedPaise / 100).toFixed(2))],
    [escapeCsvCell(locale === 'ta' ? 'முன்பணம் கழிவு' : 'Advance Applied'), escapeCsvCell((stmt.advanceAppliedPaise / 100).toFixed(2))],
    [escapeCsvCell(locale === 'ta' ? 'செலுத்த வேண்டியது' : 'Amount Due'), escapeCsvCell((stmt.amountDuePaise / 100).toFixed(2))],
  ];

  // Prefix UTF-8 BOM so Microsoft Excel detects UTF-8 Tamil text properly
  return '\uFEFF' + rows.map((r) => r.join(',')).join('\r\n') + '\r\n';
}

export function downloadStatementCsv(stmt: MonthlyStatement, household: Household, locale: LocaleCode): void {
  const csv = buildStatementCsv(stmt, household, locale);
  const safeName = household.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24) || 'household';
  triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${APP_CONFIG.shortName}-${safeName}-${stmt.month}.csv`);
}

function escapeXml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/**
 * Create a genuine OOXML .xlsx file client-side using pure inline strings & numbers.
 * Preserves full Tamil Unicode and avoids heavy/vulnerable spreadsheet bundles.
 */
export function buildXlsxBytes(sheetName: string, rows: Array<Array<string | number>>): Uint8Array {
  const safeSheet = escapeXml(sheetName.slice(0, 31) || 'Statement');

  const sheetRowsXml = rows
    .map((row, rIdx) => {
      const cells = row
        .map((val, cIdx) => {
          const ref = `${colLetter(cIdx)}${rIdx + 1}`;
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c r="${ref}" t="n"><v>${val}</v></c>`;
          }
          let text = String(val ?? '');
          if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join('');

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${safeSheet}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`;

  const worksheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${sheetRowsXml}</sheetData>
</worksheet>`;

  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rootRels),
    'xl/workbook.xml': strToU8(workbook),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRels),
    'xl/worksheets/sheet1.xml': strToU8(worksheet),
  });
}

export function downloadStatementXlsx(stmt: MonthlyStatement, household: Household, locale: LocaleCode): void {
  const rows: Array<Array<string | number>> = [
    [locale === 'ta' ? `${APP_CONFIG.appNameTa} - மாதாந்திர கணக்கு` : `${APP_CONFIG.appName} - Monthly Statement`, stmt.month],
    [locale === 'ta' ? 'வீடு' : 'Household', household.name],
    [],
    [
      locale === 'ta' ? 'தேதி' : 'Date',
      locale === 'ta' ? 'பொருள்' : 'Item',
      locale === 'ta' ? 'வகை' : 'Variant',
      locale === 'ta' ? 'நிலை' : 'Status',
      locale === 'ta' ? 'அளவு' : 'Qty',
      locale === 'ta' ? 'விலை (₹)' : 'Rate (INR)',
      locale === 'ta' ? 'தொகை (₹)' : 'Amount (INR)',
      locale === 'ta' ? 'குறிப்பு' : 'Note',
    ],
    ...stmt.lines.map((l) => [
      l.serviceDate,
      locale === 'ta' ? l.itemNameTa : l.itemNameEn,
      locale === 'ta' ? l.variantLabelTa : l.variantLabelEn,
      l.status,
      Number(formatQtyMilli(l.qtyMilli)),
      Number((l.ratePaise / 100).toFixed(2)),
      Number((l.amountPaise / 100).toFixed(2)),
      l.note ?? '',
    ]),
    [],
    [locale === 'ta' ? 'முன் பாக்கி' : 'Previous Balance', Number((stmt.previousBalancePaise / 100).toFixed(2))],
    [locale === 'ta' ? 'மொத்த விநியோகம்' : 'Total Deliveries', Number((stmt.subtotalChargePaise / 100).toFixed(2))],
    [locale === 'ta' ? 'பெறப்பட்ட தொகை' : 'Payments Received', Number((stmt.paymentsReceivedPaise / 100).toFixed(2))],
    [locale === 'ta' ? 'முன்பணம் கழிவு' : 'Advance Applied', Number((stmt.advanceAppliedPaise / 100).toFixed(2))],
    [locale === 'ta' ? 'செலுத்த வேண்டியது' : 'Amount Due', Number((stmt.amountDuePaise / 100).toFixed(2))],
  ];

  const bytes = buildXlsxBytes(stmt.month, rows);
  const safeName = household.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24) || 'household';
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  triggerDownload(
    new Blob([copy], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `${APP_CONFIG.shortName}-${safeName}-${stmt.month}.xlsx`,
  );
}

/**
 * Build WhatsApp-ready statement summary text (Tamil or English).
 */
export function buildWhatsAppStatementText(
  stmt: MonthlyStatement,
  household: Household,
  vendor: VendorProfile,
  locale: LocaleCode,
): string {
  const monthLabel = formatMonthLabel(stmt.month, locale);
  const bandsText = stmt.rateBands
    .map((b) => {
      const name = locale === 'ta' ? `${b.itemNameTa} (${b.variantLabelTa})` : `${b.itemNameEn} (${b.variantLabelEn})`;
      return `• ${name}: ${formatQtyMilli(b.totalQtyMilli)} × ${formatPaise(b.ratePaise)} = ${formatPaise(b.subtotalPaise)}`;
    })
    .join('\n');

  if (locale === 'ta') {
    const lines = [
      `*${APP_CONFIG.appNameTa} — ${monthLabel} கணக்கு*`,
      `விநியோகஸ்தர்: ${vendor.nameTa ?? vendor.name}`,
      `வீடு: ${household.nameTa ?? household.name}`,
      `வந்தது: ${stmt.counts.delivered} | தவறியது: ${stmt.counts.missed} | நிறுத்தம்: ${stmt.counts.paused} | கூடுதல்: ${stmt.counts.extras}`,
      bandsText,
      stmt.previousBalancePaise !== 0 ? `முன் பாக்கி: ${formatPaise(stmt.previousBalancePaise)}` : '',
      stmt.paymentsReceivedPaise > 0 ? `பெறப்பட்டது: ${formatPaise(stmt.paymentsReceivedPaise)}` : '',
      `*செலுத்த வேண்டிய தொகை: ${formatPaise(stmt.amountDuePaise)}*`,
      vendor.upiId ? `UPI (குறிப்பு மட்டும்): ${vendor.upiId}` : '',
      'குறிப்பு: ஏதேனும் மாற்றம் இருந்தால் தெரியப்படுத்தவும். நன்றி!',
    ];
    return lines.filter(Boolean).join('\n');
  }

  const lines = [
    `*${APP_CONFIG.appName} — ${monthLabel} Statement*`,
    `Vendor: ${vendor.name}`,
    `Household: ${household.name}`,
    `Delivered: ${stmt.counts.delivered} | Missed: ${stmt.counts.missed} | Paused: ${stmt.counts.paused} | Extras: ${stmt.counts.extras}`,
    bandsText,
    stmt.previousBalancePaise !== 0 ? `Previous balance: ${formatPaise(stmt.previousBalancePaise)}` : '',
    stmt.paymentsReceivedPaise > 0 ? `Payments recorded: ${formatPaise(stmt.paymentsReceivedPaise)}` : '',
    `*Amount due: ${formatPaise(stmt.amountDuePaise)}*`,
    vendor.upiId ? `Vendor UPI (pay in your own app): ${vendor.upiId}` : '',
    'Please reply if any day looks wrong. Thank you!',
  ];
  return lines.filter(Boolean).join('\n');
}

export function buildWhatsAppClickToChatUrl(text: string, phone?: string): string {
  const encoded = encodeURIComponent(text);
  const norm = phone ? normalizeIndianPhone(phone) : '';
  return norm ? `https://wa.me/${norm}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

/**
 * Open a clean printable HTML statement for saving as PDF with native Tamil Unicode shaping.
 */
export function buildPrintableStatementHtml(
  stmt: MonthlyStatement,
  household: Household,
  vendor: VendorProfile,
  locale: LocaleCode,
): string {
  const monthLabel = formatMonthLabel(stmt.month, locale);
  const title = locale === 'ta'
    ? `${APP_CONFIG.appNameTa} — ${monthLabel} மாதாந்திர கணக்கு`
    : `${APP_CONFIG.appName} — ${monthLabel} Monthly Statement`;

  const bandRows = stmt.rateBands
    .map(
      (b) => `<tr>
        <td>${escapeHtml(locale === 'ta' ? b.itemNameTa : b.itemNameEn)} (${escapeHtml(locale === 'ta' ? b.variantLabelTa : b.variantLabelEn)})</td>
        <td>${escapeHtml(formatShortDate(b.fromDate, locale))} – ${escapeHtml(formatShortDate(b.toDate, locale))}</td>
        <td class="num">${escapeHtml(formatQtyMilli(b.totalQtyMilli))}</td>
        <td class="num">${escapeHtml(formatPaise(b.ratePaise))}</td>
        <td class="num"><strong>${escapeHtml(formatPaise(b.subtotalPaise))}</strong></td>
      </tr>`,
    )
    .join('');

  const detailRows = stmt.lines
    .map(
      (l) => `<tr>
        <td>${escapeHtml(formatShortDate(l.serviceDate, locale))}</td>
        <td>${escapeHtml(locale === 'ta' ? l.itemNameTa : l.itemNameEn)}</td>
        <td>${escapeHtml(l.status)}${l.isCorrected ? ' *' : ''}</td>
        <td class="num">${escapeHtml(formatQtyMilli(l.qtyMilli))}</td>
        <td class="num">${escapeHtml(formatPaise(l.ratePaise))}</td>
        <td class="num">${escapeHtml(formatPaise(l.amountPaise))}</td>
      </tr>`,
    )
    .join('');

  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: "Nirmala UI", "Noto Sans Tamil", system-ui, sans-serif; color: #16242A; margin: 24px; line-height: 1.45; }
  h1 { margin: 0 0 4px; font-size: 20px; color: #0F4C5C; }
  .meta { font-size: 13px; color: #4A5A60; margin-bottom: 16px; }
  .summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 16px 0; }
  .card { border: 1px solid #D5DCE0; border-radius: 8px; padding: 10px 12px; }
  .label { font-size: 11px; color: #54656C; text-transform: uppercase; }
  .val { font-size: 16px; font-weight: 700; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 12px; }
  th, td { border-bottom: 1px solid #E2E7EA; padding: 6px 8px; text-align: left; }
  th { background: #F0F4F5; font-weight: 700; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .note { margin-top: 16px; font-size: 11px; color: #54656C; border-top: 1px solid #E2E7EA; padding-top: 8px; }
  @media print { body { margin: 12mm; } button { display: none; } }
</style>
</head>
<body>
  <button onclick="window.print()" style="float:right;padding:8px 14px;background:#0F4C5C;color:#fff;border:none;border-radius:6px;cursor:pointer;">${locale === 'ta' ? 'PDF சேமிக்க / அச்சிட' : 'Print / Save PDF'}</button>
  <h1>${escapeHtml(title)}</h1>
  <div class="meta">
    ${escapeHtml(locale === 'ta' ? vendor.nameTa ?? vendor.name : vendor.name)} · ${escapeHtml(vendor.serviceArea)}<br/>
    ${escapeHtml(locale === 'ta' ? 'வீடு' : 'Household')}: <strong>${escapeHtml(household.nameTa ?? household.name)}</strong> (${escapeHtml(household.streetLabel)})<br/>
    ${escapeHtml(locale === 'ta' ? 'நிலை' : 'Status')}: ${escapeHtml(stmt.status)} · Hash: ${escapeHtml(stmt.snapshotHash)}
  </div>
  <div class="summary">
    <div class="card"><div class="label">${escapeHtml(locale === 'ta' ? 'மொத்த விநியோகம்' : 'Deliveries + Extras')}</div><div class="val">${escapeHtml(formatPaise(stmt.subtotalChargePaise))}</div></div>
    <div class="card"><div class="label">${escapeHtml(locale === 'ta' ? 'பெறப்பட்ட / முன்பணம்' : 'Paid / Advance')}</div><div class="val">${escapeHtml(formatPaise(stmt.paymentsReceivedPaise + stmt.advanceAppliedPaise))}</div></div>
    <div class="card"><div class="label">${escapeHtml(locale === 'ta' ? 'செலுத்த வேண்டியது' : 'Amount Due')}</div><div class="val">${escapeHtml(formatPaise(stmt.amountDuePaise))}</div></div>
  </div>
  <h3>${escapeHtml(locale === 'ta' ? 'விலை வாரியான சுருக்கம்' : 'Rate-Period Summary')}</h3>
  <table>
    <thead><tr>
      <th>${escapeHtml(locale === 'ta' ? 'பொருள்' : 'Item')}</th>
      <th>${escapeHtml(locale === 'ta' ? 'காலம்' : 'Period')}</th>
      <th class="num">${escapeHtml(locale === 'ta' ? 'அளவு' : 'Qty')}</th>
      <th class="num">${escapeHtml(locale === 'ta' ? 'விலை' : 'Rate')}</th>
      <th class="num">${escapeHtml(locale === 'ta' ? 'கூட்டுத்தொகை' : 'Subtotal')}</th>
    </tr></thead>
    <tbody>${bandRows}</tbody>
  </table>
  <h3>${escapeHtml(locale === 'ta' ? 'நாள் வாரியான விவரம்' : 'Day-by-Day Record')}</h3>
  <table>
    <thead><tr>
      <th>${escapeHtml(locale === 'ta' ? 'தேதி' : 'Date')}</th>
      <th>${escapeHtml(locale === 'ta' ? 'பொருள்' : 'Item')}</th>
      <th>${escapeHtml(locale === 'ta' ? 'நிலை' : 'Status')}</th>
      <th class="num">${escapeHtml(locale === 'ta' ? 'அளவு' : 'Qty')}</th>
      <th class="num">${escapeHtml(locale === 'ta' ? 'விலை' : 'Rate')}</th>
      <th class="num">${escapeHtml(locale === 'ta' ? 'தொகை' : 'Amount')}</th>
    </tr></thead>
    <tbody>${detailRows}</tbody>
  </table>
  <div class="note">
    ${escapeHtml(locale === 'ta' ? APP_CONFIG.disclaimerShortTa : APP_CONFIG.disclaimerShortEn)}
    ${vendor.upiId ? `<br/>UPI (display only): ${escapeHtml(vendor.upiId)}` : ''}
  </div>
</body>
</html>`;
}

export function openPrintableStatement(
  stmt: MonthlyStatement,
  household: Household,
  vendor: VendorProfile,
  locale: LocaleCode,
): void {
  const html = buildPrintableStatementHtml(stmt, household, vendor, locale);
  const win = window.open('', '_blank', 'noopener,noreferrer');
  if (win) {
    win.document.open();
    win.document.write(html);
    win.document.close();
  } else {
    triggerDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), `${APP_CONFIG.shortName}-${stmt.month}.html`);
  }
}

export async function generateQrSvg(text: string, width = 180): Promise<string> {
  return QRCode.toString(text, {
    type: 'svg',
    width,
    margin: 1,
    color: { dark: '#0F4C5C', light: '#FFFFFF' },
    errorCorrectionLevel: 'M',
  });
}
