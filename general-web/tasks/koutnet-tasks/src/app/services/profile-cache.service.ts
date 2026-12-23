import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, of, shareReplay } from 'rxjs';
import { Profile } from '../models';

@Injectable({ providedIn: 'root' })
export class ProfileCacheService {
  private readonly http = inject(HttpClient);
  private readonly cache = new Map<string, Observable<Profile | null>>();

  get(username: string): Observable<Profile | null> {
    const key = username.toLowerCase();
    let obs = this.cache.get(key);
    if (!obs) {
      obs = this.http.get<Profile>('api/users/' + encodeURIComponent(username)).pipe(
        catchError(() => of(null)),
        shareReplay(1)
      );
      this.cache.set(key, obs);
    }
    return obs;
  }
}
