import 'package:flutter/material.dart';

import 'pages/activity_page.dart';
import 'pages/home_page.dart';

/// The navigation bar tabs, in bar order.
class NavBarShell extends StatefulWidget {
  const NavBarShell({super.key, required this.initialRoute});

  /// The route of the tab shown first.
  final String initialRoute;

  static const routes = <String>[HomePage.routeName, ActivityPage.routeName];

  static _NavBarShellState? _active;

  /// Switches to the tab for [route] and closes the pages opened above the shell.
  /// Returns false when [route] is not a tab or no shell is showing, so the caller can open the shell instead.
  static bool go(BuildContext context, String route) {
    final index = routes.indexOf(route);
    final shell = _active;
    if (index < 0 || shell == null || !shell.mounted) return false;
    shell._select(index);
    Navigator.of(context).popUntil((open) => routes.contains(open.settings.name) || open.isFirst);
    return true;
  }

  @override
  State<NavBarShell> createState() => _NavBarShellState();
}

class _NavBarShellState extends State<NavBarShell> {
  late int _index = NavBarShell.routes.indexOf(widget.initialRoute).clamp(0, NavBarShell.routes.length - 1);

  @override
  void initState() {
    super.initState();
    NavBarShell._active = this;
  }

  @override
  void dispose() {
    if (identical(NavBarShell._active, this)) NavBarShell._active = null;
    super.dispose();
  }

  void _select(int index) {
    if (index != _index) setState(() => _index = index);
  }

  @override
  Widget build(BuildContext context) {
    // Each tab page draws its own bar; its items navigate to the tabs.
    return IndexedStack(index: _index, children: const [HomePage(), ActivityPage()]);
  }
}
