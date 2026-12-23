import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ForumService } from '../../services/forum.service';
import { TaskService } from '../../services/task.service';
import { I18nService } from '../../services/i18n.service';
import { UserLinkComponent } from '../../components/user-link/user-link.component';
import { ForumThread } from '../../models';

@Component({
  selector: 'app-forum-list',
  imports: [CommonModule, RouterLink, UserLinkComponent],
  template: `
<div class="admin-head">
  <h1>{{ i18n.t('forum_title') }}</h1>
  <a class="btn-link" routerLink="/forum/new" [queryParams]="taskId() ? { task: taskId() } : null">{{ i18n.t('new_thread') }}</a>
</div>

@if (taskId()) {
  <p class="muted">
    {{ i18n.t('forum_task_filter') }}
    <a [routerLink]="['/task', taskId()]">{{ taskTitle() }}</a>,
    <a routerLink="/forum">{{ i18n.t('show_all') }}</a>
  </p>
}

<div class="thread-list">
  @for (t of threads(); track t.id) {
    <div class="thread-row">
      <div>
        <a class="thread-title-link" [routerLink]="['/forum', t.id]">{{ t.title }}</a>
        @if (t.pinned) { <span class="badge">{{ i18n.t('pinned') }}</span> }
        @if (t.locked) { <span class="badge">{{ i18n.t('locked') }}</span> }
        @if (t.taskId) { <span class="badge apply-badge">{{ i18n.t('thread_task_label') }}</span> }
        <p class="muted small">{{ t.preview }}</p>
        <p class="muted small">
          <app-user-link [username]="t.username" [label]="t.author" [adm]="t.adm" [verified]="t.verified" />
          {{ t.createdAt | date: 'dd.MM.yyyy HH:mm' }}
        </p>
      </div>
      <div class="muted small">{{ i18n.t('posts_count', { n: t.postCount }) }}</div>
    </div>
  } @empty {
    @if (loaded()) { <p class="empty">{{ i18n.t('no_forum') }}</p> }
  }
</div>
`
})
export class ForumListComponent implements OnInit {
  private readonly forum = inject(ForumService);
  private readonly route = inject(ActivatedRoute);
  private readonly tasks = inject(TaskService);
  readonly i18n = inject(I18nService);

  readonly taskId = signal('');
  readonly threads = signal<ForumThread[]>([]);
  readonly loaded = signal(false);
  readonly taskTitle = computed(() =>
    this.tasks.tasks().find((t) => t.id === this.taskId())?.title ?? this.taskId()
  );

  ngOnInit(): void {
    this.route.queryParamMap.subscribe((q) => {
      this.taskId.set(q.get('task') ?? '');
      this.loaded.set(false);
      this.forum.threads(this.taskId()).subscribe({
        next: (l) => { this.threads.set(l); this.loaded.set(true); },
        error: () => this.loaded.set(true)
      });
    });
  }
}
