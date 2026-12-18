import 'package:flutter/material.dart';

import 'price_format.dart';

/// StockTicker: hand-written by the developer. Tapping it toggles a watch star (local state), with fictional prices.
class StockTicker extends StatefulWidget {
  const StockTicker({super.key, this.symbol = '', this.price = 0.0});

  final String symbol;
  final double price;

  @override
  State<StockTicker> createState() => _StockTickerState();
}

class _StockTickerState extends State<StockTicker> {
  bool _watched = false;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      onTap: () => setState(() => _watched = !_watched),
      leading: Icon(_watched ? Icons.star : Icons.star_border, semanticLabel: _watched ? 'Watched' : 'Not watched'),
      title: Text(widget.symbol),
      trailing: Text(formatPrice(widget.price)),
    );
  }
}
