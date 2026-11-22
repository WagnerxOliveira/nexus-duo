import 'dart:convert';
import 'dart:math';

import 'package:cryptography/cryptography.dart';

import '../errors/app_failure.dart';
import 'e2ee_cipher.dart';

/// Encrypted X25519 private key backup payload synchronized via `user_key_backups`.
///
/// Cross-platform contract (`Mobile <-> Web 2º Monitor`):
/// - KDF: PBKDF2-HMAC-SHA256, 310,000 iterations, 16-byte salt, 32-byte derived key.
/// - Cipher: AES-256-GCM, 12-byte nonce, AAD = `UTF8("$userId:vault-v1")`.
/// - Ciphertext: `Base64(cipherTextBytes || authTag16Bytes)`.
class EncryptedKeyBackupPayload {
  const EncryptedKeyBackupPayload({
    required this.encryptedPrivateKeyB64,
    required this.saltB64,
    required this.nonceB64,
    required this.kdfParams,
    this.keyVersion = 1,
    this.aadUtf8,
    this.updatedAt,
  });

  final String encryptedPrivateKeyB64;
  final String saltB64;
  final String nonceB64;
  final Map<String, dynamic> kdfParams;
  final int keyVersion;
  final String? aadUtf8;
  final DateTime? updatedAt;

  int get kdfIterations {
    final raw = kdfParams['iterations'];
    if (raw is int && raw > 0) return raw;
    if (raw is num && raw > 0) return raw.toInt();
    return Pbkdf2AesGcmVaultCipher.defaultIterations;
  }

  Map<String, dynamic> toDbRecord(String userId) {
    return <String, dynamic>{
      'user_id': userId,
      'encrypted_private_key_b64': encryptedPrivateKeyB64,
      'salt_b64': saltB64,
      'nonce_b64': nonceB64,
      'kdf_params': kdfParams,
      'key_version': keyVersion,
    };
  }

  factory EncryptedKeyBackupPayload.fromDbRecord(Map<String, dynamic> row) {
    final rawKdf = row['kdf_params'];
    final kdfMap = rawKdf is Map<String, dynamic>
        ? rawKdf
        : rawKdf is Map
        ? Map<String, dynamic>.from(rawKdf)
        : Pbkdf2AesGcmVaultCipher.defaultKdfParams();

    return EncryptedKeyBackupPayload(
      encryptedPrivateKeyB64:
          (row['encrypted_private_key_b64'] as String?) ?? '',
      saltB64: (row['salt_b64'] as String?) ?? '',
      nonceB64: (row['nonce_b64'] as String?) ?? '',
      kdfParams: kdfMap,
      keyVersion: (row['key_version'] as num?)?.toInt() ?? 1,
      updatedAt: DateTime.tryParse((row['updated_at'] as String?) ?? ''),
    );
  }
}

/// Polymorphic contract for Zero-Knowledge E2EE Private Key Vault backup & restore.
abstract interface class IE2eeVaultBackupCipher {
  Future<List<int>> deriveKeyBytes({
    required String passphrase,
    required List<int> salt,
    int iterations = Pbkdf2AesGcmVaultCipher.defaultIterations,
  });

  Future<EncryptedKeyBackupPayload> encryptPrivateKey({
    required List<int> privateKeyBytes,
    required String passphrase,
    required String userId,
    List<int>? saltOverride,
    List<int>? nonceOverride,
    int keyVersion = 1,
  });

  Future<List<int>> decryptPrivateKey({
    required EncryptedKeyBackupPayload backup,
    required String passphrase,
    required String userId,
  });
}

/// OWASP-compliant PBKDF2-HMAC-SHA256 (310,000 iterations) + AES-256-GCM vault cipher
/// matching `packages/contracts/e2ee_vault_golden_vectors.json` byte-for-byte.
class Pbkdf2AesGcmVaultCipher implements IE2eeVaultBackupCipher {
  Pbkdf2AesGcmVaultCipher({
    AesGcm? aesGcm,
    X25519? x25519,
    Random? random,
    int iterations = defaultIterations,
  }) : _aesGcm = aesGcm ?? AesGcm.with256bits(),
       _x25519 = x25519 ?? X25519(),
       _random = random ?? Random.secure(),
       _iterations = iterations;

  static const String algorithmName = 'pbkdf2-hmac-sha256';
  static const int defaultIterations = 310000;
  static const int minPassphraseLength = 6;
  static const int saltLengthBytes = 16;
  static const int nonceLengthBytes = 12;
  static const int derivedKeyBits = 256;
  static const int privateKeyLengthBytes = 32;
  static const int authTagLengthBytes = 16;
  static const String aadSuffix = ':vault-v1';

