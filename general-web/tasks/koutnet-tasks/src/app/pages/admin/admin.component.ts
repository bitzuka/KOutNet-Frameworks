import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { I18nService } from '../../services/i18n.service';
import { TaskService } from '../../services/task.service';
import { VerifiedComponent } from '../../components/verified/verified.component';
import { ForumPost, ForumThread, TaskItem } from '../../models';

type Tab = 'tasks' | 'applies' | 'messages' | 'forum' | 'users' | 'solved' | 'archive';

interface EditableTask {
  id: string; title: string; description: string;
  status: string; difficulty: string; role: string;
  category: string; subcategory: string; milestone: string;
  url: string; labels: string;
}
interface AdminComment {
  id: string; taskId: string; kind: string; author: string; username: string;
  text: string; contact: string; createdAt: string;
}
interface AdminUser {
  username: string; displayName: string; createdAt: string; solved: number;
  adm: boolean; verified: boolean;
}
interface SolvedRow { id: string; taskId: string; taskTitle?: string; date: string; username: string; }

@Component({
  selector: 'app-admin',
  imports: [CommonModule, FormsModule, VerifiedComponent],
  templateUrl: './admin.component.html',
  styleUrl: './admin.component.css'
})
export class AdminComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly i18n = inject(I18nService);
  readonly taskSvc = inject(TaskService);

  readonly loggedIn = signal(!!localStorage.getItem('admin_token'));
  readonly password = signal('');
  readonly error = signal('');
  readonly tab = signal<Tab>('tasks');
  readonly message = signal('');

  readonly tasks = signal<EditableTask[]>([]);
  readonly editing = signal<EditableTask | null>(null);
  readonly saving = signal(false);

  readonly applies = signal<AdminComment[]>([]);
  readonly messages = signal<AdminComment[]>([]);
  readonly users = signal<AdminUser[]>([]);
  readonly solved = signal<SolvedRow[]>([]);
  readonly threads = signal<ForumThread[]>([]);
  readonly openThread = signal<{ thread: ForumThread; posts: ForumPost[] } | null>(null);
  readonly archive = signal<TaskItem[]>([]);
  readonly archivedIds = computed(() => new Set(this.archive().map((t) => t.id)));

  sUser = '';
  sTask = '';
  sDate = '';

  ngOnInit(): void {
    if (this.loggedIn()) this.loadTab();
  }

  private headers(): HttpHeaders {
    return new HttpHeaders({ Authorization: 'Bearer ' + localStorage.getItem('admin_token') });
  }

  private fail(e: { status?: number; error?: { error?: string } }): void {
    if (e?.status === 401) {
      this.logout();
      this.error.set(this.i18n.t('a_expired'));
    } else {
      this.message.set(this.i18n.t('a_err') + (e?.error?.error ?? e?.status ?? ''));
    }
  }

  login(): void {
    this.error.set('');
    this.http.post<{ token: string }>('/api/admin/login', { password: this.password() }).subscribe({
      next: (r) => { localStorage.setItem('admin_token', r.token); this.loggedIn.set(true); this.loadTab(); },
      error: () => this.error.set(this.i18n.t('a_bad_pw'))
    });
  }

  logout(): void {
    localStorage.removeItem('admin_token');
    this.loggedIn.set(false);
  }

  setTab(t: Tab): void {
    this.tab.set(t);
    this.message.set('');
    this.editing.set(null);
    this.openThread.set(null);
    this.loadTab();
  }

  loadTab(): void {
    switch (this.tab()) {
      case 'tasks': this.loadTasks(); this.loadArchive(); break;
      case 'applies': this.loadComments('apply', this.applies); break;
      case 'messages': this.loadComments('comment', this.messages); break;
      case 'forum': this.loadForum(); break;
      case 'users': this.loadUsers(); break;
      case 'solved': this.loadUsers(); this.loadSolved(); break;
      case 'archive': this.loadArchive(); break;
    }
  }

  // tasks
  loadTasks(): void {
    this.http.get<Record<string, unknown>[]>('/api/admin/tasks', { headers: this.headers() }).subscribe({
      next: (list) => this.tasks.set(list.map((t) => this.toEditable(t))),
      error: (e) => this.fail(e)
    });
  }

  private toEditable(t: Record<string, unknown>): EditableTask {
    return {
      id: String(t['id'] ?? ''), title: String(t['title'] ?? ''),
      description: String(t['description'] ?? ''),
      status: String(t['status'] ?? 'open'),
      difficulty: String(t['difficulty'] ?? 'medium'),
      role: String(t['role'] ?? 'developer'),
      category: String(t['category'] ?? ''), subcategory: String(t['subcategory'] ?? ''),
      milestone: String(t['milestone'] ?? ''), url: String(t['url'] ?? ''),
      labels: Array.isArray(t['labels']) ? (t['labels'] as string[]).join(', ') : ''
    };
  }

  private toYaml(t: EditableTask): Record<string, unknown> {
    return {
      id: t.id, title: t.title, description: t.description,
      status: t.status, difficulty: t.difficulty, role: t.role,
      category: t.category, subcategory: t.subcategory,
      milestone: t.milestone, url: t.url,
      labels: t.labels.split(',').map((s) => s.trim()).filter(Boolean)
    };
  }

  patch(field: keyof EditableTask, value: string): void {
    this.editing.set({ ...this.editing()!, [field]: value });
  }

  addNew(): void {
    this.editing.set({
      id: 'manual-' + Date.now().toString(36), title: '', description: '',
      status: 'open', difficulty: 'easy', role: 'developer',
      category: '', subcategory: '', milestone: '', url: '', labels: ''
    });
  }

  edit(t: EditableTask): void { this.editing.set({ ...t }); }
  cancel(): void { this.editing.set(null); }

  save(): void {
    const t = this.editing();
    if (!t || this.saving()) return;
    this.saving.set(true);
    this.message.set('');
    const exists = this.tasks().some((x) => x.id === t.id);
    const req = exists
      ? this.http.put('/api/admin/tasks/' + encodeURIComponent(t.id), this.toYaml(t), { headers: this.headers() })
      : this.http.post('/api/admin/tasks', this.toYaml(t), { headers: this.headers() });
    req.subscribe({
      next: () => {
        this.saving.set(false);
        this.editing.set(null);
        this.message.set(this.i18n.t('a_saved'));
        this.loadTasks();
      },
      error: (e) => { this.saving.set(false); this.fail(e); }
    });
  }

  removeTask(t: EditableTask): void {
    if (!confirm(this.i18n.t('a_confirm_del_task') + ' ' + t.title)) return;
    this.http.delete('/api/admin/tasks/' + encodeURIComponent(t.id), { headers: this.headers() }).subscribe({
      next: () => { this.message.set(this.i18n.t('a_deleted')); this.loadTasks(); },
      error: (e) => this.fail(e)
    });
  }

  // archive
  loadArchive(): void {
    this.http.get<TaskItem[]>('/api/admin/archive', { headers: this.headers() }).subscribe({
      next: (l) => this.archive.set(l),
      error: (e) => this.fail(e)
    });
  }

  toArchive(taskId: string): void {
    this.http.post('/api/admin/archive', { taskId }, { headers: this.headers() }).subscribe({
      next: () => { this.message.set(this.i18n.t('a_archived_msg')); this.loadArchive(); },
      error: (e) => this.fail(e)
    });
  }

  restore(t: TaskItem): void {
    this.http.delete('/api/admin/archive/' + encodeURIComponent(t.id), { headers: this.headers() }).subscribe({
      next: () => { this.message.set(this.i18n.t('a_restored')); this.loadArchive(); },
      error: (e) => this.fail(e)
    });
  }

  // applications and messages
  private loadComments(kind: 'apply' | 'comment', target: { set: (v: AdminComment[]) => void }): void {
    this.http.get<AdminComment[]>('/api/admin/comments?kind=' + kind, { headers: this.headers() }).subscribe({
      next: (l) => target.set([...l].reverse()),
      error: (e) => this.fail(e)
    });
  }

  removeComment(c: AdminComment): void {
    if (!confirm(this.i18n.t('a_confirm_del_msg'))) return;
    this.http.delete('/api/admin/comments/' + encodeURIComponent(c.id), { headers: this.headers() }).subscribe({
      next: () => { this.message.set(this.i18n.t('a_deleted')); this.loadTab(); },
      error: (e) => this.fail(e)
    });
  }

  markSolved(c: AdminComment): void {
    if (!c.username) return;
    this.http.post('/api/admin/solved', { username: c.username, taskId: c.taskId }, { headers: this.headers() }).subscribe({
      next: () => this.message.set(this.i18n.t('a_marked')),
      error: (e) => this.fail(e)
    });
  }

  taskTitle(id: string): string {
    return this.taskSvc.tasks().find((t) => t.id === id)?.title ?? id;
  }

  // forum
  loadForum(): void {
    this.http.get<ForumThread[]>('/api/admin/forum', { headers: this.headers() }).subscribe({
      next: (l) => this.threads.set(l),
      error: (e) => this.fail(e)
    });
  }

  viewThread(id: string): void {
    this.http.get<{ thread: ForumThread; posts: ForumPost[] }>('/api/forum/threads/' + encodeURIComponent(id)).subscribe({
      next: (r) => this.openThread.set(r),
      error: (e) => this.fail(e)
    });
  }

  setThreadFlag(t: ForumThread, body: { pinned?: boolean; locked?: boolean }): void {
    this.http.put('/api/admin/forum/threads/' + encodeURIComponent(t.id), body, { headers: this.headers() }).subscribe({
      next: () => this.loadForum(),
      error: (e) => this.fail(e)
    });
  }

  removeThread(t: ForumThread): void {
    if (!confirm(this.i18n.t('a_confirm_del_thread') + ' ' + t.title)) return;
    this.http.delete('/api/admin/forum/threads/' + encodeURIComponent(t.id), { headers: this.headers() }).subscribe({
      next: () => { this.message.set(this.i18n.t('a_deleted')); this.openThread.set(null); this.loadForum(); },
      error: (e) => this.fail(e)
    });
  }

  removePost(x: ForumPost): void {
    if (!confirm(this.i18n.t('a_confirm_del_msg'))) return;
    this.http.delete('/api/admin/forum/posts/' + encodeURIComponent(x.id), { headers: this.headers() }).subscribe({
      next: () => { this.message.set(this.i18n.t('a_deleted')); this.viewThread(x.threadId); this.loadForum(); },
      error: (e) => this.fail(e)
    });
  }

  // users
  loadUsers(): void {
    this.http.get<AdminUser[]>('/api/admin/users', { headers: this.headers() }).subscribe({
      next: (l) => this.users.set(l),
      error: (e) => this.fail(e)
    });
  }

  setUserFlag(u: AdminUser, body: { adm?: boolean; verified?: boolean }): void {
    this.http.put('/api/admin/users/' + encodeURIComponent(u.username), body, { headers: this.headers() }).subscribe({
      next: () => this.loadUsers(),
      error: (e) => this.fail(e)
    });
  }

  removeUser(u: AdminUser): void {
    if (!confirm(this.i18n.t('a_confirm_del_user') + ' ' + u.username)) return;
    this.http.delete('/api/admin/users/' + encodeURIComponent(u.username), { headers: this.headers() }).subscribe({
      next: () => { this.message.set(this.i18n.t('a_deleted')); this.loadUsers(); },
      error: (e) => this.fail(e)
    });
  }

  // solved
  loadSolved(): void {
    this.http.get<SolvedRow[]>('/api/admin/solved', { headers: this.headers() }).subscribe({
      next: (l) => this.solved.set([...l].sort((a, b) => b.date.localeCompare(a.date))),
      error: (e) => this.fail(e)
    });
  }

  addSolved(): void {
    if (!this.sUser || !this.sTask) return;
    const body: Record<string, string> = { username: this.sUser, taskId: this.sTask };
    if (this.sDate.trim()) body['date'] = this.sDate.trim();
    this.http.post('/api/admin/solved', body, { headers: this.headers() }).subscribe({
      next: () => { this.message.set(this.i18n.t('a_marked')); this.sDate = ''; this.loadSolved(); },
      error: (e) => this.fail(e)
    });
  }

  removeSolved(r: SolvedRow): void {
    this.http.delete('/api/admin/solved/' + encodeURIComponent(r.id), { headers: this.headers() }).subscribe({
      next: () => { this.message.set(this.i18n.t('a_deleted')); this.loadSolved(); },
      error: (e) => this.fail(e)
    });
  }
}
