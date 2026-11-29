import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:nexus_duo/core/errors/app_failure.dart';
import 'package:nexus_duo/core/media/avatar_photo_sanitizer.dart';
import 'package:nexus_duo/features/discovery/domain/match_scoring_strategy.dart';
import 'package:nexus_duo/features/lobby/domain/duo_lobby.dart';
import 'package:nexus_duo/features/profile/domain/gamer_profile.dart';
import 'package:nexus_duo/features/shared/data/demo_seed_repositories.dart';
import 'package:nexus_duo/features/shared/data/supabase_repositories.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

Uint8List _uint32Le(int value) {
  final bd = ByteData(4)..setUint32(0, value, Endian.little);
  return bd.buffer.asUint8List();
}

Uint8List _syntheticWebp({bool includeExif = false, int payloadBytes = 16}) {
  final vp8xChunk = <int>[
    ...ascii.encode('VP8X'),
    ..._uint32Le(10),
    includeExif ? 0x08 : 0x00,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    0x00,
    0x01,
    0x00,
    0x00,
  ];
  final vp8Payload = List<int>.filled(payloadBytes, 0xAB);
  final vp8Chunk = <int>[
    ...ascii.encode('VP8 '),
    ..._uint32Le(vp8Payload.length),
    ...vp8Payload,
    if (vp8Payload.length.isOdd) 0x00,
  ];
  final exifPayload = utf8.encode('GPS_SECRET_EXIF');
  final exifChunk = includeExif
      ? <int>[
          ...ascii.encode('EXIF'),
          ..._uint32Le(exifPayload.length),
          ...exifPayload,
          if (exifPayload.length.isOdd) 0x00,
        ]
      : const <int>[];
  final body = <int>[...vp8xChunk, ...vp8Chunk, ...exifChunk];
  return Uint8List.fromList(<int>[
    ...ascii.encode('RIFF'),
    ..._uint32Le(4 + body.length),
    ...ascii.encode('WEBP'),
    ...body,
  ]);
}

Uint8List _syntheticJpegWithExif() {
  final exifPayload = utf8.encode('Exif\u0000\u0000GPS_LAT_-23.55');
  final app1Len = 2 + exifPayload.length;
  return Uint8List.fromList(<int>[
    0xFF,
    0xD8,
    0xFF,
    0xE1,
    (app1Len >> 8) & 0xFF,
    app1Len & 0xFF,
    ...exifPayload,
    0xFF,
    0xDA,
    0x00,
    0x03,
    0x01,
    0x11,
    0x22,
    0xFF,
    0xD9,
  ]);
}

class _StubWebpTranscoder implements IImageWebpTranscoder {
  const _StubWebpTranscoder(this._result);

  final Result<Uint8List> _result;

  @override
  Future<Result<Uint8List>> transcodeToWebp(
    Uint8List rawBytes, {
    int maxBytes = AvatarPhotoSanitizer.maxProfilePhotoBytes,
    int maxWidth = 720,
    int maxHeight = 720,
  }) async {
    return _result;
  }
}