  final AesGcm _aesGcm;
  final X25519 _x25519;
  final Random _random;
  final int _iterations;

  static Map<String, dynamic> defaultKdfParams({
    int iterations = defaultIterations,
  }) {
    return <String, dynamic>{
      'algorithm': algorithmName,
      'iterations': iterations,
      'hash': 'SHA-256',
      'key_length_bytes': 32,
    };
  }

  static String buildAad(String userId) => '$userId$aadSuffix';

  @override
  Future<List<int>> deriveKeyBytes({
    required String passphrase,
    required List<int> salt,
    int iterations = defaultIterations,
  }) async {
    if (passphrase.isEmpty) {
      throw const CryptoFailure(
        'A Frase-Cofre não pode ser vazia.',
        code: 'VAULT_EMPTY_PASSPHRASE',
      );
    }
    if (salt.length != saltLengthBytes) {
      throw const CryptoFailure(
        'Salt do cofre E2EE deve conter exatamente 16 bytes.',
        code: 'VAULT_INVALID_SALT_LENGTH',
      );
    }
    if (iterations < defaultIterations) {
      throw const CryptoFailure(
        'Número de iterações PBKDF2 abaixo do piso OWASP (310.000).',
        code: 'VAULT_WEAK_KDF',
      );
    }

    try {
      final pbkdf2 = Pbkdf2(
        macAlgorithm: Hmac.sha256(),
        iterations: iterations,
        bits: derivedKeyBits,
      );
      final secretKey = await pbkdf2.deriveKeyFromPassword(
        password: passphrase,
        nonce: salt,
      );
      return await secretKey.extractBytes();
    } on AppFailure {
      rethrow;
    } catch (error) {
      throw CryptoFailure(
        'Falha ao derivar chave PBKDF2-HMAC-SHA256: $error',
        code: 'VAULT_KDF_FAILED',
      );
    }
  }

  @override
  Future<EncryptedKeyBackupPayload> encryptPrivateKey({
    required List<int> privateKeyBytes,
    required String passphrase,
    required String userId,
    List<int>? saltOverride,
    List<int>? nonceOverride,
    int keyVersion = 1,
  }) async {
    if (privateKeyBytes.length != privateKeyLengthBytes) {
      throw const CryptoFailure(
        'Chave privada X25519 deve conter exatamente 32 bytes.',
        code: 'VAULT_INVALID_PRIVATE_KEY_LENGTH',
      );
    }
    if (userId.trim().isEmpty) {
      throw const CryptoFailure(
        'userId obrigatório para vincular AAD do cofre E2EE.',
        code: 'VAULT_INVALID_USER_ID',
      );
    }
    if (passphrase.length < minPassphraseLength) {
      throw const CryptoFailure(
        'A Frase-Cofre deve conter pelo menos 6 caracteres.',
        code: 'VAULT_SHORT_PASSPHRASE',
      );
    }

    final salt =
        saltOverride ??
        List<int>.generate(saltLengthBytes, (_) => _random.nextInt(256));
    final nonce =
        nonceOverride ??
        List<int>.generate(nonceLengthBytes, (_) => _random.nextInt(256));

    if (salt.length != saltLengthBytes) {
      throw const CryptoFailure(
        'Salt do cofre deve conter exatamente 16 bytes.',
        code: 'VAULT_INVALID_SALT_LENGTH',
      );
    }
    if (nonce.length != nonceLengthBytes) {
      throw const CryptoFailure(
        'Nonce AES-256-GCM do cofre deve conter exatamente 12 bytes.',
        code: 'VAULT_INVALID_NONCE_LENGTH',
      );
    }

    try {
      final derivedBytes = await deriveKeyBytes(
        passphrase: passphrase,
        salt: salt,
        iterations: _iterations,
      );
      final aadString = buildAad(userId);
      final secretBox = await _aesGcm.encrypt(
        privateKeyBytes,
        secretKey: SecretKey(derivedBytes),
        nonce: nonce,
        aad: utf8.encode(aadString),
      );

      final combined = <int>[...secretBox.cipherText, ...secretBox.mac.bytes];

      return EncryptedKeyBackupPayload(
        encryptedPrivateKeyB64: base64Encode(combined),
        saltB64: base64Encode(salt),
        nonceB64: base64Encode(nonce),
        kdfParams: defaultKdfParams(iterations: _iterations),
        keyVersion: keyVersion,
        aadUtf8: aadString,
        updatedAt: DateTime.now().toUtc(),
      );
    } on AppFailure {
      rethrow;
    } catch (error) {
      throw CryptoFailure(
        'Falha ao cifrar chave privada no cofre E2EE: $error',
        code: 'VAULT_ENCRYPT_FAILED',
      );
    }
  }

