import { Injectable, OnDestroy, effect, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class ThemeService implements OnDestroy {
  readonly dark = signal(this.readDark());

  private readonly onLook = () => {
    const next = this.readDark();
    if (next !== this.dark()) this.dark.set(next);
  };

  constructor() {
    effect(() => {
      const value = this.dark() ? 'dark' : 'light';
      document.documentElement.dataset['theme'] = value;
      try { localStorage.setItem('theme', value); } catch { /* ignore */ }
    });
    window.addEventListener('konlookchange', this.onLook);
    window.addEventListener('storage', this.onLook);
  }

  ngOnDestroy(): void {
    window.removeEventListener('konlookchange', this.onLook);
    window.removeEventListener('storage', this.onLook);
  }

  toggle(): void {
    const dark = !this.dark();
    const next = dark ? 'dark' : 'light';
    const look = (window as any).KonLook;
    if (look && typeof look.setTheme === 'function') {
      look.setTheme(next);
      this.dark.set(dark);
      return;
    }
    this.dark.set(dark);
  }

  private readShared(): any {
    try {
      const raw = (name: string): string => {
        const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
        return m ? m[1] : '';
      };
      const n = parseInt(raw('koutnet_look_n'), 10) || 0;
      if (!n || n > 3) return null;
      let enc = '';
      for (let i = 0; i < n; i++) enc += raw('koutnet_look_' + i);
      return enc ? JSON.parse(decodeURIComponent(enc)) : null;
    } catch { return null; }
  }

  private themeFromBg(value: unknown): '' | 'dark' | 'light' {
    if (typeof value !== 'string') return '';
    const s = value.trim();
    let rgb: number[] | null = null;
    const hex = /^#?([a-f\d]{3}|[a-f\d]{6})$/i.exec(s);
    if (hex) {
      let h = hex[1];
      if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
      rgb = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    } else {
      const m = /^rgba?\(([^)]+)\)$/i.exec(s);
      if (m) {
        const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
        rgb = [p[0] || 0, p[1] || 0, p[2] || 0];
      }
    }
    if (!rgb) return '';
    const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
    return lum < 0.45 ? 'dark' : 'light';
  }

  private readDark(): boolean {
    const shared = this.readShared();
    let local: any = {};
    try { local = JSON.parse(localStorage.getItem('kon_look') || '{}'); } catch { /* ignore */ }
    const colors = { ...(local && local.colors || {}), ...(shared && shared.look && shared.look.colors || {}) };
    // A saved manual theme may be stale after palette changes: the real background wins.
    let theme = this.themeFromBg(colors.bg);
    if (theme !== 'dark' && theme !== 'light' && shared &&
        (shared.theme === 'dark' || shared.theme === 'light')) theme = shared.theme;
    if (theme !== 'dark' && theme !== 'light') {
      try {
        const t = localStorage.getItem('theme') || '';
        if (t === 'dark' || t === 'light') theme = t;
      } catch { /* ignore */ }
    }
    if (theme !== 'dark' && theme !== 'light' && shared &&
        (shared.derivedTheme === 'dark' || shared.derivedTheme === 'light')) {
      theme = shared.derivedTheme;
    }
    if (theme === 'dark') return true;
    if (theme === 'light') return false;
    return !!window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
}
