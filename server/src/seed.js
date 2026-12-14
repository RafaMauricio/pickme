// Dados de demonstração para desenvolvimento local
import bcrypt from 'bcryptjs';
import { db } from './db.js';

const insert = db.prepare(
  'INSERT OR IGNORE INTO employees (employee_number, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)'
);
insert.run('0001', 'Administrador', 'admin@pickme.local', bcrypt.hashSync('admin1234', 10), 'admin');
insert.run('1001', 'Funcionário Teste', 'teste@pickme.local', bcrypt.hashSync('teste1234', 10), 'employee');
console.log('Seed concluído: 0001 / admin1234 (admin), 1001 / teste1234');

if (!db.prepare('SELECT 1 FROM locations LIMIT 1').get()) {
  db.prepare('INSERT INTO locations (name, latitude, longitude, radius_m) VALUES (?, ?, ?, ?)')
    .run('Escritório (exemplo)', 38.7075, -9.1364, 150);
  console.log('Local de exemplo criado: Escritório (exemplo), raio 150 m');
}
