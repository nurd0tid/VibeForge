import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shapes_app/vibeforge/app.dart';

void main() {
  testWidgets('the star and the hexagon paint as vector paths', (tester) async {
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/badges')));
    await tester.pumpAndSettle();
    expect(find.byType(CustomPaint), findsWidgets);
    expect(tester.takeException(), isNull);
    await expectLater(find.byType(Scaffold), matchesGoldenFile('shapes.png'));
  });
}
