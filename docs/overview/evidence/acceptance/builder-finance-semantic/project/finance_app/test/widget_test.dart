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

  testWidgets('real taps navigate between the screens, go back, and show demo notices', (tester) async {
    tester.view.physicalSize = const Size(375, 812);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(const VibeForgeApp());
    await tester.pumpAndSettle();
    Finder key(String id) => find.byKey(ValueKey('vf:$id'));
    expect(find.text('Top Trending Stocks'), findsOneWidget);
    await tester.tap(key('e3a4c64a-58da-4eef-a326-456661abae6b'));
    await tester.pumpAndSettle();
    expect(find.text('Statistics'), findsWidgets, reason: 'Chart opens Live Chart');
    await tester.tap(key('3080432a-92c1-413c-b67a-79ea7a9a09d9'));
    await tester.pump();
    expect(find.text('Demo only: no real trade is made.'), findsOneWidget);
    // A SnackBar stays about 4 s over the bottom of the screen, as in the real app; its timer starts once it
    // has slid in. Let it go.
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
    await tester.tap(key('f80bd6ca-f6a6-4ef1-980e-036488afbac8'), warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(find.text('Top Trending Stocks'), findsOneWidget, reason: 'Back returns to Home');
    await tester.tap(key('5ffb7979-2402-4c22-974a-51d253f8558d'));
    await tester.pumpAndSettle();
    expect(find.text('Statistics'), findsWidgets, reason: 'the AAPL row opens Live Chart');
    await tester.tap(key('f80bd6ca-f6a6-4ef1-980e-036488afbac8'), warnIfMissed: false);
    await tester.pumpAndSettle();
    await tester.tap(key('792c09d0-15b3-47fa-a918-4a13d5200b2e'));
    await tester.pumpAndSettle();
    expect(find.text('Bank Transfer'), findsOneWidget, reason: 'Wallet opens Deposit');
    NavigatorState navigator() => tester.state<NavigatorState>(find.byType(Navigator).first);
    expect(navigator().canPop(), isFalse, reason: 'Wallet switches tabs: Deposit is the only route');
    await tester.tap(key('32f6b0d6-3a0f-4796-8d8c-b8168926ae0d'));
    await tester.pumpAndSettle();
    expect(find.text('Statistics'), findsWidgets, reason: 'Chart from Deposit');
    await tester.tap(key('f80bd6ca-f6a6-4ef1-980e-036488afbac8'), warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(find.text('Bank Transfer'), findsOneWidget, reason: 'Back from Live Chart returns to Deposit');
    await tester.tap(key('dae4e509-9d71-411d-9420-544229cf81b2'), warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(find.text('Top Trending Stocks'), findsOneWidget, reason: 'Back on the Deposit tab returns to the Home tab');
    expect(navigator().canPop(), isFalse, reason: 'the Home tab is the only route');
    await tester.tap(key('792c09d0-15b3-47fa-a918-4a13d5200b2e'));
    await tester.pumpAndSettle();
    await tester.tap(key('df3805f5-d281-4d7c-af87-e119842faff1'));
    await tester.pumpAndSettle();
    expect(find.text('Top Trending Stocks'), findsOneWidget, reason: 'the Home item switches to the Home tab');
    expect(navigator().canPop(), isFalse, reason: 'switching tabs never piles up routes');
    await tester.tap(key('27fa357b-ca71-44a5-8fd4-cc4aeb87dbd0'));
    await tester.pump();
    expect(find.text('Profile is not part of this demo app.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('period tabs and deposit methods are page state chosen by real taps', (tester) async {
    Finder key(String id) => find.byKey(ValueKey('vf:$id'));
    BoxDecoration? box(String id) => tester.widget<Container>(key(id)).decoration as BoxDecoration?;
    Color? textColor(String id) => tester.widget<Text>(key(id)).style?.color;
    Future<void> tap(String id) async {
      await tester.ensureVisible(key(id));
      await tester.pumpAndSettle();
      await tester.tap(key(id));
      await tester.pumpAndSettle();
    }
    const chosen = Color(0xFF2B2D2E);
    final periods = {"1D":{"box":"2aec9a1a-f3d5-44a5-9129-0587493ffc8f","label":"b7c76c6d-aeef-43b5-babf-37fae9fb308e"},"5D":{"box":"dffeb2c7-7ca5-452f-9d0c-12d2a71bee7a","label":"42eda210-2fc2-42d2-a565-55fd53f6b791"},"1M":{"box":"4981706b-64a3-46c1-9d15-1dd1225484a4","label":"756d48fb-b39f-4a2c-ba41-6613d937c9e0"},"6M":{"box":"dfc72470-88ef-4d4a-a117-e7e38945bf3e","label":"d1828fd0-b836-4241-b293-fee6d5952f87"},"YTD":{"box":"832d051e-f041-43a6-9cd5-2a971f847c61","label":"6a848845-d35e-480e-a818-cb8c2f5ddb9f"},"1Y":{"box":"30478172-fe9e-4856-91fe-03c22890391e","label":"0bf0a20e-ffb9-4fed-b99e-5de5e49b8fb7"}};
    void expectPeriod(String period) {
      for (final entry in periods.entries) {
        final on = entry.key == period;
        expect(box(entry.value['box']!)?.color, on ? chosen : isNull, reason: '${entry.key} fill while $period is chosen');
        expect(textColor(entry.value['label']!), on ? const Color(0xFFFFFFFF) : const Color(0xFF0B0B0F), reason: '${entry.key} text while $period is chosen');
      }
    }
    await open(tester, '/live-chart');
    expectPeriod('1D');
    await tap(periods['5D']!['box']!);
    expectPeriod('5D');
    await tap(periods['YTD']!['box']!);
    expectPeriod('YTD');
    await tap(periods['1D']!['box']!);
    expectPeriod('1D');

    final methods = {"bank":"e9c1156f-dbad-4e01-8539-3d732c039c63","bni":"57f36faa-68bc-4448-93d4-4ecbcc72fdce","mandiri":"09648ba4-b7d5-44e5-a9da-20f4bdc1f987","mandiri2":"7eea7ff1-459b-4b52-a177-498bfc0b7632"};
    void expectMethod(String method) {
      for (final entry in methods.entries) {
        final border = box(entry.value)?.border as Border?;
        if (entry.key == method) {
          expect(border?.top.color, const Color(0xFF4160D7), reason: '${entry.key} is chosen');
          expect(border?.top.width, 2.0);
        } else {
          expect(border, isNull, reason: '${entry.key} is not chosen while $method is');
        }
      }
    }
    await open(tester, '/deposit');
    expectMethod('bank');
    await tap(methods['bni']!);
    expectMethod('bni');
    await tap(methods['mandiri2']!);
    expectMethod('mandiri2');
    await tap(methods['bank']!);
    expectMethod('bank');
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
