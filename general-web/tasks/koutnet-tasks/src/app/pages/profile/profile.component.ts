import { Component, ElementRef, OnDestroy, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { TaskService } from '../../services/task.service';
import { I18nService } from '../../services/i18n.service';
import { VerifiedComponent } from '../../components/verified/verified.component';
import { Profile } from '../../models';

interface Cell { key?: string; n?: number; lvl?: number; gap?: boolean; start?: boolean; color?: string; }
interface CellLabel { name: string; col: number; color: string; }
interface Calendar { cells: (Cell | null)[]; labels: CellLabel[]; }

interface SpAuthor {
  username: string; displayName: string; avatarUrl?: string; verified?: boolean; adm?: boolean;
}
interface SpHighlight {
  id: string; author: string; username: string; avatarUrl?: string;
  text: string; likeCount: number; likedByMe: boolean; createdAt: string;
  verified?: boolean; adm?: boolean;
}
interface SpComment extends SpHighlight {
  kind?: string;
  userId?: string;
  parentId?: string;
}
interface SpPostMedia {
  name: string;
  type?: string;
  url: string;
  data?: string;
}
interface SpPostApi {
  id: string; text: string; image: string; images?: string[]; media?: SpPostMedia[];
  createdAt: string; commentCount: number; editCount?: number; updatedAt?: string;
  author?: SpAuthor | null;
  commentHighlight?: SpHighlight | null;
  likes?: number; dislikes?: number; likedByMe?: boolean; dislikedByMe?: boolean;
  views?: number; ownedByMe?: boolean;
}
interface SpPost {
  id: string; text: string; image: string; images?: string[]; media: SpPostMedia[];
  createdAt: string; commentCount: number; editCount: number; updatedAt: string;
  author: SpAuthor | null;
  commentHighlight: SpHighlight | null;
  likes: number; dislikes: number; likedByMe: boolean; dislikedByMe: boolean;
  views: number; ownedByMe: boolean;
  comments: SpComment[];
  commentsOpen: boolean;
  commentsLoaded: boolean;
  commentsLoading: boolean;
  editOpen: boolean;
  editPreview: boolean;
  editText: string;
  editMedia: SpPostMedia[];
  editError: string;
  draft: string;
  error: string;
}
interface SpLikeResult {
  comment: SpComment;
  highlight: SpHighlight | null;
  count: number;
  likeCount?: number;
}
interface SpDeleteResult {
  ok: boolean;
  count: number;
  highlight: SpHighlight | null;
}

@Component({
  selector: 'app-profile',
  imports: [CommonModule, FormsModule, RouterLink, VerifiedComponent],
  template: `
@if (profile(); as p) {
  <section class="profile">
    <div class="banner">
      @if (p.bannerUrl) { <img class="banner-img" [src]="p.bannerUrl" alt=""> }
      <div class="banner-shade"></div>
      @if (own()) {
        <button type="button" class="banner-edit" (click)="editing.set(!editing())">
          {{ editing() ? i18n.t('close') : i18n.t('edit_profile') }}
        </button>
      }
      <div class="banner-name">
        <strong>{{ p.displayName }}
          @if (p.verified) { <app-verified /> }
          @if (p.adm) { <span class="adm-tag">adm</span> }
        </strong>
        <span>&#64;{{ p.username }}</span>
      </div>
      <div class="avatar-pos">
        @if (p.avatarUrl) {
          <img class="avatar" [src]="p.avatarUrl" alt="">
        } @else {
          <div class="avatar">{{ p.username.charAt(0).toUpperCase() }}</div>
        }
      </div>
    </div>

    <div class="profile-body">
      <div class="stats">
        <div class="stat"><b>{{ p.stats.solved }}</b><span>{{ i18n.t('stat_solved') }}</span></div>
        <div class="stat"><b>{{ p.stats.applies }}</b><span>{{ i18n.t('stat_applies') }}</span></div>
        <div class="stat"><b>{{ p.stats.comments }}</b><span>{{ i18n.t('stat_comments') }}</span></div>
      </div>
      @if (p.bio) { <p class="bio">{{ p.bio }}</p> }
      <p class="muted small">{{ i18n.t('member_since') }} {{ p.createdAt | date: 'dd.MM.yyyy' }}</p>
    </div>
  </section>

  @if (own() && editing()) {
    <section class="panel">
      <h2 class="thread-title">{{ i18n.t('edit_title') }}</h2>

      <label class="field">
        <span>{{ i18n.t('display_name') }}</span>
        <input type="text" [(ngModel)]="displayName" maxlength="40">
      </label>
      <label class="field">
        <span>{{ i18n.t('about') }}</span>
        <textarea rows="3" [(ngModel)]="bio" maxlength="200"></textarea>
      </label>
      <button type="button" class="btn-primary" (click)="saveInfo()">{{ i18n.t('save') }}</button>

      <div class="img-row">
        <div>
          <p><strong>{{ i18n.t('avatar') }}</strong></p>
          <input type="file" accept="image/jpeg,image/png,image/webp" (change)="pick('avatar', $event)">
          @if (p.avatarUrl) { <button type="button" (click)="remove('avatar')">{{ i18n.t('remove') }}</button> }
        </div>
        <div>
          <p><strong>{{ i18n.t('banner') }}</strong></p>
          <input type="file" accept="image/jpeg,image/png,image/webp" (change)="pick('banner', $event)">
          @if (p.bannerUrl) { <button type="button" (click)="remove('banner')">{{ i18n.t('remove') }}</button> }
        </div>
        <div>
          <p><strong>{{ i18n.t('page_background') }}</strong></p>
          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" (change)="pick('pageBackground', $event)">
          @if (p.pageBackgroundUrl) { <button type="button" (click)="remove('pageBackground')">{{ i18n.t('remove') }}</button> }
        </div>
      </div>
      <p class="muted small">{{ i18n.t('img_hint') }}</p>

      @if (msg()) { <p class="form-error">{{ msg() }}</p> }

      <h2 class="thread-title">{{ i18n.t('delete_title') }}</h2>
      <label class="field">
        <span>{{ i18n.t('delete_pw') }}</span>
        <input type="password" [(ngModel)]="delPassword" maxlength="100" autocomplete="current-password">
      </label>
      <button type="button" (click)="deleteAccount()">{{ i18n.t('delete_btn') }}</button>
    </section>
  }

  <section class="panel">
    <div class="tabs">
      @for (y of years(); track y) {
        <button type="button" [class.active]="year() === y" (click)="year.set(y); manualYear = y !== autoYear(); scrollToTodaySoon()">{{ y }}</button>
      }
    </div>
    <h2 class="thread-title">{{ i18n.t('activity_year', { y: year(), n: yearTotal() }) }}</h2>
    <div class="cal-wrap" #calWrap>
      <div class="cal-strip">
        <div class="cal-labels">
          @for (l of calendar().labels; track l.name) {
            <span class="cal-label" [style.left.px]="l.col * 15" [style.color]="l.color">{{ l.name }}</span>
          }
        </div>
        <div class="cal">
          @for (c of calendar().cells; track $index) {
            @if (c && c.gap) {
              <div class="cell gap-cell"></div>
            } @else if (c) {
              <div class="cell l{{ c.lvl }}" [style.box-shadow]="c.start ? 'inset 2px 0 0 ' + c.color : null" [title]="c.key + ': ' + c.n"></div>
            } @else {
              <div class="cell empty-cell"></div>
            }
          }
        </div>
      </div>
    </div>
    <div class="cal-legend muted small">
      {{ i18n.t('cal_less') }}
      <span class="cell l0"></span><span class="cell l1"></span><span class="cell l2"></span><span class="cell l3"></span><span class="cell l4"></span>
      {{ i18n.t('cal_more') }}
    </div>
    <p class="muted small">{{ i18n.t('activity_hint') }}</p>

    @if (p.solved.length) {
      <div class="solved-list">
        @for (s of p.solved; track s.taskId) {
          <div class="solved-row">
            <a [routerLink]="['/task', s.taskId]">{{ titleOf(s) }}</a>
            <span class="muted small">{{ s.date }}</span>
          </div>
        }
      </div>
    } @else {
      <p class="muted">{{ i18n.t('no_solved') }}</p>
    }
  </section>

  <section class="panel">
    <h2 class="thread-title">{{ i18n.t('sp_posts', { n: spPosts().length }) }}</h2>
    @if (spPostsLoading()) {
      <p class="muted small">{{ i18n.t('loading') }}</p>
    } @else if (!spPosts().length) {
      <p class="muted">{{ i18n.t('no_sp_posts') }}</p>
    } @else {
      <div class="sp-posts">
        @for (x of spPosts(); track x.id) {
          <article class="sp-post" [attr.data-post-id]="x.id">
            <div class="sp-post-head">
              @if (x.author; as a) {
                @if (a.avatarUrl) {
                  <img class="sp-avatar" [src]="a.avatarUrl" alt="">
                } @else {
                  <span class="sp-avatar">{{ initialOf(a.displayName || a.username) }}</span>
                }
                @if (a.username) {
                  <a class="sp-post-author" [routerLink]="['/u', a.username]">{{ a.displayName || a.username }}</a>
                  @if (a.verified) { <app-verified /> }
                  @if (a.adm) { <span class="adm-tag">adm</span> }
                  <span class="muted small">&#64;{{ a.username }}</span>
                }
              } @else {
                <span class="sp-post-author">удалённый аккаунт</span>
              }
              <time class="muted small" [attr.datetime]="x.createdAt">{{ spTime(x.createdAt) }}</time>
              @if (x.editCount > 0) {
                <span class="sp-post-edited">[отредактировано!({{ x.editCount }} раз)]</span>
              }
            </div>
            <div class="sp-post-text" [innerHTML]="postHtml(x.text)"></div>
            @if (spMedia(x).length) {
              <div class="sp-post-media" [ngClass]="'media-' + mediaCount(x)">
                @for (m of spMedia(x); track $index) {
                  <span class="sp-post-media-item" [class.video]="m.type === 'video'">
                    @if (m.type === 'video') {
                      <video [src]="spMediaUrl(m)" controls preload="metadata"></video>
                    } @else {
                      <img [src]="spMediaUrl(m)" alt="Вложение к посту" loading="lazy">
                      <a class="image-download" [href]="spMediaUrl(m)" [attr.download]="imageName(spMediaUrl(m))">скачать</a>
                    }
                  </span>
                }
              </div>
            }
            @if (x.editOpen) {
              <div class="sp-edit-box">
                @if (!x.editPreview) {
                  <textarea [(ngModel)]="x.editText" [attr.maxlength]="9000" rows="4"></textarea>
                } @else {
                  <div class="sp-post-text sp-edit-rendered" [innerHTML]="postHtml(x.editText)"></div>
                }
                <div class="sp-edit-preview">
                  @for (m of x.editMedia; track $index) {
                    <span class="sp-edit-thumb">
                      @if (m.type === 'video') {
                        <video [src]="m.data || spMediaUrl(m)" muted preload="metadata"></video>
                      } @else {
                        <img [src]="m.data || spMediaUrl(m)" alt="Вложение">
                      }
                      <button type="button" (click)="removeEditMedia(x, $index)" title="Убрать файл">×</button>
                    </span>
                  }
                </div>
                <div class="sp-edit-row">
                  <label class="button-link">
                    добавить файлы
                    <input type="file" multiple hidden accept="image/*,video/mp4,video/webm,.gif"
                           (change)="onEditFiles(x, $event)">
                  </label>
                  <button type="button" (click)="x.editPreview = !x.editPreview">
                    {{ x.editPreview ? 'редактировать' : 'предпросмотр' }}
                  </button>
                  <span class="muted small">{{ x.editText.length }} / 9000</span>
                  <button type="button" class="btn-primary" [disabled]="!x.editText.trim() && !x.editMedia.length"
                          (click)="saveEdit(x)">сохранить</button>
                  <button type="button" (click)="x.editOpen = false">отмена</button>
                  @if (x.editError) { <span class="form-error">{{ x.editError }}</span> }
                </div>
              </div>
            }
            <div class="sp-post-foot">
              <button type="button" class="link-btn" (click)="toggleComments(x)">
                {{ x.commentsOpen ? 'Скрыть комментарии' : 'Комментарии (' + x.commentCount + ')' }}
              </button>
              <div class="sp-reactions">
                <button type="button" class="link-btn sp-reaction-btn" [class.liked]="x.likedByMe" [disabled]="!auth.token()"
                        [title]="x.likedByMe ? 'Убрать лайк' : 'Поставить лайк'"
                        (click)="reactPost(x, 'like')">
                  <img class="sp-like-icon" [src]="likeIcon" alt=""> {{ x.likes }}
                </button>
                <button type="button" class="link-btn sp-reaction-btn" [class.disliked]="x.dislikedByMe" [disabled]="!auth.token()"
                        [title]="x.dislikedByMe ? 'Убрать дизлайк' : 'Поставить дизлайк'"
                        (click)="reactPost(x, 'dislike')">
                  <img class="sp-like-icon" [src]="dislikeIcon" alt=""> {{ x.dislikes }}
                </button>
                <span class="sp-views" title="Просмотры"><span class="sp-eye" [innerHTML]="eyeIcon"></span> {{ x.views }}</span>
                @if (x.ownedByMe) {
                  <button type="button" class="link-btn sp-edit" title="Редактировать свой пост" (click)="toggleEdit(x)">
                    <img class="edit-icon" src="/edit-icon.png" alt=""> изменить
                  </button>
                  <button type="button" class="link-btn sp-delete" title="Удалить свой пост" (click)="deletePost(x)">
                    <img class="sp-delete-icon" [src]="trashIcon" alt=""> удалить
                  </button>
                }
              </div>
            </div>
            @if (highlightOf(x); as h) {
              <div class="sp-highlight" [title]="h.likeCount ? 'Самый залайкнутый комментарий' : 'Самый свежий комментарий'"
                   (click)="toggleComments(x)">
                @if (h.avatarUrl) {
                  <img class="sp-avatar" [src]="h.avatarUrl" alt="">
                } @else {
                  <span class="sp-avatar">{{ initialOf(h.author || h.username || '?') }}</span>
                }
                @if (h.username) {
                  <a class="sp-comment-author" [routerLink]="['/u', h.username]" (click)="$event.stopPropagation()">{{ h.author || h.username }}</a>
                  @if (h.verified) { <app-verified /> }
                  @if (h.adm) { <span class="adm-tag">adm</span> }
                } @else {
                  <span class="sp-comment-author">{{ h.author || 'удалённый аккаунт' }}</span>
                }
                <span class="sp-highlight-text">{{ h.text }}</span>
                <button type="button" class="link-btn sp-like" [class.liked]="h.likedByMe" [disabled]="!auth.token()"
                        [title]="h.likedByMe ? 'Убрать лайк' : 'Поставить лайк'"
                        (click)="$event.stopPropagation(); likeComment(x.id, h.id)"><img class="sp-like-icon" [src]="likeIcon" alt=""> {{ h.likeCount }}</button>
              </div>
            }
            @if (x.commentsOpen) {
              <div class="sp-comments">
                @if (x.commentsLoading) {
                  <p class="muted small">Загрузка комментариев…</p>
                } @else if (!x.comments.length) {
                  <p class="muted small">Пока никто не написал. Можно начать обсуждение.</p>
                } @else {
                  @for (c of x.comments; track c.id) {
                    <div class="sp-comment">
                      <div class="sp-comment-head">
                        @if (c.avatarUrl) {
                          <img class="sp-avatar" [src]="c.avatarUrl" alt="">
                        } @else {
                          <span class="sp-avatar">{{ initialOf(c.author || c.username || '?') }}</span>
                        }
                        @if (c.username) {
                          <a class="sp-comment-author" [routerLink]="['/u', c.username]">{{ c.author || c.username }}</a>
                          @if (c.verified) { <app-verified /> }
                          @if (c.adm) { <span class="adm-tag">adm</span> }
                          <span class="muted small">&#64;{{ c.username }}</span>
                        } @else {
                          <span class="sp-comment-author">{{ c.author || 'удалённый аккаунт' }}</span>
                        }
                        <time class="muted small" [attr.datetime]="c.createdAt">{{ spTime(c.createdAt, true) }}</time>
                      </div>
                      @if (quoteOf(x, c); as q) {
                        <div class="sp-quote"><span class="muted small">Ответ для {{ q.author || 'удалённый аккаунт' }}: </span>{{ shortText(q.text) }}</div>
                      }
                      <div class="sp-comment-body">{{ c.text }}</div>
                      <div class="sp-comment-foot">
                        <button type="button" class="link-btn" (click)="setReply(x, c)">Ответить</button>
                        <button type="button" class="link-btn sp-like" [class.liked]="c.likedByMe" [disabled]="!auth.token()"
                                [title]="c.likedByMe ? 'Убрать лайк' : 'Поставить лайк'"
                                (click)="likeComment(x.id, c.id)"><img class="sp-like-icon" [src]="likeIcon" alt=""> {{ c.likeCount }}</button>
                        @if (isMine(c)) {
                          <button type="button" class="link-btn sp-delete" (click)="deleteComment(x, c)"><img class="sp-delete-icon" [src]="trashIcon" alt=""> удалить</button>
                        }
                      </div>
                    </div>
                  }
                }
                @if (auth.me()) {
                  <div class="sp-composer">
                    @if (replyOf(x); as r) {
                      <p class="reply-bar">Ответ для {{ r.author || 'удалённый аккаунт' }}
                        <button type="button" class="link-btn" (click)="clearReply(x)">Отменить ответ</button>
                      </p>
                    }
                    <textarea rows="2" maxlength="250" placeholder="Ваш комментарий" [(ngModel)]="x.draft"></textarea>
                    <div class="sp-composer-row">
                      <span class="muted small">{{ x.draft.length }}/250</span>
                      <button type="button" class="btn-primary" (click)="submitComment(x)">Отправить</button>
                    </div>
                  </div>
                } @else {
                  <p class="muted small">Войдите, чтобы комментировать.</p>
                }
                @if (x.error) { <p class="form-error">{{ x.error }}</p> }
              </div>
            }
          </article>
        }
      </div>
    }
  </section>
} @else if (notFound()) {
  <p class="empty">{{ i18n.t('user_missing') }}</p>
} @else {
  <p class="empty">{{ i18n.t('loading') }}</p>
}
`
})
export class ProfileComponent implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly auth = inject(AuthService);
  readonly i18n = inject(I18nService);
  private readonly tasks = inject(TaskService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly likeIcon = '/like.png?v=likes1';
  readonly dislikeIcon = '/dislike.png?v=reactions1';
  readonly trashIcon = '/trash.png?v=reactions1';
  readonly eyeIcon: SafeHtml = this.sanitizer.bypassSecurityTrustHtml(
    typeof (window as any).KonPost?.eye === 'function' ? (window as any).KonPost.eye() : '');
  private viewObserver?: IntersectionObserver;
  private readonly countedViews = new Set<string>();
  private readonly profilePaletteCache = new Map<string, { r: number; g: number; b: number }>();
  private profilePaletteSeq = 0;
  private readonly spReply: Record<string, SpComment | null> = {};

  readonly name = signal('');
  readonly profile = signal<Profile | null>(null);
  readonly notFound = signal(false);
  readonly editing = signal(false);
  readonly msg = signal('');
  readonly spPosts = signal<SpPost[]>([]);
  readonly spPostsLoading = signal(false);
  @ViewChild('calWrap') calWrap?: ElementRef<HTMLDivElement>;

  private readonly firstYear = 2026;
  readonly nowYear = signal(new Date().getFullYear());
  readonly autoYear = computed(() => Math.max(this.nowYear(), 2026));
  private readonly lastYear = computed(() => Math.max(this.nowYear(), 2026));
  readonly year = signal(this.lastYear());
  manualYear = false;
  private yearTimer?: number;
  readonly years = computed(() => {
    const out: number[] = [];
    for (let y = this.firstYear; y <= this.lastYear(); y++) out.push(y);
    return out;
  });

  displayName = '';
  bio = '';
  delPassword = '';

  readonly own = computed(() => {
    const me = this.auth.me();
    return !!me && me.username.toLowerCase() === this.name().toLowerCase();
  });

  readonly calendar = computed<Calendar>(() => {
    const cal = this.profile()?.calendar ?? {};
    const DAY = 86400000;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const y = this.year();
    const fmt = new Intl.DateTimeFormat(this.i18n.lang() === 'ru' ? 'ru-RU' : 'en-US', { month: 'short' });
    const colors = ['#e57373','#f06292','#ba68c8','#9575cd','#7986cb','#64b5f6','#4dd0e1','#4db6ac','#81c784','#aed581','#ffd54f','#ffb74d'];
    const cells: (Cell | null)[] = [];
    const labels: CellLabel[] = [];
    let columns = 0;
    for (let m = 0; m < 12; m++) {
      const first = new Date(y, m, 1);
      if (m > 0) {
        for (let i = 0; i < 7; i++) cells.push({ gap: true });
        columns++;
      }
      const days = Math.round((new Date(y, m + 1, 1).getTime() - first.getTime()) / DAY);
      const offset = (first.getDay() + 6) % 7;
      for (let i = 0; i < offset; i++) cells.push(null);
      for (let d = 1; d <= days; d++) {
        const dt = new Date(y, m, d);
        if (dt.getTime() > today) { cells.push(null); continue; }
        const key = this.localDateKey(dt);
        const n = cal[key] ?? 0;
        cells.push({ key, n, lvl: n === 0 ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : n <= 19 ? 3 : 4, start: d === 1, color: colors[m] });
      }
      while (cells.length % 7) cells.push(null);
      const used = Math.ceil((offset + days) / 7);
      columns = Math.ceil(cells.length / 7);
      if (first.getTime() <= today) {
        const name = fmt.format(first);
        labels.push({ name: name.charAt(0).toUpperCase() + name.slice(1), col: columns - used, color: colors[m] });
      }
    }
    return { cells, labels };
  });

  readonly yearTotal = computed(() =>
    this.calendar().cells.reduce((s, c) => s + (c?.n ?? 0), 0)
  );

  private readonly onKonLookChange = (): void => {
    void this.applyProfileWallpaper(this.profile());
  };

  ngOnInit(): void {
    this.route.paramMap.subscribe((pm) => {
      this.name.set(pm.get('name') ?? '');
      this.load();
    });
    this.yearTimer = window.setInterval(() => this.checkYear(), 60000);
    window.addEventListener('konlookchange', this.onKonLookChange);
  }

  ngOnDestroy(): void {
    window.removeEventListener('konlookchange', this.onKonLookChange);
    if (this.yearTimer !== undefined) window.clearInterval(this.yearTimer);
    this.viewObserver?.disconnect();
    this.applyProfileWallpaper(null);
  }

  private checkYear(): void {
    const y = new Date().getFullYear();
    if (y === this.nowYear()) return;
    this.nowYear.set(y);
    if (!this.manualYear) {
      this.year.set(Math.max(y, 2026));
      this.scrollToTodaySoon();
    }
  }

  private localDateKey(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  scrollToTodaySoon(): void {
    setTimeout(() => {
      const wrap = this.calWrap?.nativeElement;
      if (!wrap) return;
      const key = this.localDateKey(new Date());
      const cell = wrap.querySelector<HTMLElement>('.cell[title^="' + key + '"]');
      if (cell) wrap.scrollLeft = Math.max(0, cell.offsetLeft - wrap.clientWidth / 2);
    }, 0);
  }

  titleOf(s: { taskId: string; title: string }): string {
    return this.tasks.tasks().find((t) => t.id === s.taskId)?.title || s.title || s.taskId;
  }

  private load(): void {
    this.profile.set(null);
    this.applyProfileWallpaper(null);
    this.notFound.set(false);
    this.editing.set(false);
    this.spPosts.set([]);
    this.spPostsLoading.set(false);
    this.http.get<Profile>('api/users/' + encodeURIComponent(this.name())).subscribe({
      next: (p) => {
        this.applyProfileWallpaper(p);
        this.profile.set(p);
        this.displayName = p.displayName;
        this.bio = p.bio;
        this.loadSpPosts(p.username);
        this.scrollToTodaySoon();
      },
      error: () => this.notFound.set(true)
    });
  }

  private loadSpPosts(username: string): void {
    this.spPostsLoading.set(true);
    this.http.get<SpPostApi[]>('api/sp/posts?username=' + encodeURIComponent(username)).subscribe({
      next: (list) => {
        this.spPosts.set((Array.isArray(list) ? list : []).map((x) => ({
          id: x.id, text: x.text, image: x.image || '',
          images: x.images && x.images.length ? x.images : (x.image ? [x.image] : []),
          media: Array.isArray(x.media) && x.media.length
            ? x.media.map((m) => ({ name: m.name, type: m.type || 'image', url: m.url }))
            : (x.images && x.images.length ? x.images : (x.image ? [x.image] : [])).map((name) => ({
                name: name.split('/').pop() || name, type: 'image', url: name
              })),
          createdAt: x.createdAt,
          commentCount: Number(x.commentCount) || 0,
          editCount: Number(x.editCount) || 0,
          updatedAt: x.updatedAt || '',
          likes: Number(x.likes) || 0, dislikes: Number(x.dislikes) || 0,
          likedByMe: !!x.likedByMe, dislikedByMe: !!x.dislikedByMe,
          views: Number(x.views) || 0, ownedByMe: !!x.ownedByMe,
          author: x.author ?? null,
          commentHighlight: x.commentHighlight ?? null,
          comments: [], commentsOpen: false, commentsLoaded: false,
          commentsLoading: false,
          editOpen: false, editPreview: false, editText: x.text || '', editMedia: [], editError: '',
          draft: '', error: ''
        })));
        this.spPostsLoading.set(false);
        setTimeout(() => this.observeViews(), 0);
      },
      error: () => { this.spPosts.set([]); this.spPostsLoading.set(false); }
    });
  }

  postHtml(text: string): SafeHtml {
    const render = (window as any).KonPost?.render;
    const html = typeof render === 'function' ? render(text) : String(text);
    return this.sanitizer.bypassSecurityTrustHtml(html);
  }

  imageName(url: string): string {
    try {
      const u = new URL(url, location.origin);
      return decodeURIComponent(u.pathname.split('/').pop() || '') || 'изображение';
    } catch (_) { return 'изображение'; }
  }

  reactPost(post: SpPost, kind: 'like' | 'dislike'): void {
    if (!this.auth.token()) { this.patchPost(post.id, { error: 'Сначала войдите.' }); return; }
    this.http.post('api/sp/posts/' + encodeURIComponent(post.id) + '/' + kind,
      {}, { headers: this.auth.headers() }).subscribe({
      next: (r: any) => this.patchPost(post.id, {
        likes: Number(r?.likeCount) || 0,
        dislikes: Number(r?.dislikeCount) || 0,
        likedByMe: !!r?.likedByMe,
        dislikedByMe: !!r?.dislikedByMe
      }),
      error: (e) => this.patchPost(post.id, { error: this.errorText(e) })
    });
  }

  deletePost(post: SpPost): void {
    if (!confirm('Удалить ваш пост?')) return;
    this.http.delete('api/sp/posts/' + encodeURIComponent(post.id),
      { headers: this.auth.headers() }).subscribe({
      next: () => this.spPosts.update((list) => list.filter((x) => x.id !== post.id)),
      error: (e) => this.patchPost(post.id, { error: this.errorText(e) })
    });
  }

  private viewerId(): string {
    const key = 'koutnet_sp_viewer';
    let v = '';
    try { v = localStorage.getItem(key) || ''; } catch (_) {}
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(v)) {
      v = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2))
        .replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
      try { localStorage.setItem(key, v); } catch (_) {}
    }
    return v;
  }

  private observeViews(): void {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('.sp-post[data-post-id]'));
    if (!('IntersectionObserver' in window)) {
      nodes.forEach((node) => this.countView(node.dataset['postId'] || ''));
      return;
    }
    if (!this.viewObserver) {
      this.viewObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.6 || document.visibilityState !== 'visible') continue;
          const node = entry.target as HTMLElement;
          this.viewObserver?.unobserve(node);
          this.countView(node.dataset['postId'] || '');
        }
      }, { threshold: [0.6] });
    }
    nodes.forEach((node) => this.viewObserver?.observe(node));
  }

  private countView(id: string): void {
    if (!id || this.countedViews.has(id)) return;
    this.countedViews.add(id);
    this.http.post('api/sp/posts/' + encodeURIComponent(id) + '/view',
      { viewerId: this.viewerId() }, { headers: this.auth.headers() }).subscribe({
      next: (r: any) => this.patchPost(id, { views: Number(r?.views) || 0 }),
      error: () => this.countedViews.delete(id)
    });
  }

  private postById(id: string): SpPost {
    return this.spPosts().find((x) => x.id === id) as SpPost;
  }

  private patchPost(id: string, patch: Partial<SpPost>): void {
    this.spPosts.update((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }

  initialOf(name: string): string {
    return String(name || '?').charAt(0).toUpperCase();
  }

  private errorText(e: { error?: { error?: string } }): string {
    return e?.error?.error || 'Не удалось выполнить действие.';
  }

  // SP shows the most liked comment (or the newest one) until the thread is opened.
  highlightOf(post: SpPost): SpHighlight | null {
    if (post.commentsOpen) return null;
    if (post.commentHighlight) return post.commentHighlight;
    if (!post.comments.length) return null;
    const active = post.comments.filter((c) => c.likeCount > 0);
    const pool = active.length ? active : post.comments;
    const best = pool.slice().sort((a, b) =>
      (b.likeCount - a.likeCount) || String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    return {
      id: best.id, author: best.author || best.username, username: best.username,
      avatarUrl: best.avatarUrl, text: String(best.text).slice(0, 120),
      likeCount: best.likeCount, likedByMe: best.likedByMe, createdAt: best.createdAt,
      verified: best.verified, adm: best.adm
    };
  }

  spTime(iso: string, full = false): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('ru-RU', full
      ? { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }
      : { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  shortText(text: string): string {
    const s = String(text ?? '');
    return s.length > 140 ? s.slice(0, 140) + '...' : s;
  }

  setReply(post: SpPost, comment: SpComment): void {
    if (!this.auth.token()) return;
    this.spReply[post.id] = comment;
    const input = document.querySelector<HTMLTextAreaElement>('.sp-post[data-post-id="' + post.id + '"] .sp-composer textarea');
    input?.focus();
  }

  clearReply(post: SpPost): void {
    this.spReply[post.id] = null;
  }

  replyOf(post: SpPost): SpComment | null {
    return this.spReply[post.id] ?? null;
  }

  quoteOf(post: SpPost, comment: SpComment): SpComment | null {
    if (!comment.parentId) return null;
    return post.comments.find((c) => c.id === comment.parentId) ?? null;
  }

  isMine(c: SpComment): boolean {
    const me = this.auth.me();
    return !!me && !!c.username && c.username.toLowerCase() === me.username.toLowerCase();
  }

  toggleComments(post: SpPost): void {
    const opening = !post.commentsOpen;
    this.patchPost(post.id, { commentsOpen: opening, error: '' });
    if (opening && !post.commentsLoaded) this.loadComments(post.id);
  }

  private loadComments(postId: string): void {
    this.patchPost(postId, { commentsLoading: true });
    this.http.get<SpComment[]>('api/sp/post-comments?postId=' + encodeURIComponent(postId), {
      headers: this.auth.headers()
    }).subscribe({
      next: (list) => {
        const comments = Array.isArray(list) ? list : [];
        this.patchPost(postId, {
          comments, commentCount: comments.length,
          commentsLoaded: true, commentsLoading: false, commentHighlight: null, error: ''
        });
      },
      error: (e) => this.patchPost(postId, { commentsLoading: false, error: this.errorText(e) })
    });
  }

  submitComment(post: SpPost): void {
    const text = String(post.draft ?? '').trim();
    if (!this.auth.token()) { this.patchPost(post.id, { error: 'Сначала войдите.' }); return; }
    if (!text) { this.patchPost(post.id, { error: 'Напишите комментарий.' }); return; }
    this.patchPost(post.id, { error: '' });
    this.http.post<SpComment>('api/sp/post-comments',
      { postId: post.id, text, parentId: this.replyOf(post)?.id ?? '' },
      { headers: this.auth.headers() }).subscribe({
      next: (c) => {
        const current = this.postById(post.id);
        const comments = [...current.comments, c];
        this.clearReply(post);
        this.patchPost(post.id, {
          comments, commentsLoaded: true,
          commentCount: current.commentsLoaded ? comments.length : current.commentCount + 1,
          commentHighlight: null, draft: '', error: ''
        });
      },
      error: (e) => this.patchPost(post.id, { error: this.errorText(e) })
    });
  }

  likeComment(postId: string, commentId: string): void {
    if (!this.auth.token()) { this.patchPost(postId, { error: 'Сначала войдите.' }); return; }
    this.http.post<SpLikeResult>('api/sp/post-comments/' + encodeURIComponent(commentId) + '/like',
      {}, { headers: this.auth.headers() }).subscribe({
      next: (r) => this.patchPost(postId, {
        comments: this.postById(postId).comments.map((c) => (c.id === r.comment.id ? r.comment : c)),
        commentHighlight: r.highlight ?? null,
        commentCount: r.count
      }),
      error: (e) => this.patchPost(postId, { error: this.errorText(e) })
    });
  }

  deleteComment(post: SpPost, comment: SpComment): void {
    if (!confirm('Удалить ваш комментарий?')) return;
    this.http.delete<SpDeleteResult>('api/sp/post-comments/' + encodeURIComponent(comment.id), {
      headers: this.auth.headers()
    }).subscribe({
      next: (r) => this.patchPost(post.id, {
        comments: this.postById(post.id).comments.filter((c) => c.id !== comment.id),
        commentCount: r.count,
        commentHighlight: r.highlight ?? null
      }),
      error: (e) => this.patchPost(post.id, { error: this.errorText(e) })
    });
  }

  toggleEdit(post: SpPost): void {
    post.editOpen = !post.editOpen;
    if (post.editOpen) {
      post.editPreview = false;
      post.editText = post.text || '';
      post.editMedia = this.spMedia(post).map((m) => ({ name: m.name, type: m.type || 'image', url: m.url }));
      post.editError = '';
    }
  }

  removeEditMedia(post: SpPost, index: number): void {
    post.editMedia.splice(index, 1);
  }

  async onEditFiles(post: SpPost, event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files || []);
    input.value = '';
    for (const file of files) {
      if (post.editMedia.length >= 6) {
        post.editError = 'Можно прикрепить не больше 6 файлов.';
        break;
      }
      const mime = (file.type || '').toLowerCase();
      const isVideo = mime.startsWith('video/') || /\.(mp4|webm)$/i.test(file.name || '');
      if (isVideo && post.editMedia.some((m) => m.type === 'video')) {
        post.editError = 'Можно прикрепить не больше одного видео.';
        continue;
      }
      try {
        const added = await this.fileAttachment(file);
        post.editMedia.push({
          name: file.name || '', type: added.type, url: added.data, data: added.data
        });
        post.editError = '';
      } catch (e) {
        post.editError = (e as Error).message;
      }
    }
  }

  private readFileAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
      reader.readAsDataURL(file);
    });
  }

  private async fileAttachment(file: File): Promise<{ data: string; type: string }> {
    const mime = (file.type || '').toLowerCase();
    const name = file.name || '';
    if (mime === 'image/gif' || /\.gif$/i.test(name)) {
      if (file.size > 4 * 1024 * 1024) throw new Error('GIF слишком большой, максимум 4 МБ.');
      return { data: await this.readFileAsDataUrl(file), type: 'gif' };
    }
    if (mime.startsWith('video/') || /\.(mp4|webm)$/i.test(name)) {
      if (!['video/mp4', 'video/webm'].includes(mime)) throw new Error('Поддерживаются видео MP4 и WebM.');
      if (file.size > 10 * 1024 * 1024) throw new Error('Видео слишком большое, максимум 10 МБ.');
      return { data: await this.readFileAsDataUrl(file), type: 'video' };
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
      throw new Error('Нужна картинка JPEG, PNG, WebP, GIF или видео MP4/WebM.');
    }
    return { data: await this.compressImageFile(file), type: 'image' };
  }

  private dataUrlBytes(s: string): number {
    const i = s.indexOf(',');
    return i < 0 ? s.length : Math.max(0, Math.floor((s.length - i - 1) * 0.75));
  }

  private async compressImageFile(file: File): Promise<string> {
    const url = URL.createObjectURL(file);
    const img = new Image();
    try {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Не удалось прочитать картинку.'));
        img.src = url;
      });
      const fit = Math.min(1, 1280 / Math.max(img.width, img.height));
      let w = Math.max(1, Math.round(img.width * fit));
      let h = Math.max(1, Math.round(img.height * fit));
      let out = '';
      for (let pass = 0; pass < 6; pass++) {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) break;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        let quality = 0.82;
        out = canvas.toDataURL('image/webp', quality);
        if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', quality);
        while (this.dataUrlBytes(out) > 240 * 1024 && quality > 0.5) {
          quality -= 0.08;
          out = canvas.toDataURL('image/webp', quality);
          if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', quality);
        }
        if (this.dataUrlBytes(out) <= 240 * 1024) break;
        if (Math.max(w, h) <= 300) break;
        w = Math.max(1, Math.round(w * 0.75));
        h = Math.max(1, Math.round(h * 0.75));
      }
      return out || this.readFileAsDataUrl(file);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  saveEdit(post: SpPost): void {
    if (!this.auth.token()) { post.editError = 'Нужно войти.'; return; }
    post.editError = '';
    this.http.post('api/sp/posts/' + encodeURIComponent(post.id) + '/edit-bridge', {
      text: post.editText,
      media: post.editMedia.map((m) => (m.data ? { data: m.data } : { name: m.name }))
    }, { headers: this.auth.headers() }).subscribe({
      next: (r: any) => {
        const media: SpPostMedia[] = Array.isArray(r?.media) ? r.media : [];
        this.patchPost(post.id, {
          text: r?.text ?? post.editText,
          image: r?.image || '',
          images: Array.isArray(r?.images) ? r.images : media.map((m) => m.url),
          media,
          editCount: Number(r?.editCount) || 0,
          updatedAt: r?.updatedAt || '',
          editOpen: false,
          editPreview: false,
          editError: ''
        });
      },
      error: (e) => { post.editError = this.errorText(e); }
    });
  }

  spImage(url: string): string {
    return /^https?:\/\//.test(url) ? url : 'https://sp.koutnet.pw' + url;
  }

  spMedia(post: SpPost): SpPostMedia[] {
    return post.media && post.media.length ? post.media : this.spImages(post).map((url) => ({
      name: url.split('/').pop() || url, type: 'image', url
    }));
  }

  spMediaUrl(m: SpPostMedia): string {
    if (/^(https?:|data:)/.test(m.url)) return m.url;
    return 'https://sp.koutnet.pw' + m.url;
  }

  mediaCount(post: SpPost): number {
    return Math.min(6, this.spMedia(post).length);
  }

  spImages(post: SpPost): string[] {
    return post.images && post.images.length ? post.images : (post.image ? [post.image] : []);
  }

  private setProfile(p: Profile): void {
    this.applyProfileWallpaper(p);
    this.profile.set(p);
    this.auth.me.set(p);
    this.msg.set('');
  }

  private fail(e: { error?: { error?: string } }): void {
    this.msg.set(e?.error?.error ?? this.i18n.t('err_generic'));
  }

  saveInfo(): void {
    this.auth.update({ displayName: this.displayName, bio: this.bio }).subscribe({
      next: (p) => this.setProfile(p),
      error: (e) => this.fail(e)
    });
  }

  // The profile image only tints the viewed profile; global theme vars are never touched.
  private async applyProfileWallpaper(p: Profile | null): Promise<void> {
    const host = this.host.nativeElement;
    const seq = ++this.profilePaletteSeq;
    host.classList.remove('profile-themed');
    for (const key of ['--profile-image', '--profile-tint', '--profile-photo-accent',
      '--profile-accent', '--profile-accent-fg', '--profile-bg', '--profile-card', '--profile-border']) {
      host.style.removeProperty(key);
    }
    const url = p?.pageBackgroundUrl || '';
    const me = this.auth.me();
    const isOwn = !!(me && p && me.username && p.username && me.username.toLowerCase() === p.username.toLowerCase());
    const konLook = (window as any).KonLook;
    const hideBg = !!(konLook && typeof konLook.getLook === 'function' && konLook.getLook()?.hideProfileBackgrounds);
    if (!url || (hideBg && !isOwn)) return;
    host.classList.add('profile-themed');
    host.style.setProperty('--profile-image', `url("${url.replace(/"/g, '%22')}")`);
    if (!konLook || typeof konLook.sampleImage !== 'function') return;
    let rgb: { r: number; g: number; b: number } | undefined = this.profilePaletteCache.get(url);
    if (!rgb) {
      try {
        const sampled = await konLook.sampleImage(url) as { r: number; g: number; b: number } | undefined;
        if (!sampled) return;
        rgb = sampled;
        if (this.profilePaletteCache.size >= 32) {
          const oldest = this.profilePaletteCache.keys().next().value;
          if (oldest) this.profilePaletteCache.delete(oldest);
        }
        this.profilePaletteCache.set(url, rgb);
      } catch (_) {
        return;
      }
    }
    if (!rgb || seq !== this.profilePaletteSeq) return;
    const palette = konLook.paletteFrom(rgb);
    const tint = konLook.rgbToHex(rgb);
    host.style.setProperty('--profile-tint', tint);
    host.style.setProperty('--profile-photo-accent', palette.accent);
    host.style.setProperty('--profile-accent', `color-mix(in srgb, var(--accent) 62%, ${palette.accent} 38%)`);
    host.style.setProperty('--profile-accent-fg', 'var(--accent-fg)');
    host.style.setProperty('--profile-bg', `color-mix(in srgb, var(--bg) 86%, ${tint} 14%)`);
    host.style.setProperty('--profile-card', `color-mix(in srgb, var(--card) 82%, ${tint} 18%)`);
    host.style.setProperty('--profile-border', `color-mix(in srgb, var(--border) 70%, ${palette.accent} 30%)`);
  }

  async pick(kind: 'avatar' | 'banner' | 'pageBackground', ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.msg.set('');
    const upload = (data: string) => this.auth.upload(kind, data).subscribe({
      next: (p) => this.setProfile(p),
      error: (e) => this.fail(e)
    });
    if (kind === 'pageBackground') {
      try {
        upload(await this.readOriginal(file, 4 * 1024 * 1024));
      } catch (e) {
        this.msg.set(e instanceof Error ? e.message : this.i18n.t('err_image'));
      }
      return;
    }
    const cropper = (window as any).KonCropper;
    if (!cropper) {
      this.msg.set(this.i18n.t('err_image'));
      return;
    }
    cropper.open({
      file,
      shape: kind,
      title: this.i18n.t(kind === 'avatar' ? 'crop_avatar' : 'crop_banner'),
      width: kind === 'avatar' ? 256 : 1200,
      height: kind === 'avatar' ? 256 : 400,
      limit: kind === 'avatar' ? 140 * 1024 : 380 * 1024,
      onSave: upload,
      onError: (e: Error) => this.msg.set(e.message || this.i18n.t('err_image'))
    });
  }

  remove(kind: 'avatar' | 'banner' | 'pageBackground'): void {
    this.auth.removeImage(kind).subscribe({
      next: (p) => this.setProfile(p),
      error: (e) => this.fail(e)
    });
  }

  private readOriginal(file: File, maxBytes: number): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
        reject(new Error('Нужна картинка JPEG, PNG, WebP или GIF.'));
        return;
      }
      if (file.size > maxBytes) {
        reject(new Error('Файл слишком большой, максимум 4 МБ.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
      reader.readAsDataURL(file);
    });
  }

  deleteAccount(): void {
    if (!this.delPassword) { this.msg.set(this.i18n.t('err_pw_enter')); return; }
    if (!confirm(this.i18n.t('delete_confirm'))) return;
    this.auth.deleteAccount(this.delPassword).subscribe({
      next: () => this.router.navigateByUrl('/'),
      error: (e) => this.fail(e)
    });
  }

}
