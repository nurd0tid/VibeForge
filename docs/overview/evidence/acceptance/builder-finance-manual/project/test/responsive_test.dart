import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:finance_manual/vibeforge/components/nav_bar_widget.dart';

import 'fixture_client.dart';
import 'real_fonts.dart';

const sizes = {
  'compact 320x568': Size(320, 568),
  'design 375x812': Size(375, 812),
  'phone 390x844': Size(390, 844),
  'large phone 430x932': Size(430, 932),
  'tablet 768x1024': Size(768, 1024),
  'landscape 844x390': Size(844, 390),
  'desktop 1280x800': Size(1280, 800),
};

Future<List<String>> pumpPage(
  WidgetTester tester,
  String route,
  Size size, {
  double textScale = 1,
  ThemeMode mode = ThemeMode.light,
  double keyboard = 0,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final errors = <String>[];
  final previous = FlutterError.onError;
  FlutterError.onError = (details) =>
      errors.add(details.exceptionAsString().split('\n').first);
  await tester.pumpWidget(
    MediaQuery(
      data: MediaQueryData(
        size: size,
        textScaler: TextScaler.linear(textScale),
        viewInsets: EdgeInsets.only(bottom: keyboard),
      ),
      child: themed(route, mode: mode),
    ),
  );
  await tester.pumpAndSettle();
  FlutterError.onError = previous;
  return errors;
}

void main() {
  setUpAll(loadRealFonts);
  setUp(useFixture);
  for (final route in ['/', '/live-chart', '/deposit']) {
    for (final entry in sizes.entries) {
      for (final textScale in [1.0, 1.3]) {
        testWidgets(
          '$route at ${entry.key}, text x$textScale has no layout errors and the bar on the bottom edge',
          (tester) async {
            expect(
              await pumpPage(tester, route, entry.value, textScale: textScale),
              isEmpty,
            );
            expect(
              tester.getRect(find.byType(NavBarWidget)).bottom,
              entry.value.height,
              reason: 'the navigation bar is anchored to the bottom edge',
            );
          },
        );
      }
    }
    testWidgets('$route in dark mode has no layout errors', (tester) async {
      expect(
        await pumpPage(
          tester,
          route,
          const Size(375, 812),
          mode: ThemeMode.dark,
        ),
        isEmpty,
      );
    });
    testWidgets('$route with the keyboard open has no layout errors', (
      tester,
    ) async {
      expect(
        await pumpPage(tester, route, const Size(375, 812), keyboard: 336),
        isEmpty,
      );
    });
  }
}
