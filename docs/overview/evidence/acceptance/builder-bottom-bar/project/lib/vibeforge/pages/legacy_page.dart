import 'package:flutter/material.dart';

import '../nav_bar.dart';

/// Legacy (/legacy)
class LegacyPage extends StatelessWidget {
  const LegacyPage({super.key});

  static const routeName = '/legacy';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const ValueKey('vf:legacyRoot'),
      body: SafeArea(child: Column(
        key: const ValueKey('vf:legacyColumn'),
        children: [
          Text(
            'Short legacy page',
            key: const ValueKey('vf:legacyText'),
            style: TextStyle(fontSize: 14.0),
          ),
          Container(
            key: const ValueKey('vf:legacyBar'),
            color: const Color(0xFF1E2F62),
            child: Row(
              key: const ValueKey('vf:lbRow'),
              mainAxisAlignment: MainAxisAlignment.spaceAround,
              children: [
                Expanded(
                  key: const ValueKey('vf:lbHomeSlot'),
                  child: ElevatedButton(
                    key: const ValueKey('vf:lbHome'),
                    onPressed: () {
                      if (!NavBarShell.go(context, '/')) {
                        Navigator.of(context).pushNamedAndRemoveUntil('/', (route) => false);
                      }
                    },
                    child: Text('Home tab'),
                  ),
                ),
                Expanded(
                  key: const ValueKey('vf:lbActivitySlot'),
                  child: ElevatedButton(
                    key: const ValueKey('vf:lbActivity'),
                    onPressed: () {
                      if (!NavBarShell.go(context, '/activity')) {
                        Navigator.of(context).pushNamedAndRemoveUntil('/activity', (route) => false);
                      }
                    },
                    child: Text('Activity tab'),
                  ),
                ),
              ],
            ),
          ),
        ],
      )),
    );
  }
}
