import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/calendar.dart';
import '../app/smart_add.dart';
import '../app/state.dart';
import '../app/today.dart';
import '../app/today_settings.dart';
import '../library/library.dart';
import '../money/money.dart';
import '../money/spend_date.dart' show occurredAtFor;
import 'route.dart';
import 'task_reader.dart';

/// Everything a capture can become, and the one place that creates it (spec 0028 §B): the Capture sheet, Home's quick
/// add card, Today's quick add and the share sheet all go through [CaptureActions], so the same words make the same
/// thing everywhere, with one Undo.

const _allFeatures = ['today', 'money', 'library', 'vault', 'assistant', 'drop', 'brief', 'chat', 'split'];

/// The person's Today time zone (the server's default when Today has none yet).
String captureTimeZone(Ref ref) => (ref.read(todaySettingsProvider).value?['timeZone'] as String?) ?? 'Asia/Kolkata';

/// What the router needs to know about the person, read fresh each time (cheap: it's all local).
final routeContextProvider = Provider.autoDispose<RouteContext Function()>((ref) {
  final session = ref.watch(sessionProvider);
  final me = session is SignedIn ? session.me : null;
  final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
  final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
  final projects = ref.watch(projectsProvider).value ?? const <ProjectItem>[];
  final tz = (ref.watch(todaySettingsProvider).value?['timeZone'] as String?) ?? 'Asia/Kolkata';
  final features = [
    for (final f in _allFeatures)
      if (me?.can(f) ?? false) f,
  ];
  return () => RouteContext(
    now: ref.read(clockProvider)(),
    timeZone: tz,
    features: features,
    categories: [
      for (final c in cats)
        if (!c.archived) RouteCategory(c.id, c.name, c.slug),
    ],
    accounts: [
      for (final a in accounts)
        if (!a.archived) RouteAccount(a.id, a.name, institution: a.institution, last4: a.last4, kind: a.kind),
    ],
    projects: [
      for (final p in projects)
        if (!p.archived) (id: p.id, name: p.name),
    ],
  );
});

/// The kinds the Becomes row offers, in order.
const becomesKinds = ['task', 'payment', 'event', 'note', 'ask'];

/// The Becomes kind a candidate shows as.
String becomesOf(Candidate c) => switch (c) {
  MoneyCandidate() => 'payment',
  LinkCandidate(:final suggested) => suggested,
  _ => c.kind,
};

/// One item as it will be made: the router's reading plus what the person switched.
class CaptureDraft {
  CaptureDraft(this.item, this.ctx) : kind = item.candidates.isEmpty ? 'none' : becomesOf(item.candidates.first);
  final CaptureItem item;
  final RouteContext ctx;

  /// task | payment | event | note | ask | find | go | none
  String kind;

  /// "Today" tapped on an undated task: plan it for today instead of the Inbox
  bool planToday = false;

  String get text => item.text;

  /// the link in the words, if the router saw one (kept with a note, or as a "Read …" task's notes)
  LinkCandidate? get link => item.candidates.whereType<LinkCandidate>().firstOrNull;

  T? _first<T extends Candidate>() => item.candidates.whereType<T>().firstOrNull;

  TaskCandidate? get task {
    final t = _first<TaskCandidate>();
    if (t != null) return t;
    if (!ctx.has('today')) return null;
    final r = readTask(text, now: ctx.now, timeZone: ctx.timeZone, projects: ctx.projects);
    return TaskCandidate(0, r, inbox: r.dueAt == null && r.dueDate == null, unread: looksUnreadTask(r));
  }

  MoneyCandidate? get payment {
    final m = _first<MoneyCandidate>();
    if (m != null) return m;
    if (!ctx.has('money')) return null;
    final s = spendOf(text, ctx);
    return s == null ? null : MoneyCandidate(0, s);
  }

