import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/core/files.dart' show externalOpenerProvider;
import 'package:orvyn/features/ipo/book.dart' show bookPickerProvider;
import 'package:orvyn/features/ipo/contacts.dart' show contactsReaderProvider;
import 'package:orvyn/features/ipo/kit.dart' show IpoChip;
import 'package:orvyn/features/ipo/look.dart';
import 'package:orvyn/features/ipo/sheets.dart' show nextActions;

import 'calendar_screen_test.dart' show tapIt;
import 'support/fake_server.dart';
import 'support/harness.dart';

/// The phone's IPO screens (spec 0035 §12): what each button sends. The invented people are the design's.
Map<String, dynamic> _fixture() =>
    jsonDecode(File('../web/e2e/ipo-design.json').readAsStringSync()) as Map<String, dynamic>;

Future<AppHarness> _open(WidgetTester tester, String path, {void Function(AppHarness h)? more}) async {
  final f = _fixture();
  final h = AppHarness()..signedInAs(userJson(ent: ['money', 'ipo'], name: 'Aarav Sharma'));
  h.now = DateTime(2025, 12, 24, 15, 40);
  for (final (p, key) in [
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
    h.server.on('GET $p', (_) => f[key]);
  }
  h.server.on('GET /ipo/issues/nexa/round', (_) => {'round': f['round']});
  h.server.on(
    'GET /ipo/pool/sources',
    (_) => [
      {'id': 's1', 'name': 'HDFC Bank', 'kind': 'self', 'feePct': 0, 'repay': false, 'active': true},
      {'id': 's2', 'name': 'SBI Card', 'kind': 'card', 'feePct': 2.5, 'repay': false, 'active': true},
    ],
  );
  h.server.on(
    'GET /ipo/pool/partners',
    (_) => [
      {
        'id': 'ravi',
        'name': 'Ravi Kumar',
        'phone': '+91 98200 00000',
        'upi': 'ravi.k@okicici',
        'relation': 'Friend',
        'role': 'partner',
        'way': 'ready',
        'active': true,
        'share': {'kind': 'percent', 'value': 20},
        'panMask': null,
        'panVaultOnly': false,
      },
    ],
  );
  more?.call(h);
  await h.pump(tester);
  GoRouter.of(tester.element(find.byType(Scaffold).first)).go(path);
  await settle(tester);
  return h;
}

FakeRequest _last(AppHarness h, String route) =>
    h.server.calls.lastWhere((c) => '${c.method} ${c.path}' == route, orElse: () => throw TestFailure('no $route'));

Future<void> _tap(WidgetTester tester, String text) => tapIt(tester, find.text(text).last);

/// The pages build their lower cards only once scrolled to.
Future<void> _scrollTo(WidgetTester tester, String text) async {
  await tester.scrollUntilVisible(find.text(text), 300, scrollable: find.byType(Scrollable).first);
  await settle(tester);
}

void main() {
  test('allotment check words match the web (spec 0035 §5)', () {
    Map<String, dynamic> c(Map<String, dynamic> x) => {
      'state': 'found',
      'by': 'pan',
      'source': 'bigshare',
      'appliedShares': null,
      'allottedShares': null,
      ...x,
    };
    expect(checkWords(c({'allottedShares': 150, 'appliedShares': 300})), (
      'Bigshare: 150 of 300 shares allotted',
      'good',
    ));
    expect(checkWords(c({'allottedShares': 0, 'appliedShares': 150}))!.$1, 'Bigshare: not allotted (applied 150)');
    expect(
      checkWords(c({'state': 'not_found', 'by': 'application', 'source': 'mufg'}))!.$1,
      'MUFG Intime has no application for this application number',
    );
    expect(checkWords(null), isNull);
  });

  test('Send: a UPI link only with a real UPI ID and an amount', () {
    expect(
      upiPayUri('amit@okaxis', 'Amit Shah', 1494800, 'IPO Mega Power').toString(),
      'upi://pay?pa=amit%40okaxis&pn=Amit%20Shah&am=14948.00&cu=INR&tn=IPO%20Mega%20Power',
    );
    expect(upiPayUri('not-an-id', 'Amit', 100, ''), isNull);
    expect(upiPayUri('amit@okaxis', 'Amit', 0, ''), isNull);
  });

  test('numbers and words match the web', () {
    expect(inr(12345600), '₹1,23,456');
    expect(inr(-1500000), '−₹15,000');
    expect(inr(254400, plus: true), '+₹2,544');
    expect((pct(19), pct(7.5), pct(12, sign: false), pct(-3)), ('+19%', '+7.5%', '12%', '−3%'));
    expect((times(4.9), times(8), lakh(1840000)), ('4.9×', '8×', '18.4 lakh'));
    expect(dayRange('2026-01-07', '2026-01-12'), '7 to 12 Jan');
    expect(dayRange('2025-12-30', '2026-01-02'), '30 Dec to 2 Jan');
    expect(companyLetters('Nexa Mobility'), 'NM');
    expect(companyLetters('lumen'), 'LU');
    expect(waUri('98200 00000', 'Hi').toString(), 'https://wa.me/919820000000?text=Hi');
    expect(bookQuery(year: 2025, outcome: 'got'), '?year=2025&outcome=got');
    expect(
      growthOf([
        {'year': 'FY23', 'revenueCr': 1210, 'profitCr': 96, 'src': 1},
        {'year': 'FY24', 'revenueCr': 1500, 'profitCr': 120, 'src': 1},
        {'year': 'FY25', 'revenueCr': 1940, 'profitCr': 188, 'src': 2},
      ]),
      ('Revenue ₹1,210 → ₹1,940 cr in 3 years (27% a year); profit ₹96 → ₹188 cr.', 2),
    );
    // without a phone there is nobody to message
    expect(nextActions('asked', false).any((a) => a.$3 != null), isFalse);
  });

  testWidgets('Desk: ask the ones left, and send money: the UPI app opens, it is written down only once I say so', (
    tester,
  ) async {
    final h = await _open(
      tester,
      '/ipo',
      more: (h) {
        h.server.on(
          'POST /ipo/pool/rounds/r1/ask',
          (_) => [
            {
              'partnerId': 'amit',
              'name': 'Amit Verma',
              'phone': '9000000000',
              'text': 'Hi Amit',
              'url': 'https://wa.me/919000000000?text=Hi',
              'kind': 'ask',
            },
          ],
        );
        h.server.on('POST /ipo/pool/ledger', (_) => <String, dynamic>{});
        h.server.on('POST /ipo/pool/applications/a1/own-ok', (_) => <String, dynamic>{});
      },
    );
    expect(find.text('Closes Fri, 5 pm'), findsOneWidget);
    expect(find.text('Meridian: 2 captchas'), findsOneWidget);
    await _tap(tester, 'Ask the 2 left');
    await _tap(tester, 'Chat');
    expect(h.opened.last.toString(), 'https://wa.me/919000000000?text=Hi');
    expect(find.text('Opened'), findsOneWidget);
    await _tap(tester, 'Done');

    await _tap(tester, 'Send Dad ₹14,850');
    // the button that opened the sheet doesn't spin behind it
    expect(find.byType(CircularProgressIndicator), findsNothing);
    final upi = find.text('Open my UPI app');
    if (upi.evaluate().isNotEmpty) {
      await _tap(tester, 'Open my UPI app');
      expect(h.opened.last.scheme, 'upi');
    }
    expect(h.server.count('POST /ipo/pool/ledger'), 0);
    await tester.enterText(find.byType(TextField).last, '15000');
    await settle(tester);
    await _tap(tester, 'I sent ₹15,000');
    final sent = _last(h, 'POST /ipo/pool/ledger').body as Map;
    expect((sent['kind'], sent['amount'], sent['sourceId']), ('fund', 15000, 's1'));

    await _tap(tester, 'OK');
    expect(h.server.count('POST /ipo/pool/applications/a1/own-ok'), 1);
  });

  testWidgets('one IPO: how many accounts is worth it, and moving someone on in my round', (tester) async {
    final f = _fixture();
    final ravi = (f['round'] as Map)['rows'][1] as Map;
    final h = await _open(
      tester,
      '/ipo/nexa',
      more: (h) {
        final round = ((f['round'] as Map)['bar'] as Map)['id'];
        h.server.on(
          'GET /ipo/pool/rounds/$round',
          (_) => {
            'id': round,
            'issue': {'id': 'nexa', 'name': 'Nexa Mobility', 'listingPrice': null, 'priceMax': 297, 'gmp': 62},
            'applications': [
              {
                'id': 'app1',
                'partner': {'id': ravi['partnerId'], 'name': 'Ravi Kumar', 'upi': '', 'phone': ''},
                'lots': 1,
                'amountMinor': 1485000,
                'status': 'applied',
                'canUndo': true,
                'needMinor': 0,
                'check': null,
              },
            ],
          },
        );
        h.server.on('GET /ipo/pool/rounds/$round/checks', (_) => {'statusPage': null});
        h.server.on('PUT /ipo/pool/rounds/$round/partners', (_) => <String, dynamic>{});
      },
    );
    expect(find.text('+₹1,944'), findsOneWidget);
    await tapIt(tester, find.bySemanticsLabel('One fewer'));
    expect(find.text('Apply with 8'), findsOneWidget);
    await _scrollTo(tester, 'Ravi Kumar');
    await _tap(tester, 'Ravi Kumar');
    await _tap(tester, 'Mandate done');
    final put = h.server.calls.lastWhere((c) => c.method == 'PUT').body as Map;
    expect(put, {
      'partnerIds': [ravi['partnerId']],
      'status': 'mandate',
    });
  });

  testWidgets('allotment: a wrong captcha gives a new picture, a right one goes on to the next person', (tester) async {
    const png =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    final allot = _fixture()['allot'] as Map<String, dynamic>;
    final all = [...(allot['needs'] as List)];
    var done = 0;
    final h = await _open(
      tester,
      '/ipo/meridian/allotment',
      more: (h) {
        h.server.on('GET /ipo/issues/meridian/allotment', (_) => {...allot, 'needs': all.skip(done).toList()});
        h.server.on(
          'POST /ipo/issues/meridian/captcha',
          (_) => {
            'captcha': {'image': png, 'expiresAt': '2025-12-24T16:00:00Z'},
            'check': null,
          },
        );
        h.server.on('POST /ipo/issues/meridian/captcha/answer', (r) {
          if ((r.body as Map)['text'] == 'right') {
            done++;
            return {'captcha': null, 'wrong': false};
          }
          return {
            'captcha': {'image': png, 'expiresAt': '2025-12-24T16:00:00Z'},
            'wrong': true,
          };
        });
      },
    );
    expect(find.text('KFin wants the letters. 1 of 2, Mom is next.'), findsOneWidget);
    await tester.enterText(find.byType(TextField).last, 'nope');
    await settle(tester);
    await _tap(tester, 'Check Dad');
    expect(find.text('That wasn’t it. Try this one.'), findsOneWidget);
    await tester.enterText(find.byType(TextField).last, 'right');
    await settle(tester);
    await _tap(tester, 'Check Dad');
    expect(find.text('Mom’s allotment'), findsOneWidget);
    await tester.enterText(find.byType(TextField).last, 'right');
    await settle(tester);
    await _tap(tester, 'Check Mom');
    // nobody else: the sheet closes by itself
    expect(find.text('Mom’s allotment'), findsNothing);
    expect(h.server.count('POST /ipo/issues/meridian/captcha/answer'), 3);
  });

  testWidgets('money with people: file a payment once or always, settle directly, and write down what came back', (
    tester,
  ) async {
    final h = await _open(
      tester,
      '/ipo/settle',
      more: (h) {
        for (final p in ['/money/people/answer', '/money/people/settle', '/ipo/pool/ledger']) {
          h.server.on('POST $p', (_) => <String, dynamic>{});
        }
      },
    );
    await _tap(tester, 'Always file RAVI K as Ravi');
    await _tap(tester, 'Ravi returned it');
    final a = _last(h, 'POST /money/people/answer').body as Map;
    expect(a['always'], isFalse);
    expect(a['personId'], isNotNull);
    await tapIt(tester, find.text('Not IPO').first);
    expect((_last(h, 'POST /money/people/answer').body as Map)['personId'], isNull);
    await _tap(tester, 'Sana pays Neha');
    expect(h.server.count('POST /money/people/settle'), 1);
    await tester.tap(find.text('I got back'));
    await settle(tester);
    await tapIt(tester, find.textContaining(RegExp('^Save: ')));
    expect((_last(h, 'POST /ipo/pool/ledger').body as Map)['kind'], 'return');
  });

  testWidgets('a person: how they work changes in one tap and keeps the rest of them', (tester) async {
    final h = await _open(
      tester,
      '/ipo/people',
      more: (h) => h.server.on('PUT /ipo/pool/partners/ravi', (_) => <String, dynamic>{}),
    );
    expect(find.text('kept at the bottom'), findsOneWidget);
    await _tap(tester, 'Ravi Kumar');
    expect(find.text('Money with Ravi'), findsOneWidget);
    await _tap(tester, 'Quiet');
    final p = _last(h, 'PUT /ipo/pool/partners/ravi').body as Map;
    expect((p['way'], p['active'], p['upi']), ('quiet', true, 'ravi.k@okicici'));
  });

  testWidgets('contacts: each comes in as I say, only the name and number', (tester) async {
    final h = await _open(
      tester,
      '/ipo/contacts',
      more: (h) {
        h.server.on('POST /ipo/pool/partners/import', (_) => {'added': 2, 'skipped': 0});
        h.extraOverrides.add(
          contactsReaderProvider.overrideWithValue(
            () async => [(name: 'Neha', phone: '+91 98111 22334'), (name: 'Kunal', phone: '+91 97690 55443')],
          ),
        );
      },
    );
    await _tap(tester, 'Neha');
    await _tap(tester, 'Ask first');
    await _tap(tester, 'Backer');
    await _tap(tester, 'Kunal');
    await tester.tap(find.text('Add 2 people'));
    await settle(tester);
    expect((_last(h, 'POST /ipo/pool/partners/import').body as Map)['people'], [
      {'name': 'Neha', 'phone': '+91 98111 22334', 'role': 'backer'},
      {'name': 'Kunal', 'phone': '+91 97690 55443', 'way': 'ask'},
    ]);
    expect(find.text('Everyone'), findsNothing);
    expect(find.text('kept at the bottom'), findsOneWidget);
  });

  testWidgets('the Book: filters, export, and a sheet that comes in only when I say, then undone', (tester) async {
    Uint8List? saved;
    final h = await _open(
      tester,
      '/ipo/book',
      more: (h) {
        h.server.on('POST /ipo/book/imports', (_) => {'id': 'imp'});
        h.server.on('POST /ipo/book/imports/imp/confirm', (_) => {'added': 182});
        h.server.on('PUT /ipo/book/imports/imp/person', (_) => <String, dynamic>{});
        h.server.on('DELETE /ipo/book/imports/imp', (_) => <String, dynamic>{});
        h.server.on('GET /ipo/book/export', (_) => {'ok': true});
        h.extraOverrides
          ..add(bookPickerProvider.overrideWithValue(() async => (bytes: Uint8List(3), name: 'ipos.xlsx')))
          ..add(
            externalOpenerProvider.overrideWithValue((bytes, name, mime) async {
              saved = bytes;
              expect(name, 'orvyn-ipo-book-2025.xlsx');
              return true;
            }),
          );
      },
    );
    await tapIt(tester, find.widgetWithText(IpoChip, 'Allotted').first);
    await _tap(tester, 'Any result');
    expect(find.widgetWithText(IpoChip, 'Any result'), findsOneWidget);
    await _tap(tester, 'Export');
    expect(_last(h, 'GET /ipo/book/export').query, {'year': '2025'});
    expect(saved, isNotNull);
    await _tap(tester, 'Import my sheet');
    expect(find.text('Your columns'), findsOneWidget);
    await _tap(tester, 'Add');
    expect(_last(h, 'PUT /ipo/book/imports/imp/person').body, {'name': 'Chotu', 'as': 'add'});
    expect(h.server.count('POST /ipo/book/imports/imp/confirm'), 0);
    await tester.tap(find.text('Bring in 182 rows'));
    await settle(tester);
    expect(find.text('182 rows came in'), findsOneWidget);
    await _tap(tester, 'Undo');
    expect(h.server.count('DELETE /ipo/book/imports/imp'), 1);
    expect(find.text('182 rows came in'), findsNothing);
  });

  testWidgets('the month: its card cash opens Cash from card, filled in', (tester) async {
    await _open(tester, '/ipo/month');
    await tester.tap(find.text('Plan the card cash'));
    await settle(tester);
    expect(find.text('Cash from card'), findsOneWidget);
    expect(find.widgetWithText(TextField, '45000'), findsOneWidget);
  });

  testWidgets('links from notifications still land: People, a round, and a screen that could not load', (tester) async {
    await _open(
      tester,
      '/ipo?tab=people',
      more: (h) => h.server.on(
        'GET /ipo/pool/rounds/r9',
        (_) => {
          'id': 'r9',
          'issue': {'id': 'nexa'},
        },
      ),
    );
    expect(find.text('kept at the bottom'), findsOneWidget);
    GoRouter.of(tester.element(find.byType(Scaffold).first)).go('/ipo/pool/rounds/r9');
    await settle(tester, 24);
    expect(find.text('Worth it?'), findsOneWidget);
    GoRouter.of(tester.element(find.byType(Scaffold).first)).go('/ipo/unknown');
    await settle(tester);
    expect(find.text('This didn’t load'), findsOneWidget);
    expect(find.text('Try again'), findsOneWidget);
  });
}
