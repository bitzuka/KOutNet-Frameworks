import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ForumService } from '../../services/forum.service';
import { AuthService } from '../../services/auth.service';
import { TaskService } from '../../services/task.service';
import { I18nService } from '../../services/i18n.service';
import { UserLinkComponent } from '../../components/user-link/user-link.component';
import { ForumPost, ForumThread } from '../../models';

@Component({
  selector: 'app-forum-thread',
  imports: [CommonModule, FormsModule, RouterLink, UserLinkComponent],
  template: `
<p><a routerLink="/forum">{{ i18n.t('all_threads') }}</a></p>

@if (thread(); as t) {
  <section class="panel">
    <div class="issue-head">
      <h1>{{ t.title }}</h1>
      <div>
        @if (t.pinned) { <span class="badge">{{ i18n.t('pinned') }}</span> }
        @if (t.locked) { <span class="badge">{{ i18n.t('locked') }}</span> }
      </div>
    </div>
    <p class="muted small">
      <app-user-link [username]="t.username" [label]="t.author" [adm]="t.adm" [verified]="t.verified" />
      {{ t.createdAt | date: 'dd.MM.yyyy HH:mm' }}
      @if (t.taskId) {
        , {{ i18n.t('thread_task_label') }}: <a [routerLink]="['/task', t.taskId]">{{ taskTitle() }}</a>
      }
    </p>
    <p class="issue-body">{{ t.body }}</p>
  </section>

  <h2 class="thread-title">{{ i18n.t('discussion', { n: posts().length }) }}</h2>

  <div class="thread">
    @for (x of posts(); track x.id) {
      <div class="comment">
        <div class="comment-head">
          <app-user-link [username]="x.username" [label]="x.author" [adm]="x.adm" [verified]="x.verified" />
          <span class="muted small">{{ x.createdAt | date: 'dd.MM.yyyy HH:mm' }}</span>
        </div>
        @if (parentOf(x); as par) {
          <div class="quote">
            <span class="small">{{ i18n.t('reply_to') }} {{ par.author || i18n.t('deleted_user') }}:</span>
            {{ short(par.text) }}
          </div>
        }
        <div class="comment-body">{{ x.text }}</div>
        @if (!t.locked && auth.me()) {
          <div class="comment-foot">
            <button type="button" class="link-btn" (click)="replyTo.set(x)">{{ i18n.t('reply') }}</button>
          </div>
        }
      </div>
    } @empty {
      <p class="muted">{{ i18n.t('no_comments') }}</p>
    }
  </div>

  @if (t.locked) {
    <p class="muted">{{ i18n.t('thread_locked') }}</p>
  } @else if (auth.me()) {
    <section class="panel">
      @if (replyTo(); as r) {
        <p class="reply-bar">
          {{ i18n.t('reply_to_name', { name: r.author || i18n.t('deleted_user') }) }}
          <button type="button" class="link-btn" (click)="replyTo.set(null)">{{ i18n.t('cancel_reply') }}</button>
        </p>
      }
      <label class="field">
        <span>{{ i18n.t('your_reply') }}</span>
        <textarea rows="5" [(ngModel)]="text" maxlength="3000"></textarea>
      </label>
      @if (error()) { <p class="form-error">{{ error() }}</p> }
      <button type="button" class="btn-primary" (click)="submit()" [disabled]="sending()">{{ i18n.t('send') }}</button>
    </section>
  } @else {
    <p class="muted">{{ i18n.t('login_required') }} <a routerLink="/login">{{ i18n.t('login') }}</a></p>
  }
} @else if (notFound()) {
  <p class="empty">{{ i18n.t('thread_missing') }}</p>
} @else {
  <p class="empty">{{ i18n.t('loading') }}</p>
}
`
})
export class ForumThreadComponent implements OnInit, OnDestroy {
  private readonly forum = inject(ForumService);
  private readonly route = inject(ActivatedRoute);
  private readonly tasks = inject(TaskService);
  readonly auth = inject(AuthService);
  readonly i18n = inject(I18nService);

  readonly id = signal('');
  readonly thread = signal<ForumThread | null>(null);
  readonly posts = signal<ForumPost[]>([]);
  readonly notFound = signal(false);
  readonly replyTo = signal<ForumPost | null>(null);
  readonly sending = signal(false);
  readonly error = signal('');
  readonly taskTitle = computed(() => {
    const tid = this.thread()?.taskId ?? '';
    return this.tasks.tasks().find((t) => t.id === tid)?.title ?? tid;
  });

  text = '';
  private timer: ReturnType<typeof setInterval> | undefined;

  ngOnInit(): void {
    this.route.paramMap.subscribe((p) => {
      this.id.set(p.get('id') ?? '');
      this.thread.set(null);
      this.posts.set([]);
      this.notFound.set(false);
      this.load();
    });
    this.timer = setInterval(() => {
      if (document.visibilityState === 'visible') this.load();
    }, 10000);
  }

  ngOnDestroy(): void {
    clearInterval(this.timer);
  }

  load(): void {
    const id = this.id();
    if (!id) return;
    this.forum.thread(id).subscribe({
      next: (r) => { if (id === this.id()) { this.thread.set(r.thread); this.posts.set(r.posts); } },
      error: () => { if (!this.thread()) this.notFound.set(true); }
    });
  }

  parentOf(x: ForumPost): ForumPost | undefined {
    return x.parentId ? this.posts().find((p) => p.id === x.parentId) : undefined;
  }

  short(s: string): string {
    return s.length > 140 ? s.slice(0, 140) + '...' : s;
  }

  submit(): void {
    if (!this.text.trim()) { this.error.set(this.i18n.t('err_name_msg')); return; }
    this.error.set('');
    this.sending.set(true);
    this.forum.reply(this.id(), this.text.trim(), this.replyTo()?.id ?? '').subscribe({
      next: () => {
        this.text = '';
        this.replyTo.set(null);
        this.sending.set(false);
        this.load();
      },
      error: (e) => {
        this.error.set(e?.error?.error ?? this.i18n.t('err_generic'));
        this.sending.set(false);
      }
    });
  }
}
