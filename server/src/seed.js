import bcrypt from 'bcryptjs';
import { db } from './db.js';

const users = [
  { n: '0001', name: 'Administrador', email: 'admin@pickme.local', pw: 'admin1234', role: 'admin' },
  { n: '1001', name: 'Funcionário Teste', email: 'teste@pickme.local', pw: 'teste1234', role: 'employee' },
];
const insert = db.prepare(
  'INSERT OR IGNORE INTO employees (employee_number, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)'
);
for (const u of users) insert.run(u.n, u.name, u.email, bcrypt.hashSync(u.pw, 10), u.role);
console.log('Seed concluído:', users.map((u) => `${u.n} / ${u.pw}`).join(', '));
