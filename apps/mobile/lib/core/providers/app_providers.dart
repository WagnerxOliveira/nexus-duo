import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart' as sb;

import '../../features/discovery/domain/discovery_entities.dart';
import '../../features/discovery/domain/match_scoring_strategy.dart';
import '../../features/integrations/domain/game_platform_adapter.dart';
import '../../features/lobby/domain/duo_lobby.dart';
import '../../features/profile/domain/gamer_profile.dart';
import '../../features/shared/data/demo_seed_repositories.dart';
import '../../features/shared/data/supabase_repositories.dart';
import '../../features/shared/domain/nexus_repositories.dart';
import '../config/app_config.dart';
import '../crypto/e2ee_cipher.dart';
import '../crypto/e2ee_vault_backup_cipher.dart';
import '../crypto/flutter_secure_key_vault.dart';
import '../services/native_device_services.dart';
import '../updater/app_update_controller.dart';
import '../updater/github_release_updater.dart';

final appConfigProvider = Provider<AppConfig>((ref) {
  return AppConfig.fromEnvironment();
});

final supabaseClientOrNullProvider = Provider<sb.SupabaseClient?>((ref) {
  final config = ref.watch(appConfigProvider);
  if (!config.isSupabaseConfigured) return null;
  try {
    return sb.Supabase.instance.client;
  } catch (_) {
    return null;
  }
});

/// Allows users on cloud-configured APKs to explore Demo Mode at runtime.
final runtimeDemoOverrideProvider = StateProvider<bool>((ref) => false);

final demoSeedStoreProvider = Provider<DemoSeedStore>((ref) {
  return DemoSeedStore();
});

final secureKeyVaultProvider = Provider<SecureKeyVault>((ref) {
  final config = ref.watch(appConfigProvider);
  final useDemo = config.isDemoMode || ref.watch(runtimeDemoOverrideProvider);
  if (useDemo) {
    return ref.watch(demoSeedStoreProvider).myKeyVault;
  }
  return FlutterSecureKeyVault();
});

final vaultBackupCipherProvider = Provider<Pbkdf2AesGcmVaultCipher>((ref) {
  return Pbkdf2AesGcmVaultCipher();
});

final messageCipherProvider = Provider<IMessageCipher>((ref) {
  final config = ref.watch(appConfigProvider);
  final useDemo = config.isDemoMode || ref.watch(runtimeDemoOverrideProvider);
  if (useDemo) {
    return ref.watch(demoSeedStoreProvider).myCipher;
  }
  return AesGcmE2EECipher(keyVault: ref.watch(secureKeyVaultProvider));
});

final authRepositoryProvider = Provider<IAuthRepository>((ref) {
  final config = ref.watch(appConfigProvider);
  final useDemo = config.isDemoMode || ref.watch(runtimeDemoOverrideProvider);
  if (!useDemo) {
    return SupabaseAuthRepository(sb.Supabase.instance.client);
  }
  return DemoSeedAuthRepository(ref.watch(demoSeedStoreProvider));
});

final profileRepositoryProvider = Provider<IProfileRepository>((ref) {
  final config = ref.watch(appConfigProvider);
  final useDemo = config.isDemoMode || ref.watch(runtimeDemoOverrideProvider);
  if (!useDemo) {
    return SupabaseProfileRepository(
      sb.Supabase.instance.client,
      ref.watch(messageCipherProvider),
    );
  }
  return DemoSeedProfileRepository(ref.watch(demoSeedStoreProvider));
});

final discoveryRepositoryProvider = Provider<IDiscoveryRepository>((ref) {
  final config = ref.watch(appConfigProvider);
  final useDemo = config.isDemoMode || ref.watch(runtimeDemoOverrideProvider);
  if (!useDemo) {
    return SupabaseDiscoveryRepository(sb.Supabase.instance.client);
  }
  return DemoSeedDiscoveryRepository(ref.watch(demoSeedStoreProvider));
});

final lobbyRepositoryProvider = Provider<ILobbyRepository>((ref) {
  final config = ref.watch(appConfigProvider);
  final useDemo = config.isDemoMode || ref.watch(runtimeDemoOverrideProvider);
  if (!useDemo) {
    return SupabaseLobbyRepository(sb.Supabase.instance.client);
  }
  return DemoSeedLobbyRepository(ref.watch(demoSeedStoreProvider));
});

