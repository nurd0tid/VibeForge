import 'package:flutter/material.dart';

/// Home (/)
class HomePage extends StatelessWidget {
  const HomePage({super.key});

  static const routeName = '/';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const ValueKey('vf:c2'),
      appBar: AppBar(
        title: Text('Finance'),
      ),
      body: SafeArea(child: Column(
        key: const ValueKey('vf:c3'),
        children: [
          Text(
            'Welcome to Finance',
            key: const ValueKey('vf:c4'),
            style: TextStyle(fontSize: 14.0),
          ),
        ],
      )),
    );
  }
}
