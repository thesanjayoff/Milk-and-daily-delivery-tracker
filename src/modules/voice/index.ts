/**
 * Tamil & English voice-entry adapter layer.
 * Supports:
 * 1. Bhashini ULCA / pipeline STT adapter (opt-in user endpoint + key)
 * 2. Sarvam AI STT adapter (opt-in user endpoint + key)
 * 3. OfflineFallbackAdapter (Web Speech API ta-IN + deterministic local Tamil/Tanglish/English parser)
 *
 * Principle: Voice commands NEVER write straight to the ledger.
 * Every parsed result goes through a mandatory human Confirm Screen.
 */

import { addDays, todayIsoDate } from '../../utils/dates';

export type VoiceActionKind = 'delivered' | 'missed' | 'extra' | 'pause' | 'qty_change' | 'unknown';

export interface ParsedVoiceCommand {
  rawTranscript: string;
  provider: 'offline' | 'bhashini' | 'sarvam';
  action: VoiceActionKind;
  targetDate: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD for multi-day pause
  qtyMilli: number;
  itemHint?: 'milk' | 'curd' | 'water' | 'newspaper' | 'flowers' | 'vegetables' | 'tiffin';
  confidence: number; // 0..1
  summaryEn: string;
  summaryTa: string;
}

export interface VoiceProviderAdapter {
  id: 'offline' | 'bhashini' | 'sarvam';
  labelEn: string;
  labelTa: string;
  isConfigured(): boolean;
  transcribe(audioBlob: Blob, language: 'ta' | 'en'): Promise<string>;
}

export interface BhashiniConfig {
  endpoint?: string;
  apiKey?: string;
}

export interface SarvamConfig {
  endpoint?: string;
  apiKey?: string;
}

export class BhashiniAdapter implements VoiceProviderAdapter {
  readonly id = 'bhashini' as const;
  readonly labelEn = 'Bhashini (Govt. India)';
  readonly labelTa = 'பாஷிணி (இந்திய அரசு)';
  constructor(private config: BhashiniConfig) {}

  isConfigured(): boolean {
    return Boolean(this.config.endpoint && this.config.apiKey);
  }

  async transcribe(audioBlob: Blob, language: 'ta' | 'en'): Promise<string> {
    if (!this.isConfigured()) {
      throw new Error('Bhashini endpoint and API key are not configured.');
    }
    const base64 = await blobToBase64(audioBlob);
    const res = await fetch(this.config.endpoint!, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: this.config.apiKey!,
      },
      body: JSON.stringify({
        pipelineTasks: [
          {
            taskType: 'asr',
            config: { language: { sourceLanguage: language === 'ta' ? 'ta' : 'en' } },
          },
        ],
        inputData: { audio: [{ audioContent: base64 }] },
      }),
    });
    if (!res.ok) throw new Error(`Bhashini STT request failed (${res.status}).`);
    const json = (await res.json()) as {
      pipelineResponse?: Array<{ output?: Array<{ source?: string }> }>;
    };
    return json.pipelineResponse?.[0]?.output?.[0]?.source?.trim() ?? '';
  }
}

export class SarvamAdapter implements VoiceProviderAdapter {
  readonly id = 'sarvam' as const;
  readonly labelEn = 'Sarvam AI (Saaras)';
  readonly labelTa = 'சர்வம் AI (தமிழ்)';
  constructor(private config: SarvamConfig) {}

  isConfigured(): boolean {
    return Boolean(this.config.endpoint && this.config.apiKey);
  }

  async transcribe(audioBlob: Blob, language: 'ta' | 'en'): Promise<string> {
    if (!this.isConfigured()) {
      throw new Error('Sarvam AI endpoint and API key are not configured.');
    }
    const form = new FormData();
    form.append('file', audioBlob, 'voice.webm');
    form.append('language_code', language === 'ta' ? 'ta-IN' : 'en-IN');
    const res = await fetch(this.config.endpoint!, {
      method: 'POST',
      headers: { 'api-subscription-key': this.config.apiKey! },
      body: form,
    });
    if (!res.ok) throw new Error(`Sarvam STT request failed (${res.status}).`);
    const json = (await res.json()) as { transcript?: string };
    return json.transcript?.trim() ?? '';
  }
}

