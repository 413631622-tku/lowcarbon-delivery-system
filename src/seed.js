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
// Urban-grid-only simulated areas: three flat, dense Taipei street grids.
// A single city-centre rectangle (lat 25.03-25.10, lng 121.50-121.58) still
// covered the Yuanshan / Jiantan Mountain / Martyrs' Shrine green, the
// Keelung River riverside parks and the east/north hills: 80 of 500 seeded
// orders had a store or recipient in the rough Yuanshan box
// (lat 25.075-25.095, lng 121.515-121.55), where OSRM has no delivery road
// to snap to, so the drawn route never reached the marker (user-reported).
// The three rectangles below have similar areas and avoid those green /
// mountain / river / airport areas; recipients are clamped into their own
// store's rectangle, so a recipient cannot drift into a mountain either.
// No network calls at seed time; selection uses the same seeded RNG, so a
// fresh seed is deterministic.
const AREAS = [
  { name: 'Zhongshan/Datong', lat: [25.045, 25.068], lng: [121.512, 121.535] },
  { name: 'Songshan/Zhongxiao', lat: [25.040, 25.058], lng: [121.540, 121.570] },
  { name: "Da'an/Xinyi", lat: [25.035, 25.050], lng: [121.530, 121.565] },
];
// Pick a point with exactly two RNG draws (same draw count as the old
// lat/lng pair): the first draw chooses the rectangle by its integer part
// and the latitude by its fractional part, so the seeded status sequence
// (395 delivered / 55 assigned / 50 pending) is unchanged.
const pickPoint = () => {
  const u = rnd(), v = rnd();
  const idx = Math.min(AREAS.length - 1, Math.floor(u * AREAS.length));
  const area = AREAS[idx];
  const round6 = (x) => Math.round(x * 1e6) / 1e6;
  return {
    area,
    lat: round6(area.lat[0] + (u * AREAS.length - idx) * (area.lat[1] - area.lat[0])),
    lng: round6(area.lng[0] + v * (area.lng[1] - area.lng[0])),
  };
};
const now = new Date().toISOString();

const run = db.transaction(() => {
  let orders = 0, drivers = 0, factors = 0;
  const insO = db.prepare(`INSERT INTO simulated_orders(order_no,store_name,store_lat,store_lng,recipient_name,recipient_lat,recipient_lng,status,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`);
  for (let n = 1; n <= 500; n++) {
    // always draw RNG so data is identical regardless of what already exists
    const { area, lat: sLat, lng: sLng } = pickPoint();
    const p = rnd();
    // Recipient is near its own store (within ~1.5 km), as in real delivery,
    // and is clamped into the store's own urban rectangle so it cannot
    // drift into a mountain/park/river area.
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const rLat = clamp(sLat + (rnd() - 0.5) * 0.024, ...area.lat);
    const rLng = clamp(sLng + (rnd() - 0.5) * 0.024, ...area.lng);
    const status = p < 0.8 ? 'delivered' : p < 0.9 ? 'pending' : 'assigned';
    const no = `SIM-${String(n).padStart(5, '0')}`;
    if (db.prepare('SELECT 1 FROM simulated_orders WHERE order_no=?').get(no)) continue;
    insO.run(no, `模擬店家 ${n}`, sLat, sLng, `模擬收件人 ${n}`, rLat, rLng, status, now);
    orders++;
  }
  const insD = db.prepare('INSERT INTO delivery_drivers(name,phone,vehicle,current_lat,current_lng,status,created_at) VALUES(?,?,?,?,?,?,?)');
  'ABCDE'.split('').forEach((c, i) => {
    const name = `模擬外送員 ${c}`;
    const { lat, lng } = pickPoint();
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
