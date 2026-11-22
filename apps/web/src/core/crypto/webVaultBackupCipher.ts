import {
  AES_GCM_NONCE_LENGTH,
  AES_GCM_TAG_LENGTH_BITS,
  AES_GCM_TAG_LENGTH_BYTES,
  X25519_KEY_LENGTH,
  base64ToBytes,
  bytesToBase64,
} from '@/core/crypto/webCryptoCipher';

export const VAULT_KDF_ALGORITHM = 'pbkdf2-hmac-sha256' as const;
export const VAULT_PBKDF2_ITERATIONS = 310_000;
export const VAULT_SALT_LENGTH_BYTES = 16;
export const VAULT_DERIVED_KEY_LENGTH_BYTES = 32;
export const VAULT_KEY_VERSION = 1;
export const VAULT_MIN_PASSPHRASE_LENGTH = 6;

export interface VaultKdfParams {
  algorithm: typeof VAULT_KDF_ALGORITHM;
  iterations: number;
  hash: 'SHA-256';
  key_length_bytes: number;
}

export interface EncryptedVaultBackupPayload {
  encryptedPrivateKeyB64: string;
  saltB64: string;
  nonceB64: string;
  aadUtf8: string;
  keyVersion: number;
  kdfParams: VaultKdfParams;
}

export interface EncryptVaultKeyParams {
  privateKeyB64: string;
  passphrase: string;
  userId: string;
  /** Optional 16-byte Base64 salt strictly for deterministic golden-vector tests */
  deterministicSaltB64?: string;
  /** Optional 12-byte Base64 nonce strictly for deterministic golden-vector tests */
  deterministicNonceB64?: string;
  /** Defaults to 310,000 (OWASP PBKDF2-HMAC-SHA256) */
  iterations?: number;
}

export interface DecryptVaultKeyParams {
  encryptedPrivateKeyB64: string;
  saltB64: string;
  nonceB64: string;
  passphrase: string;
  userId: string;
  iterations?: number;
}

const textEncoder = new TextEncoder();

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getSubtleCrypto(): SubtleCrypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.subtle) {
    throw new Error('WebCrypto SubtleCrypto API is not available in this runtime.');
  }
  return cryptoObj.subtle;
}

function getRandomBytes(length: number): Uint8Array {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.getRandomValues) {
    throw new Error('CSPRNG crypto.getRandomValues is not available in this runtime.');
  }
  const bytes = new Uint8Array(length);
  cryptoObj.getRandomValues(bytes);
  return bytes;
}

export function buildVaultAadUtf8(userId: string): string {
  const normalized = userId.trim();
  if (!normalized) {
    throw new Error('userId is required to build vault AAD.');
  }
  return `${normalized}:vault-v1`;
}

/**
 * NEXUS DUO Multi-Device Zero-Knowledge E2EE Key Vault Cipher (Mobile <-> Web).
 *
 * Binary contract (100% interoperable with Dart E2eeKeyVaultBackupCipher):
 * - KDF: PBKDF2-HMAC-SHA256, 310,000 iterations, 16-byte random salt, 32-byte AES key
 * - Cipher: AES-256-GCM, 12-byte random IV (nonce), 128-bit auth tag
 * - AAD: UTF-8(`${userId}:vault-v1`)
 * - Plaintext: Raw 32-byte X25519 private key
 * - Serialization: Base64(cipherTextBytes || authTag16Bytes)
 */
