import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';

/// Real Mona Sans in widget tests, so layout (and overflow) matches the phone instead of the square test font.
Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  for (final (family, files) in [
    ('Mona Sans', ['Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold'].map((w) => 'assets/fonts/MonaSans-$w.ttf')),
    ('Mona Sans Num', ['assets/fonts/MonaSansNum-Bold.ttf']),
    ('GeistMono', ['assets/fonts/GeistMono-Regular.ttf']),
  ]) {
    final loader = FontLoader(family);
    for (final f in files) {
      loader.addFont(Future.value(ByteData.sublistView(File(f).readAsBytesSync())));
    }
    await loader.load();
  }
  await testMain();
}
