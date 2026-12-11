'use strict';
const express = require('express');
const db = require('../db');
const Factor = require('../models/CarbonFactor');
const Estimate = require('../models/CarbonEstimate');
const calc = require('../services/CarbonCalculator');

const bad = (res, msg, s = 400) => res.status(s).json({ ok: false, error: msg });
const admin = (req, res, next) => (req.session.user.role === 'admin' ? next() : bad(res, '需要管理員權限', 403));

const router = express.Router();
router.post('/estimate', async (req, res, next) => {
  try {
    const id = req.body?.route_id;
    if (id == null) return bad(res, 'route_id 必填');
    res.json({ ok: true, estimate: await calc.estimateByRouteId(id) });
  } catch (e) { next(e); }
});
router.get('/estimates', (req, res) => res.json({ ok: true, estimates: Estimate.list(db) }));
router.delete('/estimates/:id', (req, res) => {
  const e = Estimate.get(db, req.params.id);
  if (!e || e.deleted_at) return bad(res, '找不到估算紀錄', 404);
  res.json({ ok: true, estimate: Estimate.softDelete(db, req.params.id) });
});
router.get('/dashboard', (req, res) => res.json({ ok: true, ...calc.dashboard() }));

// Factors (mounted at /api/factors)
const factors = express.Router();
factors.get('/', (req, res) => res.json({ ok: true, factors: Factor.list(db) }));
factors.post('/', admin, (req, res) => {
  const errs = Factor.validate(req.body || {});
  if (errs.length) return bad(res, errs.join('；'));
  res.status(201).json({ ok: true, factor: Factor.create(db, req.body) });
});
factors.put('/:id', admin, (req, res) => {
  if (!Factor.get(db, req.params.id)) return bad(res, '找不到碳排係數', 404);
  const errs = Factor.validate(req.body || {}, true);
  if (errs.length) return bad(res, errs.join('；'));
  res.json({ ok: true, factor: Factor.update(db, req.params.id, req.body) });
});
factors.delete('/:id', admin, (req, res) => {
  if (!Factor.get(db, req.params.id)) return bad(res, '找不到碳排係數', 404);
  res.json({ ok: true, factor: Factor.deactivate(db, req.params.id) });
});
router.factors = factors;
module.exports = router;
