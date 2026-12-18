import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hybrid_demo/vibeforge/app.dart';

void main() {
  testWidgets('the Builder page shows the developer widget with the values set in the Builder', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    expect(find.text('Watchlist'), findsOneWidget);
    expect(find.text('MSFT'), findsOneWidget);
    expect(find.text('\$152.87'), findsOneWidget, reason: 'formatted by the developer helper');
    await tester.tap(find.byKey(const ValueKey('vf:placed')));
    await tester.pump();
    expect(find.byIcon(Icons.star), findsOneWidget, reason: 'the hand-written state works');
  });

  testWidgets('a Builder button awaits the developer action and shows its result', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    await tester.tap(find.text('Get quote'));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pump();
    expect(find.text('MSFT \$331.21 (demo data)'), findsOneWidget);
  });

  testWidgets('a Builder button fills the change label and colour from the developer functions', (tester) async {
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    Text change() => tester.widget<Text>(find.byKey(const ValueKey('vf:change')));
    expect(change().data, 'No change yet');
    expect(change().style?.color, const Color(0xFF6B7280));
    await tester.tap(find.text('Show change'));
    await tester.pump();
    expect(change().data, '▼ \$1.25 today (demo data)');
    expect(change().style?.color, const Color(0xFFDC2626));
  });
}
