import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../../core/crypto/e2ee_cipher.dart';
import '../../../core/crypto/e2ee_vault_backup_cipher.dart';
import '../../../core/domain/value_objects/gamer_age.dart';
import '../../../core/domain/value_objects/profile_db_normalizer.dart';
import '../../../core/domain/value_objects/weekly_schedule_mask.dart';
import '../../../core/errors/app_failure.dart';
import '../../../core/media/avatar_photo_sanitizer.dart';
import '../../../core/media/webp_image_transcoder.dart';
import '../../chat/domain/chat_message.dart';
import '../../discovery/domain/discovery_entities.dart';
import '../../discovery/domain/match_scoring_strategy.dart';
import '../../lobby/domain/duo_lobby.dart';
import '../../profile/domain/gamer_profile.dart';
import '../domain/nexus_repositories.dart';

/// Production Supabase Auth implementation (Discord OAuth2 + Email/Password).
class SupabaseAuthRepository implements IAuthRepository {
  SupabaseAuthRepository(this._client);

  final SupabaseClient _client;
  static const String _redirectUrl = 'com.nexusduo.app://login-callback';

  @override
  Future<AuthSession?> currentSession() async {
    final user = _client.auth.currentUser;
    if (user == null) return null;
    final profileRow = await _client
        .from('profiles')
        .select('id')
        .eq('id', user.id)
        .maybeSingle();
    return AuthSession(
      userId: user.id,
      email: user.email ?? '',
      provider: (user.appMetadata['provider'] as String?) ?? 'email',
      isDemo: false,
      hasCompletedOnboarding: profileRow != null,
    );
  }

  @override
  Future<Result<AuthSession>> signInWithDiscord() async {
    try {
      await _client.auth.signInWithOAuth(
        OAuthProvider.discord,
        redirectTo: _redirectUrl,
      );
      final session = await currentSession();
      if (session == null) {
        return const FailureResult<AuthSession>(
          AuthFailure(
            'Aguardando retorno do Discord OAuth2.',
            code: 'OAUTH_PENDING',
          ),
        );
      }
      return Success<AuthSession>(session);
    } on AuthException catch (e) {
      return FailureResult<AuthSession>(AuthFailure(e.message));
    } catch (e) {
      return FailureResult<AuthSession>(
        NetworkFailure('Erro Discord OAuth: $e'),
      );
    }
  }

  AppFailure _mapFunctionFailure(FunctionException error) {
    Map<String, dynamic>? payload;
    final details = error.details;
    if (details is Map<String, dynamic>) {
      payload = details;
    } else if (details is Map) {
      payload = Map<String, dynamic>.from(details);
    } else if (details is String && details.trim().startsWith('{')) {
      try {
        final decoded = jsonDecode(details);
        if (decoded is Map) {
          payload = Map<String, dynamic>.from(decoded);
        }
      } catch (_) {}
    }

    final code =
        (payload?['code'] as String?) ?? 'FUNCTION_HTTP_${error.status}';
    final msg =
        (payload?['message'] as String?) ??
        error.reasonPhrase ??
        'Falha na comunicação segura com o servidor.';

    if (code == 'PASSWORD_POLICY_VIOLATION' ||
        code == 'INVALID_EMAIL' ||
        code == 'EMAIL_MISMATCH' ||
        code == 'PASSWORD_MISMATCH' ||
        code == 'LEGAL_CONSENT_REQUIRED' ||
        code == 'OTP_INVALID_FORMAT') {
      return ValidationFailure(msg, code: code);
    }
    return AuthFailure(msg, code: code);
  }

  Map<String, dynamic> _asMap(dynamic data) {
    if (data is Map<String, dynamic>) return data;
    if (data is Map) return Map<String, dynamic>.from(data);
    if (data is String && data.trim().startsWith('{')) {
      final decoded = jsonDecode(data);
      if (decoded is Map) return Map<String, dynamic>.from(decoded);
    }
    return const <String, dynamic>{};
  }

  @override
  Future<Result<AccountLookupStatus>> checkAccountStatus(String email) async {
    try {
      final res = await _client.functions.invoke(
        'auth-account-status',
        body: <String, dynamic>{'email': email.trim().toLowerCase()},
      );
      final map = _asMap(res.data);
      final statusStr = map['status'] as String?;
      final status = switch (statusStr) {
        'active' => AccountLookupStatus.active,
        'unverified' => AccountLookupStatus.unverified,
        _ => AccountLookupStatus.notFound,
      };
      return Success<AccountLookupStatus>(status);
    } on FunctionException catch (e) {
      return FailureResult<AccountLookupStatus>(_mapFunctionFailure(e));
    } catch (e) {
      return FailureResult<AccountLookupStatus>(
        NetworkFailure('Não foi possível consultar sua conta: $e'),
      );
    }
  }

  @override
  Future<Result<AuthSession>> signInWithEmail({
    required String email,
    required String password,
  }) async {
    try {
      final res = await _client.auth.signInWithPassword(
        email: email.trim().toLowerCase(),
        password: password,
      );
      final user = res.user;
      if (user == null) {
        return const FailureResult<AuthSession>(
          AuthFailure('Credenciais inválidas.', code: 'INVALID_CREDENTIALS'),
        );
      }
      final session = await currentSession();
      return Success<AuthSession>(
        session ??
            AuthSession(
              userId: user.id,
              email: user.email ?? email.trim().toLowerCase(),
              provider: 'email',
              isDemo: false,
              hasCompletedOnboarding: false,
            ),
      );
    } on AuthException catch (e) {
      final lower = e.message.toLowerCase();
      if (lower.contains('not confirmed')) {
        return const FailureResult<AuthSession>(
          AuthFailure(
            'Seu e-mail ainda aguarda confirmação com o código de 6 dígitos.',
            code: 'EMAIL_NOT_CONFIRMED',
          ),
        );
      }
      if (lower.contains('invalid login credentials')) {
        return const FailureResult<AuthSession>(
          AuthFailure(
            'E-mail ou senha incorretos.',
            code: 'INVALID_CREDENTIALS',
          ),
        );
      }
      return FailureResult<AuthSession>(AuthFailure(e.message));
    } catch (e) {
      return FailureResult<AuthSession>(
        NetworkFailure('Erro ao autenticar: $e'),
      );
    }
  }

