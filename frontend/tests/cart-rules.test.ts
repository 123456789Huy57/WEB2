import test from 'node:test';
import assert from 'node:assert/strict';
import { boughtBefore, fixedQuantity, floorToStep, reorderMessage } from '../src/app/core/cart-rules.ts';

test('floorToStep: làm tròn xuống theo nấc 0,5 kg và 1 đơn vị, không lệch vì số thập phân', () => {
  assert.equal(floorToStep(1.5, 0.5), 1.5);
  assert.equal(floorToStep(1.9, 0.5), 1.5);
  assert.equal(floorToStep(0.3, 0.5), 0);
  assert.equal(floorToStep(2.99, 1), 2);
  assert.equal(floorToStep(0.1 + 0.2 + 0.2, 0.5), 0.5);
  assert.equal(floorToStep(-1, 1), 0);
});

test('fixedQuantity: kho còn ít thì hạ về số còn mua được, hết hoặc ngừng bán thì bỏ', () => {
  assert.equal(fixedQuantity({ code: 'OUT_OF_STOCK', available: 2, requested: 5 }, 1), 2);
  assert.equal(fixedQuantity({ code: 'OUT_OF_STOCK', available: 1.7, requested: 3 }, 0.5), 1.5);
  assert.equal(fixedQuantity({ code: 'OUT_OF_STOCK', available: 0.4, requested: 1 }, 0.5), 0);
  assert.equal(fixedQuantity({ code: 'PRODUCT_UNAVAILABLE', available: 0, requested: 1 }, 1), 0);
  assert.equal(fixedQuantity({ code: 'INVALID_QUANTITY', requested: 1.3 }, 0.5), 1);
  assert.equal(fixedQuantity({ code: 'INVALID_QUANTITY', requested: 0.2 }, 0.5), 0.5);
});

const order = (createdAt: string, ids: string[], status = 'delivered') => ({ createdAt, status, items: ids.map(productId => ({ productId })) }) as Parameters<typeof boughtBefore>[0][number];
test('boughtBefore: món mua nhiều lần đứng trước, bằng nhau thì món mới mua trước, bỏ đơn hủy', () => {
  const list = boughtBefore([
    order('2026-12-20T00:00:00Z', ['trung', 'ca']),
    order('2026-12-22T00:00:00Z', ['rau', 'trung']),
    order('2026-12-23T00:00:00Z', ['sua'], 'cancelled'),
  ]);
  assert.deepEqual(list.map(b => [b.productId, b.times]), [['trung', 2], ['rau', 1], ['ca', 1]]);
  assert.equal(list[0].lastAt, '2026-12-22T00:00:00Z');
  assert.deepEqual(boughtBefore([]), []);
});

test('boughtBefore: một món có hai dòng trong cùng đơn chỉ tính một lần', () => {
  assert.equal(boughtBefore([order('2026-12-20T00:00:00Z', ['trung', 'trung'])])[0].times, 1);
});

test('reorderMessage: nêu tên món chưa thêm được', () => {
  assert.equal(reorderMessage(3, []), 'Đã thêm 3 món vào giỏ');
  assert.equal(reorderMessage(3, [{ name: 'Trứng gà ta' }]), 'Đã thêm 2/3 món. Hết hoặc không đủ hàng: Trứng gà ta');
  assert.match(reorderMessage(5, [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }]), /Đã thêm 1\/5 món\..*A, B và 2 món khác/);
  assert.match(reorderMessage(1, [{ name: 'A' }]), /^Chưa thêm được món nào: A/);
});
