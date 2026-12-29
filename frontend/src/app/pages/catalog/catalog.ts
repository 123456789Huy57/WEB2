import { Component, DestroyRef, Injector, ViewEncapsulation, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { ProductService } from '../../core/product.service';
import { AuthService } from '../../core/auth.service';
import { OrderService } from '../../core/order.service';
import { Product } from '../../core/models';
import { SortKey, defaultSort, viewProducts } from '../../core/catalog-view';
import { knownWords, matchingAisle } from '../../core/search';
import { ProductCard } from '../../shared/product-card';
import { AREA, SHORT } from '../../core/delivery';

/** Nhớ số sản phẩm đã mở và bộ lọc của từng danh sách, để bấm "quay lại" từ trang sản phẩm thì về đúng chỗ đang xem. */
type ViewState = { limit: number; price: string; sale: boolean; inStock: boolean; sort: SortKey | null };
const remembered = new Map<string, ViewState>();


@Component({
  selector: 'fm-catalog',
  imports: [RouterLink, ProductCard],
  templateUrl: './catalog.html',
  styleUrl: './catalog.css',
  encapsulation: ViewEncapsulation.None
})
export class Catalog {
  /** Lấy từ URL: /san-pham?c=vegetables&q=cà chua (nhờ withComponentInputBinding) */
  readonly c = input<string>();
  readonly q = input<string>();
  /** Loại hàng trong quầy: /san-pham?c=meat&loai=meat-pork */
  readonly loai = input<string>();
  /** /san-pham?mua=1: chỉ các món khách đã mua, món mua nhiều lần đứng trước */
  readonly mua = input<string>();
  protected ps = inject(ProductService);
  protected auth = inject(AuthService);
  /** Danh sách đơn chỉ tải khi khách đã đăng nhập, và tải lúc rảnh để không tranh băng thông với ảnh sản phẩm */
  protected orders = signal<OrderService | null>(null);
  protected bought = computed(() => this.orders()?.bought() ?? []);
  protected orderStatus = computed(() => this.orders()?.status() ?? 'loading');
  private router = inject(Router);
  private titleSvc = inject(Title);

  protected sub = computed(() => (this.cat()?.subcategories.some(s => s.id === this.loai()) ? this.loai()! : ''));
  private subCounts = computed(() => { const m = new Map<string, number>(); this.ps.all().forEach(p => p.subcategory && m.set(p.subcategory, (m.get(p.subcategory) ?? 0) + 1)); return m; });
  protected subCount(id: string): number { return this.subCounts().get(id) ?? 0; }
  /** Số sản phẩm của từng quầy */
  private catCounts = computed(() => { const m = new Map<string, number>(); this.ps.all().forEach(p => m.set(p.category, (m.get(p.category) ?? 0) + 1)); return m; });
  protected count(id: string): number { return this.catCounts().get(id) ?? 0; }
  /** 13 quầy gom thành 3 nhóm cho danh sách ngắn, dễ dò. Quầy mới chưa xếp nhóm thì vào nhóm cuối */
  private static readonly GROUPS: { id: string; label: string; ids: string[] }[] = [
    { id: 'tuoi', label: 'Đồ tươi', ids: ['vegetables', 'fruits', 'meat', 'seafood', 'dairy-eggs', 'frozen'] },
    { id: 'kho', label: 'Đồ khô, gia vị', ids: ['rice-grains', 'noodles', 'condiments'] },
    { id: 'uong', label: 'Đồ uống, ăn vặt', ids: ['beverages', 'tea-coffee', 'snacks', 'bakery'] }
  ];
  protected groups = computed(() => {
    const cats = this.ps.categories(), known = new Set(Catalog.GROUPS.flatMap(g => g.ids)), cur = this.cat()?.id;
    return Catalog.GROUPS.map((g, i) => {
      const list = [...g.ids.map(id => cats.find(c => c.id === id)).filter(c => !!c), ...(i === Catalog.GROUPS.length - 1 ? cats.filter(c => !known.has(c.id)) : [])];
      const act = list.find(c => c!.id === cur);
      return { id: g.id, label: g.label, cats: list as typeof cats, activeName: act ? this.ps.catName(act) : '' };
    }).filter(g => g.cats.length);
  });
  /** Nhóm đang mở. Mặc định mở nhóm có quầy đang xem (hoặc "Đồ tươi" khi xem tất cả); người dùng tự mở/đóng thêm */
  private openGroups = signal<Set<string>>(new Set());
  protected isOpen(id: string): boolean { return this.openGroups().has(id); }
  protected toggleGroup(id: string): void { this.openGroups.update(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); }
  protected totalCount = computed(() => this.ps.all().length);
  protected price = signal('');
  protected sale = signal(false);
  protected inStock = signal(true);
  /** null: chưa chọn, dùng cách sắp mặc định (có từ khóa thì theo độ khớp) */
  protected picked = signal<SortKey | null>(null);
  protected sort = computed<SortKey>(() => { const s = this.picked(); return !s || (s === 'rel' && !this.q()) ? defaultSort(this.mua() ? undefined : this.q()) : s; });
  protected limit = signal(12);
  protected filtersOpen = signal(false);
  protected priceRanges = [
    { key: '0-50000', label: 'Dưới 50.000 đ' },
    { key: '50000-150000', label: '50.000 – 150.000 đ' },
    { key: '150000-1000000000', label: 'Trên 150.000 đ' }
  ];

  protected cat = computed(() => this.ps.category(this.c()));
  protected title = computed(() => this.mua() ? 'Món bạn đã mua' : this.sub() ? this.subName() : this.cat() ? this.ps.catName(this.cat()) : this.q() ? `Kết quả cho “${this.q()}”` : 'Tất cả quầy');
  protected crumb = computed(() => this.mua() ? 'Món đã mua' : this.cat() ? this.ps.catName(this.cat()) : this.q() ? 'Tìm kiếm' : 'Tất cả quầy');
  protected subName = computed(() => this.cat()?.subcategories.find(s => s.id === this.sub())?.name ?? '');
  protected desc = computed(() => this.mua() ? 'Món bạn mua nhiều lần đứng trước. Giá và tồn kho là của hôm nay.' : this.cat()?.description ?? (this.q() ? `Tìm trong ${this.ps.all().length} sản phẩm theo tên, quầy và thương hiệu.` : `${this.ps.all().length} sản phẩm tươi và khô. ${SHORT}, giao ${AREA}.`));

  private view = computed(() => viewProducts(this.ps.all(), {
    q: this.q(), category: this.cat()?.id, sub: this.sub() || undefined, price: this.price(), sale: this.sale(), inStock: this.inStock(), sort: this.sort()
  }, this.mua() ? this.bought() : undefined));
  protected results = computed<Product[]>(() => this.view().items);
  /** Đã sửa lỗi gõ hoặc dùng tên gọi khác: ghi rõ đang hiện kết quả cho từ nào */
  protected shownFor = computed(() => this.mua() ? undefined : this.view().shownFor);
  /** Câu tìm trùng tên một quầy: mời sang quầy đó để có đủ bộ lọc */
  protected aisle = computed(() => this.q() && !this.cat() && !this.mua() ? matchingAisle(this.ps.categories(), this.q()!) : null);
  /** Không ra món nào: những từ trong câu mà cửa hàng có bán */
  protected tryWords = computed(() => this.q() && !this.results().length ? knownWords(this.ps.all(), this.q()!) : []);
  protected shown = computed(() => this.results().slice(0, this.limit()));
  protected active = computed(() => {
    const f: { key: string; label: string }[] = [];
    if (this.q()) f.push({ key: 'q', label: 'Từ khóa: ' + this.q() });
    if (this.sub()) f.push({ key: 'sub', label: this.cat()?.subcategories.find(s => s.id === this.sub())?.name ?? '' });
    if (this.price()) f.push({ key: 'price', label: this.priceRanges.find(r => r.key === this.price())!.label });
    if (this.sale()) f.push({ key: 'sale', label: 'Đang giảm giá' });
    return f;
  });

  constructor() {
    // Đổi quầy (kể cả từ menu trên cùng): mở nhóm chứa quầy đó, không đóng nhóm người dùng đã mở
    effect(() => {
      const id = this.cat()?.id, g = this.groups().find(x => x.cats.some(c => c.id === id))?.id ?? (id ? '' : 'tuoi');
      if (g) untracked(() => this.openGroups.update(s => (s.has(g) ? s : new Set(s).add(g))));
    });
    // Quay lại danh sách đã xem: khôi phục số sản phẩm đã mở + bộ lọc (trình duyệt sẽ cuộn về đúng vị trí cũ).
    // Đổi quầy hoặc từ khóa thì bỏ lọc "Loại" và quay về 12 sản phẩm đầu.
    const key = () => `${this.c() ?? ''}|${this.q() ?? ''}|${this.loai() ?? ''}|${this.mua() ?? ''}`;
    let restoring = true;
    const injector = inject(Injector);
    const loadOrders = () => { if (!this.orders()) this.orders.set(injector.get(OrderService)); };
    effect(() => {
      if (!this.auth.user()) return;
      const now = !!this.mua();
      untracked(() => { if (now) loadOrders(); else setTimeout(loadOrders, 1200); });
    });
    effect(() => {
      const saved = remembered.get(key());
      untracked(() => {
        if (restoring && saved) { this.limit.set(saved.limit); this.price.set(saved.price); this.sale.set(saved.sale); this.inStock.set(saved.inStock); this.picked.set(saved.sort); }
        else this.limit.set(12);
        restoring = false;
      });
    });
    inject(DestroyRef).onDestroy(() => remembered.set(key(), { limit: this.limit(), price: this.price(), sale: this.sale(), inStock: this.inStock(), sort: this.picked() }));
    effect(() => this.titleSvc.setTitle(this.title() + ' · FreshMart'));
  }

  protected clear(key: string): void {
    if (key === 'q' || key === 'sub' || key === 'all') this.router.navigate(['/san-pham'], { queryParams: this.cat() ? { c: this.cat()!.id, ...(key === 'q' && this.sub() ? { loai: this.sub() } : {}) } : {} });
    if (key === 'price' || key === 'all') this.price.set('');
    if (key === 'sale' || key === 'all') this.sale.set(false);
  }
}
