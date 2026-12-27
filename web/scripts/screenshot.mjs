// Takes a picture of a ride with the Chrome of this computer. The page must be running (npm run dev).
//
//   npm run screenshot -- --line 19 --stop Maxmonument --before 60 --light 10 --out shot.png
//
// --line   line, first direction; --direction 1 for the other one
// --stop   beginning of a stop's name; --before metres ahead of it
// --view   cab, seat or outside; --look yaw,pitch,distance
// --date   day for sun and trees; --light hour for the light
// --hud    also shows display and buttons
import { chromium } from 'playwright-core'
import { parseArgs } from 'node:util'

const { values: o } = parseArgs({ options: {
  url: { type: 'string', default: 'http://localhost:5173/' }, chrome: { type: 'string', default: process.env.CHROME ?? '' },
  line: { type: 'string', default: '19' }, direction: { type: 'string', default: '0' }, stop: { type: 'string', default: '' }, before: { type: 'string', default: '0' },
  view: { type: 'string', default: 'outside' }, look: { type: 'string', default: '-2.5,.22,24' },
  date: { type: 'string', default: '2027-06-21' }, light: { type: 'string', default: '10' },
  size: { type: 'string', default: '1280x720' }, hud: { type: 'boolean', default: false }, out: { type: 'string', default: 'screenshot.png' },
} })
const [width, height] = o.size.split('x').map(Number)
const browser = await chromium.launch({ ...(o.chrome ? { executablePath: o.chrome } : { channel: 'chrome' }), args: ['--enable-gpu', '--ignore-gpu-blocklist'] })
try {
  const page = await browser.newPage({ viewport: { width, height } })
  page.on('pageerror', e => console.error('Error in the page:', e.message))
  const index = await (await page.request.get(new URL('data/index.json', o.url).href)).json()
  const ride = index.lines.findIndex(l => l.file === `line_${o.line}_${o.direction}.json`)
  if (ride < 0) throw new Error(`Line ${o.line}, direction ${o.direction} is not built`)
  await page.goto(`${o.url}#line=${ride}&date=${o.date}&light=${o.light}`)
  await page.waitForFunction(() => window.tramsim?.ride && !window.tramsim.waiting, undefined, { timeout: 60000 })
  const stops = await page.evaluate(([name, before]) => {
    const { ride } = window.tramsim, stop = ride.data.stops.find(s => s.name.startsWith(name))
    if (!stop) return ride.data.stops.map(s => s.name)
    let t = 0
    while (t < ride.duration && ride.at(t).s < stop.s - before) t += .25
    window.tramsim.t = t
  }, [o.stop, Number(o.before)])
  if (stops) throw new Error(`No such stop. There are: ${stops.join(', ')}`)
  await page.waitForTimeout(3500)                              // the city around the new place
  await page.click(`[data-view="${o.view}"]`)
  await page.click('#pause')
  if (o.view === 'outside') await page.evaluate(look => window.tramsim.look(...look), o.look.split(',').map(Number))
  if (!o.hud) await page.addStyleTag({ content: '#hud, #credits { display: none !important }' })
  await page.waitForTimeout(800)
  await page.screenshot({ path: o.out })
  console.log(o.out)
} finally { await browser.close() }
