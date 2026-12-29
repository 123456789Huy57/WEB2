// Chữ có bị cắt ở màn hình hẹp không. Thêm ngày 29/12/2026, sau khi một câu trên trang chủ bị cắt mà không test nào báo:
// khung ngoài có overflow: hidden nên trang không sinh thanh cuộn ngang, đo scrollWidth không thấy.
// Cách đo: lấy khung của từng dòng chữ rồi so với phần tử cắt gần nhất (overflow hidden), không có thì so với màn hình.
//   npx ng build && npm run test:layout            chạy mọi trang trong PAGES
//   npm run test:layout -- /cua-hang 360           thử một trang, một bề rộng
// Không cần thư viện: điều khiển Chrome có sẵn trên máy qua WebSocket của Node 22. Dữ liệu lấy từ public/data.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

const root = new URL('../../', import.meta.url).pathname, dist = join(root, 'dist/freshmart/browser');
const PAGES = { '/': [320, 360, 390, 430, 768], '/cua-hang': [320, 360, 390], '/he-thong-cua-hang': [320, 360, 390], '/san-pham': [320, 360, 390], [`/san-pham/${JSON.parse(readFileSync(join(root, 'public/data/products.json'), 'utf8')).find(p => p.id === 'p-0053').slug}`]: [320, 360, 390],
  '/thanh-toan': [320, 360, 390], '/uu-dai': [320, 360, 390], '/thong-tin/huong-dan': [320, 360, 390], '/thong-tin/giao-hang': [320, 360, 390], '/thong-tin/doi-tra': [320, 360, 390] };
const chrome = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p => p && existsSync(p));
if (!chrome || !existsSync(dist)) {
  console.error(chrome ? 'Chưa có bản build. Chạy npx ng build trước.' : 'Không tìm thấy Chrome. Đặt CHROME_PATH.');
  process.exit(1);
}

const data = name => JSON.parse(readFileSync(join(root, 'public/data', `${name}.json`), 'utf8'));
const products = data('products'), fish = products.find(p => p.id === 'p-0053');
const user = { id: 'u', fullName: 'Nguyễn Thị Khánh Huyền', email: 'khach@example.com', phone: '0900000001', address: '12 Lê Lợi, Quận 1', role: 'customer', isActive: true };
const cart = { items: [{ productId: fish.id, quantity: 1, unitPrice: 37500, lineTotal: 37500, product: fish }], subtotal: 37500, shippingFee: 20000, productDiscount: 0, shippingDiscount: 0, discount: 0, total: 57500, voucherCode: null };
const slots = ['9:00–11:00', '12:00–14:00', '16:00–18:00', '18:00–20:00'].map((time, i) => ({ value: `s${i}`, day: 'tomorrow', dayLabel: 'Ngày mai, Thứ Tư 30/12', time, label: time }));
const api = { 'auth/session': { user, csrfToken: 'x' }, products, categories: data('categories'), vouchers: data('vouchers'), recipes: data('recipes'), ingredients: data('ingredients'), 'ingredient-products': data('ingredient-product-map'), stores: data('stores'),
  cart, 'delivery-slots': slots, 'payments/methods': { cod: true, vnpay: true, bank: true }, 'users/me/vouchers': [], 'users/me/orders': { items: [], page: 1, pageSize: 100, total: 0 }, [`products/${fish.id}`]: fish, [`products/slug/${fish.slug}`]: fish,
  [`products/${fish.id}/reviews`]: { items: [], total: 0, average: 0, count: 0, distribution: {} }, [`products/${fish.id}/reviews/me`]: { canReview: false, review: null } };
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.startsWith('/api/')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(api[path.slice(5)] ?? [])); }
  const file = join(dist, path), index = existsSync(join(dist, 'index.html')) ? 'index.html' : 'index.csr.html';
  const send = extname(path) && existsSync(file) ? file : join(dist, index);
  res.setHeader('Content-Type', types[extname(send)] ?? 'application/octet-stream'); res.end(readFileSync(send));
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;

const profile = mkdtempSync(join(tmpdir(), 'fm-layout-'));
const browser = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const port = await new Promise((done, fail) => { let text = ''; browser.stderr.on('data', x => { text += x; const m = /ws:\/\/127\.0\.0\.1:(\d+)\//.exec(text); if (m) done(m[1]); }); browser.on('exit', () => fail(new Error(`Chrome không chạy được: ${text.slice(-300)}`))); });
const tab = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page');
const socket = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise(done => { socket.onopen = done; });
let seq = 0; const waiting = new Map();
socket.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { waiting.get(m.id)(m); waiting.delete(m.id); } };
const send = (method, params = {}) => new Promise((done, fail) => { const id = ++seq; waiting.set(id, m => m.error ? fail(new Error(m.error.message)) : done(m.result)); socket.send(JSON.stringify({ id, method, params })); });
const run = async expression => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'lỗi trong trang'); return r.result.value; };

/** Chạy trong trang. Trả về các dòng chữ nằm ngoài khung nhìn thấy. */
function clipped() {
  // Dải chữ chạy và vòng chọn quầy cố ý để chữ đi ra ngoài khung; .sr chỉ dành cho trình đọc màn hình.
  const SKIP = '.marquee, .ac, [class^="ac-"], fm-aisle-carousel, .sr, svg, script, style, [hidden], .f-mark, dialog:not([open])';
  const out = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode, text = node.data.trim(), el = node.parentElement;
    if (!text || el.closest(SKIP) || !el.checkVisibility({ visibilityProperty: true })) continue;
    let left = 0, right = innerWidth, skip = false;
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (/auto|scroll/.test(s.overflowX) || s.textOverflow === 'ellipsis') { skip = true; break; } // khách cuộn được, hoặc cố ý rút gọn
      if (/hidden|clip/.test(s.overflowX)) { const b = a.getBoundingClientRect(); left = b.left; right = b.right; break; }
    }
    if (skip) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    for (const r of range.getClientRects()) if (r.width > 1 && (r.left < left - 1 || r.right > right + 1)) { out.push(`"${text.slice(0, 60)}" rộng ${Math.round(r.width)}px, từ ${Math.round(r.left - left)} tới ${Math.round(r.right - left)} trong khung ${Math.round(right - left)}px`); break; }
  }
  return out;
}

let bad = 0;
try {
  await send('Page.enable');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const [only, width] = process.argv.slice(2);
  for (const [page, widths] of Object.entries(only ? { [only]: [Number(width) || 360] } : PAGES)) for (const w of widths) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: base + page });
    const ready = await run(`new Promise(async done => { for (let i = 0; i < 80; i++) { await new Promise(r => setTimeout(r, 100)); if (document.readyState === 'complete' && document.querySelector('main h1') && !document.querySelector('fm-page-skeleton')) { await document.fonts.ready; await new Promise(r => setTimeout(r, 400)); return done(location.pathname); } } done(''); })`);
    if (ready !== page) throw new Error(`${page}: trang không mở được (đang ở "${ready}")`);
    const lines = await run(`(${clipped})()`);
    bad += lines.length;
    console.log(`${lines.length ? 'LỖI' : 'ok '} ${page} ${w}px`); lines.forEach(l => console.log(`      ${l}`));
  }
} finally { socket.close(); browser.kill(); server.close(); await new Promise(r => setTimeout(r, 300)); try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome còn giữ file, thư mục tạm tự dọn sau */ } }
console.log(bad ? `\n${bad} chỗ chữ bị cắt.` : '\nKhông có chữ nào bị cắt.');
process.exit(bad ? 1 : 0);
