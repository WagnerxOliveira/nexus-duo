import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:nexus_duo/core/crypto/e2ee_cipher.dart';
import 'package:nexus_duo/core/crypto/e2ee_vault_backup_cipher.dart';
import 'package:nexus_duo/core/errors/app_failure.dart';

void main() {
  group('E2EE Vault Golden Vectors (PBKDF2-HMAC-SHA256 310k + AES-256-GCM)', () {
    late List<Map<String, dynamic>> vectors;
    late Pbkdf2AesGcmVaultCipher vaultCipher;

    setUpAll(() {
      final file = File(
        '../../packages/contracts/e2ee_vault_golden_vectors.json',
      );
      expect(
        file.existsSync(),
        isTrue,
        reason:
            'Shared contract packages/contracts/e2ee_vault_golden_vectors.json must exist',
      );
      final contract =
          jsonDecode(file.readAsStringSync()) as Map<String, dynamic>;
      vectors = (contract['vectors'] as List<dynamic>)
          .cast<Map<String, dynamic>>();
      expect(vectors.length, equals(3));
      vaultCipher = Pbkdf2AesGcmVaultCipher();
    });

    test(
      'matches all 3 golden vectors byte-for-byte (derived key, ciphertext||tag, decrypt)',
      () async {
        for (final vector in vectors) {
          final id = vector['id'] as String;
          final userId = vector['user_id'] as String;
          final passphrase = vector['passphrase'] as String;
          final privateKeyB64 = vector['private_key_b64'] as String;
          final saltB64 = vector['salt_b64'] as String;
          final nonceB64 = vector['nonce_b64'] as String;
          final expectedAad = vector['aad_utf8'] as String;
          final expectedDerivedKeyB64 =
              vector['expected_derived_key_b64'] as String;
          final expectedEncryptedB64 =
              vector['expected_encrypted_private_key_b64'] as String;

          final salt = base64Decode(saltB64);
          final nonce = base64Decode(nonceB64);
          final privateKeyBytes = base64Decode(privateKeyB64);

          // 1. PBKDF2-HMAC-SHA256 310,000 iterations derived key check
          final derived = await vaultCipher.deriveKeyBytes(
            passphrase: passphrase,
            salt: salt,
          );
          expect(
            base64Encode(derived),
            equals(expectedDerivedKeyB64),
            reason: '$id: PBKDF2 derived key mismatch',
          );

          // 2. AES-256-GCM deterministic encrypt check (cipherText || authTag16)
          final encrypted = await vaultCipher.encryptPrivateKey(
            privateKeyBytes: privateKeyBytes,
            passphrase: passphrase,
            userId: userId,
            saltOverride: salt,
            nonceOverride: nonce,
          );
          expect(
            encrypted.encryptedPrivateKeyB64,
            equals(expectedEncryptedB64),
            reason: '$id: encrypted_private_key_b64 mismatch',
          );
          expect(
            encrypted.aadUtf8,
            equals(expectedAad),
            reason: '$id: AAD mismatch',
          );
          expect(encrypted.saltB64, equals(saltB64));
          expect(encrypted.nonceB64, equals(nonceB64));
          expect(encrypted.kdfParams['algorithm'], 'pbkdf2-hmac-sha256');
          expect(encrypted.kdfParams['iterations'], 310000);

          // 3. Decrypt back to exact 32-byte X25519 private key
          final decrypted = await vaultCipher.decryptPrivateKey(
            backup: encrypted,
            passphrase: passphrase,
            userId: userId,
          );
          expect(
            base64Encode(decrypted),
            equals(privateKeyB64),
            reason: '$id: decrypted X25519 private key mismatch',
          );
        }
      },
      timeout: const Timeout(Duration(minutes: 2)),
    );

    test(
      'rejects wrong passphrase, wrong userId (AAD forgery), and tampered ciphertext',
      () async {
        final v = vectors.first;
        final backup = EncryptedKeyBackupPayload(
          encryptedPrivateKeyB64:
              v['expected_encrypted_private_key_b64'] as String,
          saltB64: v['salt_b64'] as String,
          nonceB64: v['nonce_b64'] as String,
          kdfParams: Pbkdf2AesGcmVaultCipher.defaultKdfParams(),
        );

        // Wrong passphrase
        await expectLater(
          () => vaultCipher.decryptPrivateKey(
            backup: backup,
            passphrase: 'WrongPassphrase#2026!',
            userId: v['user_id'] as String,
          ),
          throwsA(
            isA<CryptoFailure>().having(
              (f) => f.code,
              'code',
              'VAULT_MAC_VERIFICATION_FAILED',
            ),
          ),
        );

        // Wrong userId (AAD mismatch)
        await expectLater(
          () => vaultCipher.decryptPrivateKey(
            backup: backup,
            passphrase: v['passphrase'] as String,
            userId: '99999999-9999-4999-8999-999999999999',
          ),
          throwsA(
            isA<CryptoFailure>().having(
              (f) => f.code,
              'code',
              'VAULT_MAC_VERIFICATION_FAILED',
            ),
          ),
        );

        // Bit-flipped ciphertext
        final tamperedBytes = base64Decode(backup.encryptedPrivateKeyB64);
        tamperedBytes[0] = tamperedBytes[0] ^ 0xFF;
        final tamperedBackup = EncryptedKeyBackupPayload(
          encryptedPrivateKeyB64: base64Encode(tamperedBytes),
          saltB64: backup.saltB64,
          nonceB64: backup.nonceB64,
          kdfParams: backup.kdfParams,
        );
        await expectLater(
          () => vaultCipher.decryptPrivateKey(
            backup: tamperedBackup,
            passphrase: v['passphrase'] as String,
            userId: v['user_id'] as String,
          ),
          throwsA(isA<CryptoFailure>()),
        );
      },
      timeout: const Timeout(Duration(minutes: 2)),
    );

    test(
      'seals and unseals SecureKeyVault restoring exact X25519 key pair',
      () async {
        const claraPriv = 'YGkk4j92xxx0nYxvZXaTDjvg5nfX6c7kGaJyy7WcYEw=';
        const claraPub = 'Lf5/8h/sZzBwu7f1D7KRq9Edf0y1NSFzFbjhiwrqs2E=';
        const userId = '11111111-1111-4111-8111-111111111111';
        const passphrase = 'DuoVault#2026';

        final sourceVault = InMemorySecureKeyVault.fromBase64(
          privateKeyB64: claraPriv,
          publicKeyB64: claraPub,
        );
        final backup = await vaultCipher.sealVault(
          keyVault: sourceVault,
          userId: userId,
          passphrase: passphrase,
        );

        final targetVault = InMemorySecureKeyVault();
        final restoredPubB64 = await vaultCipher.unsealToVault(
          keyVault: targetVault,
          userId: userId,
          passphrase: passphrase,
          backup: backup,
        );

        expect(restoredPubB64, equals(claraPub));
        final restoredCipher = AesGcmE2EECipher(keyVault: targetVault);
        expect(await restoredCipher.getOrCreatePublicKeyB64(), claraPub);
      },
      timeout: const Timeout(Duration(minutes: 2)),
    );
  });
}
