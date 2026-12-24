/** Quy tắc giỏ hàng và mua lại, hàm thuần: không phụ thuộc Angular nên test được bằng `npm test` (tests/cart-rules.test.ts). */
import type { CartIssue, Order } from './models';

/** Làm tròn XUỐNG về nấc bán (0,5 kg hoặc 1 đơn vị). 1e-9 bù sai số dấu phẩy động (1,5 / 0,5 = 2,9999…). */
export function floorToStep(qty: number, step: number): number {
  return Math.max(0, Math.floor(qty / step + 1e-9) * step);
}

/** Số lượng nên đặt lại cho một dòng giỏ bị server báo lỗi; 0 nghĩa là phải bỏ món khỏi giỏ. */
export function fixedQuantity(issue: Pick<CartIssue, 'code' | 'available' | 'requested'>, step: number): number {
  if (issue.code === 'OUT_OF_STOCK') return floorToStep(issue.available ?? 0, step);
  if (issue.code === 'INVALID_QUANTITY') return Math.max(step, floorToStep(issue.requested ?? 0, step));
  return 0; // ngừng bán
}

export interface Bought { productId: string; times: number; lastAt: string; }
/** Các món khách đã mua, món xuất hiện trong nhiều đơn nhất đứng trước; bằng nhau thì món mua gần đây hơn trước. Bỏ đơn đã hủy. */
export function boughtBefore(orders: Pick<Order, 'status' | 'createdAt' | 'items'>[]): Bought[] {
  const seen = new Map<string, Bought>();
  for (const o of orders) {
    if (o.status === 'cancelled') continue;
    for (const id of new Set(o.items.map(i => i.productId))) {
      const b = seen.get(id);
      if (!b) seen.set(id, { productId: id, times: 1, lastAt: o.createdAt });
      else { b.times++; if (o.createdAt > b.lastAt) b.lastAt = o.createdAt; }
    }
  }
  return [...seen.values()].sort((a, b) => b.times - a.times || b.lastAt.localeCompare(a.lastAt));
}

/** Câu báo sau khi bấm Mua lại: nói rõ món nào chưa thêm được thay vì chỉ đếm số */
export function reorderMessage(total: number, skipped: { name: string }[]): string {
  if (!skipped.length) return `Đã thêm ${total} món vào giỏ`;
  const names = skipped.slice(0, 2).map(s => s.name).join(', ') + (skipped.length > 2 ? ` và ${skipped.length - 2} món khác` : '');
  return skipped.length >= total ? `Chưa thêm được món nào: ${names} đang hết hoặc không đủ hàng`
    : `Đã thêm ${total - skipped.length}/${total} món. Hết hoặc không đủ hàng: ${names}`;
}
