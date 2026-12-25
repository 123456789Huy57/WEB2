import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ProductService } from './product.service';
import { AuthService } from './auth.service';
import { CartService } from './cart.service';
import { boughtBefore } from './cart-rules';
import { vnd } from './storage';
import { Cancellation, CancelReason, CheckoutInfo, Order, OrderStatus, Product, User } from './models';

export const ORDER_STATUS: Record<OrderStatus, string> = {
  pending: 'Chờ xác nhận', confirmed: 'Đã xác nhận', preparing: 'Đang soạn hàng', shipping: 'Đang giao', delivered: 'Đã giao', cancelled: 'Đã hủy'
};
/** Thứ tự trạng thái để admin chuyển bước tiếp theo */
export const STATUS_FLOW: OrderStatus[] = ['pending', 'confirmed', 'preparing', 'shipping', 'delivered'];
export const PAYMENT_LABEL = { cod: 'Tiền mặt khi nhận', vnpay: 'VNPay', bank: 'Chuyển khoản QR' } as const;
/** Lý do hủy hiện ở trang quản trị, theo thứ tự hay gặp khi giao hàng */
export const CANCEL_REASON: Record<CancelReason, string> = {
  khong_lien_lac: 'Không liên lạc được khách', khach_tu_choi: 'Khách không nhận hàng', sai_dia_chi: 'Sai địa chỉ', khach_doi_y: 'Khách đổi ý', het_hang: 'Cửa hàng hết hàng', khac: 'Lý do khác', qua_han: 'Quá hạn thanh toán hoặc xác nhận'
};
/** Cùng lý do, viết cho khách đọc */
export const CANCEL_REASON_FOR_CUSTOMER: Record<CancelReason, string> = {
  khong_lien_lac: 'Cửa hàng không liên lạc được với bạn', khach_tu_choi: 'Đơn giao không thành công', sai_dia_chi: 'Địa chỉ giao chưa đúng', khach_doi_y: 'Bạn đổi ý', het_hang: 'Cửa hàng hết hàng', khac: 'Lý do khác', qua_han: 'Đơn quá hạn thanh toán hoặc xác nhận'
};
/** Lý do khách chọn được khi tự hủy; không bắt buộc chọn */
export const CANCEL_CHOICE = {
  label: 'Lý do hủy (không bắt buộc)',
  options: (['khach_doi_y', 'sai_dia_chi', 'khac'] as const).map(value => ({ value, label: value === 'khach_doi_y' ? 'Mình đổi ý' : value === 'sai_dia_chi' ? 'Mình điền sai địa chỉ hoặc giờ nhận' : 'Lý do khác' }))
};
/** Trả trước: giữ hàng có hạn, chưa trả thì cửa hàng chưa xử lý đơn */
export const isPrepaid = (m: string) => m === 'vnpay' || m === 'bank';
/** Thông tin chuyển khoản cho một đơn (mã QR đã điền sẵn số tiền và nội dung). amount: số cần chuyển lúc này, đã trừ phần đã nhận */
export interface BankInstructions { qrUrl: string; bankCode: string; account: string; holder: string; amount: number; content: string; dueAt?: string; total?: number; received?: number; }

/** Đơn kèm các dòng dựng từ bản chụp lúc đặt (giá/tên không đổi theo catalog hiện tại) */
export interface OrderView extends Order { lines: { p: Product; qty: number; price: number }[]; }
type Page<T> = { items: T[]; page: number; pageSize: number; total: number };

@Injectable({ providedIn: 'root' })
export class OrderService {
  private http = inject(HttpClient);
  private products = inject(ProductService);
  private auth = inject(AuthService);
  private cart = inject(CartService);
  private router = inject(Router);
  /** Cửa hàng có bật chuyển khoản QR không (backend chỉ bật khi đã cấu hình SePay) */
  readonly bankEnabled = signal(false);
  private mineRaw = signal<Order[]>([]);
  private adminRaw = signal<Order[]>([]);
  readonly loading = signal(false);
  /** loading: chưa biết khách có đơn hay chưa (hiện khung chờ, không hiện "chưa có đơn") */
  readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  /** Khóa đặt đơn của lần bấm hiện tại: bấm lại / mạng chập chờn gửi lại vẫn chỉ tạo một đơn */
  private pendingKey: string | null = null;

