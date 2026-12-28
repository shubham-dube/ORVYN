import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart' show canLaunchUrl;

import '../../app/calendar.dart' show urlOpenerProvider;
import '../../app/state.dart';
import '../../design/toast.dart';
import '../common.dart' show messageFor;
import '../home_cards.dart' show homeProvider;
import 'words.dart';

/// Rows done or snoozed here and not yet gone from the server's answer: they leave at once and come back if it fails.
class HomeGone extends Notifier<Set<String>> {
  @override
  Set<String> build() => const {};
  void add(String id) => state = {...state, id};
  void remove(String id) => state = {...state}..remove(id);
}

final homeGoneProvider = NotifierProvider<HomeGone, Set<String>>(HomeGone.new);

/// Ticks made on Home until the server says the same.
class HomeTicks extends Notifier<Map<String, bool>> {
  @override
  Map<String, bool> build() => const {};
  void set(String id, bool done) => state = {...state, id: done};
  void settle(Iterable<J> rows) {
    final same = {
      for (final r in rows)
        if (state[r['id']] == r['done']) r['id'],
    };
    if (same.isNotEmpty) state = {...state}..removeWhere((k, _) => same.contains(k));
  }
}

final homeTicksProvider = NotifierProvider<HomeTicks, Map<String, bool>>(HomeTicks.new);

const _said = {
  'done': 'Done',
  'task': 'Added to Today',
  'file_payment': 'Filed',
  'mark_paid': 'Marked paid',
  'remind_tomorrow': 'I’ll remind you tomorrow',
  'confirm_drop': 'Added',
  'apply': 'Added to Today',
  'applied': 'Marked applied',
  'remind': 'Added to Today',
  'approved': 'Approved',
  'skip': 'Skipped',
};

/// Is there a UPI app here? "Open UPI app" shows only when it really opens one.
final upiAppProvider = FutureProvider<bool>((ref) async {
  try {
    return await canLaunchUrl(_upi);
  } catch (_) {
    return false;
  }
});
final _upi = Uri.parse('upi://pay');

/// What a tap or a swipe on Home does. Everything goes through the server, which owns the rules.
class HomeActions {
  HomeActions(this.context, this.ref);
  final BuildContext context;
  final WidgetRef ref;

  String _at(String id, String what) => '/home/items/${Uri.encodeComponent(id)}/$what';

  Future<void> open(J n, {String? href}) async {
    final url = n['url'] as String?;
    if (href == null && url != null) {
      await ref.read(urlOpenerProvider)(Uri.parse(url));
    } else {
      go(href ?? n['href'] as String);
    }
  }

  void go(String href) {
    final to = phonePath(href);
    // one IPO, and a day on the PC, open on top; places take the screen
    if (RegExp(r'^/(ipo/.+|day|prs|mail)').hasMatch(to)) {
      unawaited(context.push(to));
    } else {
      context.go(to);
    }
  }

  static bool leaves(J n) => !const [null, 'open', 'nudge'].contains((n['act'] as Map?)?['kind']);

  Future<void> act(J n, {J? act, String? categoryId}) async {
    final a = act ?? (n['act'] as Map?)?.cast<String, dynamic>();
    final kind = a?['kind'] as String?;
    if (a == null || kind == 'open') return open(n, href: a?['href'] as String?);
    if (kind == 'file_payment' && categoryId == null) return open(n);
    unawaited(HapticFeedback.lightImpact());
    final id = n['id'] as String;
    final gone = ref.read(homeGoneProvider.notifier);
    final toaster = Toaster.of(context);
    final opener = ref.read(urlOpenerProvider);
    if (kind != 'nudge') gone.add(id);
    try {
      final r = await ref.read(apiProvider).post<J>(_at(id, 'act'), {'kind': kind, 'categoryId': ?categoryId});
      if (kind == 'nudge' && r['href'] != null) await opener(Uri.parse(r['href'] as String));
      final said = _said[kind];
      if (said != null) {
        toaster.show(
          said,
          body: n['title'] as String?,
          tone: ToastTone.success,
          action: kind == 'mark_paid' ? 'Undo' : null,
          onAction: kind == 'mark_paid' ? () => unawaited(undo(id, toaster)) : null,
        );
      }
      await _again();
    } catch (e) {
      toaster.show(messageFor(e), tone: ToastTone.danger);
    }
    gone.remove(id);
  }

  Future<void> snooze(J n) async {
    unawaited(HapticFeedback.lightImpact());
    final id = n['id'] as String;
    final gone = ref.read(homeGoneProvider.notifier)..add(id);
    final toaster = Toaster.of(context);
    try {
      await ref.read(apiProvider).post<J>(_at(id, 'snooze'));
      toaster.show(
        'Back tomorrow at 9',
        body: n['title'] as String?,
        action: 'Undo',
        onAction: () => unawaited(undo(id, toaster)),
      );
      await _again();
    } catch (e) {
      toaster.show(messageFor(e), tone: ToastTone.danger);
    }
    gone.remove(id);
  }

  Future<void> undo(String id, ToasterState toaster) async {
    try {
      await ref.read(apiProvider).post<J>(_at(id, 'restore'));
      await _again();
    } catch (e) {
      toaster.show(messageFor(e), tone: ToastTone.danger);
    }
  }

  /// Any UPI app on this phone; the phone asks which when there are more.
  Future<void> openUpi() async {
    final toaster = Toaster.of(context);
    var ok = false;
    try {
      ok = await ref.read(urlOpenerProvider)(_upi);
    } catch (_) {}
    if (!ok) toaster.show('No UPI app found on this phone');
  }

  Future<bool> post(String path, Object body) async {
    final toaster = Toaster.of(context);
    try {
      await ref.read(apiProvider).post<J>(path, body);
      await _again();
      return true;
    } catch (e) {
      toaster.show(messageFor(e), tone: ToastTone.danger);
      return false;
    }
  }

  Future<void> _again() async {
    if (!context.mounted) return;
    ref.invalidate(homeProvider);
    try {
      await ref.read(homeProvider.future);
    } catch (_) {
      // the act itself went through; the next look brings the page up to date
    }
  }
}
