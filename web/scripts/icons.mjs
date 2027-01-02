// Draws the app icons from public/icons/icon.svg, with Chrome: rounded corners; whole squares for Apple and for Android, which cut out their own shapes.
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
const out = new URL('../public/icons/', import.meta.url).pathname, svg = readFileSync(out + 'icon.svg', 'utf8')
const browser = await chromium.launch({ channel: 'chrome' })
for (const [name, size, round] of [['icon-192', 192, 22], ['icon-512', 512, 22], ['icon-full-512', 512, 0], ['apple-touch-icon', 180, 0]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } })
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh;border-radius:${round}%}</style>${svg}`)
  await page.screenshot({ path: `${out}${name}.png`, omitBackground: true })
}
await browser.close()
