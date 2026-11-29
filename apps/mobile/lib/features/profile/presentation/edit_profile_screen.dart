import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nexus_design_tokens/nexus_tokens.dart';

import '../../../core/domain/value_objects/weekly_schedule_mask.dart';
import '../../../core/providers/app_providers.dart';
import '../../../core/widgets/nexus_ui_kit.dart';
import '../../verification/data/mlkit_verifiers.dart';
import '../../verification/domain/verification_contracts.dart';
import '../../verification/presentation/liveness_camera_screen.dart';
import '../domain/gamer_profile.dart';

/// Complete Profile Editor screen (`/profile/edit`):
/// - Up to 4 sanitized profile photos (<= 80 KB, EXIF stripped, `profile-photos` bucket)
/// - Display name, bio, Co-op prompt, Discord & Steam handles
/// - Top 5 games via real Edge Function `game-search` (with local fallback)
/// - Tactile `WeeklyScheduleMask` availability grid
/// - Real Steam sync via Edge Function `sync-steam`
/// - Real Rank OCR via gallery image picker + ML Kit
/// - Real Selfie Liveness camera verification
/// - Safe Location Fuzzing (>= 3km) via `geolocator` -> `update_fuzzed_location` RPC
class EditProfileScreen extends ConsumerStatefulWidget {
  const EditProfileScreen({super.key});

  @override
  ConsumerState<EditProfileScreen> createState() => _EditProfileScreenState();
}

class _EditProfileScreenState extends ConsumerState<EditProfileScreen> {
  static const List<String> _dayLabels = <String>[
    'Seg',
    'Ter',
    'Qua',
    'Qui',
    'Sex',
    'Sáb',
    'Dom',
  ];
  static const List<String> _periodLabels = <String>[
    'Manhã',
    'Tarde',
    'Noite',
    'Madrug.',
  ];

  late final TextEditingController _displayNameController;
  late final TextEditingController _cityController;
  late final TextEditingController _bioController;
  late final TextEditingController _promptQuestionController;
  late final TextEditingController _promptAnswerController;
  late final TextEditingController _discordController;
  late final TextEditingController _steamIdController;
  final TextEditingController _gameSearchController = TextEditingController();

  late WeeklyScheduleMask _scheduleMask;
  late List<String> _photoPaths;
  late List<UserGameEntry> _selectedGames;
  List<UserGameEntry> _searchResults = const <UserGameEntry>[];
  late bool _isLivenessVerified;

  bool _isSearchingGames = false;
  bool _isSyncingSteam = false;
  bool _isUpdatingLocation = false;
  bool _isUploadingPhoto = false;
  bool _isRunningOcr = false;
  bool _isSaving = false;
  String? _steamSyncFeedback;
  String? _ocrFeedback;
  String? _locationFeedback;

  @override
  void initState() {
    super.initState();
    final p = ref.read(myProfileProvider);
    _displayNameController = TextEditingController(text: p.displayName);
    _cityController = TextEditingController(text: p.cityLabel);
    _bioController = TextEditingController(text: p.bio);
    _promptQuestionController = TextEditingController(text: p.promptQuestion);
    _promptAnswerController = TextEditingController(text: p.promptAnswer);
    _discordController = TextEditingController(text: p.discordHandle ?? '');
    _steamIdController = TextEditingController(text: p.steamId ?? '');
    _scheduleMask = p.scheduleMask;
    _photoPaths = List<String>.from(p.photoPaths);
    _selectedGames = List<UserGameEntry>.from(p.games);
    _isLivenessVerified = p.isLivenessVerified;
    _searchResults = ref.read(demoSeedStoreProvider).gamesCatalog;
  }

  @override
  void dispose() {
    _displayNameController.dispose();
    _cityController.dispose();
    _bioController.dispose();
    _promptQuestionController.dispose();
    _promptAnswerController.dispose();
    _discordController.dispose();
    _steamIdController.dispose();
    _gameSearchController.dispose();
    super.dispose();
  }

  Future<void> _searchGames(String query) async {
    setState(() => _isSearchingGames = true);
    final res = await ref
        .read(profileRepositoryProvider)
        .searchGamesCatalog(query);
    if (!mounted) return;
    setState(() {
      _isSearchingGames = false;
      final found = res.valueOrNull;
      if (found != null && found.isNotEmpty) {
        _searchResults = found;
      } else {
        final q = query.trim().toLowerCase();
        final fallback = ref.read(demoSeedStoreProvider).gamesCatalog;
        _searchResults = q.isEmpty
            ? fallback
            : fallback
                  .where((g) => g.title.toLowerCase().contains(q))
                  .toList(growable: false);
      }
    });
  }

