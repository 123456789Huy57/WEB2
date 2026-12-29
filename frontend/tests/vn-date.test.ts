import test from 'node:test';
import assert from 'node:assert/strict';
import { vnDay } from '../src/app/core/vn-date.ts';

test('ngày theo giờ Việt Nam: 6 giờ sáng 01/01/2027 không bị tính là 31/12; cộng ngày qua tháng, qua năm', () => {
  const sixAm = Date.parse('2027-01-01T06:00:00+07:00');
  assert.equal(new Date(sixAm).toISOString().slice(0, 10), '2026-12-31', 'cách cũ cho ngày hôm qua');
  assert.equal(vnDay(0, sixAm), '2027-01-01');
  assert.equal(vnDay(30, sixAm), '2027-01-31');
  assert.equal(vnDay(1, Date.parse('2026-12-31T23:59:00+07:00')), '2027-01-01');
  assert.ok(vnDay(0, sixAm) <= vnDay(30, sixAm));
});
