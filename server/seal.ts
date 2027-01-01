import { createCipheriv, createDecipheriv } from 'node:crypto';

/** Encrypts what would say who somebody is. */
export interface Seal {
  seal: (data: string | Uint8Array) => Buffer;
  /** Throws if the data was sealed with another key, or has changed since. */
  open: (sealed: Uint8Array) => Buffer;
}

const CIPHER = 'aes-256-gcm-siv';
/**
 * The same for everything, so that the same ID always looks the same and can be found again. With
 * most ciphers that would be a serious mistake. This one (RFC 8452) gives nothing else away.
 */
const NONCE = Buffer.alloc(12);
const TAG = 16;

/** `key` has 64 hexadecimal digits. */
export function sealWith(key: string): Seal {
  if (!/^[0-9a-f]{64}$/i.test(key)) throw new Error('STORE_KEY must have 64 hexadecimal digits');
  const secret = Buffer.from(key, 'hex');
  const options = { authTagLength: TAG } as const;
  return {
    seal: (data) => {
      const cipher = createCipheriv(CIPHER as 'aes-256-gcm', secret, NONCE, options);
      const sealed = cipher.update(data);
      cipher.final();
      return Buffer.concat([cipher.getAuthTag(), sealed]);
    },
    open: (sealed) => {
      const decipher = createDecipheriv(CIPHER as 'aes-256-gcm', secret, NONCE, options);
      decipher.setAuthTag(sealed.subarray(0, TAG));
      const data = decipher.update(sealed.subarray(TAG));
      decipher.final();
      return data;
    },
  };
}
