'use strict';
function find(db, a, b) {
  return db.prepare('SELECT * FROM road_network_matrix WHERE from_lat=? AND from_lng=? AND to_lat=? AND to_lng=?')
    .get(a.lat, a.lng, b.lat, b.lng);
}
function save(db, a, b, distance_km, duration_min) {
  db.prepare('INSERT INTO road_network_matrix(from_lat,from_lng,to_lat,to_lng,distance_km,duration_min,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(a.lat, a.lng, b.lat, b.lng, distance_km, duration_min, new Date().toISOString());
}
module.exports = { find, save };

/** Great-circle distance in km. */
function haversine(a, b) {
  const R = 6371, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
module.exports.haversine = haversine;