  @override
  Future<Result<OtpDispatchInfo>> startEmailRegistration({
    required String email,
    required String confirmEmail,
    required String password,
    required String confirmPassword,
    required bool acceptTerms,
    required bool confirmAge18Plus,
    required String termsVersion,
    required String privacyVersion,
    required String appVersion,
  }) async {
    try {
      final res = await _client.functions.invoke(
        'auth-register-start',
        body: <String, dynamic>{
          'email': email.trim().toLowerCase(),
          'confirm_email': confirmEmail.trim().toLowerCase(),
          'password': password,
          'confirm_password': confirmPassword,
          'accept_terms': acceptTerms,
          'confirm_age_18_plus': confirmAge18Plus,
          'terms_version': termsVersion,
          'privacy_version': privacyVersion,
          'app_version': appVersion,
        },
      );
      final map = _asMap(res.data);
      return Success<OtpDispatchInfo>(
        OtpDispatchInfo(
          maskedEmail: (map['masked_email'] as String?) ?? email.trim(),
          expiresInSeconds: (map['expires_in_seconds'] as num?)?.toInt() ?? 600,
          cooldownSeconds: (map['cooldown_seconds'] as num?)?.toInt() ?? 60,
        ),
      );
    } on FunctionException catch (e) {
      return FailureResult<OtpDispatchInfo>(_mapFunctionFailure(e));
    } catch (e) {
      return FailureResult<OtpDispatchInfo>(
        NetworkFailure('Erro ao enviar código de confirmação: $e'),
      );
    }
  }

  @override
  Future<Result<OtpDispatchInfo>> requestPasswordResetOtp(String email) async {
    try {
      final res = await _client.functions.invoke(
        'auth-forgot-password',
        body: <String, dynamic>{'email': email.trim().toLowerCase()},
      );
      final map = _asMap(res.data);
      return Success<OtpDispatchInfo>(
        OtpDispatchInfo(
          maskedEmail: (map['masked_email'] as String?) ?? email.trim(),
          expiresInSeconds: (map['expires_in_seconds'] as num?)?.toInt() ?? 600,
          cooldownSeconds: (map['cooldown_seconds'] as num?)?.toInt() ?? 60,
        ),
      );
    } on FunctionException catch (e) {
      return FailureResult<OtpDispatchInfo>(_mapFunctionFailure(e));
    } catch (e) {
      return FailureResult<OtpDispatchInfo>(
        NetworkFailure('Erro ao solicitar código de recuperação: $e'),
      );
    }
  }

  @override
  Future<Result<OtpVerifyResult>> verifyEmailOtp({
    required String email,
    required String code,
    required OtpPurpose purpose,
  }) async {
    try {
      final res = await _client.functions.invoke(
        'auth-verify-otp',
        body: <String, dynamic>{
          'email': email.trim().toLowerCase(),
          'code': code.trim(),
          'purpose': purpose.apiValue,
        },
      );
      final map = _asMap(res.data);
      return Success<OtpVerifyResult>(
        OtpVerifyResult(
          verified: map['verified'] == true,
          resetToken: map['reset_token'] as String?,
        ),
      );
    } on FunctionException catch (e) {
      return FailureResult<OtpVerifyResult>(_mapFunctionFailure(e));
    } catch (e) {
      return FailureResult<OtpVerifyResult>(
        NetworkFailure('Erro ao validar código de 6 dígitos: $e'),
      );
    }
  }

  @override
  Future<Result<void>> completePasswordReset({
    required String email,
    required String resetToken,
    required String newPassword,
    required String confirmPassword,
  }) async {
    try {
      await _client.functions.invoke(
        'auth-reset-password',
        body: <String, dynamic>{
          'email': email.trim().toLowerCase(),
          'reset_token': resetToken.trim(),
          'new_password': newPassword,
          'confirm_password': confirmPassword,
        },
      );
      return const Success<void>(null);
    } on FunctionException catch (e) {
      return FailureResult<void>(_mapFunctionFailure(e));
    } catch (e) {
      return FailureResult<void>(NetworkFailure('Erro ao redefinir senha: $e'));
    }
  }

  @override
  Future<Result<AuthSession>> signUpWithEmail({
    required String email,
    required String password,
  }) async {
    try {
      final cleanEmail = email.trim();
      if (!cleanEmail.contains('@') || password.length < 8) {
        return const FailureResult<AuthSession>(
          ValidationFailure(
            'Informe um email válido e senha com 8+ caracteres (letras e números).',
          ),
        );
      }
      final res = await _client.auth.signUp(
        email: cleanEmail,
        password: password,
        emailRedirectTo: _redirectUrl,
      );
      final user = res.user;
      if (user == null) {
        return const FailureResult<AuthSession>(
          AuthFailure('Não foi possível criar a conta no momento.'),
        );
      }
      if (res.session == null) {
        return const FailureResult<AuthSession>(
          AuthFailure(
            'Conta criada! Confirme o link enviado ao seu email para entrar.',
            code: 'AUTH_CONFIRM_EMAIL',
          ),
        );
      }
      final session = await currentSession();
      return Success<AuthSession>(
        session ??
            AuthSession(
              userId: user.id,
              email: user.email ?? cleanEmail,
              provider: 'email',
              isDemo: false,
              hasCompletedOnboarding: false,
            ),
      );
    } on AuthException catch (e) {
      return FailureResult<AuthSession>(AuthFailure(e.message));
    } catch (e) {
      return FailureResult<AuthSession>(
        NetworkFailure('Erro ao criar conta: $e'),
      );
    }
  }

  @override
  Future<Result<AuthSession>> enterDemoMode() async {
    return const FailureResult<AuthSession>(
      AuthFailure(
        'Ative runtimeDemoOverrideProvider para entrar no Modo Demo em build cloud.',
      ),
    );
  }

  @override
  Future<void> signOut() async {
    await _client.auth.signOut();
  }
}

/// Production Supabase Profile & LGPD repository.
class SupabaseProfileRepository implements IProfileRepository {
  SupabaseProfileRepository(
    this._client,
    this._cipher, {
    AvatarPhotoSanitizer sanitizer = const AvatarPhotoSanitizer(
      maxUploadBytes: AvatarPhotoSanitizer.maxProfilePhotoBytes,
    ),
    IImageWebpTranscoder webpTranscoder =
        const FlutterImageCompressWebpTranscoder(),
  }) : _sanitizer = sanitizer,
       _webpTranscoder = webpTranscoder;

  final SupabaseClient _client;
  final IMessageCipher _cipher;
  final AvatarPhotoSanitizer _sanitizer;
  final IImageWebpTranscoder _webpTranscoder;

  @override
  Future<Result<GamerProfile>> getMyProfile() async {
    try {
      final uid = _client.auth.currentUser?.id;
      if (uid == null) {
        return const FailureResult<GamerProfile>(
          AuthFailure('Sessão expirada.'),
        );
      }
      final row = await _client
          .from('profiles')
          .select(
            'id, username, display_name, birth_date, gender, interested_in, bio, gamer_dna, schedule_mask, city_label, is_liveness_verified, e2ee_public_key, discord_handle, steam_id, only_verified_filter, women_or_receiver_first',
          )
          .eq('id', uid)
          .single();
      return Success<GamerProfile>(_mapProfileRow(row));
    } on PostgrestException catch (e) {
      return FailureResult<GamerProfile>(
        RlsPermissionFailure(e.message, code: e.code),
      );
    } catch (e) {
      return FailureResult<GamerProfile>(
        NetworkFailure('Erro ao carregar perfil: $e'),
      );
    }
  }

