// Federation stores virtual modules globally. Each live producer needs its own process.
import { createServer } from 'vite'

const [, , id, port] = process.argv
const server = await createServer({
  base: `/${id}/web/`,
  server: { host: '127.0.0.1', port: Number(port), strictPort: true },
  logLevel: 'error',
})
process.once('disconnect', async () => {
  await server.close()
  process.exit(0)
})
await server.listen()
process.send?.('ready')
