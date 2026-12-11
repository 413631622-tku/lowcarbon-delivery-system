'use strict';
const crypto = require('node:crypto');

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}
function createUser(db, username, password, role) {
  const salt = crypto.randomBytes(16).toString('hex');
  return db.prepare('INSERT INTO users(username,password_hash,salt,role,created_at) VALUES(?,?,?,?,?)')
    .run(username, hashPassword(password, salt), salt, role, new Date().toISOString());
}
function ensureDemoUsers(db) {
  const demo = [['admin', 'admin123', 'admin'], ['demo', 'demo123', 'user']];
  for (const [u, p, r] of demo) {
    if (!db.prepare('SELECT 1 FROM users WHERE username=?').get(u)) createUser(db, u, p, r);
  }
}
function verify(db, username, password) {
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(username);
  if (!u) return null;
  const a = Buffer.from(hashPassword(password, u.salt), 'hex');
  const b = Buffer.from(u.password_hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return { id: u.id, username: u.username, role: u.role };
}
module.exports = { hashPassword, createUser, ensureDemoUsers, verify };
