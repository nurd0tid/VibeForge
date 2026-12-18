import 'package:flutter/material.dart';

import '../vectors.dart';
import '../components/method_card_widget.dart';

/// Deposit (/deposit)
class DepositPage extends StatelessWidget {
  const DepositPage({super.key});

  static const routeName = '/deposit';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const ValueKey('vf:c403'),
      backgroundColor: const Color(0xFFFFFFFF),
      body: SafeArea(child: Container(
        key: const ValueKey('vf:c404'),
        color: const Color(0xFFFFFFFF),
        child: Column(
          key: const ValueKey('vf:c405'),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(
              key: const ValueKey('vf:c406'),
              child: SingleChildScrollView(
                key: const ValueKey('vf:c407'),
                child: Column(
                  key: const ValueKey('vf:c408'),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      key: const ValueKey('vf:c409'),
                      padding: const EdgeInsets.fromLTRB(0.0, 16.0, 0.0, 0.0),
                      child: Container(
                        key: const ValueKey('vf:c410'),
                        padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 6.0),
                        child: Column(
                          key: const ValueKey('vf:c411'),
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Container(
                              key: const ValueKey('vf:c413'),
                              height: 26.0,
                              margin: const EdgeInsets.fromLTRB(0.0, 8.0, 0.0, 0.0),
                              child: Stack(
                                key: const ValueKey('vf:c414'),
                                children: [
                                  Positioned(
                                    key: const ValueKey('vf:c415'),
                                    left: 0.0,
                                    top: 0.0,
                                    right: 0.0,
                                    child: Align(
                                      key: const ValueKey('vf:c416'),
                                      alignment: Alignment.topCenter,
                                      child: Container(
                                        key: const ValueKey('vf:c417'),
                                        width: 175.0,
                                        alignment: Alignment.topCenter,
                                        padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 3.2),
                                        child: Text(
                                          'Deposit',
                                          key: const ValueKey('vf:c418'),
                                          style: TextStyle(fontSize: 19.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                          textAlign: TextAlign.center,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                        ),
                                      ),
                                    ),
                                  ),
                                  Positioned(
                                    key: const ValueKey('vf:c419'),
                                    left: 27.0,
                                    top: 1.0,
                                    width: 12.0,
                                    height: 22.0,
                                    child: CustomPaint(
                                      key: const ValueKey('vf:c420'),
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
                      key: const ValueKey('vf:c421'),
                      padding: const EdgeInsets.fromLTRB(22.0, 27.0, 20.0, 0.0),
                      child: Container(
                        key: const ValueKey('vf:c422'),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFFFFFF),
                          borderRadius: BorderRadius.circular(12.0),
                          border: Border.all(color: const Color(0xFF4160D7), width: 2.0),
                        ),
                        child: Stack(
                          key: const ValueKey('vf:c423'),
                          children: [
                            Container(
                              key: const ValueKey('vf:c424'),
                              padding: const EdgeInsets.fromLTRB(13.0, 13.0, 46.0, 10.0),
                              child: Row(
                                key: const ValueKey('vf:c427'),
                                crossAxisAlignment: CrossAxisAlignment.start,
                                spacing: 14.0,
                                children: [
                                  Container(
                                    key: const ValueKey('vf:c428'),
                                    width: 42.0,
                                    padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 10.0),
                                    decoration: BoxDecoration(
                                      color: const Color(0xFFEEF0FF),
                                      borderRadius: BorderRadius.circular(21.0),
                                    ),
                                    child: Column(
                                      key: const ValueKey('vf:c429'),
                                      crossAxisAlignment: CrossAxisAlignment.stretch,
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Container(
                                          key: const ValueKey('vf:c431'),
                                          alignment: Alignment.topCenter,
                                          padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 0.4),
                                          margin: const EdgeInsets.fromLTRB(0.0, 10.0, 0.0, 0.0),
                                          child: Text(
                                            '⌂',
                                            key: const ValueKey('vf:c432'),
                                            style: TextStyle(fontSize: 18.0, fontWeight: FontWeight.w800, color: const Color(0xFF1236C4), fontFamily: 'Avenir Next', height: 1.2),
                                            textAlign: TextAlign.center,
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  Expanded(
                                    key: const ValueKey('vf:c433'),
                                    child: Container(
                                      key: const ValueKey('vf:c434'),
                                      child: Column(
                                        key: const ValueKey('vf:c435'),
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        mainAxisSize: MainAxisSize.min,
                                        spacing: 7.0,
                                        children: [
                                          Container(
                                            key: const ValueKey('vf:c436'),
                                            width: 220.0,
                                            alignment: Alignment.topLeft,
                                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 4.0),
                                            child: Text(
                                              'Bank Transfer',
                                              key: const ValueKey('vf:c437'),
                                              style: TextStyle(fontSize: 15.0, fontWeight: FontWeight.w600, color: const Color(0xFF0B0B0F), fontFamily: 'Avenir Next', height: 1.2),
                                            ),
                                          ),
                                          Container(
                                            key: const ValueKey('vf:c438'),
                                            width: 170.0,
                                            alignment: Alignment.topLeft,
                                            child: Text(
                                              'Manually transfer the money to\nFastrade from your bank',
                                              key: const ValueKey('vf:c439'),
                                              style: TextStyle(fontSize: 11.0, color: const Color(0xFF6B6E73), fontFamily: 'Avenir Next', height: 1.45),
                                            ),
                                          ),
                                          Container(
                                            key: const ValueKey('vf:c440'),
                                            width: 120.0,
                                            alignment: Alignment.topLeft,
                                            padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 4.0),
                                            child: Text(
                                              '⚡ Instan | Free',
                                              key: const ValueKey('vf:c441'),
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
                              key: const ValueKey('vf:c425'),
                              top: 44.0,
                              right: 26.0,
                              width: 12.0,
                              height: 22.0,
                              child: CustomPaint(
                                key: const ValueKey('vf:c426'),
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
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c442'),
                      padding: const EdgeInsets.fromLTRB(22.0, 20.5, 20.0, 0.0),
                      child: MethodCardWidget(
                        key: const ValueKey('vf:c555'),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c463'),
                      padding: const EdgeInsets.fromLTRB(22.0, 20.5, 20.0, 0.0),
                      child: MethodCardWidget(
                        key: const ValueKey('vf:c556'),
                        badgeColor: const Color(0xFF1E2F62),
                        glyph: 'M',
                        glyphColor: const Color(0xFFF7C600),
                        title: 'Mandiri Virtual Account',
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c484'),
                      padding: const EdgeInsets.fromLTRB(22.0, 20.5, 20.0, 0.0),
                      child: MethodCardWidget(
                        key: const ValueKey('vf:c557'),
                        badgeColor: const Color(0xFF1E327B),
                        glyph: 'M',
                        title: 'Mandiri Virtual Account',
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
        key: const ValueKey('vf:c505'),
        color: const Color(0xFFFFFFFF),
        child: SafeArea(top: false, child: Container(
          key: const ValueKey('vf:c506'),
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
            key: const ValueKey('vf:c507'),
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                key: const ValueKey('vf:c508'),
                width: 60.0,
                padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                child: Column(
                  key: const ValueKey('vf:c509'),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      key: const ValueKey('vf:c510'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 2.0, 0.0, 0.0),
                      child: CustomPaint(
                        key: const ValueKey('vf:c511'),
                        size: const Size(22.0, 22.0),
                        painter: VectorPainter(
                          path: Path()..moveTo(0.0, 9.0)..lineTo(11.0, 0.0)..lineTo(22.0, 9.0)..lineTo(22.0, 22.0)..lineTo(0.0, 22.0)..close(),
                          fill: const Color(0xFFA1AFBA),
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c513'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                      margin: const EdgeInsets.fromLTRB(0.0, 8.0, 0.0, 0.0),
                      child: Text(
                        'Home',
                        key: const ValueKey('vf:c514'),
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
                key: const ValueKey('vf:c515'),
                width: 60.0,
                padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                child: Column(
                  key: const ValueKey('vf:c516'),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      key: const ValueKey('vf:c517'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 3.0, 0.0, 0.0),
                      child: SizedBox(
                        key: const ValueKey('vf:c518'),
                        width: 22.0,
                        height: 20.0,
                        child: Stack(
                          key: const ValueKey('vf:c519'),
                          children: [
                            Positioned(
                              key: const ValueKey('vf:c520'),
                              left: 0.0,
                              top: 0.0,
                              right: 0.0,
                              height: 20.0,
                              child: Container(
                                key: const ValueKey('vf:c521'),
                                decoration: BoxDecoration(
                                  color: const Color(0xFFA1AFBA),
                                  borderRadius: BorderRadius.circular(4.0),
                                ),
                              ),
                            ),
                            Positioned(
                              key: const ValueKey('vf:c522'),
                              left: 3.0,
                              top: 4.0,
                              right: 3.0,
                              height: 11.0,
                              child: SizedBox(
                                key: const ValueKey('vf:c523'),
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
                      key: const ValueKey('vf:c525'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                      margin: const EdgeInsets.fromLTRB(0.0, 9.0, 0.0, 0.0),
                      child: Text(
                        'Chart',
                        key: const ValueKey('vf:c526'),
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
                key: const ValueKey('vf:c527'),
                width: 60.0,
                padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                child: Column(
                  key: const ValueKey('vf:c528'),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      key: const ValueKey('vf:c529'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 4.0, 0.0, 0.0),
                      child: SizedBox(
                        key: const ValueKey('vf:c530'),
                        width: 22.0,
                        height: 19.0,
                        child: Stack(
                          key: const ValueKey('vf:c531'),
                          children: [
                            Positioned(
                              key: const ValueKey('vf:c532'),
                              left: 0.0,
                              top: 0.0,
                              right: 0.0,
                              height: 19.0,
                              child: Container(
                                key: const ValueKey('vf:c533'),
                                decoration: BoxDecoration(
                                  color: const Color(0xFF0038FF),
                                  borderRadius: BorderRadius.circular(4.0),
                                ),
                              ),
                            ),
                            Positioned(
                              key: const ValueKey('vf:c534'),
                              top: 7.0,
                              right: 0.0,
                              width: 9.0,
                              height: 6.0,
                              child: Container(
                                key: const ValueKey('vf:c535'),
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
                      key: const ValueKey('vf:c537'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                      margin: const EdgeInsets.fromLTRB(0.0, 9.0, 0.0, 0.0),
                      child: Text(
                        'Wallet',
                        key: const ValueKey('vf:c538'),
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
                key: const ValueKey('vf:c539'),
                width: 60.0,
                padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                child: Column(
                  key: const ValueKey('vf:c540'),
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      key: const ValueKey('vf:c541'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 2.0, 0.0, 0.0),
                      child: Container(
                        key: const ValueKey('vf:c542'),
                        width: 12.0,
                        height: 12.0,
                        decoration: BoxDecoration(
                          color: const Color(0xFFA1AFBA),
                          borderRadius: BorderRadius.circular(6.0),
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c543'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 1.0, 0.0, 0.0),
                      child: CustomPaint(
                        key: const ValueKey('vf:c544'),
                        size: const Size(22.0, 9.0),
                        painter: VectorPainter(
                          path: Path()..moveTo(0.0, 9.0)..lineTo(3.0, 2.0)..lineTo(11.0, 0.0)..lineTo(19.0, 2.0)..lineTo(22.0, 9.0)..close(),
                          fill: const Color(0xFFA1AFBA),
                        ),
                      ),
                    ),
                    Container(
                      key: const ValueKey('vf:c546'),
                      alignment: Alignment.topCenter,
                      padding: const EdgeInsets.fromLTRB(0.0, 0.0, 0.0, 2.0),
                      margin: const EdgeInsets.fromLTRB(0.0, 8.0, 0.0, 0.0),
                      child: Text(
                        'Profile',
                        key: const ValueKey('vf:c547'),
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
