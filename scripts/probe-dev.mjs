import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { get } from 'node:https'
import { resolveDevOrigin } from './dev-origin.mjs'

const target = process.argv[2]
const instance = process.argv[3]

let expectedUiSource = null
try {
  if (target === 'web-ui' && process.env.INKCRE_UI_SOURCE_ROOT) {
    expectedUiSource = createHash('sha256')
      .update(realpathSync(process.env.INKCRE_UI_SOURCE_ROOT))
      .digest('hex')
      .slice(0, 16)
  }
} catch {
  process.exit(1)
}

let endpoint
try {
  endpoint = new URL(`/__inkcre/dev/${instance}`, resolveDevOrigin(target, instance))
} catch {
  process.exit(1)
}

const observation = await new Promise((resolve) => {
  const request = get(
    {
      hostname: '127.0.0.1',
      port: endpoint.port || 443,
      path: endpoint.pathname,
      servername: endpoint.hostname,
      headers: {
        host: endpoint.host,
      },
      rejectUnauthorized: false,
      timeout: 3_000,
    },
    (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => {
        if (body.length <= 4_096) body += chunk
      })
      response.on('end', () => {
        if (response.statusCode !== 200 || body.length > 4_096) {
          resolve(false)
          return
        }

        try {
          const identity = JSON.parse(body)
          const matchesTarget = identity.instance === instance && identity.target === target
          const matchesUiSource = !expectedUiSource || identity.uiSource === expectedUiSource
          resolve(matchesTarget && matchesUiSource)
        } catch {
          resolve(false)
        }
      })
    }
  )

  request.once('error', () => resolve(false))
  request.once('timeout', () => {
    request.destroy()
    resolve(false)
  })
})

process.exitCode = observation ? 0 : 1
