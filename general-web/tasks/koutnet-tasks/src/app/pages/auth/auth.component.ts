import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { I18nService } from '../../services/i18n.service';

@Component({
  selector: 'app-auth',
  imports: [FormsModule],
  template: `
<section class="panel auth-box">
  <div class="tabs">
    <button type="button" [class.active]="mode() === 'login'" (click)="mode.set('login'); error.set('')">{{ i18n.t('tab_login') }}</button>
    <button type="button" [class.active]="mode() === 'register'" (click)="mode.set('register'); error.set('')">{{ i18n.t('tab_register') }}</button>
  </div>

  <label class="field">
    <span>{{ i18n.t('nick') }}</span>
    <input type="text" [(ngModel)]="username" maxlength="20" autocomplete="username">
    @if (mode() === 'register') {
      <small class="muted">{{ i18n.t('nick_hint') }}</small>
    }
  </label>

  <label class="field">
    <span>{{ i18n.t('password') }}</span>
    <input type="password" [(ngModel)]="password" maxlength="100"
           [attr.autocomplete]="mode() === 'login' ? 'current-password' : 'new-password'">
    @if (mode() === 'register') {
      <small class="muted">{{ i18n.t('password_hint') }}</small>
    }
  </label>

  @if (mode() === 'register') {
    <label class="field">
      <span>{{ i18n.t('password2') }}</span>
      <input type="password" [(ngModel)]="password2" maxlength="100" autocomplete="new-password">
    </label>
  }

  @if (error()) { <p class="form-error">{{ error() }}</p> }

  <button type="button" class="btn-primary" (click)="submit()" [disabled]="busy()">
    {{ mode() === 'login' ? i18n.t('login') : i18n.t('btn_register') }}
  </button>
</section>
`
})
export class AuthComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly i18n = inject(I18nService);

  readonly mode = signal<'login' | 'register'>('login');
  readonly error = signal('');
  readonly busy = signal(false);

  username = '';
  password = '';
  password2 = '';

  constructor() {
    const q = this.route.snapshot.queryParamMap;
    if (q.get('mode') === 'register' || q.get('register') === '1') this.mode.set('register');
  }

  submit(): void {
    const u = this.username.trim();
    if (!u || !this.password) { this.error.set(this.i18n.t('err_creds')); return; }
    if (this.mode() === 'register') {
      if (!/^[A-Za-z0-9_]{3,20}$/.test(u)) { this.error.set(this.i18n.t('err_nick')); return; }
      if (this.password.length < 8) { this.error.set(this.i18n.t('err_pw_short')); return; }
      if (this.password !== this.password2) { this.error.set(this.i18n.t('err_pw_match')); return; }
    }
    this.error.set('');
    this.busy.set(true);
    const req = this.mode() === 'login'
      ? this.auth.login(u, this.password)
      : this.auth.register(u, this.password);
    req.subscribe({
      next: (r) => {
        this.busy.set(false);
        const raw = this.route.snapshot.queryParamMap.get('back');
        if (raw) {
          try {
            const u = new URL(raw, location.origin);
            if (u.origin === 'https://sp.koutnet.pw') {
              location.assign('/sp-login.html?back=' + encodeURIComponent(u.href));
              return;
            }
          } catch (_) { /* ignore invalid back */ }
        }
        this.router.navigate(['/u', r.profile.username]);
      },
      error: (e) => {
        this.busy.set(false);
        const server = e?.error?.error ?? (typeof e?.error === 'string' ? e.error : '');
        const status = e?.status ? ' (HTTP ' + e.status + ')' : '';
        this.error.set(server
          ? String(server) + status
          : (e?.status === 0 ? 'Нет связи с Tasks. Обновите страницу.' : this.i18n.t('err_generic')));
      }
    });
  }
}
