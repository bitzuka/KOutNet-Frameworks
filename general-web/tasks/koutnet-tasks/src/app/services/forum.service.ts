import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { ForumPost, ForumThread } from '../models';
import { AuthService } from './auth.service';

@Injectable({ providedIn: 'root' })
export class ForumService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  threads(task = ''): Observable<ForumThread[]> {
    const q = task ? '?task=' + encodeURIComponent(task) : '';
    return this.http.get<ForumThread[]>('api/forum/threads' + q);
  }

  thread(id: string): Observable<{ thread: ForumThread; posts: ForumPost[] }> {
    return this.http.get<{ thread: ForumThread; posts: ForumPost[] }>(
      'api/forum/threads/' + encodeURIComponent(id)
    );
  }

  create(body: { title: string; body: string; taskId: string }): Observable<ForumThread> {
    return this.http.post<ForumThread>('api/forum/threads', body, { headers: this.auth.headers() });
  }

  reply(id: string, text: string, parentId: string): Observable<ForumPost> {
    return this.http.post<ForumPost>(
      'api/forum/threads/' + encodeURIComponent(id) + '/posts',
      { text, parentId },
      { headers: this.auth.headers() }
    );
  }
}
