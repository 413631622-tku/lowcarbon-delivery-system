'use strict';
const express = require('express');
const db = require('../db');
const Order = require('../models/SimulatedOrder');
const router = express.Router();
const bad = (res, msg, s = 400) => res.status(s).json({ ok: false, error: msg });

router.get('/', (req, res) => res.json({ ok: true, orders: Order.list(db) }));
router.post('/', (req, res) => {
  const errs = Order.validate(req.body || {});
  if (errs.length) return bad(res, errs.join('；'));
  res.status(201).json({ ok: true, order: Order.create(db, req.body) });
});
router.get('/:id', (req, res) => {
  const o = Order.get(db, req.params.id);
  if (!o) return bad(res, '找不到訂單', 404);
  res.json({ ok: true, order: o });
});
router.put('/:id', (req, res) => {
  if (!Order.get(db, req.params.id)) return bad(res, '找不到訂單', 404);
  const errs = Order.validate(req.body || {}, true);
  if (errs.length) return bad(res, errs.join('；'));
  res.json({ ok: true, order: Order.update(db, req.params.id, req.body) });
});
router.delete('/:id', (req, res) => {
  if (!Order.get(db, req.params.id)) return bad(res, '找不到訂單', 404);
  if (Order.hasEstimate(db, req.params.id)) return bad(res, '此訂單已有碳排估算紀錄，不可刪除');
  if (Order.inRoute(db, req.params.id)) return bad(res, '此訂單已被路線引用，不可刪除（請先取消該路線）');
  try { Order.remove(db, req.params.id); } catch (e) { return bad(res, '此訂單仍被路線引用，不可刪除'); }
  res.json({ ok: true });
});
module.exports = router;
