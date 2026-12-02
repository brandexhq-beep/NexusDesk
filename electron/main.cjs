const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const path = require('path');
const { autoUpdater } = require('electron-updater');
const { setupIpcHandlers, closeDatabase } = require('./database.cjs');
const { startWhatsAppClient, stopWhatsAppClient } = require('./whatsapp.cjs');
const { initLogger, getDiagnosticLogText } = require('./logger.cjs');

let mainWindow;

// ─── Single Instance Lock ───────────────────────────────────────────────────
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  console.warn('[App] Another instance of NexusDesk / Sara Gaming Zone is already running. Quitting duplicate process.');
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// ─── Global Error Guards ─────────────────────────────────────────────────────
// Prevent WhatsApp / Puppeteer errors from crashing the entire Electron process.
process.on('unhandledRejection', (reason) => {
  const msg = reason ? reason.toString() : '';
  if (msg.includes('EBUSY') || msg.includes('Protocol error') || msg.includes('Target closed')) {
    console.warn('[WhatsApp] Non-fatal rejection suppressed:', msg.slice(0, 200));
  } else {
    console.error('[App] Unhandled Rejection:', reason);
  }
});

process.on('uncaughtException', (err) => {
  const msg = err && err.message ? err.message : String(err);
  if (msg.includes('EBUSY') || msg.includes('Protocol error') || msg.includes('Target closed')) {
    console.warn('[WhatsApp] Non-fatal exception suppressed:', msg.slice(0, 200));
  } else {
    console.error('[App] Uncaught Exception:', err);
    // Only exit for truly unexpected errors, not WhatsApp ones
    // process.exit(1);  // commented so UI stays alive
  }
});

// ─── Window ──────────────────────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
    title: 'Sara Gaming Zone',
  });

  mainWindow.maximize();

  const isDev = !app.isPackaged && process.env.NODE_ENV === 'development';
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => { mainWindow = null; });
}

// ─── Auto Updater ────────────────────────────────────────────────────────────
function setupAutoUpdater() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = false;
  
  // Only set Authorization header if a valid, non-empty token is provided
  const ghToken = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  if (ghToken && ghToken.startsWith('ghp_')) {
    autoUpdater.requestHeaders = { "Authorization": `bearer ${ghToken}` };
  } else {
    delete autoUpdater.requestHeaders;
  }

  autoUpdater.on('checking-for-update', () => {
    console.log('[Updater] Checking for update on GitHub...');
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update_checking');
    }
  });

  autoUpdater.on('update-available', (info) => {
    console.log('[Updater] Update available:', info.version);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update_available', info);
    }
  });

  autoUpdater.on('update-not-available', (info) => {
    console.log('[Updater] Already up to date:', info.version);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update_not_available', info);
    }
  });

  autoUpdater.on('download-progress', (progressObj) => {
    console.log(`[Updater] Download: ${Math.round(progressObj.percent)}%`);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update_progress', progressObj);
    }
  });

  autoUpdater.on('update-downloaded', (info) => {
    console.log('[Updater] Update downloaded successfully, ready to install:', info.version);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update_downloaded', info);
    }
  });

  autoUpdater.on('error', (err) => {
    console.error('[Updater] Auto-updater error:', err ? (err.message || String(err)) : 'Unknown error');
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update_error', { message: err ? (err.message || String(err)) : 'Update check failed' });
    }
  });

  // IPC: check for updates on demand
  ipcMain.handle('updater:checkNow', async () => {
    if (!app.isPackaged) {
      return { status: 'dev_mode', message: 'Updates are enabled in packaged production builds.' };
    }
    try {
      const res = await autoUpdater.checkForUpdates();
      return { status: 'ok', updateInfo: res?.updateInfo };
    } catch (e) {
      console.error('[Updater] Manual check failed:', e.message);
      return { status: 'error', message: e.message };
    }
  });

  // Initial check & periodic checks in packaged production builds (every 2 hours)
  if (app.isPackaged) {
    autoUpdater.checkForUpdatesAndNotify().catch((e) => {
      console.warn('[Updater] Initial check failed:', e.message);
    });

    setInterval(() => {
      console.log('[Updater] Running periodic background update check...');
      autoUpdater.checkForUpdates().catch((e) => {
        console.warn('[Updater] Periodic check failed:', e.message);
      });
    }, 2 * 60 * 60 * 1000); // 2 hours
  }
}