  @override
  Future<Result<GamerProfile>> saveMyProfile(GamerProfile profile) async {
    try {
      final uid = _client.auth.currentUser?.id ?? profile.id;
      final pubKey = await _cipher.getOrCreatePublicKeyB64();
      final embedding = profile.gamerDna.toEmbedding128(
        genres: profile.allGenres,
        platforms: profile.platforms,
      );

      final normalizedUsername = ProfileDbNormalizer.normalizeUsername(
        profile.username,
        userId: uid,
      );
      final normalizedGender = ProfileDbNormalizer.normalizeGender(
        profile.gender,
      );
      final normalizedInterestedIn = ProfileDbNormalizer.normalizeInterestedIn(
        profile.interestedIn,
      );

      await _client.from('profiles').upsert(<String, dynamic>{
        'id': uid,
        'username': normalizedUsername,
        'display_name': profile.displayName.trim(),
        'birth_date': profile.age.birthDate.toIso8601String().split('T').first,
        'gender': normalizedGender,
        'interested_in': normalizedInterestedIn,
        'bio': profile.bio,
        'city_label': profile.cityLabel,
        'gamer_dna': <String, dynamic>{
          'competitive': profile.gamerDna.competitiveScore,
          'voice': profile.gamerDna.voicePreferenceScore,
          'coop': profile.gamerDna.coopFocusScore,
          'night_owl': profile.gamerDna.nightOwlScore,
          'archetype': profile.gamerDna.archetypeTitle,
        },
        'schedule_mask': profile.scheduleMask.chunks,
        'dna_embedding': embedding,
        'is_liveness_verified': profile.isLivenessVerified,
        'e2ee_public_key': pubKey,
        'discord_handle': profile.discordHandle,
        'steam_id': profile.steamId,
        'only_verified_filter': profile.onlyVerifiedFilter,
        'women_or_receiver_first': profile.receiverFirstMode,
      });

      return Success<GamerProfile>(profile.copyWith(e2eePublicKeyB64: pubKey));
    } on PostgrestException catch (e) {
      return FailureResult<GamerProfile>(
        RlsPermissionFailure(e.message, code: e.code),
      );
    } catch (e) {
      return FailureResult<GamerProfile>(
        NetworkFailure('Erro ao salvar perfil no Supabase: $e'),
      );
    }
  }

  @override
  Future<Result<List<UserGameEntry>>> searchGamesCatalog(String query) async {
    final trimmed = query.trim();
    if (trimmed.length >= 2) {
      try {
        final edgeRes = await _client.functions.invoke(
          'game-search',
          body: <String, dynamic>{'q': trimmed, 'limit': 20},
        );
        final payload = edgeRes.data is Map<String, dynamic>
            ? edgeRes.data as Map<String, dynamic>
            : edgeRes.data is Map
            ? Map<String, dynamic>.from(edgeRes.data as Map)
            : const <String, dynamic>{};
        final rawResults = payload['results'];
        if (rawResults is List && rawResults.isNotEmpty) {
          final games = rawResults
              .whereType<Map<dynamic, dynamic>>()
              .map(_mapGameCatalogRow)
              .toList(growable: false);
          return Success<List<UserGameEntry>>(games);
        }
      } catch (_) {
        // Fallback transparently to local Postgres games_catalog query.
      }
    }

    try {
      final rows = await _client
          .from('games_catalog')
          .select('id, title, slug, genres, platforms, supports_crossplay')
          .ilike('title', '%$trimmed%')
          .limit(20);
      final games = (rows as List<dynamic>)
          .whereType<Map<dynamic, dynamic>>()
          .map(_mapGameCatalogRow)
          .toList(growable: false);
      return Success<List<UserGameEntry>>(games);
    } catch (e) {
      return FailureResult<List<UserGameEntry>>(
        NetworkFailure('Erro ao buscar catálogo de jogos: $e'),
      );
    }
  }

  UserGameEntry _mapGameCatalogRow(Map<dynamic, dynamic> r) {
    final rawPlatforms = (r['platforms'] as List<dynamic>? ?? const <dynamic>[])
        .map((e) => e.toString().toLowerCase())
        .toList();
    final mappedPlatforms = rawPlatforms
        .map(
          (p) => switch (p) {
            'ps5' || 'ps4' => GamerPlatform.ps5,
            'xbox' => GamerPlatform.xbox,
            'switch' => GamerPlatform.switchConsole,
            'mobile' => GamerPlatform.mobile,
            _ => GamerPlatform.pc,
          },
        )
        .toSet()
        .toList(growable: false);
    return UserGameEntry(
      gameId: (r['id'] as num?)?.toInt() ?? 0,
      title: (r['title'] as String?) ?? 'Jogo',
      slug: (r['slug'] as String?) ?? 'game',
      genres: (r['genres'] as List<dynamic>? ?? const <dynamic>[])
          .map((e) => e.toString())
          .toList(growable: false),
      platforms: mappedPlatforms.isEmpty
          ? const <GamerPlatform>[GamerPlatform.pc]
          : mappedPlatforms,
      supportsCrossplay: (r['supports_crossplay'] as bool?) ?? false,
      priorityOrder: 1,
    );
  }

  @override
  Future<Result<void>> awardGgBadge({
    required String recipientId,
    required String matchId,
    required GgBadgeCode badge,
  }) async {
    try {
      final uid = _client.auth.currentUser?.id;
      if (uid == null) {
        return const FailureResult<void>(
          AuthFailure('Usuário não autenticado.'),
        );
      }
      final dbBadgeCode = switch (badge) {
        GgBadgeCode.greatComms => 'good_comms',
        GgBadgeCode.zeroTilt => 'zero_tilt',
        GgBadgeCode.squadPartner => 'squad_partner',
        GgBadgeCode.greatVibe => 'great_vibe',
        GgBadgeCode.respectful => 'respectful',
      };
      await _client.rpc<Map<String, dynamic>>(
        'give_gg_badge',
        params: <String, dynamic>{
          'p_recipient_id': recipientId,
          'p_match_id': matchId,
          'p_badge': dbBadgeCode,
        },
      );
      return const Success<void>(null);
    } on PostgrestException catch (e) {
      return FailureResult<void>(RlsPermissionFailure(e.message));
    } catch (e) {
      return FailureResult<void>(NetworkFailure('Erro ao enviar GG Badge: $e'));
    }
  }

  @override
  Future<Result<Map<String, dynamic>>> exportLgpdJson() async {
    try {
      final result = await _client.rpc<Map<String, dynamic>>('export_my_data');
      return Success<Map<String, dynamic>>(result);
    } catch (e) {
      return FailureResult<Map<String, dynamic>>(
        NetworkFailure('Falha ao exportar dados LGPD: $e'),
      );
    }
  }

  @override
  Future<Result<void>> deleteMyAccount() async {
    try {
      final res = await _client.functions.invoke('delete-account');
      if (res.status >= 400) {
        return FailureResult<void>(
          NetworkFailure('Falha ao excluir conta LGPD (HTTP ${res.status}).'),
        );
      }
      await _client.auth.signOut();
      return const Success<void>(null);
    } catch (e) {
      return FailureResult<void>(
        NetworkFailure('Falha ao excluir conta LGPD: $e'),
      );
    }
  }

