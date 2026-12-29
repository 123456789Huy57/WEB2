import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { AREA, SAME_DAY, SAME_DAY_UNTIL, SHORT, SLOT_TIMES } from '../src/app/core/delivery.ts';

// Khung giờ thật của server, không chép lại.
const server = createRequire(import.meta.url)('../../backend/src/modules/orders/delivery.js') as { SLOTS: [number, number][]; slotsFor(now: Date): { day: 'today' | 'tomorrow'; time: string }[] };
const src = new URL('../src/', import.meta.url);

test('lời hứa "đặt trước 17:00, nhận trong ngày" đúng với khung giờ của server ở mọi phút của mọi ngày trong tuần', () => {
  assert.deepEqual(SLOT_TIMES, server.SLOTS.map(([a, b]) => `${a}:00–${b}:00`));
  const [h, m] = SAME_DAY_UNTIL.split(':').map(Number), until = h * 60 + m;
  for (let day = 0; day < 7; day++) for (let min = 0; min < 1440; min++) {
    const at = new Date(Date.parse('2027-01-04T00:00:00+07:00') + (day * 1440 + min) * 60000);
    const today = server.slotsFor(at).some(s => s.day === 'today');
    if (min < until) assert.ok(today, `${at.toISOString()} phải còn khung hôm nay`);
    if (min > until) assert.ok(!today, `${at.toISOString()} không còn khung hôm nay`);
  }
  const today = (time: string) => server.slotsFor(new Date(`2026-12-29T${time}:00+07:00`)).some(s => s.day === 'today');
  assert.deepEqual([today('16:59'), today('17:00'), today('17:01')], [true, true, false]);
});

test('không trang nào còn hứa kiểu cũ; chữ tĩnh trong index.html khớp câu chung', () => {
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(f => /\.(ts|html)$/.test(f));
  assert.ok(files.length > 50);
  const old = /1\s*[–-]\s*2\s*(giờ|ngày)|trước 16:00|toàn TP\.HCM|Tỉnh lân cận|khoảng cách giao|theo khoảng cách|Ví MoMo|trước (bữa )?tối|giao ngay|không cần (tạo )?tài khoản\./i;
  for (const f of files) { const hit = old.exec(readFileSync(new URL(f.replaceAll('\\', '/'), src), 'utf8')); assert.equal(hit?.[0], undefined, f); }
  const index = readFileSync(new URL('index.html', src), 'utf8');
  assert.ok(index.includes(SAME_DAY));
  assert.equal(index.split(SHORT).length - 1, 3, 'mô tả trang, thanh trên cùng và khung chờ');
  assert.ok(index.includes(AREA));
  // Tiêu đề tab: chữ tĩnh lúc mở và tiêu đề của route trang chủ phải là một câu.
  const title = /<title>(.+)<\/title>/.exec(index)![1];
  assert.match(title, /nhận trong ngày$/);
  assert.ok(readFileSync(new URL('app/app.routes.ts', src), 'utf8').includes(`title: '${title}'`));
});
