import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:finance_manual/vibeforge/app.dart';
import 'package:finance_manual/vibeforge/charts.dart';

import '../tool/price_fixture.dart';
import 'fixture_client.dart';
import 'real_fonts.dart';

// IDs the Builder gave the widgets made in the GUI (ValueKey('vf:<id>') in the generated code; a repeated widget's
// key adds its item index).
Finder key(String id) => find.byKey(ValueKey('vf:$id'));

Future<void> phone(WidgetTester tester, Widget app) async {
  tester.view.physicalSize = const Size(375, 812);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(app);
  await tester.pumpAndSettle();
}

Future<void> tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

/// Lets a snack bar run its course so it does not cover the next tap.
Future<void> dismissSnackBar(WidgetTester tester) async {
  await tester.pump(const Duration(seconds: 5));
  await tester.pumpAndSettle();
}

const series = {
  '1D': [
    112.0,
    118.0,
    116.0,
    124.0,
    131.0,
    127.0,
    121.0,
    119.0,
    123.0,
    128.0,
    126.0,
    133.0,
    137.0,
    134.0,
    139.0,
    145.0,
  ],
  '5D': [
    140.0,
    136.0,
    138.0,
    131.0,
    127.0,
    129.0,
    124.0,
    126.0,
    121.0,
    125.0,
    129.0,
    127.0,
    132.0,
    130.0,
    128.0,
    129.0,
  ],
  '1M': [
    98.0,
    104.0,
    101.0,
    109.0,
    115.0,
    112.0,
    118.0,
    121.0,
    117.0,
    124.0,
    120.0,
    127.0,
    125.0,
    131.0,
    129.0,
    133.0,
  ],
  '6M': [
    84.0,
    88.0,
    95.0,
    91.0,
    99.0,
    106.0,
    103.0,
    111.0,
    108.0,
    116.0,
    121.0,
    118.0,
    124.0,
    129.0,
    126.0,
    132.0,
  ],
  'YTD': [
    76.0,
    81.0,
    79.0,
    88.0,
    93.0,
    90.0,
    97.0,
    104.0,
    101.0,
    110.0,
    115.0,
    112.0,
    120.0,
    124.0,
    127.0,
    129.0,
  ],
  '1Y': [
    61.0,
    66.0,
    72.0,
    70.0,
    79.0,
    85.0,
    83.0,
    92.0,
    98.0,
    95.0,
    104.0,
    111.0,
    108.0,
    117.0,
    123.0,
    129.0,
  ],
};
const tabs = {
  "1D": "11125052-c6e2-4651-9402-d6d33dd74f7c",
  "5D": "2c3b158e-0181-4922-aceb-bb106f82c33e",
  "1M": "3c56458d-7dad-4635-ad6c-9646b2b4a095",
  "6M": "2706e4fc-6ae1-4c43-aa86-0cf3220546c1",
  "YTD": "15b91cf8-1df6-470a-b7c0-0e732e1cb350",
  "1Y": "c6ed0a14-5a0d-4854-b968-cc90595c54c6",
};

