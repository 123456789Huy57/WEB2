// Đối soát tiền chuyển khoản: thiếu, đủ, thừa, trùng, đến muộn, chưa khớp đơn. Sau mỗi test chạy lại hàm kiểm tổng tiền.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const app = require('./helpers/app.cjs');
const { checkMoney } = require('./helpers/money.cjs');
const { col } = app;
const orders = require('../src/modules/orders/orders.service');
const T = 400000; // bốn hộp 100.000 đ, miễn phí giao
const sent = new Map();
let admin, c, seq = 1000;

const notify = body => fetch(app.url('/api/payments/sepay/webhook'), {
  method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Apikey test-sepay-key' }, body: JSON.stringify(body),
}).then(async r => { assert.equal(r.status, 200); return (await r.json()).result; });
/** SePay báo tiền vào. Trả về mã kết quả. */
function pay(o, amount, { id = ++seq, content = `CT ${o.orderCode.replace(/-/g, '')} chuyen tien`, track = true } = {}) {
  if (track) sent.set(`SEPAY${id}`, amount);
  return notify({ id, transferType: 'in', transferAmount: amount, content, referenceCode: `FT${id}` });
}
const bankOrder = (who = c) => app.placeOrder(who, { 'p-a': 4 }, { paymentMethod: 'bank' });
const fresh = o => col('orders').findOne({ id: o.id });
const rowsOf = o => col('payments').find({ orderId: o.id }).sort({ txnRef: 1 }).toArray();
const due = async o => (await admin.get('/api/admin/payments/refunds')).data.items.filter(x => x.orderId === o.id).map(x => x.amount).sort((a, b) => a - b);
const confirm = o => admin.post(`/api/admin/orders/${o.id}/confirm-payment`);
const cancel = o => c.post(`/api/users/me/orders/${o.id}/cancel`);
const overdue = o => col('orders').updateOne({ id: o.id }, { $set: { paymentDueAt: '2020-01-01T00:00:00.000Z' } });
const money = async (t, name, fn) => { await t.test(name, async () => { await fn(); await checkMoney(sent); }); };

before(async () => { await app.start(); await app.addProduct('p-a', { stock: 100000 }); admin = await app.admin(); c = await app.customer(); });
after(app.stop);

