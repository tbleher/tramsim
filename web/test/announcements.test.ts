import test from 'node:test'
import assert from 'node:assert/strict'
import { announcement, clip, sentences, spoken } from '../src/model/announcements.ts'
import { existsSync, readFileSync, statSync } from 'node:fs'

test('abbreviations are spelled out', () => {
  for (const [name, said] of [
    ['St.-Martins-Platz', 'Sankt Martins-Platz'], ['St. Emmeram', 'Sankt Emmeram'], ['St.-Martin-Straße Ost', 'Sankt Martin-Straße Ost'], ['Allach Bf. Ost', 'Allach Bahnhof Ost'],
    ['Puchheim Bf, Birkenstraße', 'Puchheim Bahnhof, Birkenstraße'], ['Karlsfeld (S) Ost', 'Karlsfeld Bahnhof Ost'], ['Hauptbahnhof (U, Tram)', 'Hauptbahnhof'], ['Karlsplatz (Stachus)', 'Karlsplatz, Stachus'],
    ['Germering, Theodor-Heuss-Str.', 'Germering, Theodor-Heuss-Straße'], ['Hochschule München (Lothstr.)', 'Hochschule München, Lothstraße'], ['Max-Weber-Platz (Johannispl.)', 'Max-Weber-Platz, Johannisplatz'],
    ['Silberhorn-/Ichostraße', 'Silberhorn, Ichostraße'], ['Fischer-v.-Erlach-Straße', 'Fischer von Erlach-Straße'], ['Unterföhring, Feringastr.Ost', 'Unterföhring, Feringastraße Ost'],
    ['Dachau, Dr.-Engert-Straße', 'Dachau, Doktor-Engert-Straße'], ['Gröbenzell, Bernhard-Rößner-St', 'Gröbenzell, Bernhard-Rößner-Straße'], ['Stadelheimer Straße', 'Stadelheimer Straße'], ['Stiglmaierplatz', 'Stiglmaierplatz'],
  ]) assert.equal(spoken(name), said)
})
test('end, change and destination are named', () => {
  assert.deepEqual(announcement('Pasing Bf.', { end: true, there: true }), ['Nächster Halt: Pasing Bahnhof.', 'Endstation. Bitte alle aussteigen.'])
  assert.deepEqual(announcement('Leonrodplatz', { change: { line: '12', to: 'Romanplatz' } }), ['Nächster Halt: Leonrodplatz.', 'Umsteigen zur Linie 12.', 'Richtung Romanplatz.'])
  assert.deepEqual(announcement('Tal', { there: true }), ['Nächster Halt: Tal.', 'Hier aussteigen.'])
})
const file = new URL('../public/data/index.json', import.meta.url)
test('no name of a stop leaves signs that would be read aloud or cut the sentence', { skip: !existsSync(file) }, () => {
  const names = new Set<string>(JSON.parse(readFileSync(file, 'utf8')).lines.flatMap((l: { stops: string[] }) => l.stops))
  for (const n of names) { const s = spoken(n); assert.ok(s && !/[./()]|  | ,|,,|,$|- | -|\bStr\b/.test(s), `${n} -> ${s}`) }
})
test('every sentence has a recording of its own', { skip: !existsSync(file) || !process.env.WHOLE && !existsSync(new URL('../public/voice/', import.meta.url)) }, () => {
  const { lines } = JSON.parse(readFileSync(file, 'utf8')), read = (f: string) => JSON.parse(readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf8'))
  const all = sentences(lines, lines.map((l: { times: string }) => read(l.times)))
  assert.equal(new Set(all.map(clip)).size, all.length, 'two sentences share a name')
  const missing = all.filter(s => { const f = new URL(`../public/voice/${clip(s)}`, import.meta.url); return !existsSync(f) || statSync(f).size < 2000 })
  assert.deepEqual(missing, [], 'run tools/make_voice.py')
})
