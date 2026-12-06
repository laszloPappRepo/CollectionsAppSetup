// Run as Administrator: node install-service.cjs
// To uninstall:        node install-service.cjs --uninstall
const { Service } = require('node-windows')
const fs = require('fs')
const http = require('http')
const path = require('path')

const port = 8443
const logPath = path.join(process.env.ProgramData || 'C:\\ProgramData', 'CollectionsApp', 'logs')
fs.mkdirSync(logPath, { recursive: true })

const svc = new Service({
  name: 'Collections App',
  description: 'Personal media collections server (auto-starts on boot)',
  script: path.join(__dirname, 'server.cjs'),
  env: [
    { name: 'PORT', value: String(port) },
    { name: 'HOST', value: '0.0.0.0' },
  ],
  logpath: logPath,
  // Keep alive automatically on crash
  wait: 2,
  grow: 0.5,
})

const uninstall = process.argv.includes('--uninstall')

function checkServer(attempt = 0) {
  const request = http.get(`http://127.0.0.1:${port}/api/health`, (response) => {
    let body = ''
    response.setEncoding('utf8')
    response.on('data', (chunk) => { body += chunk })
    response.on('end', () => {
      try {
        const health = JSON.parse(body)
        if (response.statusCode === 200 && health.ok) {
          console.log(`API ready on port ${port}; ${health.items} items in storage`)
          return
        }
      } catch {}
      console.error(`API health check failed (HTTP ${response.statusCode}): ${body}`)
    })
  })
  request.setTimeout(2000, () => request.destroy(new Error('Health check timed out')))
  request.on('error', (error) => {
    if (attempt < 9) {
      setTimeout(() => checkServer(attempt + 1), 1000)
    } else {
      console.error(`Service started, but API health check failed: ${error.message}`)
      console.error(`Check the service logs in: ${logPath}`)
    }
  })
}

svc.on('install', () => {
  console.log('Service installed. Starting...')
  svc.start()
})
svc.on('alreadyinstalled', () => {
  console.log('Service already exists. Restarting it to load the current server code...')
  svc.restart()
})
svc.on('start', () => {
  console.log(`Collections service started on port ${port}`)
  checkServer()
})
svc.on('uninstall', () => console.log('Collections service uninstalled'))
svc.on('alreadyuninstalled', () => console.log('Collections service is already uninstalled'))
svc.on('error', (err) => console.error('Service error:', err))

if (uninstall) {
  svc.uninstall()
} else {
  svc.install()
}
