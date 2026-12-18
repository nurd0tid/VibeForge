import 'dart:io';

import 'package:flutter/services.dart';

Future<void> _load(String family, Iterable<String> paths) async {
  final loader = FontLoader(family);
  for (final path in paths) {
    loader.addFont(
      Future.value(ByteData.sublistView(await File(path).readAsBytes())),
    );
  }
  await loader.load();
}

/// Loads the app font, Work Sans from the project, and Roboto from the Flutter SDK, so text in tests has its real width.
Future<void> loadRealFonts() async {
  await _load('Work Sans', [
    for (final weight in [400, 500, 600, 700])
      'fonts/work_sans/WorkSans-$weight.ttf',
  ]);
  final root = Platform.environment['FLUTTER_ROOT'];
  if (root == null) {
    throw StateError(
      'FLUTTER_ROOT is not set; run these tests with flutter test.',
    );
  }
  await _load('Roboto', [
    for (final face in ['Regular', 'Medium', 'Bold'])
      '$root/bin/cache/artifacts/material_fonts/Roboto-$face.ttf',
  ]);
}
