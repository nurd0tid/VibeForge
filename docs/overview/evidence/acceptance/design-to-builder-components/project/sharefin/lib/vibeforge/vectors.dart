import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter/material.dart';

class VectorPainter extends CustomPainter {
  VectorPainter({required this.path, this.designSize, this.fill, this.gradient, this.stroke, this.strokeWidth = 1, this.strokeCap = StrokeCap.round, this.dash = const []});

  final Path path;
  /// When set, the path was drawn in this size and is scaled to the painted size; the stroke width is not scaled.
  final Size? designSize;
  final Color? fill;
  final Gradient? gradient;
  final Color? stroke;
  final double strokeWidth;
  final StrokeCap strokeCap;
  /// Dash lengths along the stroke, repeated: drawn, skipped, drawn… Empty is a solid stroke.
  final List<double> dash;

  /// The parts of [source] the dash lengths draw, measured along each contour.
  static Path dashed(Path source, List<double> lengths) {
    final out = Path();
    for (final metric in source.computeMetrics()) {
      var distance = 0.0;
      var index = 0;
      while (distance < metric.length) {
        final length = lengths[index % lengths.length];
        final end = distance + length < metric.length ? distance + length : metric.length;
        if (index.isEven && length > 0) {
          out.addPath(metric.extractPath(distance, end), Offset.zero);
        }
        distance = end;
        index++;
      }
    }
    return out;
  }

  @override
  void paint(Canvas canvas, Size size) {
    final design = designSize;
    final path = design == null || design.width <= 0 || design.height <= 0
        ? this.path
        : this.path.transform(Matrix4.diagonal3Values(size.width / design.width, size.height / design.height, 1).storage);
    if (fill != null || gradient != null) {
      final paint = Paint()..style = PaintingStyle.fill;
      if (gradient != null) {
        paint.shader = gradient!.createShader(Offset.zero & size);
      } else {
        paint.color = fill!;
      }
      canvas.drawPath(path, paint);
    }
    if (stroke != null && strokeWidth > 0) {
      canvas.drawPath(
        dash.isEmpty ? path : dashed(path, dash),
        Paint()
          ..style = PaintingStyle.stroke
          ..color = stroke!
          ..strokeWidth = strokeWidth
          ..strokeCap = strokeCap
          ..strokeJoin = StrokeJoin.round,
      );
    }
  }

  /// Artwork lets taps through to the widgets under it, like a sparkline drawn over a tappable row. A vector
  /// with its own On tap action is wrapped in an opaque GestureDetector, which takes the tap itself.
  @override
  bool? hitTest(Offset position) => false;

  @override
  bool shouldRepaint(VectorPainter oldDelegate) =>
      oldDelegate.path != path || oldDelegate.designSize != designSize || oldDelegate.fill != fill || oldDelegate.gradient != gradient || oldDelegate.stroke != stroke || oldDelegate.strokeWidth != strokeWidth || oldDelegate.strokeCap != strokeCap || !listEquals(oldDelegate.dash, dash);
}

/// A dashed border drawn inside a box, where Border.all would draw a solid one, following its rounded corners.
class DashedBorderPainter extends CustomPainter {
  DashedBorderPainter({required this.color, required this.width, required this.dash, this.borderRadius = BorderRadius.zero});

  /// No border is drawn without a color.
  final Color? color;
  final double width;
  /// Dash lengths around the border, repeated: drawn, skipped, drawn…
  final List<double> dash;
  final BorderRadius borderRadius;

  @override
  void paint(Canvas canvas, Size size) {
    final color = this.color;
    if (color == null || width <= 0 || size.isEmpty) return;
    final outline = borderRadius.toRRect(Offset.zero & size).deflate(width / 2);
    canvas.drawPath(
      VectorPainter.dashed(Path()..addRRect(outline), dash),
      Paint()
        ..style = PaintingStyle.stroke
        ..color = color
        ..strokeWidth = width,
    );
  }

  @override
  bool shouldRepaint(DashedBorderPainter oldDelegate) =>
      oldDelegate.color != color || oldDelegate.width != width || oldDelegate.borderRadius != borderRadius || !listEquals(oldDelegate.dash, dash);
}
