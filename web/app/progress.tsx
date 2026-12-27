'use client';

import { useEffect, useState } from 'react';

const STOPS = [['top', 'Start'], ['how', 'How commenting works'], ['tokens', 'Saving tokens'], ['links', 'Which links work']];

/** Dots down the side for where you are on the page, and a way back up. Appears once you scroll. */
export function Progress() {
  const [at, setAt] = useState(0);
  const [on, setOn] = useState(false);

  useEffect(() => {
    const read = () => {
      setOn(scrollY > 160);
      const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
      const passed = STOPS.filter(([id]) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= innerHeight * 0.45).length;
      setAt(end ? STOPS.length - 1 : Math.max(0, passed - 1));
    };
    read();
    addEventListener('scroll', read, { passive: true });
    addEventListener('resize', read);
    return () => { removeEventListener('scroll', read); removeEventListener('resize', read); };
  }, []);

  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });

  return (
    <nav className={`progress${on ? ' on' : ''}`} aria-label="Page sections">
      <div>
        {STOPS.map(([id, label], i) => (
          <button type="button" key={id} aria-label={label} aria-current={at === i || undefined} onClick={() => go(id)}><span>{label}</span></button>
        ))}
      </div>
      <button type="button" className="up" aria-label="Back to top" title="Back to top" onClick={() => go('top')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14.500l6-6 6 6" /></svg>
      </button>
    </nav>
  );
}
