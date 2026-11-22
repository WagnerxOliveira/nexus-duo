import 'dart:convert';

import 'package:http/http.dart' as http;

import '../../../core/errors/app_failure.dart';
import '../../verification/domain/verification_contracts.dart';

class PlatformProfile {
  const PlatformProfile({
    required this.platformName,
    required this.handle,
    required this.displayName,
    this.isVerified = false,
  });

  final String platformName;
  final String handle;
  final String displayName;
  final bool isVerified;
}

class PlatformGameStat {
  const PlatformGameStat({
    required this.title,
    required this.hoursPlayed,
    required this.platformName,
    this.rankLabel,
  });

  final String title;
  final int hoursPlayed;
  final String platformName;
  final String? rankLabel;
}

/// Abstract invoker for the `sync-steam` Supabase Edge Function so production
/// calls real Supabase Functions / HTTP while unit tests inject mocks cleanly.
typedef SteamEdgeFunctionInvoker =
    Future<Map<String, dynamic>> Function(String steamId);

/// Polymorphic adapter contract isolating external gaming platforms.
abstract interface class IGamePlatformAdapter {
  String get platformName;

  Future<Result<PlatformProfile>> fetchProfile(String handle);

  Future<Result<List<PlatformGameStat>>> fetchTopGames(String handle);
}

class SteamPlatformAdapter implements IGamePlatformAdapter {
  const SteamPlatformAdapter({
    SteamEdgeFunctionInvoker? edgeInvoker,
    http.Client? httpClient,
    Uri? edgeFunctionUri,
    String? bearerToken,
    String? anonKey,
  }) : _edgeInvoker = edgeInvoker,
       _httpClient = httpClient,
       _edgeFunctionUri = edgeFunctionUri,
       _bearerToken = bearerToken,
       _anonKey = anonKey;

  final SteamEdgeFunctionInvoker? _edgeInvoker;
  final http.Client? _httpClient;
  final Uri? _edgeFunctionUri;
  final String? _bearerToken;
  final String? _anonKey;

  static final RegExp _numericSteamIdPattern = RegExp(r'^\d{5,20}$');

  @override
  String get platformName => 'Steam';

  bool get isRemoteConfigured =>
      _edgeInvoker != null ||
      (_httpClient != null && _edgeFunctionUri != null && _bearerToken != null);

  Future<Result<Map<String, dynamic>>> _invokeSyncSteam(String steamId) async {
    try {
      if (_edgeInvoker != null) {
        final payload = await _edgeInvoker(steamId);
        return Success<Map<String, dynamic>>(payload);
      }

      if (_httpClient != null &&
          _edgeFunctionUri != null &&
          _bearerToken != null) {
        final headers = <String, String>{
          'Content-Type': 'application/json',
          'Authorization': 'Bearer $_bearerToken',
          if (_anonKey != null && _anonKey.isNotEmpty) 'apikey': _anonKey,
        };
        final response = await _httpClient.post(
          _edgeFunctionUri,
          headers: headers,
          body: jsonEncode(<String, dynamic>{'steam_id': steamId}),
        );
        final decoded = response.body.trim().startsWith('{')
            ? jsonDecode(response.body)
            : const <String, dynamic>{};
        final map = decoded is Map
            ? Map<String, dynamic>.from(decoded)
            : const <String, dynamic>{};
        if (response.statusCode >= 400) {
          return FailureResult<Map<String, dynamic>>(
            NetworkFailure(
              (map['error'] as String?) ??
                  'Falha ao sincronizar Steam (HTTP ${response.statusCode}).',
              code: 'STEAM_SYNC_HTTP_${response.statusCode}',
            ),
          );
        }
        return Success<Map<String, dynamic>>(map);
      }

      return const FailureResult<Map<String, dynamic>>(
        NetworkFailure(
          'Edge Function sync-steam não configurada.',
          code: 'STEAM_UNCONFIGURED',
        ),
      );
    } catch (error) {
      return FailureResult<Map<String, dynamic>>(
        NetworkFailure(
          'Erro ao invocar sync-steam: $error',
          code: 'STEAM_SYNC_FAILED',
        ),
      );
    }
  }

