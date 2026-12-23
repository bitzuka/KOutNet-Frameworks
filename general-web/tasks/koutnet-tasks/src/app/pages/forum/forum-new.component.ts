import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ForumService } from '../../services/forum.service';
import { AuthService } from '../../services/auth.service';
import { TaskService } from '../../services/task.service';
import { I18nService } from '../../services/i18n.service';

@Component({
  selector: 'app-forum-new',
  imports: [FormsModule, RouterLink],
  template: `
<p><a routerLink="/forum">{{ i18n.t('all_threads') }}</a></p>

@if (auth.me()) {
  <section class="panel">
    <h1>{{ i18n.t('new_thread') }}</h1>

    <label class="field">
      <span>{{ i18n.t('thread_title') }}</span>
      <input type="text" [(ngModel)]="title" maxlength="120">
    </label>

    <label class="field">
      <span>{{ i18n.t('thread_task') }}</span>
      <select [(ngModel)]="taskId">
        <option value="">{{ i18n.t('no_task') }}</option>
        @for (t of svc.tasks(); track t.id) {
          <option [value]="t.id">{{ t.title }}</option>
        }
      </select>
    </label>

    <label class="field">
      <span>{{ i18n.t('thread_body') }}</span>
      <textarea rows="8" [(ngModel)]="body" maxlength="4000"></textarea>
    </label>

    @if (error()) { <p class="form-error">{{ error() }}</p> }

    <button type="button" class="btn-primary" (click)="submit()" [disabled]="busy()">{{ i18n.t('create') }}</button>
  </section>
} @else {
  <p class="empty">{{ i18n.t('login_required') }} <a routerLink="/login">{{ i18n.t('login') }}</a></p>
}
`
})
export class ForumNewComponent implements OnInit {
  private readonly forum = inject(ForumService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly auth = inject(AuthService);
  readonly svc = inject(TaskService);
  readonly i18n = inject(I18nService);

  readonly error = signal('');
  readonly busy = signal(false);

  title = '';
  body = '';
  taskId = '';

  ngOnInit(): void {
    this.taskId = this.route.snapshot.queryParamMap.get('task') ?? '';
  }

  submit(): void {
    if (this.title.trim().length < 3 || !this.body.trim()) {
      this.error.set(this.i18n.t('err_thread'));
      return;
    }
    this.error.set('');
    this.busy.set(true);
    this.forum.create({ title: this.title.trim(), body: this.body.trim(), taskId: this.taskId }).subscribe({
      next: (t) => { this.busy.set(false); this.router.navigate(['/forum', t.id]); },
      error: (e) => {
        this.busy.set(false);
        this.error.set(e?.error?.error ?? this.i18n.t('err_generic'));
      }
    });
  }
}