export class OfflineFallbackAdapter implements VoiceProviderAdapter {
  readonly id = 'offline' as const;
  readonly labelEn = 'Offline / Device Speech';
  readonly labelTa = 'ஆஃப்லைன் / சாதன குரல்';

  isConfigured(): boolean {
    return true;
  }

  async transcribe(_audioBlob: Blob, _language: 'ta' | 'en'): Promise<string> {
    throw new Error('Use Web Speech API live microphone or type/paste Tamil/Tanglish text for offline parsing.');
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read audio clip.'));
    reader.onload = () => {
      const s = String(reader.result);
      resolve(s.includes(',') ? s.split(',')[1] : s);
    };
    reader.readAsDataURL(blob);
  });
}

const NUMBER_WORDS: Record<string, number> = {
  arai: 500,
  அரை: 500,
  half: 500,
  '0.5': 500,
  oru: 1000,
  onnu: 1000,
  ஒன்று: 1000,
  ஒரு: 1000,
  one: 1000,
  rendu: 2000,
  irandu: 2000,
  ரெண்டு: 2000,
  இரண்டு: 2000,
  two: 2000,
  moonu: 3000,
  moondru: 3000,
  மூணு: 3000,
  மூன்று: 3000,
  three: 3000,
  naalu: 4000,
  naangu: 4000,
  நாலு: 4000,
  நான்கு: 4000,
  four: 4000,
  anju: 5000,
  aindhu: 5000,
  அஞ்சு: 5000,
  ஐந்து: 5000,
  five: 5000,
};

function extractQuantityMilli(text: string): { qtyMilli: number; explicit: boolean } {
  // Handle "1/2" or decimal digits first
  if (/\b1\/2\b/.test(text)) return { qtyMilli: 500, explicit: true };
  const digitMatch = /\b(\d+(?:\.\d+)?)\b/.exec(text);
  if (digitMatch) {
    const val = Number(digitMatch[1]);
    if (val > 0 && val <= 20) {
      return { qtyMilli: Math.round(val * 1000), explicit: true };
    }
  }
  const tokens = text.split(/[\s,.;:!?]+/);
  for (const tok of tokens) {
    if (tok in NUMBER_WORDS) {
      return { qtyMilli: NUMBER_WORDS[tok], explicit: true };
    }
  }
  return { qtyMilli: 1000, explicit: false };
}

function detectItemHint(text: string): ParsedVoiceCommand['itemHint'] {
  if (/தயிர்|thayir|curd/.test(text)) return 'curd';
  if (/தண்ணீர்|தண்ணி|thanni|water|can|கேன்/.test(text)) return 'water';
  if (/செய்தித்தாள்|பேப்பர்|paper|newspaper/.test(text)) return 'newspaper';
  if (/பூ|poo|flower/.test(text)) return 'flowers';
  if (/காய்கறி|kaai|veg/.test(text)) return 'vegetables';
  if (/டிபன்|tiffin|idli|dosa/.test(text)) return 'tiffin';
  if (/பால்|paal|milk/.test(text)) return 'milk';
  return undefined;
}

/**
 * Deterministic offline parser for Tamil Unicode, Tanglish, and English daily-delivery utterances.
 * Examples:
 * - "indru paal vandhadhu" -> delivered today, milk, 1
 * - "naalai rendu packet kooda" -> extra tomorrow, 2
 * - "இன்று பால் வரவில்லை" -> missed today, milk
 * - "அடுத்த 3 நாள் நிறுத்தம்" -> pause 3 days starting tomorrow
 */
