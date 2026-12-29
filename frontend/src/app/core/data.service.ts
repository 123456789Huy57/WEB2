import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, forkJoin, of } from 'rxjs';
import { AdjustReason, Category, Ingredient, IngredientProductMap, Product, Recipe, Store, User, Voucher } from './models';
import { store } from './storage';
import { cdnImage } from './cdn-image';

/** Server miễn phí ngủ khi không có khách, lần gọi đầu có thể mất gần một phút: chờ rồi gọi lại thay vì báo lỗi ngay.
 *  Chỉ thử lại khi mất kết nối, 429 hoặc 502–504 (cổng chưa nối được tới server). Lỗi 500 là lỗi thật nên báo luôn. */
const RETRY_DELAYS = [2000, 4000, 6000, 8000, 10000, 12000, 15000, 15000];
const isWaking = (e: unknown) => e instanceof HttpErrorResponse && [0, 429, 502, 503, 504].includes(e.status);
export async function untilAwake<T>(run: () => Promise<T>, onWait: () => void = () => {}): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await run(); } catch (e) {
      if (i >= RETRY_DELAYS.length || !isWaking(e)) throw e;
      onWait();
      await new Promise(r => setTimeout(r, RETRY_DELAYS[i]));
    }
  }
}

type Page<T> = { items: T[]; page: number; pageSize: number; total: number };
@Injectable({ providedIn: 'root' })
export class DataService {
  private http = inject(HttpClient);
  readonly products = signal<Product[]>([]);
  readonly categories = signal<Category[]>([]);
  readonly vouchers = signal<Voucher[]>([]);
  readonly recipes = signal<Recipe[]>([]);
  readonly ingredients = signal<Ingredient[]>([]);
  readonly ingredientMap = signal<IngredientProductMap>({});
  readonly stores = signal<Store[]>([]);
  readonly users = signal<User[]>([]);
  readonly error = signal('');
  /** Lần tải gần nhất đã xong và không lỗi. Danh sách trống chỉ có nghĩa là "không có" khi cờ này bật. */
  readonly loaded = signal(false);
  /** Đang chờ server thức dậy: hiện thông báo phía trên trang, không thay nội dung trang */
  readonly waking = signal(false);

  /** Dữ liệu Meal Planner và cửa hàng (~45 KB): trang nào cần thì gọi ngay (MealPlannerService, trang cửa hàng);
   *  các trang khác nạp nền lúc rảnh, sau khi catalog đã về, để không tranh băng thông với danh sách sản phẩm. Chỉ tải một lần. */
  private extras: Promise<void> | null = null;
  loadExtras(force = false): Promise<void> {
    if (this.extras && !force) return this.extras;
    this.extras = untilAwake(() => firstValueFrom(forkJoin({
      recipes: this.http.get<Recipe[]>('/api/recipes'),
      ingredients: this.http.get<Ingredient[]>('/api/ingredients'),
      map: this.http.get<IngredientProductMap>('/api/ingredient-products'),
      stores: this.http.get<Store[]>('/api/stores'),
    }))).then(d => {
      this.recipes.set(d.recipes.filter(r => r.isActive !== false).map(r => ({ ...r, imageUrl: cdnImage(r.imageUrl, 600) })));
      this.ingredients.set(d.ingredients.filter(i => i.isActive !== false).map(i => ({ ...i, imageUrl: cdnImage(i.imageUrl, 300) })));
      this.ingredientMap.set(d.map); this.stores.set(d.stores);
    }).catch(() => { this.extras = null; });
    return this.extras;
  }

  /** Lần tải catalog gần nhất; route cần dữ liệu chờ promise này (dataGuard), trang chủ thì không. */
  private current: Promise<void> = Promise.resolve();
  ready(): Promise<void> { return this.current; }