  /** Admin: tất cả đơn gần nhất; khách: đơn của mình. Mới nhất trước. */
  readonly all = computed(() => (this.auth.isAdmin() ? this.adminRaw() : this.mineRaw()).map(o => this.view(o)));
  readonly mine = computed(() => this.mineRaw().map(o => this.view(o)));

  constructor() {
    effect(() => { const u = this.auth.user(); untracked(() => void this.reload(u)); });
    this.http.get<{ bank: boolean }>('/api/payments/methods').subscribe({ next: m => this.bankEnabled.set(m.bank), error: () => {} });
  }

  async reload(u: User | null = this.auth.user()): Promise<void> {
    if (!u) { this.mineRaw.set([]); this.adminRaw.set([]); this.status.set('loading'); return; }
    if (this.status() === 'error') this.status.set('loading');
    this.loading.set(true);
    try {
      const [mine, admin] = await Promise.all([
        firstValueFrom(this.http.get<Page<Order>>('/api/users/me/orders?pageSize=100')),
        u.role === 'admin' ? firstValueFrom(this.http.get<Page<Order>>('/api/admin/orders?pageSize=100')) : Promise.resolve(null)
      ]);
      this.mineRaw.set(mine.items);
      if (admin) this.adminRaw.set(admin.items);
      this.status.set('ready');
    } catch { if (this.status() !== 'ready') this.status.set('error'); // đã có danh sách thì giữ nguyên
    } finally { this.loading.set(false); }
  }

  /** Đơn của một tài khoản */
  forUser(u: User | null): OrderView[] { return u ? this.mine() : []; }
  /** Đã có đơn (không tính đơn hủy) chưa — dùng cho mã "đơn đầu tiên" */
  hasOrdered(u: User | null): boolean { return this.forUser(u).some(o => o.status !== 'cancelled'); }
  /** Các món đã mua còn bán, món hay mua nhất đứng trước (danh sách "Đã mua", giỏ trống) */
  readonly bought = computed(() => boughtBefore(this.mineRaw()).map(b => this.products.get(b.productId)).filter((p): p is Product => !!p && p.active !== false));
  /** Tìm trong đơn của tài khoản đang đăng nhập */
  lookup(code: string): OrderView | undefined { const c = code.trim().toUpperCase(); return this.mine().find(o => o.orderCode === c); }
  byCode(code: string): OrderView | undefined { return this.all().find(o => o.orderCode === code) ?? this.mine().find(o => o.orderCode === code); }

  /** Đặt đơn COD. Server đọc giỏ trong session, tính tiền, trừ kho; trả về đơn đã tạo. */
  async place(info: CheckoutInfo, voucherCode: string): Promise<Order> {
    this.pendingKey ??= crypto.randomUUID();
    const body = {
      customer: { name: info.name, phone: info.phone, email: info.email, address: info.address, note: info.note, slot: info.slot },
      paymentMethod: info.payment, voucherCode: voucherCode || null
    };
    const order = await firstValueFrom(this.http.post<Order>('/api/orders', body, { headers: { 'Idempotency-Key': this.pendingKey } }));
    this.pendingKey = null;
    this.mineRaw.update(list => [order, ...list.filter(o => o.id !== order.id)]);
    await this.cart.afterOrder();
    return order;
  }
  /** Bỏ khóa khi khách sửa thông tin đơn (lần bấm sau là một yêu cầu mới) */
  resetAttempt(): void { this.pendingKey = null; }

