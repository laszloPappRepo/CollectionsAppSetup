const { app, BrowserWindow, shell } = require('electron')
const fs = require('fs')
const path = require('path')

const API_PORT = 8444
let apiServer = null

function startApiServer() {
  try {
    const dataDir = path.join(app.getPath('userData'), 'collections-data')
    if (!fs.existsSync(dataDir)) {
      const bundledDataDir = path.join(process.resourcesPath, 'collections-data')
      if (fs.existsSync(bundledDataDir)) fs.cpSync(bundledDataDir, dataDir, { recursive: true })
    }
    process.env.COLLECTIONS_DATA_DIR = dataDir
    process.env.HOST = '127.0.0.1'
    const serverPath = path.join(app.getAppPath(), 'server.cjs')
    const { startServer } = require(serverPath)
    apiServer = startServer(API_PORT, '127.0.0.1')
    apiServer.on('error', (error) => console.error('[api] failed to start:', error))
  } catch (error) {
    console.error('[api] failed to initialize:', error)
  }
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
  win.loadFile(path.join(__dirname, '../dist/index.html')).catch((error) => {
    console.error('[window] failed to load app:', error)
  })

  // Open external links in the system browser, not Electron
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })
}

app.whenReady().then(() => {
  startApiServer()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  apiServer?.close()
})
