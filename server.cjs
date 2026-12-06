const express = require('express')
const fs = require('fs')
const path = require('path')

const app = express()
const PORT = process.env.API_PORT || process.env.PORT || 8443
const HOST = process.env.HOST || '0.0.0.0'
const DATA_FILE = path.join(__dirname, 'collections-data.json')
const DEFAULT_STORAGE_DIR = path.join(__dirname, 'collections-data')
const STORAGE_DIR = process.env.COLLECTIONS_DATA_DIR || DEFAULT_STORAGE_DIR
const META_FILE = path.join(STORAGE_DIR, 'metadata.json')
const ITEMS_DIR = path.join(STORAGE_DIR, 'items')

if (STORAGE_DIR !== DEFAULT_STORAGE_DIR && !fs.existsSync(STORAGE_DIR) && fs.existsSync(DEFAULT_STORAGE_DIR)) {
  fs.cpSync(DEFAULT_STORAGE_DIR, STORAGE_DIR, { recursive: true })
}

app.use(express.json({ limit: '100mb' }))

// The development UI runs on :8443 while this local-only data service runs
// on :8444. Allow that browser origin without exposing the service remotely.
app.use((req, res, next) => {
  const origin = req.headers.origin
  if (origin === 'http://localhost:8443' || origin === 'http://127.0.0.1:8443' || origin === 'null') {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  next()
})

// Serve built frontend
app.use(express.static(path.join(__dirname, 'dist')))

function loadData() {
  try {
    if (fs.existsSync(META_FILE)) {
      const metadata = JSON.parse(fs.readFileSync(META_FILE, 'utf8'))
      const items = fs.existsSync(ITEMS_DIR)
        ? fs.readdirSync(ITEMS_DIR).filter((name) => name.endsWith('.json'))
            .map((name) => JSON.parse(fs.readFileSync(path.join(ITEMS_DIR, name), 'utf8')))
        : []
      return normalizeData({ types: metadata.types || [], folders: metadata.folders || [], items, updatedAt: metadata.updatedAt })
    }
    if (!fs.existsSync(DATA_FILE)) return { types: [], folders: [], items: [] }
    return normalizeData(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')))
  }
  catch (error) {
    console.error('[storage] failed to read collection data:', error)
    throw error
  }
}

// Older exports contain item files whose folder records were not included in
// metadata.json. Keep those items usable instead of silently orphaning them.
function normalizeData(data) {
  const types = Array.isArray(data.types) ? [...data.types] : []
  const folders = Array.isArray(data.folders) ? [...data.folders] : []
  const items = Array.isArray(data.items) ? data.items : []
  const updatedAt = typeof data.updatedAt === 'string' ? data.updatedAt : undefined
  const knownFolderIds = new Set(folders.map((folder) => folder.id))
  const missingFolderIds = [...new Set(items
    .map((item) => item.folderId)
    .filter((folderId) => typeof folderId === 'string' && !knownFolderIds.has(folderId)))]

  if (missingFolderIds.length === 0) return { types, folders, items, updatedAt }

  const importedTypeId = 'imported-collections'
  if (!types.some((type) => type.id === importedTypeId)) {
    types.push({ id: importedTypeId, label: 'Imported collections', icon: '📦' })
  }
  for (const folderId of missingFolderIds) {
    folders.push({
      id: folderId,
      name: `Imported folder ${folderId}`,
      typeId: importedTypeId,
      parentId: null,
    })
  }
  return { types, folders, items, updatedAt }
}

const GDRIVE_BACKUP = process.env.GDRIVE_PATH ||
  'C:\\Users\\gemini20\\Google Drive\\MyDrive\\CollectionsApp'

function saveData(data) {
  saveMetadata(data.types || [], data.folders || [])
  for (const item of data.items || []) saveItem(item)
  touchMetadata()
}

function writeJsonAtomically(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tempFile = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(tempFile, JSON.stringify(value, null, 2), 'utf8')
    fs.renameSync(tempFile, file)
  } finally {
    if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile)
  }
}

function itemPath(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid item id')
  return path.join(ITEMS_DIR, `${id}.json`)
}

function saveItem(item) {
  fs.mkdirSync(ITEMS_DIR, { recursive: true })
  writeJsonAtomically(itemPath(item.id), item)
}

