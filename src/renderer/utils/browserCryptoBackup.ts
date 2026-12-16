const BROWSER_MAGIC = new TextEncoder().encode('NOTARYWEB1'); // 10 bytes
const SALT_LEN = 16;
const IV_LEN = 12;

async function deriveWebAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations: 210_000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptBytesForBrowserBackup(sqliteBytes: Uint8Array, passphrase: string): Promise<Uint8Array> {
  if (!passphrase || passphrase.length < 8) {
    throw new Error('يجب أن تتكون عبارة المرور من 8 أحرف على الأقل.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(SALT_LEN));
  const iv = crypto.getRandomValues(new Uint8Array(IV_LEN));
  const key = await deriveWebAesKey(passphrase, salt);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    Uint8Array.from(sqliteBytes).buffer
  );
  const cipherBytes = new Uint8Array(cipherBuffer);

  const out = new Uint8Array(BROWSER_MAGIC.length + SALT_LEN + IV_LEN + cipherBytes.length);
  out.set(BROWSER_MAGIC, 0);
  out.set(salt, BROWSER_MAGIC.length);
  out.set(iv, BROWSER_MAGIC.length + SALT_LEN);
  out.set(cipherBytes, BROWSER_MAGIC.length + SALT_LEN + IV_LEN);
  return out;
}

export async function decryptBytesFromBrowserBackup(encryptedBytes: Uint8Array, passphrase: string): Promise<Uint8Array> {
  const headerLen = BROWSER_MAGIC.length;
  if (encryptedBytes.length < headerLen + SALT_LEN + IV_LEN + 16) {
    throw new Error('ملف النسخة الاحتياطية غير صالح أو تالف.');
  }
  for (let i = 0; i < headerLen; i++) {
    if (encryptedBytes[i] !== BROWSER_MAGIC[i]) {
      throw new Error('صيغة الملف لا تطابق نسخة المتصفح المشفرة (.notarybak).');
    }
  }
  const salt = encryptedBytes.slice(headerLen, headerLen + SALT_LEN);
  const iv = encryptedBytes.slice(headerLen + SALT_LEN, headerLen + SALT_LEN + IV_LEN);
  const cipher = encryptedBytes.slice(headerLen + SALT_LEN + IV_LEN);
  const key = await deriveWebAesKey(passphrase, salt);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    cipher.buffer as ArrayBuffer
  );
  return new Uint8Array(plainBuf);
}

export function triggerBlobDownload(bytes: Uint8Array | string, filename: string, mimeType: string): void {
  const blob =
    typeof bytes === 'string'
      ? new Blob([bytes], { type: mimeType })
      : new Blob([Uint8Array.from(bytes).buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
