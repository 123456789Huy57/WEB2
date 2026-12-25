import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { apiMessage } from '../core/auth.service';
import { DataService } from '../core/data.service';
import { ProductService } from '../core/product.service';
import { ToastService } from '../core/toast.service';
import { AdjustReason, Product } from '../core/models';
import { norm } from '../core/storage';
import { ImgFallbackDirective } from '../shared/img-fallback.directive';
import { WriteGuardDirective } from '../shared/write-guard.directive';
import { StockHistory } from './stock-history';

interface Gap { id: string; name: string; stock: number; ledger: number; }
interface StockCheck { products: number; matched: number; notOpened: Gap[]; mismatched: Gap[]; }

@Component({
  selector: 'fm-admin-inventory',
  imports: [ImgFallbackDirective, StockHistory, WriteGuardDirective],
  template: `
    <div class="adm-head"><div><h1 class="h2">Tồn kho</h1><p>Sắp theo số lượng còn lại. Đặt hàng tự trừ kho, hủy đơn tự cộng lại.</p></div></div>
    <dl class="stats">
      <div class="card stat"><dt>Hết hàng</dt><dd class="num">{{ out() }}</dd></div>
      <div class="card stat"><dt>Sắp hết (≤ 10)</dt><dd class="num">{{ low() }}</dd></div>
      <div class="card stat"><dt>Đủ hàng</dt><dd class="num">{{ ok() }}</dd></div>
      <div class="card stat"><dt>Tổng mặt hàng</dt><dd class="num">{{ ps.all().length }}</dd></div>
    </dl>
    @if (check(); as c) {
      <p class="inv-check" role="status">
        @if (c.mismatched.length) { <b class="low">{{ c.mismatched.length }} sản phẩm có số tồn lệch với sổ kho:</b> {{ names(c.mismatched) }}. Mở lịch sử từng món để tìm lần thay đổi chưa ghi. }
        @else if (!c.notOpened.length) { Sổ kho khớp số tồn ở cả {{ c.products }} sản phẩm. }
        @if (c.notOpened.length) { {{ c.notOpened.length }} sản phẩm có hàng từ trước khi có sổ kho nên chưa đối chiếu được. Chạy lệnh mở sổ một lần để bắt đầu đối chiếu. }
      </p>
    }
    <div class="toolbar">
      <input class="adm-input" type="search" placeholder="Tìm sản phẩm" [value]="q()" (input)="q.set($any($event.target).value)" aria-label="Tìm sản phẩm">
      <label class="check"><input type="checkbox" [checked]="onlyLow()" (change)="onlyLow.set($any($event.target).checked)"> Chỉ hiện hàng sắp hết</label>
    </div>
    <div class="card"><div class="tbl-wrap" tabindex="0"><table class="tbl">
      <thead><tr><th><span class="sr">Ảnh</span></th><th>Sản phẩm</th><th>Quầy</th><th class="r">Còn</th><th>Nhập thêm</th><th>Đặt lại số tồn</th><th><span class="sr">Lịch sử</span></th></tr></thead>
      <tbody>
        @for (p of list(); track p.id) {
          <tr>
            <td><div class="thumb"><img [fmImg]="p.name" [src]="ps.img(p)" alt=""></div></td>
            <td class="nm">{{ ps.shortName(p) }}</td>
            <td>{{ ps.catName(p.category) }}</td>
            <td class="r num" [class.low]="p.stock <= 10">{{ ps.qty(p.stock) }} {{ ps.unit(p) }}</td>
            <td style="white-space:nowrap">
              @for (n of [10, 50]; track n) { <button class="btn btn-stone btn-sm" type="button" style="margin-right:6px" fmWrite (click)="add(p, n)">+{{ n }}</button> }
            </td>
            <td>
              <form style="display:flex;gap:6px" (submit)="$event.preventDefault(); setTo(p, $any(inp).value)">
                <input #inp class="adm-input" type="number" min="0" step="0.5" style="width:96px;height:38px" [value]="p.stock" [attr.aria-label]="'Số tồn mới của ' + ps.shortName(p)">
                <button fmWrite class="btn btn-forest btn-sm" type="submit">Lưu</button>
              </form>
            </td>
            <td style="white-space:nowrap"><button class="link-btn" type="button" [attr.aria-label]="'Lịch sử kho của ' + ps.shortName(p)" (click)="log.open(p, notOpened(p.id))">Lịch sử</button></td>
          </tr>
        } @empty { <tr><td colspan="7" class="empty-row">Không có sản phẩm nào khớp.</td></tr> }
      </tbody>
    </table></div></div>
    @if (found().length > shown) { <p class="muted" style="margin-top:12px">Đang hiện {{ shown }} trên {{ found().length }} sản phẩm còn ít nhất. Gõ tên để tìm món khác.</p> }
    <fm-stock-history #log (changed)="loadCheck()" />
  `,
  styles: ['.inv-check { margin: 20px 0; max-width: 75ch; }']
})
export class AdminInventory {
  protected ps = inject(ProductService);
  private data = inject(DataService);
  private toast = inject(ToastService);
  protected q = signal('');
  protected onlyLow = signal(false);
  protected out = computed(() => this.ps.all().filter(p => p.stock <= 0).length);
  protected low = computed(() => this.ps.all().filter(p => p.stock > 0 && p.stock <= 10).length);
  protected ok = computed(() => this.ps.all().filter(p => p.stock > 10).length);
  protected readonly shown = 60;
  protected list = computed(() => this.found().slice(0, this.shown));
  protected found = computed(() => {
    const k = norm(this.q());
    return this.ps.all().filter(p => (!k || norm(p.name).includes(k)) && (!this.onlyLow() || p.stock <= 10)).sort((a, b) => a.stock - b.stock);
  });
  protected check = signal<StockCheck | null>(null);
  private http = inject(HttpClient);
  constructor() { void this.loadCheck(); }
  /** So tồn với sổ là phần thêm; không tải được thì trang vẫn dùng bình thường */
  protected async loadCheck(): Promise<void> {
    try { this.check.set(await firstValueFrom(this.http.get<StockCheck>('/api/admin/inventory/check'))); } catch { this.check.set(null); }
  }
  protected notOpened(id: string): boolean { return !!this.check()?.notOpened.some(p => p.id === id); }
  protected names(list: Gap[]): string { return list.slice(0, 3).map(p => p.name).join(', ') + (list.length > 3 ? ` và ${list.length - 3} món khác` : ''); }
  protected async add(p: Product, n: number): Promise<void> { await this.adjust(p, n, 'nhap_hang'); }
  /** "Đặt lại số tồn": quy về một lần tăng/giảm so với số đang thấy (server không cho đặt số tuyệt đối). */
  protected async setTo(p: Product, v: string): Promise<void> {
    const target = Number(v);
    if (!Number.isFinite(target) || target < 0) { this.toast.show('Số tồn không hợp lệ'); return; }
    const delta = Math.round((target - p.stock) * 1000) / 1000;
    if (delta) await this.adjust(p, delta, 'kiem_ke');
  }
  private async adjust(p: Product, delta: number, reason: AdjustReason): Promise<void> {
    try { const stock = await this.data.adjustStock(p.id, delta, '', reason); this.toast.show(`${this.ps.shortName(p)}: còn ${this.ps.qty(stock)} ${this.ps.unit(p)}`); }
    catch (error) { this.toast.show(apiMessage(error)); }
  }
}