test('Cộng dồn, thừa, thiếu', async t => {
  await money(t, 'chuyển thiếu hai lần, cộng lại đủ thì đơn đã thanh toán; mã QR đổi theo số còn thiếu', async () => {
    const o = await bankOrder();
    assert.equal(o.total, T);
    assert.equal(await pay(o, 300000), 'UNDERPAID');
    const qr = (await c.post(`/api/users/me/orders/${o.id}/payments`)).data;
    assert.deepEqual([qr.amount, qr.received, qr.total], [100000, 300000, T]);
    assert.match(qr.qrUrl, /amount=100000&/);
    assert.equal(await pay(o, 100000), 'PAID');
    const done = (await c.get(`/api/users/me/orders/${o.id}`)).data;
    assert.deepEqual([done.paymentStatus, done.amountReceived, done.refundDue], ['paid', T, 0]);
    assert.equal(done.settleSeq, undefined, 'trường nội bộ không trả ra API');
    assert.deepEqual(await due(o), []);
  });
  await money(t, 'chuyển thừa một lần: đơn đã thanh toán, chỉ phần thừa cần hoàn', async () => {
    const o = await bankOrder();
    assert.equal(await pay(o, 490000), 'PAID');
    assert.deepEqual(await due(o), [90000]);
    assert.deepEqual((await rowsOf(o)).map(r => [r.amount, r.status, r.transferAmount]), [[T, 'paid', 490000], [90000, 'refund_required', undefined]]);
  });
  await money(t, 'ba lần, lần cuối làm thừa', async () => {
    const o = await bankOrder();
    for (const [amount, code] of [[150000, 'UNDERPAID'], [150000, 'UNDERPAID'], [150000, 'PAID']]) assert.equal(await pay(o, amount), code);
    assert.deepEqual(await due(o), [50000]);
  });
  await money(t, 'hoàn phần thừa rồi hủy đơn: chỉ còn tiền gốc cần hoàn, hoàn hết mới ghi đã hoàn tiền', async () => {
    const o = await bankOrder();
    await pay(o, 490000);
    const [extra] = (await admin.get('/api/admin/payments/refunds')).data.items.filter(x => x.orderId === o.id);
    assert.equal((await admin.post(`/api/admin/payments/${extra.id}/refund`)).data.status, 'refunded');
    assert.equal((await fresh(o)).paymentStatus, 'paid');
    assert.equal((await app.step(admin, o, 'cancelled', 'pending')).status, 200);
    assert.deepEqual(await due(o), [T]);
    const [base] = (await admin.get('/api/admin/payments/refunds')).data.items.filter(x => x.orderId === o.id);
    await admin.post(`/api/admin/payments/${base.id}/refund`);
    assert.deepEqual([(await fresh(o)).paymentStatus, (await fresh(o)).refundDue], ['refunded', 0]);
  });
  await money(t, 'thừa, hủy đơn khi chưa hoàn khoản nào: hoàn một khoản thì đơn chưa ghi đã hoàn tiền', async () => {
    const o = await bankOrder();
    await pay(o, 490000);
    await app.step(admin, o, 'cancelled', 'pending');
    assert.deepEqual(await due(o), [90000, T]);
    const [first, second] = (await admin.get('/api/admin/payments/refunds')).data.items.filter(x => x.orderId === o.id);
    await admin.post(`/api/admin/payments/${first.id}/refund`);
    assert.equal((await fresh(o)).paymentStatus, 'paid');
    await admin.post(`/api/admin/payments/${second.id}/refund`);
    assert.equal((await fresh(o)).paymentStatus, 'refunded');
  });
});

test('Tiền và trạng thái đơn', async t => {
  await money(t, 'khách hủy khi mới nhận một phần: phần đó cần hoàn, hoàn xong đơn ghi đã hoàn tiền', async () => {
    const o = await bankOrder();
    await pay(o, 350000);
    assert.equal((await cancel(o)).data.refundDue, 350000);
    assert.deepEqual(await due(o), [350000]);
    const [r] = (await admin.get('/api/admin/payments/refunds')).data.items.filter(x => x.orderId === o.id);
    await admin.post(`/api/admin/payments/${r.id}/refund`);
    assert.equal((await fresh(o)).paymentStatus, 'refunded');
  });
  await money(t, 'gia hạn đúng một lần, quá hạn thì hủy và hoàn phần đã nhận', async () => {
    const o = await bankOrder();
    await col('orders').updateOne({ id: o.id }, { $set: { paymentDueAt: new Date(Date.now() + 60000).toISOString() } });
    await pay(o, 100000);
    const first = (await fresh(o)).paymentDueAt;
    assert.ok(Date.parse(first) - Date.now() > 14 * 60000, 'được thêm 15 phút');
    await pay(o, 100000);
    assert.equal((await fresh(o)).paymentDueAt, first, 'lần thứ hai không gia hạn nữa');
    await overdue(o);
    await orders.expireUnpaid();
    assert.equal((await fresh(o)).status, 'cancelled');
    assert.deepEqual(await due(o), [100000, 100000]);
  });
  await money(t, 'tiền thiếu đến sau khi đơn đã hủy, và tiền đến thêm sau khi đơn đã đủ, đều cần hoàn', async () => {
    const gone = await bankOrder();
    await cancel(gone);
    assert.equal(await pay(gone, 50000), 'REFUND_REQUIRED');
    assert.deepEqual(await due(gone), [50000]);
    const full = await bankOrder();
    await pay(full, T);
    assert.equal(await pay(full, 50000), 'REFUND_REQUIRED');
    assert.deepEqual(await due(full), [50000]);
  });
  await money(t, 'đơn COD: chuyển thiếu thì cần hoàn dù đơn giao xong, chuyển đủ một lần thì đã thanh toán', async () => {
    const o = await app.placeOrder(c, { 'p-a': 4 });
    assert.equal(await pay(o, 100000), 'REFUND_REQUIRED');
    await app.advance(admin, o, 'delivered');
    assert.deepEqual(await due(o), [100000]);
    const all = await app.placeOrder(c, { 'p-a': 4 });
    assert.equal(await pay(all, T), 'PAID');
    assert.equal((await fresh(all)).paymentStatus, 'paid');
  });
  await money(t, 'đơn đang giao đã trả tiền bị hủy: tiền vào danh sách hoàn', async () => {
    const o = await bankOrder();
    await pay(o, 200000); await pay(o, 200000);
    await app.advance(admin, o, 'preparing');
    assert.equal((await app.step(admin, o, 'cancelled', 'preparing')).status, 200);
    assert.deepEqual(await due(o), [200000, 200000]);
  });
});

