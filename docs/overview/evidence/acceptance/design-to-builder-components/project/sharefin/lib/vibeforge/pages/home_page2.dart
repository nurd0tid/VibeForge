import 'package:flutter/material.dart';

import '../vectors.dart';
import '../components/stock_row_widget.dart';

/// Home (/home)
class HomePage2 extends StatelessWidget {
  const HomePage2({super.key});

  static const routeName = '/home';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const ValueKey('vf:c6'),
      backgroundColor: const Color(0xFFFFFFFF),
      body: SafeArea(child: Container(
        key: const ValueKey('vf:c7'),
        color: const Color(0xFFFFFFFF),
        child: Column(
          key: const ValueKey('vf:c8'),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(
              key: const ValueKey('vf:c9'),
              child: SingleChildScrollView(
                key: const ValueKey('vf:c10'),
                child: Column(
                  key: const ValueKey('vf:c11'),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      key: const ValueKey('vf:c13'),
                      height: 45.0,
                      margin: const EdgeInsets.fromLTRB(0.0, 20.0, 0.0, 0.0),
                      child: Stack(
                        key: const ValueKey('vf:c14'),
                        children: [
                          Positioned(
                            key: const ValueKey('vf:c15'),
                            top: 0.0,
                            right: 21.0,
                            width: 45.0,
                            height: 45.0,
                            child: ClipRRect(
                              borderRadius: BorderRadius.circular(22.5),
                              child: Image.asset(
                                'assets/vibeforge/x.png',
                                key: const ValueKey('vf:c16'),
                                width: 45.0,
                                height: 45.0,
                                fit: BoxFit.cover,
                                semanticLabel: 'Avatar',
                                errorBuilder: (context, error, stackTrace) => const Icon(Icons.broken_image),
                              ),
                            ),
                          ),
                          Positioned(
                            key: const ValueKey('vf:c17'),
                            left: 41.0,
                            top: 8.0,
                            width: 7.0,
                            height: 7.0,
                            child: Container(
                              key: const ValueKey('vf:c18'),
                              width: 7.0,
                              height: 7.0,
                              decoration: BoxDecoration(
                                color: const Color(0xFFEF4444),
                                borderRadius: BorderRadius.circular(3.5),
                              ),
                            ),
                          ),
                          Positioned(
                            key: const ValueKey('vf:c19'),
                            left: 26.0,
                            top: 10.0,
                            width: 22.0,
                            height: 24.0,
                            child: CustomPaint(
                              key: const ValueKey('vf:c20'),
                              size: const Size(22.0, 24.0),
                              painter: VectorPainter(
                                path: Path()..moveTo(4.0, 20.0)..lineTo(4.0, 10.0)..lineTo(6.0, 4.0)..lineTo(11.0, 1.0)..lineTo(16.0, 4.0)..lineTo(18.0, 10.0)..lineTo(18.0, 20.0)..lineTo(21.0, 23.0)..lineTo(1.0, 23.0)..close(),
                                stroke: const Color(0xFF0B0B0F),
                                strokeWidth: 2.0,
                              ),
                            ),
                          ),
                          Positioned(
                            key: const ValueKey('vf:c21'),
                            left: 0.0,
                            top: 12.0,
                            right: 0.0,
                            child: Align(
                              key: const ValueKey('vf:c22'),
                              alignment: Alignment.topCenter,
                              child: Container(
                                key: const ValueKey('vf:c23'),
                                width: 184.0,
                                alignment: Alignment.topCenter,
                                padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.6),
                                child: Text(
                                  'Welcome Yunus 👋',
                                  key: const ValueKey('vf:c24'),
                                  style: TextStyle(fontSize: 17.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                  textAlign: TextAlign.center,
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c26'),
                      padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 19.0),
                      margin: const EdgeInsets.fromLTRB(19.0, 17.0, 18.0, 0.0),
                      decoration: BoxDecoration(
                        color: const Color(0xFF0038FF),
                        borderRadius: BorderRadius.circular(16.0),
                      ),
                      child: Column(
                        key: const ValueKey('vf:c27'),
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            key: const ValueKey('vf:c28'),
                            alignment: Alignment.topLeft,
                            padding: const EdgeInsets.fromLTRB(28.0, 22.0, 0.0, 0.0),
                            child: Opacity(
                              opacity: 0.8,
                              child: Container(
                                key: const ValueKey('vf:c29'),
                                width: 200.0,
                                alignment: Alignment.topLeft,
                                padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.2),
                                child: Text(
                                  'Total investment',
                                  key: const ValueKey('vf:c30'),
                                  style: TextStyle(fontSize: 14.0, color: const Color(0xFFFFFFFF), fontFamily: 'Avenir Next', height: 1.2),
                                ),
                              ),
                            ),
                          ),
                          Container(
                            key: const ValueKey('vf:c32'),
                            alignment: Alignment.topLeft,
                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 0.8),
                            margin: const EdgeInsets.fromLTRB(28.0, 4.0, 30.0, 0.0),
                            child: Text(
                              '\$89,589.00',
                              key: const ValueKey('vf:c33'),
                              style: TextStyle(fontSize: 36.0, fontWeight: FontWeight.w700, color: const Color(0xFFFFFFFF), fontFamily: 'Avenir Next', height: 1.2),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          Container(
                            key: const ValueKey('vf:c34'),
                            padding: const EdgeInsets.fromLTRB(31.0, 34.0, 0.0, 0.0),
                            child: Row(
                              key: const ValueKey('vf:c35'),
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                SizedBox(
                                  key: const ValueKey('vf:c36'),
                                  width: 33.0,
                                  height: 32.0,
                                  child: Stack(
                                    key: const ValueKey('vf:c37'),
                                    children: [
                                      Positioned(
                                        key: const ValueKey('vf:c38'),
                                        left: 0.0,
                                        top: 0.0,
                                        right: 0.0,
                                        height: 32.0,
                                        child: Container(
                                          key: const ValueKey('vf:c39'),
                                          decoration: BoxDecoration(
                                            color: const Color(0xFF020202),
                                            borderRadius: BorderRadius.circular(8.0),
                                          ),
                                        ),
                                      ),
                                      Positioned(
                                        key: const ValueKey('vf:c40'),
                                        left: 6.0,
                                        top: 9.0,
                                        right: 6.0,
                                        height: 15.0,
                                        child: SizedBox(
                                          key: const ValueKey('vf:c41'),
                                          width: double.infinity,
                                          height: 15.0,
                                          child: CustomPaint(
                                            size: Size.infinite,
                                            painter: VectorPainter(
                                              path: Path()..moveTo(1.0, 14.0)..lineTo(8.0, 6.0)..lineTo(12.0, 10.0)..lineTo(20.0, 1.0),
                                              designSize: const Size(21.0, 15.0),
                                              stroke: const Color(0xFF22C55E),
                                              strokeWidth: 2.0,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                Spacer(
                                  key: const ValueKey('vf:c42'),
                                  flex: 11,
                                ),
                                Expanded(
                                  key: const ValueKey('vf:c43'),
                                  flex: 110,
                                  child: Container(
                                    key: const ValueKey('vf:c45'),
                                    margin: const EdgeInsets.fromLTRB(0.0, 2.0, 0.0, 0.0),
                                    child: Column(
                                      key: const ValueKey('vf:c46'),
                                      crossAxisAlignment: CrossAxisAlignment.stretch,
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Opacity(
                                          opacity: 0.75,
                                          child: Container(
                                            key: const ValueKey('vf:c48'),
                                            alignment: Alignment.topLeft,
                                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                                            margin: const EdgeInsets.fromLTRB(0.0, 0.0, 10.0, 0.0),
                                            child: Text(
                                              'Total Gain',
                                              key: const ValueKey('vf:c49'),
                                              style: TextStyle(fontSize: 11.0, color: const Color(0xFFFFFFFF), fontFamily: 'Avenir Next', height: 1.2),
                                            ),
                                          ),
                                        ),
                                        Container(
                                          key: const ValueKey('vf:c51'),
                                          alignment: Alignment.topLeft,
                                          padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.2),
                                          margin: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 0.0),
                                          child: Text(
                                            '\$568 (+3%)',
                                            key: const ValueKey('vf:c52'),
                                            style: TextStyle(fontSize: 14.0, fontWeight: FontWeight.w600, color: const Color(0xFFFFFFFF), fontFamily: 'Avenir Next', height: 1.2),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                                Spacer(
                                  key: const ValueKey('vf:c53'),
                                  flex: 2,
                                ),
                                SizedBox(
                                  key: const ValueKey('vf:c54'),
                                  width: 33.0,
                                  height: 32.0,
                                  child: Stack(
                                    key: const ValueKey('vf:c55'),
                                    children: [
                                      Positioned(
                                        key: const ValueKey('vf:c56'),
                                        left: 0.0,
                                        top: 0.0,
                                        right: 0.0,
                                        height: 32.0,
                                        child: Container(
                                          key: const ValueKey('vf:c57'),
                                          decoration: BoxDecoration(
                                            color: const Color(0xFF020202),
                                            borderRadius: BorderRadius.circular(8.0),
                                          ),
                                        ),
                                      ),
                                      Positioned(
                                        key: const ValueKey('vf:c58'),
                                        left: 6.0,
                                        top: 9.0,
                                        right: 6.0,
                                        height: 15.0,
                                        child: SizedBox(
                                          key: const ValueKey('vf:c59'),
                                          width: double.infinity,
                                          height: 15.0,
                                          child: CustomPaint(
                                            size: Size.infinite,
                                            painter: VectorPainter(
                                              path: Path()..moveTo(1.0, 1.0)..lineTo(8.0, 8.0)..lineTo(12.0, 5.0)..lineTo(20.0, 14.0),
                                              designSize: const Size(21.0, 15.0),
                                              stroke: const Color(0xFFEF4444),
                                              strokeWidth: 2.0,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                Spacer(
                                  key: const ValueKey('vf:c60'),
                                  flex: 11,
                                ),
                                Expanded(
                                  key: const ValueKey('vf:c61'),
                                  flex: 110,
                                  child: Container(
                                    key: const ValueKey('vf:c63'),
                                    margin: const EdgeInsets.fromLTRB(0.0, 2.0, 0.0, 0.0),
                                    child: Column(
                                      key: const ValueKey('vf:c64'),
                                      crossAxisAlignment: CrossAxisAlignment.stretch,
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Opacity(
                                          opacity: 0.75,
                                          child: Container(
                                            key: const ValueKey('vf:c66'),
                                            alignment: Alignment.topLeft,
                                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                                            margin: const EdgeInsets.fromLTRB(0.0, 0.0, 10.0, 0.0),
                                            child: Text(
                                              'Total Loss',
                                              key: const ValueKey('vf:c67'),
                                              style: TextStyle(fontSize: 11.0, color: const Color(0xFFFFFFFF), fontFamily: 'Avenir Next', height: 1.2),
                                            ),
                                          ),
                                        ),
                                        Container(
                                          key: const ValueKey('vf:c69'),
                                          alignment: Alignment.topLeft,
                                          padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.2),
                                          margin: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 0.0),
                                          child: Text(
                                            '\$168 (-1%)',
                                            key: const ValueKey('vf:c70'),
                                            style: TextStyle(fontSize: 14.0, fontWeight: FontWeight.w600, color: const Color(0xFFFFFFFF), fontFamily: 'Avenir Next', height: 1.2),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c71'),
                      alignment: Alignment.topLeft,
                      padding: const EdgeInsets.fromLTRB(19.0, 36.0, 0.0, 0.0),
                      child: Container(
                        key: const ValueKey('vf:c72'),
                        width: 200.0,
                        alignment: Alignment.topLeft,
                        padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.6),
                        child: Text(
                          'Today’s Market',
                          key: const ValueKey('vf:c73'),
                          style: TextStyle(fontSize: 17.0, fontWeight: FontWeight.w700, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c74'),
                      padding: const EdgeInsets.fromLTRB(19.0, 11.0, 18.0, 0.0),
                      child: Row(
                        key: const ValueKey('vf:c75'),
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            key: const ValueKey('vf:c76'),
                            flex: 165,
                            child: Container(
                              key: const ValueKey('vf:c77'),
                              padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 12.0),
                              decoration: BoxDecoration(
                                color: const Color(0xFFF5F7F9),
                                borderRadius: BorderRadius.circular(10.0),
                              ),
                              child: Column(
                                key: const ValueKey('vf:c78'),
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Container(
                                    key: const ValueKey('vf:c80'),
                                    height: 16.0,
                                    margin: const EdgeInsets.fromLTRB(11.0, 11.0, 11.0, 0.0),
                                    child: Stack(
                                      key: const ValueKey('vf:c81'),
                                      children: [
                                        Positioned(
                                          key: const ValueKey('vf:c82'),
                                          left: 0.0,
                                          top: 0.0,
                                          right: 53.0,
                                          child: Container(
                                            key: const ValueKey('vf:c83'),
                                            alignment: Alignment.topLeft,
                                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                                            child: Text(
                                              'Dow Jones',
                                              key: const ValueKey('vf:c84'),
                                              style: TextStyle(fontSize: 11.0, fontWeight: FontWeight.w500, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                            ),
                                          ),
                                        ),
                                        Positioned(
                                          key: const ValueKey('vf:c85'),
                                          top: 0.0,
                                          right: 0.0,
                                          width: 64.0,
                                          child: Container(
                                            key: const ValueKey('vf:c86'),
                                            width: 64.0,
                                            alignment: Alignment.topRight,
                                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                                            child: Text(
                                              '+156.78',
                                              key: const ValueKey('vf:c87'),
                                              style: TextStyle(fontSize: 11.0, color: const Color(0xFF16A34A), fontFamily: 'Avenir Next', height: 1.2),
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
                                    key: const ValueKey('vf:c88'),
                                    padding: const EdgeInsets.fromLTRB(11.0, 5.0, 13.0, 0.0),
                                    child: Row(
                                      key: const ValueKey('vf:c89'),
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Expanded(
                                          key: const ValueKey('vf:c90'),
                                          flex: 110,
                                          child: Container(
                                            key: const ValueKey('vf:c91'),
                                            alignment: Alignment.topLeft,
                                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.2),
                                            child: Text(
                                              '34,877.98',
                                              key: const ValueKey('vf:c92'),
                                              style: TextStyle(fontSize: 19.0, fontWeight: FontWeight.w700, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                            ),
                                          ),
                                        ),
                                        Spacer(
                                          key: const ValueKey('vf:c93'),
                                          flex: 8,
                                        ),
                                        Container(
                                          key: const ValueKey('vf:c94'),
                                          padding: const EdgeInsets.fromLTRB(0.0, 5.0, 0.0, 0.0),
                                          child: CustomPaint(
                                            key: const ValueKey('vf:c95'),
                                            size: const Size(23.0, 14.0),
                                            painter: VectorPainter(
                                              path: Path()..moveTo(1.0, 13.0)..lineTo(8.0, 6.0)..lineTo(13.0, 10.0)..lineTo(22.0, 1.0),
                                              stroke: const Color(0xFF16A34A),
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
                          Spacer(
                            key: const ValueKey('vf:c96'),
                            flex: 8,
                          ),
                          Expanded(
                            key: const ValueKey('vf:c97'),
                            flex: 165,
                            child: Container(
                              key: const ValueKey('vf:c98'),
                              padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 12.0),
                              decoration: BoxDecoration(
                                color: const Color(0xFFF5F7F9),
                                borderRadius: BorderRadius.circular(10.0),
                              ),
                              child: Column(
                                key: const ValueKey('vf:c99'),
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Container(
                                    key: const ValueKey('vf:c101'),
                                    height: 16.0,
                                    margin: const EdgeInsets.fromLTRB(11.0, 11.0, 11.0, 0.0),
                                    child: Stack(
                                      key: const ValueKey('vf:c102'),
                                      children: [
                                        Positioned(
                                          key: const ValueKey('vf:c103'),
                                          left: 0.0,
                                          top: 0.0,
                                          right: 53.0,
                                          child: Container(
                                            key: const ValueKey('vf:c104'),
                                            alignment: Alignment.topLeft,
                                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                                            child: Text(
                                              'Nasdaq',
                                              key: const ValueKey('vf:c105'),
                                              style: TextStyle(fontSize: 11.0, fontWeight: FontWeight.w500, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                            ),
                                          ),
                                        ),
                                        Positioned(
                                          key: const ValueKey('vf:c106'),
                                          top: 0.0,
                                          right: 0.0,
                                          width: 64.0,
                                          child: Container(
                                            key: const ValueKey('vf:c107'),
                                            width: 64.0,
                                            alignment: Alignment.topRight,
                                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                                            child: Text(
                                              '+178.76',
                                              key: const ValueKey('vf:c108'),
                                              style: TextStyle(fontSize: 11.0, color: const Color(0xFF16A34A), fontFamily: 'Avenir Next', height: 1.2),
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
                                    key: const ValueKey('vf:c109'),
                                    padding: const EdgeInsets.fromLTRB(11.0, 5.0, 13.0, 0.0),
                                    child: Row(
                                      key: const ValueKey('vf:c110'),
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Expanded(
                                          key: const ValueKey('vf:c111'),
                                          flex: 110,
                                          child: Container(
                                            key: const ValueKey('vf:c112'),
                                            alignment: Alignment.topLeft,
                                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.2),
                                            child: Text(
                                              '16,456.90',
                                              key: const ValueKey('vf:c113'),
                                              style: TextStyle(fontSize: 19.0, fontWeight: FontWeight.w700, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                            ),
                                          ),
                                        ),
                                        Spacer(
                                          key: const ValueKey('vf:c114'),
                                          flex: 8,
                                        ),
                                        Container(
                                          key: const ValueKey('vf:c115'),
                                          padding: const EdgeInsets.fromLTRB(0.0, 5.0, 0.0, 0.0),
                                          child: CustomPaint(
                                            key: const ValueKey('vf:c116'),
                                            size: const Size(23.0, 14.0),
                                            painter: VectorPainter(
                                              path: Path()..moveTo(1.0, 13.0)..lineTo(8.0, 6.0)..lineTo(13.0, 10.0)..lineTo(22.0, 1.0),
                                              stroke: const Color(0xFF16A34A),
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
                        ],
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c117'),
                      alignment: Alignment.topLeft,
                      padding: const EdgeInsets.fromLTRB(19.0, 26.0, 0.0, 0.0),
                      child: Container(
                        key: const ValueKey('vf:c118'),
                        width: 220.0,
                        alignment: Alignment.topLeft,
                        padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.6),
                        child: Text(
                          'Top Trending Stocks',
                          key: const ValueKey('vf:c119'),
                          style: TextStyle(fontSize: 17.0, fontWeight: FontWeight.w700, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c121'),
                      height: 70.0,
                      margin: const EdgeInsets.fromLTRB(19.0, 15.0, 18.0, 0.0),
                      child: Stack(
                        key: const ValueKey('vf:c122'),
                        children: [
                          Positioned(
                            key: const ValueKey('vf:c123'),
                            left: 0.0,
                            top: 0.0,
                            right: 0.0,
                            child: StockRowWidget(
                              key: const ValueKey('vf:c549'),
                            ),
                          ),
                          Positioned(
                            key: const ValueKey('vf:c141'),
                            top: 17.0,
                            right: 123.0,
                            width: 74.0,
                            height: 29.0,
                            child: CustomPaint(
                              key: const ValueKey('vf:c142'),
                              size: const Size(74.0, 29.0),
                              painter: VectorPainter(
                                path: Path()..moveTo(1.0, 28.0)..lineTo(10.0, 23.5)..lineTo(15.0, 25.0)..lineTo(24.0, 19.0)..lineTo(28.0, 16.0)..lineTo(37.0, 17.0)..lineTo(42.0, 14.6)..lineTo(46.0, 11.0)..lineTo(51.0, 9.4)..lineTo(55.0, 11.0)..lineTo(60.0, 11.6)..lineTo(64.0, 8.7)..lineTo(73.0, 1.0),
                                stroke: const Color(0xFF16A34A),
                                strokeWidth: 2.0,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c144'),
                      height: 70.0,
                      margin: const EdgeInsets.fromLTRB(19.0, 10.5, 18.0, 0.0),
                      child: Stack(
                        key: const ValueKey('vf:c145'),
                        children: [
                          Positioned(
                            key: const ValueKey('vf:c146'),
                            left: 0.0,
                            top: 0.0,
                            right: 0.0,
                            child: StockRowWidget(
                              key: const ValueKey('vf:c550'),
                              logo: 'G',
                              ticker: 'GOOG',
                              company: 'Google Inc',
                              price: '\$2,899.34',
                              change: '+0.78%',
                            ),
                          ),
                          Positioned(
                            key: const ValueKey('vf:c164'),
                            top: 25.3,
                            right: 127.0,
                            width: 78.0,
                            height: 18.2,
                            child: CustomPaint(
                              key: const ValueKey('vf:c165'),
                              size: const Size(78.0, 18.2),
                              painter: VectorPainter(
                                path: Path()..moveTo(1.0, 10.6)..lineTo(10.0, 14.2)..lineTo(15.0, 14.2)..lineTo(19.0, 17.2)..lineTo(24.0, 16.6)..lineTo(28.0, 14.2)..lineTo(33.0, 12.2)..lineTo(42.0, 12.2)..lineTo(50.0, 9.2)..lineTo(55.0, 6.9)..lineTo(64.0, 7.6)..lineTo(68.0, 6.9)..lineTo(73.0, 3.9)..lineTo(77.0, 1.0),
                                stroke: const Color(0xFF16A34A),
                                strokeWidth: 2.0,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c167'),
                      height: 70.0,
                      margin: const EdgeInsets.fromLTRB(19.0, 10.5, 18.0, 0.0),
                      child: Stack(
                        key: const ValueKey('vf:c168'),
                        children: [
                          Positioned(
                            key: const ValueKey('vf:c169'),
                            left: 0.0,
                            top: 0.0,
                            right: 0.0,
                            child: Container(
                              key: const ValueKey('vf:c170'),
                              padding: const EdgeInsets.fromLTRB(14.0, 13.0, 23.0, 16.0),
                              decoration: BoxDecoration(
                                color: const Color(0xFFF5F7F9),
                                borderRadius: BorderRadius.circular(10.0),
                              ),
                              child: Row(
                                key: const ValueKey('vf:c171'),
                                spacing: 16.0,
                                children: [
                                  Container(
                                    key: const ValueKey('vf:c172'),
                                    width: 30.0,
                                    alignment: Alignment.topCenter,
                                    padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 1.2),
                                    child: Text(
                                      'a',
                                      key: const ValueKey('vf:c173'),
                                      style: TextStyle(fontSize: 24.0, fontWeight: FontWeight.w800, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                      textAlign: TextAlign.center,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                  Expanded(
                                    key: const ValueKey('vf:c174'),
                                    child: Container(
                                      key: const ValueKey('vf:c175'),
                                      child: Column(
                                        key: const ValueKey('vf:c176'),
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        mainAxisSize: MainAxisSize.min,
                                        spacing: 3.0,
                                        children: [
                                          Container(
                                            key: const ValueKey('vf:c177'),
                                            width: 70.0,
                                            alignment: Alignment.topLeft,
                                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                                            child: Text(
                                              'AMZN',
                                              key: const ValueKey('vf:c178'),
                                              style: TextStyle(fontSize: 16.0, fontWeight: FontWeight.w700, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                            ),
                                          ),
                                          Container(
                                            key: const ValueKey('vf:c179'),
                                            width: 80.0,
                                            alignment: Alignment.topLeft,
                                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                                            child: Text(
                                              'Amazon',
                                              key: const ValueKey('vf:c180'),
                                              style: TextStyle(fontSize: 11.0, color: const Color(0xFF6B6E73), fontFamily: 'Avenir Next', height: 1.2),
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                  Container(
                                    key: const ValueKey('vf:c181'),
                                    child: Column(
                                      key: const ValueKey('vf:c182'),
                                      crossAxisAlignment: CrossAxisAlignment.end,
                                      mainAxisSize: MainAxisSize.min,
                                      spacing: 3.0,
                                      children: [
                                        Container(
                                          key: const ValueKey('vf:c183'),
                                          width: 90.0,
                                          alignment: Alignment.topRight,
                                          padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 4.0),
                                          child: Text(
                                            '\$3,245.12',
                                            key: const ValueKey('vf:c184'),
                                            style: TextStyle(fontSize: 15.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                            textAlign: TextAlign.end,
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                          ),
                                        ),
                                        Container(
                                          key: const ValueKey('vf:c185'),
                                          width: 80.0,
                                          alignment: Alignment.topRight,
                                          padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.8),
                                          child: Text(
                                            '-0.34%',
                                            key: const ValueKey('vf:c186'),
                                            style: TextStyle(fontSize: 11.0, color: const Color(0xFFE5533D), fontFamily: 'Avenir Next', height: 1.2),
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
                          ),
                          Positioned(
                            key: const ValueKey('vf:c187'),
                            top: 25.0,
                            right: 136.0,
                            width: 64.0,
                            height: 20.0,
                            child: CustomPaint(
                              key: const ValueKey('vf:c188'),
                              size: const Size(64.0, 20.0),
                              painter: VectorPainter(
                                path: Path()..moveTo(1.0, 1.0)..lineTo(5.0, 3.3)..lineTo(14.0, 2.6)..lineTo(19.0, 5.6)..lineTo(28.0, 5.6)..lineTo(32.0, 9.3)..lineTo(36.0, 13.8)..lineTo(45.0, 13.8)..lineTo(50.0, 16.0)..lineTo(59.0, 16.7)..lineTo(63.0, 19.0),
                                stroke: const Color(0xFFE5533D),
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
          ],
        ),
      )),
      bottomNavigationBar: Material(
        key: const ValueKey('vf:c189'),
        color: const Color(0xFFFFFFFF),
        child: SafeArea(top: false, child: Container(
          key: const ValueKey('vf:c190'),
          padding: const EdgeInsets.fromLTRB(10.0, 12.0, 6.0, 10.0),
          decoration: BoxDecoration(
            color: const Color(0xFFFFFFFF),
            boxShadow: [BoxShadow(
              color: const Color(0x0F000000),
              blurRadius: 12.0,
              offset: Offset(0.0, -2.0),
            )],
          ),
          child: Row(
            key: const ValueKey('vf:c191'),
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                key: const ValueKey('vf:c192'),
                width: 60.0,
                padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                child: Column(
                  key: const ValueKey('vf:c193'),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      key: const ValueKey('vf:c194'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 2.0, 0.0, 0.0),
                      child: CustomPaint(
                        key: const ValueKey('vf:c195'),
                        size: const Size(22.0, 22.0),
                        painter: VectorPainter(
                          path: Path()..moveTo(0.0, 9.0)..lineTo(11.0, 0.0)..lineTo(22.0, 9.0)..lineTo(22.0, 22.0)..lineTo(0.0, 22.0)..close(),
                          fill: const Color(0xFF0038FF),
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c197'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                      margin: const EdgeInsets.fromLTRB(0.0, 8.0, 0.0, 0.0),
                      child: Text(
                        'Home',
                        key: const ValueKey('vf:c198'),
                        style: TextStyle(fontSize: 10.0, fontWeight: FontWeight.w600, color: const Color(0xFF0038FF), fontFamily: 'Avenir Next', height: 1.2),
                        textAlign: TextAlign.center,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ],
                ),
              ),
              Container(
                key: const ValueKey('vf:c199'),
                width: 60.0,
                padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                child: Column(
                  key: const ValueKey('vf:c200'),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      key: const ValueKey('vf:c201'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 3.0, 0.0, 0.0),
                      child: SizedBox(
                        key: const ValueKey('vf:c202'),
                        width: 22.0,
                        height: 20.0,
                        child: Stack(
                          key: const ValueKey('vf:c203'),
                          children: [
                            Positioned(
                              key: const ValueKey('vf:c204'),
                              left: 0.0,
                              top: 0.0,
                              right: 0.0,
                              height: 20.0,
                              child: Container(
                                key: const ValueKey('vf:c205'),
                                decoration: BoxDecoration(
                                  color: const Color(0xFFA1AFBA),
                                  borderRadius: BorderRadius.circular(4.0),
                                ),
                              ),
                            ),
                            Positioned(
                              key: const ValueKey('vf:c206'),
                              left: 3.0,
                              top: 4.0,
                              right: 3.0,
                              height: 11.0,
                              child: SizedBox(
                                key: const ValueKey('vf:c207'),
                                width: double.infinity,
                                height: 11.0,
                                child: CustomPaint(
                                  size: Size.infinite,
                                  painter: VectorPainter(
                                    path: Path()..moveTo(1.0, 10.0)..lineTo(6.0, 4.0)..lineTo(10.0, 7.0)..lineTo(15.0, 1.0),
                                    designSize: const Size(16.0, 11.0),
                                    stroke: const Color(0xFFFFFFFF),
                                    strokeWidth: 2.0,
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c209'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                      margin: const EdgeInsets.fromLTRB(0.0, 9.0, 0.0, 0.0),
                      child: Text(
                        'Chart',
                        key: const ValueKey('vf:c210'),
                        style: TextStyle(fontSize: 10.0, fontWeight: FontWeight.w500, color: const Color(0xFFA1AFBA), fontFamily: 'Avenir Next', height: 1.2),
                        textAlign: TextAlign.center,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ],
                ),
              ),
              Container(
                key: const ValueKey('vf:c211'),
                width: 60.0,
                padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                child: Column(
                  key: const ValueKey('vf:c212'),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      key: const ValueKey('vf:c213'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 4.0, 0.0, 0.0),
                      child: SizedBox(
                        key: const ValueKey('vf:c214'),
                        width: 22.0,
                        height: 19.0,
                        child: Stack(
                          key: const ValueKey('vf:c215'),
                          children: [
                            Positioned(
                              key: const ValueKey('vf:c216'),
                              left: 0.0,
                              top: 0.0,
                              right: 0.0,
                              height: 19.0,
                              child: Container(
                                key: const ValueKey('vf:c217'),
                                decoration: BoxDecoration(
                                  color: const Color(0xFFA1AFBA),
                                  borderRadius: BorderRadius.circular(4.0),
                                ),
                              ),
                            ),
                            Positioned(
                              key: const ValueKey('vf:c218'),
                              top: 7.0,
                              right: 0.0,
                              width: 9.0,
                              height: 6.0,
                              child: Container(
                                key: const ValueKey('vf:c219'),
                                width: 9.0,
                                height: 6.0,
                                decoration: BoxDecoration(
                                  color: const Color(0xFFFFFFFF),
                                  borderRadius: BorderRadius.circular(2.0),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c221'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                      margin: const EdgeInsets.fromLTRB(0.0, 9.0, 0.0, 0.0),
                      child: Text(
                        'Wallet',
                        key: const ValueKey('vf:c222'),
                        style: TextStyle(fontSize: 10.0, fontWeight: FontWeight.w500, color: const Color(0xFFA1AFBA), fontFamily: 'Avenir Next', height: 1.2),
                        textAlign: TextAlign.center,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ],
                ),
              ),
              Container(
                key: const ValueKey('vf:c223'),
                width: 60.0,
                padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                child: Column(
                  key: const ValueKey('vf:c224'),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      key: const ValueKey('vf:c225'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 2.0, 0.0, 0.0),
                      child: Container(
                        key: const ValueKey('vf:c226'),
                        width: 12.0,
                        height: 12.0,
                        decoration: BoxDecoration(
                          color: const Color(0xFFA1AFBA),
                          borderRadius: BorderRadius.circular(6.0),
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c227'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 1.0, 0.0, 0.0),
                      child: CustomPaint(
                        key: const ValueKey('vf:c228'),
                        size: const Size(22.0, 9.0),
                        painter: VectorPainter(
                          path: Path()..moveTo(0.0, 9.0)..lineTo(3.0, 2.0)..lineTo(11.0, 0.0)..lineTo(19.0, 2.0)..lineTo(22.0, 9.0)..close(),
                          fill: const Color(0xFFA1AFBA),
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c230'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                      margin: const EdgeInsets.fromLTRB(0.0, 8.0, 0.0, 0.0),
                      child: Text(
                        'Profile',
                        key: const ValueKey('vf:c231'),
                        style: TextStyle(fontSize: 10.0, fontWeight: FontWeight.w500, color: const Color(0xFFA1AFBA), fontFamily: 'Avenir Next', height: 1.2),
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
        )),
      ),
    );
  }
}