  @override
  Future<Result<String>> uploadSanitizedAvatar({
    required Uint8List rawBytes,
    required String fileName,
    int position = 1,
    bool isPrimary = true,
  }) async {
    try {
      final uid = _client.auth.currentUser?.id;
      if (uid == null) {
        return const FailureResult<String>(
          AuthFailure('Usuário não autenticado para upload de foto.'),
        );
      }

      final sanitizedRes = await _sanitizer.sanitizeToStrictWebp(
        rawBytes,
        transcoder: _webpTranscoder,
      );
      final sanitized = sanitizedRes.valueOrNull;
      if (sanitized == null ||
          sanitized.format != AvatarImageFormat.webp ||
          !AvatarPhotoSanitizer.isWebpBytes(sanitized.bytes)) {
        return FailureResult<String>(
          sanitizedRes.failureOrNull ??
              const ValidationFailure(
                'A foto precisa ser convertida para WebP válido (<= 80 KB, sem EXIF) antes do envio.',
                code: 'INVALID_WEBP_OUTPUT',
              ),
        );
      }

      final slot = position.clamp(1, 4);
      final safeStem = fileName
          .replaceAll(RegExp(r'\.[^.]+$'), '')
          .replaceAll(RegExp(r'[^a-zA-Z0-9_-]'), '_');
      final storagePath =
          '$uid/${DateTime.now().millisecondsSinceEpoch}_slot${slot}_$safeStem.webp';

      await _client.storage
          .from('profile-photos')
          .uploadBinary(
            storagePath,
            sanitized.bytes,
            fileOptions: const FileOptions(
              contentType: 'image/webp',
              upsert: true,
            ),
          );

      await _client.from('profile_photos').upsert(<String, dynamic>{
        'user_id': uid,
        'storage_path': storagePath,
        'position': slot,
        'is_primary': isPrimary || slot == 1,
      }, onConflict: 'user_id,position');

      return Success<String>(storagePath);
    } on StorageException catch (e) {
      return FailureResult<String>(NetworkFailure(e.message));
    } on PostgrestException catch (e) {
      return FailureResult<String>(
        RlsPermissionFailure(e.message, code: e.code),
      );
    } catch (e) {
      return FailureResult<String>(
        NetworkFailure('Erro ao enviar foto sanitizada: $e'),
      );
    }
  }

  @override
  Future<Result<void>> saveEncryptedKeyBackup(
    EncryptedKeyBackupPayload backup,
  ) async {
    try {
      final uid = _client.auth.currentUser?.id;
      if (uid == null) {
        return const FailureResult<void>(
          AuthFailure('Faça login para salvar seu Cofre E2EE na nuvem.'),
        );
      }
      await _client.rpc<Map<String, dynamic>>(
        'upsert_my_key_backup',
        params: <String, dynamic>{
          'p_encrypted_private_key_b64': backup.encryptedPrivateKeyB64,
          'p_salt_b64': backup.saltB64,
          'p_nonce_b64': backup.nonceB64,
          'p_kdf_params': backup.kdfParams,
          'p_key_version': backup.keyVersion,
        },
      );
      return const Success<void>(null);
    } on PostgrestException catch (e) {
      return FailureResult<void>(RlsPermissionFailure(e.message, code: e.code));
    } catch (e) {
      return FailureResult<void>(
        NetworkFailure('Erro ao salvar backup do Cofre E2EE: $e'),
      );
    }
  }

  @override
  Future<Result<EncryptedKeyBackupPayload?>> restoreEncryptedKeyBackup() async {
    try {
      final uid = _client.auth.currentUser?.id;
      if (uid == null) {
        return const FailureResult<EncryptedKeyBackupPayload?>(
          AuthFailure('Faça login para restaurar seu Cofre E2EE.'),
        );
      }
      final rows = await _client.rpc<List<dynamic>>('get_my_key_backup');
      final first = rows.whereType<Map<String, dynamic>>().firstOrNull;
      if (first == null) {
        return const Success<EncryptedKeyBackupPayload?>(null);
      }
      return Success<EncryptedKeyBackupPayload?>(
        EncryptedKeyBackupPayload.fromDbRecord(first),
      );
    } on PostgrestException catch (e) {
      return FailureResult<EncryptedKeyBackupPayload?>(
        RlsPermissionFailure(e.message, code: e.code),
      );
    } catch (e) {
      return FailureResult<EncryptedKeyBackupPayload?>(
        NetworkFailure('Erro ao buscar backup do Cofre E2EE: $e'),
      );
    }
  }

  @override
  Future<Result<String>> updateFuzzedLocation({
    required double latitude,
    required double longitude,
    required String cityLabel,
  }) async {
    try {
      final res = await _client.rpc<Map<String, dynamic>>(
        'update_fuzzed_location',
        params: <String, dynamic>{
          'p_lat': latitude,
          'p_lng': longitude,
          'p_city_label': cityLabel.trim(),
        },
      );
      final updatedCity = (res['city_label'] as String?) ?? cityLabel.trim();
      return Success<String>(updatedCity);
    } on PostgrestException catch (e) {
      return FailureResult<String>(
        RlsPermissionFailure(e.message, code: e.code),
      );
    } catch (e) {
      return FailureResult<String>(
        NetworkFailure('Erro ao atualizar localização segura: $e'),
      );
    }
  }

  @override
  Future<Result<void>> saveVerifiedGameRank({
    required String gameTitle,
    required String rankLabel,
    required String gamertag,
  }) async {
    try {
      final uid = _client.auth.currentUser?.id;
      if (uid == null) {
        return const FailureResult<void>(
          AuthFailure('Faça login para salvar o rank verificado.'),
        );
      }
      final catalogRow = await _client
          .from('games_catalog')
          .select('id')
          .ilike('title', gameTitle.trim())
          .maybeSingle();
      if (catalogRow == null) {
        return const Success<void>(null);
      }
      await _client.from('user_games').upsert(<String, dynamic>{
        'user_id': uid,
        'game_id': (catalogRow['id'] as num).toInt(),
        'platform': 'pc',
        'rank_label': rankLabel.trim(),
        'verified_gamertag': gamertag.trim(),
        'is_rank_ocr_verified': true,
        'priority_order': 1,
      }, onConflict: 'user_id,game_id');
      return const Success<void>(null);
    } on PostgrestException catch (e) {
      return FailureResult<void>(RlsPermissionFailure(e.message, code: e.code));
    } catch (e) {
      return FailureResult<void>(
        NetworkFailure('Erro ao persistir rank OCR verificado: $e'),
      );
    }
  }
}

/// Production Supabase Discovery repository using `get_discovery_deck` RPC
/// (never reading raw `approx_location` coordinates).
class SupabaseDiscoveryRepository implements IDiscoveryRepository {
  SupabaseDiscoveryRepository(this._client);

