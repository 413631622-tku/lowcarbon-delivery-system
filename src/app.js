'use strict';
const path = require('node:path');
const express = require('express');
const session = require('express-session');
require('./db');

const PUB = path.join(__dirname, '..', 'public');
const app = express();
app.use(express.json());
app.use(session({
  secret: process.env.SESSION_SECRET || 'change-me-in-production',
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax' },
}));

const authed = (req) => !!req.session.user;
app.get(['/', '/index.html'], (req, res) =>
  res.sendFile(path.join(PUB, authed(req) ? 'index.html' : 'login.html')));
app.use(express.static(PUB, { index: false }));

app.use('/api/auth', require('./routes/auth'));
app.use('/api', (req, res, next) => (authed(req) ? next() : res.status(401).json({ ok: false, error: '尚未登入' })));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/drivers', require('./routes/drivers'));
app.use('/api/routes', require('./routes/routes'));
const carbon = require('./routes/carbon');
app.use('/api/carbon', carbon);
app.use('/api/factors', carbon.factors);
app.use('/api/esg', require('./routes/esg'));

app.use('/api', (req, res) => res.status(404).json({ ok: false, error: '找不到 API' }));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status === 500) console.error(err);
  res.status(status).json({ ok: false, error: status === 500 ? '伺服器錯誤' : err.message });
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Server listening on http://localhost:${port}`));
}
module.exports = app;
