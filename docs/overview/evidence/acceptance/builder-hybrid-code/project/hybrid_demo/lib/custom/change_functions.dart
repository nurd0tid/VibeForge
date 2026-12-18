import 'package:flutter/material.dart';

import 'price_format.dart';

/// changeLabel: hand-written by the developer. Formats a fictional daily change for display.
String changeLabel({double change = 0.0}) {
  if (change == 0) return 'Unchanged today';
  final arrow = change > 0 ? '▲' : '▼';
  return '$arrow ${formatPrice(change.abs())} today (demo data)';
}

/// changeColor: hand-written by the developer. Green for a rise, red for a fall, grey when flat.
Color changeColor({double change = 0.0}) {
  if (change > 0) return const Color(0xFF16A34A);
  if (change < 0) return const Color(0xFFDC2626);
  return const Color(0xFF6B7280);
}
