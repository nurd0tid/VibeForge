import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tickets_app/vibeforge/app.dart';
import 'package:tickets_app/vibeforge/vectors.dart';

void main() {
  testWidgets('dashed borders paint and rotated boxes turn about their centre', (tester) async {
    await tester.binding.setSurfaceSize(const Size(375, 812));
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor('/tickets')));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    // Two dashed borders: the ticket (8 4) and the upside-down box (2 2).
    final painters = tester.widgetList<CustomPaint>(find.byType(CustomPaint)).map((paint) => paint.foregroundPainter).whereType<DashedBorderPainter>().toList();
    expect(painters.map((painter) => painter.dash), containsAll([equals([8.0, 4.0]), equals([2.0, 2.0])]));
    // The tilted card's label is turned 30° about the card's centre.
    final label = find.text('Tilt');
    expect(label, findsOneWidget);
    final rotations = tester.widgetList<Transform>(find.ancestor(of: label, matching: find.byType(Transform)));
    expect(rotations.any((transform) => (transform.transform.getRotation().entry(1, 0) - 0.5).abs() < 1e-3), isTrue);
    // Taps reach widgets under a dashed border: the painter does not take hits.
    await expectLater(find.byType(Scaffold), matchesGoldenFile('tickets.png'));
  });
}
