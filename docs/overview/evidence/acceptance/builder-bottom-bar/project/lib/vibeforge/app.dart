import 'package:flutter/material.dart';

import 'nav_bar.dart';
import 'pages/activity_page.dart';
import 'pages/home_page.dart';
import 'pages/legacy_page.dart';

/// Bottom bar demo
class VibeForgeApp extends StatelessWidget {
  const VibeForgeApp({super.key});

  static const startRoute = '/';

  /// The page for a named route, or null when the route is unknown.
  /// Page parameters come from navigation arguments, or from the query of a URL such as /detail?id=3.
  static Widget? pageFor(String? name, [Object? arguments]) {
    final uri = Uri.tryParse(name ?? '');
    if (uri == null) return null;
    return switch (uri.path) {
      HomePage.routeName => const NavBarShell(initialRoute: HomePage.routeName),
      ActivityPage.routeName => const NavBarShell(initialRoute: ActivityPage.routeName),
      LegacyPage.routeName => const LegacyPage(),
      _ => null,
    };
  }

  static Route<void>? _route(RouteSettings settings) {
    final page = pageFor(settings.name, settings.arguments);
    if (page == null) return null;
    return MaterialPageRoute<void>(settings: settings, builder: (_) => page);
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Bottom bar demo',
      theme: ThemeData(colorSchemeSeed: Colors.indigo),
      initialRoute: startRoute,
      onGenerateRoute: _route,
      onGenerateInitialRoutes: (initial) => [
        _route(RouteSettings(name: initial)) ?? _route(const RouteSettings(name: startRoute))!,
      ],
    );
  }
}
