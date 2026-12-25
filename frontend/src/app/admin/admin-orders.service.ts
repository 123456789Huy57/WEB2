import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Order, OrderStatus } from '../core/models';

export type OrderTab = 'todo' | 'all' | OrderStatus;
export type AdminOrder = Order & { mockPayment?: boolean };
export type OrderCounts = Record<OrderTab, number>;
export interface OrderPage { items: AdminOrder[]; page: number; pageSize: number; total: number; counts: OrderCounts; }
export interface OrderQuery { tab: OrderTab; q?: string; payment?: string; from?: string; to?: string; page?: number; }

/** Danh sách đơn cho trang quản trị: server tìm, lọc, đếm và chia trang trên toàn bộ đơn */
@Injectable({ providedIn: 'root' })
export class AdminOrdersService {
  private http = inject(HttpClient);
  /** Số đơn cần xử lý, hiện cạnh mục Đơn hàng trên menu */
  readonly todo = signal(0);

  list(query: OrderQuery): Promise<OrderPage> {
    let params = new HttpParams().set('pageSize', 20).set('page', query.page ?? 1);
    if (query.tab !== 'all') params = params.set('status', query.tab);
    for (const k of ['q', 'payment', 'from', 'to'] as const) if (query[k]) params = params.set(k, query[k]!);
    return firstValueFrom(this.http.get<OrderPage>('/api/admin/orders', { params }));
  }
  async refreshTodo(): Promise<void> {
    try { this.todo.set((await firstValueFrom(this.http.get<OrderPage>('/api/admin/orders?pageSize=1'))).counts.todo); } catch { /* chỉ là con số nhắc việc */ }
  }
}
