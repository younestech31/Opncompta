import crypto from 'node:crypto';
import fs from 'node:fs';

const MAGIC_HEADER = Buffer.from('NOTARYDZ1', 'ascii'); // 9 bytes
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

export function encryptBackupPayload(sqliteBytes: Uint8Array, passphrase: string): Buffer {
  if (!passphrase || passphrase.length < 8) {
    throw new Error('Passphrase must be at least 8 characters');
  }
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = crypto.scryptSync(passphrase, salt, 32, SCRYPT_PARAMS);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(sqliteBytes)), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([MAGIC_HEADER, salt, iv, authTag, encrypted]);
}

export function decryptBackupPayload(encryptedFile: Buffer, passphrase: string): Uint8Array {
  const minLen = MAGIC_HEADER.length + SALT_LEN + IV_LEN + TAG_LEN;
  if (encryptedFile.length < minLen) {
    throw new Error('Corrupted backup file');
  }
  const header = encryptedFile.subarray(0, MAGIC_HEADER.length);
  if (!header.equals(MAGIC_HEADER)) {
    throw new Error('Invalid notary backup header');
  }

  let offset = MAGIC_HEADER.length;
  const salt = encryptedFile.subarray(offset, offset + SALT_LEN);
  offset += SALT_LEN;
  const iv = encryptedFile.subarray(offset, offset + IV_LEN);
  offset += IV_LEN;
  const authTag = encryptedFile.subarray(offset, offset + TAG_LEN);
  offset += TAG_LEN;
  const ciphertext = encryptedFile.subarray(offset);

  const key = crypto.scryptSync(passphrase, salt, 32, SCRYPT_PARAMS);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return new Uint8Array(decrypted);
}

export function writeEncryptedBackupFile(sqliteBytes: Uint8Array, passphrase: string, targetPath: string): void {
  const payload = encryptBackupPayload(sqliteBytes, passphrase);
  fs.writeFileSync(targetPath, payload);
}

export function readEncryptedBackupFile(sourcePath: string, passphrase: string): Uint8Array {
  const buf = fs.readFileSync(sourcePath);
  return decryptBackupPayload(buf, passphrase);
}