export class WebVaultBackupCipher {
  async deriveVaultKeyBytes(
    passphrase: string,
    saltBytes: Uint8Array,
    iterations: number = VAULT_PBKDF2_ITERATIONS,
  ): Promise<Uint8Array> {
    if (!passphrase || passphrase.length === 0) {
      throw new Error('Passphrase cannot be empty.');
    }
    if (saltBytes.length !== VAULT_SALT_LENGTH_BYTES) {
      throw new Error(
        `Invalid vault salt length: expected ${VAULT_SALT_LENGTH_BYTES}, got ${saltBytes.length}`,
      );
    }
    if (!Number.isInteger(iterations) || iterations < VAULT_PBKDF2_ITERATIONS) {
      throw new Error(
        `PBKDF2 iterations must be an integer >= ${VAULT_PBKDF2_ITERATIONS}.`,
      );
    }

    const subtle = getSubtleCrypto();
    const baseKey = await subtle.importKey(
      'raw',
      toArrayBuffer(textEncoder.encode(passphrase)),
      'PBKDF2',
      false,
      ['deriveBits'],
    );

    const derivedBits = await subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: toArrayBuffer(saltBytes),
        iterations,
      },
      baseKey,
      VAULT_DERIVED_KEY_LENGTH_BYTES * 8,
    );

    return new Uint8Array(derivedBits);
  }

  private async importAesKey(
    keyBytes: Uint8Array,
    usages: KeyUsage[],
  ): Promise<CryptoKey> {
    const subtle = getSubtleCrypto();
    return subtle.importKey(
      'raw',
      toArrayBuffer(keyBytes),
      { name: 'AES-GCM', length: 256 },
      false,
      usages,
    );
  }

  async encryptPrivateKey(
    params: EncryptVaultKeyParams,
  ): Promise<EncryptedVaultBackupPayload> {
    const privateKeyBytes = base64ToBytes(params.privateKeyB64);
    if (privateKeyBytes.length !== X25519_KEY_LENGTH) {
      throw new Error(
        `Invalid X25519 private key length: expected ${X25519_KEY_LENGTH}, got ${privateKeyBytes.length}`,
      );
    }

    const iterations = params.iterations ?? VAULT_PBKDF2_ITERATIONS;
    const saltBytes = params.deterministicSaltB64
      ? base64ToBytes(params.deterministicSaltB64)
      : getRandomBytes(VAULT_SALT_LENGTH_BYTES);

    if (saltBytes.length !== VAULT_SALT_LENGTH_BYTES) {
      throw new Error(
        `Invalid vault salt length: expected ${VAULT_SALT_LENGTH_BYTES}, got ${saltBytes.length}`,
      );
    }

    const nonceBytes = params.deterministicNonceB64
      ? base64ToBytes(params.deterministicNonceB64)
      : getRandomBytes(AES_GCM_NONCE_LENGTH);

    if (nonceBytes.length !== AES_GCM_NONCE_LENGTH) {
      throw new Error(
        `Invalid AES-GCM nonce length: expected ${AES_GCM_NONCE_LENGTH}, got ${nonceBytes.length}`,
      );
    }

    const derivedKeyBytes = await this.deriveVaultKeyBytes(
      params.passphrase,
      saltBytes,
      iterations,
    );
    const aesKey = await this.importAesKey(derivedKeyBytes, ['encrypt']);
    const aadUtf8 = buildVaultAadUtf8(params.userId);
    const subtle = getSubtleCrypto();

    const encryptedBuffer = await subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(nonceBytes),
        additionalData: toArrayBuffer(textEncoder.encode(aadUtf8)),
        tagLength: AES_GCM_TAG_LENGTH_BITS,
      },
      aesKey,
      toArrayBuffer(privateKeyBytes),
    );

    return {
      encryptedPrivateKeyB64: bytesToBase64(new Uint8Array(encryptedBuffer)),
      saltB64: bytesToBase64(saltBytes),
      nonceB64: bytesToBase64(nonceBytes),
      aadUtf8,
      keyVersion: VAULT_KEY_VERSION,
      kdfParams: {
        algorithm: VAULT_KDF_ALGORITHM,
        iterations,
        hash: 'SHA-256',
        key_length_bytes: VAULT_DERIVED_KEY_LENGTH_BYTES,
      },
    };
  }

  async decryptPrivateKey(params: DecryptVaultKeyParams): Promise<string> {
    const saltBytes = base64ToBytes(params.saltB64);
    if (saltBytes.length !== VAULT_SALT_LENGTH_BYTES) {
      throw new Error(
        `Invalid vault salt length: expected ${VAULT_SALT_LENGTH_BYTES}, got ${saltBytes.length}`,
      );
    }

    const nonceBytes = base64ToBytes(params.nonceB64);
    if (nonceBytes.length !== AES_GCM_NONCE_LENGTH) {
      throw new Error(
        `Invalid AES-GCM nonce length: expected ${AES_GCM_NONCE_LENGTH}, got ${nonceBytes.length}`,
      );
    }

    const cipherBytes = base64ToBytes(params.encryptedPrivateKeyB64);
    if (cipherBytes.length < AES_GCM_TAG_LENGTH_BYTES + X25519_KEY_LENGTH) {
      throw new Error('Encrypted vault payload is invalid or truncated.');
    }

    const iterations = params.iterations ?? VAULT_PBKDF2_ITERATIONS;
    const derivedKeyBytes = await this.deriveVaultKeyBytes(
      params.passphrase,
      saltBytes,
      iterations,
    );
    const aesKey = await this.importAesKey(derivedKeyBytes, ['decrypt']);
    const aadUtf8 = buildVaultAadUtf8(params.userId);
    const subtle = getSubtleCrypto();

    let plainBuffer: ArrayBuffer;
    try {
      plainBuffer = await subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: toArrayBuffer(nonceBytes),
          additionalData: toArrayBuffer(textEncoder.encode(aadUtf8)),
          tagLength: AES_GCM_TAG_LENGTH_BITS,
        },
        aesKey,
        toArrayBuffer(cipherBytes),
      );
    } catch {
      throw new Error(
        'Frase-Cofre incorreta ou backup E2EE inválido (falha de autenticação AES-256-GCM).',
      );
    }

    const plainBytes = new Uint8Array(plainBuffer);
    if (plainBytes.length !== X25519_KEY_LENGTH) {
      throw new Error(
        `Decrypted X25519 private key has unexpected length: ${plainBytes.length}`,
      );
    }

    return bytesToBase64(plainBytes);
  }
}

export const defaultVaultBackupCipher = new WebVaultBackupCipher();
