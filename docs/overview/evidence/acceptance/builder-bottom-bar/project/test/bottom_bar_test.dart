import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:bottom_bar_demo/vibeforge/app.dart';
import 'package:bottom_bar_demo/vibeforge/pages/legacy_page.dart';

Rect rectOf(WidgetTester tester, String key) => tester.getRect(find.byKey(ValueKey(key)));

Future<void> sized(WidgetTester tester, Size size, {double textScale = 1, EdgeInsets padding = EdgeInsets.zero, EdgeInsets keyboard = EdgeInsets.zero}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  tester.view.padding = FakeViewPadding(bottom: padding.bottom * 2, top: padding.top * 2);
  tester.view.viewInsets = FakeViewPadding(bottom: keyboard.bottom * 2);
  tester.platformDispatcher.textScaleFactorTestValue = textScale;
  addTearDown(tester.view.reset);
  addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
}

void main() {
  const sizes = {
    'small phone 320x568': Size(320, 568),
    'phone 375x812': Size(375, 812),
    'large phone 430x932': Size(430, 932),
    'phone landscape 812x375': Size(812, 375),
    'tablet 768x1024': Size(768, 1024),
    'desktop 1280x800': Size(1280, 800),
  };

  for (final entry in sizes.entries) {
    testWidgets('the slot bar sits on the bottom edge of a short page and a long page: ${entry.key}', (tester) async {
      await sized(tester, entry.value);
      await tester.pumpWidget(const VibeForgeApp());
      await tester.pumpAndSettle();
      expect(find.text('Short home page'), findsOneWidget);
      expect(rectOf(tester, 'vf:homeBar').bottom, entry.value.height, reason: 'short page: bar on the bottom edge');
      await tester.tap(find.text('Activity tab'));
      await tester.pumpAndSettle();
      expect(find.text('Activity row 1'), findsOneWidget);
      expect(rectOf(tester, 'vf:activityBar').bottom, entry.value.height, reason: 'long page: bar on the bottom edge');
      await tester.drag(find.text('Activity row 2'), const Offset(0, -400));
      await tester.pumpAndSettle();
      expect(rectOf(tester, 'vf:activityBar').bottom, entry.value.height, reason: 'scrolling moves the rows, not the bar');
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('reproduction: a bar drawn inside a short body floats up under the content', (tester) async {
    await sized(tester, const Size(375, 812));
    await tester.pumpWidget(const MaterialApp(home: LegacyPage()));
    await tester.pumpAndSettle();
    expect(rectOf(tester, 'vf:legacyBar').bottom, lessThan(200), reason: 'this is the reported defect the slot fixes');
  });

  testWidgets('the bar clears the bottom safe area and keeps its place with large text', (tester) async {
    await sized(tester, const Size(390, 844), textScale: 2, padding: const EdgeInsets.only(top: 47, bottom: 34));
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    final bar = rectOf(tester, 'vf:homeBar');
    final button = tester.getRect(find.text('Home tab'));
    expect(bar.bottom, 844);
    expect(button.bottom, lessThanOrEqualTo(844 - 34), reason: 'content stays above the home indicator');
    expect(tester.takeException(), isNull, reason: 'no overflow at text scale 2');
  });

  testWidgets('the keyboard shrinks the body and covers the bar, as on a phone', (tester) async {
    await sized(tester, const Size(375, 812), keyboard: const EdgeInsets.only(bottom: 300));
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    expect(tester.getRect(find.text('Short home page')).top, lessThan(812 - 300));
    expect(tester.takeException(), isNull);
  });

  testWidgets('switching tabs through the bar never stacks routes, and each tab keeps its scroll position', (tester) async {
    await sized(tester, const Size(375, 812));
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    for (var i = 0; i < 3; i++) {
      await tester.tap(find.text('Activity tab').hitTestable());
      await tester.pumpAndSettle();
      await tester.tap(find.text('Home tab').hitTestable());
      await tester.pumpAndSettle();
    }
    final navigator = tester.state<NavigatorState>(find.byType(Navigator).first);
    expect(navigator.canPop(), isFalse, reason: 'six tab switches left one route');
    await tester.tap(find.text('Activity tab').hitTestable());
    await tester.pumpAndSettle();
    await tester.drag(find.text('Activity row 2'), const Offset(0, -500));
    await tester.pumpAndSettle();
    final scrolled = tester.getRect(find.text('Activity row 20')).top;
    await tester.tap(find.text('Home tab').hitTestable());
    await tester.pumpAndSettle();
    await tester.tap(find.text('Activity tab').hitTestable());
    await tester.pumpAndSettle();
    expect(tester.getRect(find.text('Activity row 20')).top, scrolled, reason: 'the tab kept its scroll position');
  });
}
