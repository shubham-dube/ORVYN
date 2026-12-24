import 'dart:async';
import 'dart:io';

import 'package:drift/native.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import '../app/state.dart';
import '../core/api.dart';
import '../core/config.dart';
import '../core/push.dart';
import '../core/push_android.dart';
import '../core/session_store.dart';
import '../sync/db.dart';
import '../sync/sync_client.dart';
import 'accounts.dart';
import 'holds.dart';
import 'match.dart';
import 'money.dart';
import 'parse.dart';
import 'standing.dart';

/// One notification the Android listener kept (bank SMS through the SMS app, or GPay/PhonePe/Paytm).
/// It lives only in the phone's private queue until it is parsed here; then it's gone (AC5).
class Captured {
  const Captured({required this.source, this.app, this.title, required this.text, required this.at});
  final String source;
  final String? app;
  final String? title;
  final String text;
  final DateTime at;

  factory Captured.fromMap(Map<dynamic, dynamic> m) => Captured(
    source: m['source'] as String? ?? 'sms',
    app: m['app'] as String?,
    title: m['title'] as String?,
    text: m['text'] as String? ?? '',
    at: DateTime.fromMillisecondsSinceEpoch((m['at'] as num?)?.toInt() ?? 0),
  );
}

/// The Kotlin side (MoneyListener.kt): whether notification access is on, open its settings, read the queue and,
/// once parsed and saved, remove what was read.
abstract class CaptureChannel {
  Future<bool> enabled();
  Future<void> openSettings();
  Future<List<Captured>> pending();
  Future<void> ack(int count);

  /// the listener saw something new while ORVYN is open
  Stream<void> get arrived;
}

class AndroidCaptureChannel implements CaptureChannel {
  static const _ch = MethodChannel('orvyn/money_capture');
  final _arrived = StreamController<void>.broadcast();

  AndroidCaptureChannel() {
    _ch.setMethodCallHandler((call) async {
      if (call.method == 'arrived') _arrived.add(null);
    });
  }

  @override
  Stream<void> get arrived => _arrived.stream;

  @override
  Future<bool> enabled() async {
    try {
      return await _ch.invokeMethod<bool>('enabled') ?? false;
    } on MissingPluginException {
      return false;
    }
  }

  @override
  Future<void> openSettings() async {
    try {
      await _ch.invokeMethod<void>('openSettings');
    } on MissingPluginException {
      // not on Android
    }
  }

  @override
  Future<List<Captured>> pending() async {
    try {
      final list = await _ch.invokeListMethod<Map<dynamic, dynamic>>('pending') ?? const [];
      return [for (final m in list) Captured.fromMap(m)];
    } on MissingPluginException {
      return const [];
    }
  }

  @override
  Future<void> ack(int count) async {
    try {
      await _ch.invokeMethod<void>('ack', count);
    } on MissingPluginException {
      // not on Android
    }
  }
}

/// Read, save, then remove from the queue (a failure in between leaves it for next time).
Future<int> drainCaptured(SyncClient sync, CaptureChannel ch, {bool syncAfter = true}) async {
  final items = await ch.pending();
  if (items.isEmpty) return 0;
  final added = await processCaptured(sync, items, syncAfter: syncAfter);
  await ch.ack(items.length);
  return added;
}

final captureChannelProvider = Provider<CaptureChannel>((_) => AndroidCaptureChannel());

