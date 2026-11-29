import 'dart:typed_data';

import 'package:flutter_image_compress/flutter_image_compress.dart';

import '../errors/app_failure.dart';
import 'avatar_photo_sanitizer.dart';

/// Native Android/iOS WebP encoder backed by `flutter_image_compress`.
///
/// Re-encodes gallery JPEG/PNG (or oversized WebP) directly to EXIF-free
/// `image/webp` stepping quality/dimensions down until within `maxBytes`
/// (80 KiB Free Tier budget for `profile-photos`).
class FlutterImageCompressWebpTranscoder implements IImageWebpTranscoder {
  const FlutterImageCompressWebpTranscoder();

  static const List<({int quality, int maxDim})> _compressionSteps =
      <({int quality, int maxDim})>[
        (quality: 78, maxDim: 720),
        (quality: 64, maxDim: 640),
        (quality: 50, maxDim: 512),
        (quality: 38, maxDim: 448),
        (quality: 28, maxDim: 384),
      ];

  @override
  Future<Result<Uint8List>> transcodeToWebp(
    Uint8List rawBytes, {
    int maxBytes = AvatarPhotoSanitizer.maxProfilePhotoBytes,
    int maxWidth = 720,
    int maxHeight = 720,
  }) async {
    try {
      Uint8List? bestAttempt;
      for (final step in _compressionSteps) {
        final targetW = step.maxDim < maxWidth ? step.maxDim : maxWidth;
        final targetH = step.maxDim < maxHeight ? step.maxDim : maxHeight;
        final compressed = await FlutterImageCompress.compressWithList(
          rawBytes,
          minWidth: targetW,
          minHeight: targetH,
          quality: step.quality,
          format: CompressFormat.webp,
          keepExif: false,
        );
        if (compressed.isEmpty ||
            !AvatarPhotoSanitizer.isWebpBytes(compressed)) {
          continue;
        }
        bestAttempt = compressed;
        if (compressed.length <= maxBytes) {
          return Success<Uint8List>(compressed);
        }
      }

      if (bestAttempt == null) {
        return const FailureResult<Uint8List>(
          ValidationFailure(
            'Não foi possível converter a imagem selecionada para WebP válido.',
            code: 'WEBP_TRANSCODE_FAILED',
          ),
        );
      }

      return FailureResult<Uint8List>(
        ValidationFailure(
          'A foto permaneceu acima de ${(maxBytes / 1024).round()} KB mesmo após compressão WebP.',
          code: 'WEBP_EXCEEDS_BUDGET',
        ),
      );
    } catch (error) {
      return FailureResult<Uint8List>(
        ValidationFailure(
          'Erro ao converter foto para WebP neste dispositivo: $error',
          code: 'WEBP_TRANSCODE_ERROR',
        ),
      );
    }
  }
}