  @override
  Future<List<int>> decryptPrivateKey({
    required EncryptedKeyBackupPayload backup,
    required String passphrase,
    required String userId,
  }) async {
    if (userId.trim().isEmpty) {
      throw const CryptoFailure(
        'userId obrigatório para validar AAD do cofre E2EE.',
        code: 'VAULT_INVALID_USER_ID',
      );
    }
    if (passphrase.isEmpty) {
      throw const CryptoFailure(
        'Informe a Frase-Cofre para desbloquear o backup.',
        code: 'VAULT_EMPTY_PASSPHRASE',
      );
    }

    try {
      final combined = base64Decode(backup.encryptedPrivateKeyB64);
      final salt = base64Decode(backup.saltB64);
      final nonce = base64Decode(backup.nonceB64);

      if (salt.length != saltLengthBytes) {
        throw const CryptoFailure(
          'Salt inválido no backup do cofre E2EE.',
          code: 'VAULT_INVALID_SALT_LENGTH',
        );
      }
      if (nonce.length != nonceLengthBytes) {
        throw const CryptoFailure(
          'Nonce inválido no backup do cofre E2EE.',
          code: 'VAULT_INVALID_NONCE_LENGTH',
        );
      }
      if (combined.length < authTagLengthBytes) {
        throw const CryptoFailure(
          'Backup do cofre corrompido: tamanho menor que o auth tag de 16 bytes.',
          code: 'VAULT_INVALID_CIPHERTEXT',
        );
      }

      final splitIndex = combined.length - authTagLengthBytes;
      final cipherText = combined.sublist(0, splitIndex);
      final mac = Mac(combined.sublist(splitIndex));

      final derivedBytes = await deriveKeyBytes(
        passphrase: passphrase,
        salt: salt,
        iterations: backup.kdfIterations,
      );
      final aadString = buildAad(userId);
      final secretBox = SecretBox(cipherText, nonce: nonce, mac: mac);
      final privateKeyBytes = await _aesGcm.decrypt(
        secretBox,
        secretKey: SecretKey(derivedBytes),
        aad: utf8.encode(aadString),
      );

      if (privateKeyBytes.length != privateKeyLengthBytes) {
        throw const CryptoFailure(
          'Chave privada restaurada com tamanho inválido (esperado 32 bytes).',
          code: 'VAULT_INVALID_PRIVATE_KEY_LENGTH',
        );
      }
      return privateKeyBytes;
    } on AppFailure {
      rethrow;
    } on SecretBoxAuthenticationError {
      throw const CryptoFailure(
        'Frase-Cofre incorreta ou backup incompatível com esta conta.',
        code: 'VAULT_MAC_VERIFICATION_FAILED',
      );
    } catch (error) {
      throw CryptoFailure(
        'Falha ao restaurar chave privada do cofre E2EE: $error',
        code: 'VAULT_DECRYPT_FAILED',
      );
    }
  }

  /// Seals the X25519 private key inside [keyVault] into an encrypted backup
  /// without exposing raw private key bytes outside the crypto layer.
  Future<EncryptedKeyBackupPayload> sealVault({
    required SecureKeyVault keyVault,
    required String userId,
    required String passphrase,
    int keyVersion = 1,
  }) async {
    var keyPair = await keyVault.readKeyPair();
    if (keyPair == null) {
      final generated = await _x25519.newKeyPair();
      keyPair = await generated.extract();
      await keyVault.saveKeyPair(keyPair);
    }
    final privateBytes = await keyPair.extractPrivateKeyBytes();
    return encryptPrivateKey(
      privateKeyBytes: privateBytes,
      passphrase: passphrase,
      userId: userId,
      keyVersion: keyVersion,
    );
  }

  /// Restores an encrypted [backup] directly into [keyVault], deriving the
  /// corresponding X25519 public key and returning it as Base64.
  Future<String> unsealToVault({
    required SecureKeyVault keyVault,
    required String userId,
    required String passphrase,
    required EncryptedKeyBackupPayload backup,
  }) async {
    final privateBytes = await decryptPrivateKey(
      backup: backup,
      passphrase: passphrase,
      userId: userId,
    );
    final restoredKeyPair = await _x25519.newKeyPairFromSeed(privateBytes);
    final extracted = await restoredKeyPair.extract();
    await keyVault.saveKeyPair(extracted);
    final publicKey = await extracted.extractPublicKey();
    return base64Encode(publicKey.bytes);
  }
}
