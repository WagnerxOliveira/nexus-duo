#!/usr/bin/env node
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  pbkdf2Sync,
} from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PBKDF2_ITERATIONS = 310000;
const KEY_LENGTH_BYTES = 32;
const SALT_LENGTH_BYTES = 16;
const NONCE_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH = 16;

function deterministicPrivateKeyBytes(label) {
  const digest = createHash('sha256').update(label, 'utf8').digest();
  const key = Buffer.from(digest);
  // RFC 7748 X25519 clamping
  key[0] &= 0xf8;
  key[31] &= 0x7f;
  key[31] |= 0x40;
  return key;
}

function deterministicBytes(label, length) {
  return createHash('sha256').update(label, 'utf8').digest().subarray(0, length);
}

function deriveVaultKey(passphrase, saltBytes) {
  return pbkdf2Sync(
    Buffer.from(passphrase, 'utf8'),
    saltBytes,
    PBKDF2_ITERATIONS,
    KEY_LENGTH_BYTES,
    'sha256'
  );
}

function encryptVaultPrivateKey({
  userId,
  passphrase,
  saltBytes,
  nonceBytes,
  privateKeyBytes,
}) {
  const derivedKey = deriveVaultKey(passphrase, saltBytes);
  const aadUtf8 = `${userId}:vault-v1`;
  const aad = Buffer.from(aadUtf8, 'utf8');

  const cipher = createCipheriv('aes-256-gcm', derivedKey, nonceBytes, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  cipher.setAAD(aad);

  const cipherText = Buffer.concat([cipher.update(privateKeyBytes), cipher.final()]);
  const authTag = cipher.getAuthTag();
  if (authTag.length !== AUTH_TAG_LENGTH) {
    throw new Error(`Unexpected GCM tag length: ${authTag.length}`);
  }

  const serializedPayload = Buffer.concat([cipherText, authTag]);
  return {
    derivedKey,
    aadUtf8,
    serializedPayload,
  };
}

function decryptVaultPrivateKey({
  userId,
  passphrase,
  saltBytes,
  nonceBytes,
  serializedPayload,
}) {
  const derivedKey = deriveVaultKey(passphrase, saltBytes);
  const aad = Buffer.from(`${userId}:vault-v1`, 'utf8');

  if (serializedPayload.length < AUTH_TAG_LENGTH) {
    throw new Error('Encrypted payload too short');
  }
  const cipherText = serializedPayload.subarray(
    0,
    serializedPayload.length - AUTH_TAG_LENGTH
  );
  const authTag = serializedPayload.subarray(
    serializedPayload.length - AUTH_TAG_LENGTH
  );

  const decipher = createDecipheriv('aes-256-gcm', derivedKey, nonceBytes, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAAD(aad);
  decipher.setAuthTag(authTag);

  return Buffer.concat([decipher.update(cipherText), decipher.final()]);
}

const specs = [
  {
    id: 'vault-vector-1-clara-ascii',
    description: 'Clara protege sua chave privada X25519 com frase-cofre ASCII forte',
    user_id: '11111111-1111-4111-8111-111111111111',
    passphrase: 'Valkyrie#Duo2026!Safe',
    privateKeyBytes: deterministicPrivateKeyBytes('nexus-duo-golden-clara-valkyrie-v1'),
    saltBytes: deterministicBytes('nexus-vault-salt-1', SALT_LENGTH_BYTES),
    nonceBytes: deterministicBytes('nexus-vault-nonce-1', NONCE_LENGTH_BYTES),
  },
  {
    id: 'vault-vector-2-lucas-ptbr-utf8',
    description: 'Lucas usa frase-cofre PT-BR com acentos e símbolos para testar UTF-8',
    user_id: '22222222-2222-4222-8222-222222222222',
    passphrase: 'Café&Ação-94%Seguro!',
    privateKeyBytes: deterministicPrivateKeyBytes('nexus-duo-golden-lucas-kael-v1'),
    saltBytes: deterministicBytes('nexus-vault-salt-2', SALT_LENGTH_BYTES),
    nonceBytes: deterministicBytes('nexus-vault-nonce-2', NONCE_LENGTH_BYTES),
  },
  {
    id: 'vault-vector-3-bia-emoji-passphrase',
    description: 'Bia usa frase-cofre multi-byte com emoji para sincronizar 2º monitor',
    user_id: '33333333-3333-4333-8333-333333333333',
    passphrase: 'Stardew💜Cozy#2026',
    privateKeyBytes: deterministicPrivateKeyBytes('nexus-duo-golden-bia-cozy-v1'),
    saltBytes: deterministicBytes('nexus-vault-salt-3', SALT_LENGTH_BYTES),
    nonceBytes: deterministicBytes('nexus-vault-nonce-3', NONCE_LENGTH_BYTES),
  },
];

const vectors = specs.map((spec) => {
  const encrypted = encryptVaultPrivateKey({
    userId: spec.user_id,
    passphrase: spec.passphrase,
    saltBytes: spec.saltBytes,
    nonceBytes: spec.nonceBytes,
    privateKeyBytes: spec.privateKeyBytes,
  });

  const recovered = decryptVaultPrivateKey({
    userId: spec.user_id,
    passphrase: spec.passphrase,
    saltBytes: spec.saltBytes,
    nonceBytes: spec.nonceBytes,
    serializedPayload: encrypted.serializedPayload,
  });

  if (!recovered.equals(spec.privateKeyBytes)) {
    throw new Error(`Vault round-trip mismatch for ${spec.id}`);
  }

  return {
    id: spec.id,
    description: spec.description,
    user_id: spec.user_id,
    passphrase: spec.passphrase,
    private_key_b64: spec.privateKeyBytes.toString('base64'),
    salt_b64: spec.saltBytes.toString('base64'),
    nonce_b64: spec.nonceBytes.toString('base64'),
    aad_utf8: encrypted.aadUtf8,
    expected_derived_key_b64: encrypted.derivedKey.toString('base64'),
    expected_encrypted_private_key_b64: encrypted.serializedPayload.toString('base64'),
  };
});

const output = {
  version: '1.0.0',
  algorithm: {
    kdf: 'PBKDF2-HMAC-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt_length_bytes: SALT_LENGTH_BYTES,
    derived_key_length_bytes: KEY_LENGTH_BYTES,
    cipher: 'AES-256-GCM',
    nonce_length_bytes: NONCE_LENGTH_BYTES,
    tag_length_bits: 128,
    aad_format: 'UTF8(user_id + ":vault-v1")',
    plaintext_format: 'Raw 32-byte X25519 private key',
    ciphertext_serialization: 'Base64(cipherTextBytes || authTag16Bytes)',
  },
  vectors,
};

const outPath = resolve(__dirname, 'e2ee_vault_golden_vectors.json');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
console.log(`Generated and self-verified ${vectors.length} E2EE vault golden vectors at ${outPath}`);
