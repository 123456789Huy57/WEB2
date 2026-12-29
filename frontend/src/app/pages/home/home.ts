import { AfterViewInit, Component, DestroyRef, ElementRef, ViewEncapsulation, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProductService } from '../../core/product.service';
import { VndPipe } from '../../shared/vnd.pipe';
import { AddControl } from '../../shared/add-control';
import { RevealDirective } from '../../shared/reveal.directive';
import { ImgFallbackDirective } from '../../shared/img-fallback.directive';
import { AisleCarousel } from './aisle-carousel';
import { KitchenMatch } from './kitchen-match';
import * as ship from '../../core/delivery';

type GroupKey = 'rau-cu' | 'trai-cay' | 'thit-ca';
/** Bảng giá sáng nay: mỗi quầy chọn vài mặt hàng: [mã sản phẩm, tên gọn, ghi chú cân/quy cách, ảnh đã tách nền trong public/img/cut/bang-gia] */
const BOARD: Record<GroupKey, [string, string, string, string][]> = {
  'rau-cu': [['p-0004', 'Rau muống nước', 'Gói 400 g', 'rau-muong'], ['p-0020', 'Bí đỏ hồ lô', 'Trái nhỏ, ruột vàng', 'bi-do'], ['p-0013', 'Bắp Mỹ', 'Trái từ 300 g', 'bap-my'], ['p-0015', 'Khoai tây', 'Củ từ 130 g', 'khoai-tay']],
  'trai-cay': [['p-0021', 'Măng cụt', 'Trái từ 65 g', 'mang-cut'], ['p-0025', 'Dưa hấu đỏ', 'Cắt nửa nếu bạn ghi chú', 'dua-hau'], ['p-0023', 'Cam sành', 'Trái từ 130 g', 'cam-sanh'], ['p-0026', 'Chuối già Nam Mỹ', 'Trái 120–220 g', 'chuoi']],
  'thit-ca': [['p-0053', 'Cá basa cắt khúc', 'Khay cắt khúc, làm sạch', 'ca-basa'], ['p-0042', 'Ba rọi heo C.P', 'Khay 1 kg, nạc mỡ xen kẽ', 'ba-roi'], ['p-0071', 'Trứng gà ta', 'Hộp 6 quả, 180–210 g', 'trung-ga']]
};

@Component({
  selector: 'fm-home',
  imports: [RouterLink, VndPipe, AddControl, RevealDirective, ImgFallbackDirective, AisleCarousel, KitchenMatch],
  encapsulation: ViewEncapsulation.None,
  templateUrl: './home.html',
  styleUrl: './home.css'
})
export class Home implements AfterViewInit {
  protected ps = inject(ProductService);
  protected readonly ship = ship;

  protected groups: { key: GroupKey; label: string }[] = [{ key: 'rau-cu', label: 'Rau, củ' }, { key: 'trai-cay', label: 'Trái cây' }, { key: 'thit-ca', label: 'Thịt, cá, trứng' }];
  protected group = signal<GroupKey>('rau-cu');
  protected board = computed(() => BOARD[this.group()].map(([id, name, note, cut]) => ({ p: this.ps.get(id)!, name, note, cut })).filter(r => r.p));
  /** Dải chữ chạy dưới hero */
  /** Vòng rau củ quả quanh khu cam kết: tên icon trong sprite SVG (#ic-...), 20 món chia đều 360° */
  protected ringFood = ['tomato', 'leaf', 'lime', 'carrot', 'dots', 'cucumber', 'chili', 'orange', 'corn', 'mushroom',
    'melon', 'leaf', 'eggplant', 'lime', 'tomato', 'dots', 'carrot', 'orange', 'cucumber', 'chili'];
  /** Dải chữ chạy cuối khu Bảng giá (lặp 2 lần cho đủ dài trên màn hình rộng) */
  protected boardMarquee = [...Array(2)].flatMap(() => ['Hàng canh tác an toàn', 'Giá tốt mỗi ngày', ship.SHORT, 'Đổi trả trong 7 ngày, hàng tươi 24 giờ']);
  protected marquee = [
    'Rau củ tươi mỗi sáng', `Giao ${ship.AREA}`, 'Sản phẩm chất lượng và đạt chuẩn', '12 cửa hàng tại TP.HCM', 'Meal Planner', 'Ưu đãi hấp dẫn'
  ];