  /** Dữ liệu cần để vẽ trang: sản phẩm, danh mục, voucher (admin thêm khách hàng). */
  load(admin = false): Promise<void> {
    this.current = this.fetchCatalog(admin);
    return this.current;
  }
  /** Vào trang bằng tài khoản admin thì bản công khai và bản đầy đủ tải gần như cùng lúc: bản gọi trước mà về sau thì bỏ */
  private turn = 0;
  private applied = 0;
  private async fetchCatalog(admin: boolean): Promise<void> {
    const turn = ++this.turn;
    this.error.set('');
    this.loaded.set(false);
    this.users.set([]);
    const slow = setTimeout(() => this.waking.set(true), 4000); // server treo chứ chưa báo lỗi
    try {
      const d = await untilAwake(() => firstValueFrom(forkJoin({
        products: this.http.get<Product[]>(admin ? '/api/admin/products' : '/api/products'),
        categories: this.http.get<Category[]>(admin ? '/api/admin/categories' : '/api/categories'),
        vouchers: this.http.get<Voucher[]>(admin ? '/api/admin/vouchers' : '/api/vouchers'),
        users: admin ? this.http.get<Page<User>>('/api/admin/users?pageSize=100') : of(null)
      })), () => this.waking.set(true));
      if (turn < this.applied) return;
      this.applied = turn;
      this.products.set(d.products);
      this.categories.set(d.categories);
      this.vouchers.set(d.vouchers);
      this.loaded.set(true);
      if (d.users) {
        const users = [...d.users.items];
        for (let page = 2; users.length < d.users.total; page++) {
          const result = await firstValueFrom(this.http.get<Page<User>>(`/api/admin/users?pageSize=100&page=${page}`));
          if (!result.items.length) break;
          users.push(...result.items);
        }
        this.users.set(users);
      }
      store.remove('db.products');
      const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 300));
      idle(() => void this.loadExtras(), { timeout: 3000 });
    } catch (error) {
      if (turn < this.applied) return;
      this.applied = turn;
      this.products.set([]); this.categories.set([]); this.users.set([]);
      this.error.set('Chưa tải được sản phẩm. Bạn tải lại trang sau ít phút nhé.');
    } finally { clearTimeout(slow); if (turn === this.turn) this.waking.set(false); }
  }
  async saveProduct(p: Product): Promise<void> {
    const fields: (keyof Product)[] = ['name', 'slug', 'brand', 'category', 'subcategory', 'description', 'price', 'sale_price', 'unit', 'image_url', 'gallery', 'origin', 'badges', 'nutrition', 'netWeightGram', 'unitWeightGram', 'sellUnit', 'tags', 'active'];
    const payload: Record<string, unknown> = Object.fromEntries(fields.filter(key => p[key] !== undefined).map(key => [key, p[key]]));
    for (const key of ['netWeightGram', 'unitWeightGram'] as const) if (Object.hasOwn(p, key) && p[key] === undefined) payload[key] = null;
    const exists = this.products().some(item => item.id === p.id);
    const saved = await firstValueFrom(exists ? this.http.patch<Product>(`/api/admin/products/${p.id}`, payload) : this.http.post<Product>('/api/admin/products', payload));
    this.products.update(items => exists ? items.map(item => item.id === saved.id ? saved : item) : [saved, ...items]);
  }
  async getUser(id: string): Promise<User> {
    return firstValueFrom(this.http.get<User>(`/api/admin/users/${id}`));
  }
  async saveCategory(id: string | null, payload: Partial<Category>): Promise<void> {
    await firstValueFrom(id ? this.http.patch<Category>(`/api/admin/categories/${id}`, payload) : this.http.post<Category>('/api/admin/categories', payload));
    await this.load(true);
  }
  async uploadImage(file: File): Promise<string> {
    const body = new FormData(); body.append('image', file);
    return (await firstValueFrom(this.http.post<{ imageUrl: string }>('/api/admin/uploads', body))).imageUrl;
  }
  async setUserActive(id: string, isActive: boolean): Promise<void> {
    const user = await firstValueFrom(this.http.patch<User>(`/api/admin/users/${id}/status`, { isActive }));
    this.users.update(items => items.map(item => item.id === id ? user : item));
  }
  /** Điều chỉnh tồn kho qua API kho (tăng/giảm, không đặt số tuyệt đối). Idempotency-Key chống bấm hai lần. */
  async adjustStock(id: string, delta: number, reason = '', reasonCode?: AdjustReason): Promise<number> {
    const r = await firstValueFrom(this.http.post<{ productId: string; stock: number }>(`/api/admin/inventory/${id}/adjustments`, { quantityDelta: delta, reason, ...(reasonCode ? { reasonCode } : {}) }, { headers: { 'Idempotency-Key': crypto.randomUUID() } }));
    this.products.update(items => items.map(p => p.id === id ? { ...p, stock: r.stock } : p));
    return r.stock;
  }
  /** Tạo hoặc sửa voucher (admin). id có nghĩa là sửa. */
  async saveVoucher(v: Partial<Voucher>, id?: string): Promise<Voucher> {
    const { remaining, usedCount, saved, usedByMe, id: _id, ...body } = v;
    if (id) delete body.code;
    const r = await firstValueFrom(id ? this.http.patch<Voucher>(`/api/admin/vouchers/${id}`, body) : this.http.post<Voucher>('/api/admin/vouchers', body));
    this.vouchers.update(items => items.some(x => x.id === r.id) ? items.map(x => x.id === r.id ? r : x) : [r, ...items]);
    return r;
  }
  resetEdits(): void {
    ['db.vouchers', 'orders', 'cart', 'compare', 'voucher', 'savedVouchers'].forEach(key => store.remove(key));
    location.reload();
  }
}
