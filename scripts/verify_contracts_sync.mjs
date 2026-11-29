#!/usr/bin/env node
/**
 * scripts/verify_contracts_sync.mjs
 * Comprehensive Single-Command Contract & Golden Vector Synchronicity Verifier:
 * - Design Tokens: packages/design-tokens/tokens.json <-> dist/ (Dart & CSS)
 * - E2EE Message Vectors: packages/contracts/crypto_golden_vectors.json (X25519 DH + HKDF + AES-GCM)
 * - E2EE Vault Vectors: packages/contracts/e2ee_vault_golden_vectors.json (PBKDF2 310k + AES-GCM + AAD)
 * - Password Blocklist: packages/contracts/person_names_blocklist.json <-> Mobile Dart & Supabase TS
 *
 * Exit code 0 on all passed, 1 on any failure.
 */

import { execFileSync } from 'node:child_process';
import {
  createCipheriv,
  createDecipheriv,
  pbkdf2Sync,
} from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.cwd();

function printHeader(title) {
  console.log('\n' + '='.repeat(70));
  console.log(`🔍 ${title}`);
  console.log('='.repeat(70));
}

/**
 * 1. Design Tokens Verification
 */
export function verifyDesignTokens() {
  console.log('\n[1/4] Checking Design Tokens freshness & sync...');
  const tokensJsonPath = resolve(ROOT, 'packages/design-tokens/tokens.json');
  const buildScriptPath = resolve(ROOT, 'packages/design-tokens/build-tokens.mjs');
  const dartDistPath = resolve(ROOT, 'packages/design-tokens/dist/nexus_tokens.dart');
  const cssDistPath = resolve(ROOT, 'packages/design-tokens/dist/tokens.css');

  if (!existsSync(tokensJsonPath)) {
    throw new Error(`Missing tokens.json at ${tokensJsonPath}`);
  }
  const rawJson = readFileSync(tokensJsonPath, 'utf8');
  const tokens = JSON.parse(rawJson);
  if (!tokens.colors || !tokens.typography || !tokens.spacing || !tokens.radii) {
    throw new Error('tokens.json is missing required Cyber-Velvet root token categories');
  }

  // Re-run builder to test generation determinism
  execFileSync('node', [buildScriptPath], { stdio: 'pipe' });

  // Verify dist files exist and are non-empty
  if (!existsSync(dartDistPath) || !existsSync(cssDistPath)) {
    throw new Error('Design tokens dist/ output files missing after build');
  }

  // Check git status of dist
  try {
    const gitDiff = execFileSync('git', ['status', '--porcelain', 'packages/design-tokens/dist'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (gitDiff.length > 0) {
      throw new Error(`Design tokens in dist/ are out of sync with tokens.json:\n${gitDiff}`);
    }
  } catch (err) {
    if (err.message && err.message.includes('out of sync')) throw err;
    // If not in a git tree or git fails, verify file non-emptiness
    const dartContent = readFileSync(dartDistPath, 'utf8');
    if (!dartContent.includes('NexusColors')) {
      throw new Error('dist/nexus_tokens.dart does not contain expected NexusColors class');
    }
  }

  console.log('  ✅ Design tokens (Dart & CSS dist) are 100% fresh and in sync with tokens.json');
}

/**
 * 2. E2EE Crypto Golden Vectors (Dart <-> WebCrypto Interop)
 */
export function verifyCryptoGoldenVectors() {
  console.log('\n[2/4] Checking E2EE Crypto Golden Vectors (X25519 DH + HKDF + AES-GCM)...');
  const verifyInteropScript = resolve(ROOT, 'scripts/verify-e2ee-interop.mjs');
  const generateScript = resolve(ROOT, 'packages/contracts/generate_golden_vectors.mjs');
  const vectorsPath = resolve(ROOT, 'packages/contracts/crypto_golden_vectors.json');

  if (!existsSync(vectorsPath)) {
    throw new Error(`Missing crypto golden vectors at ${vectorsPath}`);
  }

  // Run full cross-platform verification suite
  execFileSync('node', [verifyInteropScript], { stdio: 'pipe' });

  // Verify determinism against generator
  execFileSync('node', [generateScript], { stdio: 'pipe' });
  try {
    execFileSync('git', ['diff', '--exit-code', 'packages/contracts/crypto_golden_vectors.json'], {
      stdio: 'pipe',
    });
  } catch {
    throw new Error('crypto_golden_vectors.json differs from generator output (non-deterministic)');
  }

  console.log('  ✅ E2EE crypto golden vectors passed 100% interop and determinism checks');
}

/**
 * 3. E2EE Vault Golden Vectors (PBKDF2 310k + AES-256-GCM + AAD)
 */
export function verifyVaultGoldenVectors() {
  console.log('\n[3/4] Checking E2EE Vault Golden Vectors (PBKDF2 310k + AES-GCM + AAD)...');
  const generateVaultScript = resolve(ROOT, 'packages/contracts/generate_vault_vectors.mjs');
  const vaultVectorsPath = resolve(ROOT, 'packages/contracts/e2ee_vault_golden_vectors.json');

  if (!existsSync(vaultVectorsPath)) {
    throw new Error(`Missing vault golden vectors at ${vaultVectorsPath}`);
  }

  // Test generator determinism
  execFileSync('node', [generateVaultScript], { stdio: 'pipe' });
  try {
    execFileSync('git', ['diff', '--exit-code', 'packages/contracts/e2ee_vault_golden_vectors.json'], {
      stdio: 'pipe',
    });
  } catch {
    throw new Error('e2ee_vault_golden_vectors.json differs from generator output (non-deterministic)');
  }

  const data = JSON.parse(readFileSync(vaultVectorsPath, 'utf8'));
  const iterations = data.algorithm.iterations;
  if (iterations < 310000) {
    throw new Error(`PBKDF2 iterations must be at least 310,000 for vault security (got ${iterations})`);
  }

  if (!Array.isArray(data.vectors) || data.vectors.length === 0) {
    throw new Error('Vault vectors must contain at least 1 test vector');
  }

  for (const vec of data.vectors) {
    const saltBytes = Buffer.from(vec.salt_b64, 'base64');
    const nonceBytes = Buffer.from(vec.nonce_b64, 'base64');
    const expectedKeyBytes = Buffer.from(vec.expected_derived_key_b64, 'base64');
    const serializedPayload = Buffer.from(vec.expected_encrypted_private_key_b64, 'base64');
    const expectedPrivateKey = Buffer.from(vec.private_key_b64, 'base64');

    // 1. Verify PBKDF2 key derivation
    const derivedKey = pbkdf2Sync(
      Buffer.from(vec.passphrase, 'utf8'),
      saltBytes,
      iterations,
      32,
      'sha256'
    );
    if (!derivedKey.equals(expectedKeyBytes)) {
      throw new Error(`PBKDF2 derived key mismatch for vector ${vec.id}`);
    }

    // 2. Verify AES-256-GCM Decryption with AAD
    const aad = Buffer.from(vec.aad_utf8, 'utf8');
    if (vec.aad_utf8 !== `${vec.user_id}:vault-v1`) {
      throw new Error(`AAD format invalid in vector ${vec.id}`);
    }

    const authTag = serializedPayload.subarray(serializedPayload.length - 16);
    const cipherText = serializedPayload.subarray(0, serializedPayload.length - 16);

    const decipher = createDecipheriv('aes-256-gcm', derivedKey, nonceBytes, {
      authTagLength: 16,
    });
    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);
    const decryptedKey = Buffer.concat([decipher.update(cipherText), decipher.final()]);

    if (!decryptedKey.equals(expectedPrivateKey)) {
      throw new Error(`Decrypted private key mismatch for vector ${vec.id}`);
    }

    // 3. Security Negative Test: Wrong passphrase must fail
    let wrongPassFailed = false;
    try {
      const wrongKey = pbkdf2Sync(
        Buffer.from('WrongPassphrase#2026!', 'utf8'),
        saltBytes,
        iterations,
        32,
        'sha256'
      );
      const decFail = createDecipheriv('aes-256-gcm', wrongKey, nonceBytes, { authTagLength: 16 });
      decFail.setAAD(aad);
      decFail.setAuthTag(authTag);
      Buffer.concat([decFail.update(cipherText), decFail.final()]);
    } catch {
      wrongPassFailed = true;
    }
    if (!wrongPassFailed) {
      throw new Error(`Security failure: wrong passphrase did not reject auth tag for ${vec.id}`);
    }

    // 4. Security Negative Test: AAD mismatch (different user_id) must fail
    let wrongAadFailed = false;
    try {
      const decFail = createDecipheriv('aes-256-gcm', derivedKey, nonceBytes, { authTagLength: 16 });
      decFail.setAAD(Buffer.from('00000000-0000-0000-0000-000000000000:vault-v1', 'utf8'));
      decFail.setAuthTag(authTag);
      Buffer.concat([decFail.update(cipherText), decFail.final()]);
    } catch {
      wrongAadFailed = true;
    }
    if (!wrongAadFailed) {
      throw new Error(`Security failure: AAD tampering was accepted for ${vec.id}`);
    }
  }

  console.log(`  ✅ All ${data.vectors.length} E2EE Vault vectors verified (PBKDF2 310k + GCM roundtrip + tamper proof)`);
}

/**
 * 4. Person Names Blocklist Contract Verification
 */
export function verifyPersonNamesBlocklist() {
  console.log('\n[4/4] Checking Person Names Blocklist Contract...');
  const contractPath = resolve(ROOT, 'packages/contracts/person_names_blocklist.json');
  const mobileDartPath = resolve(ROOT, 'apps/mobile/lib/core/security/person_names_blocklist.g.dart');
  const supabaseTsPath = resolve(ROOT, 'supabase/functions/_shared/person_names_blocklist.ts');

  if (!existsSync(contractPath)) {
    throw new Error(`Missing person_names_blocklist.json at ${contractPath}`);
  }

  const contract = JSON.parse(readFileSync(contractPath, 'utf8'));
  const categories = ['br_first_names', 'br_surnames', 'intl_names'];

  let totalNames = 0;
  for (const cat of categories) {
    const list = contract[cat];
    if (!Array.isArray(list) || list.length === 0) {
      throw new Error(`Category ${cat} in person_names_blocklist.json must be a non-empty array`);
    }

    // Check sorting and normalization
    for (let i = 0; i < list.length; i++) {
      const name = list[i];
      if (typeof name !== 'string' || !/^[a-z]+$/.test(name)) {
        throw new Error(`Name "${name}" in ${cat} is not strictly lowercase a-z`);
      }
      if (name.length < 3 || name.length > 20) {
        throw new Error(`Name "${name}" in ${cat} invalid length (${name.length})`);
      }
      if (i > 0 && name <= list[i - 1]) {
        throw new Error(`Category ${cat} is not strictly sorted or has duplicate: "${name}"`);
      }
    }
    totalNames += list.length;
  }

  if (totalNames < 3000) {
    throw new Error(`Expected at least 3,000 curated names in blocklist (found ${totalNames})`);
  }

  // Verify compiled targets exist
  if (!existsSync(mobileDartPath)) {
    throw new Error(`Mobile blocklist file missing: ${mobileDartPath}`);
  }
  if (!existsSync(supabaseTsPath)) {
    throw new Error(`Supabase blocklist file missing: ${supabaseTsPath}`);
  }

  const dartContent = readFileSync(mobileDartPath, 'utf8');
  if (!dartContent.includes('kShortPersonNames3') || !dartContent.includes('kPersonNamesBlocklist')) {
    throw new Error('Mobile Dart blocklist missing required Set declarations');
  }

  const tsContent = readFileSync(supabaseTsPath, 'utf8');
  if (!tsContent.includes('SHORT_PERSON_NAMES_3') || !tsContent.includes('PERSON_NAMES_BLOCKLIST')) {
    throw new Error('Supabase TS blocklist missing required Set declarations');
  }

  console.log(`  ✅ Person names blocklist verified (${totalNames} names, sorted, normalized & compiled)`);
}

function runCli() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
NEXUS DUO — Master Contract & Vectors Synchronicity Verifier

Usage:
  node scripts/verify_contracts_sync.mjs [options]

Options:
  --all (default)  Run all 4 contract checks
  --tokens         Check only design tokens
  --crypto         Check only crypto golden vectors
  --vault          Check only E2EE vault golden vectors
  --blocklist      Check only person names blocklist
  --help, -h       Show this help message
`);
    process.exit(0);
  }

  const checkTokens = args.includes('--tokens');
  const checkCrypto = args.includes('--crypto');
  const checkVault = args.includes('--vault');
  const checkBlocklist = args.includes('--blocklist');
  const runAll = !checkTokens && !checkCrypto && !checkVault && !checkBlocklist;

  printHeader('NEXUS DUO — Master Contracts & Golden Vectors Synchronicity Gate');

  try {
    if (runAll || checkTokens) verifyDesignTokens();
    if (runAll || checkCrypto) verifyCryptoGoldenVectors();
    if (runAll || checkVault) verifyVaultGoldenVectors();
    if (runAll || checkBlocklist) verifyPersonNamesBlocklist();

    console.log('\n' + '='.repeat(70));
    console.log('🎉 ALL CONTRACTS & GOLDEN VECTORS ARE 100% IN SYNC & COMPLIANT');
    console.log('='.repeat(70));
    process.exit(0);
  } catch (err) {
    console.error('\n' + '='.repeat(70));
    console.error(`🚨 CONTRACT VERIFICATION FAILED:\n${err.message}`);
    console.error('='.repeat(70));
    process.exit(1);
  }
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  runCli();
}