export function parseTamilDeliveryUtterance(
  transcript: string,
  provider: ParsedVoiceCommand['provider'] = 'offline',
  now = new Date(),
): ParsedVoiceCommand {
  const raw = transcript.trim();
  const text = raw.toLowerCase();
  const today = todayIsoDate(now);
  const tomorrow = addDays(today, 1);
  const yesterday = addDays(today, -1);

  let targetDate = today;
  if (/நாளை மறுநாள்|naalai marunaal|day after/.test(text)) {
    targetDate = addDays(today, 2);
  } else if (/நாளை|naalai|nalaiku|tomorrow/.test(text)) {
    targetDate = tomorrow;
  } else if (/நேற்று|nethu|netru|yesterday/.test(text)) {
    targetDate = yesterday;
  }

  const itemHint = detectItemHint(text);
  const { qtyMilli, explicit } = extractQuantityMilli(text);

  let action: VoiceActionKind = 'unknown';
  let endDate: string | undefined;
  let confidence = 0.35;

  if (/நிறுத்து|நிறுத்தம்|வேண்டாம்|வேணாம்|pause|stop|hold|vendaam|venam|niruthu|leave/.test(text)) {
    action = 'pause';
    confidence = 0.88;
    const daysMatch = /(\d+|oru|rendu|moonu|naalu|anju|மூன்று|இரண்டு|ரெண்டு|மூணு)\s*(?:நாள்|நாட்கள்|naal|day|days)/.exec(text);
    if (daysMatch) {
      const nToken = daysMatch[1];
      const n = /^\d+$/.test(nToken) ? Number(nToken) : Math.round((NUMBER_WORDS[nToken] ?? 1000) / 1000);
      const safeDays = Math.max(1, Math.min(30, n));
      if (targetDate === today && /அடுத்த|next/.test(text)) {
        targetDate = tomorrow;
      }
      endDate = addDays(targetDate, safeDays - 1);
      confidence = 0.92;
    } else {
      endDate = targetDate;
    }
  } else if (/வரவில்லை|வரல|இல்லை|varala|varavillai|missed|not received|didn't come|illai/.test(text)) {
    action = 'missed';
    confidence = 0.9;
  } else if (/கூடுதல்|கூட|அதிகம்|சேர்த்து|kooda|koodudhal|extra|more|add/.test(text)) {
    action = 'extra';
    confidence = explicit ? 0.92 : 0.78;
  } else if (/வந்தது|வந்தாச்சு|கொடுத்தாச்சு|கிடைத்தது|vandhadhu|vandhuchu|vanthathu|delivered|received|got/.test(text)) {
    action = 'delivered';
    confidence = itemHint ? 0.92 : 0.8;
  } else if (/மாற்று|change|only|மட்டும்|mattum/.test(text) && explicit) {
    action = 'qty_change';
    confidence = 0.78;
  }

  const qtyText = String(qtyMilli / 1000);
  const itemEn = itemHint ?? 'item';
  const itemTaMap: Record<string, string> = {
    milk: 'பால்',
    curd: 'தயிர்',
    water: 'தண்ணீர் கேன்',
    newspaper: 'செய்தித்தாள்',
    flowers: 'பூ',
    vegetables: 'காய்கறி',
    tiffin: 'டிபன்',
    item: 'பொருள்',
  };
  const itemTa = itemTaMap[itemEn] ?? 'பொருள்';

  const summaryMap: Record<VoiceActionKind, { en: string; ta: string }> = {
    delivered: {
      en: `Mark ${qtyText} ${itemEn} delivered on ${targetDate}`,
      ta: `${targetDate} அன்று ${qtyText} ${itemTa} வந்ததாகப் பதிவு`,
    },
    missed: {
      en: `Mark ${itemEn} NOT received on ${targetDate}`,
      ta: `${targetDate} அன்று ${itemTa} வரவில்லை எனப் பதிவு`,
    },
    extra: {
      en: `Add extra ${qtyText} ${itemEn} on ${targetDate}`,
      ta: `${targetDate} அன்று கூடுதலாக ${qtyText} ${itemTa} சேர்க்கவும்`,
    },
    pause: {
      en: `Pause ${itemEn} from ${targetDate} to ${endDate ?? targetDate}`,
      ta: `${targetDate} முதல் ${endDate ?? targetDate} வரை ${itemTa} நிறுத்தம்`,
    },
    qty_change: {
      en: `Change ${itemEn} quantity to ${qtyText} on ${targetDate}`,
      ta: `${targetDate} அன்று ${itemTa} அளவை ${qtyText} ஆக மாற்றவும்`,
    },
    unknown: {
      en: 'Could not recognize command — please select manually',
      ta: 'குரல் கட்டளை புரியவில்லை — தயவுசெய்து கையால் தேர்ந்தெடுக்கவும்',
    },
  };

  return {
    rawTranscript: raw,
    provider,
    action,
    targetDate,
    endDate,
    qtyMilli: action === 'missed' || action === 'pause' ? 0 : qtyMilli,
    itemHint,
    confidence,
    summaryEn: summaryMap[action].en,
    summaryTa: summaryMap[action].ta,
  };
}
