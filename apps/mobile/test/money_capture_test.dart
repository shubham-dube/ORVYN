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
}
