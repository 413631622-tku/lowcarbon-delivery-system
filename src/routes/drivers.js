'use strict';
const express = require('express');
const db = require('../db');
const Driver = require('../models/DeliveryDriver');
const router = express.Router();
const bad = (res, msg, s = 400) => res.status(s).json({ ok: false, error: msg });

router.get('/', (req, res) => res.json({ ok: true, drivers: Driver.list(db) }));
router.post('/', (req, res) => {
  const errs = Driver.validate(req.body || {});
  if (errs.length) return bad(res, errs.join('；'));
  res.status(201).json({ ok: true, driver: Driver.create(db, req.body) });
});
router.put('/:id', (req, res) => {
  if (!Driver.get(db, req.params.id)) return bad(res, '找不到外送員', 404);
  const errs = Driver.validate(req.body || {}, true);
  if (errs.length) return bad(res, errs.join('；'));
  res.json({ ok: true, driver: Driver.update(db, req.params.id, req.body) });
});
router.delete('/:id', (req, res) => {
  if (!Driver.get(db, req.params.id)) return bad(res, '找不到外送員', 404);
  if (Driver.hasEstimate(db, req.params.id)) return bad(res, '此外送員的路線已有碳排估算紀錄，不可刪除');
  Driver.remove(db, req.params.id);
  res.json({ ok: true });
});
module.exports = router;
