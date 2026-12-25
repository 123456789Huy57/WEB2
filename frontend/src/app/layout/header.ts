import { Component, DestroyRef, ElementRef, NgZone, computed, effect, inject, signal, viewChild } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { ViewportScroller } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CartService } from '../core/cart.service';
import { AuthService } from '../core/auth.service';
import { UiService } from '../core/ui.service';
import { ProductService } from '../core/product.service';
import { VndPipe } from '../shared/vnd.pipe';
import { ImgFallbackDirective } from '../shared/img-fallback.directive';

@Component({
  selector: 'fm-header',
  imports: [RouterLink, RouterLinkActive, VndPipe, ImgFallbackDirective],
  host: { class: 'header band', role: 'banner', '[class.compact]': 'compact()', '[style.--nav-h]': 'navH() + "px"' },
  template: `
    <div class="h-row">
      <a class="logo" routerLink="/">FreshMart</a>
      <form class="search" role="search" (submit)="$event.preventDefault(); search()" (focusout)="blur($event)" (keydown.escape)="open.set(false)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg>
        <label class="sr" for="q">Tìm sản phẩm</label>
        <input id="q" name="q" type="search" role="combobox" placeholder="Tìm rau, thịt, cá, trái cây…" autocomplete="off" aria-controls="q-list" aria-autocomplete="list" [attr.aria-expanded]="open() && term().length > 1"
          [value]="term()" (input)="typed($event)" (compositionend)="typed($event)" (focus)="open.set(true)">
        @if (open() && term().trim().length > 1) {
          <div class="sugg" id="q-list" role="listbox" aria-label="Gợi ý sản phẩm">
            @if (shownFor() && hits().length) { <p class="sugg-note small" role="presentation">Đang hiện kết quả cho “{{ shownFor() }}”</p> }
            @for (p of hits().slice(0, 6); track p.id) {
              <a class="sugg-row" role="option" [routerLink]="['/san-pham', p.slug || p.id]" (click)="open.set(false)">
                <span class="ph"><img [fmImg]="p.name" [src]="ps.img(p)" alt=""></span>
                <span class="sugg-nm">{{ ps.shortName(p) }}<span class="small muted">{{ ps.catName(p.category) }}</span></span>
                <span class="num">{{ ps.price(p) | vnd }}</span>
              </a>
            } @empty {
              <p class="sugg-empty">Chưa có sản phẩm khớp “{{ term() }}”. Thử “rau”, “thịt heo”, “trứng”.</p>
            }
            @if (hits().length > 6) {
              <button class="sugg-all" type="submit">Xem tất cả {{ hits().length }} kết quả</button>
            }
          </div>
        }
      </form>
      <nav class="h-actions" aria-label="Tài khoản">
        <a class="h-act" [routerLink]="auth.isAdmin() ? '/admin' : auth.user() ? '/tai-khoan' : '/dang-nhap'" [attr.aria-label]="auth.user() ? 'Tài khoản của ' + (firstName() || 'bạn') : 'Tài khoản, đăng nhập'">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/></svg>
          <span class="t">{{ firstName() || 'Tài khoản' }}</span>
        </a>
        <button class="h-act h-cart" type="button" (click)="ui.openCart()" aria-haspopup="dialog">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-1.2 11.2a1 1 0 0 1-1 .8H7.2a1 1 0 0 1-1-.8z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/></svg>
          <span class="t">Giỏ hàng</span>
          <span class="badge num" [class.bump]="bump()" (animationend)="bump.set(false)">{{ cart.count() }}</span>
        </button>
      </nav>
    </div>
    <nav class="h-nav" aria-label="Quầy hàng" #navEl>
      @for (n of nav; track n.c) {
        <a class="nav-cat" routerLink="/san-pham" [queryParams]="{ c: n.c }" routerLinkActive #rla="routerLinkActive" [attr.aria-current]="rla.isActive ? 'page' : null">{{ n.label }}</a>
      }
      <a routerLink="/san-pham" routerLinkActive #all="routerLinkActive" [routerLinkActiveOptions]="{ exact: true }" [attr.aria-current]="all.isActive ? 'page' : null">Tất cả quầy</a>
      <span class="sep nav-cat" aria-hidden="true"></span>
      <a routerLink="/meal-planner" routerLinkActive #mp="routerLinkActive" [attr.aria-current]="mp.isActive ? 'page' : null">Meal Planner</a>
      <a routerLink="/cong-dong" routerLinkActive #cm="routerLinkActive" [attr.aria-current]="cm.isActive ? 'page' : null">Cộng đồng</a>
      <a routerLink="/uu-dai" routerLinkActive #of="routerLinkActive" [attr.aria-current]="of.isActive ? 'page' : null">Ưu đãi</a>
      <a routerLink="/cua-hang" routerLinkActive #st="routerLinkActive" [attr.aria-current]="st.isActive ? 'page' : null">Về FreshMart</a>
    </nav>
  `
})
export class Header {
  protected cart = inject(CartService);
  protected auth = inject(AuthService);
  protected ui = inject(UiService);
  protected compact = signal(false);
  /** Chiều cao hàng menu quầy (px), dùng trong CSS để trượt header lên đúng bằng hàng menu */
  protected navH = signal(0);
  private navEl = viewChild.required<ElementRef<HTMLElement>>('navEl');
  private router = inject(Router);
  protected ps = inject(ProductService);
  /** Ô tìm kiếm: gợi ý ngay khi gõ từ 2 ký tự */
  protected term = signal('');
  protected open = signal(false);
  private found = computed(() => (this.term().trim().length > 1 ? this.ps.suggest(this.term().trim()) : { items: [], shownFor: undefined }));
  protected hits = computed(() => this.found().items);
  protected shownFor = computed(() => this.found().shownFor);
  protected bump = signal(false);
  protected firstName = computed(() => this.auth.user()?.fullName.split(' ').slice(-1)[0] ?? '');
  protected nav = [
    { c: 'vegetables', label: 'Rau, củ' }, { c: 'fruits', label: 'Trái cây' }, { c: 'meat', label: 'Thịt' },
    { c: 'seafood', label: 'Hải sản' }, { c: 'dairy-eggs', label: 'Sữa, trứng' }, { c: 'rice-grains', label: 'Gạo, ngũ cốc' }
  ];

