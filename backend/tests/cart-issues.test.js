// Hợp đồng giữa giỏ hàng và khung "món cần sửa" ở giao diện: món vừa thiếu hàng bị tách khỏi `items` sang `issues`,
// và khách sửa được bằng PATCH (hạ số lượng) hoặc DELETE (bỏ món). Không cần database: thay phần đọc sản phẩm bằng dữ liệu giả.
const test = require('node:test');
const assert = require('node:assert/strict');

const catalogPath = require.resolve('../src/modules/catalog/catalog.service');
const stock = new Map();
require.cache[catalogPath] = { id: catalogPath, filename: catalogPath, loaded: true, exports: { checkoutProducts: async ids => ids.filter(id => stock.has(id)).map(id => stock.get(id)) } };
const cart = require('../src/modules/cart/cart.service');

const product = (id, unit, qty, price) => stock.set(id, { id, name: id, slug: id, unit, stock: qty, price, sale_price: 0 });
const request = items => ({ sessionID: 's1', session: { cart: items, reload: cb => cb(), save: cb => cb() } });

test('giỏ: món thiếu hàng, hết hàng, ngừng bán nằm ở issues; hạ số lượng hoặc bỏ món thì hết lỗi', async () => {
  product('trung', 'Hộp', 2, 28000); product('ca', 'Kg', 0, 37500); product('rau', 'Gói', 9, 7000);
  const req = request([{ productId: 'trung', quantity: 5 }, { productId: 'ca', quantity: 0.5 }, { productId: 'rau', quantity: 1 }, { productId: 'da-an', quantity: 1 }]);
  const before = await cart.view(req);
  assert.deepEqual(before.items.map(i => i.productId), ['rau']);
  assert.deepEqual(before.issues.map(i => [i.productId, i.code, i.available]), [['trung', 'OUT_OF_STOCK', 2], ['ca', 'OUT_OF_STOCK', 0], ['da-an', 'PRODUCT_UNAVAILABLE', 0]]);

  await cart.set(req, 'trung', { quantity: 2 });
  await cart.remove(req, 'ca');
  const after = await cart.remove(req, 'da-an');
  assert.equal(after.issues, undefined);
  assert.equal(after.subtotal, 2 * 28000 + 7000);
});