// ─── Backup / Restore Dialogs & Filesystem ──────────────────────────────────
const fs = require('fs');

ipcMain.handle('save-backup-dialog', async (event, defaultFilename) => {
  return dialog.showSaveDialog(mainWindow, {
    title: 'Save Backup',
    defaultPath: defaultFilename,
    filters: [{ name: 'JSON Data', extensions: ['json'] }],
  });
});

ipcMain.handle('open-restore-dialog', async () => {
  return dialog.showOpenDialog(mainWindow, {
    title: 'Select Backup File',
    properties: ['openFile'],
    filters: [{ name: 'JSON Data', extensions: ['json'] }],
  });
});

ipcMain.handle('db:backup:writeExportFile', async (_, { filePath, data }) => {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('db:backup:readImportFile', async (_, filePath) => {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return { success: true, data: JSON.parse(raw) };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('logs:export', async () => {
  try {
    const defaultName = `nexusdesk-logs-${new Date().toISOString().split('T')[0]}.txt`;
    const saveRes = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Diagnostic Logs',
      defaultPath: defaultName,
      filters: [{ name: 'Text Log Files', extensions: ['txt', 'log'] }],
    });
    if (saveRes.canceled || !saveRes.filePath) {
      return { canceled: true };
    }
    const content = getDiagnosticLogText({
      AppVersion: app.getVersion(),
      UserData: app.getPath('userData'),
    });
    fs.writeFileSync(saveRes.filePath, content, 'utf-8');
    return { success: true, filePath: saveRes.filePath };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// ─── App Lifecycle ────────────────────────────────────────────────────────────
app.on('ready', () => {
  if (!gotTheLock) return;
  initLogger(app.getPath('userData'));
  console.log('[App] Application ready event triggered');
  try {
    setupIpcHandlers();
    console.log('[App] Database IPC handlers initialized');
  } catch (err) {
    console.error('[App] Failed to setup database IPC handlers:', err);
  }

  try {
    createWindow();
    console.log('[App] Main browser window created');
  } catch (err) {
    console.error('[App] Failed to create main window:', err);
  }

  try {
    startWhatsAppClient(ipcMain);
  } catch (err) {
    console.error('[App] Failed to start WhatsApp client:', err);
  }

  try {
    setupAutoUpdater();
  } catch (err) {
    console.error('[App] Failed to setup auto updater:', err);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (mainWindow === null) createWindow();
});

let isQuitting = false;
let isUpdating = false;

// IPC: install now (quit & install)
ipcMain.handle('updater:installNow', async () => {
  console.log('[Updater] Triggering quitAndInstall (silent overwrite & auto-restart)...');
  isUpdating = true;
  try {
    await stopWhatsAppClient();
  } catch {}
  try {
    closeDatabase();
  } catch {}
  autoUpdater.quitAndInstall(false, true);
});

app.on('before-quit', async (e) => {
  if (!gotTheLock) return;
  if (!gotTheLock) return;
  if (isUpdating) return; // Allow electron-updater to restart immediately without interception
  if (isQuitting) return; // Cleanup already in progress

  // Block the immediate quit to do async cleanup
  e.preventDefault();
  isQuitting = true;
  
  console.log('[App] Teardown started...');
  
  // Emergency exit timer if cleanup hangs (allow 8s for Chromium IndexedDB flush)
  const forceQuitTimer = setTimeout(() => {
    console.warn('[App] Teardown timed out after 8s — forcing quit.');
    app.exit(0);
  }, 8000);

  try {
    await stopWhatsAppClient();
  } catch (err) {
    console.error('[App] Error stopping WhatsApp client:', err);
  }
  
  try {
    closeDatabase();
  } catch (err) {
    console.error('[App] Error closing database:', err);
  }
  
  clearTimeout(forceQuitTimer);
  console.log('[App] Teardown complete. Exiting.');
  app.quit(); // Actually quit now
});

