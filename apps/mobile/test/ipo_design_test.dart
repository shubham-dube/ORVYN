import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/features/ipo/contacts.dart' show contactsReaderProvider;

import 'money_screens_test.dart' show screenFonts;
import 'support/harness.dart';

/// Every phone screen of the IPO redesign (spec 0035 §12) with the design's own invented people and figures, light and
/// dark: it draws, whole, with nothing running off a side. With `--dart-define=SCREENS=1 --update-goldens` it also saves
/// the pictures under screens/, to lay beside the canvas. Never commit those.
const _out = String.fromEnvironment('SCREENS');

const _screens = [
  ('PDesk', '/ipo', 1008.0, 'Needs you'),
  ('PIpo', '/ipo/nexa', 2700.0, 'My round'),
  ('PAllot', '/ipo/meridian/allotment', 844.0, 'Check Dad'),
  ('PMonth', '/ipo/month', 952.0, 'Plan the card cash'),
  ('PSettle', '/ipo/settle', 1417.0, 'From your bank SMS'),
  ('PPeople', '/ipo/people', 1125.0, 'Import contacts'),
  ('PPerson', '/ipo/people/ravi', 1300.0, 'Money with Ravi'),
  ('PContacts', '/ipo/contacts', 844.0, 'Add 3 people'),
  ('PBook', '/ipo/book', 1500.0, 'Import my sheet'),
  ('PImport', '/ipo/book/import?id=imp', 1500.0, 'Your columns'),
];

/// Letters on white, as a registrar draws them.
Future<String> _captcha() async {
  final r = ui.PictureRecorder();
  final c = Canvas(r)..drawColor(const Color(0xFFFFFFFF), BlendMode.src);
  final p = TextPainter(
    text: const TextSpan(
      text: 'x7 Kp 2q',
      style: TextStyle(fontSize: 44, color: Color(0xFF222222), fontFamily: 'Geist'),
    ),
    textDirection: TextDirection.ltr,
  )..layout();
  p.paint(c, const Offset(40, 18));
  final png = await (await r.endRecording().toImage(300, 96)).toByteData(format: ui.ImageByteFormat.png);
  return 'data:image/png;base64,${base64Encode(png!.buffer.asUint8List())}';
}

void main() {
  final f = jsonDecode(File('../web/e2e/ipo-design.json').readAsStringSync()) as Map<String, dynamic>;

  for (final dark in [false, true]) {
    testWidgets('the IPO screens draw as designed, ${dark ? 'dark' : 'light'}', (tester) async {
      await tester.runAsync(screenFonts);
      final image = (await tester.runAsync(_captcha))!;
      tester.platformDispatcher.platformBrightnessTestValue = dark ? Brightness.dark : Brightness.light;
      addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
      final h = AppHarness()..signedInAs(userJson(ent: ['today', 'money', 'ipo'], name: 'Aarav Sharma'));
      h.now = DateTime(2025, 12, 24, 15, 40);
      for (final (path, key) in [
        ('/ipo/desk', 'desk'),
        ('/ipo/issues/nexa', 'issue'),
        ('/ipo/issues/meridian/allotment', 'allot'),
        ('/ipo/people', 'people'),
        ('/ipo/people/ravi', 'person'),
        ('/ipo/settle', 'settle'),
        ('/ipo/month', 'month'),
        ('/ipo/book', 'book'),
        ('/ipo/book/imports/imp', 'imported'),
      ]) {
        h.server.on('GET $path', (_) => f[key]);
      }
      h.server.on('GET /ipo/issues/nexa/round', (_) => {'round': f['round']});
      h.server.on(
        'POST /ipo/issues/meridian/captcha',
        (_) => {
          'captcha': {'image': image, 'expiresAt': '2025-12-24T16:00:00Z'},
          'check': null,
        },
      );
      h.extraOverrides.add(
        contactsReaderProvider.overrideWithValue(
          () async => [
            (name: 'Rohan (Bhai)', phone: '+91 99300 11223'),
            (name: 'Neha Joshi', phone: '+91 98111 22334'),
            (name: 'Kunal Mehra', phone: '+91 97690 55443'),
            (name: 'Anil Sharma', phone: '+91 90040 66778'),
            (name: 'Bhavna Patel', phone: '+91 98330 77889'),
            (name: 'Chirag Desai', phone: '+91 99870 88990'),
          ],
        ),
      );
      await h.pump(tester);
      for (final (name, path, height, has) in _screens) {
        tester.view.physicalSize = Size(1170, height * 3);
        GoRouter.of(tester.element(find.byType(Scaffold).first)).go(path);
        await settle(tester);
        if (name == 'PContacts') {
          for (final (who, to) in [('Rohan (Bhai)', 'Ready'), ('Neha Joshi', 'Backer'), ('Kunal Mehra', 'Ask first')]) {
            await tester.tap(find.text(who));
            await settle(tester, 4);
            if (to == 'Ask first') continue;
            await tester.tap(find.bySemanticsLabel('Ask first').last);
            await settle(tester);
            await tester.tap(find.text(to).last);
            await settle(tester);
          }
        }
        if (name == 'PAllot') {
          final context = tester.element(find.byType(Image).last);
          await tester.runAsync(() => precacheImage((tester.widget(find.byType(Image).last) as Image).image, context));
          await settle(tester);
        }
        expect(tester.takeException(), isNull, reason: name);
        expect(find.text(has), findsWidgets, reason: name);
        if (_out.isNotEmpty) {
          await expectLater(
            find.byType(MaterialApp).first,
            matchesGoldenFile('screens/ipo-$name-${dark ? 'dark' : 'light'}.png'),
          );
        }
        if (name == 'PAllot') {
          await tester.tapAt(const Offset(200, 60));
          await settle(tester);
        }
      }
    });
  }
}
