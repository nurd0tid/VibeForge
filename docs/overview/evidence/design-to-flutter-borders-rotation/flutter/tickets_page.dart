import 'package:flutter/material.dart';

import '../vectors.dart';

/// Tickets (/tickets)
class TicketsPage extends StatelessWidget {
  const TicketsPage({super.key});

  static const routeName = '/tickets';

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
                      alignment: Alignment.topLeft,
                      padding: const EdgeInsets.fromLTRB(20.0, 40.0, 0.0, 0.0),
                      child: CustomPaint(
                        key: const ValueKey('vf:c9'),
                        foregroundPainter: DashedBorderPainter(
                          color: const Color(0xFF16A34A),
                          width: 2.0,
                          borderRadius: BorderRadius.circular(12.0),
                          dash: const [8.0, 4.0],
                        ),
                        child: Container(
                          width: 220.0,
                          height: 80.0,
                          decoration: BoxDecoration(
                            color: const Color(0xFFF0FDF4),
                            borderRadius: BorderRadius.circular(12.0),
                          ),
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c10'),
                      alignment: Alignment.topLeft,
                      padding: const EdgeInsets.fromLTRB(50.0, 90.0, 0.0, 0.0),
                      child: Transform.rotate(
                        key: const ValueKey('vf:c11'),
                        angle: 0.5235987755982988,
                        child: Container(
                          key: const ValueKey('vf:c12'),
                          width: 160.0,
                          padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 18.0),
                          decoration: BoxDecoration(
                            color: const Color(0xFF859AFF),
                            borderRadius: BorderRadius.circular(8.0),
                          ),
                          child: Column(
                            key: const ValueKey('vf:c13'),
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Container(
                                key: const ValueKey('vf:c14'),
                                padding: const EdgeInsets.fromLTRB(16.0, 18.0, 16.0, 0.0),
                                child: Container(
                                  key: const ValueKey('vf:c15'),
                                  alignment: Alignment.topLeft,
                                  padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.4),
                                  child: Text(
                                    'Tilt',
                                    key: const ValueKey('vf:c16'),
                                    style: TextStyle(fontSize: 18.0, fontWeight: FontWeight.w700, color: const Color(0xFFFFFFFF), height: 1.2),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c17'),
                      alignment: Alignment.topLeft,
                      padding: const EdgeInsets.fromLTRB(20.0, 90.0, 0.0, 0.0),
                      child: Transform.scale(
                        key: const ValueKey('vf:c18'),
                        scaleX: -1.0,
                        scaleY: 1.0,
                        child: Container(
                          key: const ValueKey('vf:c19'),
                          width: 120.0,
                          height: 40.0,
                          color: const Color(0xFF0038FF),
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c20'),
                      alignment: Alignment.topLeft,
                      padding: const EdgeInsets.fromLTRB(40.0, 45.0, 0.0, 0.0),
                      child: Transform.rotate(
                        key: const ValueKey('vf:c21'),
                        angle: 3.141592653589793,
                        child: CustomPaint(
                          key: const ValueKey('vf:c22'),
                          foregroundPainter: DashedBorderPainter(
                            color: const Color(0xFF232526),
                            width: 3.0,
                            dash: const [2.0, 2.0],
                          ),
                          child: Container(
                            width: 80.0,
                            height: 30.0,
                            color: const Color(0xFFF5B301),
                          ),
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
