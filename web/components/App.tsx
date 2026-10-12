'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SkinView } from '@/lib/view-types';
import type { AccountInfo } from '@/app/api/user/route';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from '@/lib/settings';
import StoreTab from './StoreTab';
import Collection from './Collection';
import SettingsTab from './SettingsTab';
import StatsTab from './StatsTab';
import FriendsTab from './FriendsTab';
import SkinSheet from './SkinSheet';
import UpdateWatcher from './UpdateWatcher';
import type { PlayerTarget } from './PlayerSheet';
import { useTabSwipe } from './useTabSwipe';
import { BagIcon, GridIcon, GearIcon, ChartIcon, PeopleIcon } from './icons';

export type Tab = 'store' | 'collection' | 'stats' | 'friends' | 'settings';
/** Left to right, as the tab bar shows them: the order a swipe walks through. */
const TABS: readonly Tab[] = ['store', 'collection', 'stats', 'friends', 'settings'];

export interface UserState {
  wishlist: Set<string>;
  owned: Set<string>;
  pushAvailable: boolean;
  account: AccountInfo | null;
  settings: Settings;
  toggleStar: (skinId: string) => void;
  open: (skin: SkinView) => void;
  /** Shows another player's stats in the Stats tab, from anywhere. */
  openPlayer: (player: PlayerTarget) => void;
}

