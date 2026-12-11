'use strict';
const express = require('express');
const db = require('../db');
const User = require('../models/User');
const router = express.Router();

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password)
    return res.status(400).json({ ok: false, error: '請輸入帳號與密碼' });
  const u = User.verify(db, username, password);
  if (!u) return res.status(401).json({ ok: false, error: '帳號或密碼錯誤' });
  // Regenerate the session id on login (session fixation protection).
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ ok: false, error: '伺服器錯誤' });
    req.session.user = { username: u.username, role: u.role };
    res.json({ ok: true, user: req.session.user });
  });
});
router.post('/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
router.get('/me', (req, res) => {
  if (!req.session.user) return res.status(401).json({ ok: false, error: '尚未登入' });
  res.json({ ok: true, user: req.session.user });
});
module.exports = router;
