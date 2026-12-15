import type { SqliteDb } from '../interfaces';
import { seedSystemBaseline } from './defaultTariff2026';

/** Reference configuration only. Never insert a demo office, client or transaction. */
export function initializeOfficeBaseline(db: SqliteDb): void {
  seedSystemBaseline(db);
}
