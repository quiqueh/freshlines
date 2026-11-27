// Solar position. Pure JS, no imports: runs in Node tests and in the browser.
//
// Algorithm: NOAA General Solar Position (the one behind the NOAA solar calculator
// spreadsheet, after Meeus, "Astronomical Algorithms"). Accuracy ~0.01° for years
// 1800–2100, which is far below anything visible on screen.
//
// Angles in degrees. Azimuth: 0 = north, 90 = east, clockwise (same convention as
// resort.json heading_deg). Elevation includes standard atmospheric refraction.

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

function mod(a, n) { return ((a % n) + n) % n; }

/** NOAA solar position for a JS Date (an absolute instant) at lat/lon (deg, east +). */
export function solarPosition(date, latDeg, lonDeg) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const T = (jd - 2451545) / 36525; // Julian centuries since J2000.0

  const L0 = mod(280.46646 + T * (36000.76983 + T * 0.0003032), 360); // geom. mean longitude
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);           // mean anomaly
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);      // orbit eccentricity
  const Mr = M * RAD;
  const C = Math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T))
          + Math.sin(2 * Mr) * (0.019993 - 0.000101 * T)
          + Math.sin(3 * Mr) * 0.000289;                              // equation of centre
  const trueLong = L0 + C;
  const omega = (125.04 - 1934.136 * T) * RAD;
  const appLong = trueLong - 0.00569 - 0.00478 * Math.sin(omega);    // apparent longitude
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = (eps0 + 0.00256 * Math.cos(omega)) * RAD;              // corrected obliquity

  const decl = Math.asin(Math.sin(eps) * Math.sin(appLong * RAD));

  const y = Math.tan(eps / 2) ** 2;
  const L0r = L0 * RAD;
  const eqTime = 4 * DEG * (
    y * Math.sin(2 * L0r)
    - 2 * e * Math.sin(Mr)
    + 4 * e * y * Math.sin(Mr) * Math.cos(2 * L0r)
    - 0.5 * y * y * Math.sin(4 * L0r)
    - 1.25 * e * e * Math.sin(2 * Mr)
  ); // minutes

  // True solar time from UTC (the Date is an absolute instant, so no timezone needed here).
  const minutesUTC = mod(date.getTime() / 60000, 1440);
  const tst = mod(minutesUTC + eqTime + 4 * lonDeg, 1440);
  const hourAngle = tst / 4 < 0 ? tst / 4 + 180 : tst / 4 - 180; // deg, 0 at solar noon

  const lat = latDeg * RAD;
  const ha = hourAngle * RAD;
  const cosZ = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
  const zenith = Math.acos(Math.min(1, Math.max(-1, cosZ)));
  const geomElevation = 90 - zenith * DEG;

  // Azimuth, clockwise from north (NOAA formulation).
  let azimuth;
  const denom = Math.cos(lat) * Math.sin(zenith);
  if (Math.abs(denom) > 1e-9) {
    let c = (Math.sin(lat) * Math.cos(zenith) - Math.sin(decl)) / denom;
    c = Math.min(1, Math.max(-1, c));
    const a = Math.acos(c) * DEG;
    azimuth = hourAngle > 0 ? mod(a + 180, 360) : mod(540 - a, 360);
  } else {
    azimuth = latDeg > 0 ? 180 : 0;
  }

  return {
    elevation: geomElevation + refraction(geomElevation),
    geometricElevation: geomElevation,
    azimuth,
    declination: decl * DEG,
    equationOfTime: eqTime,
    hourAngle,
  };
}

/** Atmospheric refraction correction (deg) for a geometric elevation (deg). NOAA. */
export function refraction(elev) {
  if (elev > 85) return 0;
  const te = Math.tan(elev * RAD);
  let arcsec;
  if (elev > 5) arcsec = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5;
  else if (elev > -0.575) arcsec = 1735 + elev * (-518.2 + elev * (103.4 + elev * (-12.79 + elev * 0.711)));
  else arcsec = -20.772 / te;
  return arcsec / 3600;
}

/**
 * Unit vector towards the sun in the resort frame (x = east, y = up, z = south).
 * Over a 20 km resort the tangent-plane error is < 0.1°, so one direction serves all.
 */
export function sunDirection(elevationDeg, azimuthDeg) {
  const el = elevationDeg * RAD, az = azimuthDeg * RAD;
  return { x: Math.sin(az) * Math.cos(el), y: Math.sin(el), z: -Math.cos(az) * Math.cos(el) };
}

/** Offset (ms) of a timezone from UTC at a given instant, via Intl (DST-aware). */
export function timeZoneOffsetMs(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUTC - Math.floor(date.getTime() / 1000) * 1000;
}

/** The instant at which the wall clock in `timeZone` reads y-m-d h:mi (month 1–12). */
export function zonedTime(year, month, day, hour, minute, timeZone) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  let t = wall - timeZoneOffsetMs(new Date(wall), timeZone);
  t = wall - timeZoneOffsetMs(new Date(t), timeZone); // second pass settles DST edges
  return new Date(t);
}

/** "HH:MM" wall-clock time of a Date in a timezone. */
export function formatLocalTime(date, timeZone) {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
}
