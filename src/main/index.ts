import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BetterSqliteAdapter } from '../db/adapters/betterSqliteAdapter';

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

  // HTML/Chromium output is not an acceptable official document engine.
  // Preserve the IPC contract but block it until an audited replacement exists.
  ipcMain.handle('notary:print-pdf', () => {
    throw new Error('إصدار PDF متوقف لحين توفير محرك وثائق مستقل وأرشفة مختبرة.');
  });

  // The renderer currently uses a different database. Exporting/restoring this
  // database as if it contained the renderer's operations would risk data loss.
  // Keep the IPC contract but fail closed until the single source is in place.
  ipcMain.handle('notary:backup-export', () => {
    throw new Error('النسخ عبر تطبيق سطح المكتب متوقف مؤقتاً: قاعدة الواجهة غير موحدة مع قاعدة التطبيق. لم تُنشأ نسخة.');
  });
  ipcMain.handle('notary:backup-restore', () => {
    throw new Error('الاستعادة متوقفة مؤقتاً لحماية البيانات حتى توحيد قاعدة البيانات واختبار الاستعادة. لم تتغير البيانات.');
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
