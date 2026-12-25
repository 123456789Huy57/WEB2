import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { STATUS_FLOW, canAdminCancel, nextStatus, waitingForMoney } from '../src/app/core/order-rules.ts';

const { TRANSITIONS } = createRequire(import.meta.url)('../../backend/src/config/commerce.js') as { TRANSITIONS: Record<string, string[]> };

test('nút ở trang Đơn hàng khớp đúng các bước server cho phép', () => {
  for (const status of [...STATUS_FLOW, 'cancelled'] as const) {
    const shown = [nextStatus(status), canAdminCancel(status) ? 'cancelled' : null].filter(Boolean);
    assert.deepEqual(shown, TRANSITIONS[status], status);
  }
});

test('đơn trả trước chưa có tiền thì chưa hiện bước xử lý', () => {
  const o = (paymentMethod: 'cod' | 'bank' | 'vnpay', paymentStatus: 'unpaid' | 'paid') => ({ paymentMethod, paymentStatus, status: 'pending' as const });
  assert.deepEqual([waitingForMoney(o('bank', 'unpaid')), waitingForMoney(o('vnpay', 'unpaid')), waitingForMoney(o('bank', 'paid')), waitingForMoney(o('cod', 'unpaid'))], [true, true, false, false]);
});