test('Admin xác nhận tay', async t => {
  await money(t, 'SePay báo sau đúng số tiền: là cùng một khoản, hủy đơn chỉ hoàn một lần', async () => {
    const o = await bankOrder();
    await confirm(o);
    assert.equal(await pay(o, T), 'ALREADY_PAID');
    assert.deepEqual(await due(o), []);
    await app.step(admin, o, 'cancelled', 'pending');
    assert.deepEqual(await due(o), [T], 'trước đây hiện hai khoản 400.000 đ');
  });
  await money(t, 'SePay báo nhiều hơn: phần chênh cần hoàn; báo lần nữa là khoản mới', async () => {
    const o = await bankOrder();
    await confirm(o);
    assert.equal(await pay(o, 500000), 'ALREADY_PAID');
    assert.deepEqual(await due(o), [100000]);
    assert.equal(await pay(o, T), 'REFUND_REQUIRED');
    assert.deepEqual(await due(o), [100000, T]);
  });
  await money(t, 'SePay báo ít hơn: đưa vào danh sách để admin kiểm tra, ghi rõ là lệch với số đã xác nhận', async () => {
    const o = await bankOrder();
    await confirm(o);
    assert.equal(await pay(o, 300000), 'REFUND_REQUIRED');
    assert.equal((await rowsOf(o)).find(r => r.provider === 'sepay').responseCode, 'MANUAL_MISMATCH');
  });
  await money(t, 'nhận 100.000, xác nhận tay phần còn lại, SePay báo 300.000: không hoàn gì', async () => {
    const o = await bankOrder();
    await pay(o, 100000);
    assert.equal((await confirm(o)).data.paymentStatus, 'paid');
    assert.equal((await rowsOf(o)).find(r => r.provider === 'manual').amount, 300000);
    assert.equal(await pay(o, 300000), 'ALREADY_PAID');
    assert.deepEqual(await due(o), []);
    await app.step(admin, o, 'cancelled', 'pending');
    assert.deepEqual(await due(o), [100000, 300000]);
  });
  await money(t, 'bấm xác nhận hai lần cùng lúc chỉ ghi một khoản', async () => {
    const o = await bankOrder();
    assert.deepEqual((await Promise.all([confirm(o), confirm(o), confirm(o)])).map(r => r.status), [200, 200, 200]);
    assert.equal((await rowsOf(o)).length, 1);
  });
});

