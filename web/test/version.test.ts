import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { outdated, program } from '../src/model/version.ts'

const page = (name: string) => `<title>Mit Bus und Tram durch München</title><script>var a</script><script type="module" crossorigin src="./assets/${name}.js"></script>`

test('a new version is known by the name of its program', () => {
  assert.equal(program(page('index-a1')), './assets/index-a1.js')
  assert.equal(program(readFileSync(new URL('../index.html', import.meta.url), 'utf8')), '/src/main.ts')
  assert.equal(outdated('./assets/index-a1.js', page('index-a1')), false)
  assert.equal(outdated('./assets/index-a1.js', page('index-b2')), true)
})

test('other answers are no new version', () => {
  assert.equal(outdated('./assets/index-a1.js', '<title>Hotel WLAN</title><script type="module" src="login.js"></script>'), false)
  assert.equal(outdated('./assets/index-a1.js', ''), false)
  assert.equal(outdated(undefined, page('index-b2')), false)
})

test('the manifest names files that exist', () => {
  const pub = new URL('../public/', import.meta.url), m = JSON.parse(readFileSync(new URL('manifest.webmanifest', pub), 'utf8'))
  for (const { src, sizes, type } of [...m.icons, ...m.screenshots]) {
    const b = readFileSync(new URL(src, pub))
    if (type === 'image/png') assert.equal(`${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`, sizes)
  }
})

test('the real start page is known by its title', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  assert.equal(outdated('./assets/index-a1.js', html), true)
})
