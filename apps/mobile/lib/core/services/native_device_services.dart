import 'dart:io';
import 'dart:typed_data';

import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

import '../errors/app_failure.dart';

/// Picked gallery image metadata & raw bytes.
class PickedImageFile {
  const PickedImageFile({
    required this.path,
    required this.name,
    required this.bytes,
  });

  final String path;
  final String name;
  final Uint8List bytes;
}

/// Polymorphic wrapper around `image_picker` so real devices open the native
/// gallery while widget/unit tests can inject deterministic fixtures.
abstract interface class IGalleryImagePickerService {
  Future<Result<PickedImageFile?>> pickFromGallery({
    double? maxWidth,
    double? maxHeight,
    int? imageQuality,
  });
}

class DeviceGalleryImagePickerService implements IGalleryImagePickerService {
  DeviceGalleryImagePickerService({ImagePicker? picker})
    : _picker = picker ?? ImagePicker();

  final ImagePicker _picker;

  @override
  Future<Result<PickedImageFile?>> pickFromGallery({
    double? maxWidth,
    double? maxHeight,
    int? imageQuality,
  }) async {
    try {
      final file = await _picker.pickImage(
        source: ImageSource.gallery,
        maxWidth: maxWidth,
        maxHeight: maxHeight,
        imageQuality: imageQuality,
      );
      if (file == null) {
        return const Success<PickedImageFile?>(null);
      }
      final bytes = await file.readAsBytes();
      return Success<PickedImageFile?>(
        PickedImageFile(path: file.path, name: file.name, bytes: bytes),
      );
    } catch (error) {
      return FailureResult<PickedImageFile?>(
        ValidationFailure(
          'Não foi possível abrir a galeria neste dispositivo: $error',
          code: 'IMAGE_PICKER_UNAVAILABLE',
        ),
      );
    }
  }
}

/// Polymorphic wrapper around `path_provider` + `share_plus` for 9:16 PNG share.
abstract interface class IShareCardService {
  Future<Result<String>> sharePngCard({
    required Uint8List pngBytes,
    required String fileName,
    required String shareText,
  });
}

class SharePlusCardService implements IShareCardService {
  const SharePlusCardService();

  @override
  Future<Result<String>> sharePngCard({
    required Uint8List pngBytes,
    required String fileName,
    required String shareText,
  }) async {
    if (pngBytes.isEmpty) {
      return const FailureResult<String>(
        ValidationFailure('Falha ao gerar imagem PNG do Gamer DNA Card.'),
      );
    }
    try {
      final tempDir = await getTemporaryDirectory();
      final safeName = fileName.replaceAll(RegExp(r'[^a-zA-Z0-9._-]'), '_');
      final filePath = '${tempDir.path}${Platform.pathSeparator}$safeName';
      final outFile = File(filePath);
      await outFile.writeAsBytes(pngBytes, flush: true);

      await Share.shareXFiles(
        <XFile>[XFile(outFile.path, mimeType: 'image/png', name: safeName)],
        text: shareText,
        subject: 'Meu Gamer DNA — NEXUS DUO',
      );
      return Success<String>(outFile.path);
    } catch (error) {
      return FailureResult<String>(
        ValidationFailure(
          'Card renderizado, mas o Share Sheet nativo não está disponível: $error',
          code: 'SHARE_SHEET_UNAVAILABLE',
        ),
      );
    }
  }
}

/// Coarse location coordinates passed directly to `update_fuzzed_location` RPC.
/// Raw coordinates are NEVER persisted locally or displayed in the UI.
class CoarseCoordinates {
  const CoarseCoordinates({required this.latitude, required this.longitude});

  final double latitude;
  final double longitude;
}

abstract interface class ISafeLocationService {
  Future<Result<CoarseCoordinates>> fetchCoarseLocation();
}

class GeolocatorSafeLocationService implements ISafeLocationService {
  const GeolocatorSafeLocationService();

  @override
  Future<Result<CoarseCoordinates>> fetchCoarseLocation() async {
    try {
      final serviceEnabled = await Geolocator.isLocationServiceEnabled();
      if (!serviceEnabled) {
        return const FailureResult<CoarseCoordinates>(
          ValidationFailure(
            'Ative a localização aproximada no aparelho para atualizar sua região.',
            code: 'LOCATION_SERVICE_DISABLED',
          ),
        );
      }

      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever) {
        return const FailureResult<CoarseCoordinates>(
          ValidationFailure(
            'Permissão de localização aproximada negada. Você ainda pode editar sua cidade manualmente.',
            code: 'LOCATION_PERMISSION_DENIED',
          ),
        );
      }

      final position = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.low,
          timeLimit: Duration(seconds: 12),
        ),
      );
      return Success<CoarseCoordinates>(
        CoarseCoordinates(
          latitude: position.latitude,
          longitude: position.longitude,
        ),
      );
    } catch (error) {
      return FailureResult<CoarseCoordinates>(
        NetworkFailure(
          'Não foi possível obter localização aproximada neste dispositivo: $error',
          code: 'LOCATION_FETCH_FAILED',
        ),
      );
    }
  }
}
