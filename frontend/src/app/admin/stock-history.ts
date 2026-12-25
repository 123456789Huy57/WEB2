import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, ElementRef, computed, inject, output, signal, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { apiMessage } from '../core/auth.service';
import { DataService } from '../core/data.service';
import { AdjustReason, Product } from '../core/models';
import { ProductService } from '../core/product.service';
import { ToastService } from '../core/toast.service';
import { WriteGuardDirective } from '../shared/write-guard.directive';

interface Movement { id: string; type: 'order' | 'cancel' | 'adjustment' | 'opening'; reasonCode: AdjustReason | null; reason: string; quantityDelta: number; stockAfter: number; orderCode: string | null; actor: string; createdAt: string; }
interface MovementPage { items: Movement[]; total: number; page: number; pageSize: number; ledger: number; product: { stock: number }; }

const REASON: Record<AdjustReason, string> = { nhap_hang: 'Nhập hàng', hong: 'Hàng hỏng', mat: 'Mất, thiếu', kiem_ke: 'Kiểm kê', khac: 'Lý do khác' };

/** Lịch sử kho của một sản phẩm: bán, trả lại, nhập, hỏng; kèm ô ghi một lần nhập hoặc hao hụt. */
@Component({
  selector: 'fm-stock-history',
  imports: [DatePipe, WriteGuardDirective],
  template: `
    <dialog class="adm-dlg sh" #dlg aria-labelledby="sh-title" (close)="product.set(null)">
      @if (product(); as p) {
        <div class="sh-head">
          <div><h2 class="h3" id="sh-title">Lịch sử kho</h2><p>{{ ps.shortName(p) }}</p></div>
          <button class="btn btn-stone btn-sm" type="button" (click)="dlg.close()">Đóng</button>
        </div>
        @if (data(); as d) {
          <p class="sh-sum">Còn <b class="num">{{ ps.qty(d.product.stock) }} {{ ps.unit(p) }}</b>.
            @if (gap() === 0) { Tổng các dòng dưới đây khớp với số tồn. }
            @else if (notOpened()) { Các dòng dưới đây chưa gồm {{ ps.qty(gap()) }} {{ ps.unit(p) }} có từ trước khi bắt đầu ghi sổ. }
            @else { Tổng sổ là {{ ps.qty(d.ledger) }}, chênh {{ signed(gap()) }} so với số tồn. }</p>
        }
        <form class="sh-form" (submit)="$event.preventDefault(); save()" novalidate>
          <div class="field"><label for="sh-why">Ghi một thay đổi</label>
            <select id="sh-why" (change)="why.set($any($event.target).value)">@for (r of reasons; track r.value) { <option [value]="r.value" [selected]="why() === r.value">{{ r.label }}</option> }</select></div>
          <div class="field"><label for="sh-n">{{ why() === 'nhap_hang' ? 'Số nhập' : 'Số trừ đi' }} ({{ ps.unit(p) }})</label>
            <input id="sh-n" type="number" inputmode="decimal" [attr.min]="step()" [attr.step]="step()" [value]="amount()" (input)="amount.set($any($event.target).value)" [attr.aria-invalid]="tried() && !valid()" [attr.aria-describedby]="tried() && !valid() ? 'sh-err' : null"></div>
          <div class="field sh-note"><label for="sh-note">Ghi chú</label><input id="sh-note" maxlength="200" [value]="note()" (input)="note.set($any($event.target).value)"></div>
          <button class="btn btn-forest" type="submit" fmWrite [disabled]="busy()">{{ busy() ? 'Đang ghi…' : 'Ghi vào sổ' }}</button>
          @if (tried() && !valid()) { <p class="err small" id="sh-err" role="alert">Nhập số lớn hơn 0{{ step() < 1 ? ', theo bước 0,5' : ', không lẻ' }}{{ why() === 'nhap_hang' ? '' : ' và không quá số còn trong kho' }}.</p> }
        </form>
        @if (error()) { <p class="err" role="alert">{{ error() }}</p> }
        @if (data(); as d) {
          <div class="tbl-wrap" tabindex="0" role="region" aria-label="Các lần thay đổi kho"><table class="tbl">
            <thead><tr><th>Lúc</th><th>Việc</th><th class="r">Thay đổi</th><th class="r">Còn lại</th><th>Người làm</th></tr></thead>
            <tbody>
              @for (m of d.items; track m.id) {
                <tr><td class="num nowrap">{{ m.createdAt | date: 'dd/MM/yyyy HH:mm' }}</td>
                  <td>{{ label(m) }}@if (noteOf(m); as n) { <br><span class="small muted">{{ n }}</span> }</td>
                  <td class="r num nowrap" [class.low]="m.quantityDelta < 0">{{ signed(m.quantityDelta) }}</td><td class="r num">{{ ps.qty(m.stockAfter) }}</td><td>{{ m.actor }}</td></tr>
              } @empty { <tr><td colspan="5" class="empty-row">Chưa có lần thay đổi nào được ghi.</td></tr> }
            </tbody>
          </table></div>
          @if (d.items.length < d.total) { <button class="btn btn-stone" type="button" [disabled]="loading()" (click)="load(d.page + 1)">Xem thêm ({{ d.total - d.items.length }} dòng cũ hơn)</button> }
        } @else if (!error()) { <p class="muted" role="status">Đang tải lịch sử…</p> }
      }
    </dialog>
  `,
  styles: [`
    .sh { width: min(820px, calc(100% - 32px)); padding: 28px; }
    .sh-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .sh-head p { margin-top: 4px; color: var(--muted); }
    .sh-sum { margin: 16px 0; }
    .adm-dlg .sh-form { display: grid; grid-template-columns: 1fr 1fr 1.4fr auto; align-items: end; gap: 12px; padding: 16px; margin-bottom: 16px; background: var(--stone); border-radius: var(--r); }
    .sh-form .field { min-width: 0; margin: 0; }
    .sh-form .btn { height: 44px; min-height: 44px; }
    .sh-form .err { grid-column: 1 / -1; margin: 0; }
    .err { color: var(--sale); }
    .nowrap { white-space: nowrap; }
    [aria-invalid='true'] { border-color: var(--sale); }
    @media (max-width: 720px) { .sh { padding: 20px 16px; } .adm-dlg .sh-form { grid-template-columns: 1fr 1fr; } .sh-note, .sh-form .btn { grid-column: 1 / -1; }
      /* Màn hẹp: mỗi lần thay đổi thành hai dòng, không phải kéo ngang */
      .sh thead { display: none; } .sh table, .sh tbody { display: block; }
      .sh tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; padding: 12px 0; border-bottom: 1px solid var(--stone); }
      .sh .tbl td { padding: 0; border: 0; } .sh td:nth-child(2) { order: 1; } .sh td:nth-child(3) { order: 2; } .sh td:nth-child(1) { order: 3; }
      .sh td:nth-child(4) { order: 4; } .sh td:nth-child(4)::before { content: 'Còn '; } .sh td:nth-child(5) { order: 5; }
      .sh td:nth-child(n+4), .sh td:nth-child(1):not([colspan]) { color: var(--muted); font-size: 15px; } .sh td[colspan] { grid-column: 1 / -1; padding: 16px 0; } }
  `]
})
export class StockHistory {
  /** Vừa ghi xong một thay đổi */
  readonly changed = output<void>();
  protected ps = inject(ProductService);
  private http = inject(HttpClient);
  private store = inject(DataService);
  private toast = inject(ToastService);
  private dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');
  protected product = signal<Product | null>(null);
  protected data = signal<MovementPage | null>(null);
  protected notOpened = signal(false);
  protected error = signal('');
  protected loading = signal(false);
  protected busy = signal(false);
  protected tried = signal(false);
  protected why = signal<AdjustReason>('nhap_hang');
  protected amount = signal('');
  protected note = signal('');
  protected reasons = (['nhap_hang', 'hong', 'mat'] as const).map(value => ({ value, label: REASON[value] }));
  protected step = computed(() => this.product()?.unit.toLowerCase() === 'kg' ? 0.5 : 1);
  protected gap = computed(() => { const d = this.data(); return d ? Math.round((d.product.stock - d.ledger) * 1000) / 1000 : 0; });
  protected valid = computed(() => {
    const n = Number(this.amount());
    return n > 0 && Number.isInteger(+(n / this.step()).toFixed(6)) && (this.why() === 'nhap_hang' || n <= (this.data()?.product.stock ?? 0));
  });

