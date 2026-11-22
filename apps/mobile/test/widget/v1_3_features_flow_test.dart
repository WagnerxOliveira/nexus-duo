import 'dart:typed_data';

import 'package:camera/camera.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:nexus_duo/core/errors/app_failure.dart';
import 'package:nexus_duo/core/providers/app_providers.dart';
import 'package:nexus_duo/core/services/native_device_services.dart';
import 'package:nexus_duo/core/theme/nexus_theme.dart';
import 'package:nexus_duo/features/discovery/presentation/discovery_screen.dart';
import 'package:nexus_duo/features/integrations/domain/game_platform_adapter.dart';
import 'package:nexus_duo/features/profile/presentation/edit_profile_screen.dart';
import 'package:nexus_duo/features/profile/presentation/profile_screen.dart';
import 'package:nexus_duo/features/verification/domain/verification_contracts.dart';
import 'package:nexus_duo/features/verification/presentation/liveness_camera_screen.dart';

class _FakeShareCardService implements IShareCardService {
  Uint8List? lastSharedBytes;
  String? lastFileName;

  @override
  Future<Result<String>> sharePngCard({
    required Uint8List pngBytes,
    required String fileName,
    required String shareText,
  }) async {
    lastSharedBytes = pngBytes;
    lastFileName = fileName;
    return Success<String>('/tmp/$fileName');
  }
}

class _FakeLocationService implements ISafeLocationService {
  @override
  Future<Result<CoarseCoordinates>> fetchCoarseLocation() async {
    return const Success<CoarseCoordinates>(
      CoarseCoordinates(latitude: -23.5505, longitude: -46.6333),
    );
  }
}

class _FakeGalleryPicker implements IGalleryImagePickerService {
  @override
  Future<Result<PickedImageFile?>> pickFromGallery({
    double? maxWidth,
    double? maxHeight,
    int? imageQuality,
  }) async {
    return const Success<PickedImageFile?>(null);
  }
}