function saveMetadata(types, folders) {
  fs.mkdirSync(STORAGE_DIR, { recursive: true })
  writeJsonAtomically(META_FILE, { types, folders, updatedAt: new Date().toISOString() })
}

function touchMetadata() {
  let metadata = { types: [], folders: [] }
  if (fs.existsSync(META_FILE)) {
    metadata = JSON.parse(fs.readFileSync(META_FILE, 'utf8'))
  } else if (fs.existsSync(DATA_FILE)) {
    const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))
    metadata = { types: data.types || [], folders: data.folders || [] }
  }
  saveMetadata(metadata.types || [], metadata.folders || [])
}

let backupTimer = null
function scheduleGDriveBackup() {
  if (backupTimer) clearTimeout(backupTimer)
  backupTimer = setTimeout(() => {
    try {
      if (!fs.existsSync(GDRIVE_BACKUP)) fs.mkdirSync(GDRIVE_BACKUP, { recursive: true })
      const dest = path.join(GDRIVE_BACKUP, 'collections-data')
      fs.cpSync(STORAGE_DIR, dest, { recursive: true })
      console.log('[backup] copied to Google Drive')
    } catch (e) {
      console.error('[backup] Google Drive copy failed:', e.message)
    }
  }, 5000)
}

app.get('/api/data', (req, res) => {
  try {
    const data = loadData()
    if (req.query.summary === '1') {
      return res.json({
        ...data,
        items: data.items.map(({ cover, ...item }) => ({
          ...item,
          cover: cover ? `/api/items/${encodeURIComponent(item.id)}/cover` : '',
        })),
      })
    }
    res.json(data)
  } catch (e) {
    res.status(500).json({ error: 'Collection data could not be read' })
  }
})

app.get('/api/health', (req, res) => {
  try {
    const items = fs.existsSync(ITEMS_DIR)
      ? fs.readdirSync(ITEMS_DIR).filter((name) => name.endsWith('.json')).length
      : 0
    let updatedAt
    if (fs.existsSync(META_FILE)) {
      updatedAt = JSON.parse(fs.readFileSync(META_FILE, 'utf8')).updatedAt
    }
    res.json({ ok: true, items, updatedAt })
  } catch (e) {
    res.status(500).json({ ok: false, error: 'Collection storage is not readable' })
  }
})

app.get('/api/items/:id/cover', (req, res) => {
  try {
    const file = itemPath(req.params.id)
    if (!fs.existsSync(file)) return res.sendStatus(404)
    const { cover } = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (typeof cover !== 'string' || !cover) return res.sendStatus(404)
    if (/^https?:\/\//i.test(cover)) return res.redirect(302, cover)
    const match = cover.match(/^data:([^;,]+)(;base64)?,(.*)$/s)
    if (!match) return res.sendStatus(404)
    const image = match[2] ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]))
    res.setHeader('Content-Type', match[1])
    res.setHeader('Cache-Control', 'private, max-age=60')
    res.send(image)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/data', (req, res) => {
  try {
    saveData(req.body)
    scheduleGDriveBackup()
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/meta', (req, res) => {
  try { saveMetadata(req.body.types || [], req.body.folders || []); scheduleGDriveBackup(); res.json({ ok: true }) }
  catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/api/items/:id', (req, res) => {
  try {
    const file = itemPath(req.params.id)
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'Item not found' })
    res.json(JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.put('/api/items/:id', (req, res) => {
  try {
    const file = itemPath(req.params.id)
    const previous = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
    const item = { ...previous, ...req.body, id: req.params.id }
    if (typeof req.body.cover === 'string' && req.body.cover.endsWith(`/api/items/${encodeURIComponent(req.params.id)}/cover`)) {
      item.cover = previous.cover || ''
    }
    saveItem(item)
    touchMetadata()
    scheduleGDriveBackup()
    res.json({ ok: true })
  }
  catch (e) { res.status(500).json({ error: e.message }) }
})

app.delete('/api/items/:id', (req, res) => {
  try {
    const file = itemPath(req.params.id)
    if (fs.existsSync(file)) fs.unlinkSync(file)
    touchMetadata()
    scheduleGDriveBackup()
    res.json({ ok: true })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'))
})

function startServer(port = PORT, host = HOST) {
  return app.listen(port, host, () => {
    console.log(`Collections running on http://${host}:${port}`)
  })
}

if (require.main === module) startServer()

module.exports = { startServer }
