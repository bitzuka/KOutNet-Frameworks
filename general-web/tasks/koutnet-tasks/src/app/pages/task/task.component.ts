import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TaskService } from '../../services/task.service';
import { CommentService } from '../../services/comment.service';
import { ForumService } from '../../services/forum.service';
import { AuthService } from '../../services/auth.service';
import { I18nService } from '../../services/i18n.service';
import { UserLinkComponent } from '../../components/user-link/user-link.component';
import { ForumThread, TaskComment } from '../../models';

@Component({
  selector: 'app-task',
  imports: [CommonModule, FormsModule, RouterLink, UserLinkComponent],
  template: `
<p><a routerLink="/">{{ i18n.t('all_tasks') }}</a></p>

@if (task(); as t) {
  <section class="panel">
    <div class="issue-head">
      <h1>{{ t.title }}</h1>
      <span class="badge status-{{ t.status }}">{{ i18n.t('status_' + t.status) }}</span>
    </div>
    <div class="meta">
      <span class="badge diff-{{ t.difficulty }}">{{ i18n.t('diff_' + t.difficulty) }}</span>
      <span class="badge">{{ i18n.t('role_' + t.role) }}</span>
      @if (t.category) {
        <span class="badge">{{ t.category }}@if (t.subcategory) { / {{ t.subcategory }}}</span>
      }
      @for (l of t.labels; track l) {
        <span class="badge">{{ l }}</span>
      }
    </div>
    <p class="issue-body">{{ t.description }}</p>
    <p class="muted small">
      {{ i18n.t('updated') }} {{ t.updatedAt | date: 'dd.MM.yyyy' }}
      @if (t.url) { , <a [href]="t.url" target="_blank" rel="noopener">{{ i18n.t('open_gitlab') }}</a> }
    </p>
  </section>

  <h2 class="thread-title">{{ i18n.t('discussion', { n: list().length }) }}</h2>

  <div class="thread">
    @for (c of list(); track c.id) {
      <div class="comment" [class.apply]="c.kind === 'apply'">
        <div class="comment-head">
          <app-user-link [username]="c.username ?? ''" [label]="c.author" [adm]="!!c.adm" [verified]="!!c.verified" />
          @if (c.kind === 'apply') { <span class="badge apply-badge">{{ i18n.t('badge_apply') }}</span> }
          <span class="muted small">{{ c.createdAt | date: 'dd.MM.yyyy HH:mm' }}</span>
        </div>
        @if (parentOf(c); as par) {
          <div class="quote">
            <span class="small">{{ i18n.t('reply_to') }} {{ par.author || i18n.t('deleted_user') }}:</span>
            {{ short(par.text) }}
          </div>
        }
        <div class="comment-body">{{ c.text }}</div>
        @if (!closed()) {
          <div class="comment-foot">
            <button type="button" class="link-btn" (click)="startReply(c)">{{ i18n.t('reply') }}</button>
          </div>
        }
      </div>
    } @empty {
      <p class="muted">{{ i18n.t('no_comments') }}</p>
    }
  </div>

  @if (closed()) {
    <section class="panel">
      <p>{{ i18n.t('closed_notice') }}</p>
      <a class="btn-link" routerLink="/forum/new" [queryParams]="{ task: t.id }">{{ i18n.t('open_thread') }}</a>
    </section>
  } @else {
    <section class="panel">
      <div class="tabs">
        <button type="button" [class.active]="mode() === 'comment'" (click)="mode.set('comment')">{{ i18n.t('tab_comment') }}</button>
        <button type="button" [class.active]="mode() === 'apply'" (click)="mode.set('apply'); replyTo.set(null)">{{ i18n.t('tab_apply') }}</button>
      </div>

      @if (replyTo(); as r) {
        <p class="reply-bar">
          {{ i18n.t('reply_to_name', { name: r.author || i18n.t('deleted_user') }) }}
          <button type="button" class="link-btn" (click)="replyTo.set(null)">{{ i18n.t('cancel_reply') }}</button>
        </p>
      }

      @if (auth.me(); as me) {
        <p class="muted">{{ i18n.t('writing_as') }} <a [routerLink]="['/u', me.username]">{{ me.displayName }}</a></p>
      } @else {
        <label class="field">
          <span>{{ i18n.t('name_label') }}</span>
          <input type="text" [(ngModel)]="author" maxlength="40">
          <small class="muted">{{ i18n.t('login_hint_pre') }} <a routerLink="/login">{{ i18n.t('login_hint_link') }}</a>.</small>
        </label>
      }

      @if (mode() === 'apply') {
        <label class="field">
          <span>{{ i18n.t('contact_label') }}</span>
          <input type="text" [(ngModel)]="contact" maxlength="100">
          <small class="muted">{{ i18n.t('contact_hint') }}</small>
        </label>
      }

      <label class="field">
        <span>{{ mode() === 'apply' ? i18n.t('apply_text') : i18n.t('message_label') }}</span>
        <textarea rows="5" [(ngModel)]="text" maxlength="2000"></textarea>
      </label>

      @if (error()) { <p class="form-error">{{ error() }}</p> }

      <button type="button" class="btn-primary" (click)="submit()" [disabled]="sending()">
        {{ mode() === 'apply' ? i18n.t('send_apply') : i18n.t('send') }}
      </button>
    </section>
  }

  <h2 class="thread-title">{{ i18n.t('threads_for_task') }}</h2>
  <section class="panel">
    @for (th of threads(); track th.id) {
      <div class="solved-row">
        <a [routerLink]="['/forum', th.id]">{{ th.title }}</a>
        <span class="muted small">{{ i18n.t('posts_count', { n: th.postCount }) }}</span>
      </div>
    } @empty {
      <p class="muted">{{ i18n.t('no_threads') }}</p>
    }
    <p><a class="btn-link" routerLink="/forum/new" [queryParams]="{ task: t.id }">{{ i18n.t('create_thread_task') }}</a></p>
  </section>
} @else {
  <p class="empty">{{ i18n.t('task_missing') }}</p>
}
`
})
export class TaskComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly comments = inject(CommentService);
  private readonly forum = inject(ForumService);
  readonly svc = inject(TaskService);
  readonly auth = inject(AuthService);
  readonly i18n = inject(I18nService);

  readonly taskId = signal('');
  readonly task = computed(() => this.svc.tasks().find((t) => t.id === this.taskId()));
  readonly closed = computed(() => this.task()?.status === 'solved');
  readonly list = signal<TaskComment[]>([]);
  readonly threads = signal<ForumThread[]>([]);
  readonly mode = signal<'comment' | 'apply'>('comment');
  readonly replyTo = signal<TaskComment | null>(null);
  readonly sending = signal(false);
  readonly error = signal('');

  author = '';
  contact = '';
  text = '';

  private timer: ReturnType<typeof setInterval> | undefined;

  ngOnInit(): void {
    try { this.author = localStorage.getItem('koutnet_nick') ?? ''; } catch { /* ignore */ }
    this.route.paramMap.subscribe((p) => {
      this.taskId.set(p.get('id') ?? '');
      this.list.set([]);
      this.threads.set([]);
      this.replyTo.set(null);
      this.refresh();
      this.forum.threads(this.taskId()).subscribe({
        next: (l) => this.threads.set(l),
        error: () => { /* ignore */ }
      });
    });
    this.timer = setInterval(() => {
      if (document.visibilityState === 'visible') this.refresh();
    }, 8000);
  }

  ngOnDestroy(): void {
    clearInterval(this.timer);
  }

  parentOf(c: TaskComment): TaskComment | undefined {
    return c.parentId ? this.list().find((x) => x.id === c.parentId) : undefined;
  }

  short(s: string): string {
    return s.length > 140 ? s.slice(0, 140) + '...' : s;
  }

  startReply(c: TaskComment): void {
    this.mode.set('comment');
    this.replyTo.set(c);
  }

  refresh(): void {
    const id = this.taskId();
    if (!id) return;
    this.comments.list(id).subscribe({
      next: (l) => { if (id === this.taskId()) this.list.set(l); },
      error: () => { /* quiet, next tick retries */ }
    });
  }

  submit(): void {
    const kind = this.mode();
    const me = this.auth.me();
    const author = me ? me.displayName : this.author.trim();
    if (!author || !this.text.trim()) {
      this.error.set(this.i18n.t('err_name_msg'));
      return;
    }
    if (kind === 'apply' && !this.contact.trim()) {
      this.error.set(this.i18n.t('err_contact'));
      return;
    }
    this.error.set('');
    this.sending.set(true);
    this.comments.add(this.taskId(), {
      kind,
      author,
      contact: this.contact.trim(),
      text: this.text.trim(),
      parentId: this.replyTo()?.id ?? ''
    }).subscribe({
      next: () => {
        if (!me) { try { localStorage.setItem('koutnet_nick', author); } catch { /* ignore */ } }
        this.text = '';
        this.replyTo.set(null);
        this.sending.set(false);
        this.refresh();
      },
      error: (e) => {
        this.error.set(e?.error?.error ?? this.i18n.t('err_generic'));
        this.sending.set(false);
      }
    });
  }
}
