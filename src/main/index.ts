import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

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
  // No production database is opened in preview mode. The legacy Main database
  // and key file are left untouched until explicit inventory and safe migration.
  // A verified SQLCipher-backed production path does not exist yet.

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
  app.quit();
});