void main() {
  testWidgets(
    'ProfileScreen Cofre E2EE modal creates and restores X25519 backup end-to-end',
    (tester) async {
      tester.view.physicalSize = const Size(412, 915);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      final container = ProviderContainer(
        overrides: <Override>[
          autoCheckUpdatesOnLaunchProvider.overrideWithValue(false),
        ],
      );
      addTearDown(container.dispose);

      final originalPubKey = await container
          .read(messageCipherProvider)
          .getOrCreatePublicKeyB64();

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            theme: NexusTheme.dark(),
            home: const Scaffold(body: ProfileScreen()),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final openVaultBtn = find.byKey(const Key('profile_open_e2ee_vault_cta'));
      await tester.ensureVisible(openVaultBtn);
      await tester.tap(openVaultBtn);
      await tester.pumpAndSettle();

      // Validate short passphrase rejection (< 6 chars)
      await tester.enterText(
        find.byKey(const Key('vault_passphrase_field')),
        '123',
      );
      await tester.tap(find.byKey(const Key('vault_save_backup_cta')));
      await tester.pumpAndSettle();
      expect(find.textContaining('pelo menos 6 caracteres'), findsOneWidget);

      // Save valid backup
      await tester.enterText(
        find.byKey(const Key('vault_passphrase_field')),
        'FraseCofre#2026',
      );
      await tester.enterText(
        find.byKey(const Key('vault_confirm_passphrase_field')),
        'FraseCofre#2026',
      );
      await tester.tap(find.byKey(const Key('vault_save_backup_cta')));
      await tester.pumpAndSettle();

      expect(
        container.read(demoSeedStoreProvider).encryptedKeyBackup,
        isNotNull,
      );
      expect(find.textContaining('2º Monitor Web'), findsWidgets);

      // Wipe local vault and restore using same passphrase
      await container.read(secureKeyVaultProvider).clear();
      expect(
        await container.read(secureKeyVaultProvider).readKeyPair(),
        isNull,
      );

      await tester.tap(find.byKey(const Key('vault_mode_restore_tab')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('vault_passphrase_field')),
        'FraseCofre#2026',
      );
      await tester.tap(find.byKey(const Key('vault_restore_backup_cta')));
      await tester.pumpAndSettle();

      final restoredPubKey = await container
          .read(messageCipherProvider)
          .getOrCreatePublicKeyB64();
      expect(restoredPubKey, equals(originalPubKey));
    },
  );

  testWidgets(
    'ProfileScreen exports 9:16 PNG Gamer DNA card via IShareCardService',
    (tester) async {
      final fakeShare = _FakeShareCardService();
      await tester.pumpWidget(
        ProviderScope(
          overrides: <Override>[
            autoCheckUpdatesOnLaunchProvider.overrideWithValue(false),
            shareCardServiceProvider.overrideWithValue(fakeShare),
          ],
          child: MaterialApp(
            theme: NexusTheme.dark(),
            home: const Scaffold(body: ProfileScreen()),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final exportBtn = find.byKey(const Key('profile_export_share_card_cta'));
      await tester.ensureVisible(exportBtn);
      await tester.runAsync(() async {
        await tester.tap(exportBtn);
        await tester.pump();
        // Wait for Skia/Impeller offscreen PNG encoding in real async zone
        for (var i = 0; i < 40 && fakeShare.lastSharedBytes == null; i++) {
          await Future<void>.delayed(const Duration(milliseconds: 50));
        }
      });
      await tester.pumpAndSettle();

      expect(fakeShare.lastSharedBytes, isNotNull);
      expect(fakeShare.lastSharedBytes!.isNotEmpty, isTrue);
      expect(fakeShare.lastFileName, endsWith('.png'));
    },
  );

  testWidgets(
    'EditProfileScreen updates bio, syncs Steam via Edge invoker, updates fuzzed location and saves',
    (tester) async {
      tester.view.physicalSize = const Size(412, 915);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      final container = ProviderContainer(
        overrides: <Override>[
          autoCheckUpdatesOnLaunchProvider.overrideWithValue(false),
          safeLocationServiceProvider.overrideWithValue(_FakeLocationService()),
          galleryImagePickerProvider.overrideWithValue(_FakeGalleryPicker()),
          steamPlatformAdapterProvider.overrideWithValue(
            SteamPlatformAdapter(
              edgeInvoker: (steamId) async => <String, dynamic>{
                'source': 'steam',
                'synced_count': 1,
                'games': <Map<String, dynamic>>[
                  <String, dynamic>{
                    'appid': 1245620,
                    'title': 'Elden Ring',
                    'hours_played': 310,
                  },
                ],
              },
            ),
          ),
        ],
      );
      addTearDown(container.dispose);

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: MaterialApp(
            theme: NexusTheme.dark(),
            home: const EditProfileScreen(),
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.enterText(
        find.byKey(const Key('edit_profile_bio_field')),
        'Nova bio Cyber-Velvet focada em co-op sem tilt!',
      );

      final locBtn = find.byKey(const Key('edit_profile_update_location_cta'));
      await tester.ensureVisible(locBtn);
      await tester.tap(locBtn);
      await tester.pumpAndSettle();
      expect(find.textContaining('fuzzing (>= 3 km)'), findsOneWidget);

      final steamField = find.byKey(const Key('edit_profile_steam_field'));
      await tester.ensureVisible(steamField);
      await tester.enterText(steamField, '76561198012345678');

      final syncBtn = find.byKey(const Key('edit_profile_sync_steam_cta'));
      await tester.ensureVisible(syncBtn);
      await tester.tap(syncBtn);
      await tester.pumpAndSettle();
      expect(find.textContaining('Steam sincronizada'), findsOneWidget);

      final saveBtn = find.byKey(const Key('edit_profile_save_cta'));
      await tester.ensureVisible(saveBtn);
      await tester.tap(saveBtn);
      await tester.pumpAndSettle();

      expect(
        container.read(myProfileProvider).bio,
        equals('Nova bio Cyber-Velvet focada em co-op sem tilt!'),
      );
      expect(
        container
            .read(myProfileProvider)
            .games
            .any((g) => g.title == 'Elden Ring'),
        isTrue,
      );
    },
  );

  testWidgets(
    'DiscoveryScreen filters bottom sheet filters deck by selected game',
    (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: <Override>[
            autoCheckUpdatesOnLaunchProvider.overrideWithValue(false),
          ],
          child: MaterialApp(
            theme: NexusTheme.dark(),
            home: const Scaffold(body: DiscoveryScreen()),
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('discovery_filters_button')));
      await tester.pumpAndSettle();
      expect(find.text('Filtros do Daily Loot Drop'), findsOneWidget);

      await tester.tap(find.widgetWithText(FilterChip, 'Stardew Valley'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('discovery_filters_apply_cta')));
      await tester.pumpAndSettle();

      expect(find.textContaining('Beatriz (BiaCozy)'), findsOneWidget);
    },
  );

  testWidgets(
    'LivenessCameraScreen falls back gracefully when no physical camera exists',
    (tester) async {
      VerificationProof? returnedProof;
      await tester.pumpWidget(
        MaterialApp(
          theme: NexusTheme.dark(),
          home: Builder(
            builder: (context) => Scaffold(
              body: Center(
                child: ElevatedButton(
                  onPressed: () async {
                    returnedProof = await Navigator.of(context)
                        .push<VerificationProof>(
                          MaterialPageRoute<VerificationProof>(
                            builder: (_) => LivenessCameraScreen(
                              camerasLoader: () async =>
                                  const <CameraDescription>[],
                            ),
                          ),
                        );
                  },
                  child: const Text('Open Liveness'),
                ),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('Open Liveness'));
      await tester.pumpAndSettle();

      expect(find.text('Modo Assistido (Sem Câmera Física)'), findsOneWidget);
      final fallbackBtn = find.byKey(const Key('liveness_fallback_verify_cta'));
      await tester.ensureVisible(fallbackBtn);
      await tester.tap(fallbackBtn);
      await tester.pumpAndSettle();

      expect(returnedProof, isNotNull);
      expect(returnedProof!.isVerified, isTrue);
    },
  );
}
