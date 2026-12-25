// From the map grid (ETRS89 / UTM zone 32) back to latitude and longitude.

const A = 6378137, F = 1 / 298.257222101, E2 = F * (2 - F), K0 = 0.9996, LON0 = 9 * Math.PI / 180

/** north: degrees by which grid north lies east of true north here. */
export function toLatLon(easting: number, northing: number): { lat: number; lon: number; north: number } {
  const ep = E2 / (1 - E2), e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2))
  const mu = northing / K0 / (A * (1 - E2 / 4 - 3 * E2 ** 2 / 64 - 5 * E2 ** 3 / 256))
  const p = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + 151 * e1 ** 3 / 96 * Math.sin(6 * mu) + 1097 * e1 ** 4 / 512 * Math.sin(8 * mu)
  const s = Math.sin(p), c = ep * Math.cos(p) ** 2, t = Math.tan(p) ** 2
  const n = A / Math.sqrt(1 - E2 * s * s), r = A * (1 - E2) / (1 - E2 * s * s) ** 1.5, d = (easting - 500000) / (n * K0)
  const lat = p - n * Math.tan(p) / r * (d ** 2 / 2 - (5 + 3 * t + 10 * c - 4 * c * c - 9 * ep) * d ** 4 / 24
    + (61 + 90 * t + 298 * c + 45 * t * t - 252 * ep - 3 * c * c) * d ** 6 / 720)
  const lon = LON0 + (d - (1 + 2 * t + c) * d ** 3 / 6 + (5 - 2 * c + 28 * t - 3 * c * c + 8 * ep + 24 * t * t) * d ** 5 / 120) / Math.cos(p)
  const deg = 180 / Math.PI
  return { lat: lat * deg, lon: lon * deg, north: Math.atan(Math.tan(lon - LON0) * Math.sin(lat)) * deg }
}

/** Opens Street View at a place; dx, dy is the viewing direction on the grid. Needs no API key. */
export function streetViewUrl(easting: number, northing: number, dx: number, dy: number): string {
  const { lat, lon, north } = toLatLon(easting, northing)
  const heading = Math.round(((Math.atan2(dx, dy) * 180 / Math.PI + north) % 360 + 360) % 360)
  const q = new URLSearchParams({ api: '1', map_action: 'pano', viewpoint: `${lat.toFixed(6)},${lon.toFixed(6)}`, heading: String(heading > 180 ? heading - 360 : heading) })
  return `https://www.google.com/maps/@?${q}`
}
