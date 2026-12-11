'use strict';
const express = require('express');
const db = require('../db');
const Report = require('../models/ESGReport');
const calc = require('../services/CarbonCalculator');
const router = express.Router();
const bad = (res, msg, s = 400) => res.status(s).json({ ok: false, error: msg });

router.post('/generate', async (req, res, next) => {
  try {
    if (req.session.user.role !== 'admin') return bad(res, '需要管理員權限', 403);
    const r = await calc.generateESGReport();
    if (!r.ok) return res.status(r.status || 400).json({ ok: false, error: r.error, total_orders: r.total_orders, report_no: r.report_no });
    res.status(201).json({ ok: true, report: r.report });
  } catch (e) { next(e); }
});
router.get('/reports', (req, res) => res.json({ ok: true, reports: Report.list(db) }));
router.get('/reports/:id', (req, res) => {
  const r = Report.get(db, req.params.id);
  if (!r || r.deleted_at) return bad(res, '找不到報告', 404);
  res.json({ ok: true, report: r });
});
router.delete('/reports/:id', (req, res) => {
  const r = Report.get(db, req.params.id);
  if (!r || r.deleted_at) return bad(res, '找不到報告', 404);
  res.json({ ok: true, report: Report.softDelete(db, req.params.id) });
});
module.exports = router;
