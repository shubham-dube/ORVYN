import 'dart:async';
import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/app/router.dart';
import 'package:orvyn/features/money_card_share.dart';
import 'package:orvyn/features/money_cards.dart';
import 'package:orvyn/features/money_screen.dart';
import 'package:orvyn/features/sheets.dart';
import 'package:orvyn/money/card_share.dart';
import 'package:orvyn/vault/vault.dart';
import 'package:orvyn/vault/vault_crypto.dart';

import 'calendar_screen_test.dart' show seed, tapIt;
import 'money_screen_test.dart' show openMoney;
import 'money_screens_test.dart' show screenFonts;
import 'support/fake_server.dart';
import 'support/harness.dart';

// spec 0034 §4, ADR-0025: card details in the Vault, shared to WhatsApp and by a secure link the owner allows.
// Invented person, card and numbers.
// a real 1×1 image, so it can be drawn
const _png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const _light = KdfParams(ops: 1, memKiB: 256);

class FakeCardNative implements CardNative {
  final secured = <bool>[];
  final shared = <({String text, List<SharePhoto> photos, bool whatsapp})>[];
  @override
  Future<void> secure(bool on) async => secured.add(on);
  @override
  Future<bool> hasWhatsApp() async => true;
  @override
  Future<bool> share({required String text, List<SharePhoto> photos = const [], bool whatsapp = false}) async {
    shared.add((text: text, photos: photos, whatsapp: whatsapp));
    return true;
  }
}

/// The Vault check's Open button.
const _screens = String.fromEnvironment('SCREENS') != '';
Future<void> _shot(WidgetTester tester, String name) async {
  if (!_screens) return;
  await tester.pumpAndSettle(const Duration(milliseconds: 100));
  await expectLater(find.byType(MaterialApp).first, matchesGoldenFile('screens/phone-$name.png'));
}

final _open = find.descendant(of: find.byType(VaultCheck), matching: find.text('Open'));

/// Scrolled into the sheet first, then tapped.
Future<void> _tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pump();
  await tapIt(tester, f);
}

