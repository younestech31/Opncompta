import { BrowserWindow } from 'electron';
import fs from 'node:fs';

export async function renderHtmlToPdfFile(htmlContent: string, outputPath: string): Promise<void> {
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  try {
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(htmlContent)}`;
    await win.loadURL(dataUrl);
    const pdfBuffer = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
    });
    fs.writeFileSync(outputPath, pdfBuffer);
  } finally {
    win.close();
  }
}
