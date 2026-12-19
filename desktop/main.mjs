import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'
import { startApp } from '../src/server.ts'

let service
let window
let shuttingDown = false

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.whenReady().then(async () => {
    service = await startApp(process.env.HARNESS_DATA_DIR ?? join(app.getPath('userData'),'workspace'))
    window = new BrowserWindow({
      width:1320,height:900,minWidth:380,minHeight:560,show:false,
      title:'Bench Studio',
      webPreferences:{ sandbox:true,contextIsolation:true,nodeIntegration:false },
    })
    window.webContents.setWindowOpenHandler(() => ({action:'deny'}))
    window.webContents.on('will-navigate',(event,url) => {
      if (new URL(url).origin !== service.url) event.preventDefault()
    })
    window.webContents.session.setPermissionRequestHandler((contents,permission,callback) => callback(false))
    window.once('ready-to-show',() => window.show())
    await window.loadURL(service.url)
  }).catch(async error => {
    const {dialog} = await import('electron')
    dialog.showErrorBox('Bench Studio 启动失败',error.message)
    app.quit()
  })
  app.on('window-all-closed',() => app.quit())
  app.on('before-quit',event => {
    if (!service || shuttingDown) return
    event.preventDefault()
    shuttingDown = true
    void service.close().finally(() => app.quit())
  })
}