  protected today = (() => {
    const d = new Date(), days = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
    return `${days[d.getDay()]}, ${d.getDate()} tháng ${d.getMonth() + 1}`;
  })();

  /** Hero trượt: 0 = trang video, 1 = trang hero vàng */
  protected slide = signal(0);
  /** Người dùng đã bấm tạm dừng video */
  protected paused = signal(false);
  /** Đang rê chuột hoặc focus trong hero: tạm hoãn tự quay lại trang video */
  protected hold = signal(false);
  private vid = viewChild<ElementRef<HTMLVideoElement>>('vid');
  /** Người dùng bật "giảm chuyển động": không tự phát video, không tự đổi trang */
  private reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private backTimer?: ReturnType<typeof setTimeout>;
  private startX = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.backTimer));
  }

  ngAfterViewInit(): void {
    if (this.reduce || this.slowNetwork()) { this.paused.set(true); return; } // ảnh nền tĩnh vẫn hiện như khung đầu video
    // Như các trang lớn: video nền chỉ bắt đầu tải khi trang đã hiện xong và trình duyệt rảnh,
    // để 3 MB video không tranh băng thông với chữ, ảnh và dữ liệu sản phẩm.
    const start = () => { const idle = (window as any).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 200)); idle(() => this.play(), { timeout: 2000 }); };
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start, { once: true });
  }
  /** Bật tiết kiệm dữ liệu hoặc mạng 2G/3G: không tự tải video */
  private slowNetwork(): boolean {
    const c = (navigator as any).connection;
    return !!c && (c.saveData || /(^|-)2g|3g/.test(c.effectiveType ?? ''));
  }

  /** Chuyển tới trang i. Về trang video thì phát lại từ đầu; sang trang 2 thì dừng video và hẹn 9 giây sau quay lại */
  protected go(i: number): void {
    if (i === this.slide()) return;
    this.slide.set(i);
    clearTimeout(this.backTimer);
    const v = this.vid()?.nativeElement;
    if (i === 0) {
      if (v) v.currentTime = 0;
      if (!this.paused()) this.play();
    } else {
      v?.pause();
      if (!this.reduce) this.backTimer = setTimeout(() => this.autoBack(), 9000);
    }
  }
  private autoBack(): void {
    // Người dùng đang xem (rê chuột, focus) thì chờ thêm
    if (this.hold()) { this.backTimer = setTimeout(() => this.autoBack(), 3000); return; }
    this.go(0);
  }
  private play(): void {
    const v = this.vid()?.nativeElement;
    if (!v) return;
    v.muted = true; // trình duyệt chỉ cho tự phát video không tiếng
    v.play().catch(() => this.paused.set(true));
  }
  protected togglePlay(): void {
    const v = this.vid()?.nativeElement;
    this.paused.update(p => !p);
    if (this.paused()) v?.pause(); else this.play();
  }

  /** Vuốt ngang trên hero: kéo sang trái quá 50px thì sang trang sau, sang phải thì về trang trước */
  protected swipeStart(e: PointerEvent): void { this.startX = e.clientX; }
  protected swipeEnd(e: PointerEvent): void {
    const dx = e.clientX - this.startX;
    if (Math.abs(dx) > 50) this.go(dx < 0 ? 1 : 0);
  }

  /** Tab bảng giá: phím ← → chuyển quầy, giống tab chuẩn của trình duyệt */
  protected moveTab(step: number): void {
    const i = this.groups.findIndex(g => g.key === this.group());
    const next = this.groups[(i + step + this.groups.length) % this.groups.length];
    this.group.set(next.key);
    document.getElementById('tab-' + next.key)?.focus();
  }
}