  final SupabaseClient _client;

  @override
  Future<Result<List<DiscoveryCandidate>>> fetchDailyLootDrop({
    required GamerProfile me,
    required IMatchScoringStrategy strategy,
    DiscoveryFilters filters = const DiscoveryFilters(),
  }) async {
    try {
      final rows = await _client.rpc<List<dynamic>>(
        'get_discovery_deck',
        params: filters.toRpcParams(
          limit: 20,
          profileOnlyVerified: me.onlyVerifiedFilter,
        ),
      );
      final candidates = rows
          .whereType<Map<String, dynamic>>()
          .map(
            (row) => buildDiscoveryCandidateFromSupabaseRow(
              row: row,
              me: me,
              strategy: strategy,
            ),
          )
          .toList(growable: false);
      return Success<List<DiscoveryCandidate>>(candidates);
    } on PostgrestException catch (e) {
      return FailureResult<List<DiscoveryCandidate>>(
        RlsPermissionFailure(e.message, code: e.code),
      );
    } catch (e) {
      return FailureResult<List<DiscoveryCandidate>>(
        NetworkFailure('Erro ao carregar Daily Loot Drop: $e'),
      );
    }
  }

  @override
  Future<Result<DuoMatch?>> submitSwipe({
    required GamerProfile me,
    required DiscoveryCandidate candidate,
    required SwipeAction action,
    String? introNote,
  }) async {
    try {
      final actionName = switch (action) {
        SwipeAction.like => 'like',
        SwipeAction.pass => 'pass',
        SwipeAction.superDuo => 'super_duo',
      };
      final rawPayload = await _client.rpc<Map<String, dynamic>>(
        'record_swipe_and_match',
        params: <String, dynamic>{
          'p_target_id': candidate.profile.id,
          'p_action': actionName,
          'p_intro_note': introNote,
        },
      );

      final parsed = AvatarPhotoSanitizer.parseSwipeAndMatchResponse(
        rawPayload,
        fallbackScore: candidate.breakdown.totalScorePercent,
      );
      if (!parsed.matched || parsed.matchId == null) {
        return const Success<DuoMatch?>(null);
      }

      return Success<DuoMatch?>(
        DuoMatch(
          id: parsed.matchId!,
          peer: candidate.profile,
          compatibilityScore: parsed.compatibilityScore,
          commonHoursPerWeek: candidate.breakdown.commonHoursPerWeek,
          icebreakerPrompts: parsed.icebreakers,
          createdAt: DateTime.now(),
        ),
      );
    } on PostgrestException catch (e) {
      return FailureResult<DuoMatch?>(
        RlsPermissionFailure(e.message, code: e.code),
      );
    } catch (e) {
      return FailureResult<DuoMatch?>(
        NetworkFailure('Erro ao registrar swipe: $e'),
      );
    }
  }

  @override
  Future<Result<List<DuoMatch>>> fetchMatches() async {
    try {
      final uid = _client.auth.currentUser?.id;
      if (uid == null) {
        return const FailureResult<List<DuoMatch>>(
          AuthFailure('Não autenticado.'),
        );
      }
      final rows = await _client.rpc<List<dynamic>>(
        'get_my_matches_with_peers',
      );
      final matches = rows
          .whereType<Map<String, dynamic>>()
          .map(
            (raw) => DuoMatch(
              id: (raw['match_id'] ?? raw['id']).toString(),
              peer: _mapProfileRow(raw),
              compatibilityScore:
                  (raw['compatibility_score'] as num?)?.toInt() ?? 85,
              commonHoursPerWeek: 6,
              icebreakerPrompts: AvatarPhotoSanitizer.extractIcebreakerPrompts(
                raw['icebreaker_prompts'],
              ),
              createdAt:
                  DateTime.tryParse(
                    (raw['matched_at'] ?? raw['created_at']) as String? ?? '',
                  ) ??
                  DateTime.now(),
            ),
          )
          .toList(growable: false);
      return Success<List<DuoMatch>>(matches);
    } catch (e) {
      return FailureResult<List<DuoMatch>>(
        NetworkFailure('Erro ao listar matches: $e'),
      );
    }
  }

  @override
  Future<Result<void>> blockAndReport({
    required String targetUserId,
    required String reason,
  }) async {
    try {
      final uid = _client.auth.currentUser?.id;
      if (uid == null) {
        return const FailureResult<void>(AuthFailure('Não autenticado.'));
      }
      await _client.from('blocks').insert(<String, dynamic>{
        'blocker_id': uid,
        'blocked_id': targetUserId,
      });
      await _client.from('reports').insert(<String, dynamic>{
        'reporter_id': uid,
        'reported_id': targetUserId,
        'reason': reason,
      });
      return const Success<void>(null);
    } catch (e) {
      return FailureResult<void>(
        NetworkFailure('Erro ao bloquear usuário: $e'),
      );
    }
  }
}

/// Production Supabase Ephemeral 2-hour "Duo Agora" Lobby repository.
class SupabaseLobbyRepository implements ILobbyRepository {
  SupabaseLobbyRepository(this._client);

  final SupabaseClient _client;

  @override
  Future<Result<List<DuoLobby>>> fetchActiveLobbies({
    String? gameFilter,
    LobbyMode? modeFilter,
  }) async {
    try {
      final gameSlug =
          (gameFilter == null || gameFilter.isEmpty || gameFilter == 'Todos')
          ? null
          : gameFilter
                .trim()
                .toLowerCase()
                .replaceAll(RegExp(r'[^a-z0-9]+'), '-')
                .replaceAll(RegExp(r'^-+|-+$'), '');
      final rows = await _client.rpc<List<dynamic>>(
        'get_active_lobbies_filtered',
        params: <String, dynamic>{
          'p_game_slug': gameSlug,
          'p_mode': modeFilter?.name,
        },
      );
      final list = rows
          .whereType<Map<String, dynamic>>()
          .map(
            (r) => DuoLobby(
              id: (r['lobby_id'] ?? r['id']).toString(),
              hostId: r['host_id'].toString(),
              hostDisplayName:
                  (r['host_display_name'] as String?) ?? 'Player Online',
              hostUsername: (r['host_username'] as String?) ?? 'duo_host',
              hostVerified: (r['host_is_liveness_verified'] as bool?) ?? false,
              gameTitle:
                  (r['game_title'] as String?) ?? gameFilter ?? 'Valorant',
              mode: LobbyMode.values.firstWhere(
                (m) => m.name == r['mode'],
                orElse: () => LobbyMode.casual,
              ),
              voicePreference: switch (r['voice_pref']) {
                'in_game' => VoicePreference.inGame,
                'text_only' => VoicePreference.textOnly,
                _ => VoicePreference.discord,
              },
              notes: (r['notes'] as String?) ?? '',
              expiresAt:
                  DateTime.tryParse(r['expires_at'] as String? ?? '') ??
                  DateTime.now().add(const Duration(hours: 2)),
              compatibilityScore:
                  (((r['schedule_overlap_score'] as num?)?.toDouble() ?? 0.85) *
                          100)
                      .round()
                      .clamp(50, 100),
            ),
          )
          .toList(growable: false);
      return Success<List<DuoLobby>>(list);
    } catch (e) {
      return FailureResult<List<DuoLobby>>(
        NetworkFailure('Erro ao buscar lobbies ativos: $e'),
      );
    }
  }

