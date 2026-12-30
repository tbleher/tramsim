import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs'

// Vite lists the files in public/ when it starts and answers with the start page for those it does not know. A data build replaces
// the whole folder while the server runs, so npm run dev takes the city data straight from the disk.
const freshData = {
  name: 'fresh-data',
  configureServer(server) {
    for (const folder of ['data', 'voice', 'sounds']) server.middlewares.use(`/${folder}`, (req, res) => {
      const name = req.url.split('?')[0].slice(1), file = new URL(`public/${folder}/${name}`, import.meta.url)
      if (!/^[\w-]+\.(json|bin|mp3)$/.test(name) || !existsSync(file)) { res.statusCode = 404; return res.end() }
      res.setHeader('Content-Type', name.endsWith('.json') ? 'application/json' : name.endsWith('.mp3') ? 'audio/mpeg' : 'application/octet-stream')
      res.setHeader('Cache-Control', 'no-cache')
      createReadStream(file).on('error', () => res.destroy()).pipe(res)
    })
  },
}

// Error reports go to a script on the web server. While developing they are written to web/reports/ instead.
const keptReports = {
  name: 'kept-reports',
  configureServer(server) {
    server.middlewares.use('/fehlerbericht', async (req, res) => {
      const answer = (status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)) }
      try {
        const parts = []
        for await (const part of req) parts.push(part)
        const { files, ...rest } = JSON.parse(Buffer.concat(parts)), dir = new URL(`reports/${new Date().toISOString().replace(/\W/g, '-')}/`, import.meta.url)
        mkdirSync(dir, { recursive: true })
        writeFileSync(new URL('report.txt', dir), `${rest.game}, ${rest.version}\n\n${rest.message}\n\n${rest.info}\n`)
        for (const { name, base64 } of files) if (/^[\w-]+\.jpg$/.test(name)) writeFileSync(new URL(name, dir), Buffer.from(base64, 'base64'))
        answer(200, { ok: true })
      } catch (e) { answer(400, { ok: false, error: String(e) }) }
    })
  },
}

// The commit, for error reports.
let commit = 'unknown'
try { commit = execFileSync('git', ['describe', '--always', '--dirty'], { cwd: import.meta.dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { /* no git */ }

// Relative base: the build works from any folder on the web server.
export default { base: './', define: { __BUILD__: JSON.stringify(commit) }, build: { chunkSizeWarningLimit: 900 }, worker: { format: 'es' }, plugins: [freshData, keptReports] }
