// Prints what the voice says as JSON, { file: sentence }, for tools/make_voice.py.
import { readFileSync } from 'node:fs'
import { clip, sentences } from '../src/model/announcements.ts'
const read = f => JSON.parse(readFileSync(new URL(`../public/data/${f}`, import.meta.url), 'utf8')), { lines } = read('index.json')
console.log(JSON.stringify(Object.fromEntries(sentences(lines, lines.map(l => read(l.times))).map(s => [clip(s), s]))))
