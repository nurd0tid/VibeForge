import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sharefin/vibeforge/pages/deposit_page.dart';
import 'package:sharefin/vibeforge/pages/home_page2.dart';
import 'package:sharefin/vibeforge/pages/live_chart_page.dart';

// Records where every Builder widget (ValueKey 'vf:<id>') and every Text lands, per page and screen width,
// and a golden image of each, so two generations can be compared exactly.
void main() {
  final pages = <String, Widget Function()>{
    'home': () => const HomePage2(),
    'live_chart': () => const LiveChartPage(),
    'deposit': () => const DepositPage(),
  };
  final out = <String, Map<String, List<double>>>{};
  for (final width in [320.0, 375.0, 430.0]) {
    for (final entry in pages.entries) {
      testWidgets('${entry.key} at $width', (tester) async {
        tester.view.physicalSize = Size(width * 2, 812 * 2);
        tester.view.devicePixelRatio = 2;
        addTearDown(tester.view.reset);
        await tester.pumpWidget(MaterialApp(debugShowCheckedModeBanner: false, home: entry.value()));
        await tester.pump();
        final rects = <String, List<double>>{};
        for (final element in find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key as ValueKey<String>).value.startsWith('vf:')).evaluate()) {
          final box = element.renderObject;
          if (box is! RenderBox || !box.hasSize) continue;
          final o = box.localToGlobal(Offset.zero);
          rects[(element.widget.key as ValueKey<String>).value] = [o.dx, o.dy, box.size.width, box.size.height];
        }
        var i = 0;
        for (final element in find.byType(Text).evaluate()) {
          final box = element.renderObject as RenderBox;
          final o = box.localToGlobal(Offset.zero);
          rects['text:${i++}:${(element.widget as Text).data}'] = [o.dx, o.dy, box.size.width, box.size.height];
        }
        out['${entry.key}@$width'] = rects;
        await expectLater(find.byType(MaterialApp), matchesGoldenFile('goldens/${entry.key}_${width.toInt()}.png'));
      });
    }
  }
  tearDownAll(() => File(Platform.environment['GEOMETRY_OUT']!).writeAsStringSync(jsonEncode(out)));
}
