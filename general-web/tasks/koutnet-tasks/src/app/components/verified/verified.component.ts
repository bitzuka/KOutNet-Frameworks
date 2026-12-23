import { Component, inject } from '@angular/core';
import { I18nService } from '../../services/i18n.service';

@Component({
  selector: 'app-verified',
  template: `<svg class="verified" viewBox="0 0 24 24" width="16" height="16" role="img"
    [attr.aria-label]="i18n.t('verified')">
  <title>{{ i18n.t('verified') }}</title>
  <circle cx="12" cy="12" r="11" fill="currentColor"/>
  <path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`
})
export class VerifiedComponent {
  readonly i18n = inject(I18nService);
}
