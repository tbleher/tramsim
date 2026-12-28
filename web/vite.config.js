import { createReadStream, existsSync } from 'node:fs'

// Vite lists the files in public/ when it starts and answers with the start page for those it does not know. A data build replaces
// the whole folder while the server runs, so npm run dev takes the city data straight from the disk.
const freshData = {
  name: 'fresh-data',
  configureServer(server) {
    server.middlewares.use('/data', (req, res) => {
      const name = req.url.split('?')[0].slice(1), file = new URL(`public/data/${name}`, import.meta.url)
      if (!/^[\w-]+\.(json|bin)$/.test(name) || !existsSync(file)) { res.statusCode = 404; return res.end() }
      res.setHeader('Content-Type', name.endsWith('.json') ? 'application/json' : 'application/octet-stream')
      res.setHeader('Cache-Control', 'no-cache')
      createReadStream(file).on('error', () => res.destroy()).pipe(res)
    })
  },
}

// Relative base: the build works from any folder on the web server.
export default { base: './', build: { chunkSizeWarningLimit: 900 }, worker: { format: 'es' }, plugins: [freshData] }