void main() {
  group('Fix #1 — Strict WebP Pipeline for profile-photos bucket', () {
    const sanitizer = AvatarPhotoSanitizer(
      maxUploadBytes: AvatarPhotoSanitizer.maxProfilePhotoBytes,
    );

    test(
      'transcodes gallery JPEG to EXIF-free WebP <= 80 KB via injectable transcoder',
      () async {
        final rawJpeg = _syntheticJpegWithExif();
        final transcoder = _StubWebpTranscoder(
          Success<Uint8List>(_syntheticWebp(includeExif: true)),
        );

        final res = await sanitizer.sanitizeToStrictWebp(
          rawJpeg,
          transcoder: transcoder,
        );
        expect(res.isSuccess, isTrue, reason: res.failureOrNull?.message);
        final out = res.valueOrNull!;
        expect(out.format, AvatarImageFormat.webp);
        expect(out.format.mimeType, 'image/webp');
        expect(out.format.extension, 'webp');
        expect(AvatarPhotoSanitizer.isWebpBytes(out.bytes), isTrue);
        expect(out.bytes.length, lessThanOrEqualTo(80 * 1024));
        expect(
          latin1.decode(out.bytes, allowInvalid: true).contains('GPS_SECRET'),
          isFalse,
        );
      },
    );

    test(
      'rejects JPEG without transcoder, invalid non-WebP output, and > 80 KB WebP',
      () async {
        final rawJpeg = _syntheticJpegWithExif();

        final noTranscoder = await sanitizer.sanitizeToStrictWebp(rawJpeg);
        expect(noTranscoder.isFailure, isTrue);
        expect(
          noTranscoder.failureOrNull!.code,
          equals('WEBP_TRANSCODER_REQUIRED'),
        );

        final bogusOutput = await sanitizer.sanitizeToStrictWebp(
          rawJpeg,
          transcoder: _StubWebpTranscoder(
            Success<Uint8List>(
              Uint8List.fromList(<int>[0xFF, 0xD8, 0xFF, 0xD9]),
            ),
          ),
        );
        expect(bogusOutput.isFailure, isTrue);
        expect(bogusOutput.failureOrNull!.code, equals('INVALID_WEBP_OUTPUT'));

        final oversizedWebp = await sanitizer.sanitizeToStrictWebp(
          rawJpeg,
          transcoder: _StubWebpTranscoder(
            Success<Uint8List>(_syntheticWebp(payloadBytes: 85 * 1024)),
          ),
        );
        expect(oversizedWebp.isFailure, isTrue);
        expect(
          oversizedWebp.failureOrNull!.code,
          equals('WEBP_EXCEEDS_BUDGET'),
        );
      },
    );

    test('fast-path strips EXIF directly from valid <= 80 KB WebP', () async {
      final res = await sanitizer.sanitizeToStrictWebp(
        _syntheticWebp(includeExif: true),
      );
      expect(res.isSuccess, isTrue);
      expect(res.valueOrNull!.format, AvatarImageFormat.webp);
      expect(res.valueOrNull!.removedMetadataSegments, 1);
    });
  });

  group('Fix #2 — SupabaseLobbyRepository.createLobby resolves game_id', () {
    test(
      'looks up games_catalog and includes NOT NULL game_id in duo_lobbies insert',
      () async {
        Map<String, dynamic>? insertedLobbyPayload;
        final mockHttp = MockClient((req) async {
          if (req.url.path.endsWith('/rest/v1/games_catalog')) {
            final wantsObject = (req.headers['Accept'] ?? '').contains(
              'application/vnd.pgrst.object+json',
            );
            return http.Response(
              jsonEncode(
                wantsObject
                    ? <String, dynamic>{'id': 42}
                    : <Map<String, dynamic>>[
                        <String, dynamic>{'id': 42},
                      ],
              ),
              200,
              request: req,
              headers: const <String, String>{
                'content-type': 'application/json',
              },
            );
          }
          if (req.url.path.endsWith('/rest/v1/duo_lobbies') &&
              req.method == 'POST') {
            insertedLobbyPayload = jsonDecode(req.body) as Map<String, dynamic>;
            return http.Response(
              jsonEncode(<String, dynamic>{
                'id': '99999999-9999-4999-8999-999999999999',
              }),
              201,
              request: req,
              headers: const <String, String>{
                'content-type': 'application/json',
              },
            );
          }
          return http.Response('Not found', 404, request: req);
        });

        final client = SupabaseClient(
          'https://example.supabase.co',
          'test-anon-key',
          httpClient: mockHttp,
          authOptions: const AuthClientOptions(autoRefreshToken: false),
        );
        final repo = SupabaseLobbyRepository(client);
        final host = DemoSeedStore().myProfile;

        final res = await repo.createLobby(
          host: host,
          gameTitle: 'Baldur\'s Gate 3',
          mode: LobbyMode.coop,
          voicePreference: VoicePreference.discord,
          notes: 'Campanha Act 1 sem tilt!',
        );

        expect(res.isSuccess, isTrue, reason: res.failureOrNull?.message);
        expect(insertedLobbyPayload, isNotNull);
        expect(insertedLobbyPayload!['game_id'], equals(42));
        expect(insertedLobbyPayload!['host_id'], equals(host.id));
        expect(insertedLobbyPayload!['mode'], equals('coop'));
        expect(insertedLobbyPayload!['voice_pref'], equals('discord'));
        expect(res.valueOrNull!.id, '99999999-9999-4999-8999-999999999999');
      },
    );

    test(
      'returns GAME_NOT_FOUND validation error when games_catalog is empty',
      () async {
        final mockHttp = MockClient((req) async {
          if (req.url.path.endsWith('/rest/v1/games_catalog')) {
            return http.Response(
              '[]',
              200,
              request: req,
              headers: const <String, String>{
                'content-type': 'application/json',
              },
            );
          }
          return http.Response('Unexpected', 500, request: req);
        });

        final client = SupabaseClient(
          'https://example.supabase.co',
          'test-anon-key',
          httpClient: mockHttp,
          authOptions: const AuthClientOptions(autoRefreshToken: false),
        );
        final repo = SupabaseLobbyRepository(client);
        final res = await repo.createLobby(
          host: DemoSeedStore().myProfile,
          gameTitle: 'Unknown Game',
          mode: LobbyMode.casual,
          voicePreference: VoicePreference.textOnly,
          notes: 'test',
        );

        expect(res.isFailure, isTrue);
        expect(
          res.failureOrNull!.code,
          equals('GAME_NOT_FOUND'),
          reason: res.failureOrNull?.message,
        );
      },
    );
  });

  group(
    'Fix #3 — RPC hydration of shared_games/games, badges/gg_badges & score',
    () {
      test(
        'hydrates get_discovery_deck row with shared_games, SQL badges, photos & compatibility_score',
        () {
          final me = DemoSeedStore().myProfile;
          final rpcRow = <String, dynamic>{
            'profile_id': '22222222-2222-4222-8222-222222222222',
            'username': 'kael_br',
            'display_name': 'Lucas (Kael_BR)',
            'age_years': 26,
            'gender': 'man',
            'bio': 'IGL tranquilo no Valorant',
            'gamer_dna': <String, dynamic>{
              'competitive': 72,
              'voice': 88,
              'coop': 84,
              'night_owl': 76,
              'archetype': 'Estrategista Tático',
            },
            'city_label': 'São Paulo, SP',
            'is_liveness_verified': true,
            'women_or_receiver_first': false,
            'e2ee_public_key': '6G4CBAE6tQC6mdGj6cOLjJPkS+WZ2pn8K+/hneZ78Q0=',
            'distance_km_bucket': '~8 km',
            'compatibility_score': 94,
            'shared_games': <Map<String, dynamic>>[
              <String, dynamic>{
                'game_id': 1,
                'title': 'Valorant',
                'slug': 'valorant',
                'rank_label': 'Diamante I',
                'is_rank_ocr_verified': true,
                'platform': 'pc',
              },
              <String, dynamic>{
                'game_id': 2,
                'title': 'Baldur\'s Gate 3',
                'slug': 'baldurs-gate-3',
                'platform': 'ps5',
              },
            ],
            'photos': <Map<String, dynamic>>[
              <String, dynamic>{
                'id': 'photo-1',
                'storage_path':
                    '22222222-2222-4222-8222-222222222222/slot1.webp',
                'position': 1,
                'is_primary': true,
              },
            ],
            'badges': <Map<String, dynamic>>[
              <String, dynamic>{'badge_code': 'good_comms', 'count': 4},
              <String, dynamic>{'badge_code': 'zero_tilt', 'count': 2},
            ],
          };

          final candidate = buildDiscoveryCandidateFromSupabaseRow(
            row: rpcRow,
            me: me,
            strategy: const HybridGamerScoringStrategy(),
          );

          expect(candidate.profile.games.length, equals(2));
          expect(candidate.profile.games.first.title, equals('Valorant'));
          expect(candidate.profile.games.first.rankLabel, equals('Diamante I'));
          expect(candidate.profile.games.first.isRankOcrVerified, isTrue);
          expect(
            candidate.profile.platforms,
            containsAll(<GamerPlatform>[GamerPlatform.pc, GamerPlatform.ps5]),
          );
          expect(
            candidate.profile.ggBadges,
            equals(<GgBadgeCode>[GgBadgeCode.greatComms, GgBadgeCode.zeroTilt]),
          );
          expect(
            candidate.profile.photoPaths,
            equals(<String>['22222222-2222-4222-8222-222222222222/slot1.webp']),
          );
          expect(candidate.breakdown.totalScorePercent, equals(94));
          expect(
            candidate.breakdown.commonGames,
            equals(<String>['Valorant', 'Baldur\'s Gate 3']),
          );
        },
      );

      test(
        'hydrates get_my_matches_with_peers row with games and all 5 SQL badge_code enums',
        () {
          final matchPeerRow = <String, dynamic>{
            'id': '33333333-3333-4333-8333-333333333333',
            'username': 'biacozy',
            'display_name': 'Beatriz',
            'city_label': 'Pinheiros, SP',
            'is_liveness_verified': true,
            'discord_handle': '@biacozy',
            'e2ee_public_key': 'lNvQ74Jl1TvHOHYNNRoJlf1cMAwwfAEBT7nK5iPNTyk=',
            'gamer_dna': const <String, dynamic>{
              'archetype': 'Cozy Explorador',
            },
            'schedule_mask': const <int>[0, 0, 0],
            'games': <Map<String, dynamic>>[
              <String, dynamic>{
                'id': 3,
                'title': 'Stardew Valley',
                'slug': 'stardew-valley',
                'platform': 'switch',
                'priority_order': 1,
              },
            ],
            'gg_badges': const <String>[
              'good_comms',
              'zero_tilt',
              'squad_partner',
              'great_vibe',
              'respectful',
            ],
          };

          final profile = mapSupabaseProfileRow(matchPeerRow);
          expect(profile.games.single.title, equals('Stardew Valley'));
          expect(
            profile.platforms,
            equals(<GamerPlatform>[GamerPlatform.switchConsole]),
          );
          expect(
            profile.ggBadges,
            equals(<GgBadgeCode>[
              GgBadgeCode.greatComms,
              GgBadgeCode.zeroTilt,
              GgBadgeCode.squadPartner,
              GgBadgeCode.greatVibe,
              GgBadgeCode.respectful,
            ]),
          );
        },
      );
    },
  );
}
