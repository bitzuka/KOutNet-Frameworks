import { Component, inject } from '@angular/core';
import { I18nService } from '../../services/i18n.service';

@Component({
  selector: 'app-donate',
  template: `
<section class="panel donate">
  <h1>{{ i18n.t('donate_title') }}</h1>
  <p>{{ i18n.t('donate_text') }}</p>
  <p>
    <a class="btn-link" href="https://donatepay.ru/don/1536509" target="_blank" rel="noopener">{{ i18n.t('donate_open') }}</a>
  </p>
  <p class="muted small">https://donatepay.ru/don/1536509</p>
  <img class="qr" src="assets/donate-qr.png" width="220" height="220" alt="QR">
  <p class="muted small">{{ i18n.t('donate_qr') }}</p>
</section>
`
})
export class DonateComponent {
  readonly i18n = inject(I18nService);
}
