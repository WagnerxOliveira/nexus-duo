import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:nexus_duo/features/discovery/domain/discovery_entities.dart';
import 'package:nexus_duo/features/discovery/domain/match_scoring_strategy.dart';
import 'package:nexus_duo/features/integrations/domain/game_platform_adapter.dart';
import 'package:nexus_duo/features/shared/data/demo_seed_repositories.dart';

void main() {
  group('DiscoveryFilters & DemoSeedDiscoveryRepository', () {
    late DemoSeedStore store;
    late DemoSeedDiscoveryRepository repo;
    const strategy = HybridGamerScoringStrategy();

    setUp(() {
      store = DemoSeedStore();
      repo = DemoSeedDiscoveryRepository(store);
    });

    test('default filters return all 3 seeded candidates', () async {
      const filters = DiscoveryFilters();
      expect(filters.hasActiveFilters, isFalse);
      expect(filters.activeFilterCount, 0);

      final res = await repo.fetchDailyLootDrop(
        me: store.myProfile,
        strategy: strategy,
        filters: filters,
      );
      expect(res.isSuccess, isTrue);
      expect(res.valueOrNull!.length, equals(3));
    });

    test('filters by age range, max distance, and game slugs', () async {
      // Lucas is 26y (~8 km, valorant), Beatriz is 24y (~11 km, stardew-valley), Rafael is 28y (~6 km, overwatch-2)
      final ageRes = await repo.fetchDailyLootDrop(
        me: store.myProfile,
        strategy: strategy,
        filters: const DiscoveryFilters(minAge: 25, maxAge: 27),
      );
      expect(
        ageRes.valueOrNull!.map((c) => c.profile.username),
        equals(<String>['kael_br']),
      );

      final distRes = await repo.fetchDailyLootDrop(
        me: store.myProfile,
        strategy: strategy,
        filters: const DiscoveryFilters(maxDistanceKm: 7),
      );
      expect(
        distRes.valueOrNull!.map((c) => c.profile.username),
        equals(<String>['rafatank']),
      );

      final gameRes = await repo.fetchDailyLootDrop(
        me: store.myProfile,
        strategy: strategy,
        filters: const DiscoveryFilters(gameSlugs: <String>['stardew-valley']),
      );
      expect(
        gameRes.valueOrNull!.map((c) => c.profile.username),
        equals(<String>['biacozy']),
      );
    });

    test('serializes exact RPC parameters for get_discovery_deck', () {
      const filters = DiscoveryFilters(
        minAge: 20,
        maxAge: 35,
        maxDistanceKm: 25,
        onlyVerified: true,
        gameSlugs: <String>['valorant', 'baldurs-gate-3'],
      );
      expect(filters.activeFilterCount, equals(4));
      final params = filters.toRpcParams(limit: 15);
      expect(params['p_limit'], equals(15));
      expect(params['p_min_age'], equals(20));
      expect(params['p_max_age'], equals(35));
      expect(params['p_max_distance_km'], equals(25));
      expect(params['p_only_verified'], isTrue);
      expect(
        params['p_game_slugs'],
        equals(<String>['valorant', 'baldurs-gate-3']),
      );
    });
  });

  group('SteamPlatformAdapter (Edge Function sync-steam & HTTP Client)', () {
    test(
      'parses real sync-steam Edge Function response via edgeInvoker',
      () async {
        String? capturedSteamId;
        final adapter = SteamPlatformAdapter(
          edgeInvoker: (steamId) async {
            capturedSteamId = steamId;
            return <String, dynamic>{
              'source': 'steam',
              'synced_count': 2,
              'games': <Map<String, dynamic>>[
                <String, dynamic>{
                  'appid': 730,
                  'title': 'Counter-Strike 2',
                  'hours_played': 812,
                },
                <String, dynamic>{
                  'appid': 1086940,
                  'title': 'Baldur\'s Gate 3',
                  'hours_played': 245,
                },
              ],
            };
          },
        );

        final res = await adapter.fetchTopGames('76561198012345678');
        expect(capturedSteamId, equals('76561198012345678'));
        expect(res.isSuccess, isTrue);
        final stats = res.valueOrNull!;
        expect(stats.length, equals(2));
        expect(stats.first.title, equals('Counter-Strike 2'));
        expect(stats.first.hoursPlayed, equals(812));
      },
    );

    test(
      'parses OpenDota fallback and handles HTTP errors via MockClient',
      () async {
        final mockClient = MockClient((req) async {
          expect(req.headers['Authorization'], equals('Bearer jwt-token-123'));
          final body = jsonDecode(req.body) as Map<String, dynamic>;
          if (body['steam_id'] == '76561198099999999') {
            return http.Response(
              jsonEncode(<String, dynamic>{
                'source': 'opendota',
                'synced_count': 1,
                'persona': 'KaelDota',
                'rank_label': 'Rank Tier 62',
              }),
              200,
            );
          }
          return http.Response(
            jsonEncode(<String, dynamic>{'error': 'Invalid token'}),
            401,
          );
        });

        final adapter = SteamPlatformAdapter(
          httpClient: mockClient,
          edgeFunctionUri: Uri.parse(
            'https://example.supabase.co/functions/v1/sync-steam',
          ),
          bearerToken: 'jwt-token-123',
        );

        final okRes = await adapter.fetchTopGames('76561198099999999');
        expect(okRes.isSuccess, isTrue);
        expect(okRes.valueOrNull!.single.title, equals('Dota 2'));
        expect(okRes.valueOrNull!.single.rankLabel, equals('Rank Tier 62'));

        final errRes = await adapter.fetchTopGames('76561198011111111');
        expect(errRes.isFailure, isTrue);
        expect(errRes.failureOrNull!.code, equals('STEAM_SYNC_HTTP_401'));

        final invalidIdRes = await adapter.fetchTopGames('not-numeric-id');
        expect(invalidIdRes.isFailure, isTrue);
        expect(invalidIdRes.failureOrNull!.code, equals('INVALID_STEAM_ID'));
      },
    );

    test(
      'falls back safely in Demo mode when remote is unconfigured',
      () async {
        const adapter = SteamPlatformAdapter();
        final res = await adapter.fetchTopGames('valkyrie_br');
        expect(res.isSuccess, isTrue);
        expect(res.valueOrNull!.length, greaterThanOrEqualTo(3));
      },
    );
  });
}
