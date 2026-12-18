import 'package:flutter/material.dart';

import '../vectors.dart';

/// Component MethodCard
class MethodCardWidget extends StatelessWidget {
  const MethodCardWidget({
    super.key,
    this.badgeColor = const Color(0xFFF15A24),
    this.glyph = 'B',
    this.glyphColor = const Color(0xFFFFFFFF),
    this.title = 'BNI Virtual Account',
  });

  final Color badgeColor;
  final String glyph;
  final Color glyphColor;
  final String title;

  @override
  Widget build(BuildContext context) {
    return Container(
      key: const ValueKey('vf:c443'),
      decoration: BoxDecoration(
        color: const Color(0xFFFFFFFF),
        borderRadius: BorderRadius.circular(12.0),
        boxShadow: [BoxShadow(
          color: const Color(0x0D000000),
          blurRadius: 16.0,
          offset: Offset(0.0, 4.0),
        )],
      ),
      child: Stack(
        key: const ValueKey('vf:c444'),
        children: [
          Container(
            key: const ValueKey('vf:c445'),
            padding: const EdgeInsets.fromLTRB(15.0, 15.0, 48.0, 12.0),
            child: Row(
              key: const ValueKey('vf:c448'),
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: 14.0,
              children: [
                Container(
                  key: const ValueKey('vf:c449'),
                  width: 42.0,
                  padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 10.0),
                  decoration: BoxDecoration(
                    color: badgeColor,
                    borderRadius: BorderRadius.circular(21.0),
                  ),
                  child: Column(
                    key: const ValueKey('vf:c450'),
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Container(
                        key: const ValueKey('vf:c452'),
                        alignment: Alignment.topCenter,
                        padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 0.4),
                        margin: const EdgeInsets.fromLTRB(0.0, 10.0, 0.0, 0.0),
                        child: Text(
                          glyph,
                          key: const ValueKey('vf:c453'),
                          style: TextStyle(fontSize: 18.0, fontWeight: FontWeight.w800, color: glyphColor, fontFamily: 'Avenir Next', height: 1.2),
                          textAlign: TextAlign.center,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ],
                  ),
                ),
                Expanded(
                  key: const ValueKey('vf:c454'),
                  child: Container(
                    key: const ValueKey('vf:c455'),
                    child: Column(
                      key: const ValueKey('vf:c456'),
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      spacing: 7.0,
                      children: [
                        Container(
                          key: const ValueKey('vf:c457'),
                          width: 220.0,
                          alignment: Alignment.topLeft,
                          padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 4.0),
                          child: Text(
                            title,
                            key: const ValueKey('vf:c458'),
                            style: TextStyle(fontSize: 15.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                          ),
                        ),
                        Container(
                          key: const ValueKey('vf:c459'),
                          width: 170.0,
                          alignment: Alignment.topLeft,
                          child: Text(
                            'Manually transfer the money to\nFastrade from your bank',
                            key: const ValueKey('vf:c460'),
                            style: TextStyle(fontSize: 11.0, color: const Color(0xFF6B6E73), fontFamily: 'Avenir Next', height: 1.45),
                          ),
                        ),
                        Container(
                          key: const ValueKey('vf:c461'),
                          width: 120.0,
                          alignment: Alignment.topLeft,
                          padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 4.0),
                          child: Text(
                            '⚡ Instan | Free',
                            key: const ValueKey('vf:c462'),
                            style: TextStyle(fontSize: 10.0, color: const Color(0xFFA0A6AC), fontFamily: 'Avenir Next', height: 1.2),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
          Positioned(
            key: const ValueKey('vf:c446'),
            top: 44.0,
            right: 26.0,
            width: 12.0,
            height: 22.0,
            child: CustomPaint(
              key: const ValueKey('vf:c447'),
              size: const Size(12.0, 22.0),
              painter: VectorPainter(
                path: Path()..moveTo(1.0, 1.0)..lineTo(11.0, 11.0)..lineTo(1.0, 21.0),
                stroke: const Color(0xFF1131A3),
                strokeWidth: 2.0,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