  EventCandidate? get event {
    final e = _first<EventCandidate>();
    if (e != null) return e;
    if (!ctx.has('today')) return null;
    final t = task?.task;
    // no time written: the next whole hour, for an hour
    final start = t?.dueAt != null
        ? DateTime.parse(t!.dueAt!).toUtc()
        : DateTime.utc(ctx.now.year, ctx.now.month, ctx.now.day, ctx.now.toUtc().hour + 1);
    final dur = t?.durationMin ?? 60;
    return EventCandidate(
      0,
      t?.title ?? text,
      start.toIso8601String(),
      start.add(Duration(minutes: dur)).toIso8601String(),
      dur,
    );
  }

  NoteCandidate? get note {
    final n = _first<NoteCandidate>();
    if (n != null) return n;
    if (!ctx.has('library')) return null;
    final first = text.split('\n').first.trim();
    return NoteCandidate(0, first.length > 60 ? '${first.substring(0, 57)}…' : first, text);
  }

  AskCandidate? get ask => _first<AskCandidate>() ?? (ctx.has('assistant') ? AskCandidate(0, text) : null);
  FindCandidate? get find => _first<FindCandidate>();
  GoCandidate? get go => _first<GoCandidate>();

  /// Can it become [k] at all? (Payment needs an amount; each kind needs its feature.)
  bool can(String k) => switch (k) {
    'task' => task != null,
    'payment' => payment != null,
    'event' => ctx.has('today'),
    'note' => note != null,
    'ask' => ask != null,
    _ => false,
  };

  /// Items that are created by Add (an ask, a search or a place are not).
  bool get makes => const {'task', 'payment', 'event', 'note'}.contains(kind);
}

/// Something Capture created, for Undo and "Just captured".
class Captured {
  const Captured({
    required this.entity,
    required this.id,
    required this.kind,
    required this.label,
    required this.route,
  });
  final String entity;
  final String id;

  /// task | payment | event | note | drop
  final String kind;
  final String label;

  /// where Open goes
  final String route;
}

final captureActionsProvider = Provider<CaptureActions>((ref) => CaptureActions(ref));

class CaptureActions {
  CaptureActions(this.ref);
  final Ref ref;

  /// Creates one draft. [online] is a server reading of a task's words (`POST /today/parse`), when there was one.
  Future<Captured?> create(CaptureDraft d, {ParsedTask? online, String source = 'orb'}) async {
    final tz = d.ctx.timeZone;
    final sync = ref.read(syncProvider);
    switch (d.kind) {
      case 'task':
        final c = d.task;
        if (c == null) return null;
        final f = online != null ? online.fields() : _taskFields(c.task);
        if (d.planToday && f['dueAt'] == null && f['dueDate'] == null) f['dueDate'] = dayKey(d.ctx.now);
        final link = d.link;
        if (link != null && (f['notes'] as String? ?? '').isEmpty) f['notes'] = link.url;
        f['timeZone'] = tz;
        final id = await ref
            .read(todayActionsProvider)
            .addParsed(f, newProject: online?.projectName ?? c.task.projectName, source: source);
        final day = f['dueAt'] != null
            ? dayKey(DateTime.parse(f['dueAt'] as String).toLocal())
            : f['dueDate'] as String?;
        return Captured(
          entity: todayTask,
          id: id,
          kind: 'task',
          label: f['title'] as String,
          route: day == null ? '/today?view=inbox' : '/today',
        );
      case 'payment':
        final m = d.payment;
        if (m == null) return null;
        final s = m.spend;
        final cats = ref.read(categoriesProvider).value ?? const <CategoryItem>[];
        final categoryId = m.categoryId ?? cats.where((c) => c.slug != null && c.slug == s.category).firstOrNull?.id;
        final id = await ref.read(moneyActionsProvider).add({
          'amountMinor': s.amountMinor,
          'direction': s.direction,
          'merchant': s.merchant,
          'note': s.note,
          'categoryId': categoryId,
          'accountId': ?m.accountId,
          'occurredAt': occurredAtFor(date: s.date, time: s.time, now: d.ctx.now).toUtc().toIso8601String(),
          'source': 'manual',
        });
        return Captured(
          entity: moneyTransaction,
          id: id,
          kind: 'payment',
          label:
              '${s.direction == 'credit' ? 'Received' : 'Spent'} ${formatMoney(s.amountMinor)}'
              '${s.merchant.isEmpty ? '' : ' · ${s.merchant}'}',
          route: '/money',
        );
      case 'event':
        final e = d.event;
        if (e == null) return null;
        final id = await ref.read(calendarActionsProvider).addEvent({
          'title': e.title,
          'allDay': false,
          'start': e.start,
          'end': e.end,
          'startDate': null,
          'endDate': null,
          'location': '',
          'calendarId': null,
          'timeZone': tz,
        });
        return Captured(entity: todayEvent, id: id, kind: 'event', label: e.title, route: '/day');
      case 'note':
        final n = d.note;
        if (n == null) return null;
        final link = d.link;
        final id = await ref
            .read(libraryActionsProvider)
            .addNote(
              title: link?.title ?? n.title,
              text: link == null ? n.text : '${link.url}\n\n${link.title ?? ''}'.trim(),
            );
        unawaited(sync.sync().catchError((Object _) {}));
        return Captured(
          entity: libraryDocEntity,
          id: id,
          kind: 'note',
          label: link?.title ?? n.title,
          route: '/library',
        );
    }
    return null;
  }

