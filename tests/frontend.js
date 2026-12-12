'use strict';
// Frontend load smoke test: execute public/app.js in a stub DOM and fail on
// ReferenceError / TDZ errors during initialisation (regression: 2026-12-12
// spliced loadDash definition broke the whole page while backend tests passed).
const fs = require('fs');
const vm = require('vm');
const path = require('path');

function makeEl() {
  const el = {
    style: {}, dataset: {}, value: '', textContent: '', innerHTML: '', className: '',
    disabled: false,
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener() {}, click() {}, reset() {},
    querySelectorAll: () => [], querySelector: () => makeEl(),
  };
  return el;
}
const els = {};
const sandbox = {
  console,
  setTimeout,
  location: { href: '' },
  document: {
    getElementById: (id) => (els[id] ||= makeEl()),
    querySelectorAll: () => [],
    querySelector: () => makeEl(),
  },
  fetch: async (url) => ({
    ok: true, status: 200,
    json: async () => url.includes('/auth/me')
      ? { ok: true, user: { username: 'admin', role: 'admin' } }
      : url.includes('/dashboard')
        ? { ok: true, total_orders: 500, total_routes: 0, total_distance_km: 0, total_emission_kg: 0, total_reduction_kg: 0 }
        : { ok: true, estimates: [], orders: [], drivers: [], routes: [], reports: [], factors: [] },
  }),
  L: undefined,
  confirm: () => true,
};
sandbox.window = sandbox;
vm.createContext(sandbox);
const code = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
try {
  vm.runInContext(code, sandbox, { filename: 'app.js' });
} catch (e) {
  console.error('FAIL: app.js threw during initialisation:', e.message);
  process.exit(1);
}
setTimeout(() => {
  if (!els.cards || !els.cards.innerHTML.includes('總減碳')) {
    console.error('FAIL: dashboard cards were not rendered after init');
    process.exit(1);
  }
  console.log('PASS: app.js initialises without ReferenceError and renders dashboard cards');
}, 50);
