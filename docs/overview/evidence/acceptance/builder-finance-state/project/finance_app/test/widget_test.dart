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
    await tester.tap(key('afe21468-b39d-42f9-8676-aff1d580909a'));
    await tester.pumpAndSettle();
    expect(find.text('Statistics'), findsWidgets, reason: 'Chart opens Live Chart');
    await tester.tap(key('aab3b587-d659-4fb1-993d-9325722fd512'));
    await tester.pump();
    expect(find.text('Demo only: no real trade is made.'), findsOneWidget);
    // A SnackBar stays about 4 s over the bottom of the screen, as in the real app; its timer starts once it
    // has slid in. Let it go.
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
    await tester.tap(key('c96c0131-85a7-40d1-8e67-a5d611b92e23'), warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(find.text('Top Trending Stocks'), findsOneWidget, reason: 'Back returns to Home');
    await tester.tap(key('64e82b9d-773c-4c0b-a34c-3a45ad9497ec'));
    await tester.pumpAndSettle();
    expect(find.text('Statistics'), findsWidgets, reason: 'the AAPL row opens Live Chart');
    await tester.tap(key('c96c0131-85a7-40d1-8e67-a5d611b92e23'), warnIfMissed: false);
    await tester.pumpAndSettle();
    await tester.tap(key('b3f154ff-470e-4aa2-a104-54ad3a952bb0'));
    await tester.pumpAndSettle();
    expect(find.text('Bank Transfer'), findsOneWidget, reason: 'Wallet opens Deposit');
    NavigatorState navigator() => tester.state<NavigatorState>(find.byType(Navigator).first);
    expect(navigator().canPop(), isFalse, reason: 'Wallet switches tabs: Deposit is the only route');
    await tester.tap(key('e5286a0c-d21c-49e9-aee2-115c70832f45'));
    await tester.pumpAndSettle();
    expect(find.text('Statistics'), findsWidgets, reason: 'Chart from Deposit');
    await tester.tap(key('c96c0131-85a7-40d1-8e67-a5d611b92e23'), warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(find.text('Bank Transfer'), findsOneWidget, reason: 'Back from Live Chart returns to Deposit');
    await tester.tap(key('636c1e80-5a5b-477b-8ef8-2e8451705dd9'), warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(find.text('Top Trending Stocks'), findsOneWidget, reason: 'Back on the Deposit tab returns to the Home tab');
    expect(navigator().canPop(), isFalse, reason: 'the Home tab is the only route');
    await tester.tap(key('b3f154ff-470e-4aa2-a104-54ad3a952bb0'));
    await tester.pumpAndSettle();
    await tester.tap(key('6296c3b0-a205-45b4-bd7f-31b4295e4af4'));
    await tester.pumpAndSettle();
    expect(find.text('Top Trending Stocks'), findsOneWidget, reason: 'the Home item switches to the Home tab');
    expect(navigator().canPop(), isFalse, reason: 'switching tabs never piles up routes');
    await tester.tap(key('a7b0f98e-f775-4945-a7a5-c130a9632029'));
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
    final periods = {"1D":{"box":"c00c01c3-758b-4b31-a4df-8e564c9dd00c","label":"a643610c-336c-4c73-a9a9-2bab21f7678c"},"5D":{"box":"e0b27ab4-bcb3-4196-b23f-1fe2524579bc","label":"c20be161-76a7-4d60-8682-37dd076824fd"},"1M":{"box":"eda6f359-cc45-4cc2-87d2-a28299ef170e","label":"e70ba731-088c-40aa-9562-f87cb073e06f"},"6M":{"box":"f27bd316-1b02-462e-b30a-81d4c74f9843","label":"82968a21-4a84-49da-a3b0-6bc615368c1e"},"YTD":{"box":"288d95bd-8c41-4af0-a2f1-ebfb20fca7e2","label":"73e26d90-1d9f-4996-bffd-0e628686b5a1"},"1Y":{"box":"d1974ab5-aa05-44b9-b1f3-d459bbdde9f0","label":"fa89b7b9-9f6e-412e-9b0f-48c92fdcb4fc"}};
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

    final methods = {"bank":"1698b91f-02b4-4e2e-b12b-58304667082b","bni":"45d5b117-ab65-4774-8ce6-aa25e4e215aa","mandiri":"5ccb83cd-5898-492d-938c-73149f9a0a6f","mandiri2":"03db9b5e-1b13-4432-b056-b5bf24fe35f0"};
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
