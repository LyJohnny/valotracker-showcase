'use client';

import { useEffect, useState } from 'react';
import { peek, remember } from '@/lib/fresh';
import type { UserState } from './App';
import type { Settings } from '@/lib/settings';
import { enablePush, pushState } from '@/lib/push-client';
import { BellIcon } from './icons';

function Toggle({ id, label, hint, checked, onChange }: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="toggle" htmlFor={id}>
      <span className="toggle-text">
        <span className="toggle-label">{label}</span>
        {hint && <span className="toggle-hint">{hint}</span>}
      </span>
      <input id={id} type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="switch" aria-hidden />
    </label>
  );
}

const when = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : '—';

export default function SettingsTab({ user, onChange }: { user: UserState; onChange: (patch: Partial<Settings>) => void }) {
  // Both are asked for on every visit; starting from the last answers keeps the page from re-flowing.
  const [alertState, setAlertState] = useState<'on' | 'off' | 'blocked' | 'unsupported'>(() => peek('settings:alerts') ?? 'off');
  const [devices, setDevices] = useState<number | null>(() => peek<number>('settings:devices'));
  // Account-wide, not per device: the cron sends one push to every registered device.
  const [dailyShop, setDailyShop] = useState<boolean>(() => peek<boolean>('settings:daily-shop') ?? false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const { account, settings } = user;

  useEffect(() => {
    pushState().then(state => { remember('settings:alerts', state); setAlertState(state); });
    fetch('/api/push').then(r => r.json()).then((d: { devices: number; dailyShop?: boolean }) => {
      remember('settings:devices', d.devices);
      setDevices(d.devices);
      remember('settings:daily-shop', d.dailyShop === true);
      setDailyShop(d.dailyShop === true);
    }).catch(() => {});
  }, []);

  const refreshDevices = () => fetch('/api/push').then(r => r.json()).then((d: { devices: number }) => setDevices(d.devices)).catch(() => {});

  return (
    <main className="wrap">
      <header className="topbar">
        <h1 className="display">Settings</h1>
      </header>

      {status && <div className="notice">{status}</div>}

      <section className="panel">
        <h2 className="display">Account</h2>
        <dl className="facts">
          <div><dt>Riot ID</dt><dd>{account?.gameName ? `${account.gameName}#${account.tagLine}` : 'Not linked yet'}</dd></div>
          <div><dt>Region</dt><dd>{account?.region?.toUpperCase() ?? '—'}{account?.shard && account.shard !== account.region ? ` (${account.shard.toUpperCase()} shard)` : ''}</dd></div>
          <div><dt>Skins owned</dt><dd>{user.owned.size.toLocaleString()}</dd></div>
          <div><dt>Starred</dt><dd>{user.wishlist.size.toLocaleString()}</dd></div>
          <div><dt>Signed in</dt><dd>{when(account?.linkedAt)}</dd></div>
          <div><dt>Last refresh</dt><dd>{when(account?.lastRefresh)}</dd></div>
        </dl>
        <p className="hint">
          Riot sign-ins expire every few weeks. To renew: on your PC, open the <code>web</code> folder and run <code>npm run link</code> — it opens Riot&apos;s own sign-in page and sends the new session here.
        </p>
      </section>

      <section className="panel">
        <h2 className="display">Alerts</h2>
        <p className="hint">
          A push lands when a starred skin shows up in your daily shop, or in a Night Market the day it opens, just after the 8 PM ET reset.
          Turn on the daily summary to get the whole shop every day instead.
          {devices !== null && ` ${devices} device${devices === 1 ? '' : 's'} registered.`}
        </p>
        <div className="row-buttons">
          <button
            className={`alerts ${alertState === 'on' ? 'on' : ''}`}
            disabled={busy || !user.pushAvailable}
            onClick={async () => {
              setBusy(true);
              setStatus('Setting up…');
              setStatus(await enablePush());
              setAlertState(await pushState());
              await refreshDevices();
              setBusy(false);
            }}
          >
            <BellIcon muted={alertState !== 'on'} />
            <span>{alertState === 'on' ? 'Alerts On' : 'Turn On Alerts'}</span>
          </button>
          <button
            className="btn"
            disabled={busy || alertState !== 'on'}
            onClick={async () => {
              setBusy(true);
              setStatus('Sending test…');
              try {
                const res = await fetch('/api/push', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ test: true }),
                });
                const d = await res.json();
                setStatus(d.sent > 0
                  ? `Test sent to ${d.sent} device${d.sent === 1 ? '' : 's'}. If nothing appears, check notification permissions for ValoTracker.`
                  : 'No devices are registered yet — turn alerts on first.');
              } catch {
                setStatus('Could not reach the server.');
              }
              setBusy(false);
            }}
          >
            Send Test Notification
          </button>
        </div>
        <Toggle
          id="set-daily-shop"
          label="Daily shop summary"
          hint="Every reset: the four daily skins with prices (starred ones marked ★), plus anything else that reset that day — a Night Market opening, a new bundle, new accessories. Nothing still running is repeated. Goes to every device with alerts on."
          checked={dailyShop}
          onChange={async v => {
            setDailyShop(v);
            try {
              const res = await fetch('/api/push', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ dailyShop: v }),
              });
              const d = await res.json();
              if (!res.ok) throw new Error(d.error);
              remember('settings:daily-shop', d.dailyShop === true);
              setDailyShop(d.dailyShop === true);
              if (v && alertState !== 'on') setStatus('Daily summary on. Turn on alerts for this device to receive it here.');
            } catch {
              setDailyShop(!v);
              setStatus('Could not save that setting. Try again.');
            }
          }}
        />
        {!user.pushAvailable && process.env.APP_CHANNEL !== 'release' && <p className="hint">Alerts are off in this build: it shares the database with the main app, so you&apos;d get every push twice.</p>}
        {alertState === 'blocked' && <p className="hint warn">Notifications are blocked for this site. Allow them in your browser or phone settings, then try again.</p>}
        {alertState === 'unsupported' && <p className="hint warn">This browser can&apos;t do push. On iPhone, add ValoTracker to your home screen and open it from there.</p>}
      </section>

      <section className="panel">
        <h2 className="display">Playback</h2>
        <Toggle
          id="set-sound"
          label="Preview videos with sound"
          hint="Plays skin previews unmuted. Some browsers still require one tap before audio is allowed."
          checked={settings.videoSound}
          onChange={v => onChange({ videoSound: v })}
        />
        <Toggle
          id="set-autoplay"
          label="Autoplay previews"
          hint="Off means the video waits for you to hit play — handy on mobile data."
          checked={settings.autoplayVideo}
          onChange={v => onChange({ autoplayVideo: v })}
        />
      </section>

      <section className="panel">
        <h2 className="display">Data</h2>
        <div className="row-buttons">
          <button
            className="btn"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setStatus('Asking Riot for the latest shop…');
              try {
                const d = await (await fetch('/api/shop?refresh=1', { cache: 'no-store' })).json();
                setStatus(d.problem ? `Riot said: ${d.problem.message}` : 'Shop refreshed.');
              } catch {
                setStatus('Refresh failed — you may be offline.');
              }
              setBusy(false);
            }}
          >
            Refresh Shop Now
          </button>
          <button
            className="btn"
            onClick={() => {
              try {
                localStorage.removeItem('vshop:collection:v2');
                localStorage.removeItem('vshop:last');
              } catch {}
              setStatus('Cached skin list cleared. Pull the Collection tab to load it fresh.');
            }}
          >
            Clear Cached Skins
          </button>
          <a className="btn danger" href="/api/logout">Sign Out</a>
        </div>
      </section>

      <p className="footnote">ValoTracker · data from your own Riot account · art from valorant-api.com</p>
      <p className="footnote">Build {process.env.APP_BUILD?.slice(0, 7)} · {process.env.APP_CHANNEL}</p>
    </main>
  );
}