/// Turns captured notifications into transactions: parse on the phone, skip what isn't a payment, merge another
/// sighting of a payment already recorded (bank SMS + app, or the alert mail the server read first; spec 0027 §B:
/// matchPayment, then mergeSighting adds the source to `seenIn` and fills what the row lacked), file it under the
/// account the rules find (never a new one: spec 0034 §2) and the starting category, mark it "new" (D20). Returns how many
/// transactions were added.
Future<int> processCaptured(SyncClient sync, List<Captured> items, {bool syncAfter = true}) async {
  if (items.isEmpty) return 0;
  final txs = [for (final r in await sync.watch(moneyTransaction).first) TxItem(r.id, r.data)];
  final accounts = [for (final r in await sync.watch(moneyAccount).first) AccountItem(r.id, r.data)];
  final categories = [for (final r in await sync.watch(moneyCategory).first) CategoryItem(r.id, r.data)];
  final points = [for (final r in await sync.watch(moneyPoint).first) BalancePoint.fromJson(r.data)];
  final holds = [for (final r in await sync.watch(moneyHold).first) (id: r.id, data: r.data)];
  String? last4Of(String? accountId) => accounts.where((a) => a.id == accountId).firstOrNull?.last4;
  final rows = {for (final t in txs) t.id: t.data};
  final seen = [for (final t in txs) t.sighting(last4: last4Of(t.accountId))];
  var added = 0;
  for (final c in items) {
    // spec 0035 §6: money blocked for an IPO (or released) is kept as a hold; the allotment's debit is also a payment
    final hold = c.source == 'sms' ? readHold(c.text) : null;
    if (hold != null) {
      await _hold(sync, accounts, holds, hold, c.at);
      if (hold.kind != 'debit') continue;
    }
    final m = parseMessage(source: c.source, app: c.app, title: c.title, text: c.text);
    // spec 0034 §3: the balance or free limit a bank SMS prints — only the figure leaves the phone
    final figure = c.source == 'sms' ? readBalance(c.text) : null;
    if (m == null) {
      final hint = figure == null ? null : balanceHint(c.text);
      if (hint != null) {
        final r = resolveAccount(hint, [for (final a in accounts) a.ref]);
        if (r.to == 'account') await _point(sync, accounts, points, r.id!, figure!, c.at);
      }
      continue;
    }
    final source = c.source == 'notification' ? 'notification' : 'sms';
    final candidate = Sighting2(
      id: '',
      source: source,
      direction: m.direction,
      amountMinor: m.amountMinor,
      occurredAt: c.at,
      refNo: m.refNo,
      dedupeKey: m.dedupeKey,
      last4: m.last4,
      merchant: m.merchant,
    );
    final dup = matchPayment(candidate, seen);
    if (dup != null) {
      final had = rows[dup]!;
      final accountId = had['accountId'] == null ? await _account(sync, accounts, m) : null;
      final patch = mergeSighting(had, {
        'source': source,
        'refNo': m.refNo,
        'dedupeKey': m.dedupeKey,
        'rawMerchant': m.rawMerchant,
        'merchant': m.merchant,
        'accountId': accountId,
      });
      // no account yet: keep what this message said, so "Which account?" can ask once
      if (had['accountId'] == null && accountId == null && had['accountHint'] == null && hintKey(_hint(m)) != null) {
        patch['accountHint'] = _hint(m).toJson();
      }
      if (patch['accountId'] != null) patch['accountHint'] = null;
      final placed = (had['accountId'] as String?) ?? accountId;
      if (figure != null && placed != null) await _point(sync, accounts, points, placed, figure, c.at);
      if (patch.isNotEmpty) {
        await sync.upsert(moneyTransaction, patch, id: dup);
        rows[dup] = {...had, ...patch};
        final i = seen.indexWhere((x) => x.id == dup);
        seen[i] = TxItem(dup, rows[dup]!).sighting(last4: last4Of(rows[dup]!['accountId'] as String?));
      }
      continue;
    }
    final accountId = await _account(sync, accounts, m);
    final category = categories.where((x) => x.slug != null && x.slug == m.category).firstOrNull;
    final fields = <String, dynamic>{
      'amountMinor': m.amountMinor,
      'direction': m.direction,
      'occurredAt': c.at.toUtc().toIso8601String(),
      'merchant': m.merchant,
      'rawMerchant': m.rawMerchant,
      'categoryId': category?.id,
      'accountId': accountId,
      'accountHint': accountId == null && hintKey(_hint(m)) != null ? _hint(m).toJson() : null,
      'source': source,
      'seenIn': [source],
      'dedupeKey': m.dedupeKey,
      'refNo': m.refNo,
      'reviewed': false,
      // money in isn't income until you say so (spec 0014); money out counts
      'counted': m.direction == 'debit',
    };
    final id = await sync.upsert(moneyTransaction, fields);
    if (figure != null && accountId != null) await _point(sync, accounts, points, accountId, figure, c.at);
    rows[id] = fields;
    seen.add(TxItem(id, fields).sighting(last4: m.last4));
    added++;
  }
  if (syncAfter) unawaited(sync.sync().catchError((Object _) {}));
  return added;
}

