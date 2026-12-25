import { Component, OnInit, inject, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { apiMessage } from '../core/auth.service';
import { ConfirmService } from '../core/confirm.service';
import { OrderStatus } from '../core/models';
import { ToastService } from '../core/toast.service';
import { VndPipe } from '../shared/vnd.pipe';
import { WriteGuardDirective } from '../shared/write-guard.directive';

interface RefundPayment { id: string; orderCode: string; txnRef: string; transactionNo?: string; amount: number; paidAt?: string; createdAt: string; responseCode?: string; orderStatus?: OrderStatus; }
interface Transfer { id: string; amount: number; hint: string; transactionNo?: string; createdAt: string; }
const MATCHED: Record<string, string> = {
  PAID: 'đơn đã đủ tiền', UNDERPAID: 'đã cộng vào đơn, đơn còn thiếu tiền', ALREADY_PAID: 'trùng với khoản đã xác nhận tay',
  REFUND_REQUIRED: 'đơn không còn chờ tiền, khoản này chuyển sang Cần hoàn tiền'
};

/** Hai danh sách tiền cần người xử lý ở trang Đơn hàng: khoản cần hoàn cho khách, và tiền vào chưa khớp đơn nào */
@Component({
  selector: 'fm-order-money',
  imports: [DatePipe, VndPipe, WriteGuardDirective],
  template: `
    @if (refunds().length) {
      <section class="card money" aria-labelledby="h-refund">
        <h2 class="h4" id="h-refund">Cần hoàn tiền <span class="num">({{ refunds().length }})</span></h2>
        <p class="small muted">Hoàn tiền qua ngân hàng hoặc cổng VNPay rồi bấm xác nhận.</p>
        <ul>
          @for (p of refunds(); track p.id) {
            <li>
              <div><b class="num">{{ p.orderCode }}</b><span class="small muted">{{ why(p) }}</span><span class="small muted num">{{ p.transactionNo || p.txnRef }} · {{ p.paidAt || p.createdAt | date: 'dd/MM/yyyy HH:mm' }}</span></div>
              <b class="num amt">{{ p.amount | vnd }}</b>
              <button class="btn btn-forest btn-sm" type="button" [disabled]="busy() === p.id" fmWrite (click)="refund(p)">Đã hoàn tiền<span class="sr"> đơn {{ p.orderCode }}</span></button>
            </li>
          }
        </ul>
      </section>
    }
    @if (transfers().length) {
      <section class="card money" aria-labelledby="h-unmatched">
        <h2 class="h4" id="h-unmatched">Tiền chưa khớp đơn <span class="num">({{ transfers().length }})</span></h2>
        <p class="small muted">Khách ghi thiếu hoặc sai mã đơn. Đối chiếu với sao kê ngân hàng rồi gán vào đúng đơn.</p>
        <ul>
          @for (t of transfers(); track t.id) {
            <li>
              <div><b>{{ t.hint }}</b><span class="small muted num">{{ t.transactionNo || t.id }} · {{ t.createdAt | date: 'dd/MM/yyyy HH:mm' }}</span></div>
              <b class="num amt">{{ t.amount | vnd }}</b>
              @if (skipping() === t.id) {
                <form (submit)="$event.preventDefault(); ignore(t, $any(why).value)">
                  <input #why class="adm-input" placeholder="Lý do bỏ qua" minlength="3" maxlength="200" required [attr.aria-label]="'Lý do bỏ qua khoản ' + t.hint">
                  <button class="btn btn-stone btn-sm" fmWrite type="submit" [disabled]="busy() === t.id">Bỏ qua</button>
                  <button class="link-btn" type="button" (click)="skipping.set('')">Quay lại</button>
                </form>
              } @else {
                <form (submit)="$event.preventDefault(); match(t, $any(code).value)">
                  <input #code class="adm-input num" placeholder="Mã đơn FM-…" required [attr.aria-label]="'Mã đơn cho khoản ' + t.hint">
                  <button class="btn btn-forest btn-sm" fmWrite type="submit" [disabled]="busy() === t.id">Gán vào đơn</button>
                  <button class="link-btn" type="button" fmWrite (click)="skipping.set(t.id)">Bỏ qua</button>
                </form>
              }
            </li>
          }
        </ul>
      </section>
    }
  `,
  styles: [`
    .money { margin-bottom: 16px; padding: 16px 20px; }
    h2 { margin: 0 0 4px; font-size: 20px; font-weight: 600; }
    ul { list-style: none; margin: 8px 0 0; padding: 0; }
    li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 8px 20px; align-items: center; padding: 12px 0; border-top: 1px solid var(--stone); }
    li > div { display: grid; gap: 2px; min-width: 0; overflow-wrap: anywhere; }
    .amt { white-space: nowrap; }
    form { display: flex; gap: 8px; align-items: center; }
    form .adm-input { width: 250px; }
    @media (max-width: 860px) { li { grid-template-columns: minmax(0, 1fr) auto; } li > form, li > .btn { grid-column: 1 / -1; } form { flex-wrap: wrap; } form .adm-input { flex: 1 1 100%; width: auto; height: 44px; } }
  `]
})
export class OrderMoney implements OnInit {
  /** Vừa đổi tiền của một đơn: trang Đơn hàng tải lại danh sách */
  readonly changed = output<void>();
  private http = inject(HttpClient);
  private toast = inject(ToastService);
  private cf = inject(ConfirmService);
  protected refunds = signal<RefundPayment[]>([]);
  protected transfers = signal<Transfer[]>([]);
  protected busy = signal('');
  protected skipping = signal('');

  ngOnInit(): void { void this.load(); }
  async load(): Promise<void> {
    // Hai danh sách độc lập: một bên lỗi thì bên kia vẫn hiện, và trang đơn vẫn dùng được.
    const get = <T>(url: string) => firstValueFrom(this.http.get<{ items: T[] }>(url)).then(r => r.items).catch(() => [] as T[]);
    const [refunds, transfers] = await Promise.all([get<RefundPayment>('/api/admin/payments/refunds'), get<Transfer>('/api/admin/payments/unmatched')]);
    this.refunds.set(refunds); this.transfers.set(transfers);
  }
  protected why(p: RefundPayment): string {
    if (p.responseCode === 'OVERPAID') return 'Khách chuyển thừa';
    if (p.responseCode === 'MANUAL_MISMATCH') return 'Lệch với số đã xác nhận tay, xem lại sao kê trước khi hoàn';
    return p.orderStatus === 'cancelled' ? 'Đơn đã hủy' : 'Đơn đã đủ tiền từ trước hoặc không nhận chuyển khoản thiếu';
  }
  protected async refund(p: RefundPayment): Promise<void> {
    if (!(await this.cf.ask('Xác nhận đã hoàn tiền?', `Chỉ xác nhận sau khi đã hoàn ${p.amount.toLocaleString('vi-VN')} đ cho đơn ${p.orderCode}.`, 'Đã hoàn tiền'))) return;
    await this.run(p.id, () => this.http.post(`/api/admin/payments/${p.id}/refund`, {}), () => `Đơn ${p.orderCode}: đã ghi nhận hoàn tiền`);
  }
  protected match(t: Transfer, code: string): Promise<void> {
    const orderCode = code.trim().toUpperCase();
    return this.run(t.id, () => this.http.post<{ result: string }>(`/api/admin/payments/unmatched/${t.id}/match`, { orderCode }), r => `Đơn ${orderCode}: ${MATCHED[r.result] ?? 'đã gán'}`);
  }
  protected ignore(t: Transfer, reason: string): Promise<void> {
    return this.run(t.id, () => this.http.post(`/api/admin/payments/unmatched/${t.id}/ignore`, { reason: reason.trim() }), () => 'Đã bỏ qua khoản này');
  }
  private async run<T>(id: string, call: () => import('rxjs').Observable<T>, done: (r: T) => string): Promise<void> {
    this.busy.set(id);
    try { this.toast.show(done(await firstValueFrom(call()))); this.skipping.set(''); await this.load(); this.changed.emit(); }
    catch (error) { this.toast.show(apiMessage(error)); }
    finally { this.busy.set(''); }
  }
}