void main() {
  testWidgets('Card details kept in the Vault, shared to WhatsApp, and by a link the owner allows', (tester) async {
    if (_screens) await tester.runAsync(screenFonts);
    final native = FakeCardNative();
    final h = AppHarness()
      ..signedInAs(userJson(ent: ['money', 'vault']))
      ..extraOverrides.addAll([
        vaultKdfProvider.overrideWithValue(_light),
        vaultRunnerProvider.overrideWithValue(<T>(job) async => job()),
        linkKdfProvider.overrideWithValue(const KdfParams(ops: 1, memKiB: 1024)),
        cardNativeProvider.overrideWithValue(native),
        cardPhotoProvider.overrideWithValue(
          ({required bool camera}) async => (bytes: base64Decode(_png), mime: 'image/jpeg'),
        ),
      ]);
    h.server.on(
      'GET /money/cards',
      (_) => {
        'suggestions': <dynamic>[],
        'groups': <dynamic>[],
        'dues': {'dues': <dynamic>[], 'totalMinor': 0, 'shortMinor': 0, 'plan': <dynamic>[], 'uncoveredMinor': 0},
        'costs': <dynamic>[],
      },
    );
    var links = <dynamic>[];
    h.server.on('GET /vault/links', (_) => links);
    final made = <Object?>[];
    final photoParts = <Object?>[];
    h.server.on('POST /vault/links', (r) {
      made.add(r.body);
      h.server.on('POST /vault/links/${(r.body as Map)['id']}/parts', (p) {
        photoParts.add(p.body);
        return const Reply(204, null);
      });
      return const Reply(201, null);
    });
    Object? answered;
    h.server.on('POST /vault/links/asks/a1/answer', (r) {
      answered = r.body;
      return const Reply(204, null);
    });
    final b = await openMoney(
      tester,
      h,
      seedRows: (b) =>
          seed(b, 'money.account', 'k1', {'name': 'Yarra card', 'kind': 'card', 'network': 'visa', 'last4': '1111'}),
    );
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    final money = tester.element(find.byType(MoneyScreen));
    final c = ProviderScope.containerOf(money);
    await tester.runAsync(() => c.read(vaultProvider.notifier).setup('kiran vault passphrase'));
    await settle(tester);
    unawaited(showGlassSheet<void>(money, (_) => const CardsSheet()));
    await settle(tester, 20);
    expect(find.text('YOUR CARDS'), findsOneWidget);
    expect(find.text('No details kept'), findsOneWidget);

    // details: the Vault password every time; no screenshots while open
    await tapIt(tester, find.byKey(const Key('card-k1')));
    expect(native.secured, [true]);
    await _shot(tester, 'unlock');
    await tester.enterText(find.byKey(const Key('vault-check-pass')), 'not it');
    await tapIt(tester, _open);
    await settle(tester);
    expect(find.text('That isn’t your Vault password.'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('vault-check-pass')), 'kiran vault passphrase');
    await tapIt(tester, _open);
    await settle(tester);
    await tester.enterText(find.byKey(const Key('card-holder')), 'KIRAN RAO');
    await tester.enterText(find.byKey(const Key('card-number')), '4111111111111111');
    await tester.enterText(find.byKey(const Key('card-expiry')), '08/29');
    await tester.enterText(find.byKey(const Key('card-cvv')), '123');
    await tester.enterText(find.byKey(const Key('card-pin')), '4321');
    await tapIt(tester, find.bySemanticsLabel('Take the front photo'));
    await settle(tester);
    expect(find.text('Front photo ✓'), findsOneWidget);
    await _shot(tester, 'addcard');
    await tapIt(tester, find.byKey(const Key('card-save')));
    await settle(tester, 20);
    expect(find.text('Hides in'), findsOneWidget);
    expect(find.textContaining(RegExp(r'^0:\d\d$')), findsOneWidget);
    expect(find.text('KIRAN RAO'), findsOneWidget);
    expect(find.text('4111 1111 1111 1111'), findsNothing); // hidden until Show
    await _shot(tester, 'details');
    // kept encrypted: the server holds a blob, and the card only the item's id
    final itemKey = b.rows.keys.singleWhere((k) => k.startsWith('vault.item/'));
    expect(jsonEncode(b.rows[itemKey]), isNot(contains('4111')));
    expect(b.rows['money.account/k1']!['vaultItemId'], itemKey.split('/').last);
    Navigator.of(tester.element(find.text('KIRAN RAO'))).pop();
    await settle(tester);
    expect(native.secured, [true, false]);

    // share: pick, unlock again, CVV off at first and warns; WhatsApp gets the text and the front photo
    await tapIt(tester, find.byKey(const Key('card-pick-k1')));
    await tapIt(tester, find.byKey(const Key('cards-share')));
    await tester.enterText(find.byKey(const Key('vault-check-pass')), 'kiran vault passphrase');
    await tapIt(tester, _open);
    await settle(tester);
    await _tap(tester, find.descendant(of: find.byKey(const Key('share-cvv')), matching: find.byType(Switch)));
    expect(find.textContaining('anyone who sees it can pay'), findsOneWidget);
    await _shot(tester, 'share');
    await _tap(tester, find.descendant(of: find.byKey(const Key('share-cvv')), matching: find.byType(Switch)));
    await _tap(tester, find.bySemanticsLabel('WhatsApp message'));
    await tapIt(tester, find.byKey(const Key('share-next')));
    final text = tester.widget<Text>(find.byKey(const Key('share-text'))).data!;
    expect(text, 'Yarra card · Visa\nName: KIRAN RAO\nNumber: 4111 1111 1111 1111\nValid till: 08/29');
    await _shot(tester, 'whatsapp');
    await tapIt(tester, find.byKey(const Key('share-whatsapp')));
    await settle(tester);
    expect(native.shared.single.whatsapp, isTrue);
    expect(native.shared.single.text, isNot(contains('4321')));
    expect(native.shared.single.photos.single.name, 'Yarra card-front.jpeg');

    // a secure link: sealed on the phone; the server gets no details in the clear
    await tapIt(tester, find.byKey(const Key('card-pick-k1')));
    await tapIt(tester, find.byKey(const Key('cards-share')));
    await tester.enterText(find.byKey(const Key('vault-check-pass')), 'kiran vault passphrase');
    await tapIt(tester, _open);
    await settle(tester);
    expect(find.bySemanticsLabel('Secure link'), findsOneWidget); // the safer way is chosen at first
    await tapIt(tester, find.byKey(const Key('share-next')));
    await tester.enterText(find.byKey(const Key('link-words')), 'amber otter quill tango');
    await _shot(tester, 'link');
    await tester.runAsync(() async {
      await tester.ensureVisible(find.byKey(const Key('link-make')));
      await tester.pump();
      await tester.tap(find.byKey(const Key('link-make')));
      await Future<void>.delayed(const Duration(seconds: 3));
    });
    await settle(tester, 20);
    final body = made.single! as Map<String, dynamic>;
    expect(jsonEncode(body), isNot(contains('4111')));
    expect(jsonEncode(body), isNot(contains('KIRAN')));
    expect((body['parts'] as List).map((p) => (p as Map)['field']), ['label', 'name', 'number', 'expiry']);
    // the front photo goes on its own, sealed too
    expect(photoParts, hasLength(1));
    expect(((photoParts.single! as Map)['parts'] as List).single['field'], 'front');
    final url = tester.widget<SelectableText>(find.byKey(const Key('link-url'))).data!;
    expect(url, matches(RegExp('/l/${body['id']}#[A-Za-z0-9_-]{43}\$')));
    expect(body['label'], '');
    await _shot(tester, 'link-made');
    Navigator.of(tester.element(find.byKey(const Key('link-url')))).pop(); // the link screen
    await settle(tester);
    Navigator.of(tester.element(find.byType(ShareScreen))).pop();
    await settle(tester);
    Navigator.of(tester.element(find.text('YOUR CARDS'))).pop();
    await settle(tester);

    // someone asks: the push opens the review; the fingerprint, then CVV stays off unless turned on
    links = [
      {
        'id': 'l1',
        'cardIds': ['k1'],
        'fields': [
          {'card': 'k1', 'field': 'name'},
          {'card': 'k1', 'field': 'number'},
          {'card': 'k1', 'field': 'cvv'},
        ],
        'endsAt': '2026-11-16T10:30:00.000Z',
        'viewMinutes': 2,
        'state': 'open',
        'endedBy': null,
        'tries': 0,
        'createdAt': '2026-11-16T09:00:00.000Z',
        'asks': [
          {
            'id': 'a1',
            'cards': null,
            'browser': 'Chrome on Windows',
            'place': null,
            'state': 'asking',
            'createdAt': '2026-11-16T09:29:30.000Z',
          },
        ],
      },
    ];
    c.read(routerProvider).go('/money?view=cards&ask=a1');
    await settle(tester, 20);
    expect(find.text('Allow them?'), findsOneWidget);
    expect(find.text('Chrome on Windows'), findsOneWidget);
    // the CVV is asked for but off until turned on
    expect(
      find.byWidgetPredicate(
        (w) => w is Semantics && w.properties.label == 'Yarra card: CVV' && w.properties.checked == false,
      ),
      findsOneWidget,
    );
    await _shot(tester, 'approve');
    await _tap(tester, find.byKey(const Key('allow-k1-name')));
    final prompts = h.auth.prompts;
    await _tap(tester, find.byKey(const Key('ask-yes')));
    await settle(tester);
    expect(h.auth.prompts, prompts + 1, reason: 'Allow asks for the fingerprint first');
    expect(answered, {
      'allow': [
        {'card': 'k1', 'field': 'number'},
      ],
      'minutes': 2,
    });
  });

  test('the message: grouped number, network, never the PIN', () {
    expect(groupNumber('378282246310005'), '3782 822463 10005');
    expect(
      cardMessage([
        const ShareCard(title: 'Yarra card', network: 'rupay', number: '6080 1234 5678 9012', cvv: '999'),
        const ShareCard(title: 'Quill card', holder: 'A N OTHER'),
      ], shareDefault),
      'Yarra card · RuPay\nNumber: 6080 1234 5678 9012\n\nQuill card\nName: A N OTHER',
    );
  });
}
