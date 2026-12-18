import 'package:flutter/material.dart';

/// Component Tab
class TabWidget extends StatelessWidget {
  const TabWidget({
    super.key,
    this.label = 'Risk',
  });

  final String label;

  @override
  Widget build(BuildContext context) {
    return Container(
      key: const ValueKey('vf:c342'),
      width: 93.0,
      padding: const EdgeInsets.fromLTRB(0.0, 9.0, 0.0, 8.0),
      decoration: BoxDecoration(
        color: const Color(0xFFF5F7F9),
        borderRadius: BorderRadius.circular(8.0),
      ),
      child: Column(
        key: const ValueKey('vf:c343'),
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 10.0,
        children: [
          Container(
            key: const ValueKey('vf:c344'),
            alignment: Alignment.topCenter,
            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.2),
            child: Text(
              label,
              key: const ValueKey('vf:c345'),
              style: TextStyle(fontSize: 14.0, fontWeight: FontWeight.w500, color: const Color(0xFF9DA3A8), fontFamily: 'Avenir Next', height: 1.2),
              textAlign: TextAlign.center,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ],
      ),
    );
  }
}
