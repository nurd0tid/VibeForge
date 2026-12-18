import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sharefin/vibeforge/components/method_card_widget.dart';
import 'package:sharefin/vibeforge/components/stock_row_widget.dart';
import 'package:sharefin/vibeforge/pages/deposit_page.dart';
import 'package:sharefin/vibeforge/pages/home_page2.dart';

void main() {
  testWidgets('two converted stock rows are one component with their own values', (tester) async {
    tester.view.physicalSize = const Size(375 * 3, 812 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(const MaterialApp(home: HomePage2()));
    await tester.pump();
    expect(find.byType(StockRowWidget), findsNWidgets(2));
    expect(find.descendant(of: find.byType(StockRowWidget).at(1), matching: find.text('GOOG')), findsOneWidget);
    expect(find.descendant(of: find.byType(StockRowWidget).at(0), matching: find.text('GOOG')), findsNothing);
  });

  testWidgets('three method cards are one component; each shows its own badge color', (tester) async {
    tester.view.physicalSize = const Size(375 * 3, 812 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(const MaterialApp(home: DepositPage()));
    await tester.pump();
    final cards = tester.widgetList<MethodCardWidget>(find.byType(MethodCardWidget)).toList();
    expect(cards, hasLength(3));
    expect(cards.map((card) => card.badgeColor).toSet(), hasLength(3), reason: 'each card passes its own badge color');
    expect(cards[1].badgeColor, const Color(0xFF1E2F62));
    expect(find.text('Mandiri Virtual Account'), findsNWidgets(2));
  });
}
