import 'package:flutter/material.dart';

import '../vectors.dart';

/// Badges (/badges)
class BadgesPage extends StatelessWidget {
  const BadgesPage({super.key});

  static const routeName = '/badges';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const ValueKey('vf:c2'),
      backgroundColor: const Color(0xFFFFFFFF),
      body: Container(
        key: const ValueKey('vf:c3'),
        color: const Color(0xFFFFFFFF),
        child: Column(
          key: const ValueKey('vf:c4'),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(
              key: const ValueKey('vf:c5'),
              child: SingleChildScrollView(
                key: const ValueKey('vf:c6'),
                child: Column(
                  key: const ValueKey('vf:c7'),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      key: const ValueKey('vf:c8'),
                      padding: const EdgeInsets.fromLTRB(20.0, 40.0, 245.0, 0.0),
                      child: Row(
                        key: const ValueKey('vf:c9'),
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          CustomPaint(
                            key: const ValueKey('vf:c10'),
                            size: const Size(38.04, 36.18),
                            painter: VectorPainter(
                              path: Path()..moveTo(19.02, 0.0)..lineTo(23.72, 13.53)..lineTo(38.04, 13.82)..lineTo(26.63, 22.47)..lineTo(30.78, 36.18)..lineTo(19.02, 28.0)..lineTo(7.27, 36.18)..lineTo(11.41, 22.47)..lineTo(0.0, 13.82)..lineTo(14.32, 13.53)..close(),
                              fill: const Color(0xFFF5B301),
                            ),
                          ),
                          Spacer(
                            key: const ValueKey('vf:c11'),
                            flex: 40,
                          ),
                          CustomPaint(
                            key: const ValueKey('vf:c12'),
                            size: const Size(27.98, 32.0),
                            painter: VectorPainter(
                              path: Path()..moveTo(13.99, 1.0)..lineTo(26.98, 8.5)..lineTo(26.98, 23.5)..lineTo(13.99, 31.0)..lineTo(1.0, 23.5)..lineTo(1.0, 8.5)..close(),
                              stroke: const Color(0xFF0038FF),
                              strokeWidth: 2.0,
                            ),
                          ),
                        ],
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c13'),
                      alignment: Alignment.topLeft,
                      padding: const EdgeInsets.fromLTRB(19.0, 39.0, 0.0, 0.0),
                      child: CustomPaint(
                        key: const ValueKey('vf:c14'),
                        size: const Size(202.0, 2.0),
                        painter: VectorPainter(
                          path: Path()..moveTo(1.0, 1.0)..lineTo(201.0, 1.0),
                          stroke: const Color(0xFF232526),
                          strokeWidth: 2.0,
                          strokeCap: StrokeCap.butt,
                          dash: const [8.0, 4.0],
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c15'),
                      alignment: Alignment.topLeft,
                      padding: const EdgeInsets.fromLTRB(20.0, 39.0, 0.0, 0.0),
                      child: CustomPaint(
                        key: const ValueKey('vf:c16'),
                        size: const Size(59.06, 56.27),
                        painter: VectorPainter(
                          path: Path()..moveTo(29.53, 1.0)..lineTo(36.27, 21.73)..lineTo(58.06, 21.73)..lineTo(40.43, 34.54)..lineTo(47.17, 55.27)..lineTo(29.53, 42.46)..lineTo(11.9, 55.27)..lineTo(18.63, 34.54)..lineTo(1.0, 21.73)..lineTo(22.8, 21.73)..close(),
                          stroke: const Color(0xFF0038FF),
                          strokeWidth: 2.0,
                          strokeCap: StrokeCap.butt,
                          dash: const [6.0, 3.0],
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c17'),
                      alignment: Alignment.topLeft,
                      padding: const EdgeInsets.fromLTRB(20.0, 40.0, 0.0, 0.0),
                      child: Container(
                        key: const ValueKey('vf:c18'),
                        width: 200.0,
                        height: 80.0,
                        decoration: BoxDecoration(
                          color: const Color(0xFFFFFFFF),
                          borderRadius: BorderRadius.circular(12.0),
                          boxShadow: [BoxShadow(
                            color: const Color(0x664160D7),
                            blurRadius: 24.0,
                            offset: Offset(0.0, 12.0),
                          ), BoxShadow(
                            color: const Color(0x59000000),
                            blurRadius: 2.0,
                            offset: Offset(0.0, 1.0),
                          )],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
