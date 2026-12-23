import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { catchError, combineLatest, map, of, shareReplay } from 'rxjs';
import { toSignal } from '@angular/core/rxjs-interop';
import { TaskData, TaskItem } from '../models';

// removes long dashes (em and en) from texts that come from data files and GitLab
const noDash = (s: string): string => s.replace(/\s*[\u2014\u2013]\s*/g, ' - ');

const tidy = (t: TaskItem): TaskItem => ({
  ...t,
  title: noDash(t.title ?? ''),
  description: noDash(t.description ?? ''),
  labels: (t.labels ?? []).map(noDash),
  category: t.category ? noDash(t.category) : t.category,
  subcategory: t.subcategory ? noDash(t.subcategory) : t.subcategory,
  milestone: t.milestone ? noDash(t.milestone) : t.milestone
});

@Injectable({ providedIn: 'root' })
export class TaskService {
  private readonly http = inject(HttpClient);

  private readonly source$ = this.http.get<TaskData>('data/tasks.json').pipe(
    map((d) => d?.tasks ?? []),
    catchError(() => of<TaskItem[]>([]))
  );

  private readonly archive$ = this.http.get<{ archived: TaskItem[] }>('api/tasks/state').pipe(
    map((d) => d?.archived ?? []),
    catchError(() => of<TaskItem[]>([]))
  );

  private readonly data$ = combineLatest([this.source$, this.archive$]).pipe(
    map(([src, arch]) => {
      const done = new Set(arch.map((t) => t.id));
      const open = src.filter((t) => !done.has(t.id));
      const solved = arch.map((t) => ({ ...t, status: 'solved' }));
      return [...open, ...solved].map(tidy);
    }),
    shareReplay(1)
  );

  readonly tasks = toSignal(this.data$, { initialValue: [] as TaskItem[] });
}
