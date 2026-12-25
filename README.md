# Pal Kanakku · பால் கணக்கு

An **offline-first, privacy-first daily-delivery tracker and monthly bill generator** for households and local vendors (milk, newspaper, water cans, curd, flowers, vegetables, tiffin).

> **Rename anywhere:** the app name lives in a single config constant: `src/config/app.ts` (`APP_CONFIG.appName`, `APP_CONFIG.appNameTa`, `APP_CONFIG.shortName`).

> **Plain disclaimers:**
> - **Not accounting, tax, or legal software.** No legal advice is given.
> - **No payments are handled.** The app records payment notes, advances, and deposits. Optional UPI QR / deep links only open the user's own UPI app; the vendor manually confirms receipt.
> - **Zero ads, zero tracking, zero data sales.** Zero third-party analytics, zero cookies, zero external font CDNs.
> - **DPDP Act privacy notice** (in Tamil & English inside *More → Privacy*) is written in plain language and is **not legal advice**.

---

## Why an Installable PWA (and Notification Trade-off)

- **Chosen stack:** React 19 + TypeScript + Vite + `vite-plugin-pwa` (Workbox offline service worker) + Node.js zero-dependency `node:sqlite` E2EE sync server.
- **Why PWA over native:** Local milk vendors and older household members can open a WhatsApp link and install directly on low-end Android phones with zero app-store friction, small precached bundle, instant offline launch, and accurate OS Tamil Unicode shaping (no embedded font bloat).
- **Honest notification trade-off:** Background scheduled web notifications are unreliable on iOS Safari PWAs and aggressive Android OEM battery savers. To stay reliable, Pal Kanakku pairs:
  1. Browser / Service Worker local notifications (when granted, respecting quiet hours),
  2. In-app gentle reminder banners (pause cutoff, rate notices, low prepaid balance), and
  3. One-tap **RFC 5545 `.ics` calendar export** so the phone's OS clock/calendar handles daily cutoff alarms reliably.

---

## Quick Start

### 1. Run the App (Offline-First PWA with Fictional Demo Data)

```bash
pnpm install
pnpm dev
```

Open `http://localhost:5173`. First run loads **clearly fictional demo data**:
- 1 fictional vendor (`Kaveri Demo Dairy` / `காவேரி மாதிரி பால்`, fictional UPI `demo.vendor@upi`)
- 40 fictional households in route order (mixed app-users and PDF/WhatsApp-only homes)
- 3 items with clearly fictional rates (Milk, Curd, Water Can)
- Mid-month rate change on Milk Toned 500 ml with household acknowledgement banner
- Pauses, a pending late pause request, extras, a vendor holiday, an open disputed day, a visible correction entry, prepaid cards, and 2 months of statements

### 2. Build for Production

```bash
pnpm build
pnpm preview
```

### 3. Run the Self-Hostable Single-Container E2EE Sync Server

```bash
# Directly with Node 22.13+ (zero npm dependencies!)
SYNC_DB_PATH=./data/sync.sqlite PORT=8787 pnpm server

# Or with Docker Compose
docker compose up --build -d
```

The server stores **only AES-256-GCM ciphertext envelopes** (`iv`, `ct`, `alg`, `v`). It never sees addresses, schedules, pause dates, amounts, names, or notes.

### 4. Run Tests & Evaluation Suites

```bash
pnpm test              # Full suite (60 tests)
pnpm eval:billing      # fast-check property tests + 30 synthetic-anonymised reference bills
pnpm eval:security     # Live localhost RBAC isolation, revocation, rate-limit, E2EE & deletion tests
pnpm eval:sync         # 5-day divergent offline vendor/household merge test
pnpm eval:voice        # Tamil Unicode, Tanglish, and English voice parser accuracy test
```

---

## Reusable Modules

No existing `khata` or reminder library was present in this repository, so reusable standalone modules were created:

| Module | Path | Responsibility |
|---|---|---|
| Append-only Ledger & Statement State Machine | `src/modules/ledger/index.ts` | Immutable events, HLC ordering, explicit `correction` events with `supersedesId` + reason, integrity hashing, commutative/idempotent offline merge, locked-statement state machine |
| Gentle Reminders | `src/modules/reminders/index.ts` | Quiet hours (supports midnight wraparound), polite monthly caps & cooldowns, Notification/SW helper, RFC 5545 `.ics` exporter |
| Web Crypto & Encrypted Local Storage | `src/modules/crypto/index.ts` | AES-256-GCM room-key E2EE, PBKDF2-SHA256 encrypted backups, encrypted IndexedDB wrapper, high-entropy invite & link tokens |
| Tamil Voice Entry Adapters | `src/modules/voice/index.ts` | `BhashiniAdapter`, `SarvamAdapter`, `OfflineFallbackAdapter` + deterministic Tamil/Tanglish/English parser. Every command requires a **Confirm Screen** before writing. |
| Optional AI Guardrails (off by default) | `src/modules/ai/index.ts` | Local Ollama preview payload builder, `<untrusted_calendar_data>` prompt-injection detector & schema validator, offline polite message drafter |

---

## Data Model & Principles Enforced in Code