  constructor() {
    // Số trên biểu tượng giỏ nảy nhẹ khi SỐ MÓN đổi. Bấm +/− liên tục trên cùng một món thì không nảy.
    let last: number | null = null;
    effect(() => {
      const n = this.cart.count();
      if (this.cart.status() === 'loading') return;
      if (last !== null && n !== last) this.bump.set(true);
      last = n;
    });
    // Ô tìm kiếm hiển thị đúng từ khóa đang xem ở trang Sản phẩm
    // Header bị gỡ khi vào /admin và tạo lại khi quay ra, nên phải hủy đăng ký theo component
    this.router.events.pipe(takeUntilDestroyed()).subscribe(e => {
      if (e instanceof NavigationEnd) { this.term.set(this.router.parseUrl(e.urlAfterRedirects).queryParams['q'] ?? ''); this.open.set(false); }
    });
    // Cuộn xuống quá 240px thì ẩn hàng menu quầy, cuộn lên thì hiện lại
    let lastY = 0;
    const onScroll = () => {
      const y = window.scrollY;
      if (Math.abs(y - lastY) <= 8) return;
      const hide = y > 240 && y > lastY;
      // Chỉ đo chiều cao menu lúc chuyển sang thu gọn, không đo ở mọi lần cuộn
      if (hide && !this.compact()) this.navH.set(this.navEl().nativeElement.offsetHeight);
      if (hide !== this.compact()) this.compact.set(hide);
      lastY = y;
    };
    // Nghe cuộn NGOÀI vùng theo dõi của Angular: nếu không, mỗi sự kiện cuộn (hàng chục lần/giây) bắt Angular kiểm tra
    // lại toàn bộ giao diện → cuộn giật. Signal compact/navH tự báo Angular cập nhật đúng lúc giá trị đổi.
    inject(NgZone).runOutsideAngular(() => window.addEventListener('scroll', onScroll, { passive: true }));
    // Chiều cao thật của thanh thông báo + header đầy đủ, để khu đầu trang chủ lấp đúng phần màn hình còn lại
    // (chữ có thể xuống dòng hoặc người dùng phóng to, nên không đoán cố định 158px)
    const host = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
    const root = document.documentElement;
    const measure = () => {
      const notice = document.querySelector<HTMLElement>('.notice');
      root.style.setProperty('--chrome-h', (notice?.offsetHeight ?? 0) + host.offsetHeight + 'px');
      root.style.setProperty('--header-real', host.offsetHeight + 'px');
    };
    // Nhảy tới một mục trong trang (#faq, #bang-gia, nút "xem kết quả"...): chừa đúng chiều cao header dính,
    // để tiêu đề của mục không bị header che. (offsetHeight không đổi khi header thu gọn bằng transform.)
    inject(ViewportScroller).setOffset(() => [0, host.offsetHeight + 12]);
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    queueMicrotask(() => { const n = document.querySelector('.notice'); if (n) ro.observe(n); measure(); });
    inject(DestroyRef).onDestroy(() => { window.removeEventListener('scroll', onScroll); ro.disconnect(); root.style.removeProperty('--chrome-h'); root.style.removeProperty('--header-real'); });
  }
  /** Bộ gõ tiếng Việt đang ghép dấu (isComposing) thì chờ ghép xong mới tìm */
  protected typed(e: Event): void {
    if ((e as InputEvent).isComposing) return;
    this.term.set((e.target as HTMLInputElement).value); this.open.set(true);
  }
  search(): void {
    const q = this.term().trim();
    this.open.set(false);
    this.router.navigate(['/san-pham'], { queryParams: q ? { q } : {} });
  }
  protected blur(e: FocusEvent): void {
    const form = e.currentTarget as HTMLElement;
    if (!form.contains(e.relatedTarget as Node | null)) this.open.set(false);
  }
}
