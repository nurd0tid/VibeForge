import 'package:flutter/foundation.dart';

/// App state for Bottom bar demo, shared by every page.
class AppState extends ChangeNotifier {
  AppState._();

  static final instance = AppState._();

  /// Restore every value to its initial value.
  void reset() {
    notifyListeners();
  }
}
