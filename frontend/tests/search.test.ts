import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SYNONYMS, distance, knownWords, matchingAisle, searchProducts } from '../src/app/core/search.ts';
import { viewProducts } from '../src/app/core/catalog-view.ts';
import type { CatalogProduct } from '../src/app/core/catalog-view.ts';
import { find, loadCatalog } from '../tools/search.ts';

type Expect = { q: string; name?: string; category?: string[] };
const golden = JSON.parse(readFileSync(new URL('./search-golden.json', import.meta.url), 'utf8')) as { sold: Expect[]; notSold: string[] };
const products = loadCatalog();
const names = (q: string) => find(products, q).items.map(p => p.name);
const right = (e: Expect) => (p: CatalogProduct) => (!e.name || new RegExp(e.name).test(p.name.toLowerCase().normalize('NFC'))) && (!e.category || e.category.includes(p.category));

test('bộ câu tìm thử: món đầu đúng ở ít nhất 38/40 câu, 4 món đầu đúng từ 95%, không câu nào trống', t => {
  let first = 0, top4 = 0;
  for (const e of golden.sold) {
    const { items } = find(products, e.q), ok = right(e), k = Math.min(4, products.filter(p => p.stock > 0 && ok(p)).length);
    assert.ok(k > 0, `câu "${e.q}" phải có món đang bán`);
    assert.ok(items.length, `"${e.q}" không ra gì`);
    if (ok(items[0])) first++;
    top4 += items.slice(0, k).filter(ok).length / k;
  }
  t.diagnostic(`món đầu đúng ${first}/${golden.sold.length}, 4 món đầu ${(top4 / golden.sold.length * 100).toFixed(1)}%`);
  assert.ok(first >= 38 && top4 / golden.sold.length >= 0.95);
});

test('món cửa hàng không bán: không ra gì, hoặc có ghi rõ là kết quả gần đúng', () => {
  for (const q of golden.notSold) { const r = find(products, q); assert.ok(!r.items.length || r.shownFor, `"${q}" ra ${r.items[0]?.name} mà không báo`); }
});

test('gõ có dấu thì đúng dấu mới tính; sắp theo giá cũng không kéo món sai lên đầu', () => {
  assert.ok(names('trứng').every(n => /trứng/i.test(n)));
  for (const sort of ['asc', 'desc', 'pop'] as const) {
    assert.match(viewProducts(products, { q: 'cá', sort }).items[0].name, /^Cá/);
    assert.match(viewProducts(products, { q: 'trứng', sort }).items[0].name, /^Trứng/);
    assert.match(viewProducts(products, { q: 'hành', sort }).items[0].name, /^Hành/);
  }
});

test('gõ không dấu, kiểu đặt dấu cũ, chữ dính, chữ tách đều ra cùng món', () => {
  assert.deepEqual(names('ca chua'), names('cà chua'));
  assert.deepEqual(names('hoà lộc'), names('hòa lộc'));
  assert.deepEqual(names('cachua'), names('cà chua'));
  assert.deepEqual(new Set(names('gạo st 25')), new Set(names('gạo st25')));
});

test('đang gõ dở vẫn có gợi ý', () => {
  assert.match(names('rau m')[0], /Rau muống/);
  assert.match(names('trứ')[0], /Trứng/);
});

test('sửa lỗi gõ: có báo từ đã sửa; từ ngắn đứng một mình và từ có thật thì không sửa', () => {
  assert.equal(find(products, 'heinekn').shownFor, 'heineken');
  assert.equal(find(products, 'cà chau').shownFor, 'cà chua');
  assert.equal(find(products, 'cà chua').shownFor, undefined);
  for (const q of ['bưởi', 'giấy', 'dép', 'cá thu', 'mắm tôm']) assert.deepEqual(names(q), [], q);
  assert.deepEqual([distance('tya', 'tay'), distance('man', 'mam'), distance('ca', 'ca')], [1, 1, 0]);
});

test('tên gọi khác chỉ thêm kết quả, không làm mất món mang tên khách gõ', () => {
  for (const [from] of SYNONYMS) {
    const shop = { id: 'thu', name: `${from} loại thử`, category: 'x', sold_count: 0 };
    assert.ok(searchProducts([...products, shop], from).items.some(p => p.id === 'thu') , from);
  }
  assert.equal(find(products, 'dưa chuột').shownFor, 'dưa leo');
});

test('gõ tên món ăn thì ra nguyên liệu và có báo; món không bán vẫn không ra gì', () => {
  const first = (q: string) => { const r = find(products, q); return [r.shownFor, r.items[0]?.name]; };
  assert.deepEqual(first('lạc rang'), ['lạc', 'Lạc (đậu phộng) cúc đỏ Lý Tưởng gói 400g']);
  assert.deepEqual(first('thịt nạc xay'), ['thịt xay', 'Thịt heo xay C.P khay 200g']);
  assert.equal(find(products, 'thịt bò xào').shownFor, 'thịt bò');
  assert.ok(find(products, 'thịt bò xào').items.every(p => p.subcategoryName === 'Thịt bò' || /bò/i.test(p.name)));
  assert.equal(find(products, 'thit bo xao').shownFor, 'thit bo');
  assert.equal(find(products, 'thịt kho tàu').shownFor, 'thịt heo');
  assert.ok(find(products, 'thịt kho tàu').items.every(p => !/bò|hến|sò|gà/i.test(p.name)), 'thịt kho tàu không ra thịt bò, thịt hến');
  assert.equal(find(products, 'thit kho').shownFor, 'thit heo');
  assert.equal(find(products, 'rau muống xào tỏi').shownFor, 'rau muống');
  for (const q of ['quả dứa', 'ngao', 'thìa là', 'nấm kim trâm', 'khoai lan', 'cocacola', 'nước rửa bát', 'ngao xào', 'đồ nấu lẩu']) assert.deepEqual(names(q), [], q);
});

test('gợi ý quầy và từ có bán khi không ra kết quả; câu trống, ký tự lạ không lỗi', () => {
  const categories = JSON.parse(readFileSync(new URL('../public/data/categories.json', import.meta.url), 'utf8'));
  assert.equal(matchingAisle(categories, 'hải sản')?.category, 'seafood');
  assert.deepEqual([matchingAisle(categories, 'thit ga')?.category, matchingAisle(categories, 'thit ga')?.sub], ['meat', 'meat-chicken']);
  assert.equal(matchingAisle(categories, 'cà chua'), null);
  assert.deepEqual(knownWords(products, 'mắm tôm'), ['mắm', 'tôm']);
  for (const q of ['', '   ', '.*', '%%', '🍅']) assert.deepEqual(searchProducts(products, q).items, [], q);
  assert.deepEqual(names('<b>'), names('b'));
});
