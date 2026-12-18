import 'package:flutter/material.dart';

import '../nav_bar.dart';

/// Home (/)
class HomePage extends StatelessWidget {
  const HomePage({super.key});

  static const routeName = '/';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const ValueKey('vf:w2'),
      body: SafeArea(child: Column(
        key: const ValueKey('vf:w3'),
        children: [
          Text(
            'Welcome to Bottom bar demo',
            key: const ValueKey('vf:w4'),
            style: TextStyle(fontSize: 14.0),
          ),
          Text(
            'Short home page',
            key: const ValueKey('vf:homeText'),
            style: TextStyle(fontSize: 14.0),
          ),
        ],
      )),
      bottomNavigationBar: Material(
        key: const ValueKey('vf:homeBar'),
        color: const Color(0xFF1E2F62),
        child: SafeArea(top: false, child: Row(
          key: const ValueKey('vf:hbRow'),
          mainAxisAlignment: MainAxisAlignment.spaceAround,
          children: [
            Expanded(
              key: const ValueKey('vf:hbHomeSlot'),
              child: ElevatedButton(
                key: const ValueKey('vf:hbHome'),
                onPressed: () {
                  if (!NavBarShell.go(context, '/')) {
                    Navigator.of(context).pushNamedAndRemoveUntil('/', (route) => false);
                  }
                },
                child: Text('Home tab'),
              ),
            ),
            Expanded(
              key: const ValueKey('vf:hbActivitySlot'),
              child: ElevatedButton(
                key: const ValueKey('vf:hbActivity'),
                onPressed: () {
                  if (!NavBarShell.go(context, '/activity')) {
                    Navigator.of(context).pushNamedAndRemoveUntil('/activity', (route) => false);
                  }
                },
                child: Text('Activity tab'),
              ),
            ),
          ],
        )),
      ),
    );
  }
}