test('Cùng lúc và gửi lại', async t => {
  await money(t, 'hai khoản thiếu về cùng lúc: 20 đơn đều được xác nhận', async () => {
    const list = await Promise.all(Array.from({ length: 20 }, async () => bankOrder(await app.customer())));
    await Promise.all(list.flatMap(o => [pay(o, 150000), pay(o, 250000)]));
    for (const o of list) assert.equal((await fresh(o)).paymentStatus, 'paid');
  });
  await money(t, 'đủ tiền và khách hủy cùng lúc, 20 lần: hoặc đơn được trả, hoặc tiền cần hoàn', async () => {
    let paid = 0;
    for (let i = 0; i < 20; i++) {
      const o = await bankOrder();
      await Promise.all(i % 2 ? [pay(o, T), cancel(o)] : [cancel(o), pay(o, T)]);
      const now = await fresh(o);
      if (now.status === 'cancelled') assert.deepEqual(await due(o), [T]); else { assert.equal(now.paymentStatus, 'paid'); paid += 1; }
    }
    t.diagnostic(`đơn được trả ${paid}/20, còn lại hủy và hoàn tiền`);
  });
  await money(t, 'tiền về và quét quá hạn cùng lúc, 20 lần', async () => {
    let kept = 0;
    for (let i = 0; i < 20; i++) {
      const o = await bankOrder();
      await overdue(o);
      await Promise.all([pay(o, i % 2 ? T : 100000), new Promise(r => setTimeout(r, i)).then(() => orders.expireUnpaid())]); // lệch dần để cả hai bên đều có lần thắng
      const now = await fresh(o);
      if (now.status === 'cancelled') assert.equal((await due(o)).reduce((s, x) => s + x, 0), i % 2 ? T : 100000);
      else { kept += 1; assert.ok(now.paymentStatus === 'paid' || now.paymentDueAt > new Date().toISOString(), 'đơn còn lại phải được trả hoặc được gia hạn'); }
    }
    t.diagnostic(`đơn còn giữ ${kept}/20`);
  });
  await money(t, 'lượt quét đã chọn đơn, tiền về và được gia hạn: đơn không bị hủy', async () => {
    const o = await bankOrder();
    await overdue(o);
    const before = new Date().toISOString();
    await pay(o, 100000);
    await assert.rejects(orders.changeStatus({ orderId: o.id, to: 'cancelled', expectedStatus: 'pending', actor: 'system', expireUnpaid: true, dueBefore: before }), { code: 'ORDER_CHANGED' });
    assert.equal((await fresh(o)).status, 'pending');
  });
  await money(t, 'cùng một thông báo gửi 5 lần song song: khoản khớp và khoản chưa khớp đều chỉ ghi một lần', async () => {
    const o = await bankOrder(), id = ++seq;
    const codes = await Promise.all(Array.from({ length: 5 }, () => pay(o, 100000, { id })));
    assert.deepEqual(codes.sort(), ['ALREADY_DONE', 'ALREADY_DONE', 'ALREADY_DONE', 'ALREADY_DONE', 'UNDERPAID']);
    assert.equal((await fresh(o)).amountReceived, 100000);
    const lost = ++seq;
    await Promise.all(Array.from({ length: 5 }, () => pay(o, 70000, { id: lost, content: 'FM 20261225 thieu ma' })));
    assert.equal(await col('unmatchedTransfers').countDocuments({ id: `SEPAY${lost}` }), 1);
  });
});

