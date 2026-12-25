import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AdjustReason } from '../core/models';

export interface Movement { id: string; type: 'order' | 'cancel' | 'adjustment' | 'opening'; reasonCode: AdjustReason | null; reason: string; quantityDelta: number; stockAfter: number; orderCode: string | null; actor: string; createdAt: string; }
export interface MovementPage { items: Movement[]; total: number; page: number; pageSize: number; ledger: number; product: { stock: number }; }
export interface StockGap { id: string; name: string; stock: number; ledger: number; }
export interface StockCheck { products: number; matched: number; notOpened: StockGap[]; mismatched: StockGap[]; }

/** Đọc sổ kho cho trang quản trị. Ghi thay đổi vẫn đi qua DataService.adjustStock. */
@Injectable({ providedIn: 'root' })
export class StockService {
  private http = inject(HttpClient);
  check(): Promise<StockCheck> { return firstValueFrom(this.http.get<StockCheck>('/api/admin/inventory/check')); }
  movements(productId: string, page: number): Promise<MovementPage> {
    return firstValueFrom(this.http.get<MovementPage>(`/api/admin/inventory/${productId}/movements`, { params: { page, pageSize: 20 } }));
  }
}
