import { useState } from 'react';
import { Mic, MicOff, CheckCircle2, X } from 'lucide-react';
import { getTranslations } from '../i18n';
import { parseTamilDeliveryUtterance, type ParsedVoiceCommand } from '../modules/voice';
import type { AppSettings, LocaleCode } from '../types/domain';

interface VoiceEntryModalProps {
  locale: LocaleCode;
  settings: AppSettings;
  onConfirm: (cmd: ParsedVoiceCommand) => void;
  onClose: () => void;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

export function VoiceEntryModal({ locale, settings, onConfirm, onClose }: VoiceEntryModalProps) {
  const t = getTranslations(locale);
  const [transcript, setTranscript] = useState('');
  const [listening, setListening] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedVoiceCommand | null>(null);
  const [provider, setProvider] = useState<'offline' | 'bhashini' | 'sarvam'>(settings.voiceProvider);

  const startDeviceSpeech = () => {
    setErrorMsg(null);
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setErrorMsg(
        locale === 'ta'
          ? 'இந்த உலாவியில் நேரடி மைக் இல்லை. கீழே தமிழ் அல்லது Tanglish-ல் தட்டச்சு செய்யலாம்.'
          : 'Live SpeechRecognition unavailable here. Type Tamil, Tanglish, or English below.',
      );
      return;
    }
    const rec = new SpeechRec();
    rec.lang = locale === 'ta' ? 'ta-IN' : 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const text = ev.results[0]?.[0]?.transcript ?? '';
      setTranscript(text);
      if (text) setParsed(parseTamilDeliveryUtterance(text, provider));
    };
    rec.onerror = (ev) => {
      setErrorMsg(`Mic error: ${ev.error}`);
      setListening(false);
    };
    rec.onend = () => setListening(false);
    setListening(true);
    rec.start();
  };

  const handlePreview = () => {
    if (!transcript.trim()) return;
    setErrorMsg(null);
    setParsed(parseTamilDeliveryUtterance(transcript, provider));
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={t.voice.title}>
      <div className="modal-panel">
        <div className="card-header">
          <h2 className="card-title">
            <Mic size={20} /> {t.voice.title}
          </h2>
          <button className="btn btn-sm" onClick={onClose} aria-label={t.common.close}>
            <X size={18} />
          </button>
        </div>

        <div className="field">
          <label>{t.voice.providerLabel}</label>
          <select value={provider} onChange={(e) => setProvider(e.target.value as typeof provider)}>
            <option value="offline">Offline / Device Speech</option>
            <option value="bhashini">Bhashini (Govt. India)</option>
            <option value="sarvam">Sarvam AI (Saaras Tamil)</option>
          </select>
          <span className="route-meta">
            {provider === 'offline'
              ? t.voice.offlineNote
              : provider === 'bhashini'
                ? settings.bhashiniApiKey
                  ? 'Bhashini configured.'
                  : 'Configure Bhashini endpoint/key in More → Settings (using offline parser for preview).'
                : settings.sarvamApiKey
                  ? 'Sarvam AI configured.'
                  : 'Configure Sarvam endpoint/key in More → Settings (using offline parser for preview).'}
          </span>
        </div>

        <div className="btn-row" style={{ marginBottom: 10 }}>
          <button className={`btn ${listening ? 'btn-bad' : 'btn-primary'}`} onClick={startDeviceSpeech} disabled={listening}>
            {listening ? <MicOff size={18} /> : <Mic size={18} />}
            {listening ? t.voice.stop : t.voice.listen}
          </button>
          <button className="btn btn-sm" onClick={() => setTranscript('indru paal vandhadhu')}>
            "indru paal vandhadhu"
          </button>
          <button className="btn btn-sm" onClick={() => setTranscript('naalai rendu packet kooda')}>
            "naalai rendu packet kooda"
          </button>
          <button className="btn btn-sm" onClick={() => setTranscript('இன்று பால் வரவில்லை')}>
            "இன்று பால் வரவில்லை"
          </button>
        </div>

        <div className="field">
          <label>{t.voice.placeholder}</label>
          <textarea
            value={transcript}
            onChange={(e) => {
              setTranscript(e.target.value);
              setParsed(null);
            }}
            placeholder={t.voice.placeholder}
          />
        </div>

        {errorMsg && <div className="notice-box notice-warn" style={{ marginBottom: 10 }}>{errorMsg}</div>}

        {!parsed && (
          <button className="btn btn-primary" style={{ width: '100%' }} onClick={handlePreview}>
            {t.voice.parse}
          </button>
        )}

        {parsed && (
          <div className="card" style={{ background: 'var(--primary-soft)', borderColor: 'var(--primary)', marginTop: 10 }}>
            <div className="card-title" style={{ marginBottom: 6 }}>
              <CheckCircle2 size={18} /> {t.voice.confirmTitle}
            </div>
            <p style={{ margin: '0 0 8px', fontWeight: 700 }}>
              {locale === 'ta' ? parsed.summaryTa : parsed.summaryEn}
            </p>
            <div className="route-meta" style={{ marginBottom: 10 }}>
              {t.common.date}: {parsed.targetDate}
              {parsed.endDate && parsed.endDate !== parsed.targetDate ? ` → ${parsed.endDate}` : ''} · Action: {parsed.action} · Confidence: {Math.round(parsed.confidence * 100)}%
            </div>
            <div className="btn-row">
              <button
                className="btn btn-ok"
                disabled={parsed.action === 'unknown'}
                onClick={() => onConfirm(parsed)}
              >
                {t.voice.confirmBtn}
              </button>
              <button className="btn" onClick={() => setParsed(null)}>
                {t.common.cancel}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
