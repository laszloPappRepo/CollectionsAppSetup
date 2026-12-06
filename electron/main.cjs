const { app, BrowserWindow, shell } = require('electron')
const { spawn } = require('child_process')
const path = require('path')

const API_PORT = '8444'
let apiServer = null

function getServerScriptPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'server.cjs')
    : path.join(__dirname, '..', 'server.cjs')
}

async function startApiServer() {
  const serverPath = getServerScriptPath()
  apiServer = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      API_PORT,
      HOST: '127.0.0.1',
      COLLECTIONS_DATA_DIR: path.join(app.getPath('userData'), 'collections-data'),
    },
    stdio: 'ignore',
    windowsHide: true,
  })
  apiServer.on('error', (error) => console.error('[api] failed to start:', error))
  apiServer.on('exit', (code) => {
    if (code !== null && code !== 0) console.error(`[api] server exited with code ${code}`)
    apiServer = null
  })
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${API_PORT}/api/data`)
      if (response.ok) return
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  console.error('[api] server did not become ready; the app will retry synchronization')
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    title: 'Collections',
    backgroundColor: '#0d0d10',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    // Remove default menu bar
    autoHideMenuBar: true,
  })

  // Load the built app
  win.loadFile(path.join(__dirname, '../dist/index.html'))

  // Open external links in the system browser, not Electron
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })
}

app.whenReady().then(async () => {
  await startApiServer()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  if (apiServer && !apiServer.killed) apiServer.kill()
})
