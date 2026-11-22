import 'dart:async';
import 'dart:io';

import 'package:camera/camera.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:google_mlkit_face_detection/google_mlkit_face_detection.dart';
import 'package:nexus_design_tokens/nexus_tokens.dart';

import '../../../core/widgets/nexus_ui_kit.dart';
import '../data/mlkit_verifiers.dart';
import '../domain/verification_contracts.dart';

typedef AvailableCamerasLoader = Future<List<CameraDescription>> Function();

/// On-device Selfie Liveness Camera screen running front camera stream at ~8-10 FPS
/// into [MlKitLivenessVerifier.analyzeImage] + [LivenessStateMachine] (3 challenges:
/// blink -> turn head -> smile), with graceful fallback when no physical camera exists.
class LivenessCameraScreen extends StatefulWidget {
  const LivenessCameraScreen({
    this.camerasLoader,
    this.verifier,
    this.autoStartCamera = true,
    super.key,
  });

  final AvailableCamerasLoader? camerasLoader;
  final MlKitLivenessVerifier? verifier;
  final bool autoStartCamera;

  @override
  State<LivenessCameraScreen> createState() => _LivenessCameraScreenState();
}

class _LivenessCameraScreenState extends State<LivenessCameraScreen>
    with WidgetsBindingObserver {
  static const Duration _frameThrottleInterval = Duration(milliseconds: 115);

  late final LivenessStateMachine _stateMachine;
  late final MlKitLivenessVerifier _verifier;

  CameraController? _cameraController;
  CameraDescription? _activeCamera;
  bool _isInitializing = true;
  bool _cameraUnavailable = false;
  String? _unavailableReason;
  bool _isProcessingFrame = false;
  bool _isRunningFallback = false;
  DateTime _lastProcessedAt = DateTime.fromMillisecondsSinceEpoch(0);
  String _statusMessage = 'Centralize seu rosto dentro do guia oval.';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _stateMachine = LivenessStateMachine();
    _verifier =
        widget.verifier ?? MlKitLivenessVerifier(stateMachine: _stateMachine);
    if (widget.autoStartCamera) {
      unawaited(_initializeCamera());
    } else {
      _isInitializing = false;
      _cameraUnavailable = true;
      _unavailableReason =
          'Câmera física desativada neste ambiente. Use a verificação assistida on-device.';
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final controller = _cameraController;
    if (controller == null || !controller.value.isInitialized) return;
    if (state == AppLifecycleState.inactive ||
        state == AppLifecycleState.paused) {
      unawaited(_stopAndDisposeCamera());
    } else if (state == AppLifecycleState.resumed && !_cameraUnavailable) {
      unawaited(_initializeCamera());
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    unawaited(_stopAndDisposeCamera());
    super.dispose();
  }

  Future<void> _stopAndDisposeCamera() async {
    final controller = _cameraController;
    _cameraController = null;
    if (controller == null) return;
    try {
      if (controller.value.isStreamingImages) {
        await controller.stopImageStream();
      }
    } catch (_) {}
    try {
      await controller.dispose();
    } catch (_) {}
  }

  Future<void> _initializeCamera() async {
    if (!mounted) return;
    setState(() {
      _isInitializing = true;
      _cameraUnavailable = false;
      _unavailableReason = null;
    });

    try {
      final loader = widget.camerasLoader ?? availableCameras;
      final cameras = await loader();
      if (cameras.isEmpty) {
        _markUnavailable(
          'Nenhuma câmera frontal encontrada neste dispositivo ou emulador.',
        );
        return;
      }

      final frontCamera = cameras.firstWhere(
        (c) => c.lensDirection == CameraLensDirection.front,
        orElse: () => cameras.first,
      );
      _activeCamera = frontCamera;

      final controller = CameraController(
        frontCamera,
        ResolutionPreset.medium,
        enableAudio: false,
        imageFormatGroup: !kIsWeb && Platform.isAndroid
            ? ImageFormatGroup.nv21
            : ImageFormatGroup.bgra8888,
      );

      await controller.initialize();
      if (!mounted) {
        await controller.dispose();
        return;
      }

      _cameraController = controller;
      await controller.startImageStream(_onCameraFrame);
      if (!mounted) return;
      setState(() {
        _isInitializing = false;
        _statusMessage =
            _stateMachine.currentChallenge?.instruction ??
            'Centralize seu rosto no guia oval.';
      });
    } catch (error) {
      _markUnavailable(
        'Não foi possível acessar a câmera frontal ($error). Você pode concluir no modo assistido.',
      );
    }
  }

  void _markUnavailable(String reason) {
    if (!mounted) return;
    setState(() {
      _isInitializing = false;
      _cameraUnavailable = true;
      _unavailableReason = reason;
    });
  }

  Future<void> _onCameraFrame(CameraImage image) async {
    if (!mounted || _isProcessingFrame || _stateMachine.isCompleted) return;
    final now = DateTime.now();
    if (now.difference(_lastProcessedAt) < _frameThrottleInterval) {
      return;
    }
    _lastProcessedAt = now;
    _isProcessingFrame = true;

    try {
      final inputImage = _toInputImage(image);
      if (inputImage == null) return;
      final metrics = await _verifier.analyzeImage(inputImage);
      final feedback = _stateMachine.processFrame(metrics);
      if (!mounted) return;
      setState(() => _statusMessage = feedback);

      if (_stateMachine.isCompleted) {
        await _stopAndDisposeCamera();
        if (!mounted) return;
        Navigator.of(context).pop(
          VerificationProof(
            providerName: _verifier.providerName,
            isVerified: true,
            verifiedAt: DateTime.now(),
            summary:
                'Selfie Liveness on-device validada via câmera frontal (3/3 desafios).',
            confidence: 0.99,
          ),
        );
      }
    } catch (_) {
      // Skip malformed frame silently and wait for next throttled frame.
    } finally {
      _isProcessingFrame = false;
    }
  }

  InputImage? _toInputImage(CameraImage image) {
    final camera = _activeCamera;
    if (camera == null || image.planes.isEmpty) return null;

    final rotation =
        InputImageRotationValue.fromRawValue(camera.sensorOrientation) ??
        InputImageRotation.rotation0deg;
    final rawFormat = image.format.raw;
    final format = rawFormat is int
        ? InputImageFormatValue.fromRawValue(rawFormat)
        : null;
    if (format == null) return null;

    final bytesBuilder = WriteBuffer();
    for (final plane in image.planes) {
      bytesBuilder.putUint8List(plane.bytes);
    }
    final bytes = bytesBuilder.done().buffer.asUint8List();

    return InputImage.fromBytes(
      bytes: bytes,
      metadata: InputImageMetadata(
        size: Size(image.width.toDouble(), image.height.toDouble()),
        rotation: rotation,
        format: format,
        bytesPerRow: image.planes.first.bytesPerRow,
      ),
    );
  }

  Future<void> _runFallbackVerification() async {
    setState(() => _isRunningFallback = true);
    final result = await _verifier.verify();
    if (!mounted) return;
    setState(() => _isRunningFallback = false);
    result.fold(
      onSuccess: (proof) => Navigator.of(context).pop(proof),
      onFailure: (failure) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(failure.message)));
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final completed = _stateMachine.completedCount;
    final total = _stateMachine.challenges.length;
    final progress = total == 0 ? 0.0 : completed / total;
    final currentChallenge = _stateMachine.currentChallenge;

    return Scaffold(
      appBar: AppBar(title: const Text('Selfie Liveness (On-Device)')),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 640),
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(NexusSpacing.md),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  // Progress ring + Cyber-Velvet oval viewport
                  Center(
                    child: SizedBox(
                      width: 240,
                      height: 300,
                      child: Stack(
                        alignment: Alignment.center,
                        children: <Widget>[
                          ClipOval(
                            child: SizedBox(
                              width: 216,
                              height: 276,
                              child: _buildCameraViewport(),
                            ),
                          ),
                          Positioned.fill(
                            child: IgnorePointer(
                              child: CustomPaint(
                                painter: _CyberVelvetOvalGuidePainter(
                                  progress: progress,
                                  isCompleted: _stateMachine.isCompleted,
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: NexusSpacing.md),
                  NexusGlassCard(
                    glow: !_cameraUnavailable,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: <Widget>[
                        Row(
                          children: <Widget>[
                            const Icon(
                              Icons.verified_user_rounded,
                              color: NexusColors.accentCyber,
                              size: 20,
                            ),
                            const SizedBox(width: NexusSpacing.sm),
                            Expanded(
                              child: Text(
                                currentChallenge?.instruction ??
                                    'Desafios concluídos!',
                                style: Theme.of(context).textTheme.titleLarge,
                              ),
                            ),
                            Text(
                              '$completed/$total',
                              style: const TextStyle(
                                color: NexusColors.accentCyber,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: NexusSpacing.xs),
                        Text(
                          _statusMessage,
                          style: Theme.of(context).textTheme.bodyMedium,
                        ),
                        const SizedBox(height: NexusSpacing.md),
                        Wrap(
                          spacing: NexusSpacing.sm,
                          runSpacing: NexusSpacing.sm,
                          children: List<Widget>.generate(total, (index) {
                            final step = _stateMachine.challenges[index];
                            final isDone = index < completed;
                            final isCurrent = index == completed;
                            return Chip(
                              avatar: Icon(
                                isDone
                                    ? Icons.check_circle_rounded
                                    : isCurrent
                                    ? Icons.radio_button_checked_rounded
                                    : Icons.radio_button_unchecked_rounded,
                                size: 16,
                                color: isDone
                                    ? NexusColors.semanticSuccess
                                    : isCurrent
                                    ? NexusColors.accentCyber
                                    : NexusColors.textMuted,
                              ),
                              label: Text('${index + 1}. ${step.instruction}'),
                            );
                          }),
                        ),
                      ],
                    ),
                  ),
                  if (_cameraUnavailable) ...<Widget>[
                    const SizedBox(height: NexusSpacing.md),
                    NexusGlassCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: <Widget>[
                          Text(
                            'Modo Assistido (Sem Câmera Física)',
                            style: Theme.of(context).textTheme.titleLarge,
                          ),
                          const SizedBox(height: NexusSpacing.xs),
                          Text(
                            _unavailableReason ??
                                'Câmera indisponível neste dispositivo.',
                            style: Theme.of(context).textTheme.bodyMedium,
                          ),
                          const SizedBox(height: NexusSpacing.md),
                          NexusGradientButton(
                            key: const Key('liveness_fallback_verify_cta'),
                            label: 'Concluir Verificação Assistida',
                            icon: Icons.verified_rounded,
                            isLoading: _isRunningFallback,
                            onPressed: _runFallbackVerification,
                          ),
                        ],
                      ),
                    ),
                  ],
                  const SizedBox(height: NexusSpacing.md),
                  Text(
                    '100% processado localmente via ML Kit — nenhuma foto ou vídeo da selfie sai do seu celular.',
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.labelSmall,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildCameraViewport() {
    if (_isInitializing) {
      return Container(
        color: NexusColors.bgElevated,
        alignment: Alignment.center,
        child: const CircularProgressIndicator(color: NexusColors.accentCyber),
      );
    }
    final controller = _cameraController;
    if (controller != null && controller.value.isInitialized) {
      return FittedBox(
        fit: BoxFit.cover,
        child: SizedBox(
          width: controller.value.previewSize?.height ?? 240,
          height: controller.value.previewSize?.width ?? 320,
          child: CameraPreview(controller),
        ),
      );
    }
    return Container(
      decoration: const BoxDecoration(gradient: NexusGradients.cyberAura),
      alignment: Alignment.center,
      child: const Icon(
        Icons.face_retouching_natural_rounded,
        size: 72,
        color: NexusColors.accentCyber,
      ),
    );
  }
}

class _CyberVelvetOvalGuidePainter extends CustomPainter {
  const _CyberVelvetOvalGuidePainter({
    required this.progress,
    required this.isCompleted,
  });

  final double progress;
  final bool isCompleted;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Rect.fromLTWH(6, 6, size.width - 12, size.height - 12);
    final basePaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 4
      ..color = NexusColors.borderGlow.withValues(alpha: 0.45);
    canvas.drawOval(rect, basePaint);

    final progressPaint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 6
      ..strokeCap = StrokeCap.round
      ..color = isCompleted
          ? NexusColors.semanticSuccess
          : NexusColors.accentCyber;
    final sweep = (progress.clamp(0.0, 1.0)) * 6.283185307179586;
    if (sweep > 0) {
      canvas.drawArc(rect, -1.5707963267948966, sweep, false, progressPaint);
    }
  }

  @override
  bool shouldRepaint(covariant _CyberVelvetOvalGuidePainter oldDelegate) {
    return oldDelegate.progress != progress ||
        oldDelegate.isCompleted != isCompleted;
  }
}
