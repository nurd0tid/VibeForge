import 'package:flutter/material.dart';

import '../vectors.dart';
import '../components/tab_widget.dart';

/// Live Chart (/live-chart)
class LiveChartPage extends StatelessWidget {
  const LiveChartPage({super.key});

  static const routeName = '/live-chart';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const ValueKey('vf:c233'),
      backgroundColor: const Color(0xFFFFFFFF),
      body: SafeArea(child: Container(
        key: const ValueKey('vf:c234'),
        color: const Color(0xFFFFFFFF),
        child: Column(
          key: const ValueKey('vf:c235'),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(
              key: const ValueKey('vf:c236'),
              child: SingleChildScrollView(
                key: const ValueKey('vf:c237'),
                child: Column(
                  key: const ValueKey('vf:c238'),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      key: const ValueKey('vf:c239'),
                      padding: const EdgeInsets.fromLTRB(0.0, 16.0, 0.0, 0.0),
                      child: Container(
                        key: const ValueKey('vf:c240'),
                        padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 6.0),
                        child: Column(
                          key: const ValueKey('vf:c241'),
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Container(
                              key: const ValueKey('vf:c243'),
                              height: 26.0,
                              margin: const EdgeInsets.fromLTRB(0.0, 8.0, 0.0, 0.0),
                              child: Stack(
                                key: const ValueKey('vf:c244'),
                                children: [
                                  Positioned(
                                    key: const ValueKey('vf:c245'),
                                    left: 0.0,
                                    top: 0.0,
                                    right: 0.0,
                                    child: Align(
                                      key: const ValueKey('vf:c246'),
                                      alignment: Alignment.topCenter,
                                      child: Container(
                                        key: const ValueKey('vf:c247'),
                                        width: 175.0,
                                        alignment: Alignment.topCenter,
                                        padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.2),
                                        child: Text(
                                          'Live Chart',
                                          key: const ValueKey('vf:c248'),
                                          style: TextStyle(fontSize: 19.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                          textAlign: TextAlign.center,
                                        ),
                                      ),
                                    ),
                                  ),
                                  Positioned(
                                    key: const ValueKey('vf:c249'),
                                    left: 27.0,
                                    top: 1.0,
                                    width: 12.0,
                                    height: 22.0,
                                    child: CustomPaint(
                                      key: const ValueKey('vf:c250'),
                                      size: const Size(12.0, 22.0),
                                      painter: VectorPainter(
                                        path: Path()..moveTo(11.0, 1.0)..lineTo(1.0, 11.0)..lineTo(11.0, 21.0),
                                        stroke: const Color(0xFF0B0B0F),
                                        strokeWidth: 2.0,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c252'),
                      padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 15.0),
                      margin: const EdgeInsets.fromLTRB(24.0, 22.0, 13.0, 0.0),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF5F7F9),
                        borderRadius: BorderRadius.circular(10.0),
                      ),
                      child: Column(
                        key: const ValueKey('vf:c253'),
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            key: const ValueKey('vf:c254'),
                            padding: const EdgeInsets.fromLTRB(14.0, 16.0, 18.0, 0.0),
                            child: Row(
                              key: const ValueKey('vf:c255'),
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Container(
                                  key: const ValueKey('vf:c257'),
                                  width: 30.0,
                                  alignment: Alignment.topCenter,
                                  padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 1.2),
                                  margin: const EdgeInsets.fromLTRB(0.0, 4.0, 0.0, 0.0),
                                  child: Text(
                                    'A',
                                    key: const ValueKey('vf:c258'),
                                    style: TextStyle(fontSize: 24.0, fontWeight: FontWeight.w800, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                    textAlign: TextAlign.center,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                Spacer(
                                  key: const ValueKey('vf:c259'),
                                  flex: 18,
                                ),
                                Expanded(
                                  key: const ValueKey('vf:c260'),
                                  flex: 150,
                                  child: Container(
                                    key: const ValueKey('vf:c261'),
                                    child: Column(
                                      key: const ValueKey('vf:c262'),
                                      crossAxisAlignment: CrossAxisAlignment.stretch,
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Container(
                                          key: const ValueKey('vf:c264'),
                                          alignment: Alignment.topLeft,
                                          padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 4.0),
                                          margin: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 0.0),
                                          child: Text(
                                            'Apple Inc',
                                            key: const ValueKey('vf:c265'),
                                            style: TextStyle(fontSize: 15.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                          ),
                                        ),
                                        Container(
                                          key: const ValueKey('vf:c266'),
                                          alignment: Alignment.topLeft,
                                          padding: const EdgeInsets.fromLTRB(0.0, 2.0, 0.0, 0.0),
                                          child: Container(
                                            key: const ValueKey('vf:c267'),
                                            width: 80.0,
                                            alignment: Alignment.topLeft,
                                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                                            child: Text(
                                              'AAPL',
                                              key: const ValueKey('vf:c268'),
                                              style: TextStyle(fontSize: 11.0, color: const Color(0xFF6B6E73), fontFamily: 'Avenir Next', height: 1.2),
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                                Spacer(
                                  key: const ValueKey('vf:c269'),
                                  flex: 26,
                                ),
                                SizedBox(
                                  key: const ValueKey('vf:c270'),
                                  width: 82.0,
                                  child: Column(
                                    key: const ValueKey('vf:c271'),
                                    crossAxisAlignment: CrossAxisAlignment.stretch,
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Container(
                                        key: const ValueKey('vf:c273'),
                                        alignment: Alignment.topRight,
                                        padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                                        margin: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 0.0),
                                        child: Text(
                                          'Last close',
                                          key: const ValueKey('vf:c274'),
                                          style: TextStyle(fontSize: 11.0, color: const Color(0xFF6B6E73), fontFamily: 'Avenir Next', height: 1.2),
                                          textAlign: TextAlign.end,
                                        ),
                                      ),
                                      Container(
                                        key: const ValueKey('vf:c276'),
                                        alignment: Alignment.topRight,
                                        padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                                        margin: const EdgeInsets.fromLTRB(0.0, 6.0, 0.0, 0.0),
                                        child: Text(
                                          '\$147.27',
                                          key: const ValueKey('vf:c277'),
                                          style: TextStyle(fontSize: 11.0, fontWeight: FontWeight.w500, color: const Color(0xFF6B6E73), fontFamily: 'Avenir Next', height: 1.2),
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
                          ),
                        ],
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c279'),
                      height: 209.0,
                      margin: const EdgeInsets.fromLTRB(4.0, 63.0, 4.0, 0.0),
                      child: Stack(
                        key: const ValueKey('vf:c280'),
                        children: [
                          Positioned(
                            key: const ValueKey('vf:c281'),
                            left: 1.0,
                            top: 1.0,
                            right: 1.0,
                            height: 208.0,
                            child: SizedBox(
                              key: const ValueKey('vf:c282'),
                              width: double.infinity,
                              height: 208.0,
                              child: CustomPaint(
                                size: Size.infinite,
                                painter: VectorPainter(
                                  path: Path()..moveTo(0.0, 192.0)..lineTo(11.0, 160.0)..lineTo(21.0, 162.0)..lineTo(32.0, 121.0)..lineTo(42.0, 95.0)..lineTo(52.0, 89.0)..lineTo(63.0, 83.0)..lineTo(73.0, 72.0)..lineTo(84.0, 54.0)..lineTo(94.0, 54.0)..lineTo(104.0, 70.0)..lineTo(115.0, 74.0)..lineTo(125.0, 83.0)..lineTo(136.0, 109.0)..lineTo(146.0, 112.0)..lineTo(156.0, 122.0)..lineTo(167.0, 120.0)..lineTo(177.0, 114.0)..lineTo(188.0, 105.0)..lineTo(198.0, 96.0)..lineTo(209.0, 87.0)..lineTo(219.0, 62.0)..lineTo(229.0, 61.0)..lineTo(240.0, 66.0)..lineTo(250.0, 39.0)..lineTo(261.0, 25.0)..lineTo(271.0, 26.0)..lineTo(281.0, 18.0)..lineTo(292.0, 29.0)..lineTo(302.0, 35.0)..lineTo(313.0, 35.0)..lineTo(323.0, 44.0)..lineTo(334.0, 27.0)..lineTo(344.0, 15.0)..lineTo(354.0, 15.0)..lineTo(365.0, 0.0)..lineTo(365.0, 208.0)..lineTo(0.0, 208.0)..close(),
                                  designSize: const Size(365.0, 208.0),
                                  gradient: LinearGradient(
                                    begin: Alignment.topCenter,
                                    end: Alignment.bottomCenter,
                                    colors: [Color(0x5916A34A), Color(0x0016A34A)],
                                    stops: [0.0, 1.0],
                                  ),
                                ),
                              ),
                            ),
                          ),
                          Positioned(
                            key: const ValueKey('vf:c283'),
                            left: 0.0,
                            top: 0.0,
                            right: 0.0,
                            height: 194.0,
                            child: SizedBox(
                              key: const ValueKey('vf:c284'),
                              width: double.infinity,
                              height: 194.0,
                              child: CustomPaint(
                                size: Size.infinite,
                                painter: VectorPainter(
                                  path: Path()..moveTo(1.0, 193.0)..lineTo(12.0, 161.0)..lineTo(22.0, 163.0)..lineTo(33.0, 122.0)..lineTo(43.0, 96.0)..lineTo(53.0, 90.0)..lineTo(64.0, 84.0)..lineTo(74.0, 73.0)..lineTo(85.0, 55.0)..lineTo(95.0, 55.0)..lineTo(105.0, 71.0)..lineTo(116.0, 75.01)..lineTo(126.0, 84.0)..lineTo(137.0, 110.0)..lineTo(147.0, 113.0)..lineTo(157.0, 123.0)..lineTo(168.0, 121.0)..lineTo(178.0, 115.0)..lineTo(189.0, 106.01)..lineTo(199.0, 97.0)..lineTo(210.0, 88.0)..lineTo(220.0, 63.0)..lineTo(230.0, 62.0)..lineTo(241.0, 67.0)..lineTo(251.0, 40.0)..lineTo(262.0, 26.0)..lineTo(272.0, 27.0)..lineTo(282.0, 19.0)..lineTo(293.0, 30.0)..lineTo(303.0, 36.0)..lineTo(314.0, 36.0)..lineTo(324.0, 45.0)..lineTo(335.0, 28.0)..lineTo(345.0, 16.0)..lineTo(355.0, 16.0)..lineTo(366.0, 1.0),
                                  designSize: const Size(367.0, 194.0),
                                  stroke: const Color(0xFF16A34A),
                                  strokeWidth: 2.0,
                                ),
                              ),
                            ),
                          ),
                          Positioned(
                            key: const ValueKey('vf:c285'),
                            top: 51.5,
                            right: 180.5,
                            width: 1.0,
                            height: 41.0,
                            child: CustomPaint(
                              key: const ValueKey('vf:c286'),
                              size: const Size(1.0, 41.0),
                              painter: VectorPainter(
                                path: Path()..moveTo(0.5, 0.5)..lineTo(0.5, 40.5),
                                stroke: const Color(0xFF555A60),
                                strokeWidth: 1.0,
                              ),
                            ),
                          ),
                          Positioned(
                            key: const ValueKey('vf:c287'),
                            top: 85.0,
                            right: 174.0,
                            width: 13.0,
                            height: 13.0,
                            child: Container(
                              key: const ValueKey('vf:c288'),
                              width: 13.0,
                              height: 13.0,
                              decoration: BoxDecoration(
                                color: const Color(0xFF2B2D2E),
                                borderRadius: BorderRadius.circular(6.5),
                                border: Border.all(color: const Color(0xFFFFFFFF), width: 2.0),
                              ),
                            ),
                          ),
                          Positioned(
                            key: const ValueKey('vf:c289'),
                            top: 15.0,
                            right: 145.0,
                            width: 70.0,
                            child: Container(
                              key: const ValueKey('vf:c290'),
                              width: 70.0,
                              padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 4.0),
                              decoration: BoxDecoration(
                                color: const Color(0xFF232526),
                                borderRadius: BorderRadius.circular(6.0),
                              ),
                              child: Column(
                                key: const ValueKey('vf:c291'),
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Container(
                                    key: const ValueKey('vf:c293'),
                                    alignment: Alignment.topCenter,
                                    padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                                    margin: const EdgeInsets.fromLTRB(0.0, 4.0, 0.0, 0.0),
                                    child: Text(
                                      '\$128.89',
                                      key: const ValueKey('vf:c294'),
                                      style: TextStyle(fontSize: 11.0, fontWeight: FontWeight.w600, color: const Color(0xFFFFFFFF), fontFamily: 'Avenir Next', height: 1.2),
                                      textAlign: TextAlign.center,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                  Container(
                                    key: const ValueKey('vf:c296'),
                                    alignment: Alignment.topCenter,
                                    padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 1.2),
                                    margin: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 0.0),
                                    child: Text(
                                      '+0.24%',
                                      key: const ValueKey('vf:c297'),
                                      style: TextStyle(fontSize: 9.0, fontWeight: FontWeight.w500, color: const Color(0xFF22C55E), fontFamily: 'Avenir Next', height: 1.2),
                                      textAlign: TextAlign.center,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c299'),
                      padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 10.0),
                      margin: const EdgeInsets.fromLTRB(19.0, 16.0, 18.0, 0.0),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF5F7F9),
                        borderRadius: BorderRadius.circular(10.0),
                      ),
                      child: Column(
                        key: const ValueKey('vf:c300'),
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            key: const ValueKey('vf:c301'),
                            padding: const EdgeInsets.fromLTRB(10.0, 10.0, 5.0, 0.0),
                            child: Row(
                              key: const ValueKey('vf:c302'),
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Container(
                                  key: const ValueKey('vf:c303'),
                                  width: 31.0,
                                  padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 6.0),
                                  decoration: BoxDecoration(
                                    color: const Color(0xFF2B2D2E),
                                    borderRadius: BorderRadius.circular(6.0),
                                  ),
                                  child: Column(
                                    key: const ValueKey('vf:c304'),
                                    crossAxisAlignment: CrossAxisAlignment.stretch,
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Container(
                                        key: const ValueKey('vf:c306'),
                                        alignment: Alignment.topCenter,
                                        padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.4),
                                        margin: const EdgeInsets.fromLTRB(0.0, 6.0, 0.0, 0.0),
                                        child: Text(
                                          '1D',
                                          key: const ValueKey('vf:c307'),
                                          style: TextStyle(fontSize: 13.0, fontWeight: FontWeight.w600, color: const Color(0xFFFFFFFF), fontFamily: 'Avenir Next', height: 1.2),
                                          textAlign: TextAlign.center,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                Spacer(
                                  key: const ValueKey('vf:c308'),
                                  flex: 18,
                                ),
                                Container(
                                  key: const ValueKey('vf:c310'),
                                  width: 40.0,
                                  alignment: Alignment.topCenter,
                                  padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.4),
                                  margin: const EdgeInsets.fromLTRB(0.0, 6.0, 0.0, 0.0),
                                  child: Text(
                                    '5D',
                                    key: const ValueKey('vf:c311'),
                                    style: TextStyle(fontSize: 13.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                    textAlign: TextAlign.center,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                Spacer(
                                  key: const ValueKey('vf:c312'),
                                  flex: 16,
                                ),
                                Container(
                                  key: const ValueKey('vf:c314'),
                                  width: 40.0,
                                  alignment: Alignment.topCenter,
                                  padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.4),
                                  margin: const EdgeInsets.fromLTRB(0.0, 6.0, 0.0, 0.0),
                                  child: Text(
                                    '1M',
                                    key: const ValueKey('vf:c315'),
                                    style: TextStyle(fontSize: 13.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                    textAlign: TextAlign.center,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                Spacer(
                                  key: const ValueKey('vf:c316'),
                                  flex: 17,
                                ),
                                Container(
                                  key: const ValueKey('vf:c318'),
                                  width: 40.0,
                                  alignment: Alignment.topCenter,
                                  padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.4),
                                  margin: const EdgeInsets.fromLTRB(0.0, 6.0, 0.0, 0.0),
                                  child: Text(
                                    '6M',
                                    key: const ValueKey('vf:c319'),
                                    style: TextStyle(fontSize: 13.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                    textAlign: TextAlign.center,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                Spacer(
                                  key: const ValueKey('vf:c320'),
                                  flex: 22,
                                ),
                                Container(
                                  key: const ValueKey('vf:c322'),
                                  width: 40.0,
                                  alignment: Alignment.topCenter,
                                  padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.4),
                                  margin: const EdgeInsets.fromLTRB(0.0, 6.0, 0.0, 0.0),
                                  child: Text(
                                    'YTD',
                                    key: const ValueKey('vf:c323'),
                                    style: TextStyle(fontSize: 13.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                    textAlign: TextAlign.center,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                Spacer(
                                  key: const ValueKey('vf:c324'),
                                  flex: 19,
                                ),
                                Container(
                                  key: const ValueKey('vf:c326'),
                                  width: 40.0,
                                  alignment: Alignment.topCenter,
                                  padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.4),
                                  margin: const EdgeInsets.fromLTRB(0.0, 6.0, 0.0, 0.0),
                                  child: Text(
                                    '1Y',
                                    key: const ValueKey('vf:c327'),
                                    style: TextStyle(fontSize: 13.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                    textAlign: TextAlign.center,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c328'),
                      padding: const EdgeInsets.fromLTRB(0.0, 20.0, 0.0, 0.0),
                      child: SingleChildScrollView(
                        key: const ValueKey('vf:c329'),
                        scrollDirection: Axis.horizontal,
                        child: Row(
                          key: const ValueKey('vf:c330'),
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            SizedBox(
                              key: const ValueKey('vf:c331'),
                              width: 19.0,
                            ),
                            Container(
                              key: const ValueKey('vf:c332'),
                              width: 106.0,
                              padding: const EdgeInsets.fromLTRB(0.0, 9.0, 0.0, 8.0),
                              decoration: BoxDecoration(
                                color: const Color(0xFFEEF0FF),
                                borderRadius: BorderRadius.circular(8.0),
                              ),
                              child: Column(
                                key: const ValueKey('vf:c333'),
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                spacing: 10.0,
                                children: [
                                  Container(
                                    key: const ValueKey('vf:c334'),
                                    alignment: Alignment.topCenter,
                                    padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.2),
                                    child: Text(
                                      'Statistics',
                                      key: const ValueKey('vf:c335'),
                                      style: TextStyle(fontSize: 14.0, fontWeight: FontWeight.w600, color: const Color(0xFF1236C4), fontFamily: 'Avenir Next', height: 1.2),
                                      textAlign: TextAlign.center,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            SizedBox(
                              key: const ValueKey('vf:c336'),
                              width: 10.0,
                            ),
                            Container(
                              key: const ValueKey('vf:c337'),
                              width: 92.0,
                              padding: const EdgeInsets.fromLTRB(0.0, 9.0, 0.0, 8.0),
                              decoration: BoxDecoration(
                                color: const Color(0xFFF5F7F9),
                                borderRadius: BorderRadius.circular(8.0),
                              ),
                              child: Column(
                                key: const ValueKey('vf:c338'),
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                spacing: 10.0,
                                children: [
                                  Container(
                                    key: const ValueKey('vf:c339'),
                                    alignment: Alignment.topCenter,
                                    padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.2),
                                    child: Text(
                                      'News',
                                      key: const ValueKey('vf:c340'),
                                      style: TextStyle(fontSize: 14.0, fontWeight: FontWeight.w500, color: const Color(0xFF9DA3A8), fontFamily: 'Avenir Next', height: 1.2),
                                      textAlign: TextAlign.center,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            SizedBox(
                              key: const ValueKey('vf:c341'),
                              width: 9.0,
                            ),
                            TabWidget(
                              key: const ValueKey('vf:c552'),
                            ),
                            SizedBox(
                              key: const ValueKey('vf:c346'),
                              width: 8.0,
                            ),
                            TabWidget(
                              key: const ValueKey('vf:c553'),
                              label: 'Exchange',
                            ),
                          ],
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c351'),
                      alignment: Alignment.topLeft,
                      padding: const EdgeInsets.fromLTRB(19.0, 13.0, 0.0, 0.0),
                      child: Container(
                        key: const ValueKey('vf:c352'),
                        width: 200.0,
                        alignment: Alignment.topLeft,
                        padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 5.6),
                        child: Text(
                          'Statistics',
                          key: const ValueKey('vf:c353'),
                          style: TextStyle(fontSize: 17.0, fontWeight: FontWeight.w700, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c354'),
                      padding: const EdgeInsets.fromLTRB(26.0, 23.0, 18.0, 0.0),
                      child: Row(
                        key: const ValueKey('vf:c355'),
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          SizedBox(
                            key: const ValueKey('vf:c356'),
                            width: 28.0,
                            height: 28.0,
                            child: Stack(
                              key: const ValueKey('vf:c357'),
                              children: [
                                Positioned(
                                  key: const ValueKey('vf:c358'),
                                  left: 0.0,
                                  top: 0.0,
                                  right: 0.0,
                                  height: 28.0,
                                  child: Container(
                                    key: const ValueKey('vf:c359'),
                                    decoration: BoxDecoration(
                                      color: const Color(0xFFEEF0FF),
                                      borderRadius: BorderRadius.circular(14.0),
                                    ),
                                  ),
                                ),
                                Positioned(
                                  key: const ValueKey('vf:c360'),
                                  left: 0.0,
                                  top: 5.0,
                                  right: 0.0,
                                  child: Container(
                                    key: const ValueKey('vf:c361'),
                                    alignment: Alignment.topCenter,
                                    padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 1.2),
                                    child: Text(
                                      '⌂',
                                      key: const ValueKey('vf:c362'),
                                      style: TextStyle(fontSize: 14.0, fontWeight: FontWeight.w700, color: const Color(0xFF1236C4), fontFamily: 'Avenir Next', height: 1.2),
                                      textAlign: TextAlign.center,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Spacer(
                            key: const ValueKey('vf:c363'),
                            flex: 12,
                          ),
                          Expanded(
                            key: const ValueKey('vf:c364'),
                            flex: 160,
                            child: Container(
                              key: const ValueKey('vf:c366'),
                              alignment: Alignment.topLeft,
                              padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.6),
                              margin: const EdgeInsets.fromLTRB(0.0, 6.0, 0.0, 0.0),
                              child: Text(
                                'Market Cap',
                                key: const ValueKey('vf:c367'),
                                style: TextStyle(fontSize: 12.0, fontWeight: FontWeight.w500, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                              ),
                            ),
                          ),
                          Spacer(
                            key: const ValueKey('vf:c368'),
                            flex: 11,
                          ),
                          Expanded(
                            key: const ValueKey('vf:c369'),
                            flex: 120,
                            child: Container(
                              key: const ValueKey('vf:c371'),
                              alignment: Alignment.topRight,
                              padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 4.4),
                              margin: const EdgeInsets.fromLTRB(0.0, 5.0, 0.0, 0.0),
                              child: Text(
                                '\$2,304.40B',
                                key: const ValueKey('vf:c372'),
                                style: TextStyle(fontSize: 13.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                textAlign: TextAlign.end,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c374'),
                      height: 1.0,
                      margin: const EdgeInsets.fromLTRB(19.0, 9.0, 18.0, 0.0),
                      color: const Color(0xFFEEF0F3),
                    ),
                    Container(
                      key: const ValueKey('vf:c375'),
                      padding: const EdgeInsets.fromLTRB(26.0, 14.0, 18.0, 0.0),
                      child: Row(
                        key: const ValueKey('vf:c376'),
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          SizedBox(
                            key: const ValueKey('vf:c377'),
                            width: 28.0,
                            height: 28.0,
                            child: Stack(
                              key: const ValueKey('vf:c378'),
                              children: [
                                Positioned(
                                  key: const ValueKey('vf:c379'),
                                  left: 0.0,
                                  top: 0.0,
                                  right: 0.0,
                                  height: 28.0,
                                  child: Container(
                                    key: const ValueKey('vf:c380'),
                                    decoration: BoxDecoration(
                                      color: const Color(0xFFEEF0FF),
                                      borderRadius: BorderRadius.circular(14.0),
                                    ),
                                  ),
                                ),
                                Positioned(
                                  key: const ValueKey('vf:c381'),
                                  left: 0.0,
                                  top: 5.0,
                                  right: 0.0,
                                  child: Container(
                                    key: const ValueKey('vf:c382'),
                                    alignment: Alignment.topCenter,
                                    padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 1.2),
                                    child: Text(
                                      '\$',
                                      key: const ValueKey('vf:c383'),
                                      style: TextStyle(fontSize: 14.0, fontWeight: FontWeight.w700, color: const Color(0xFF1236C4), fontFamily: 'Avenir Next', height: 1.2),
                                      textAlign: TextAlign.center,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Spacer(
                            key: const ValueKey('vf:c384'),
                            flex: 12,
                          ),
                          Expanded(
                            key: const ValueKey('vf:c385'),
                            flex: 160,
                            child: Container(
                              key: const ValueKey('vf:c387'),
                              alignment: Alignment.topLeft,
                              padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.6),
                              margin: const EdgeInsets.fromLTRB(0.0, 6.0, 0.0, 0.0),
                              child: Text(
                                'Price-earnings Ratio',
                                key: const ValueKey('vf:c388'),
                                style: TextStyle(fontSize: 12.0, fontWeight: FontWeight.w500, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                              ),
                            ),
                          ),
                          Spacer(
                            key: const ValueKey('vf:c389'),
                            flex: 11,
                          ),
                          Expanded(
                            key: const ValueKey('vf:c390'),
                            flex: 120,
                            child: Container(
                              key: const ValueKey('vf:c392'),
                              alignment: Alignment.topRight,
                              padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 4.4),
                              margin: const EdgeInsets.fromLTRB(0.0, 5.0, 0.0, 0.0),
                              child: Text(
                                '23.14',
                                key: const ValueKey('vf:c393'),
                                style: TextStyle(fontSize: 13.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                textAlign: TextAlign.end,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c395'),
                      height: 1.0,
                      margin: const EdgeInsets.fromLTRB(19.0, 9.0, 18.0, 0.0),
                      color: const Color(0xFFEEF0F3),
                    ),
                    Container(
                      key: const ValueKey('vf:c397'),
                      padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 14.0),
                      margin: const EdgeInsets.fromLTRB(19.0, 11.0, 18.0, 0.0),
                      decoration: BoxDecoration(
                        color: const Color(0xFF0038FF),
                        borderRadius: BorderRadius.circular(25.0),
                      ),
                      child: Column(
                        key: const ValueKey('vf:c398'),
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            key: const ValueKey('vf:c400'),
                            alignment: Alignment.topCenter,
                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 4.0),
                            margin: const EdgeInsets.fromLTRB(0.0, 14.0, 0.0, 0.0),
                            child: Text(
                              'Buy Stock',
                              key: const ValueKey('vf:c401'),
                              style: TextStyle(fontSize: 15.0, fontWeight: FontWeight.w600, color: const Color(0xFFFFFFFF), fontFamily: 'Avenir Next', height: 1.2),
                              textAlign: TextAlign.center,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      )),
    );
  }
}
