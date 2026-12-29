// Tài liệu quy tắc và sơ đồ phải khớp code: tên hàm, tên test và các bước chuyển trạng thái.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { TRANSITIONS } = require('../src/config/commerce');
const root = path.join(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('quy-tac-dat-hang.md: mỗi quy tắc trỏ tới hàm và test đang có thật', () => {
  const doc = read('docs/quy-tac-dat-hang.md');
  const rows = [...doc.matchAll(/^\| ((?:DH|CK)-\d\d) \| .+? \| `([^`]+)` › `(\w+)` \| `([^`]+)` › "(.+)" \|$/gm)];
  assert.equal(rows.length, (doc.match(/^\| (DH|CK)-\d\d /gm) || []).length, 'mọi dòng trong bảng phải đúng mẫu');
  assert.ok(rows.length >= 10);
  for (const [, code, file, fn, testFile, name] of rows) {
    assert.match(read(file), new RegExp(`function ${fn}\\b`), `${code}: không thấy hàm ${fn}`);
    assert.ok(read(`backend/tests/${testFile}`).includes(`'${name}'`), `${code}: không thấy test "${name}"`);
    assert.ok(doc.includes(`**${code}. `), `${code}: thiếu tiêu chí chấp nhận`);
  }
});

test('so-do-xu-ly-don.md: các bước chuyển trạng thái đúng bằng TRANSITIONS', () => {
  const block = read('docs/so-do-xu-ly-don.md').match(/stateDiagram-v2([\s\S]*?)```/)[1];
  const drawn = [...block.matchAll(/^ {2}(\w+) --> (\w+)/gm)].map(m => `${m[1]} ${m[2]}`).sort();
  assert.deepEqual(drawn, Object.entries(TRANSITIONS).flatMap(([from, list]) => list.map(to => `${from} ${to}`)).sort());
});

test('tài liệu trong repo không dẫn tới file không có', () => {
  for (const file of ['README.md', ...fs.readdirSync(path.join(root, 'docs')).filter(f => f.endsWith('.md')).map(f => `docs/${f}`)]) {
    for (const [, link] of read(file).matchAll(/\]\((?!https?:|#)([^)#]+)/g)) assert.ok(fs.existsSync(path.join(root, path.dirname(file), link)), `${file} -> ${link}`);
  }
});