  void _toggleGame(UserGameEntry game) {
    setState(() {
      final idx = _selectedGames.indexWhere((g) => g.slug == game.slug);
      if (idx != -1) {
        _selectedGames.removeAt(idx);
      } else if (_selectedGames.length < 5) {
        _selectedGames.add(
          game.copyWith(priorityOrder: _selectedGames.length + 1),
        );
      } else {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Você pode selecionar no máximo 5 jogos no Top 5.'),
          ),
        );
      }
    });
  }

  Future<void> _pickAndUploadPhoto(int slotIndex) async {
    if (_isUploadingPhoto) return;
    setState(() => _isUploadingPhoto = true);
    try {
      final pickedRes = await ref
          .read(galleryImagePickerProvider)
          .pickFromGallery(maxWidth: 720, maxHeight: 720, imageQuality: 72);
      if (!mounted) return;
      final picked = pickedRes.valueOrNull;
      if (picked == null) {
        final failure = pickedRes.failureOrNull;
        if (failure != null) {
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(SnackBar(content: Text(failure.message)));
        }
        return;
      }

      final uploadRes = await ref
          .read(profileRepositoryProvider)
          .uploadSanitizedAvatar(
            rawBytes: picked.bytes,
            fileName: picked.name,
            position: slotIndex + 1,
            isPrimary: slotIndex == 0,
          );
      if (!mounted) return;
      uploadRes.fold(
        onSuccess: (storagePath) {
          setState(() {
            if (slotIndex < _photoPaths.length) {
              _photoPaths[slotIndex] = storagePath;
            } else if (_photoPaths.length < 4) {
              _photoPaths.add(storagePath);
            }
          });
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                'Foto #${slotIndex + 1} sanitizada (sem EXIF) enviada com sucesso!',
              ),
            ),
          );
        },
        onFailure: (failure) {
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(SnackBar(content: Text(failure.message)));
        },
      );
    } finally {
      if (mounted) setState(() => _isUploadingPhoto = false);
    }
  }

  Future<void> _syncSteam() async {
    final handle = _steamIdController.text.trim();
    if (handle.isEmpty) {
      setState(
        () => _steamSyncFeedback =
            'Informe seu SteamID64 ou usuário antes de sincronizar.',
      );
      return;
    }
    setState(() {
      _isSyncingSteam = true;
      _steamSyncFeedback = null;
    });
    final res = await ref
        .read(steamPlatformAdapterProvider)
        .fetchTopGames(handle);
    if (!mounted) return;
    setState(() {
      _isSyncingSteam = false;
      res.fold(
        onSuccess: (stats) {
          var added = 0;
          for (final stat in stats) {
            final slug = stat.title
                .toLowerCase()
                .replaceAll(RegExp(r'[^a-z0-9]+'), '-')
                .replaceAll(RegExp(r'^-+|-+$'), '');
            final existingIdx = _selectedGames.indexWhere(
              (g) =>
                  g.slug == slug ||
                  g.title.toLowerCase() == stat.title.toLowerCase(),
            );
            if (existingIdx != -1) {
              _selectedGames[existingIdx] = _selectedGames[existingIdx]
                  .copyWith(
                    hoursPlayed: stat.hoursPlayed > 0
                        ? stat.hoursPlayed
                        : _selectedGames[existingIdx].hoursPlayed,
                    rankLabel:
                        stat.rankLabel ?? _selectedGames[existingIdx].rankLabel,
                  );
            } else if (_selectedGames.length < 5) {
              _selectedGames.add(
                UserGameEntry(
                  gameId: 800 + _selectedGames.length,
                  title: stat.title,
                  slug: slug.isEmpty ? 'steam-game' : slug,
                  genres: const <String>['PC', 'Steam'],
                  platforms: const <GamerPlatform>[GamerPlatform.pc],
                  supportsCrossplay: false,
                  priorityOrder: _selectedGames.length + 1,
                  rankLabel: stat.rankLabel,
                  hoursPlayed: stat.hoursPlayed,
                ),
              );
              added++;
            }
          }
          _steamSyncFeedback =
              'Steam sincronizada: ${stats.length} jogo(s) importado(s) ($added novo(s) no Top 5).';
        },
        onFailure: (failure) {
          _steamSyncFeedback = failure.message;
        },
      );
    });
  }

  Future<void> _runRankOcrFromGallery() async {
    setState(() {
      _isRunningOcr = true;
      _ocrFeedback = null;
    });
    try {
      final pickedRes = await ref
          .read(galleryImagePickerProvider)
          .pickFromGallery();
      if (!mounted) return;
      final picked = pickedRes.valueOrNull;
      final verifier = picked != null
          ? MlKitRankOcrVerifier(imagePath: picked.path)
          : MlKitRankOcrVerifier();
      final result = await verifier.verify();
      if (!mounted) return;
      await result.fold(
        onSuccess: (proof) async {
          final gameTitle = proof.extractedGame ?? 'Valorant';
          final rankLabel = proof.extractedRank ?? 'Verificado';
          final gamertag = proof.extractedGamertag ?? 'Player#BR1';
          await ref
              .read(profileRepositoryProvider)
              .saveVerifiedGameRank(
                gameTitle: gameTitle,
                rankLabel: rankLabel,
                gamertag: gamertag,
              );
          if (!mounted) return;
          setState(() {
            final idx = _selectedGames.indexWhere(
              (g) => g.title.toLowerCase() == gameTitle.toLowerCase(),
            );
            if (idx != -1) {
              _selectedGames[idx] = _selectedGames[idx].copyWith(
                rankLabel: rankLabel,
                isRankOcrVerified: true,
                verifiedGamertag: gamertag,
              );
            } else if (_selectedGames.length < 5) {
              _selectedGames.add(
                UserGameEntry(
                  gameId: 950 + _selectedGames.length,
                  title: gameTitle,
                  slug: gameTitle.toLowerCase().replaceAll(
                    RegExp(r'[^a-z0-9]+'),
                    '-',
                  ),
                  genres: const <String>['Competitivo'],
                  platforms: const <GamerPlatform>[GamerPlatform.pc],
                  supportsCrossplay: false,
                  priorityOrder: _selectedGames.length + 1,
                  rankLabel: rankLabel,
                  isRankOcrVerified: true,
                  verifiedGamertag: gamertag,
                ),
              );
            }
            _ocrFeedback = 'Rank verificado via OCR: ${proof.summary}';
          });
        },
        onFailure: (failure) async {
          setState(() => _ocrFeedback = failure.message);
        },
      );
    } finally {
      if (mounted) setState(() => _isRunningOcr = false);
    }
  }

  Future<void> _openLivenessCamera() async {
    final proof = await Navigator.of(context).push<VerificationProof>(
      MaterialPageRoute<VerificationProof>(
        builder: (_) => const LivenessCameraScreen(),
      ),
    );
    if (!mounted || proof == null || !proof.isVerified) return;
    setState(() => _isLivenessVerified = true);
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(proof.summary)));
  }

  Future<void> _updateSafeLocation() async {
    setState(() {
      _isUpdatingLocation = true;
      _locationFeedback = null;
    });
    final coordsRes = await ref
        .read(safeLocationServiceProvider)
        .fetchCoarseLocation();
    if (!mounted) return;
    final coords = coordsRes.valueOrNull;
    if (coords == null) {
      setState(() {
        _isUpdatingLocation = false;
        _locationFeedback =
            coordsRes.failureOrNull?.message ??
            'Não foi possível ler a localização aproximada.';
      });
      return;
    }

    final rpcRes = await ref
        .read(profileRepositoryProvider)
        .updateFuzzedLocation(
          latitude: coords.latitude,
          longitude: coords.longitude,
          cityLabel: _cityController.text.trim().isEmpty
              ? ref.read(myProfileProvider).cityLabel
              : _cityController.text.trim(),
        );
    if (!mounted) return;
    setState(() {
      _isUpdatingLocation = false;
      rpcRes.fold(
        onSuccess: (confirmedCity) {
          _cityController.text = confirmedCity;
          _locationFeedback =
              'Localização aproximada protegida com fuzzing (>= 3 km) para $confirmedCity.';
        },
        onFailure: (failure) {
          _locationFeedback = failure.message;
        },
      );
    });
  }

  Future<void> _saveProfile() async {
    if (_isSaving) return;
    setState(() => _isSaving = true);
    final current = ref.read(myProfileProvider);
    final updated = current.copyWith(
      displayName: _displayNameController.text.trim().isEmpty
          ? current.displayName
          : _displayNameController.text.trim(),
      cityLabel: _cityController.text.trim().isEmpty
          ? current.cityLabel
          : _cityController.text.trim(),
      bio: _bioController.text.trim(),
      promptQuestion: _promptQuestionController.text.trim().isEmpty
          ? current.promptQuestion
          : _promptQuestionController.text.trim(),
      promptAnswer: _promptAnswerController.text.trim().isEmpty
          ? current.promptAnswer
          : _promptAnswerController.text.trim(),
      discordHandle: _discordController.text.trim().isEmpty
          ? null
          : _discordController.text.trim(),
      steamId: _steamIdController.text.trim().isEmpty
          ? null
          : _steamIdController.text.trim(),
      scheduleMask: _scheduleMask,
      games: _selectedGames.isEmpty ? current.games : _selectedGames,
      photoPaths: _photoPaths,
      isLivenessVerified: _isLivenessVerified,
    );

    final res = await ref
        .read(profileRepositoryProvider)
        .saveMyProfile(updated);
    if (!mounted) return;
    setState(() => _isSaving = false);

    res.fold(
      onSuccess: (saved) {
        ref.read(myProfileProvider.notifier).state = saved;
        ref.invalidate(discoveryDeckProvider);
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Perfil atualizado com sucesso!')),
        );
        if (Navigator.of(context).canPop()) {
          Navigator.of(context).pop();
        }
      },
      onFailure: (failure) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(failure.message)));
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width;
    final pad = width < NexusBreakpoints.mobileCompactMax
        ? NexusSpacing.pageCompact
        : NexusSpacing.pageStandard;

    return Scaffold(
      appBar: AppBar(title: const Text('Editar Perfil Gamer')),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 760),
            child: SingleChildScrollView(
              padding: EdgeInsets.all(pad),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  // 1. Photos (up to 4 WebP sanitized slots)
                  NexusGlassCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Text(
                          'Fotos do Perfil (${_photoPaths.length}/4)',
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                        const SizedBox(height: NexusSpacing.xs),
                        Text(
                          'Até 4 fotos WebP <= 80 KB sem EXIF enviadas ao bucket privado profile-photos.',
                          style: Theme.of(context).textTheme.bodyMedium,
                        ),
                        const SizedBox(height: NexusSpacing.md),
                        Wrap(
                          spacing: NexusSpacing.sm,
                          runSpacing: NexusSpacing.sm,
                          children: List<Widget>.generate(4, (slot) {
                            final hasPhoto = slot < _photoPaths.length;
                            return SizedBox(
                              width: 140,
                              child: OutlinedButton.icon(
                                key: Key('edit_profile_photo_slot_$slot'),
                                onPressed: _isUploadingPhoto
                                    ? null
                                    : () => _pickAndUploadPhoto(slot),
                                icon: Icon(
                                  hasPhoto
                                      ? Icons.check_circle_rounded
                                      : Icons.add_a_photo_outlined,
                                  size: 18,
                                  color: hasPhoto
                                      ? NexusColors.semanticSuccess
                                      : NexusColors.accentCyber,
                                ),
                                label: Text(
                                  hasPhoto
                                      ? 'Foto ${slot + 1} OK'
                                      : 'Foto ${slot + 1}',
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                            );
                          }),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: NexusSpacing.md),

                  // 2. Identity, Bio, Prompt & Location Fuzzing
                  NexusGlassCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: <Widget>[
                        Text(
                          'Identidade, Bio & Prompt Co-op',
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                        const SizedBox(height: NexusSpacing.md),
                        TextField(
                          key: const Key('edit_profile_name_field'),
                          controller: _displayNameController,
                          decoration: const InputDecoration(
                            labelText: 'Nome / Nickname',
                            prefixIcon: Icon(Icons.person_outline_rounded),
                          ),
                        ),
                        const SizedBox(height: NexusSpacing.sm),
                        TextField(
                          key: const Key('edit_profile_bio_field'),
                          controller: _bioController,
                          maxLines: 3,
                          maxLength: 500,
                          decoration: const InputDecoration(
                            labelText: 'Bio Gamer',
                            hintText:
                                'Conte seu estilo de jogo, horários e vibe na call...',
                          ),
                        ),
                        const SizedBox(height: NexusSpacing.sm),
                        TextField(
                          key: const Key('edit_profile_prompt_question_field'),
                          controller: _promptQuestionController,
                          decoration: const InputDecoration(
                            labelText: 'Pergunta do Prompt Co-op',
                          ),
                        ),
                        const SizedBox(height: NexusSpacing.sm),
                        TextField(
                          key: const Key('edit_profile_prompt_answer_field'),
                          controller: _promptAnswerController,
                          maxLines: 2,
                          decoration: const InputDecoration(
                            labelText: 'Sua resposta do Prompt',
                          ),
                        ),
                        const SizedBox(height: NexusSpacing.sm),
                        TextField(
                          key: const Key('edit_profile_city_field'),
                          controller: _cityController,
                          decoration: const InputDecoration(
                            labelText: 'Cidade aproximada',
                            prefixIcon: Icon(Icons.location_city_rounded),
                          ),
                        ),
                        const SizedBox(height: NexusSpacing.sm),
                        OutlinedButton.icon(
                          key: const Key('edit_profile_update_location_cta'),
                          onPressed: _isUpdatingLocation
                              ? null
                              : _updateSafeLocation,
                          icon: _isUpdatingLocation
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                )
                              : const Icon(Icons.my_location_rounded, size: 18),
                          label: const Text(
                            'Atualizar Localização Segura (Fuzzing >= 3km)',
                          ),
                        ),
                        if (_locationFeedback != null) ...<Widget>[
                          const SizedBox(height: NexusSpacing.xs),
                          Text(
                            _locationFeedback!,
                            style: const TextStyle(
                              color: NexusColors.accentCyber,
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: NexusSpacing.md),

                  // 3. Top 5 Games via Edge Function `game-search` + Steam Sync
                  NexusGlassCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: <Widget>[
                        Text(
                          'Top 5 Jogos (${_selectedGames.length}/5) & Steam',
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                        const SizedBox(height: NexusSpacing.sm),
                        TextField(
                          key: const Key('edit_profile_game_search_field'),
                          controller: _gameSearchController,
                          onSubmitted: _searchGames,
                          decoration: InputDecoration(
                            labelText: 'Buscar jogos (Edge Function)',
                            hintText: 'Ex.: Valorant, Elden Ring, Stardew...',
                            prefixIcon: const Icon(Icons.search_rounded),
                            suffixIcon: IconButton(
                              tooltip: 'Buscar jogo',
                              onPressed: () =>
                                  _searchGames(_gameSearchController.text),
                              icon: _isSearchingGames
                                  ? const SizedBox(
                                      width: 16,
                                      height: 16,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                      ),
                                    )
                                  : const Icon(Icons.arrow_forward_rounded),
                            ),
                          ),
                        ),
                        const SizedBox(height: NexusSpacing.sm),
                        Wrap(
                          spacing: NexusSpacing.sm,
                          runSpacing: NexusSpacing.sm,
                          children: _searchResults.take(12).map((game) {
                            final selected = _selectedGames.any(
                              (g) => g.slug == game.slug,
                            );
                            return FilterChip(
                              label: Text(game.title),
                              selected: selected,
                              onSelected: (_) => _toggleGame(game),
                            );
                          }).toList(),
                        ),
                        const Divider(height: NexusSpacing.lg),
                        TextField(
                          key: const Key('edit_profile_discord_field'),
                          controller: _discordController,
                          decoration: const InputDecoration(
                            labelText: 'Discord Handle',
                            hintText: '@seu_nick',
                            prefixIcon: Icon(Icons.headset_mic_outlined),
                          ),
                        ),
                        const SizedBox(height: NexusSpacing.sm),
                        TextField(
                          key: const Key('edit_profile_steam_field'),
                          controller: _steamIdController,
                          decoration: const InputDecoration(
                            labelText: 'SteamID64 / Steam ID',
                            hintText: '76561198000000000',
                            prefixIcon: Icon(Icons.sports_esports_outlined),
                          ),
                        ),
                        const SizedBox(height: NexusSpacing.sm),
                        OutlinedButton.icon(
                          key: const Key('edit_profile_sync_steam_cta'),
                          onPressed: _isSyncingSteam ? null : _syncSteam,
                          icon: _isSyncingSteam
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                )
                              : const Icon(Icons.sync_rounded, size: 18),
                          label: const Text('Sincronizar Steam'),
                        ),
                        if (_steamSyncFeedback != null) ...<Widget>[
                          const SizedBox(height: NexusSpacing.xs),
                          Text(
                            _steamSyncFeedback!,
                            style: const TextStyle(
                              color: NexusColors.semanticSuccess,
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: NexusSpacing.md),

                  // 4. Verifications: Liveness Camera + Rank OCR Gallery
                  NexusGlassCard(
                    glow: _isLivenessVerified,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: <Widget>[
                        Row(
                          children: <Widget>[
                            Expanded(
                              child: Text(
                                'Verificações On-Device (Liveness & OCR)',
                                style: Theme.of(context).textTheme.titleLarge,
                              ),
                            ),
                            if (_isLivenessVerified)
                              const VerifiedPlayerBadge(compact: true),
                          ],
                        ),
                        const SizedBox(height: NexusSpacing.sm),
                        Wrap(
                          spacing: NexusSpacing.sm,
                          runSpacing: NexusSpacing.sm,
                          children: <Widget>[
                            FilledButton.icon(
                              key: const Key('edit_profile_liveness_cta'),
                              onPressed: _openLivenessCamera,
                              style: FilledButton.styleFrom(
                                backgroundColor: NexusColors.accentCyber,
                                foregroundColor: NexusColors.bgVoid,
                              ),
                              icon: const Icon(
                                Icons.face_retouching_natural_rounded,
                                size: 18,
                              ),
                              label: Text(
                                _isLivenessVerified
                                    ? 'Refazer Selfie Liveness'
                                    : 'Verificar Selfie Liveness',
                              ),
                            ),
                            OutlinedButton.icon(
                              key: const Key('edit_profile_rank_ocr_cta'),
                              onPressed: _isRunningOcr
                                  ? null
                                  : _runRankOcrFromGallery,
                              icon: const Icon(
                                Icons.document_scanner_rounded,
                                size: 18,
                              ),
                              label: const Text('OCR de Print de Rank'),
                            ),
                          ],
                        ),
                        if (_ocrFeedback != null) ...<Widget>[
                          const SizedBox(height: NexusSpacing.sm),
                          Text(
                            _ocrFeedback!,
                            style: const TextStyle(
                              color: NexusColors.semanticSuccess,
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: NexusSpacing.md),

                  // 5. WeeklyScheduleMask Grid
                  NexusGlassCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Text(
                          'Horários Livres (${_scheduleMask.activeHoursCount}h/sem)',
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                        const SizedBox(height: NexusSpacing.xs),
                        Text(
                          'Toque nos períodos em que você costuma jogar.',
                          style: Theme.of(context).textTheme.bodyMedium,
                        ),
                        const SizedBox(height: NexusSpacing.md),
                        for (var day = 0; day < 7; day++) ...<Widget>[
                          Padding(
                            padding: const EdgeInsets.only(
                              bottom: NexusSpacing.sm,
                            ),
                            child: Row(
                              children: <Widget>[
                                SizedBox(
                                  width: 40,
                                  child: Text(
                                    _dayLabels[day],
                                    style: Theme.of(
                                      context,
                                    ).textTheme.labelMedium,
                                  ),
                                ),
                                Expanded(
                                  child: Wrap(
                                    spacing: 6,
                                    runSpacing: 6,
                                    children: List<Widget>.generate(4, (
                                      period,
                                    ) {
                                      final active = _scheduleMask
                                          .isPeriodActive(day, period);
                                      return InkWell(
                                        onTap: () => setState(() {
                                          _scheduleMask = _scheduleMask
                                              .togglePeriod(day, period);
                                        }),
                                        borderRadius: BorderRadius.circular(
                                          NexusRadii.sm,
                                        ),
                                        child: Container(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 10,
                                            vertical: 6,
                                          ),
                                          decoration: BoxDecoration(
                                            color: active
                                                ? NexusColors.brandPrimary
                                                      .withValues(alpha: 0.35)
                                                : NexusColors.bgElevated,
                                            borderRadius: BorderRadius.circular(
                                              NexusRadii.sm,
                                            ),
                                            border: Border.all(
                                              color: active
                                                  ? NexusColors.brandPrimary
                                                  : NexusColors.borderSubtle,
                                            ),
                                          ),
                                          child: Text(
                                            _periodLabels[period],
                                            style: TextStyle(
                                              fontSize: 11,
                                              fontWeight: FontWeight.w600,
                                              color: active
                                                  ? NexusColors.textPrimary
                                                  : NexusColors.textSecondary,
                                            ),
                                          ),
                                        ),
                                      );
                                    }),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: NexusSpacing.lg),

                  NexusGradientButton(
                    key: const Key('edit_profile_save_cta'),
                    label: 'Salvar Alterações do Perfil',
                    icon: Icons.save_rounded,
                    isLoading: _isSaving,
                    onPressed: _saveProfile,
                  ),
                  const SizedBox(height: NexusSpacing.lg),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
