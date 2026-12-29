import test from 'node:test';
import assert from 'node:assert/strict';
import { categoryIdsToSend, eligibleTotal } from '../src/app/core/voucher-rules.ts';

test('mã theo quầy chỉ tính tiền món đúng quầy; không chọn quầy thì tính cả giỏ', () => {
  const lines = [{ category: 'beverages', total: 400000 }, { category: 'vegetables', total: 50000 }];
  assert.equal(eligibleTotal(['vegetables'], lines), 50000);
  assert.equal(eligibleTotal(['fruits'], lines), 0);
  assert.equal(eligibleTotal([], lines), 450000);
  assert.equal(eligibleTotal(undefined, lines), 450000);
});

test('admin bỏ hết quầy của một mã theo quầy thì vẫn gửi danh sách rỗng', () => {
  assert.deepEqual(categoryIdsToSend([], { categoryIds: ['vegetables'] }, 'product'), []);
  assert.deepEqual(categoryIdsToSend(['fruits'], null, 'product'), ['fruits']);
  assert.equal(categoryIdsToSend([], null, 'product'), undefined, 'backend bản cũ từ chối trường lạ');
  assert.deepEqual(categoryIdsToSend(['fruits'], { categoryIds: ['fruits'] }, 'shipping'), [], 'chuyển sang giảm phí giao thì bỏ quầy');
});
