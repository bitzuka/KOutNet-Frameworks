import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { Profile } from '../models';

const KEY = 'koutnet_token';

interface AuthResult { token: string; profile: Profile; }

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);

  readonly token = signal<string>(this.readToken());
  readonly me = signal<Profile | null>(null);

  constructor() {
    if (this.token()) {
      this.http.get<Profile>('api/me', { headers: this.headers() }).subscribe({
        next: (p) => this.me.set(p),
        error: (e) => { if (e?.status === 401) this.clear(); }
      });
    }
  }

  private readToken(): string {
    try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; }
  }

  private clear(): void {
    this.token.set('');
    this.me.set(null);
    try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  }

  private accept(r: AuthResult): void {
    this.token.set(r.token);
    this.me.set(r.profile);
    try { localStorage.setItem(KEY, r.token); } catch { /* ignore */ }
  }

  headers(): HttpHeaders {
    const t = this.token();
    return t ? new HttpHeaders({ Authorization: 'Bearer ' + t }) : new HttpHeaders();
  }

  login(username: string, password: string): Observable<AuthResult> {
    return this.http.post<AuthResult>('api/auth/login', { username, password }).pipe(tap((r) => this.accept(r)));
  }

  register(username: string, password: string): Observable<AuthResult> {
    return this.http.post<AuthResult>('api/auth/register', { username, password }).pipe(tap((r) => this.accept(r)));
  }

  logout(): void {
    const h = this.headers();
    this.http.post('api/auth/logout', {}, { headers: h }).subscribe({ error: () => { /* ignore */ } });
    this.clear();
  }

  update(body: { displayName?: string; bio?: string }): Observable<Profile> {
    return this.http.put<Profile>('api/me', body, { headers: this.headers() });
  }

  upload(kind: 'avatar' | 'banner' | 'pageBackground', data: string): Observable<Profile> {
    return this.http.put<Profile>('api/me/' + kind, { data }, { headers: this.headers() });
  }

  removeImage(kind: 'avatar' | 'banner' | 'pageBackground'): Observable<Profile> {
    return this.http.delete<Profile>('api/me/' + kind, { headers: this.headers() });
  }

  deleteAccount(password: string): Observable<unknown> {
    return this.http.post('api/me/delete', { password }, { headers: this.headers() }).pipe(tap(() => this.clear()));
  }
}