  @override
  Future<Result<PlatformProfile>> fetchProfile(String handle) async {
    final clean = handle.trim();
    if (clean.isEmpty) {
      return const FailureResult<PlatformProfile>(
        ValidationFailure('Informe seu SteamID64 numérico ou vanity URL.'),
      );
    }

    if (isRemoteConfigured) {
      if (!_numericSteamIdPattern.hasMatch(clean)) {
        return const FailureResult<PlatformProfile>(
          ValidationFailure(
            'Informe seu SteamID64 numérico (5 a 20 dígitos) para sincronização real.',
            code: 'INVALID_STEAM_ID',
          ),
        );
      }
      final res = await _invokeSyncSteam(clean);
      return res.fold(
        onSuccess: (payload) {
          final persona = (payload['persona'] as String?)?.trim();
          final source = (payload['source'] as String?) ?? 'steam';
          final synced = (payload['synced_count'] as num?)?.toInt() ?? 0;
          if (synced == 0 &&
              (source == 'steam_private_or_empty' ||
                  source == 'unconfigured')) {
            return FailureResult<PlatformProfile>(
              ValidationFailure(
                (payload['message'] as String?) ??
                    'Perfil Steam privado ou sem jogos públicos.',
                code: source.toUpperCase(),
              ),
            );
          }
          return Success<PlatformProfile>(
            PlatformProfile(
              platformName: source == 'opendota' ? 'Steam / OpenDota' : 'Steam',
              handle: clean,
              displayName: (persona != null && persona.isNotEmpty)
                  ? persona
                  : clean,
              isVerified: true,
            ),
          );
        },
        onFailure: FailureResult<PlatformProfile>.new,
      );
    }

    // Safe local/demo fallback
    return Success<PlatformProfile>(
      PlatformProfile(
        platformName: platformName,
        handle: clean,
        displayName: clean,
        isVerified: true,
      ),
    );
  }

  @override
  Future<Result<List<PlatformGameStat>>> fetchTopGames(String handle) async {
    final clean = handle.trim();
    if (clean.isEmpty) {
      return const FailureResult<List<PlatformGameStat>>(
        ValidationFailure('Steam ID obrigatório para sincronizar jogos.'),
      );
    }

    if (isRemoteConfigured) {
      if (!_numericSteamIdPattern.hasMatch(clean)) {
        return const FailureResult<List<PlatformGameStat>>(
          ValidationFailure(
            'Informe seu SteamID64 numérico (5 a 20 dígitos) para sincronizar via sync-steam.',
            code: 'INVALID_STEAM_ID',
          ),
        );
      }
      final res = await _invokeSyncSteam(clean);
      return res.fold(
        onSuccess: (payload) {
          final source = (payload['source'] as String?) ?? 'steam';
          final rawGames = payload['games'];
          if (rawGames is List && rawGames.isNotEmpty) {
            final parsed = rawGames
                .whereType<Map<dynamic, dynamic>>()
                .map((item) {
                  final title = (item['title'] as String?)?.trim() ?? '';
                  final hours = (item['hours_played'] as num?)?.toInt() ?? 0;
                  final rank = item['rank_label'] as String?;
                  return PlatformGameStat(
                    title: title,
                    hoursPlayed: hours,
                    platformName: 'Steam',
                    rankLabel: rank,
                  );
                })
                .where((g) => g.title.isNotEmpty)
                .toList(growable: false);
            return Success<List<PlatformGameStat>>(parsed);
          }

          if (source == 'opendota') {
            final rankLabel = payload['rank_label'] as String?;
            return Success<List<PlatformGameStat>>(<PlatformGameStat>[
              PlatformGameStat(
                title: 'Dota 2',
                hoursPlayed: 0,
                platformName: 'Steam / OpenDota',
                rankLabel: rankLabel,
              ),
            ]);
          }

          final message =
              (payload['message'] as String?) ??
              'Perfil Steam privado ou sem jogos públicos.';
          return FailureResult<List<PlatformGameStat>>(
            ValidationFailure(message, code: source.toUpperCase()),
          );
        },
        onFailure: FailureResult<List<PlatformGameStat>>.new,
      );
    }

    // Safe local/demo fallback when Edge Function is not wired (Demo Mode)
    return const Success<List<PlatformGameStat>>(<PlatformGameStat>[
      PlatformGameStat(
        title: 'Counter-Strike 2',
        hoursPlayed: 640,
        platformName: 'Steam',
        rankLabel: '18.450 Premier',
      ),
      PlatformGameStat(
        title: 'Baldur\'s Gate 3',
        hoursPlayed: 215,
        platformName: 'Steam',
      ),
      PlatformGameStat(
        title: 'Stardew Valley',
        hoursPlayed: 180,
        platformName: 'Steam',
      ),
    ]);
  }
}

