import { Component, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { apiMessage } from '../core/auth.service';
import { ConfirmService } from '../core/confirm.service';
import { Order, OrderStatus } from '../core/models';
import { NEXT_LABEL, canAdminCancel, nextStatus, waitingForMoney } from '../core/order-rules';
import { CANCEL_REASON, OrderService, ORDER_STATUS, PAYMENT_LABEL, STATUS_FLOW } from '../core/order.service';
import { ProductService } from '../core/product.service';
import { ToastService } from '../core/toast.service';
import { VndPipe } from '../shared/vnd.pipe';
import { AdminOrder, AdminOrdersService, OrderPage, OrderTab } from './admin-orders.service';
import { CancelOrder } from './cancel-order';
import { OrderMoney } from './order-money';
import { WriteGuardDirective } from '../shared/write-guard.directive';

const TABS: OrderTab[] = ['todo', 'all', ...STATUS_FLOW, 'cancelled'];

/** Bộ lọc nằm trên địa chỉ trang (?nhom=&q=&tra=&tu=&den=&trang=): gửi link cho nhau được, bấm lùi về đúng danh sách cũ. */
@Component({
  selector: 'fm-admin-orders',
  imports: [DatePipe, VndPipe, OrderMoney, CancelOrder, WriteGuardDirective],
  template: `
    <div class="adm-head"><div><h1 class="h2">Đơn hàng</h1><p>Chuyển trạng thái theo từng bước. Đơn hủy tự trả hàng về kho; khách thấy trạng thái mới ngay trong Tài khoản.</p></div></div>
    <fm-order-money (changed)="load()" />
    <div class="toolbar ord-tools">
      <input class="adm-input" type="search" placeholder="Tìm mã đơn, tên khách, số điện thoại" [value]="q() ?? ''" (input)="search($any($event.target).value)" aria-label="Tìm đơn hàng">
      <select aria-label="Cách thanh toán" (change)="go({ tra: $any($event.target).value })">
        <option value="">Mọi cách thanh toán</option>
        @for (p of payKeys; track p) { <option [value]="p" [selected]="p === tra()">{{ pay[p] }}</option> }
      </select>
      <label class="ord-date">Đặt từ <input class="adm-input num" type="date" [value]="tu() ?? ''" (change)="go({ tu: $any($event.target).value })"></label>
      <label class="ord-date">đến <input class="adm-input num" type="date" [value]="den() ?? ''" (change)="go({ den: $any($event.target).value })"></label>
      @if (filtered()) { <button class="link-btn" type="button" (click)="go({ q: '', tra: '', tu: '', den: '' })">Bỏ lọc</button> }
    </div>
    <div class="tabs ord-tabs" role="group" aria-label="Lọc trạng thái">
      @for (t of tabs; track t) {
        <button class="tab" type="button" [attr.aria-pressed]="tab() === t" (click)="go({ nhom: t === 'todo' ? '' : t })">{{ tabLabel(t) }} <span class="num">({{ data()?.counts?.[t] ?? 0 }})</span></button>
      }
    </div>
    @if (tab() === 'todo') { <p class="small muted ord-note">Đơn phải giao sớm đứng trước. Đơn trả trước chưa nhận được tiền không nằm ở đây.</p> }
    <div class="card" [attr.aria-busy]="loading()"><div class="tbl-wrap" tabindex="0"><table class="tbl tbl-orders">
      <thead><tr><th>Mã đơn</th><th>{{ tab() === 'todo' ? 'Giờ giao' : 'Đặt lúc' }}</th><th>Khách hàng</th><th class="r">Tổng</th><th>Thanh toán</th><th>Trạng thái</th><th><span class="sr">Thao tác</span></th></tr></thead>
      <tbody>
        @for (o of items(); track o.id) {
          <tr class="row" [class.dim]="o.status === 'cancelled'">
            <td class="num"><b>{{ o.orderCode }}</b></td>
            <td class="num">@if (tab() === 'todo' && o.customer.slot) { {{ o.customer.slot }} } @else { {{ tab() === 'todo' ? 'Đặt ' : '' }}{{ o.createdAt | date: 'dd/MM/yyyy HH:mm' }} }</td>
            <td>{{ o.customer.name }}<br><span class="small muted num">{{ o.customer.phone }}</span></td>
            <td class="r num">{{ o.total | vnd }}</td>
            <td>{{ pay[o.paymentMethod] }}@if (o.mockPayment) { <span class="pill warn">Giả lập</span> }<br><span class="small" [class.muted]="o.paymentStatus !== 'paid'">{{ orders.payStatusLabel(o) }}</span></td>
            <td><span class="pill" [class.on]="o.status === 'delivered'" [class.warn]="o.status === 'cancelled'">{{ st[o.status] }}</span></td>
            <td class="r act">
              @if (waiting(o)) {
                @if (o.paymentMethod === 'bank') { <button class="btn btn-stone btn-sm" type="button" [disabled]="busy() === o.id" fmWrite (click)="confirmPaid(o)">Đã nhận tiền</button> }
                @else { <span class="small muted">Chờ khách thanh toán</span> }
              } @else if (next(o.status); as n) { <button class="btn btn-forest btn-sm" type="button" [disabled]="busy() === o.id" fmWrite (click)="advance(o, n)">{{ nextLabel[n] }}</button> }
              @if (canCancel(o.status)) { <button class="link-btn" type="button" fmWrite (click)="cancelDlg().open(o)">{{ o.status === 'shipping' ? 'Giao không được' : 'Hủy' }}</button> }
              <button class="link-btn" type="button" [attr.aria-expanded]="open() === o.id" (click)="open.set(open() === o.id ? '' : o.id)">{{ open() === o.id ? 'Ẩn' : 'Chi tiết' }}<span class="sr"> đơn {{ o.orderCode }}</span></button>
            </td>
          </tr>
          @if (open() === o.id) {
            <tr><td colspan="7" style="background:var(--stone)">
              <ul class="o-lines" style="max-width:560px">
                @for (l of o.items; track l.productId) { <li><span>{{ l.productNameSnapshot }} <span class="muted num">× {{ ps.qty(l.quantity) }}{{ l.unitSnapshot.toLowerCase() === 'kg' ? ' kg' : '' }}</span></span><span class="num">{{ l.lineTotal | vnd }}</span></li> }
                <li class="muted"><span>Phí giao</span><span class="num">{{ o.shippingFee | vnd }}</span></li>
                @if (o.discount) { <li class="muted"><span>Mã {{ o.voucherCode }}</span><span class="num">−{{ o.discount | vnd }}</span></li> }
              </ul>
              <p class="small muted">{{ o.customer.address }}@if (o.customer.slot) { · Giờ nhận: {{ o.customer.slot }} }@if (o.customer.note) { · Ghi chú: {{ o.customer.note }} }</p>
              @if (o.status === 'cancelled') {
                <p class="small">Lý do hủy: {{ o.cancellation ? reason[o.cancellation.reason] : 'không ghi' }}@if (o.cancellation?.note) { . Ghi chú nội bộ: {{ o.cancellation!.note }} }@if (o.cancellation?.restock) { . Trả lại kho: {{ restocked(o) }} }</p>
              }
            </td></tr>
          }
        } @empty {
          <tr><td colspan="7" class="empty-row">
            @if (failed()) { Chưa tải được đơn hàng. <button class="link-btn" type="button" (click)="load()">Thử lại</button> }
            @else if (loading()) { Đang tải đơn hàng… }
            @else { {{ filtered() ? 'Không có đơn nào khớp bộ lọc.' : tab() === 'todo' ? 'Không còn đơn nào cần xử lý.' : 'Chưa có đơn nào.' }} }
          </td></tr>
        }
      </tbody>
    </table></div>
    @if (pages() > 1) {
      <nav class="pager" aria-label="Trang danh sách đơn">
        <span class="num">Trang {{ page() }}/{{ pages() }}, {{ data()!.total }} đơn</span>
        <div><button class="btn btn-stone btn-sm" type="button" [disabled]="page() <= 1" (click)="go({ trang: page() - 1 })">Trang trước</button><button class="btn btn-stone btn-sm" type="button" [disabled]="page() >= pages()" (click)="go({ trang: page() + 1 })">Trang sau</button></div>
      </nav>
    }
    </div>
    <fm-cancel-order (done)="load()" />
  `
})
export class AdminOrders {
  readonly nhom = input<string>();
  readonly q = input<string>();
  readonly tra = input<string>();
  readonly tu = input<string>();
  readonly den = input<string>();
  readonly trang = input<string>();
  protected orders = inject(OrderService);
  protected ps = inject(ProductService);
  private api = inject(AdminOrdersService);
  private toast = inject(ToastService);
  private cf = inject(ConfirmService);
  private router = inject(Router);
  protected st = ORDER_STATUS;
  protected pay = PAYMENT_LABEL;
  protected payKeys = Object.keys(PAYMENT_LABEL) as (keyof typeof PAYMENT_LABEL)[];
  protected reason = CANCEL_REASON;
  protected nextLabel = NEXT_LABEL;
  protected next = nextStatus;
  protected waiting = waitingForMoney;
  protected canCancel = canAdminCancel;
  protected tabs = TABS;
  protected cancelDlg = viewChild.required(CancelOrder);
  /** Link từ Tổng quan chỉ có ?q=mã đơn: tìm trong mọi đơn chứ không riêng nhóm cần xử lý */
  protected tab = computed<OrderTab>(() => TABS.find(t => t === this.nhom()) ?? (this.q() ? 'all' : 'todo'));
  protected page = computed(() => Math.max(1, Math.floor(Number(this.trang())) || 1));
  protected filtered = computed(() => !!(this.q() || this.tra() || this.tu() || this.den()));
  protected data = signal<OrderPage | null>(null);
  protected items = computed(() => this.data()?.items ?? []);
  protected pages = computed(() => Math.ceil((this.data()?.total ?? 0) / (this.data()?.pageSize ?? 20)));
  protected loading = signal(true);
  protected failed = signal(false);
  protected busy = signal('');
  protected open = signal('');
  private turn = 0;
  private typing?: ReturnType<typeof setTimeout>;

  constructor() {
    effect(() => { this.tab(); this.q(); this.tra(); this.tu(); this.den(); this.page(); untracked(() => void this.load()); });
  }
  protected tabLabel(t: OrderTab): string { return t === 'todo' ? 'Cần xử lý' : t === 'all' ? 'Tất cả' : ORDER_STATUS[t]; }

  protected async load(): Promise<void> {
    const turn = ++this.turn; // gõ nhanh: chỉ lấy kết quả của lần gọi cuối
    this.loading.set(true);
    try {
      const page = await this.api.list({ tab: this.tab(), q: this.q()?.trim(), payment: this.tra(), from: this.tu(), to: this.den(), page: this.page() });
      if (turn !== this.turn) return;
      this.data.set(page); this.failed.set(false);
      if (!this.filtered()) this.api.todo.set(page.counts.todo); else void this.api.refreshTodo();
      // Vừa xử lý xong đơn cuối của trang cuối: lùi về trang còn đơn.
      if (!page.items.length && this.page() > 1) this.go({ trang: Math.max(1, Math.ceil(page.total / page.pageSize)) }, true);
    } catch (error) {
      if (turn !== this.turn) return;
      this.data.set(null); this.failed.set(true); this.toast.show(apiMessage(error));
    } finally { if (turn === this.turn) this.loading.set(false); }
  }
  protected search(text: string): void {
    clearTimeout(this.typing);
    this.typing = setTimeout(() => this.go({ q: text }, true), 300);
  }
  /** Đổi bộ lọc trên địa chỉ trang. Đổi gì khác số trang thì về trang 1. */
  protected go(change: Partial<Record<'nhom' | 'q' | 'tra' | 'tu' | 'den', string>> & { trang?: number }, replaceUrl = false): void {
    const params = Object.fromEntries(Object.entries({ trang: 1, ...change }).map(([k, v]) => [k, v === '' || (k === 'trang' && v === 1) ? null : v]));
    // Đang ở "Tất cả" chỉ vì có từ khóa mà xóa từ khóa đi thì vẫn ở "Tất cả".
    if (change.q === '' && !this.nhom() && this.tab() === 'all') params['nhom'] = 'all';
    void this.router.navigate([], { queryParams: params, queryParamsHandling: 'merge', replaceUrl });
  }
  protected restocked(o: AdminOrder): string {
    const back = new Map(o.cancellation?.restock?.map(r => [r.productId, r.quantity]));
    return o.items.map(i => `${i.productNameSnapshot} ${this.ps.qty(back.get(i.productId) ?? 0)}/${this.ps.qty(i.quantity)}`).join(', ');
  }
  protected async advance(o: Order, to: OrderStatus): Promise<void> {
    await this.run(o, () => this.orders.setStatus(o, to), `Đơn ${o.orderCode}: ${ORDER_STATUS[to].toLowerCase()}`);
  }
  /** Chuyển khoản: SePay tự xác nhận; nút này cho trường hợp SePay báo trễ hoặc khách ghi sai nội dung */
  protected async confirmPaid(o: Order): Promise<void> {
    const missing = (o.total - (o.amountReceived ?? 0)).toLocaleString('vi-VN');
    if (!(await this.cf.ask('Đã nhận tiền?', `Chỉ xác nhận sau khi thấy ${missing} đ${o.amountReceived ? ' còn thiếu' : ''} cho đơn ${o.orderCode} trong app ngân hàng.`, 'Đã nhận tiền'))) return;
    await this.run(o, () => this.orders.confirmPayment(o), `Đơn ${o.orderCode}: đã thanh toán`);
  }
  private async run(o: Order, call: () => Promise<unknown>, done: string): Promise<void> {
    this.busy.set(o.id);
    try { await call(); this.toast.show(done); }
    catch (error) { this.toast.show(apiMessage(error)); } // thường là người khác vừa đổi đơn này: tải lại để thấy trạng thái mới
    finally { this.busy.set(''); await this.load(); }
  }
}