  /** `notOpened`: hàng có trước khi có sổ kho và chưa chạy lệnh mở sổ */
  open(p: Product, notOpened = false): void {
    this.notOpened.set(notOpened); this.product.set(p); this.data.set(null); this.reset();
    this.dlg().nativeElement.showModal();
    void this.load(1);
  }
  protected async load(page: number): Promise<void> {
    const id = this.product()?.id;
    if (!id) return;
    this.loading.set(true); this.error.set('');
    try {
      const next = await firstValueFrom(this.http.get<MovementPage>(`/api/admin/inventory/${id}/movements`, { params: { page, pageSize: 20 } }));
      if (this.product()?.id !== id) return; // đã mở sản phẩm khác trong lúc chờ
      const seen = new Set(next.items.map(m => m.id));
      this.data.set(page === 1 ? next : { ...next, items: [...(this.data()?.items ?? []).filter(m => !seen.has(m.id)), ...next.items] });
    } catch (error) { if (this.product()?.id === id) this.error.set(apiMessage(error)); }
    finally { this.loading.set(false); }
  }
  protected async save(): Promise<void> {
    const p = this.product();
    this.tried.set(true);
    if (!p || this.busy()) return;
    if (!this.valid()) { this.dlg().nativeElement.querySelector<HTMLElement>('#sh-n')?.focus(); return; }
    this.busy.set(true);
    try {
      const n = Number(this.amount()), stock = await this.store.adjustStock(p.id, this.why() === 'nhap_hang' ? n : -n, this.note().trim(), this.why());
      this.toast.show(`${this.ps.shortName(p)}: còn ${this.ps.qty(stock)} ${this.ps.unit(p)}`);
      this.reset(); this.changed.emit();
      await this.load(1);
    } catch (error) { this.toast.show(apiMessage(error)); }
    finally { this.busy.set(false); }
  }
  private reset(): void { this.tried.set(false); this.amount.set(''); this.note.set(''); this.why.set('nhap_hang'); this.error.set(''); }
  protected signed(n: number): string { return `${n > 0 ? '+' : '−'}${this.ps.qty(Math.abs(n))}`; }
  protected label(m: Movement): string {
    if (m.type === 'order') return `Bán, đơn ${m.orderCode ?? 'không rõ'}`;
    if (m.type === 'cancel') return `Trả lại kho, đơn ${m.orderCode ?? 'không rõ'}`;
    if (m.type === 'opening') return m.reason;
    return m.reasonCode ? REASON[m.reasonCode] : m.reason || 'Chỉnh tay';
  }
  protected noteOf(m: Movement): string { return m.type === 'adjustment' && m.reasonCode ? m.reason : ''; }
}
