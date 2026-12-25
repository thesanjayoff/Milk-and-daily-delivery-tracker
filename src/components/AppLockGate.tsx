import { useState } from 'react';
import { Lock } from 'lucide-react';
import { APP_CONFIG } from '../config/app';

export function AppLockGate({
  onVerify,
  onUnlocked,
}: {
  onVerify: (pin: string) => Promise<boolean>;
  onUnlocked: () => void;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onVerify(pin);
    if (ok) {
      onUnlocked();
    } else {
      setError(true);
      setPin('');
    }
  };

  return (
    <div className="lock-screen">
      <form className="card" style={{ width: '100%', maxWidth: 340, textAlign: 'center' }} onSubmit={(e) => void handleSubmit(e)}>
        <Lock size={36} color="var(--primary)" style={{ marginBottom: 8 }} />
        <h1 style={{ margin: '0 0 6px', fontSize: '1.3rem', color: 'var(--primary)' }}>
          {APP_CONFIG.appName} · {APP_CONFIG.appNameTa}
        </h1>
        <p className="route-meta" style={{ marginBottom: 14 }}>Enter your PIN to unlock local encrypted records</p>
        <input
          type="password"
          inputMode="numeric"
          value={pin}
          onChange={(e) => {
            setPin(e.target.value);
            setError(false);
          }}
          placeholder="PIN"
          style={{ width: '100%', textAlign: 'center', fontSize: '1.3rem', letterSpacing: '0.25em', marginBottom: 10 }}
          autoFocus
        />
        {error && <div className="notice-box notice-bad" style={{ marginBottom: 10 }}>Incorrect PIN</div>}
        <button className="btn btn-primary" style={{ width: '100%' }} type="submit">
          Unlock
        </button>
      </form>
    </div>
  );
}