export default function App() {
  const [tab, setTab] = useState<Tab>('store');
  const [weaponId, setWeaponId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SkinView | null>(null);
  const [subject, setSubject] = useState<PlayerTarget | null>(null);
  // The tab a player was opened from, so going back lands there rather than on your own stats.
  const subjectFrom = useRef<Tab>('stats');
  const [wishlist, setWishlist] = useState<Set<string>>(new Set());
  const [owned, setOwned] = useState<Set<string>>(new Set());
  const [pushAvailable, setPushAvailable] = useState(false);
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  // Mid-swipe: the tab being revealed beside the current one, and the tab a released page is heading for.
  const [peer, setPeer] = useState<Tab | null>(null);
  const [headed, setHeaded] = useState<Tab | null>(null);
  const panes = useRef<Partial<Record<Tab, HTMLElement | null>>>({});

  // Opening a layer pushes a history entry so the phone's back gesture closes the
  // sheet, then the weapon, then returns to the previous tab. What to close is decided
  // from the live screen state — a parallel stack drifts as soon as you switch tabs.
  const depth = useRef(0);
  const tabTrail = useRef<Tab[]>([]);
  const view = useRef({ tab, weaponId, sheet, subject });
  const scrollMem = useRef<Record<string, number>>({});
  const keyOf = (t: Tab) => `${t}:${weaponId ?? ''}:${subject?.puuid ?? ''}`;
  const viewKey = keyOf(tab);
  const currentView = useRef(viewKey);

  useEffect(() => {
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') navigator.serviceWorker.register('/sw.js');
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSettings(loadSettings());
    // Shortcuts and notification taps open a tab by name; the address bar is tidied afterwards.
    const wanted = new URLSearchParams(location.search).get('tab');
    if (wanted && (['store', 'collection', 'stats', 'friends', 'settings'] as string[]).includes(wanted)) {
      setTab(wanted as Tab);
      history.replaceState(history.state, '', location.pathname);
    }
    fetch('/api/user')
      .then(r => r.json())
      .then((d: { wishlist: string[]; owned: string[]; pushAvailable: boolean; account: AccountInfo | null }) => {
        setWishlist(new Set(d.wishlist));
        setOwned(new Set(d.owned));
        setPushAvailable(d.pushAvailable);
        setAccount(d.account);
      })
      .catch(() => {});
  }, []);

  // The back handler reads the current screen from here, not from a stale closure.
  useEffect(() => {
    view.current = { tab, weaponId, sheet, subject };
  }, [tab, weaponId, sheet, subject]);

  // Remember where you were on every screen.
  useEffect(() => {
    const onScroll = () => { scrollMem.current[currentView.current] = window.scrollY; };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Before paint, so a tab doesn't show at the top and then jump. Tabs start with what they showed
  // last, so the page is usually tall enough already; the later frames catch content that isn't.
  useLayoutEffect(() => {
    currentView.current = viewKey;
    const y = scrollMem.current[viewKey] ?? 0;
    window.scrollTo(0, y);
    const id = requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
    return () => cancelAnimationFrame(id);
  }, [viewKey]);

  const pushLayer = useCallback(() => {
    depth.current += 1;
    history.pushState({ vshop: depth.current }, '');
  }, []);

  /** Closes one layer: the sheet, then the open weapon, then the previous tab. */
  const closeTop = useCallback(() => {
    const { tab: t, weaponId: w, sheet: s, subject: who } = view.current;
    if (s) setSheet(null);
    else if (t === 'collection' && w) setWeaponId(null);
    else if (t === 'stats' && who) {
      setSubject(null);
      setTab(subjectFrom.current);
    }
    else if (tabTrail.current.length) setTab(tabTrail.current.pop()!);
    else return false;
    return true;
  }, []);

  useEffect(() => {
    const onPop = () => {
      depth.current = Math.max(depth.current - 1, 0);
      closeTop();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [closeTop]);

  /** Same as the back gesture: rewind history so the entry isn't left behind. */
  const goBack = useCallback(() => {
    if (depth.current > 0) history.back();
    else closeTop();
  }, [closeTop]);

  const openSheet = useCallback((skin: SkinView) => {
    pushLayer();
    setSheet(skin);
  }, [pushLayer]);

  const openPlayer = useCallback((player: PlayerTarget) => {
    // Hopping from one player to the next replaces the view instead of stacking history.
    if (!view.current.subject) {
      subjectFrom.current = view.current.tab;
      pushLayer();
    }
    setSubject(player);
    setTab('stats');
  }, [pushLayer]);

  const openWeapon = useCallback((id: string | null) => {
    if (id === null) return goBack();
    pushLayer();
    setWeaponId(id);
  }, [pushLayer, goBack]);

  const selectTab = useCallback((next: Tab) => {
    // Tapping the tab you're already on steps back out of it, like a phone back button.
    if (next === tab) {
      if (weaponId || sheet || (tab === 'stats' && subject)) goBack();
      else window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    tabTrail.current.push(tab);
    pushLayer();
    setTab(next);
  }, [tab, weaponId, sheet, subject, goBack, pushLayer]);

  const swipe = useTabSwipe<Tab>({
    order: TABS,
    tab,
    // A pushed layer (a sheet, an opened weapon, another player) has its own way back; the tab bar can't be swiped past it.
    enabled: () => {
      const v = view.current;
      return !v.sheet && !(v.tab === 'collection' && v.weaponId) && !(v.tab === 'stats' && v.subject);
    },
    panes,
    scrollOf: t => scrollMem.current[keyOf(t)] ?? 0,
    setPeer,
    setHeaded,
    commit: t => selectTab(t),
  });

  // Anything but a finished swipe that changes the tab (the back gesture, a notification) drops a swipe in flight.
  useEffect(() => { swipe.current.reset(); }, [tab, swipe]);

  /** A tap on the bar. If a page was still moving it only stops it (the move completes at once); tap again to go. */
  const tapTab = (next: Tab) => {
    if (!swipe.current.interrupt()) selectTab(next);
  };

  const toggleStar = useCallback((skinId: string) => {
    setWishlist(prev => {
      const next = new Set(prev);
      if (!next.delete(skinId)) next.add(skinId);
      return next;
    });
    fetch('/api/user', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ skinId }) })
      .then(r => r.json())
      .then((d: { wishlist: string[] }) => setWishlist(new Set(d.wishlist)))
      .catch(() => {});
  }, []);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings(prev => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const user: UserState = { wishlist, owned, pushAvailable, account, settings, toggleStar, open: openSheet, openPlayer };

  // The tab being revealed mid-swipe is mounted beside the current one under the same keys, so when the
  // swipe lands it is the same element, not a second mount.
  const showing: Tab[] = peer && peer !== tab ? [tab, peer] : [tab];
  const tabbar = headed ?? tab;
  const renderTab = (t: Tab, preview: boolean) => {
    switch (t) {
      case 'store': return <StoreTab user={user} />;
      case 'collection': return <Collection user={user} weaponId={weaponId} onWeapon={openWeapon} />;
      case 'stats': return <StatsTab key={subject?.puuid ?? 'me'} user={user} subject={subject} onExit={goBack} />;
      case 'friends': return <FriendsTab user={user} preview={preview} />;
      case 'settings': return <SettingsTab user={user} onChange={updateSettings} />;
    }
  };

  return (
    <>
      <UpdateWatcher />
      <div className="pager" data-swiping={peer ? '' : undefined}>
        {showing.map(t => (
          <div
            key={t}
            ref={el => { panes.current[t] = el; }}
            className={t === tab ? 'pane' : 'pane pane-peer'}
            inert={t !== tab}
          >
            {renderTab(t, t !== tab)}
          </div>
        ))}
      </div>

      <nav className="tabbar" aria-label="Sections">
        <button className={tabbar === 'store' ? 'active' : ''} onClick={() => tapTab('store')} aria-current={tabbar === 'store'}>
          <BagIcon /> Store
        </button>
        <button className={tabbar === 'collection' ? 'active' : ''} onClick={() => tapTab('collection')} aria-current={tabbar === 'collection'}>
          <GridIcon /> Skins
        </button>
        <button className={tabbar === 'stats' ? 'active' : ''} onClick={() => tapTab('stats')} aria-current={tabbar === 'stats'}>
          <ChartIcon /> Stats
        </button>
        <button className={tabbar === 'friends' ? 'active' : ''} onClick={() => tapTab('friends')} aria-current={tabbar === 'friends'}>
          <PeopleIcon /> Friends
        </button>
        <button className={tabbar === 'settings' ? 'active' : ''} onClick={() => tapTab('settings')} aria-current={tabbar === 'settings'}>
          <GearIcon /> Settings
        </button>
      </nav>

      {sheet && (
        <SkinSheet
          skin={sheet}
          starred={wishlist.has(sheet.id)}
          owned={owned.has(sheet.id)}
          settings={settings}
          onToggleStar={() => toggleStar(sheet.id)}
          onClose={goBack}
        />
      )}
    </>
  );
}
