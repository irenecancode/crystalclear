'use client';

import { useEffect, useState } from 'react';

type Theme = 'light' | 'dark';
const KEY = 'crystalclear:site-theme';

/** Light by default; switches to dark and remembers the choice in this browser. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem(KEY); } catch { /* storage blocked */ }
    setTheme(saved === 'dark' ? 'dark' : 'light'); // light unless dark was picked
  }, []);

  if (!theme) return null;
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={`${theme === 'dark' ? 'Dark' : 'Light'} mode, switch to ${next}`}
      title={`Switch to ${next} mode`}
      onClick={() => {
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem(KEY, next); } catch { /* storage blocked */ }
        setTheme(next);
      }}
    >
      {/* Shows the current mode, not the one a click switches to. */}
      {theme === 'dark' ? '☾ Dark' : '☀ Light'}
    </button>
  );
}

/** Runs before paint so a saved theme doesn't flash the other one first. */
export const themeBootScript = `try{var t=localStorage.getItem('${KEY}');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;
