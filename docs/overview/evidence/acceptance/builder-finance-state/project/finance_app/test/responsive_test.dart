import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:finance_app/vibeforge/app.dart';

const sizes = {
  'compact 320x568': Size(320, 568),
  'design 375x812': Size(375, 812),
  'phone 390x844': Size(390, 844),
  'large phone 430x932': Size(430, 932),
  'tablet 768x1024': Size(768, 1024),
  'landscape 844x390': Size(844, 390),
  'desktop 1280x800': Size(1280, 800),
};

void main() {
  for (final route in ['/home', '/live-chart', '/deposit']) {
    for (final entry in sizes.entries) {
      for (final textScale in [1.0, 1.3]) {
        testWidgets('$route at ${entry.key}, text x$textScale has no layout errors', (tester) async {
          tester.view.physicalSize = entry.value;
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.reset);
          final errors = <String>[];
          final previous = FlutterError.onError;
          FlutterError.onError = (details) => errors.add(details.exceptionAsString().split('\n').first);
          await tester.pumpWidget(MediaQuery(
            data: MediaQueryData(size: entry.value, textScaler: TextScaler.linear(textScale)),
            child: MaterialApp(home: VibeForgeApp.pageFor(route)),
          ));
          await tester.pumpAndSettle();
          FlutterError.onError = previous;
          expect(errors, isEmpty);
        });
      }
    }
  }
}
