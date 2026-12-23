import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { TaskComment } from '../models';
import { AuthService } from './auth.service';

export interface NewComment {
  kind: 'comment' | 'apply';
  author: string;
  contact?: string;
  text: string;
  parentId?: string;
}

@Injectable({ providedIn: 'root' })
export class CommentService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private url(taskId: string): string {
    return 'api/tasks/' + encodeURIComponent(taskId) + '/comments';
  }

  list(taskId: string): Observable<TaskComment[]> {
    return this.http.get<TaskComment[]>(this.url(taskId));
  }

  add(taskId: string, body: NewComment): Observable<TaskComment> {
    return this.http.post<TaskComment>(this.url(taskId), body, { headers: this.auth.headers() });
  }
}
