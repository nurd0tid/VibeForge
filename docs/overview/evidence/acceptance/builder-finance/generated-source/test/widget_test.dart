import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:finance_app/vibeforge/app.dart';

void main() {
  Future<void> open(WidgetTester tester, String route) async {
    tester.view.physicalSize = const Size(375, 812);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: VibeForgeApp.pageFor(route)));
    await tester.pumpAndSettle();
  }

  testWidgets('Home shows the portfolio, markets and trending stocks', (tester) async {
    await open(tester, '/home');
    for (final text in ['Welcome Yunus 👋', 'Total investment', '\$89,589.00', 'Today’s Market', 'Top Trending Stocks', 'AAPL', 'GOOG', 'AMZN']) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    expect(find.byType(CustomPaint), findsWidgets);
    expect(tester.takeException(), isNull);
  });

  testWidgets('Live Chart shows the chart, periods and statistics', (tester) async {
    await open(tester, '/live-chart');
    for (final text in ['Live Chart', 'Apple Inc', '\$128.89', '1D', 'YTD', 'Statistics', 'Buy Stock']) {
      expect(find.text(text), findsWidgets, reason: text);
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('Deposit lists the transfer methods', (tester) async {
    await open(tester, '/deposit');
    for (final text in ['Deposit', 'Bank Transfer', 'BNI Virtual Account']) {
      expect(find.text(text), findsWidgets, reason: text);
    }
    expect(find.text('Mandiri Virtual Account'), findsNWidgets(2));
    expect(tester.takeException(), isNull);
  });
}