class DiscordPlatformAdapter implements IGamePlatformAdapter {
  const DiscordPlatformAdapter();

  @override
  String get platformName => 'Discord';

  @override
  Future<Result<PlatformProfile>> fetchProfile(String handle) async {
    final clean = handle.trim();
    if (clean.length < 2) {
      return const FailureResult<PlatformProfile>(
        ValidationFailure('Handle do Discord inválido.'),
      );
    }
    return Success<PlatformProfile>(
      PlatformProfile(
        platformName: platformName,
        handle: clean,
        displayName: clean.replaceFirst('@', ''),
        isVerified: true,
      ),
    );
  }

  @override
  Future<Result<List<PlatformGameStat>>> fetchTopGames(String handle) async {
    return const Success<List<PlatformGameStat>>(<PlatformGameStat>[
      PlatformGameStat(
        title: 'Valorant',
        hoursPlayed: 410,
        platformName: 'Discord Rich Presence',
      ),
      PlatformGameStat(
        title: 'League of Legends',
        hoursPlayed: 320,
        platformName: 'Discord Rich Presence',
      ),
    ]);
  }
}

/// Adapts raw OCR text extracted from a screenshot into [PlatformGameStat].
class OcrScreenshotAdapter implements IGamePlatformAdapter {
  const OcrScreenshotAdapter({RankOcrParserChain? parserChain})
    : _parserChain = parserChain ?? const RankOcrParserChain();

  final RankOcrParserChain _parserChain;

  @override
  String get platformName => 'OCR Screenshot';

  @override
  Future<Result<PlatformProfile>> fetchProfile(String rawOcrText) async {
    final parsed = _parserChain.parse(rawOcrText);
    if (parsed == null) {
      return const FailureResult<PlatformProfile>(
        ValidationFailure(
          'Não foi possível reconhecer rank/gamertag no print enviado.',
          code: 'OCR_NO_MATCH',
        ),
      );
    }
    return Success<PlatformProfile>(
      PlatformProfile(
        platformName: platformName,
        handle: parsed.gamertag,
        displayName: parsed.gamertag,
        isVerified: true,
      ),
    );
  }

  @override
  Future<Result<List<PlatformGameStat>>> fetchTopGames(
    String rawOcrText,
  ) async {
    final parsed = _parserChain.parse(rawOcrText);
    if (parsed == null) {
      return const FailureResult<List<PlatformGameStat>>(
        ValidationFailure('Nenhum jogo reconhecido via OCR.'),
      );
    }
    return Success<List<PlatformGameStat>>(<PlatformGameStat>[
      PlatformGameStat(
        title: parsed.gameTitle,
        hoursPlayed: 100,
        platformName: platformName,
        rankLabel: parsed.rankLabel,
      ),
    ]);
  }
}

/// Polymorphically aggregates game stats from all connected platform adapters.
class SyncUserGamesUseCase {
  const SyncUserGamesUseCase(this.adapters);

  final List<IGamePlatformAdapter> adapters;

  Future<List<PlatformGameStat>> execute(
    Map<String, String> handlesByPlatform,
  ) async {
    final aggregated = <PlatformGameStat>[];
    for (final adapter in adapters) {
      final handle = handlesByPlatform[adapter.platformName];
      if (handle == null || handle.trim().isEmpty) continue;
      final res = await adapter.fetchTopGames(handle);
      res.fold(onSuccess: aggregated.addAll, onFailure: (_) {});
    }
    return List<PlatformGameStat>.unmodifiable(aggregated);
  }
}
