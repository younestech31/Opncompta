import { flushIndexedDbSnapshots, SqliteWasmAdapter } from '../../db/adapters/sqliteWasmAdapter';
import { NotaryService } from '../../db/repositories/notaryService';
import { initializeOfficeBaseline } from '../../db/seed/initializeOfficeBaseline';

export interface NotaryElectronBridge {
  isElectron: boolean;
  printHtmlToPdf: (htmlContent: string, suggestedFilename: string) => Promise<{ ok: boolean; savedPath?: string }>;
  exportEncryptedBackup: (passphrase: string) => Promise<{ ok: boolean; savedPath?: string }>;
  restoreEncryptedBackup: (passphrase: string) => Promise<{ ok: boolean; requiresRestart?: boolean }>;
  exportCtrfJson: (jsonContent: string, suggestedFilename: string) => Promise<{ ok: boolean; savedPath?: string }>;
}

declare global {
  interface Window {
    notaryElectron?: NotaryElectronBridge;
  }
}

export interface NotaryClientContext {
  adapter: SqliteWasmAdapter;
  service: NotaryService;
}

export async function initializeNotaryClient(): Promise<NotaryClientContext> {
  const adapter = await SqliteWasmAdapter.create({ wasmUrl: '/sql-wasm.wasm' });
  initializeOfficeBaseline(adapter);
  await flushIndexedDbSnapshots();
  const service = new NotaryService(adapter);
  return { adapter, service };
}