  Future<int?> _resolveGameId(String gameTitle) async {
    final cleanTitle = gameTitle.trim();
    final slug = _slugifyGameTitle(cleanTitle);

    if (slug.isNotEmpty) {
      final bySlug = await _client
          .from('games_catalog')
          .select('id')
          .eq('slug', slug)
          .maybeSingle();
      final slugId = (bySlug?['id'] as num?)?.toInt();
      if (slugId != null) return slugId;
    }

    if (cleanTitle.isNotEmpty) {
      final byTitle = await _client
          .from('games_catalog')
          .select('id')
          .ilike('title', cleanTitle)
          .limit(1)
          .maybeSingle();
      final titleId = (byTitle?['id'] as num?)?.toInt();
      if (titleId != null) return titleId;
    }

    final fallback = await _client
        .from('games_catalog')
        .select('id')
        .order('id', ascending: true)
        .limit(1)
        .maybeSingle();
    return (fallback?['id'] as num?)?.toInt();
  }

  @override
  Future<Result<DuoLobby>> createLobby({
    required GamerProfile host,
    required String gameTitle,
    required LobbyMode mode,
    required VoicePreference voicePreference,
    required String notes,
  }) async {
    try {
      final gameId = await _resolveGameId(gameTitle);
      if (gameId == null) {
        return FailureResult<DuoLobby>(
          ValidationFailure(
            'Não foi possível localizar "$gameTitle" no catálogo de jogos para abrir a lobby.',
            code: 'GAME_NOT_FOUND',
          ),
        );
      }

      final expires = DateTime.now().toUtc().add(const Duration(hours: 2));
      final inserted = await _client
          .from('duo_lobbies')
          .insert(<String, dynamic>{
            'host_id': host.id,
            'game_id': gameId,
            'mode': mode.name,
            'voice_pref': switch (voicePreference) {
              VoicePreference.discord => 'discord',
              VoicePreference.inGame => 'in_game',
              VoicePreference.textOnly => 'text_only',
            },
            'notes': notes,
            'expires_at': expires.toIso8601String(),
          })
          .select('id')
          .single();

      return Success<DuoLobby>(
        DuoLobby(
          id: inserted['id'] as String,
          hostId: host.id,
          hostDisplayName: host.displayName,
          hostUsername: host.username,
          hostVerified: host.isLivenessVerified,
          gameTitle: gameTitle,
          mode: mode,
          voicePreference: voicePreference,
          notes: notes,
          expiresAt: expires.toLocal(),
          compatibilityScore: 100,
          discordHandle: host.discordHandle,
        ),
      );
    } catch (e) {
      return FailureResult<DuoLobby>(NetworkFailure('Erro ao criar lobby: $e'));
    }
  }

  @override
  Stream<List<DuoLobby>> watchActiveLobbies({
    String? gameFilter,
    LobbyMode? modeFilter,
  }) {
    return _client
        .from('duo_lobbies')
        .stream(primaryKey: const <String>['id'])
        .order('expires_at', ascending: true)
        .map((rows) {
          final now = DateTime.now();
          return rows
              .map(
                (r) => DuoLobby(
                  id: r['id'].toString(),
                  hostId: r['host_id'].toString(),
                  hostDisplayName: 'Player Online',
                  hostUsername: 'duo_host',
                  hostVerified: true,
                  gameTitle:
                      (gameFilter != null &&
                          gameFilter.isNotEmpty &&
                          gameFilter != 'Todos')
                      ? gameFilter
                      : 'Valorant',
                  mode: LobbyMode.values.firstWhere(
                    (m) => m.name == r['mode'],
                    orElse: () => LobbyMode.casual,
                  ),
                  voicePreference: switch (r['voice_pref']) {
                    'in_game' => VoicePreference.inGame,
                    'text_only' => VoicePreference.textOnly,
                    _ => VoicePreference.discord,
                  },
                  notes: (r['notes'] as String?) ?? '',
                  expiresAt:
                      DateTime.tryParse(r['expires_at'] as String? ?? '') ??
                      now.add(const Duration(hours: 2)),
                  compatibilityScore: 90,
                ),
              )
              .where((lobby) {
                if (!lobby.isActiveAt(now)) return false;
                if (modeFilter != null && lobby.mode != modeFilter) {
                  return false;
                }
                return true;
              })
              .toList(growable: false);
        });
  }
}

/// Production Supabase E2EE Chat repository using [AesGcmE2EECipher].
class SupabaseChatRepository implements IChatRepository {
  SupabaseChatRepository(this._client, this._cipher);

  final SupabaseClient _client;
  final IMessageCipher _cipher;

  @override
  Future<Result<List<ChatMessage>>> fetchMessages(DuoMatch match) async {
    try {
      final rows = await _client
          .from('messages')
          .select(
            'id, match_id, sender_id, ciphertext_b64, nonce_b64, msg_type, created_at, read_at',
          )
          .eq('match_id', match.id)
          .order('created_at', ascending: true)
          .limit(50);

      final decoded = <ChatMessage>[];
      for (final row
          in (rows as List<dynamic>).whereType<Map<String, dynamic>>()) {
        final senderId = row['sender_id'] as String;
        final ciphertext = row['ciphertext_b64'] as String;
        final nonce = row['nonce_b64'] as String;
        final plaintext = await _cipher.decrypt(
          payload: EncryptedPayload(
            ciphertextB64: ciphertext,
            nonceB64: nonce,
            aadUtf8: '${match.id}:$senderId',
          ),
          peerPublicKeyB64: match.peer.e2eePublicKeyB64,
          matchId: match.id,
          senderId: senderId,
        );
        decoded.add(
          ChatMessage(
            id: row['id'].toString(),
            matchId: match.id,
            senderId: senderId,
            ciphertextB64: ciphertext,
            nonceB64: nonce,
            plaintext: plaintext,
            type: _parseMessageType(row['msg_type'] as String?),
            createdAt:
                DateTime.tryParse(row['created_at'] as String? ?? '') ??
                DateTime.now(),
            isRead: row['read_at'] != null,
          ),
        );
      }
      return Success<List<ChatMessage>>(decoded);
    } on AppFailure catch (e) {
      return FailureResult<List<ChatMessage>>(e);
    } catch (e) {
      return FailureResult<List<ChatMessage>>(
        NetworkFailure('Erro ao carregar chat E2EE: $e'),
      );
    }
  }

