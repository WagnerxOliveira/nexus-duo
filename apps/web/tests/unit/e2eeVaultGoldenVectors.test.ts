import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  VAULT_KDF_ALGORITHM,
  VAULT_PBKDF2_ITERATIONS,
  WebVaultBackupCipher,
  buildVaultAadUtf8,
} from '@/core/crypto/webVaultBackupCipher';
import {
  base64ToBytes,
  bytesToBase64,
} from '@/core/crypto/webCryptoCipher';

interface VaultGoldenVector {
  id: string;
  description: string;
  user_id: string;
  passphrase: string;
  private_key_b64: string;
  salt_b64: string;
  nonce_b64: string;
  aad_utf8: string;
  expected_derived_key_b64: string;
  expected_encrypted_private_key_b64: string;
}

interface VaultGoldenVectorFile {
  version: string;
  algorithm: {
    kdf: string;
    iterations: number;
    salt_length_bytes: number;
    derived_key_length_bytes: number;
    cipher: string;
    nonce_length_bytes: number;
    tag_length_bits: number;
  };
  vectors: VaultGoldenVector[];
}

const vaultVectorsPath = resolve(
  __dirname,
  '../../../../packages/contracts/e2ee_vault_golden_vectors.json',
);
const vaultData = JSON.parse(
  readFileSync(vaultVectorsPath, 'utf-8'),
) as VaultGoldenVectorFile;

describe('WebVaultBackupCipher — Cross-Platform E2EE Vault Golden Vectors (PBKDF2-HMAC-SHA256 310k + AES-256-GCM)', () => {
  const vaultCipher = new WebVaultBackupCipher();

  it('loads all 3 shared vault golden vectors from packages/contracts/e2ee_vault_golden_vectors.json', () => {
    expect(vaultData.version).toBe('1.0.0');
    expect(vaultData.algorithm.iterations).toBe(VAULT_PBKDF2_ITERATIONS);
    expect(vaultData.vectors).toHaveLength(3);
  });

  for (const vector of vaultData.vectors) {
    it(`matches 100% binary compatibility for ${vector.id}`, async () => {
      // 1. AAD contract
      expect(buildVaultAadUtf8(vector.user_id)).toBe(vector.aad_utf8);

      // 2. PBKDF2-HMAC-SHA256 310,000 iterations derived key
      const derivedKey = await vaultCipher.deriveVaultKeyBytes(
        vector.passphrase,
        base64ToBytes(vector.salt_b64),
        vaultData.algorithm.iterations,
      );
      expect(bytesToBase64(derivedKey)).toBe(vector.expected_derived_key_b64);

      // 3. Deterministic encryption matching Base64(cipherText || authTag16)
      const encrypted = await vaultCipher.encryptPrivateKey({
        privateKeyB64: vector.private_key_b64,
        passphrase: vector.passphrase,
        userId: vector.user_id,
        deterministicSaltB64: vector.salt_b64,
        deterministicNonceB64: vector.nonce_b64,
      });

      expect(encrypted.aadUtf8).toBe(vector.aad_utf8);
      expect(encrypted.saltB64).toBe(vector.salt_b64);
      expect(encrypted.nonceB64).toBe(vector.nonce_b64);
      expect(encrypted.kdfParams.algorithm).toBe(VAULT_KDF_ALGORITHM);
      expect(encrypted.kdfParams.iterations).toBe(VAULT_PBKDF2_ITERATIONS);
      expect(encrypted.encryptedPrivateKeyB64).toBe(
        vector.expected_encrypted_private_key_b64,
      );

      // 4. Decryption returns exact 32-byte X25519 private key
      const decryptedPrivateKeyB64 = await vaultCipher.decryptPrivateKey({
        encryptedPrivateKeyB64: vector.expected_encrypted_private_key_b64,
        saltB64: vector.salt_b64,
        nonceB64: vector.nonce_b64,
        passphrase: vector.passphrase,
        userId: vector.user_id,
      });

      expect(decryptedPrivateKeyB64).toBe(vector.private_key_b64);
    });
  }

  it('rejects wrong passphrase, wrong userId (AAD mismatch), and tampered ciphertext', async () => {
    const vector = vaultData.vectors[0]!;

    // Wrong passphrase
    await expect(
      vaultCipher.decryptPrivateKey({
        encryptedPrivateKeyB64: vector.expected_encrypted_private_key_b64,
        saltB64: vector.salt_b64,
        nonceB64: vector.nonce_b64,
        passphrase: 'WrongPassphrase#999!',
        userId: vector.user_id,
      }),
    ).rejects.toThrow();

    // Wrong userId (AAD mismatch — anti-redirection)
    await expect(
      vaultCipher.decryptPrivateKey({
        encryptedPrivateKeyB64: vector.expected_encrypted_private_key_b64,
        saltB64: vector.salt_b64,
        nonceB64: vector.nonce_b64,
        passphrase: vector.passphrase,
        userId: '99999999-9999-4999-8999-999999999999',
      }),
    ).rejects.toThrow();

    // Tampered ciphertext byte
    const tampered = base64ToBytes(vector.expected_encrypted_private_key_b64);
    tampered[0] = (tampered[0] ?? 0) ^ 0xff;
    await expect(
      vaultCipher.decryptPrivateKey({
        encryptedPrivateKeyB64: bytesToBase64(tampered),
        saltB64: vector.salt_b64,
        nonceB64: vector.nonce_b64,
        passphrase: vector.passphrase,
        userId: vector.user_id,
      }),
    ).rejects.toThrow();
  });

  it('generates fresh CSPRNG salt/nonce and round-trips arbitrary private keys', async () => {
    const vector = vaultData.vectors[1]!;

    const first = await vaultCipher.encryptPrivateKey({
      privateKeyB64: vector.private_key_b64,
      passphrase: 'FraseCofre#2026!',
      userId: vector.user_id,
    });
    const second = await vaultCipher.encryptPrivateKey({
      privateKeyB64: vector.private_key_b64,
      passphrase: 'FraseCofre#2026!',
      userId: vector.user_id,
    });

    expect(first.saltB64).not.toBe(second.saltB64);
    expect(first.nonceB64).not.toBe(second.nonceB64);
    expect(first.encryptedPrivateKeyB64).not.toBe(second.encryptedPrivateKeyB64);

    const restored = await vaultCipher.decryptPrivateKey({
      encryptedPrivateKeyB64: first.encryptedPrivateKeyB64,
      saltB64: first.saltB64,
      nonceB64: first.nonceB64,
      passphrase: 'FraseCofre#2026!',
      userId: vector.user_id,
    });

    expect(restored).toBe(vector.private_key_b64);
  });
});
