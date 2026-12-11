'use strict';
const db = require('./db'); // also creates schema + demo users
const Factor = require('./models/CarbonFactor');

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(413631622);
const between = (a, b) => Math.round((a + rnd() * (b - a)) * 1e6) / 1e6;
const LAT = [25.02, 25.30], LNG = [121.40, 121.57];
const now = new Date().toISOString();

const run = db.transaction(() => {
  let orders = 0, drivers = 0, factors = 0;
  const insO = db.prepare(`INSERT INTO simulated_orders(order_no,store_name,store_lat,store_lng,recipient_name,recipient_lat,recipient_lng,status,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`);
  for (let n = 1; n <= 500; n++) {
    // always draw RNG so data is identical regardless of what already exists
    const sLat = between(...LAT), sLng = between(...LNG), p = rnd();
    // Recipient is near its own store (within ~2 km), as in real delivery.
    // (Previously store and recipient were independent random points across
    // the whole area, giving unrealistic ~15 km direct legs.)
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const rLat = clamp(sLat + (rnd() - 0.5) * 0.04, ...LAT);
    const rLng = clamp(sLng + (rnd() - 0.5) * 0.04, ...LNG);
    const status = p < 0.8 ? 'delivered' : p < 0.9 ? 'pending' : 'assigned';
    const no = `SIM-${String(n).padStart(5, '0')}`;
    if (db.prepare('SELECT 1 FROM simulated_orders WHERE order_no=?').get(no)) continue;
    insO.run(no, `模擬店家 ${n}`, sLat, sLng, `模擬收件人 ${n}`, rLat, rLng, status, now);
    orders++;
  }
  const insD = db.prepare('INSERT INTO delivery_drivers(name,phone,vehicle,current_lat,current_lng,status,created_at) VALUES(?,?,?,?,?,?,?)');
  'ABCDE'.split('').forEach((c, i) => {
    const name = `模擬外送員 ${c}`;
    const lat = between(...LAT), lng = between(...LNG);
    if (db.prepare('SELECT 1 FROM delivery_drivers WHERE name=?').get(name)) return;
    insD.run(name, `0900-000-00${i}`, '燃油機車', lat, lng, i % 2 === 0 ? 'available' : 'busy', now);
    drivers++;
  });
  for (const f of Factor.DEFAULTS) {
    if (db.prepare('SELECT 1 FROM carbon_factors WHERE name=?').get(f.name)) continue;
    Factor.create(db, f); factors++;
  }
  return { orders, drivers, factors };
});

const r = run();
const c = (t) => db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
console.log(`Seed done. inserted: orders=${r.orders}, drivers=${r.drivers}, factors=${r.factors}`);
console.log(`Totals: orders=${c('simulated_orders')}, drivers=${c('delivery_drivers')}, factors=${c('carbon_factors')}, users=${c('users')}`);
