import 'dart:convert';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:nexus_design_tokens/nexus_tokens.dart';

import '../../../core/crypto/e2ee_vault_backup_cipher.dart';
import '../../../core/providers/app_providers.dart';
import '../../../core/theme/nexus_theme.dart';
import '../../../core/updater/app_update_controller.dart';
import '../../../core/widgets/nexus_ui_kit.dart';
import '../../../core/widgets/nexus_update_widgets.dart';
import '../domain/gamer_profile.dart';

/// Screen 7 — Perfil & Gamer DNA Shareable Card (`9:16` via `RepaintBoundary` + `share_plus`)
/// + Cofre E2EE Multi-Dispositivo (PBKDF2 310k + AES-256-GCM)
/// + Central LGPD (exportar JSON / excluir conta)
/// + GitHubReleaseUpdater (`WagnerxOliveira/nexus-duo/releases/latest` com SHA-256).
class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key});

  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  final GlobalKey _shareCardKey = GlobalKey();
  bool _exportingCard = false;
  bool _hasCloudVaultBackup = false;

  @override
  void initState() {
    super.initState();
    _refreshVaultStatus();
  }

  Future<void> _refreshVaultStatus() async {
    final res = await ref
        .read(profileRepositoryProvider)
        .restoreEncryptedKeyBackup();
    if (!mounted) return;
    final payload = res.valueOrNull;
    if (payload != null) {
      setState(() => _hasCloudVaultBackup = true);
    }
  }

  Future<void> _exportShareableCard() async {
    setState(() => _exportingCard = true);
    try {
      final profile = ref.read(myProfileProvider);
      final shareService = ref.read(shareCardServiceProvider);
      final boundary =
          _shareCardKey.currentContext?.findRenderObject()
              as RenderRepaintBoundary?;
      if (boundary != null) {
        final image = await boundary.toImage(pixelRatio: 2.0);
        final byteData = await image.toByteData(format: ui.ImageByteFormat.png);
        if (!mounted) return;
        final pngBytes = byteData?.buffer.asUint8List();
        if (pngBytes != null && pngBytes.isNotEmpty) {
          final kb = (pngBytes.length / 1024).toStringAsFixed(1);
          final shareRes = await shareService.sharePngCard(
            pngBytes: pngBytes,
            fileName: 'nexus_duo_${profile.username}_9x16.png',
            shareText:
                'Meu Gamer DNA no NEXUS DUO (${profile.gamerDna.archetypeTitle}) — vem jogar comigo: https://nexusduo.app/u/${profile.username}',
          );
          if (!mounted) return;
          shareRes.fold(
            onSuccess: (_) {
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(
                  content: Text(
                    'Gamer DNA Card 9:16 ($kb KB PNG) pronto para compartilhar!',
                  ),
                ),
              );
            },
            onFailure: (_) {
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(
                  content: Text(
                    'Gamer DNA Card 9:16 renderizado ($kb KB PNG) pronto para Stories!',
                  ),
                ),
              );
            },
          );
        }
      }
    } finally {
      if (mounted) setState(() => _exportingCard = false);
    }
  }

  Future<void> _openE2eeVaultModal() async {
    final profile = ref.read(myProfileProvider);
    final vaultCipher = ref.read(vaultBackupCipherProvider);
    final keyVault = ref.read(secureKeyVaultProvider);
    final profileRepo = ref.read(profileRepositoryProvider);

    final passController = TextEditingController();
    final confirmController = TextEditingController();
    var isRestoreMode = false;
    var isBusy = false;
    String? feedback;
    var isError = false;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: NexusColors.bgSurface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(
          top: Radius.circular(NexusRadii.xl),
        ),
      ),
      builder: (sheetCtx) {
        return StatefulBuilder(
          builder: (ctx, setModalState) {
            Future<void> submitVaultAction() async {
              final passphrase = passController.text;
              if (passphrase.length <
                  Pbkdf2AesGcmVaultCipher.minPassphraseLength) {
                setModalState(() {
                  isError = true;
                  feedback =
                      'A Frase-Cofre deve conter pelo menos ${Pbkdf2AesGcmVaultCipher.minPassphraseLength} caracteres.';
                });
                return;
              }
              if (!isRestoreMode && passphrase != confirmController.text) {
                setModalState(() {
                  isError = true;
                  feedback = 'As duas Frases-Cofre digitadas não conferem.';
                });
                return;
              }

              setModalState(() {
                isBusy = true;
                feedback = null;
                isError = false;
              });

              try {
                if (!isRestoreMode) {
                  final backup = await vaultCipher.sealVault(
                    keyVault: keyVault,
                    userId: profile.id,
                    passphrase: passphrase,
                  );
                  final saveRes = await profileRepo.saveEncryptedKeyBackup(
                    backup,
                  );
                  if (!ctx.mounted) return;
                  saveRes.fold(
                    onSuccess: (_) {
                      if (mounted) {
                        setState(() => _hasCloudVaultBackup = true);
                      }
                      setModalState(() {
                        isBusy = false;
                        isError = false;
                        feedback =
                            'Cofre E2EE cifrado (PBKDF2 310k + AES-256-GCM) salvo! Agora você pode desbloquear o chat no 2º Monitor Web.';
                      });
                    },
                    onFailure: (failure) {
                      setModalState(() {
                        isBusy = false;
                        isError = true;
                        feedback = failure.message;
                      });
                    },
                  );
                } else {
                  final fetchRes = await profileRepo
                      .restoreEncryptedKeyBackup();
                  if (!ctx.mounted) return;
                  final backup = fetchRes.valueOrNull;
                  if (fetchRes.isFailure) {
                    setModalState(() {
                      isBusy = false;
                      isError = true;
                      feedback =
                          fetchRes.failureOrNull?.message ??
                          'Erro ao buscar backup do cofre.';
                    });
                    return;
                  }
                  if (backup == null) {
                    setModalState(() {
                      isBusy = false;
                      isError = true;
                      feedback =
                          'Nenhum backup encontrado na nuvem ainda. Crie um backup primeiro.';
                    });
                    return;
                  }
                  final restoredPubKey = await vaultCipher.unsealToVault(
                    keyVault: keyVault,
                    userId: profile.id,
                    passphrase: passphrase,
                    backup: backup,
                  );
                  if (!ctx.mounted) return;
                  ref.read(myProfileProvider.notifier).state = profile.copyWith(
                    e2eePublicKeyB64: restoredPubKey,
                  );
                  if (mounted) {
                    setState(() => _hasCloudVaultBackup = true);
                  }
                  setModalState(() {
                    isBusy = false;
                    isError = false;
                    feedback =
                        'Chave privada X25519 restaurada com sucesso neste dispositivo!';
                  });
                }
              } catch (error) {
                if (!ctx.mounted) return;
                setModalState(() {
                  isBusy = false;
                  isError = true;
                  feedback = error.toString();
                });
              }
            }

            return Padding(
              padding: EdgeInsets.fromLTRB(
                NexusSpacing.lg,
                NexusSpacing.lg,
                NexusSpacing.lg,
                MediaQuery.viewInsetsOf(ctx).bottom + NexusSpacing.lg,
              ),
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: <Widget>[
                    Row(
                      children: <Widget>[
                        const Icon(
                          Icons.enhanced_encryption_rounded,
                          color: NexusColors.accentCyber,
                        ),
                        const SizedBox(width: NexusSpacing.sm),
                        Expanded(
                          child: Text(
                            'Cofre E2EE Multi-Dispositivo',
                            style: Theme.of(ctx).textTheme.titleLarge,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: NexusSpacing.xs),
                    Text(
                      'Zero-Knowledge: sua chave privada X25519 é cifrada no aparelho com PBKDF2-HMAC-SHA256 (310.000 iterações) + AES-256-GCM antes de ir para a nuvem.',
                      style: Theme.of(ctx).textTheme.bodyMedium,
                    ),
                    const SizedBox(height: NexusSpacing.md),
                    Wrap(
                      spacing: NexusSpacing.sm,
                      runSpacing: NexusSpacing.sm,
                      children: <Widget>[
                        ChoiceChip(
                          key: const Key('vault_mode_create_tab'),
                          label: const Text('Criar / Atualizar Backup'),
                          selected: !isRestoreMode,
                          onSelected: (_) => setModalState(() {
                            isRestoreMode = false;
                            feedback = null;
                          }),
                        ),
                        ChoiceChip(
                          key: const Key('vault_mode_restore_tab'),
                          label: const Text('Restaurar Backup'),
                          selected: isRestoreMode,
                          onSelected: (_) => setModalState(() {
                            isRestoreMode = true;
                            feedback = null;
                          }),
                        ),
                      ],
                    ),
                    const SizedBox(height: NexusSpacing.md),
                    TextField(
                      key: const Key('vault_passphrase_field'),
                      controller: passController,
                      obscureText: true,
                      decoration: const InputDecoration(
                        labelText: 'Frase-Cofre (mínimo 6 caracteres)',
                        prefixIcon: Icon(Icons.key_rounded),
                      ),
                    ),
                    if (!isRestoreMode) ...<Widget>[
                      const SizedBox(height: NexusSpacing.sm),
                      TextField(
                        key: const Key('vault_confirm_passphrase_field'),
                        controller: confirmController,
                        obscureText: true,
                        decoration: const InputDecoration(
                          labelText: 'Confirmar Frase-Cofre',
                          prefixIcon: Icon(Icons.lock_outline_rounded),
                        ),
                      ),
                    ],
                    if (feedback != null) ...<Widget>[
                      const SizedBox(height: NexusSpacing.sm),
                      Text(
                        feedback!,
                        key: const Key('vault_feedback_text'),
                        style: TextStyle(
                          color: isError
                              ? NexusColors.semanticDanger
                              : NexusColors.semanticSuccess,
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                    const SizedBox(height: NexusSpacing.md),
                    NexusGradientButton(
                      key: Key(
                        isRestoreMode
                            ? 'vault_restore_backup_cta'
                            : 'vault_save_backup_cta',
                      ),
                      label: isRestoreMode
                          ? 'Desbloquear e Restaurar Chave'
                          : 'Cifrar e Salvar Cofre na Nuvem',
                      icon: isRestoreMode
                          ? Icons.lock_open_rounded
                          : Icons.cloud_upload_rounded,
                      isLoading: isBusy,
                      onPressed: submitVaultAction,
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );

    passController.dispose();
    confirmController.dispose();
  }

  Future<void> _exportLgpdJson() async {
    final res = await ref.read(profileRepositoryProvider).exportLgpdJson();
    if (!mounted) return;
    res.fold(
      onSuccess: (jsonMap) {
        const encoder = JsonEncoder.withIndent('  ');
        final formatted = encoder.convert(jsonMap);
        showDialog<void>(
          context: context,
          builder: (ctx) => AlertDialog(
            backgroundColor: NexusColors.bgSurface,
            title: const Text('Portabilidade LGPD (JSON)'),
            content: SingleChildScrollView(
              child: SelectableText(
                formatted,
                style: NexusTheme.monoStat(
                  fontSize: 11,
                  color: NexusColors.textSecondary,
                  fontWeight: FontWeight.w400,
                ),
              ),
            ),
            actions: <Widget>[
              TextButton(
                onPressed: () => Navigator.of(ctx).pop(),
                child: const Text('Fechar'),
              ),
            ],
          ),
        );
      },
      onFailure: (failure) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(failure.message)));
      },
    );
  }

  Future<void> _confirmDeleteAccount() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: NexusColors.bgSurface,
        title: const Text('Excluir conta permanentemente?'),
        content: const Text(
          'Esta ação aplica exclusão LGPD completa (`ON DELETE CASCADE`), revoga sessões e remove suas chaves locais.',
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancelar'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: NexusColors.semanticDanger,
            ),
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Excluir Conta'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    await ref.read(profileRepositoryProvider).deleteMyAccount();
    ref.read(authSessionProvider.notifier).state = null;
    if (mounted) context.go('/login');
  }

  @override
  Widget build(BuildContext context) {
    final profile = ref.watch(myProfileProvider);
    final updateState = ref.watch(appUpdateControllerProvider);
    final updateController = ref.read(appUpdateControllerProvider.notifier);
    final width = MediaQuery.sizeOf(context).width;
    final pad = width < NexusBreakpoints.mobileCompactMax
        ? NexusSpacing.pageCompact
        : NexusSpacing.pageStandard;

    return SafeArea(
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 760),
          child: SingleChildScrollView(
            padding: EdgeInsets.all(pad),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Expanded(
                      child: Text(
                        'Meu Perfil & Gamer DNA',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.headlineMedium,
                      ),
                    ),
                    TextButton.icon(
                      key: const Key('profile_edit_cta'),
                      onPressed: () => context.push('/profile/edit'),
                      icon: const Icon(Icons.edit_outlined, size: 18),
                      label: const Text('Editar'),
                    ),
                  ],
                ),
                const SizedBox(height: NexusSpacing.md),

                // 9:16 Shareable Holographic Gamer DNA Card inside RepaintBoundary
                Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 340),
                    child: RepaintBoundary(
                      key: _shareCardKey,
                      child: AspectRatio(
                        aspectRatio: 9 / 14,
                        child: _GamerDnaShareCard(profile: profile),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: NexusSpacing.md),
                NexusGradientButton(
                  key: const Key('profile_export_share_card_cta'),
                  label: 'Exportar Gamer DNA Card (9:16)',
                  icon: Icons.share_rounded,
                  isLoading: _exportingCard,
                  onPressed: _exportShareableCard,
                ),
                const SizedBox(height: NexusSpacing.lg),

                // Multi-Device E2EE Vault Card
                NexusGlassCard(
                  glow: _hasCloudVaultBackup,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Row(
                        children: <Widget>[
                          const Icon(
                            Icons.enhanced_encryption_rounded,
                            color: NexusColors.accentCyber,
                          ),
                          const SizedBox(width: NexusSpacing.sm),
                          Expanded(
                            child: Text(
                              'Cofre E2EE — Sincronizar com 2º Monitor Web',
                              style: Theme.of(context).textTheme.titleLarge,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: NexusSpacing.xs),
                      Text(
                        _hasCloudVaultBackup
                            ? 'Backup cifrado ativo (PBKDF2 310k + AES-256-GCM). Use sua Frase-Cofre no Web App para ler suas mensagens E2EE.'
                            : 'Proteja sua chave privada X25519 com uma Frase-Cofre (6+ caracteres) para decifrar o chat no 2º Monitor Web.',
                        style: Theme.of(context).textTheme.bodyMedium,
                      ),
                      const SizedBox(height: NexusSpacing.md),
                      OutlinedButton.icon(
                        key: const Key('profile_open_e2ee_vault_cta'),
                        onPressed: _openE2eeVaultModal,
                        icon: const Icon(Icons.key_rounded, size: 18),
                        label: Text(
                          _hasCloudVaultBackup
                              ? 'Gerenciar / Restaurar Cofre E2EE'
                              : 'Ativar Cofre E2EE Multi-Dispositivo',
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: NexusSpacing.md),

                // Safety & Privacy LGPD Center
                NexusGlassCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(
                        'Central de Privacidade & LGPD',
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                      const SizedBox(height: NexusSpacing.sm),
                      SwitchListTile.adaptive(
                        contentPadding: EdgeInsets.zero,
                        value: profile.onlyVerifiedFilter,
                        onChanged: (value) {
                          ref.read(myProfileProvider.notifier).state = profile
                              .copyWith(onlyVerifiedFilter: value);
                          ref.invalidate(discoveryDeckProvider);
                        },
                        title: const Text('Mostrar apenas perfis verificados'),
                        subtitle: const Text('Filtro anti-catfish (Liveness)'),
                      ),
                      SwitchListTile.adaptive(
                        contentPadding: EdgeInsets.zero,
                        value: profile.receiverFirstMode,
                        onChanged: (value) {
                          ref.read(myProfileProvider.notifier).state = profile
                              .copyWith(receiverFirstMode: value);
                        },
                        title: const Text('Modo "Elas/Eles Primeiro"'),
                        subtitle: const Text(
                          'Exige resposta ao Co-op Icebreaker antes de mídia',
                        ),
                      ),
                      const Divider(),
                      Wrap(
                        spacing: NexusSpacing.sm,
                        runSpacing: NexusSpacing.sm,
                        children: <Widget>[
                          OutlinedButton.icon(
                            onPressed: _exportLgpdJson,
                            icon: const Icon(Icons.download_rounded, size: 18),
                            label: const Text('Exportar Dados (JSON)'),
                          ),
                          OutlinedButton.icon(
                            onPressed: _confirmDeleteAccount,
                            style: OutlinedButton.styleFrom(
                              foregroundColor: NexusColors.semanticDanger,
                              side: const BorderSide(
                                color: NexusColors.semanticDanger,
                              ),
                            ),
                            icon: const Icon(
                              Icons.delete_forever_rounded,
                              size: 18,
                            ),
                            label: const Text('Excluir Conta (LGPD)'),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: NexusSpacing.md),

                // Versão & Atualizações (APK Assinado + SHA-256)
                NexusGlassCard(
                  glow: updateState.hasUpdate,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Row(
                        children: <Widget>[
                          const Icon(
                            Icons.system_update_rounded,
                            color: NexusColors.accentCyber,
                          ),
                          const SizedBox(width: NexusSpacing.sm),
                          Expanded(
                            child: Text(
                              'Versão & Atualizações',
                              style: Theme.of(context).textTheme.titleLarge,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: NexusSpacing.xs),
                      Text(
                        'Versão instalada: v${updateState.currentVersion} (build ${updateState.currentVersionCode}) • Canal oficial com APK assinado e verificação SHA-256.',
                        style: Theme.of(context).textTheme.bodyMedium,
                      ),
                      const SizedBox(height: NexusSpacing.md),
                      Wrap(
                        spacing: NexusSpacing.sm,
                        runSpacing: NexusSpacing.sm,
                        children: <Widget>[
                          OutlinedButton.icon(
                            key: const Key('profile_check_updates_cta'),
                            onPressed: updateState.isBusy
                                ? null
                                : () => updateController.checkForUpdates(
                                    force: true,
                                  ),
                            icon: updateState.status == AppUpdateStatus.checking
                                ? const SizedBox(
                                    width: 16,
                                    height: 16,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                    ),
                                  )
                                : const Icon(Icons.refresh_rounded),
                            label: const Text('Verificar agora'),
                          ),
                          NexusGradientButton(
                            key: const Key('profile_open_updater_cta'),
                            label: updateState.hasUpdate
                                ? 'Atualizar v${updateState.info!.latestVersion}'
                                : 'Abrir Central',
                            icon: Icons.rocket_launch_rounded,
                            onPressed: () =>
                                showNexusUpdateCenterSheet(context),
                          ),
                        ],
                      ),
                      if (updateState.statusMessage != null) ...<Widget>[
                        const SizedBox(height: NexusSpacing.sm),
                        Text(
                          updateState.statusMessage!,
                          style: TextStyle(
                            color: updateState.hasUpdate
                                ? NexusColors.semanticSuccess
                                : NexusColors.textSecondary,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: NexusSpacing.md),
                TextButton.icon(
                  onPressed: () async {
                    await ref.read(authRepositoryProvider).signOut();
                    ref.read(runtimeDemoOverrideProvider.notifier).state =
                        false;
                    ref.read(authSessionProvider.notifier).state = null;
                    if (context.mounted) context.go('/login');
                  },
                  icon: const Icon(Icons.logout_rounded),
                  label: const Text('Sair da conta'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _GamerDnaShareCard extends StatelessWidget {
  const _GamerDnaShareCard({required this.profile});

  final GamerProfile profile;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(NexusSpacing.lg),
      decoration: BoxDecoration(
        color: NexusColors.bgSurface,
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: <Color>[
            Color(0xFF1A1432),
            NexusColors.bgSurface,
            Color(0xFF0D1E2E),
          ],
        ),
        borderRadius: BorderRadius.circular(NexusRadii.xl),
        border: Border.all(color: NexusColors.borderGlow, width: 1.5),
        boxShadow: const <BoxShadow>[
          NexusShadows.card,
          NexusShadows.glowPrimary,
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          const Row(
            children: <Widget>[
              Expanded(child: NexusBrandLogo(compact: true)),
              VerifiedPlayerBadge(compact: true),
            ],
          ),
          const SizedBox(height: NexusSpacing.md),
          Text(
            profile.displayName,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.headlineMedium,
          ),
          Text(
            '${profile.gamerDna.archetypeTitle} • ${profile.scheduleMask.activeHoursCount}h/sem',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: NexusTheme.monoStat(
              fontSize: 12,
              color: NexusColors.accentCyber,
            ),
          ),
          const SizedBox(height: NexusSpacing.md),
          GamerDnaBars(dna: profile.gamerDna),
          const SizedBox(height: NexusSpacing.md),
          Text(
            'TOP JOGOS',
            style: Theme.of(
              context,
            ).textTheme.labelSmall?.copyWith(color: NexusColors.brandSecondary),
          ),
          const SizedBox(height: NexusSpacing.xs),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: profile.games
                .take(3)
                .map(
                  (g) => Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: NexusColors.bgElevated,
                      borderRadius: BorderRadius.circular(NexusRadii.pill),
                      border: Border.all(color: NexusColors.borderSubtle),
                    ),
                    child: Text(
                      g.title,
                      style: const TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                )
                .toList(),
          ),
          const Spacer(),
          Container(
            padding: const EdgeInsets.all(NexusSpacing.sm),
            decoration: BoxDecoration(
              color: NexusColors.bgVoid.withValues(alpha: 0.72),
              borderRadius: BorderRadius.circular(NexusRadii.md),
              border: Border.all(color: NexusColors.borderSubtle),
            ),
            child: Row(
              children: <Widget>[
                const Icon(
                  Icons.qr_code_2_rounded,
                  size: 36,
                  color: NexusColors.textPrimary,
                ),
                const SizedBox(width: NexusSpacing.sm),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      const Text(
                        'Escaneie para jogar comigo',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 11,
                          color: NexusColors.textSecondary,
                        ),
                      ),
                      Text(
                        'nexusduo.app/u/@${profile.username}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: NexusTheme.monoStat(
                          fontSize: 11,
                          color: NexusColors.accentCyber,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
