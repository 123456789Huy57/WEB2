// Tạo tài khoản quản trị riêng cho nhóm. Cần có trước khi dùng trang quản trị thật, vì tài khoản demo hiện công khai ở
// trang đăng nhập chỉ xem được.
//   npm run create:admin              chỉ xem: đang có những tài khoản quản trị nào
//   npm run create:admin -- --apply   hỏi thông tin rồi tạo tài khoản
// Mật khẩu chỉ nhập từ bàn phím, không hiện ra, không nhận qua dòng lệnh (dòng lệnh bị lưu lại trong lịch sử terminal).
const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const env = require('../src/config/env');
const { connectDatabase, disconnectDatabase, getDatabase } = require('../src/config/database');
const { isDemoAdmin } = require('../src/config/demo');
const { mask } = require('../src/middleware/demo-readonly');
const v = require('../src/lib/validation');

const users = () => getDatabase().collection('users');

async function listAdmins() {
  const admins = await users().find({ role: 'admin' }, { projection: { _id: 0, email: 1, fullName: 1, isActive: 1 } }).toArray();
  return admins.map(a => ({ ...mask(a), demo: isDemoAdmin(a) }));
}

async function createAdmin({ email, phone, fullName, password }) {
  const user = { email: v.email(email), phone: v.phone(phone), fullName: v.text(fullName, 'Họ tên', 2, 100) };
  if (isDemoAdmin(user)) throw new Error('Email này là của tài khoản demo chỉ xem. Dùng email khác.');
  v.password(password);
  if (password.length < 12) throw new Error('Mật khẩu quản trị cần ít nhất 12 ký tự.');
  if (await users().findOne({ $or: [{ email: user.email }, { phone: user.phone }] })) throw new Error('Email hoặc số điện thoại đã có tài khoản. Không sửa gì.');
  const id = `u-${randomUUID()}`, now = new Date().toISOString();
  await users().insertOne({ _id: id, id, ...user, passwordHash: await bcrypt.hash(password, 12), address: '', role: 'admin', isActive: true, authVersion: 0, createdAt: now, updatedAt: now });
  return id;
}

/** Đọc một dòng từ bàn phím; hidden thì không hiện ký tự nào. */
function ask(question, { hidden = false } = {}) {
  const { stdin, stdout } = process;
  return new Promise((resolve, reject) => {
    let text = '';
    stdout.write(question);
    const finish = fn => { stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData); stdout.write('\n'); fn(); };
    const onData = chunk => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return finish(() => resolve(text));
        if (ch === '\u0003') return finish(() => reject(new Error('Đã dừng, chưa tạo gì.')));
        if (ch === '\u007f' || ch === '\b') { if (text && !hidden) stdout.write('\b \b'); text = [...text].slice(0, -1).join(''); }
        else if (ch >= ' ') { text += ch; if (!hidden) stdout.write(ch); }
      }
    };
    stdin.setEncoding('utf8'); stdin.setRawMode(true); stdin.resume(); stdin.on('data', onData);
  });
}

async function main(args) {
  const apply = args.includes('--apply');
  if (args.some(a => a !== '--apply')) throw new Error('Script chỉ nhận --apply. Email và mật khẩu nhập từ bàn phím khi được hỏi.');
  if (!env.mongodbUri) throw new Error('Chưa có MONGODB_URI trong backend/.env.');
  if (apply && !process.stdin.isTTY) throw new Error('Chạy trực tiếp trong terminal để nhập mật khẩu từ bàn phím.');
  await connectDatabase(env.mongodbUri, env.mongodbDb);
  const admins = await listAdmins();
  console.log(`Database: ${getDatabase().databaseName}`);
  console.log(`Tài khoản quản trị đang có: ${admins.length}`);
  for (const a of admins) console.log(`   ${a.email}  ${a.demo ? 'demo, chỉ xem' : 'đầy đủ quyền'}${a.isActive === false ? ', đã khóa' : ''}`);
  if (!apply) return console.log('Chưa tạo gì. Thêm --apply để tạo tài khoản mới.');
  const email = await ask('Email: '), phone = await ask('Số điện thoại: '), fullName = await ask('Họ tên: ');
  const password = await ask('Mật khẩu (ít nhất 12 ký tự, không hiện khi gõ): ', { hidden: true });
  if (password !== await ask('Nhập lại mật khẩu: ', { hidden: true })) throw new Error('Hai lần nhập mật khẩu khác nhau. Chưa tạo gì.');
  await createAdmin({ email, phone, fullName, password });
  console.log('Đã tạo tài khoản quản trị. Đăng nhập thử ở trang /dang-nhap.');
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => { console.error('LỖI:', error.codeName ? error.codeName : error.message); process.exitCode = 1; }).finally(disconnectDatabase);
}
module.exports = { createAdmin, listAdmins };