1. **Exact integer paise arithmetic (`src/utils/money.ts`):** All money fields (`ratePaise`, `amountPaise`, `openingBalancePaise`, `depositPaise`, `amountDuePaise`) are safe integers in paise. Fractional quantities use integer thousandths (`qtyMilli`) multiplied via `BigInt` half-up integer division. Zero floating-point math enters billing.
2. **Append-only ledger:** Events are never mutated or silently deleted. Past corrections append a `correction` event carrying `supersedesId`, actor role, timestamp, and visible reason.
3. **One record, two views:** Both household and vendor views derive monthly statements from the exact same schedule expansion (`src/domain/schedule.ts`), approved pauses/extras, and ledger events. Disputes enter a confirm-or-flag workflow with optional EXIF/GPS-stripped photos and never declare fault.
4. **Dated rates & split billing:** `getRateInForce(rates, itemId, variantId, serviceDate)` returns the exact rate effective on each day. Mid-month rate changes split statements cleanly into `rateBands[]` and show an acknowledgement banner to households.
5. **Security & privacy:**
   - Server enforces RBAC on every route; non-members receive `404` (not `403`) so room IDs and links cannot be enumerated.
   - Invite codes and statement share links are SHA-256 hashed, high-entropy, expiring, revocable, and IP rate-limited.
   - Client strips EXIF/GPS camera metadata via canvas re-encoding before storing or encrypting any photo.
   - CSV and OOXML `.xlsx` exports escape spreadsheet formula injection (`=`, `+`, `-`, `@`) and preserve full Tamil Unicode (BOM for CSV, inline UTF-8 XML strings for `.xlsx`).
   - CSP header in `index.html` blocks all third-party network scripts, fonts, and beacons.

---

## Evaluation Results & Honest Status

| Evaluation Area | Automated / Executed Result | Pending Real-World Field Work |
|---|---|---|
| **Billing correctness (property-based)** | **PASS** — `fast-check` runs 150 random combinations of rates, mid-month splits, pauses, extras, previous balances, payments, and corrections with **0 paise rounding drift**. | Verify against 30+ real anonymised bills from consenting local vendors/households. |
| **Reference monthly bills (synthetic)** | **PASS** — 30/30 synthetic-anonymised monthly bill fixtures (28/30/31-day months, hikes, pauses, shorts, missed days, extras, opening balances) match independent manual notebook arithmetic to the exact paise. | Replace/augment with real vendor notebooks under consent. |
| **Sync & offline merge** | **PASS** — 5-day divergent offline vendor + household simulation merges commutatively & idempotently with 0 lost or duplicated events and identical statements on both devices. | Multi-device field trial on flaky 2G/3G connections. |
| **Tamil voice parser (offline fallback)** | **PASS** — 12/12 (100%) accuracy on built-in Tamil Unicode, Tanglish, and English test utterances (`"indru paal vandhadhu"`, `"naalai rendu packet kooda"`, etc.). | Measure WER & intent accuracy on real noisy morning recordings via Bhashini & Sarvam AI adapters. |
| **Authorization, isolation & deletion** | **PASS** — 100% pass rate on live localhost server tests: unauthenticated `401`, cross-household `404`, cross-vendor `404`, role denial `403`, invite/link revocation, IP rate-limiting `429`, and cascading `DELETE /api/account`. | External security review & TLS reverse-proxy deployment check. |
| **Zero third-party trackers** | Verified via strict CSP (`default-src 'self'`), zero external CDN/font/analytics imports, and self-contained SVG QR + OOXML `.xlsx` generation. | Run browser DevTools HAR capture on deployed production origin. |
| **Handwritten calendar extraction (AI)** | Guardrails & prompt-injection detector unit-tested (`src/modules/ai/index.ts`, off by default). | Benchmark extraction accuracy against real handwritten milk calendar photos on a local vision model. |
| **2-month pilot (3 vendors, 20 households)** | **Not yet executed in real world** (demo dataset provided with 40 fictional households). | Conduct consented 2-month pilot comparing billing time, disputed days, collection delay, missed deliveries noticed, usability (low-literacy & older users), and honestly log dropped features. |

---

## Known Limitations

- **Client-side E2EE key distribution:** The app currently generates local room keys and displays human invite QR codes; pairing a full out-of-band key transfer QR over a real deployed sync server requires HTTPS and user-entered server URL.
- **PDF shaping:** Statements print/save to PDF via the browser's native print engine so Tamil Unicode ligatures (`க்`, `பி`, `கொ`, `ௌ`) shape cleanly using the OS text shaper rather than broken bitmap/non-HarfBuzz PDF libraries.
- **No push server:** Browser notifications work while the PWA is active or granted OS permission; background alarms when killed rely on the exported `.ics` calendar reminder.
- **Field pilot & real-world datasets:** No real customer bills, interviews, or pilot outcomes are fabricated here. All included records are clearly marked fictional demo data.

## References Studied (Original Implementation)

- Append-only khata ledger & statement confirmation patterns
- Milk-delivery pause/skip UX concepts (observed only: Milkbasket, Country Delight)
- RFC 5545 iCalendar (`.ics`), WhatsApp click-to-chat (`https://wa.me/...`), and NPCI UPI deep-link URI format (`upi://pay?...`)
