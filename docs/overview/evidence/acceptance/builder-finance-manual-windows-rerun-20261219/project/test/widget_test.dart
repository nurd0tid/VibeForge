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
  "1D": "b7b54c92-5561-48a8-bda3-c32eb20d351f",
  "5D": "4a4ecc9c-9b38-4a88-a7fb-4fe0a7c23ce1",
  "1M": "2f470b69-94ee-4cea-aa79-4fd631ba9003",
  "6M": "c1e6fab6-dddc-45bb-bdd1-a51326832906",
  "YTD": "fe0d2a02-569b-463f-bd4d-90116bb6179e",
  "1Y": "74de9abe-8e4c-4fde-8b1f-6c4cf81ead87",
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
        DefaultTextStyle.of(
          tester.element(find.text('Top Trending Stocks')),
        ).style.fontFamily,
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
        key('c5f6e0fa-7879-45cc-b4b7-b8a9a7f138df:3'),
        findsNothing,
        reason: 'one row per fixture stock',
      );
      // Each row's sparkline is a compact chart, rising and green or falling and red with the stock's direction.
      LineChartView spark(int row) => tester.widget<LineChartView>(
        find.descendant(
          of: key('c5f6e0fa-7879-45cc-b4b7-b8a9a7f138df:$row'),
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
            of: key('c5f6e0fa-7879-45cc-b4b7-b8a9a7f138df:0'),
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

      await tap(tester, key('c5f6e0fa-7879-45cc-b4b7-b8a9a7f138df:0'));
      expect(
        key('31309fa9-640c-43fe-b2de-f4bc2fa59d2c'),
        findsOneWidget,
        reason: 'the AAPL row opens the Live Chart tab',
      );
      expect(
        navigator().canPop(),
        isFalse,
        reason: 'a tab switch pushes no route',
      );
      await tap(tester, key('4354fbff-6119-4734-9edf-6258c2348906'));
      expect(
        find.text('Top Trending Stocks'),
        findsOneWidget,
        reason: 'back returns to the Home tab',
      );

      await tap(tester, key('c5f6e0fa-7879-45cc-b4b7-b8a9a7f138df:2'));
      await tap(tester, key('205af239-9c88-47cd-895e-29f9a5a2831e'));
      expect(find.text('Demo only: no real trade is made.'), findsOneWidget);
      await dismissSnackBar(tester);

      // Tab state: the period chosen on Live Chart survives a visit to another tab.
      await tap(tester, key(tabs['1Y']!));
      expect(
        tester
            .widget<LineChartView>(key('20f1f681-0180-4bda-a262-fc40a08450d1'))
            .values,
        series['1Y'],
      );
      await tap(tester, key('41e6aaf7-fc34-468a-b6bf-e1a89349f07b'));
      expect(
        find.text('Top Trending Stocks'),
        findsOneWidget,
        reason: 'the Home item switches to Home',
      );
      await tap(tester, key('1a16580d-909b-4c03-ad17-7b1f4f263da4'));
      expect(
        tester
            .widget<LineChartView>(key('20f1f681-0180-4bda-a262-fc40a08450d1'))
            .values,
        series['1Y'],
        reason: 'the Live Chart tab kept its period',
      );
      await tap(tester, key(tabs['1D']!));

      await tap(tester, key('524b9ea1-7849-491b-9d96-7fc7c23d3ba6'));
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
      await tap(tester, key('1a16580d-909b-4c03-ad17-7b1f4f263da4'));
      expect(
        key('31309fa9-640c-43fe-b2de-f4bc2fa59d2c'),
        findsOneWidget,
        reason: 'Chart from Deposit',
      );
      await tap(tester, key('524b9ea1-7849-491b-9d96-7fc7c23d3ba6'));
      await tap(tester, key('4f241cf6-319c-4eae-9588-101438c7a169'));
      expect(
        find.text('Top Trending Stocks'),
        findsOneWidget,
        reason: 'Deposit back goes to the Home tab',
      );
      expect(navigator().canPop(), isFalse);

      await tap(tester, key('3aaa23ba-728f-4a20-be01-59338358a6ae'));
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
              matching: key('3c20c211-e6d5-4b61-a83a-e88d98321c55'),
            ),
          );
          final text = tester.widget<Text>(
            find.descendant(
              of: key(entry.value),
              matching: key('fca63155-996a-46b2-a698-afbb1e10e858'),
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
        key('205af239-9c88-47cd-895e-29f9a5a2831e'),
      );
      expect(
        buy.style?.backgroundColor?.resolve(<WidgetState>{}),
        const Color(0xFF0038FF),
      );
      expect(
        tester.getSize(key('205af239-9c88-47cd-895e-29f9a5a2831e')).height,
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
              "bank": "0cb0617e-6f13-4b37-ae56-764cbc822470",
              "bni": "ea9dfdd5-a80e-4acd-8ca4-cfb0948ddc26",
              "mandiri": "66277c16-2487-41a4-8faa-2a7c130e0431",
              "bri": "c454995e-e793-449b-aab6-0bad83d98973",
            }['bni']!,
          ),
          matching: key('475a7d25-ef45-44af-877c-390210e2c097'),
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
        "bank": "0cb0617e-6f13-4b37-ae56-764cbc822470",
        "bni": "ea9dfdd5-a80e-4acd-8ca4-cfb0948ddc26",
        "mandiri": "66277c16-2487-41a4-8faa-2a7c130e0431",
        "bri": "c454995e-e793-449b-aab6-0bad83d98973",
      };
      void expectMethod(String method) {
        for (final entry in cards.entries) {
          final box = tester.widget<Container>(
            find.descendant(
              of: key(entry.value),
              matching: key('475a7d25-ef45-44af-877c-390210e2c097'),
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