test('Dữ liệu của bản cũ', async t => {
  const oldRow = (o, amount, extra = {}) => {
    const id = `pay-${randomUUID()}`, at = new Date().toISOString(), ref = `SEPAY${++seq}`;
    sent.set(ref, amount);
    return col('payments').insertOne({ _id: id, id, orderId: o.id, orderCode: o.orderCode, userId: o.userId, provider: 'sepay', txnRef: ref, amount, transactionNo: 'cu', content: '', status: 'failed', responseCode: 'UNDERPAID', createdAt: at, updatedAt: at, ...extra });
  };
  await money(t, 'đơn không có amountReceived nhưng đã có khoản thiếu: nhận nốt thì đủ', async () => {
    const o = await bankOrder();
    await oldRow(o, 300000);
    assert.equal((await c.post(`/api/users/me/orders/${o.id}/payments`)).data.amount, 100000);
    assert.equal(await pay(o, 100000), 'PAID');
  });
  await money(t, 'bản cũ để hai khoản thiếu cộng lại đủ: lượt quét xác nhận đơn thay vì hủy', async () => {
    const o = await bankOrder();
    await oldRow(o, 300000); await oldRow(o, 150000);
    await overdue(o);
    await orders.expireUnpaid();
    assert.deepEqual([(await fresh(o)).status, (await fresh(o)).paymentStatus], ['pending', 'paid']);
    assert.deepEqual(await due(o), [50000]);
  });
  await money(t, 'bản cũ ghi khoản trùng với xác nhận tay là paid: hủy đơn chỉ hoàn đúng tiền thật', async () => {
    const o = await bankOrder();
    await confirm(o);
    await oldRow(o, 500000, { status: 'paid', responseCode: 'MANUAL_FIRST' });
    await app.step(admin, o, 'cancelled', 'pending');
    assert.deepEqual(await due(o), [100000, T]);
  });
  await money(t, 'script chuyển khoản thiếu của đơn đã hủy: mặc định chỉ xem, chạy lại không đổi thêm, trả lại được', async () => {
    const { run } = require('../scripts/migrate-partial-payments');
    const o = await bankOrder();
    await cancel(o);
    await oldRow(o, 250000);
    const open = await bankOrder();
    await oldRow(open, 50000);
    const quiet = { log: () => {} };
    assert.deepEqual(await run(quiet), { found: 1, changed: 0 });
    assert.deepEqual(await due(o), []);
    assert.deepEqual(await run({ ...quiet, apply: true }), { found: 1, changed: 1 });
    assert.deepEqual(await due(o), [250000]);
    assert.equal((await fresh(o)).refundDue, 250000);
    assert.deepEqual(await run({ ...quiet, apply: true }), { found: 0, changed: 0 });
    assert.deepEqual(await run({ ...quiet, apply: true, undo: true }), { found: 1, changed: 1 });
    assert.deepEqual(await due(o), []);
    await run({ ...quiet, apply: true });
    assert.equal((await rowsOf(open))[0].status, 'failed', 'đơn còn chờ thì không đụng tới');
  });
});

test('Tiền chưa khớp đơn', async t => {
  const list = async () => (await admin.get('/api/admin/payments/unmatched')).data.items;
  await money(t, 'chỉ lưu khoản có dấu hiệu của đơn, và chỉ lưu đoạn mã', async () => {
    const o = await bankOrder();
    assert.equal(await pay(o, T, { content: 'NGUYEN THI B tra tien an trua', track: false }), 'IGNORED');
    assert.equal((await list()).length, 1, 'chỉ còn khoản của test trước');
    const id = ++seq;
    assert.equal(await pay(o, T, { id, content: 'NGUYEN THI B chuyen FM20261225ABCD2345 cam on shop' }), 'NOT_FOUND');
    const saved = await col('unmatchedTransfers').findOne({ id: `SEPAY${id}` });
    assert.equal(saved.hint, 'FM20261225ABCD2345');
    assert.ok(!JSON.stringify(saved).includes('NGUYEN'));
    assert.equal(saved.expireAt, undefined, 'chưa xử lý thì không có hạn xóa');
    assert.equal((await c.get('/api/admin/payments/unmatched')).status, 403);
  });
  await money(t, 'gán vào đơn thì đi tiếp như webhook; gán từ hai tab chỉ một bên được; gửi lại không ghi thêm', async () => {
    const a = await bankOrder(), b = await bankOrder(), id = ++seq;
    await pay(a, T, { id, content: `FM ${a.orderCode.slice(3, 11)} thieu` });
    const go = o => admin.post(`/api/admin/payments/unmatched/SEPAY${id}/match`, { orderCode: o.orderCode });
    assert.equal((await go({ orderCode: 'FM-KHONG-CO' })).status, 404);
    const r = await Promise.all([go(a), go(b)]);
    assert.deepEqual(r.map(x => x.status).sort(), [200, 409]);
    const winner = r[0].status === 200 ? a : b;
    assert.equal((await fresh(winner)).paymentStatus, 'paid');
    assert.equal(await pay(a, T, { id, content: `FM ${a.orderCode.slice(3, 11)} thieu` }), 'ALREADY_DONE');
    assert.ok((await col('unmatchedTransfers').findOne({ id: `SEPAY${id}` })).expireAt instanceof Date);
  });
  await money(t, 'bỏ qua phải có lý do, ghi người làm', async () => {
    const [x] = await list();
    assert.equal((await admin.post(`/api/admin/payments/unmatched/${x.id}/ignore`, {})).status, 400);
    assert.equal((await admin.post(`/api/admin/payments/unmatched/${x.id}/ignore`, { reason: 'Đã trả lại khách' })).status, 200);
    assert.equal((await col('unmatchedTransfers').findOne({ id: x.id })).handledBy, 'u-admin');
    assert.equal((await admin.post(`/api/admin/payments/unmatched/${x.id}/ignore`, { reason: 'Lần hai' })).status, 409);
  });
});

