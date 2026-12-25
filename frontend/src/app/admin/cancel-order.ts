import { Component, ElementRef, computed, inject, output, signal, viewChild } from '@angular/core';
import { apiMessage } from '../core/auth.service';
import { CancelReason, Order } from '../core/models';
import { CANCEL_REASON, OrderService } from '../core/order.service';
import { ProductService } from '../core/product.service';
import { ToastService } from '../core/toast.service';

/** Hộp hủy đơn của admin. Đơn đang giao thì là "Giao không được": bắt buộc nhập số hàng trả kho cho từng món,
 *  vì đồ tươi mang về có thể không bán lại được. Ô để trống lúc đầu để người bấm tự quyết, không đoán hộ. */
@Component({
  selector: 'fm-cancel-order',
  template: `
    <dialog class="adm-dlg" #dlg aria-labelledby="co-title" (close)="order.set(null)">
      @if (order(); as o) {
        <form (submit)="$event.preventDefault(); submit()" novalidate>
          <div>
            <h2 class="h3" id="co-title">{{ shipping() ? 'Giao không được' : 'Hủy đơn' }}</h2>
            <p class="muted">{{ o.orderCode }}, {{ o.customer.name }}. {{ shipping() ? 'Đơn không tính doanh thu.' : 'Hàng được trả đủ về kho.' }} {{ o.paymentStatus === 'paid' ? 'Tiền khách đã trả sẽ vào danh sách Cần hoàn tiền.' : '' }}</p>
          </div>
          <div class="field">
            <label for="co-reason">Lý do</label>
            <select id="co-reason" #reasonEl (change)="reason.set($any($event.target).value)" [attr.aria-invalid]="tried() && !reason()" [attr.aria-describedby]="tried() && !reason() ? 'co-reason-err' : null">
              <option value="">Chọn lý do</option>
              @for (r of reasons; track r.value) { <option [value]="r.value">{{ r.label }}</option> }
            </select>
            @if (tried() && !reason()) { <span class="err" id="co-reason-err">Chọn một lý do</span> }
          </div>
          @if (shipping()) {
            <fieldset class="co-back">
              <legend>Hàng trả lại kho</legend>
              <p class="small muted"><span>Nhập 0 nếu món đó không bán lại được.</span> <button class="link-btn" type="button" (click)="fill(true)">Trả đủ tất cả</button> <button class="link-btn" type="button" (click)="fill(false)">Không trả món nào</button></p>
              @for (i of o.items; track i.productId) {
                <div class="co-row">
                  <label [attr.for]="'co-' + i.productId">{{ i.productNameSnapshot }}</label>
                  <span><input class="adm-input num" type="number" inputmode="decimal" min="0" [id]="'co-' + i.productId" [attr.max]="i.quantity" [attr.step]="step(i.unitSnapshot)" [value]="back()[i.productId] ?? ''" (input)="set(i.productId, $any($event.target).value)" [attr.aria-invalid]="tried() && !valid(i)"> / {{ ps.qty(i.quantity) }} {{ i.unitSnapshot.toLowerCase() }}</span>
                </div>
              }
              @if (tried() && !allValid()) { <span class="err small" role="alert">Nhập số trả kho cho mọi món, không quá số đã bán{{ hasKg() ? ', hàng cân theo bước 0,5 kg' : '' }}.</span> }
            </fieldset>
          }
          <div class="field"><label for="co-note">Ghi chú nội bộ <span class="muted">(không bắt buộc, khách không thấy)</span></label><textarea id="co-note" maxlength="300" (input)="note.set($any($event.target).value)"></textarea></div>
          <div class="acts"><button class="btn btn-stone" type="button" (click)="dlg.close()">Quay lại</button><button class="btn btn-danger" type="submit" [disabled]="busy()">{{ busy() ? 'Đang ghi…' : shipping() ? 'Xác nhận' : 'Hủy đơn' }}</button></div>
        </form>
      }
    </dialog>
  `,
  styles: [`
    .co-back { border: 0; margin: 0; padding: 0; min-width: 0; }
    .co-back legend { padding: 0; font-size: 15px; font-weight: 500; }
    .co-back p { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 4px 0 10px; }
    .co-row { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 8px 0; border-top: 1px solid var(--stone); }
    .co-row span { white-space: nowrap; }
    .co-row input { width: 84px; height: 44px; }
    .err { color: var(--sale); }
    [aria-invalid='true'] { border-color: var(--sale); }
  `]
})
export class CancelOrder {
  /** Đơn đã hủy xong, bản mới từ server */
  readonly done = output<Order>();
  protected ps = inject(ProductService);
  private orders = inject(OrderService);
  private toast = inject(ToastService);
  private dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');
  protected order = signal<Order | null>(null);
  protected shipping = computed(() => this.order()?.status === 'shipping');
  protected reasons = (Object.entries(CANCEL_REASON) as [CancelReason, string][]).filter(([k]) => k !== 'qua_han').map(([value, label]) => ({ value, label }));
  protected reason = signal<CancelReason | ''>('');
  protected note = signal('');
  protected back = signal<Record<string, number | undefined>>({});
  protected tried = signal(false);
  protected busy = signal(false);
  protected allValid = computed(() => !this.shipping() || !!this.order()?.items.every(i => this.valid(i)));
  protected hasKg = computed(() => !!this.order()?.items.some(i => this.step(i.unitSnapshot) < 1));

  open(o: Order): void {
    this.order.set(o); this.reason.set(''); this.note.set(''); this.back.set({}); this.tried.set(false);
    this.dlg().nativeElement.showModal();
  }
  protected step(unit: string): number { return unit.toLowerCase() === 'kg' ? 0.5 : 1; }
  protected valid(i: Order['items'][number]): boolean {
    const n = this.back()[i.productId], step = this.step(i.unitSnapshot);
    return n !== undefined && n >= 0 && n <= i.quantity && Number.isInteger(+(n / step).toFixed(6));
  }
  protected set(id: string, v: string): void { this.back.update(b => ({ ...b, [id]: v.trim() === '' ? undefined : Number(v) })); }
  protected fill(all: boolean): void { this.back.set(Object.fromEntries((this.order()?.items ?? []).map(i => [i.productId, all ? i.quantity : 0]))); }
  protected async submit(): Promise<void> {
    const o = this.order(), reason = this.reason();
    this.tried.set(true);
    if (!o || this.busy()) return;
    if (!reason || !this.allValid()) { setTimeout(() => this.dlg().nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); return; }
    this.busy.set(true);
    try {
      const saved = await this.orders.setStatus(o, 'cancelled', {
        reason, ...(this.note().trim() ? { note: this.note().trim() } : {}),
        ...(this.shipping() ? { restock: o.items.map(i => ({ productId: i.productId, quantity: this.back()[i.productId]! })) } : {})
      });
      this.dlg().nativeElement.close();
      this.toast.show(saved.notRestocked?.length
        ? `Đã hủy ${o.orderCode}. Chưa cộng lại kho: ${saved.notRestocked.map(x => x.name).join(', ')}. Chỉnh tay ở trang Tồn kho.`
        : `Đã hủy đơn ${o.orderCode}`);
      this.done.emit(saved);
    } catch (error) { this.toast.show(apiMessage(error)); }
    finally { this.busy.set(false); }
  }
}