/// Money blocked for an IPO (spec 0035 §6). A block is kept once (the same SMS read twice, or the bank's two messages
/// for one bid, are one); a release or the allotment's debit ends the newest block it fits. A release whose block was
/// never seen is kept as it is, so IPO still learns the outcome. Only the amount, the digits and the company leave the
/// phone, never the message.
Future<void> _hold(
  SyncClient sync,
  List<AccountItem> accounts,
  List<({String id, Map<String, dynamic> data})> holds,
  HoldMessage h,
  DateTime at,
) async {
  final hint = AccountHint(institution: h.institution, last4: h.last4, kind: 'bank');
  final r = resolveAccount(hint, [for (final a in accounts) a.ref]);
  final accountId = r.to == 'account' ? r.id : null;
  bool sameAccount(Map<String, dynamic> d) =>
      accountId == null || d['accountId'] == null || d['accountId'] == accountId;
  bool sameLabel(Map<String, dynamic> d) => h.label.isEmpty || '${d['label'] ?? ''}'.isEmpty || d['label'] == h.label;
  int amountOf(Map<String, dynamic> d) => (d['amountMinor'] as num?)?.toInt() ?? 0;
  DateTime atOf(Map<String, dynamic> d) => DateTime.tryParse('${d['at']}') ?? DateTime(2000);
  bool near(Map<String, dynamic> d) => atOf(d).difference(at).inHours.abs() < 24;
  final state = switch (h.kind) {
    'block' => 'blocked',
    'release' => 'released',
    _ => 'used',
  };
  if (h.kind != 'block') {
    final open =
        holds
            .where(
              (x) =>
                  x.data['state'] == 'blocked' &&
                  sameAccount(x.data) &&
                  sameLabel(x.data) &&
                  (h.kind == 'release' ? amountOf(x.data) == h.amountMinor : amountOf(x.data) >= h.amountMinor),
            )
            .toList()
          ..sort((a, b) => atOf(b.data).compareTo(atOf(a.data)));
    if (open.isNotEmpty) {
      final end = {'state': state, 'endedAt': at.toUtc().toIso8601String()};
      await sync.upsert(moneyHold, end, id: open.first.id);
      final i = holds.indexWhere((x) => x.id == open.first.id);
      holds[i] = (id: open.first.id, data: {...open.first.data, ...end});
      return;
    }
  }
  if (holds.any(
    (x) =>
        x.data['state'] == state &&
        amountOf(x.data) == h.amountMinor &&
        sameAccount(x.data) &&
        sameLabel(x.data) &&
        near(x.data),
  )) {
    return;
  }
  final fields = <String, dynamic>{
    'accountId': accountId,
    'accountHint': accountId == null && (h.institution != null || h.last4 != null) ? hint.toJson() : null,
    'amountMinor': h.amountMinor,
    'purpose': 'ipo',
    'label': h.label,
    'state': state,
    'at': at.toUtc().toIso8601String(),
    'endedAt': state == 'blocked' ? null : at.toUtc().toIso8601String(),
    'source': 'sms',
  };
  final id = await sync.upsert(moneyHold, fields);
  holds.add((id: id, data: fields));
}

AccountHint _hint(ParsedMessage m) => AccountHint(institution: m.institution, last4: m.last4, kind: m.accountKind);

/// The account a message belongs to, by the account rules (spec 0034 §2, ADR-0023): its digits learned where they
/// say so; null when it can't tell (the payment keeps its hint and is asked about). Never makes an account.
Future<String?> _account(SyncClient sync, List<AccountItem> accounts, ParsedMessage m) async {
  final r = resolveAccount(_hint(m), [for (final a in accounts) a.ref]);
  if (r.to != 'account') return null;
  if (r.learn != null) {
    final i = accounts.indexWhere((a) => a.id == r.id);
    final identities = [for (final x in withIdentity(accounts[i].identities, r.learn)) x.toJson()];
    await sync.upsert(moneyAccount, {'identities': identities}, id: r.id);
    accounts[i] = AccountItem(r.id!, {...accounts[i].data, 'identities': identities});
  }
  return r.id;
}