  @override
  Future<Result<ChatMessage>> sendMessage({
    required DuoMatch match,
    required String senderId,
    required String plaintext,
    ChatMessageType type = ChatMessageType.text,
  }) async {
    try {
      final encrypted = await _cipher.encrypt(
        plaintext: plaintext,
        peerPublicKeyB64: match.peer.e2eePublicKeyB64,
        matchId: match.id,
        senderId: senderId,
      );

      final inserted = await _client
          .from('messages')
          .insert(<String, dynamic>{
            'match_id': match.id,
            'sender_id': senderId,
            'ciphertext_b64': encrypted.ciphertextB64,
            'nonce_b64': encrypted.nonceB64,
            'msg_type': switch (type) {
              ChatMessageType.text => 'text',
              ChatMessageType.icebreaker => 'icebreaker',
              ChatMessageType.lobbyInvite => 'lobby_invite',
              ChatMessageType.imageBlur => 'image_blur',
            },
          })
          .select('id, created_at')
          .single();

      return Success<ChatMessage>(
        ChatMessage(
          id: inserted['id'].toString(),
          matchId: match.id,
          senderId: senderId,
          ciphertextB64: encrypted.ciphertextB64,
          nonceB64: encrypted.nonceB64,
          plaintext: plaintext,
          type: type,
          createdAt:
              DateTime.tryParse(inserted['created_at'] as String? ?? '') ??
              DateTime.now(),
        ),
      );
    } on AppFailure catch (e) {
      return FailureResult<ChatMessage>(e);
    } catch (e) {
      return FailureResult<ChatMessage>(
        NetworkFailure('Erro ao enviar mensagem E2EE: $e'),
      );
    }
  }

  @override
  Stream<List<ChatMessage>> watchMessages(DuoMatch match) {
    return _client
        .from('messages')
        .stream(primaryKey: const <String>['id'])
        .eq('match_id', match.id)
        .order('created_at', ascending: true)
        .asyncMap((rows) async {
          final result = <ChatMessage>[];
          for (final row in rows) {
            final senderId = row['sender_id'] as String;
            final ciphertext = row['ciphertext_b64'] as String;
            final nonce = row['nonce_b64'] as String;
            try {
              final plaintext = await _cipher.decrypt(
                payload: EncryptedPayload(
                  ciphertextB64: ciphertext,
                  nonceB64: nonce,
                  aadUtf8: '${match.id}:$senderId',
                ),
                peerPublicKeyB64: match.peer.e2eePublicKeyB64,
                matchId: match.id,
                senderId: senderId,
              );
              result.add(
                ChatMessage(
                  id: row['id'].toString(),
                  matchId: match.id,
                  senderId: senderId,
                  ciphertextB64: ciphertext,
                  nonceB64: nonce,
                  plaintext: plaintext,
                  type: _parseMessageType(row['msg_type'] as String?),
                  createdAt:
                      DateTime.tryParse(row['created_at'] as String? ?? '') ??
                      DateTime.now(),
                  isRead: row['read_at'] != null,
                ),
              );
            } catch (_) {
              // Skip unreadable message with mismatched key rather than crashing stream.
            }
          }
          return result;
        });
  }
}

ChatMessageType _parseMessageType(String? raw) {
  return switch (raw) {
    'icebreaker' => ChatMessageType.icebreaker,
    'lobby_invite' => ChatMessageType.lobbyInvite,
    'image_blur' => ChatMessageType.imageBlur,
    _ => ChatMessageType.text,
  };
}

String _slugifyGameTitle(String raw) {
  return raw
      .trim()
      .toLowerCase()
      .replaceAll(RegExp(r'[áàâãä]'), 'a')
      .replaceAll(RegExp(r'[éèêë]'), 'e')
      .replaceAll(RegExp(r'[íìîï]'), 'i')
      .replaceAll(RegExp(r'[óòôõö]'), 'o')
      .replaceAll(RegExp(r'[úùûü]'), 'u')
      .replaceAll('ç', 'c')
      .replaceAll("'", '')
      .replaceAll(RegExp(r'[^a-z0-9]+'), '-')
      .replaceAll(RegExp(r'^-+|-+$'), '');
}

GamerPlatform _parseGamerPlatform(String raw) {
  return switch (raw.trim().toLowerCase()) {
    'ps5' || 'ps4' || 'playstation' => GamerPlatform.ps5,
    'xbox' => GamerPlatform.xbox,
    'switch' || 'nintendo' => GamerPlatform.switchConsole,
    'mobile' || 'android' || 'ios' => GamerPlatform.mobile,
    _ => GamerPlatform.pc,
  };
}

/// Maps Postgres `public.badge_code` SQL enum strings to [GgBadgeCode].
GgBadgeCode? parseDbBadgeCode(String? raw) {
  if (raw == null) return null;
  return switch (raw.trim().toLowerCase()) {
    'good_comms' || 'greatcomms' => GgBadgeCode.greatComms,
    'zero_tilt' || 'zerotilt' => GgBadgeCode.zeroTilt,
    'squad_partner' || 'squadpartner' => GgBadgeCode.squadPartner,
    'great_vibe' || 'greatvibe' => GgBadgeCode.greatVibe,
    'respectful' => GgBadgeCode.respectful,
    _ => null,
  };
}

List<UserGameEntry> _parseGamesJson(dynamic raw) {
  if (raw is! List<dynamic>) return const <UserGameEntry>[];
  final result = <UserGameEntry>[];
  var order = 1;
  for (final item in raw) {
    if (item is! Map<dynamic, dynamic>) continue;
    final title = (item['title'] as String?)?.trim() ?? '';
    if (title.isEmpty) continue;
    final slug = (item['slug'] as String?)?.trim().isNotEmpty == true
        ? (item['slug'] as String).trim()
        : _slugifyGameTitle(title);
    final rawPlatforms = <GamerPlatform>{};
    if (item['platforms'] is List<dynamic>) {
      for (final p in item['platforms'] as List<dynamic>) {
        rawPlatforms.add(_parseGamerPlatform(p.toString()));
      }
    } else if (item['platform'] is String &&
        (item['platform'] as String).trim().isNotEmpty) {
      rawPlatforms.add(_parseGamerPlatform(item['platform'] as String));
    }
    if (rawPlatforms.isEmpty) {
      rawPlatforms.add(GamerPlatform.pc);
    }
    final genres = (item['genres'] as List<dynamic>? ?? const <dynamic>[])
        .map((e) => e.toString())
        .where((e) => e.trim().isNotEmpty)
        .toList(growable: false);
    result.add(
      UserGameEntry(
        gameId: ((item['game_id'] ?? item['id']) as num?)?.toInt() ?? order,
        title: title,
        slug: slug.isEmpty ? 'game-$order' : slug,
        genres: genres,
        platforms: rawPlatforms.toList(growable: false),
        supportsCrossplay: (item['supports_crossplay'] as bool?) ?? false,
        priorityOrder: (item['priority_order'] as num?)?.toInt() ?? order,
        rankLabel: item['rank_label'] as String?,
        isRankOcrVerified: (item['is_rank_ocr_verified'] as bool?) ?? false,
        verifiedGamertag: item['verified_gamertag'] as String?,
        hoursPlayed: (item['hours_played'] as num?)?.toInt() ?? 0,
      ),
    );
    order++;
  }
  return List<UserGameEntry>.unmodifiable(result);
}

