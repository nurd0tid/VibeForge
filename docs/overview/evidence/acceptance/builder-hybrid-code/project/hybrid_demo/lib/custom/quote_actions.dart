import 'package:flutter/material.dart';

import 'price_format.dart';

/// fetchQuote: hand-written by the developer. Fictional, deterministic quotes; no network and no real market data.
Future<String> fetchQuote(BuildContext context, {String symbol = ''}) async {
  await Future<void>.delayed(const Duration(milliseconds: 300));
  const quotes = {'AAPL': 152.87, 'MSFT': 331.21, 'GOOG': 2899.34};
  final price = quotes[symbol];
  return price == null ? 'No demo quote for $symbol' : '$symbol ${formatPrice(price)} (demo data)';
}