/// A figure from a bank SMS kept as a balance point (spec 0034 §3). A card's free limit on a shared limit belongs to
/// the pool; a borrowed card's figure is the owner's whole card, so it isn't kept. The same figure seen twice is one.
Future<void> _point(
  SyncClient sync,
  List<AccountItem> accounts,
  List<BalancePoint> points,
  String accountId,
  ({String kind, int amountMinor}) figure,
  DateTime at,
) async {
  final a = accounts.where((x) => x.id == accountId).firstOrNull;
  if (a == null || a.holder != null) return;
  if (a.kind != 'card' && figure.kind == 'free') return;
  final pool = a.kind == 'card' && a.poolId != null && figure.kind == 'free' ? a.poolId : null;
  final p = BalancePoint(
    accountId: pool == null ? accountId : null,
    poolId: pool,
    at: at.toUtc().toIso8601String(),
    kind: figure.kind,
    amountMinor: figure.amountMinor,
    source: 'sms',
  );
  if (points.any(
    (x) =>
        x.accountId == p.accountId &&
        x.poolId == p.poolId &&
        x.kind == p.kind &&
        x.amountMinor == p.amountMinor &&
        DateTime.parse(x.at).difference(at).inMinutes.abs() < 10,
  )) {
    return;
  }
  points.add(p);
  await sync.upsert(moneyPoint, {
    'accountId': p.accountId,
    'poolId': p.poolId,
    'at': p.at,
    'kind': p.kind,
    'amountMinor': p.amountMinor,
    'source': 'sms',
  });
}

/// While ORVYN runs: take the queue when the app opens, comes back, or the listener says something arrived.
final captureSyncProvider = Provider<void>((ref) {
  final session = ref.watch(sessionProvider);
  if (session is! SignedIn || !session.me.can('money')) return;
  final channel = ref.watch(captureChannelProvider);
  final sync = ref.watch(syncProvider);
  var busy = false;
  Future<void> run() async {
    if (busy) return;
    busy = true;
    try {
      await drainCaptured(sync, channel);
    } finally {
      busy = false;
    }
  }

  final sub = channel.arrived.listen((_) => unawaited(run()));
  final life = AppLifecycleListener(onResume: () => unawaited(run()));
  ref.onDispose(() {
    unawaited(sub.cancel());
    life.dispose();
  });
  unawaited(run());
});

/// Started by MoneyListener.kt when a payment notification arrives and ORVYN isn't open: parse the queue with the
/// stored session, sync, and finish. Nothing raw leaves the phone.
@pragma('vm:entry-point')
Future<void> moneyCaptureMain() async {
  WidgetsFlutterBinding.ensureInitialized();
  const done = MethodChannel('orvyn/money_capture_bg');
  try {
    final dir = await getApplicationSupportDirectory();
    final db = LocalDb(NativeDatabase(File(p.join(dir.path, 'orvyn.sqlite'))));
    final api = Api(baseUrl: Config.apiUrl, store: SecureSessionStore());
    final sync = SyncClient(db: db, api: api, node: 'b${DateTime.now().microsecondsSinceEpoch.toRadixString(36)}');
    final added = await drainCaptured(sync, AndroidCaptureChannel(), syncAfter: false);
    // only what is new goes up: the server asks "what was it?" as soon as it has it
    await sync.pushOnly().timeout(const Duration(seconds: 20), onTimeout: () {}).catchError((Object _) {});
    // no connection: the server can't ask "what was it?" yet, so the phone says it has it, at once
    if (added > 0 && await sync.pendingCount() > 0) {
      await initShade();
      await AndroidShade().show(
        ShowPush(
          id: 'money-offline',
          title: added == 1 ? 'A payment is saved on this phone' : '$added payments are saved on this phone',
          body: 'No internet just now. ORVYN asks what ${added == 1 ? 'it was' : 'they were'} once you’re online.',
          url: '/money',
          module: 'money',
          priority: 'normal',
          actions: const [],
        ),
      );
    }
    await db.close();
  } catch (_) {
    // the queue is kept: whatever wasn't saved is read again next time
  } finally {
    await done.invokeMethod<void>('done').catchError((Object _) {});
  }
}
