import { useEffect } from 'react';
import { AccountCode } from '../../domain/errors';

export type LedgerHotkeyCommand =
  | { type: 'ENTER_ACCOUNT'; account: AccountCode }
  | { type: 'ENTER_LOBBY' }
  | { type: 'TOGGLE_LAST_ACCOUNT' };

export interface KeyboardEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
  defaultPrevented?: boolean;
}

export interface EditableTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

export function isEditableEventTarget(target: EventTarget | EditableTargetLike | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as EditableTargetLike;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function' && el.closest('[contenteditable=""], [contenteditable="true"]')) {
    return true;
  }
  return false;
}

export function hasActiveModalDialog(): boolean {
  if (typeof document === 'undefined') return false;
  return document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"]') !== null;
}

/**
 * Resolves digit-based keyboard shortcuts that remain stable across QWERTY and AZERTY layouts:
 * - Ctrl+Alt+1 -> SDC workspace
 * - Ctrl+Alt+2 -> OPN workspace
 * - Ctrl+Alt+0 -> Read-only Office Lobby
 * - Ctrl+\     -> Toggle between SDC and OPN
 *
 * Ignored whenever focus is inside an editable field or a confirmation/modal dialog is open.
 */
export function resolveLedgerHotkeyAction(
  event: KeyboardEventLike,
  options: { isEditableTarget: boolean; hasOpenDialog: boolean }
): LedgerHotkeyCommand | null {
  if (event.defaultPrevented || options.isEditableTarget || options.hasOpenDialog) {
    return null;
  }
  if (event.metaKey || event.shiftKey) {
    return null;
  }

  const code = event.code ?? '';
  const key = event.key;

  if (event.ctrlKey && event.altKey) {
    if (code === 'Digit1' || code === 'Numpad1' || key === '1') {
      return { type: 'ENTER_ACCOUNT', account: 'SDC' };
    }
    if (code === 'Digit2' || code === 'Numpad2' || key === '2') {
      return { type: 'ENTER_ACCOUNT', account: 'OPN' };
    }
    if (code === 'Digit0' || code === 'Numpad0' || key === '0') {
      return { type: 'ENTER_LOBBY' };
    }
    return null;
  }

  if (event.ctrlKey && !event.altKey) {
    if (code === 'Backslash' || key === '\\') {
      return { type: 'TOGGLE_LAST_ACCOUNT' };
    }
  }

  return null;
}

interface UseLedgerHotkeysOptions {
  onSelectAccount: (account: AccountCode) => void;
  onSelectLobby: () => void;
  onToggleLastAccount: () => void;
}

export function useLedgerHotkeys({
  onSelectAccount,
  onSelectLobby,
  onToggleLastAccount,
}: UseLedgerHotkeysOptions): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const command = resolveLedgerHotkeyAction(event, {
        isEditableTarget: isEditableEventTarget(event.target),
        hasOpenDialog: hasActiveModalDialog(),
      });
      if (!command) return;

      event.preventDefault();
      if (command.type === 'ENTER_ACCOUNT') {
        onSelectAccount(command.account);
      } else if (command.type === 'ENTER_LOBBY') {
        onSelectLobby();
      } else {
        onToggleLastAccount();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onSelectAccount, onSelectLobby, onToggleLastAccount]);
}
