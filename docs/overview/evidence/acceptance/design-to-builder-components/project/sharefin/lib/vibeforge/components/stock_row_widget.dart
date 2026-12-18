import 'package:flutter/material.dart';

/// Component StockRow
class StockRowWidget extends StatelessWidget {
  const StockRowWidget({
    super.key,
    this.logo = 'A',
    this.ticker = 'AAPL',
    this.company = 'Apple Inc',
    this.price = '\$152.87',
    this.change = '+1.45%',
  });

  final String logo;
  final String ticker;
  final String company;
  final String price;
  final String change;

  @override
  Widget build(BuildContext context) {
    return Container(
      key: const ValueKey('vf:c124'),
      padding: const EdgeInsets.fromLTRB(14.0, 13.0, 23.0, 16.0),
      decoration: BoxDecoration(
        color: const Color(0xFFF5F7F9),
        borderRadius: BorderRadius.circular(10.0),
      ),
      child: Row(
        key: const ValueKey('vf:c125'),
        spacing: 16.0,
        children: [
          Container(
            key: const ValueKey('vf:c126'),
            width: 30.0,
            alignment: Alignment.topCenter,
            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 1.2),
            child: Text(
              logo,
              key: const ValueKey('vf:c127'),
              style: TextStyle(fontSize: 24.0, fontWeight: FontWeight.w800, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
              textAlign: TextAlign.center,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
          Expanded(
            key: const ValueKey('vf:c128'),
            child: Container(
              key: const ValueKey('vf:c129'),
              child: Column(
                key: const ValueKey('vf:c130'),
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                spacing: 3.0,
                children: [
                  Container(
                    key: const ValueKey('vf:c131'),
                    width: 70.0,
                    alignment: Alignment.topLeft,
                    padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                    child: Text(
                      ticker,
                      key: const ValueKey('vf:c132'),
                      style: TextStyle(fontSize: 16.0, fontWeight: FontWeight.w700, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  Container(
                    key: const ValueKey('vf:c133'),
                    width: 80.0,
                    alignment: Alignment.topLeft,
                    padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                    child: Text(
                      company,
                      key: const ValueKey('vf:c134'),
                      style: TextStyle(fontSize: 11.0, color: const Color(0xFF6B6E73), fontFamily: 'Avenir Next', height: 1.2),
                    ),
                  ),
                ],
              ),
            ),
          ),
          Container(
            key: const ValueKey('vf:c135'),
            child: Column(
              key: const ValueKey('vf:c136'),
              crossAxisAlignment: CrossAxisAlignment.end,
              mainAxisSize: MainAxisSize.min,
              spacing: 3.0,
              children: [
                Container(
                  key: const ValueKey('vf:c137'),
                  width: 90.0,
                  alignment: Alignment.topRight,
                  padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 4.0),
                  child: Text(
                    price,
                    key: const ValueKey('vf:c138'),
                    style: TextStyle(fontSize: 15.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                    textAlign: TextAlign.end,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                Container(
                  key: const ValueKey('vf:c139'),
                  width: 80.0,
                  alignment: Alignment.topRight,
                  padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                  child: Text(
                    change,
                    key: const ValueKey('vf:c140'),
                    style: TextStyle(fontSize: 11.0, color: const Color(0xFF16A34A), fontFamily: 'Avenir Next', height: 1.2),
                    textAlign: TextAlign.end,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
