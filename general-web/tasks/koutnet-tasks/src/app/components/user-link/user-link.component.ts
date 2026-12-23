import { Component, Input, OnDestroy, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Profile } from '../../models';
import { I18nService } from '../../services/i18n.service';
import { ProfileCacheService } from '../../services/profile-cache.service';
import { VerifiedComponent } from '../verified/verified.component';

@Component({
  selector: 'app-user-link',
  imports: [RouterLink, VerifiedComponent],
  template: `
@if (username) {
  <span class="ul" (mouseenter)="enter()" (mouseleave)="leave()">
    <a class="ul-name" [routerLink]="['/u', username]"><strong>{{ label }}</strong></a>
    @if (verified) { <app-verified /> }
    @if (adm) { <span class="adm-tag">adm</span> }
    @if (open()) {
      @if (card(); as p) {
        <div class="hovercard">
          <div class="hc-box">
            <div class="hc-banner">
              @if (p.bannerUrl) { <img class="hc-banner-img" [src]="p.bannerUrl" alt=""> }
              <div class="banner-shade"></div>
              <div class="hc-name">
                <strong [attr.title]="'@' + p.username">{{ p.displayName }}
                  @if (p.verified) { <app-verified /> }
                  @if (p.adm) { <span class="adm-tag">adm</span> }
                </strong>
              </div>
              <div class="hc-avatar-pos">
                @if (p.avatarUrl) {
                  <img class="hc-avatar" [src]="p.avatarUrl" alt="">
                } @else {
                  <div class="hc-avatar">{{ p.username.charAt(0).toUpperCase() }}</div>
                }
              </div>
            </div>
            <div class="hc-stats">
              <div class="stat"><b>{{ p.stats.solved }}</b><span>{{ i18n.t('stat_solved') }}</span></div>
              <div class="stat"><b>{{ p.stats.applies }}</b><span>{{ i18n.t('stat_applies') }}</span></div>
              <div class="stat"><b>{{ p.stats.comments }}</b><span>{{ i18n.t('stat_comments') }}</span></div>
            </div>
          </div>
        </div>
      }
    }
  </span>
} @else {
  <strong>{{ label || i18n.t('deleted_user') }}</strong>
}
`
})
export class UserLinkComponent implements OnDestroy {
  @Input() username = '';
  @Input() label = '';
  @Input() adm = false;
  @Input() verified = false;

  readonly i18n = inject(I18nService);
  private readonly cache = inject(ProfileCacheService);

  readonly open = signal(false);
  readonly card = signal<Profile | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;

  enter(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.open.set(true);
      if (!this.card() && this.username) {
        this.cache.get(this.username).subscribe((p) => this.card.set(p));
      }
    }, 250);
  }

  leave(): void {
    clearTimeout(this.timer);
    this.open.set(false);
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
  }
}
