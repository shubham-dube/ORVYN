import 'package:drift/drift.dart' show driftRuntimeOptions;
import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvyn/core/api.dart';
import 'package:orvyn/core/session_store.dart';
import 'package:orvyn/money/capture.dart';
import 'package:orvyn/money/money.dart';
import 'package:orvyn/sync/db.dart';
import 'package:orvyn/sync/sync_client.dart';

import 'support/fake_server.dart';

/// Capture on the phone never makes an account (spec 0034 §2, ADR-0023). Made-up messages only.
void main() {
  setUpAll(() => driftRuntimeOptions.dontWarnAboutMultipleDatabases = true);

  late SyncClient sync;
  setUp(() {
    final api = Api(baseUrl: 'http://api.test', store: MemorySessionStore(), adapter: FakeServer());
    sync = SyncClient(db: LocalDb(NativeDatabase.memory()), api: api, node: 'phone');
  });
  final at = DateTime.utc(2026, 12, 22, 9, 40);
  Captured sms(String text, int min) => Captured(
    source: 'sms',
    text: text,
    at: at.add(Duration(minutes: min)),
  );
  Future<List<Map<String, dynamic>>> payments() async => [
    for (final r in await sync.watch(moneyTransaction).first) r.data,
  ];
  Future<List<AccountItem>> accounts() async => [
    for (final r in await sync.watch(moneyAccount).first) AccountItem(r.id, r.data),
  ];

  test('3 digits find the 4-digit account; a bank not added waits with its hint; nothing is made', () async {
    final hdfc = await sync.upsert(moneyAccount, {'name': 'HDFC savings', 'kind': 'bank', 'last4': '4417'});
    final added = await processCaptured(sync, [
      sms('Sent Rs.240.00\nFrom HDFC Bank A/C *417\nTo SWIGGY\nOn 22/12/26\nRef 432112345678', 0),
      sms('Rs.540.00 spent on Kotak Bank Debit Card XX7734 at BLINKIT on 22-12-2026. Not you? Call 18602662666', 3),
    ], syncAfter: false);
    expect(added, 2);
    final p = await payments();
    final swiggy = p.firstWhere((x) => x['amountMinor'] == 24000);
    final blinkit = p.firstWhere((x) => x['amountMinor'] == 54000);
    expect(swiggy['accountId'], hdfc);
    expect(swiggy['accountHint'], isNull);
    expect(blinkit['accountId'], isNull);
    expect(blinkit['accountHint'], {'institution': 'Kotak', 'last4': '7734', 'kind': 'bank'});
    expect((await accounts()).map((a) => a.name), ['HDFC savings']);
  });

  test('a debit card of the only HDFC account goes there, and its digits are learned', () async {
    final hdfc = await sync.upsert(moneyAccount, {'name': 'HDFC savings', 'kind': 'bank', 'last4': '4417'});
    await processCaptured(sync, [
      sms('Rs.1,200.00 spent on HDFC Bank Debit Card XX3308 at DMART on 22-12-2026. Not you? Call 18002586161', 0),
    ], syncAfter: false);
    expect((await payments()).single['accountId'], hdfc);
    final a = (await accounts()).single;
    expect(a.identities.map((i) => i.toJson()), [
      {'t': 'digits', 'v': '3308', 'by': 'learned'},
    ]);
  });

  Future<List<Map<String, dynamic>>> points() async => [for (final r in await sync.watch(moneyPoint).first) r.data];

  test('the balance a bank SMS prints is kept as a figure, once; a balance-only SMS too (spec 0034 §3)', () async {
    final hdfc = await sync.upsert(moneyAccount, {'name': 'HDFC savings', 'kind': 'bank', 'last4': '4417'});
    final text = 'Rs.240.00 debited from A/c XX4417 on 22-12-26 to SWIGGY. Avl Bal: Rs 12,165.00';
    await processCaptured(sync, [sms(text, 0), sms(text, 0)], syncAfter: false);
    await processCaptured(sync, [
      sms('HDFC Bank: Avl bal in A/c XX4417 is Rs.11,000.50 on 22-12-26', 30),
    ], syncAfter: false);
    final p = await points();
    expect(p, hasLength(2));
    expect({...p.first}..remove('id'), {
      'accountId': hdfc,
      'poolId': null,
      'at': at.toIso8601String(),
      'kind': 'balance',
      'amountMinor': 1216500,
      'source': 'sms',
    });
    expect(p.last, containsPair('amountMinor', 1100050));
    expect(p.any((x) => '$x'.contains('SWIGGY')), isFalse, reason: 'only the figure');
  });

  test('a card on a shared limit gives its free limit to the pool; a borrowed card keeps nothing', () async {
    final pool = await sync.upsert(moneyPool, {'name': 'SBI cards', 'limitMinor': 30000000});
    await sync.upsert(moneyAccount, {
      'name': 'SBI Elite',
      'kind': 'card',
      'last4': '3308',
      'institution': 'SBI',
      'poolId': pool,
    });
    await sync.upsert(moneyAccount, {
      'name': 'Axis (Asha)',
      'kind': 'card',
      'last4': '9001',
      'institution': 'Axis',
      'holder': 'Asha',
    });
    await processCaptured(sync, [
      sms('Rs.1,500.00 spent on your SBI Credit Card ending 3308 at AMAZON on 22/12/26. Avl Lmt: Rs.54,321.50', 0),
      sms('INR 999.00 spent on Axis Bank Credit Card XX9001 at ZOMATO on 22-12-26. Avl Lmt: INR 1,00,000.00', 1),
    ], syncAfter: false);
    final p = await points();
    expect(p, hasLength(1));
    expect(p.single, containsPair('poolId', pool));
    expect(p.single, containsPair('accountId', null));
    expect(p.single, containsPair('kind', 'free'));
    expect(p.single, containsPair('amountMinor', 5432150));
  });

  test('an IPO block is a hold, not a payment; read twice it is one; the release ends it (spec 0035 §6)', () async {
    final hdfc = await sync.upsert(moneyAccount, {'name': 'HDFC savings', 'kind': 'bank', 'last4': '1234'});
    const block =
        'Rs.14,964.00 has been blocked in your A/c XX1234 towards IPO application NEXA LTD (UPI Mandate). -HDFC Bank';
    final added = await processCaptured(sync, [sms(block, 0), sms(block, 1)], syncAfter: false);
    expect(added, 0);
    expect(await payments(), isEmpty);
    Future<List<Map<String, dynamic>>> holds() async => [for (final r in await sync.watch(moneyHold).first) r.data];
    final h = (await holds()).single;
    expect(h, containsPair('accountId', hdfc));
    expect(h, containsPair('amountMinor', 1496400));
    expect(h, containsPair('label', 'NEXA LTD'));
    expect(h, containsPair('state', 'blocked'));
    await processCaptured(sync, [
      sms('Rs.14,964.00 unblocked in A/c XX1234 for IPO NEXA LTD. The mandate amount is released. -HDFC Bank', 60),
    ], syncAfter: false);
    expect((await holds()).single['state'], 'released');
    expect(await payments(), isEmpty);
  });

  test('the allotment debit uses the hold and is a payment too', () async {
    await sync.upsert(moneyAccount, {'name': 'HDFC savings', 'kind': 'bank', 'last4': '1234'});
    await processCaptured(sync, [
      sms(
        'Rs.14,964.00 has been blocked in your A/c XX1234 towards IPO application NEXA LTD (UPI Mandate). -HDFC Bank',
        0,
      ),
      sms('Rs.14,964.00 debited from A/c XX1234 on 05-01-27 towards IPO allotment NEXA LTD. -HDFC Bank', 90),
    ], syncAfter: false);
    final hold = [for (final r in await sync.watch(moneyHold).first) r.data].single;
    expect(hold['state'], 'used');
    expect((await payments()).single['amountMinor'], 1496400);
  });
}
