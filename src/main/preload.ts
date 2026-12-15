import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('notaryElectron', {
  isElectron: true,
  printHtmlToPdf: (htmlContent: string, suggestedFilename: string) =>
    ipcRenderer.invoke('notary:print-pdf', { htmlContent, suggestedFilename }),
  exportEncryptedBackup: (passphrase: string) =>
    ipcRenderer.invoke('notary:backup-export', { passphrase }),
  restoreEncryptedBackup: (passphrase: string) =>
    ipcRenderer.invoke('notary:backup-restore', { passphrase }),
  exportCtrfJson: (jsonContent: string, suggestedFilename: string) =>
    ipcRenderer.invoke('notary:export-ctrf', { jsonContent, suggestedFilename }),
});
