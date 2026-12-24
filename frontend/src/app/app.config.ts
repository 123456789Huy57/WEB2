import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners, provideZoneChangeDetection } from '@angular/core';
import { ActivatedRouteSnapshot, provideRouter, withComponentInputBinding, withInMemoryScrolling, withViewTransitions, withPreloading } from '@angular/router';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { routes } from './app.routes';
import { DataService } from './core/data.service';
import { AuthService } from './core/auth.service';
import { apiInterceptor } from './core/api.interceptor';
import { IdlePreload } from './core/idle-preload';

function pathOf(route: ActivatedRouteSnapshot | null): string {
  let path = '';
  for (let r = route; r; r = r.firstChild) path += r.url.map(u => '/' + u.path).join('');
  return path;
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes, withComponentInputBinding(), withInMemoryScrolling({ scrollPositionRestoration: 'disabled', anchorScrolling: 'disabled' }) /* cuộn tự xử lý trong app.ts */, withViewTransitions({
      skipInitialTransition: true,
      // Chỉ đổi ?query trên cùng một trang (lọc, đổi quầy, Lướt món): thao tác lặp nhiều lần nên đổi ngay, không mờ cả trang
      onViewTransitionCreated: ({ transition, from, to }) => { if (pathOf(from) === pathOf(to)) transition.skipTransition(); }
    }), withPreloading(IdlePreload)),
    provideHttpClient(withFetch(), withInterceptors([apiInterceptor])),
    provideAppInitializer(() => {
      const auth = inject(AuthService), data = inject(DataService);
      // Chỉ chờ khôi phục đăng nhập (một request nhỏ) để tên khách, giỏ hàng hiện đúng ngay. Catalog tải song song và KHÔNG chặn:
      // trang chủ hiện ngay, các trang cần sản phẩm chờ qua dataGuard. Admin cần bản catalog đầy đủ
      // (cả sản phẩm ẩn) nên tải bản admin khi biết vai trò.
      const session = auth.start().then(() => { if (auth.isAdmin()) void data.load(true); });
      void data.load(false);
      // Server đang ngủ thì request này treo hoặc lỗi: sau 1,2 giây cứ mở app để hiện khung chờ, phiên được khôi phục tiếp ở nền.
      return Promise.race([session, new Promise<void>(done => setTimeout(done, 1200))]);
    })
  ]
};