test('Hàm kiểm tổng tiền bắt được lỗi cộng đôi', async () => {
  const o = await bankOrder();
  await pay(o, 490000);
  const base = { txnRef: `SEPAY${seq}` };
  await col('payments').updateOne(base, { $set: { amount: 490000 } }); // giữ dòng gốc nguyên số nhận mà vẫn thêm dòng thừa
  await assert.rejects(checkMoney(sent), /tổng các dòng đã ghi|bằng tổng đơn/);
  await col('payments').updateOne(base, { $set: { amount: T } });
  await checkMoney(sent);
});

test('Webhook trả lời SePay: đã ghi được khoản tiền thì 200 success, chưa ghi được thì 500 để SePay gửi lại', async () => {
  const send = (body, key = 'test-sepay-key') => fetch(app.url('/api/payments/sepay/webhook'), {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Apikey ${key}` }, body: JSON.stringify(body),
  }).then(async r => { const x = await r.json(); return [r.status, x.success, x.result]; });
  const tx = (o, transferAmount, extra = {}) => ({ id: ++seq, transferType: 'in', transferAmount, content: `CT ${o.orderCode.replace(/-/g, '')}`, referenceCode: 'FT', ...extra });
  const o = await bankOrder(), gone = await bankOrder(), hand = await bankOrder();
  await cancel(gone); await confirm(hand);
  // Bảng này là bảng trong docs/api.md, mục "Trả lời SePay".
  const first = tx(o, 100000);
  assert.deepEqual(await send(first, 'sai-khoa'), [401, false, undefined]);
  assert.deepEqual(await send(first), [200, true, 'UNDERPAID']);
  assert.deepEqual(await send(first), [200, true, 'ALREADY_DONE']);
  assert.deepEqual(await send(tx(o, T)), [200, true, 'PAID']);
  assert.deepEqual(await send(tx(o, T)), [200, true, 'REFUND_REQUIRED']);
  assert.deepEqual(await send(tx(gone, T)), [200, true, 'REFUND_REQUIRED']);
  assert.deepEqual(await send(tx(hand, T)), [200, true, 'ALREADY_PAID']);
  assert.deepEqual(await send(tx(o, T, { content: 'FM20200101AAAAAAAA' })), [200, true, 'NOT_FOUND']);
  assert.deepEqual(await send(tx(o, T, { content: 'tien an trua' })), [200, true, 'IGNORED']);
  assert.deepEqual(await send(tx(o, T, { transferType: 'out' })), [200, true, 'IGNORED']);

  // Database từ chối ghi: không được báo thành công, và gửi lại đúng khoản đó thì phải ghi được.
  const late = await bankOrder(), notice = tx(late, T), database = app.db.getDatabase();
  const [{ options }] = await database.listCollections({ name: 'payments' }).toArray();
  const log = console.error; console.error = () => {};
  try {
    await database.command({ collMod: 'payments', validator: { khong_bao_gio_co: true } });
    const [status, success] = await send(notice);
    assert.equal(status, 500); assert.notEqual(success, true);
  } finally { console.error = log; await database.command({ collMod: 'payments', validator: options.validator }); }
  assert.equal(await col('payments').countDocuments({ txnRef: `SEPAY${notice.id}` }), 0);
  assert.deepEqual(await send(notice), [200, true, 'PAID']);
});