void main() {
  setUpAll(loadRealFonts);

  testWidgets(
    'the app theme is light, seeded with the brand blue, and uses the bundled Work Sans',
    (tester) async {
      useFixture();
      await phone(tester, const VibeForgeApp());
      final app = tester.widget<MaterialApp>(find.byType(MaterialApp));
      expect(app.themeMode, ThemeMode.light);
      expect(app.theme?.textTheme.bodyMedium?.fontFamily, 'Work Sans');
      expect(app.darkTheme?.brightness, Brightness.dark);
      expect(
        DefaultTextStyle.of(tester.element(find.text('Top Trending Stocks')))
            .style
            .fontFamily,
        'Work Sans',
      );
    },
  );

  testWidgets(
    'the trending list loads from the fixture API; real taps switch tabs, keep tab state and show demo notices',
    (tester) async {
      final requests = useFixture();
      tester.view.physicalSize = const Size(375, 812);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(const VibeForgeApp());
      expect(
        find.byType(CircularProgressIndicator),
        findsOneWidget,
        reason: 'the list shows progress while prices load',
      );
      await tester.pumpAndSettle();
      expect(requests, [
        '$fixtureOrigin/v1/trending',
      ], reason: 'one request, to the local fixture');
      NavigatorState navigator() =>
          tester.state<NavigatorState>(find.byType(Navigator).first);
      for (final text in [
        'Welcome Yunus 👋',
        'Total investment',
        '\$89,589.00',
        'Today’s Market',
        'Dow Jones',
        'Nasdaq',
        'AAPL',
        'Apple Inc',
        '\$152.87',
        '+1.45%',
        'GOOG',
        'Google Inc',
        '\$2,899.34',
        '+0.78%',
        'AMZN',
        'Amazon',
        '\$3,245.12',
        '-0.34%',
      ]) {
        expect(find.text(text), findsOneWidget, reason: text);
      }
      expect(
        tester.widget<Text>(find.text('+1.45%')).style?.color,
        const Color(0xFF16A34A),
        reason: 'a rising stock is green',
      );
      expect(
        tester.widget<Text>(find.text('-0.34%')).style?.color,
        const Color(0xFFEF4444),
        reason: 'a falling stock is red',
      );
      expect(
        key('9298fe81-c524-4224-957b-d1407c7213fb:3'),
        findsNothing,
        reason: 'one row per fixture stock',
      );
      // Each row's sparkline is a compact chart, rising and green or falling and red with the stock's direction.
      LineChartView spark(int row) => tester.widget<LineChartView>(
        find.descendant(
          of: key('9298fe81-c524-4224-957b-d1407c7213fb:$row'),
          matching: find.byType(LineChartView),
        ),
      );
      expect(spark(0).values, [3.0, 4.0, 3.6, 5.0, 4.7, 6.2, 5.8, 7.4]);
      expect(spark(0).lineColor, const Color(0xFF16A34A));
      expect(spark(2).values, [7.4, 6.3, 6.6, 5.2, 5.6, 4.2, 4.5, 3.0]);
      expect(spark(2).lineColor, const Color(0xFFEF4444));
      expect(
        tester.getSize(
          find.descendant(
            of: key('9298fe81-c524-4224-957b-d1407c7213fb:0'),
            matching: find.byType(LineChartView),
          ),
        ),
        const Size(56, 28),
      );
      // The avatar is the bundled original image.
      expect(
        find.byWidgetPredicate(
          (widget) =>
              widget is Image &&
              widget.image is AssetImage &&
              (widget.image as AssetImage).assetName ==
                  'assets/vibeforge/aae3607983d3c307.png',
        ),
        findsOneWidget,
      );

      await tap(tester, key('9298fe81-c524-4224-957b-d1407c7213fb:0'));
      expect(
        key('53a5bb78-b147-46d6-b541-61e97bd9eaf8'),
        findsOneWidget,
        reason: 'the AAPL row opens the Live Chart tab',
      );
      expect(
        navigator().canPop(),
        isFalse,
        reason: 'a tab switch pushes no route',
      );
      await tap(tester, key('c85a116c-3612-481a-9629-7946cad31529'));
      expect(
        find.text('Top Trending Stocks'),
        findsOneWidget,
        reason: 'back returns to the Home tab',
      );

      await tap(tester, key('9298fe81-c524-4224-957b-d1407c7213fb:2'));
      await tap(tester, key('87e98ae9-2e11-47da-a79d-37c8d68e65c6'));
      expect(find.text('Demo only: no real trade is made.'), findsOneWidget);
      await dismissSnackBar(tester);

      // Tab state: the period chosen on Live Chart survives a visit to another tab.
      await tap(tester, key(tabs['1Y']!));
      expect(
        tester
            .widget<LineChartView>(key('6845e8d2-461c-4cfb-9fd2-50260dccb815'))
            .values,
        series['1Y'],
      );
      await tap(tester, key('8510f361-07a4-4c43-b1c8-a76cbbd31acc'));
      expect(
        find.text('Top Trending Stocks'),
        findsOneWidget,
        reason: 'the Home item switches to Home',
      );
      await tap(tester, key('7f14993f-a1d2-47f6-9aae-12203a20b330'));
      expect(
        tester
            .widget<LineChartView>(key('6845e8d2-461c-4cfb-9fd2-50260dccb815'))
            .values,
        series['1Y'],
        reason: 'the Live Chart tab kept its period',
      );
      await tap(tester, key(tabs['1D']!));

      await tap(tester, key('9cba8e03-3799-4d27-8339-c2e16622e1e5'));
      expect(
        find.text('Bank Transfer'),
        findsOneWidget,
        reason: 'Wallet opens Deposit',
      );
      expect(
        navigator().canPop(),
        isFalse,
        reason: 'tab switches never pile up routes',
      );
      await tap(tester, key('7f14993f-a1d2-47f6-9aae-12203a20b330'));
      expect(
        key('53a5bb78-b147-46d6-b541-61e97bd9eaf8'),
        findsOneWidget,
        reason: 'Chart from Deposit',
      );
      await tap(tester, key('9cba8e03-3799-4d27-8339-c2e16622e1e5'));
      await tap(tester, key('e39fa8d3-e86d-46a2-b19b-e90a30a04855'));
      expect(
        find.text('Top Trending Stocks'),
        findsOneWidget,
        reason: 'Deposit back goes to the Home tab',
      );
      expect(navigator().canPop(), isFalse);

      await tap(tester, key('8b2a279d-1b8e-4f54-bcff-65514f9a4841'));
      expect(
        find.text('Profile is not part of this demo app.'),
        findsOneWidget,
      );
      await dismissSnackBar(tester);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'a failed price request leaves the trending list empty without an error',
    (tester) async {
      final requests = useFixture(status: 503);
      await phone(tester, const VibeForgeApp());
      expect(requests, hasLength(1));
      expect(find.text('Top Trending Stocks'), findsOneWidget);
      expect(find.text('AAPL'), findsNothing);
      expect(find.byType(CircularProgressIndicator), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'period tabs are page state: the chart series and the chosen tab follow real taps',
    (tester) async {
      useFixture();
      await phone(tester, themed('/live-chart'));
      List<double> shown() =>
          tester.widget<LineChartView>(find.byType(LineChartView)).values;
      void expectPeriod(String period) {
        expect(shown(), series[period], reason: 'the chart shows $period');
        for (final entry in tabs.entries) {
          final chosen = entry.key == period;
          final box = tester.widget<Container>(
            find.descendant(
              of: key(entry.value),
              matching: key('96023082-bbe4-430a-beb0-24d1dd18bc10'),
            ),
          );
          final text = tester.widget<Text>(
            find.descendant(
              of: key(entry.value),
              matching: key('6887acaa-6bd4-46ca-8a78-f8439861798b'),
            ),
          );
          expect(
            (box.decoration as BoxDecoration?)?.color,
            chosen ? const Color(0xFF2B2D2E) : isNull,
            reason: '${entry.key} fill while $period',
          );
          expect(
            text.style?.color,
            chosen ? const Color(0xFFFFFFFF) : const Color(0xFF0B0B0F),
            reason: '${entry.key} text while $period',
          );
          expect(text.data, entry.key);
        }
      }

      expectPeriod('1D');
      for (final period in ['5D', '1M', '6M', 'YTD', '1Y', '1D']) {
        await tap(tester, key(tabs[period]!));
        expectPeriod(period);
      }
      // A tap on the chart marks the nearest point and shows its value.
      await tester.tapAt(
        tester.getTopLeft(find.byType(LineChartView)) + const Offset(2, 100),
      );
      await tester.pumpAndSettle();
      expect(
        find.text('\$112.00'),
        findsOneWidget,
        reason: 'the first 1D value',
      );
      await tap(tester, key(tabs['1Y']!));
      expect(
        find.byKey(const ValueKey('vf-chart-value')),
        findsNothing,
        reason: 'a new series clears the marker',
      );
      // Statistics, News, Risk and Exchange: the selected tab's view only; the statistics rows have their icons.
      expect(
        tester.widget<TabBar>(find.byType(TabBar)).isScrollable,
        isTrue,
        reason: "four tabs scroll instead of clipping their labels",
      );
      expect(find.byIcon(Icons.account_balance), findsOneWidget);
      expect(find.byIcon(Icons.bar_chart), findsOneWidget);
      await tap(
        tester,
        find.descendant(of: find.byType(TabBar), matching: find.text('News')),
      );
      expect(find.text('No news for this demo stock today.'), findsOneWidget);
      expect(find.text('Market Cap'), findsNothing);
      await tap(
        tester,
        find.descendant(
          of: find.byType(TabBar),
          matching: find.text('Exchange'),
        ),
      );
      expect(
        find.text('Listed on a fictional exchange for this demo.'),
        findsOneWidget,
      );
      await tap(
        tester,
        find.descendant(
          of: find.byType(TabBar),
          matching: find.text('Statistics'),
        ),
      );
      expect(find.text('Market Cap'), findsOneWidget);
      // The Buy button is a real button with the design's fill, radius and height.
      final buy = tester.widget<FilledButton>(
        key('87e98ae9-2e11-47da-a79d-37c8d68e65c6'),
      );
      expect(
        buy.style?.backgroundColor?.resolve(<WidgetState>{}),
        const Color(0xFF0038FF),
      );
      expect(
        tester.getSize(key('87e98ae9-2e11-47da-a79d-37c8d68e65c6')).height,
        50,
      );
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'dark mode: the page, cards and text take the dark values of the theme colors',
    (tester) async {
      useFixture();
      await phone(tester, themed('/', mode: ThemeMode.dark));
      expect(
        tester.widget<Scaffold>(find.byType(Scaffold).first).backgroundColor,
        const Color(0xFF0F1115),
      );
      expect(
        tester.widget<Text>(find.text('Top Trending Stocks')).style?.color,
        const Color(0xFFF2F4F7),
      );
      // A new app, so the Navigator starts on Deposit.
      await tester.pumpWidget(const SizedBox());
      await phone(tester, themed('/deposit', mode: ThemeMode.dark));
      final card = tester.widget<Container>(
        find.descendant(
          of: key(
            {
              "bank": "de396e05-4e6d-4436-bda7-dbe258bdf5d2",
              "bni": "65b9a5d0-0e70-482e-984d-de5cbc76ead3",
              "mandiri": "87cd5fb6-6c62-496c-8f3c-eabcf1933467",
              "bri": "7844791c-8a70-43a3-9a6f-0834b212c77b",
            }['bni']!,
          ),
          matching: key('141c7d30-5f92-49d7-ba13-379297115e13'),
        ),
      );
      expect((card.decoration as BoxDecoration).color, const Color(0xFF171A20));
      expect(
        ((card.decoration as BoxDecoration).border as Border).top.color,
        const Color(0xFF2A2E36),
      );
      expect(
        tester.widget<Text>(find.text('BNI Virtual Account')).style?.color,
        const Color(0xFFF2F4F7),
      );
    },
  );

  testWidgets(
    'deposit methods are page state chosen by real taps, with a demo notice and no payment',
    (tester) async {
      useFixture();
      await phone(tester, themed('/deposit'));
      const cards = {
        "bank": "de396e05-4e6d-4436-bda7-dbe258bdf5d2",
        "bni": "65b9a5d0-0e70-482e-984d-de5cbc76ead3",
        "mandiri": "87cd5fb6-6c62-496c-8f3c-eabcf1933467",
        "bri": "7844791c-8a70-43a3-9a6f-0834b212c77b",
      };
      void expectMethod(String method) {
        for (final entry in cards.entries) {
          final box = tester.widget<Container>(
            find.descendant(
              of: key(entry.value),
              matching: key('141c7d30-5f92-49d7-ba13-379297115e13'),
            ),
          );
          final border = (box.decoration as BoxDecoration).border as Border;
          final chosen = entry.key == method;
          expect(
            border.top.color,
            chosen ? const Color(0xFF4160D7) : const Color(0xFFEEF0F3),
            reason: '${entry.key} while $method',
          );
          expect(border.top.width, chosen ? 2.0 : 1.0);
        }
      }

      for (final title in [
        'Bank Transfer',
        'BNI Virtual Account',
        'Mandiri Virtual Account',
        'BRI Virtual Account',
      ]) {
        expect(
          find.text(title),
          findsOneWidget,
          reason: 'each method once: $title',
        );
      }
      expectMethod('bank');
      await tap(tester, key(cards['bni']!));
      expectMethod('bni');
      expect(
        find.text('Demo only: BNI Virtual Account chosen. No money moves.'),
        findsOneWidget,
      );
      await dismissSnackBar(tester);
      await tap(tester, key(cards['bri']!));
      expectMethod('bri');
      await dismissSnackBar(tester);
      await tap(tester, key(cards['bank']!));
      expectMethod('bank');
      await dismissSnackBar(tester);
      expect(tester.takeException(), isNull);
    },
  );
}
