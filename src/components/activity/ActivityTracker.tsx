'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef } from 'react';
import { DEFAULT_SETTINGS, HEARTBEAT_SECONDS } from '@/lib/activityRules';

// Shared by every open CRM tab, so working in one tab does not count the others as idle or twice.
const LAST_INPUT = 'crm-last-input';

const readLastInput = () => {
  try { return Number(localStorage.getItem(LAST_INPUT)) || 0; } catch { return 0; }
};

/** Reports that the signed-in user is using the CRM. Sends no keystrokes or screen content. */
export default function ActivityTracker() {
  const pathname = usePathname();
  const idleMinutes = useRef(DEFAULT_SETTINGS.idleMinutes);
  const lastInput = useRef(0);

  const beat = useCallback(async (pageOpened: boolean) => {
    const idleFor = Date.now() - Math.max(lastInput.current, readLastInput());
    const active = document.visibilityState === 'visible' && idleFor < idleMinutes.current * 60_000;
    // A hidden tab stays quiet apart from page openings; a visible idle one still reports that it is online.
    if (document.visibilityState !== 'visible' && !pageOpened) return;
    try {
      const res = await fetch('/api/activity/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active, pageOpened, path: window.location.pathname }),
      });
      if (res.ok) idleMinutes.current = (await res.json()).idleMinutes || idleMinutes.current;
    } catch {
      // Offline: nothing is counted for this interval.
    }
  }, []);

  useEffect(() => {
    let written = 0;
    const mark = () => {
      lastInput.current = Date.now();
      if (lastInput.current - written < 5000) return;
      written = lastInput.current;
      try { localStorage.setItem(LAST_INPUT, String(written)); } catch { /* storage unavailable */ }
    };
    const events = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'wheel'];
    events.forEach((name) => window.addEventListener(name, mark, { passive: true, capture: true }));
    mark();
    const timer = setInterval(() => beat(false), HEARTBEAT_SECONDS * 1000);
    return () => {
      clearInterval(timer);
      events.forEach((name) => window.removeEventListener(name, mark, { capture: true }));
    };
  }, [beat]);

  useEffect(() => { beat(true); }, [pathname, beat]);

  return null;
}