final chatRepositoryProvider = Provider<IChatRepository>((ref) {
  final config = ref.watch(appConfigProvider);
  final useDemo = config.isDemoMode || ref.watch(runtimeDemoOverrideProvider);
  if (!useDemo) {
    return SupabaseChatRepository(
      sb.Supabase.instance.client,
      ref.watch(messageCipherProvider),
    );
  }
  return DemoSeedChatRepository(ref.watch(demoSeedStoreProvider));
});

final steamPlatformAdapterProvider = Provider<SteamPlatformAdapter>((ref) {
  final config = ref.watch(appConfigProvider);
  final useDemo = config.isDemoMode || ref.watch(runtimeDemoOverrideProvider);
  final client = ref.watch(supabaseClientOrNullProvider);
  if (!useDemo && client != null) {
    return SteamPlatformAdapter(
      edgeInvoker: (steamId) async {
        final response = await client.functions.invoke(
          'sync-steam',
          body: <String, dynamic>{'steam_id': steamId},
        );
        final data = response.data;
        if (data is Map<String, dynamic>) return data;
        if (data is Map) return Map<String, dynamic>.from(data);
        return const <String, dynamic>{};
      },
    );
  }
  return const SteamPlatformAdapter();
});

final galleryImagePickerProvider = Provider<IGalleryImagePickerService>((ref) {
  return DeviceGalleryImagePickerService();
});

final shareCardServiceProvider = Provider<IShareCardService>((ref) {
  return const SharePlusCardService();
});

final safeLocationServiceProvider = Provider<ISafeLocationService>((ref) {
  return const GeolocatorSafeLocationService();
});

final scoringStrategyProvider = StateProvider<IMatchScoringStrategy>((ref) {
  return const HybridGamerScoringStrategy();
});

final discoveryFiltersProvider = StateProvider<DiscoveryFilters>((ref) {
  return const DiscoveryFilters();
});

final releaseUpdaterProvider = Provider<GitHubReleaseUpdater>((ref) {
  final config = ref.watch(appConfigProvider);
  return GitHubReleaseUpdater(
    repository: config.githubReleasesRepo,
    supabaseUrl: config.supabaseUrl,
    supabaseAnonKey: config.supabaseAnonKey,
  );
});

final autoCheckUpdatesOnLaunchProvider = Provider<bool>((ref) => true);

final appUpdateControllerProvider =
    StateNotifierProvider<AppUpdateController, AppUpdateState>((ref) {
      final controller = AppUpdateController(ref.watch(releaseUpdaterProvider));
      controller.initializeAndAutoCheck(
        autoCheck: ref.watch(autoCheckUpdatesOnLaunchProvider),
      );
      return controller;
    });

final authSessionProvider = StateProvider<AuthSession?>((ref) => null);

final myProfileProvider = StateProvider<GamerProfile>((ref) {
  return ref.watch(demoSeedStoreProvider).myProfile;
});

final latestCelebrationMatchProvider = StateProvider<DuoMatch?>((ref) => null);

final discoveryDeckProvider =
    FutureProvider.autoDispose<List<DiscoveryCandidate>>((ref) async {
      final repo = ref.watch(discoveryRepositoryProvider);
      final me = ref.watch(myProfileProvider);
      final strategy = ref.watch(scoringStrategyProvider);
      final filters = ref.watch(discoveryFiltersProvider);
      final result = await repo.fetchDailyLootDrop(
        me: me,
        strategy: strategy,
        filters: filters,
      );
      return result.valueOrNull ?? const <DiscoveryCandidate>[];
    });

final matchesProvider = FutureProvider.autoDispose<List<DuoMatch>>((ref) async {
  final repo = ref.watch(discoveryRepositoryProvider);
  final result = await repo.fetchMatches();
  return result.valueOrNull ?? const <DuoMatch>[];
});

final lobbyGameFilterProvider = StateProvider<String>((ref) => 'Todos');
final lobbyModeFilterProvider = StateProvider<LobbyMode?>((ref) => null);

final activeLobbiesProvider = FutureProvider.autoDispose<List<DuoLobby>>((
  ref,
) async {
  final repo = ref.watch(lobbyRepositoryProvider);
  final game = ref.watch(lobbyGameFilterProvider);
  final mode = ref.watch(lobbyModeFilterProvider);
  final result = await repo.fetchActiveLobbies(
    gameFilter: game,
    modeFilter: mode,
  );
  return result.valueOrNull ?? const <DuoLobby>[];
});