List<GgBadgeCode> _parseBadgesJson(dynamic raw) {
  if (raw is! List<dynamic>) return const <GgBadgeCode>[];
  final seen = <GgBadgeCode>{};
  final badges = <GgBadgeCode>[];
  for (final item in raw) {
    String? rawCode;
    if (item is String) {
      rawCode = item;
    } else if (item is Map<dynamic, dynamic>) {
      rawCode = (item['badge_code'] ?? item['code'])?.toString();
    }
    final parsed = parseDbBadgeCode(rawCode);
    if (parsed != null && seen.add(parsed)) {
      badges.add(parsed);
    }
  }
  return List<GgBadgeCode>.unmodifiable(badges);
}

List<String> _parsePhotosJson(dynamic raw) {
  if (raw is! List<dynamic>) return const <String>[];
  final paths = <String>[];
  for (final item in raw) {
    if (item is String && item.trim().isNotEmpty) {
      paths.add(item.trim());
    } else if (item is Map<dynamic, dynamic>) {
      final path = item['storage_path']?.toString().trim();
      if (path != null && path.isNotEmpty) {
        paths.add(path);
      }
    }
  }
  return List<String>.unmodifiable(paths);
}

/// Maps a Supabase profile / RPC row (`get_discovery_deck`, `get_my_matches_with_peers`,
/// or `profiles`) into [GamerProfile], hydrating `shared_games`/`games`,
/// `badges`/`gg_badges`, and `photos`.
@visibleForTesting
GamerProfile mapSupabaseProfileRow(Map<String, dynamic> row) =>
    _mapProfileRow(row);

/// Builds a [DiscoveryCandidate] from a `get_discovery_deck` RPC row,
/// preserving the server-computed `compatibility_score` and `shared_games` when present.
@visibleForTesting
DiscoveryCandidate buildDiscoveryCandidateFromSupabaseRow({
  required Map<String, dynamic> row,
  required GamerProfile me,
  required IMatchScoringStrategy strategy,
}) {
  final profile = _mapProfileRow(row);
  final computed = strategy.calculate(me: me, target: profile);
  final serverScore = (row['compatibility_score'] as num?)?.toInt();
  final serverSharedGames = _parseGamesJson(
    row['shared_games'],
  ).map((g) => g.title).toList(growable: false);

  final effectiveScore = serverScore != null
      ? serverScore.clamp(0, 100)
      : computed.totalScorePercent;
  final effectiveCommonGames = serverSharedGames.isNotEmpty
      ? serverSharedGames
      : computed.commonGames;

  final breakdown = MatchScoreBreakdown(
    totalScorePercent: effectiveScore,
    rawTotalScore: serverScore != null
        ? (effectiveScore / 100.0).clamp(0.0, 1.0)
        : computed.rawTotalScore,
    rankScore: computed.rankScore,
    gamesScore: computed.gamesScore,
    scheduleScore: computed.scheduleScore,
    dnaScore: computed.dnaScore,
    proximityScore: computed.proximityScore,
    commonGames: effectiveCommonGames,
    commonHoursPerWeek: computed.commonHoursPerWeek,
    longestContinuousWindowHours: computed.longestContinuousWindowHours,
    strategyName: computed.strategyName,
  );
  return DiscoveryCandidate(profile: profile, breakdown: breakdown);
}

GamerProfile _mapProfileRow(Map<String, dynamic> row) {
  final ageYears = (row['age_years'] as num?)?.toInt();
  final birthRaw = row['birth_date'] as String?;
  final birthDate = birthRaw != null
      ? DateTime.tryParse(birthRaw) ?? DateTime(2000)
      : DateTime(2000);
  final age = ageYears != null
      ? (GamerAge.fromYears(ageYears).valueOrNull ??
            GamerAge.fromYears(22).valueOrNull!)
      : (GamerAge.fromBirthDate(birthDate).valueOrNull ??
            GamerAge.fromYears(22).valueOrNull!);
  final maskRaw =
      (row['schedule_mask'] as List<dynamic>? ?? const <dynamic>[0, 0, 0])
          .map((e) => (e as num).toInt())
          .toList();
  final scheduleMask =
      WeeklyScheduleMask.fromChunks(maskRaw).valueOrNull ??
      WeeklyScheduleMask.empty();
  final dnaMap =
      (row['gamer_dna'] as Map<String, dynamic>?) ?? const <String, dynamic>{};

  final games = _parseGamesJson(row['shared_games'] ?? row['games']);
  final badges = _parseBadgesJson(row['badges'] ?? row['gg_badges']);
  final photos = _parsePhotosJson(row['photos']);
  final derivedPlatforms = games.expand((g) => g.platforms).toSet().toList();

  return GamerProfile(
    id: ((row['id'] ?? row['profile_id']) as String),
    username: (row['username'] as String?) ?? 'player',
    displayName: (row['display_name'] as String?) ?? 'Player',
    age: age,
    gender: (row['gender'] as String?) ?? 'Não informado',
    interestedIn: (row['interested_in'] as List<dynamic>? ?? const <dynamic>[])
        .map((e) => e.toString())
        .toList(),
    bio: (row['bio'] as String?) ?? '',
    promptQuestion: 'Meu encontro co-op perfeito:',
    promptAnswer: 'Uma partida divertida e sem tilt.',
    cityLabel: (row['city_label'] as String?) ?? 'Brasil',
    distanceKmBucket: (row['distance_km_bucket'] as String?) ?? '~10 km',
    approximateDistanceKm: 10.0,
    gamerDna: GamerDna(
      competitiveScore: (dnaMap['competitive'] as num?)?.toInt() ?? 50,
      voicePreferenceScore: (dnaMap['voice'] as num?)?.toInt() ?? 70,
      coopFocusScore: (dnaMap['coop'] as num?)?.toInt() ?? 80,
      nightOwlScore: (dnaMap['night_owl'] as num?)?.toInt() ?? 65,
      archetypeTitle: (dnaMap['archetype'] as String?) ?? 'Tático Tranquilo',
    ),
    scheduleMask: scheduleMask,
    games: games,
    platforms: derivedPlatforms.isEmpty
        ? const <GamerPlatform>[GamerPlatform.pc]
        : List<GamerPlatform>.unmodifiable(derivedPlatforms),
    ggBadges: badges,
    isLivenessVerified: (row['is_liveness_verified'] as bool?) ?? false,
    e2eePublicKeyB64: (row['e2ee_public_key'] as String?) ?? '',
    discordHandle: row['discord_handle'] as String?,
    steamId: row['steam_id'] as String?,
    photoPaths: photos,
    onlyVerifiedFilter: (row['only_verified_filter'] as bool?) ?? false,
    receiverFirstMode: (row['women_or_receiver_first'] as bool?) ?? false,
  );
}
