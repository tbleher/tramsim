// The city data on this computer, if there is any. Some tests need all lines; with WHOLE=1, as before publishing, they are never left out.
import { existsSync, readFileSync } from 'node:fs'

export const dir = new URL(process.env.DATA ?? '../public/data/', import.meta.url)
const index = new URL('index.json', dir), must = !!process.env.WHOLE, LINES = 166
const lines = existsSync(index) ? new Set(JSON.parse(readFileSync(index, 'utf8')).lines.map((l: { line: string }) => l.line)).size : 0

/** For the option `skip` of a test: false, or the reason. */
export const noData = must || lines ? false : 'no data built'
export const notAll = must || lines >= LINES ? false : noData || `only ${lines} of ${LINES} lines built`