  /** Admin chuyển trạng thái. Gửi kèm trạng thái đang thấy để không ghi đè thay đổi của người khác. Trả về đơn mới từ server. */
  async setStatus(o: Pick<Order, 'id' | 'status'>, status: OrderStatus, cancellation?: Pick<Cancellation, 'reason' | 'note' | 'restock'>): Promise<Order & { notRestocked?: { name: string; quantity: number }[] }> {
    const updated = await firstValueFrom(this.http.patch<Order>(`/api/admin/orders/${o.id}/status`, { status, expectedStatus: o.status, ...(cancellation ? { cancellation } : {}) }));
    this.replace(updated);
    return updated;
  }
  /** Khách chỉ hủy được khi cửa hàng chưa bắt đầu soạn hàng, và đơn chưa thanh toán online */
  canCancel(o: Order): boolean { return (o.status === 'pending' || o.status === 'confirmed') && o.paymentStatus === 'unpaid'; }
  /** Đơn VNPay chưa thanh toán và còn trong thời gian giữ hàng: còn thanh toán tiếp được */
  canPay(o: Order): boolean {
    return isPrepaid(o.paymentMethod) && o.paymentStatus === 'unpaid' && o.status === 'pending' && (!o.paymentDueAt || Date.parse(o.paymentDueAt) > Date.now());
  }
  /** Nhãn trạng thái thanh toán dùng chung cho khách và admin */
  payStatusLabel(o: Pick<Order, 'paymentMethod' | 'paymentStatus' | 'status'> & Partial<Pick<Order, 'refundDue' | 'amountReceived' | 'total'>>): string {
    if (o.refundDue) return o.status !== 'cancelled' && o.paymentStatus === 'paid' ? `Đã thanh toán, chờ hoàn ${vnd(o.refundDue)}` : `Chờ hoàn ${vnd(o.refundDue)}`;
    if (o.paymentStatus === 'refunded') return 'Đã hoàn tiền';
    if (o.paymentStatus === 'paid') return o.status === 'cancelled' ? 'Đã thanh toán, chờ hoàn tiền' : 'Đã thanh toán';
    if (o.status === 'pending' && o.amountReceived && o.total) return `Đã nhận ${vnd(o.amountReceived)}, còn thiếu ${vnd(o.total - o.amountReceived)}`;
    return isPrepaid(o.paymentMethod) && o.status === 'pending' ? 'Chờ thanh toán' : 'Chưa thanh toán';
  }
  /** Tạo giao dịch rồi chuyển trình duyệt sang cổng thanh toán */
  async pay(o: Pick<Order, 'id' | 'orderCode' | 'paymentMethod'>): Promise<void> {
    if (o.paymentMethod === 'bank') { await this.router.navigate(['/thanh-toan/chuyen-khoan'], { queryParams: { ma: o.orderCode } }); return; }
    const r = await firstValueFrom(this.http.post<{ payUrl: string }>(`/api/users/me/orders/${o.id}/payments`, {}));
    window.location.href = r.payUrl;
  }
  /** Mã QR và thông tin chuyển khoản của đơn */
  bankInstructions(o: Pick<Order, 'id'>): Promise<BankInstructions> {
    return firstValueFrom(this.http.post<BankInstructions>(`/api/users/me/orders/${o.id}/payments`, {}));
  }
  /** Admin xác nhận tay đã nhận tiền chuyển khoản */
  async confirmPayment(o: Pick<Order, 'id'>): Promise<void> {
    await firstValueFrom(this.http.post(`/api/admin/orders/${o.id}/confirm-payment`, {}));
    await this.reload();
  }
  async cancel(o: Order, reason = ''): Promise<void> {
    this.replace(await firstValueFrom(this.http.post<Order>(`/api/users/me/orders/${o.id}/cancel`, reason ? { reason } : {})));
  }
  /** Mua lại: server thêm món còn bán vào giỏ theo giá mới; trả về các món không thêm được */
  async reorder(o: Order): Promise<{ productId: string; name: string; code: string }[]> {
    const r = await firstValueFrom(this.http.post<{ skipped: { productId: string; name: string; code: string }[] }>(`/api/users/me/orders/${o.id}/reorder`, {}));
    await this.cart.load();
    return r.skipped;
  }

  private replace(o: Order): void {
    const swap = (list: Order[]) => list.map(x => x.id === o.id ? o : x);
    this.mineRaw.update(swap); this.adminRaw.update(swap);
  }
  private view(o: Order): OrderView {
    return {
      ...o,
      lines: o.items.map(i => ({
        p: this.products.get(i.productId) ?? {
          id: i.productId, slug: '', name: i.productNameSnapshot, unit: i.unitSnapshot, image_url: i.image_url ?? '', stock: 0,
          price: i.unitPriceSnapshot, sale_price: 0, category: '', categoryName: '', description: '', sold_count: 0, gallery: []
        },
        qty: i.quantity, price: i.unitPriceSnapshot
      }))
    };
  }
}
