import 'package:finance_manual/vibeforge/api_calls.dart';
import 'package:finance_manual/vibeforge/app.dart';
import 'package:finance_manual/vibeforge/app_colors.dart';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import '../tool/price_fixture.dart';

/// Serves the fixture's fictional prices to the app's API client, as tool/price_fixture.dart does over HTTP.
/// Returns the URLs the app asked for.
List<String> useFixture({int status = 200}) {
  final requests = <String>[];
  apiClient = MockClient((request) async {
    requests.add(request.url.toString());
    if (status != 200) return http.Response('{"error":"unavailable"}', status);
    return http.Response(
      trendingJson,
      200,
      headers: {'content-type': 'application/json; charset=utf-8'},
    );
  });
  return requests;
}

/// A page of the app with its theme: the brand seed color, Work Sans and the theme colors, in light or dark mode.
Widget themed(String route, {ThemeMode mode = ThemeMode.light}) => MaterialApp(
  theme: ThemeData(
    colorSchemeSeed: const Color(0xFF0038FF),
    fontFamily: 'Work Sans',
    extensions: const [AppColors.light],
  ),
  darkTheme: ThemeData(
    colorSchemeSeed: const Color(0xFF0038FF),
    brightness: Brightness.dark,
    fontFamily: 'Work Sans',
    extensions: const [AppColors.dark],
  ),
  themeMode: mode,
  home: VibeForgeApp.pageFor(route),
);
