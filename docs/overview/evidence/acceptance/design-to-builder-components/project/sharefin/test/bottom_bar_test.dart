import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sharefin/vibeforge/pages/deposit_page.dart';
import 'package:sharefin/vibeforge/pages/home_page2.dart';

// The design's "Bottom navigation" (70 pt, items ending 10 pt above its bottom) converts to the page's Bottom bar part.
void main() {
  const screens = {
    'small phone 320x568': (Size(320, 568), 0.0),
    'reference 375x812 with home indicator': (Size(375, 812), 34.0),
    'large phone 430x932 with home indicator': (Size(430, 932), 34.0),
    'tablet 768x1024': (Size(768, 1024), 20.0),
  };
  const pages = {'Home': ('vf:c189', HomePage2()), 'Deposit': ('vf:c505', DepositPage())};

  for (final page in pages.entries) {
    for (final screen in screens.entries) {
      testWidgets('${page.key}: the bottom navigation sits on the screen edge, above the inset: ${screen.key}', (tester) async {
        final (size, inset) = screen.value;
        tester.view.physicalSize = size * 3;
        tester.view.devicePixelRatio = 3;
        tester.view.padding = FakeViewPadding(top: 47 * 3, bottom: inset * 3);
        addTearDown(tester.view.reset);
        await tester.pumpWidget(MaterialApp(home: page.value.$2));
        await tester.pump();
        final bar = tester.getRect(find.byKey(ValueKey(page.value.$1)));
        expect(bar.bottom, size.height, reason: 'the bar reaches the bottom edge');
        expect(bar.height, closeTo(70 + inset, 0.01), reason: 'the drawn 70 pt bar plus the inset');
        final labels = tester.widgetList<Text>(find.descendant(of: find.byKey(ValueKey(page.value.$1)), matching: find.byType(Text)));
        expect(labels.map((t) => t.data), containsAll(['Home', 'Chart', 'Wallet', 'Profile']));
        for (final label in ['Home', 'Chart', 'Wallet', 'Profile']) {
          final rect = tester.getRect(find.descendant(of: find.byKey(ValueKey(page.value.$1)), matching: find.text(label)));
          expect(rect.bottom, lessThanOrEqualTo(size.height - inset), reason: '$label stays above the home indicator');
        }
        expect(tester.takeException(), isNull);
      });
    }
  }
}