  Future<void> undo(Iterable<Captured> made) async {
    final sync = ref.read(syncProvider);
    for (final c in made) {
      await sync.remove(c.entity, c.id);
    }
    unawaited(sync.sync().catchError((Object _) {}));
    ref.read(justCapturedProvider.notifier).forget(made);
  }
}

Map<String, dynamic> _taskFields(ReadTask t) => {
  'title': t.title,
  'dueAt': t.dueAt,
  'dueDate': t.dueAt != null ? null : t.dueDate,
  'durationMin': t.durationMin,
  'rrule': t.rrule,
  'priority': t.priority,
  'tags': t.tags,
  'projectId': t.projectId,
  'deadline': ?t.deadline,
  'notes': ?t.notes,
};

/// The last few things captured, newest first (for "Just captured" in the empty sheet).
final justCapturedProvider = NotifierProvider<JustCaptured, List<Captured>>(JustCaptured.new);

class JustCaptured extends Notifier<List<Captured>> {
  @override
  List<Captured> build() => const [];
  void add(Iterable<Captured> made) => state = [...made.toList().reversed, ...state].take(3).toList();
  void forget(Iterable<Captured> gone) {
    final ids = {for (final g in gone) g.id};
    state = state.where((c) => !ids.contains(c.id)).toList();
  }
}

/// Keep the sheet open after Add (remembered; on by default: "Add another").
final keepOpenProvider = NotifierProvider<KeepOpen, bool>(KeepOpen.new);

class KeepOpen extends Notifier<bool> {
  static const key = 'orvyn.capture.keepOpen';
  @override
  bool build() {
    unawaited(
      ref.read(storeProvider).read(key).then((v) {
        if (v != null) state = v == 'true';
      }),
    );
    return true;
  }

  Future<void> set(bool v) async {
    state = v;
    await ref.read(storeProvider).write(key, '$v');
  }
}

/// "Open Capture" from outside the sheet: the app shortcuts (Capture, Scan a bill, Voice), the Quick Settings tile and
/// the widget's + all arrive as `/capture?mode=…`; the shell opens the sheet. [n] makes a repeat count as new.
final captureRequestProvider = NotifierProvider<CaptureRequest, ({String mode, int n})?>(CaptureRequest.new);

class CaptureRequest extends Notifier<({String mode, int n})?> {
  @override
  ({String mode, int n})? build() => null;
  void open(String mode) => state = (mode: mode, n: (state?.n ?? 0) + 1);
}
