import { Component, inject } from '@angular/core';
import { Router, RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { I18nService } from './services/i18n.service';
import { ThemeService } from './services/theme.service';
import { AuthService } from './services/auth.service';
import { VerifiedComponent } from './components/verified/verified.component';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, VerifiedComponent],
  templateUrl: './app.component.html'
})
export class AppComponent {
  readonly i18n = inject(I18nService);
  readonly theme = inject(ThemeService);
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  logout(): void {
    this.auth.logout();
    this.router.navigateByUrl('/');
  }

  openLook(): void {
    const look = (window as any).KonLook;
    if (look && typeof look.open === 'function') look.open();
  }
}
