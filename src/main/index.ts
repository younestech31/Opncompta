import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BetterSqliteAdapter } from '../db/adapters/betterSqliteAdapter';
import { readEncryptedBackupFile, writeEncryptedBackupFile } from './backupService';
import { renderHtmlToPdfFile } from './pdfService';

let dbAdapter: BetterSqliteAdapter | null = null;

function getOrCreateSqlCipherKey(userDataDir: string): string {
  const keyFile = path.join(userDataDir, '.db_key.hex');
  if (fs.existsSync(keyFile)) {
    return fs.readFileSync(keyFile, 'utf8').trim();
  }
  const key = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(keyFile, key, { mode: 0o600 });
  return key;
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    title: 'مكتب التوثيق — تسيير الودائع والصكوك والحقوق (SDC & OPN)',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void win.loadFile(path.join(__dirname, '../../dist/index.html'));
  }
}

void app.whenReady().then(() => {
  const userDataDir = app.getPath('userData');
  const dbPath = path.join(userDataDir, 'notary_treasury.sqlite');
  const cipherKeyHex = getOrCreateSqlCipherKey(userDataDir);

  dbAdapter = new BetterSqliteAdapter({ filePath: dbPath, sqlCipherKeyHex: cipherKeyHex });
  dbAdapter.initSchema();

  ipcMain.handle('notary:print-pdf', async (_e: unknown, ...args: unknown[]) => {
    const payload = args[0] as { htmlContent: string; suggestedFilename: string };
    const res = await dialog.showSaveDialog({
      defaultPath: payload.suggestedFilename,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false };
    await renderHtmlToPdfFile(payload.htmlContent, res.filePath);
    return { ok: true, savedPath: res.filePath };
  });

  ipcMain.handle('notary:backup-export', async (_e: unknown, ...args: unknown[]) => {
    const payload = args[0] as { passphrase: string };
    if (!dbAdapter) throw new Error('DB not ready');
    const res = await dialog.showSaveDialog({
      defaultPath: `notary-backup-${new Date().toISOString().slice(0, 10)}.notaryenc`,
      filters: [{ name: 'Encrypted Notary Backup', extensions: ['notaryenc'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false };
    writeEncryptedBackupFile(dbAdapter.exportBytes(), payload.passphrase, res.filePath);
    dbAdapter.run(`UPDATE office_config SET last_encrypted_backup_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = 1`);
    return { ok: true, savedPath: res.filePath };
  });

  ipcMain.handle('notary:backup-restore', async (_e: unknown, ...args: unknown[]) => {
    const payload = args[0] as { passphrase: string };
    const res = await dialog.showOpenDialog({
      filters: [{ name: 'Encrypted Notary Backup', extensions: ['notaryenc'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return { ok: false };
    const restoredBytes = readEncryptedBackupFile(res.filePaths[0], payload.passphrase);
    const dbPathTarget = path.join(app.getPath('userData'), 'notary_treasury.sqlite');
    dbAdapter?.close();
    fs.writeFileSync(dbPathTarget, restoredBytes);
    dbAdapter = new BetterSqliteAdapter({ filePath: dbPathTarget, sqlCipherKeyHex: cipherKeyHex });
    return { ok: true, requiresRestart: false };
  });

  ipcMain.handle('notary:export-ctrf', async (_e: unknown, ...args: unknown[]) => {
    const payload = args[0] as { jsonContent: string; suggestedFilename: string };
    const res = await dialog.showSaveDialog({
      defaultPath: payload.suggestedFilename,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false };
    fs.writeFileSync(res.filePath, payload.jsonContent, 'utf8');
    return { ok: true, savedPath: res.filePath };
  });

  createWindow();
});

app.on('window-all-closed', () => {
  dbAdapter?.close();
  app.quit();
});
