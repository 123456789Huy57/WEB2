import type { Order, OrderStatus } from './models';

/** Thứ tự xử lý đơn. Test order-rules.test.ts so lại với bảng TRANSITIONS của backend. */
export const STATUS_FLOW: OrderStatus[] = ['pending', 'confirmed', 'preparing', 'shipping', 'delivered'];
/** Chữ trên nút đưa đơn sang bước kế tiếp */
export const NEXT_LABEL: Partial<Record<OrderStatus, string>> = { confirmed: 'Xác nhận', preparing: 'Soạn hàng', shipping: 'Giao hàng', delivered: 'Đã giao' };

export function nextStatus(status: OrderStatus): OrderStatus | null {
  const i = STATUS_FLOW.indexOf(status);
  return i > -1 && i < STATUS_FLOW.length - 1 ? STATUS_FLOW[i + 1] : null;
}
/** Admin hủy được tới trước khi giao xong. Đơn đang giao thì là "Giao không được", phải kèm lý do và số hàng trả kho. */
export const canAdminCancel = (status: OrderStatus): boolean => status !== 'delivered' && status !== 'cancelled';
/** Đơn trả trước chưa có tiền: chỉ chờ khách trả hoặc hủy, chưa xử lý tiếp được */
export const waitingForMoney = (o: Pick<Order, 'paymentMethod' | 'paymentStatus' | 'status'>): boolean => o.paymentMethod !== 'cod' && o.paymentStatus === 'unpaid' && o.status === 'pending';
