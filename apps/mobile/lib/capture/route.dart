import '../money/money.dart' show parseSpend;
import 'task_reader.dart';

/// The capture router on the phone (spec 0028 §A): a Dart port of `packages/capture` (`route.ts`, `split.ts`,
/// `go.ts`, `suggestions.ts`), held to the same `fixtures/route.json`. Rules only, on the device, on every keystroke:
/// what the words most likely are — a task, a payment, an event, a note, a link, a question, a search or a place to
/// go. The first candidate is the pick; the rest feed the Becomes chips.

class RouteCategory {
  const RouteCategory(this.id, this.name, this.slug);
  final String id;
  final String name;
  final String? slug;
}

class RouteAccount {
  const RouteAccount(this.id, this.name, {this.institution, this.last4, this.kind = 'bank'});
  final String id;
  final String name;
  final String? institution;
  final String? last4;
  final String kind;
}

class RouteContext {
  const RouteContext({
    required this.now,
    required this.timeZone,
    required this.features,
    this.categories = const [],
    this.accounts = const [],
    this.projects = const [],
  });
  final DateTime now;
  final String timeZone;

  /// entitlement keys: 'today', 'money', 'library', 'vault', 'assistant', …
  final List<String> features;
  final List<RouteCategory> categories;
  final List<RouteAccount> accounts;
  final List<({String id, String name})> projects;
  bool has(String? f) => f == null || features.contains(f);
}

/// A spend entry as `parseSpend` reads it.
typedef Spend = ({
  int amountMinor,
  String direction,
  String merchant,
  String? category,
  String note,
  String? date,
  String? time,
});

sealed class Candidate {
  const Candidate(this.score);

  /// 0–1: how sure the rules are; the list is sorted by it
  final double score;
  String get kind;
}

class TaskCandidate extends Candidate {
  const TaskCandidate(super.score, this.task, {required this.inbox, required this.unread});
  final ReadTask task;

  /// no day and no time: it goes to the Inbox (spec 0012 A5)
  final bool inbox;

  /// date-looking words the rules didn't use: ask the server (with AI) on Add
  final bool unread;
  @override
  String get kind => 'task';
}

class MoneyCandidate extends Candidate {
  const MoneyCandidate(super.score, this.spend, {this.categoryId, this.accountId});
  final Spend spend;
  final String? categoryId;
  final String? accountId;
  @override
  String get kind => spend.direction == 'credit' ? 'income' : 'expense';
}

class EventCandidate extends Candidate {
  const EventCandidate(super.score, this.title, this.start, this.end, this.durationMin);
  final String title;

  /// ISO instants
  final String start;
  final String end;
  final int durationMin;
  @override
  String get kind => 'event';
}

class NoteCandidate extends Candidate {
  const NoteCandidate(super.score, this.title, this.text);
  final String title;
  final String text;
  @override
  String get kind => 'note';
}

class LinkCandidate extends Candidate {
  const LinkCandidate(super.score, this.url, this.title, this.suggested);
  final String url;
  final String? title;

  /// 'note' (keep in Library) or 'task' ("Read …")
  final String suggested;
  @override
  String get kind => 'link';
}

class AskCandidate extends Candidate {
  const AskCandidate(super.score, this.question);
  final String question;
  @override
  String get kind => 'ask';
}

class FindCandidate extends Candidate {
  const FindCandidate(super.score, this.query);
  final String query;
  @override
  String get kind => 'find';
}

class GoCandidate extends Candidate {
  const GoCandidate(super.score, this.route, this.path, this.label);
  final String route;
  final String path;
  final String label;
  @override
  String get kind => 'go';
}

class CaptureItem {
  const CaptureItem(this.text, this.candidates);

  /// this item's own words (after splitting)
  final String text;

  /// ranked; empty only when the person has none of the features this could become
  final List<Candidate> candidates;
}

// ------------------------------------------------------------------ cues (as in route.ts)

final moneyCue = RegExp(
  r'₹|\brs\.?\s*\d|\brupees?\b|\binr\b|\bspent\b|\bpaid\b|\bgot\b.*\d|\breceived\b|\bcredited\b|\bdebited\b|\bsalary\b|\brefund\b|\d\s*k\b',
  caseSensitive: false,
);
final todoVerb = RegExp(
  r'^(pay|call|buy|book|send|renew|submit|email|mail|remind|meet|visit|pick up|drop|collect|fix|clean|cancel|order|check|ask|tell|text|message|apply|file|finish|start|plan|schedule|get|read|watch|review|write|reply|go|take|bring|return|wash|do|make|prepare|update|print|clear|transfer)\b',
  caseSensitive: false,
);
final eventCue = RegExp(
  r'\b(meeting|meet|appointment|appt|interview|call with|lunch with|dinner with|breakfast with|coffee with|party|wedding|class|session|standup|stand-up|sync|demo|webinar|flight|concert|movie with|catch up|catch-up|1:1|one on one)\b',
  caseSensitive: false,
);
final _questionStart = RegExp(
  r"^(what|what's|whats|how|when|when's|where|who|whom|whose|which|why|did i|do i|do we|does|is there|is my|are there|are my|can i|can you|could you|should i|have i|has|was|were|how's|tell me|show me how)\b",
  caseSensitive: false,
);
final _findStart = RegExp(
  r"^(?:find|search(?:\s+for)?|look\s*up|lookup|where(?:'s|\s+is|\s+are)(?:\s+my)?|show\s+me\s+(?:my\s+)?)\s+(.+?)\??$",
  caseSensitive: false,
);
final _url = RegExp(
  r'''\bhttps?:\/\/[^\s<>"']+|\b(?:www\.)?[a-z0-9][a-z0-9-]{0,62}(?:\.[a-z0-9-]{1,62})*\.(?:com|in|org|net|io|dev|app|co|ai|me|xyz|edu|gov|info|so|gg|ly|tv)(?:\/[^\s<>"']*)?''',
  caseSensitive: false,
);
final _linkTask = RegExp(r'^(read|watch|check|buy|review|listen|try|book|apply|reply|order|look at|see)\b', caseSensitive: false);
final _prefix = RegExp(r'^(note|idea|remember|task|todo|to-do|ask|q|find|search)\s*:\s*(.+)$', caseSensitive: false, dotAll: true);

// ------------------------------------------------------------------ go

class GoCommand {
  const GoCommand(this.id, this.label, this.path, this.feature, this.words);
  final String id;
  final String label;

  /// the web path; the phone maps it to its own screen
  final String path;
  final String? feature;
  final List<String> words;
}

const goCommands = [
  GoCommand('home', 'Home', '/', null, ['home', 'dashboard']),
  GoCommand('today', 'Today', '/today', 'today', ['today', 'tasks', 'my day']),
  GoCommand('inbox', 'Inbox', '/today?view=inbox', 'today', ['inbox', 'task inbox']),
  GoCommand('calendar', 'Calendar', '/day', 'today', ['calendar', 'schedule']),
  GoCommand('money', 'Money', '/money', 'money', ['money', 'payments', 'spends', 'expenses']),
  GoCommand('library', 'Library', '/library', 'library', ['library', 'documents', 'docs', 'notes']),
  GoCommand('vault', 'Vault', '/vault', 'vault', ['vault', 'passwords']),
  GoCommand('drop', 'Drop', '/drop', 'drop', ['drop']),
  GoCommand('assistant', 'Assistant', '/assistant', 'assistant', ['assistant', 'ai', 'chat with ai']),
  GoCommand('brief', 'Brief', '/brief', 'brief', ['brief', 'briefing']),
  GoCommand('mail', 'Mail', '/mail', null, ['mail', 'email']),
  GoCommand('chat', 'Chat', '/chat', 'chat', ['chat', 'messages']),
  GoCommand('split', 'Split', '/split', 'split', ['split', 'splits']),
  GoCommand('settings', 'Settings', '/settings', null, ['settings', 'preferences']),
];

final _goPrefix = RegExp(
  r'^(?:go\s+to|goto|open|show|switch\s+to|take\s+me\s+to)\s+(?:my\s+|the\s+)?(.+?)[.!]?$',
  caseSensitive: false,
);

/// The place the words name ("open vault", "settings"), or null; a bare word must be exactly a command word.
GoCommand? matchGo(String text, bool Function(String? feature) has) {
  final t = text.trim().toLowerCase();
  final target = _goPrefix.firstMatch(t)?.group(1)?.trim() ?? t;
  return goCommands.where((c) => c.words.contains(target) && has(c.feature)).firstOrNull;
}

// ------------------------------------------------------------------ the router

/// What the words become: split into items, each with its ranked candidates.
List<CaptureItem> routeCapture(String text, RouteContext ctx) => [
  for (final p in splitCapture(text, ctx)) CaptureItem(p, routeOne(p, ctx)),
];

ReadTask _parsed(String t, RouteContext ctx) =>
    readTask(t, now: ctx.now, timeZone: ctx.timeZone, projects: ctx.projects);

/// Ranked candidates for one item's words.
List<Candidate> routeOne(String text, RouteContext ctx) {
  final raw = text.trim();
  if (raw.isEmpty) return const [];
  final out = <Candidate>[];
  void add(Candidate? c) {
    if (c != null && !out.any((o) => o.kind == c.kind)) out.add(c);
  }

  final pre = _prefix.firstMatch(raw);
  final forced = pre?.group(1)!.toLowerCase();
  final t = pre != null ? pre.group(2)!.trim() : raw;
  if (forced == 'note' || forced == 'idea' || forced == 'remember') add(_note(t, ctx, 1));
  if (forced == 'task' || forced == 'todo' || forced == 'to-do') add(_task(t, ctx, 1));
  if (forced == 'ask' || forced == 'q') add(_ask(t, ctx, 1));
  if (forced == 'find' || forced == 'search') add(_find(t, 1));

  final go = matchGo(t, ctx.has);
  if (go != null) add(GoCandidate(0.95, go.id, go.path, go.label));

  final url = _url.firstMatch(t)?.group(0);
  if (url != null) {
    final words = t.replaceFirst(url, ' ').replaceAll(RegExp(r'\s+'), ' ').trim();
    final wp = _parsed(words, ctx);
    final suggested = _linkTask.hasMatch(words) || wp.dueDate != null || wp.dueAt != null ? 'task' : 'note';
    if (ctx.has('library') || ctx.has('today')) {
      add(
        LinkCandidate(
          0.9,
          RegExp(r'^https?:', caseSensitive: false).hasMatch(url) ? url : 'https://$url',
          words.isEmpty ? null : words,
          suggested == 'task' && ctx.has('today') ? 'task' : (ctx.has('library') ? 'note' : 'task'),
        ),
      );
    }
    add(
      _task(
        words.isNotEmpty ? (_linkTask.hasMatch(words) ? words : 'Read $words') : 'Read ${_hostOf(url)}',
        ctx,
        0.5,
      ),
    );
    add(_note(t, ctx, 0.45));
    return _rank(out);
  }

  final f = _findStart.firstMatch(t);
  if (f != null && forced == null) add(_find(f.group(1)!, 0.92));
  final question = RegExp(r'\?\s*$').hasMatch(t) || _questionStart.hasMatch(t);
  if (question && forced == null) {
    add(_ask(t, ctx, 0.9));
    if (f == null) add(_find(t.replaceFirst(RegExp(r'\?+\s*$'), ''), 0.3));
  }

  final sentences = t.split(RegExp(r'[.!?]\s+')).where((s) => s.trim().length > 2).length;
  final longText = t.length > 140 || (sentences >= 3 && t.length > 80);

  final p = _parsed(t, ctx);
  final money = ctx.has('money') ? _spend(t, p, ctx) : null;
  final when = p.dueAt != null || p.dueDate != null;
  final eventy = p.dueAt != null && (eventCue.hasMatch(t) || p.durationMin != null);

  if (money != null && !longText) add(money);
  if (eventy && money == null) add(_event(p, ctx, 0.85));
  add(_task(t, ctx, when ? 0.8 : (longText ? 0.4 : 0.6), p));
  if (p.dueAt != null && !eventy) add(_event(p, ctx, 0.3));
  add(_note(t, ctx, longText ? 0.85 : 0.35));
  if (!question && ctx.has('assistant')) add(_ask(t, ctx, 0.1));
  return _rank(out);
}

List<Candidate> _rank(List<Candidate> c) {
  final indexed = [for (var i = 0; i < c.length; i++) (c[i], i)];
  indexed.sort((a, b) {
    final s = b.$1.score.compareTo(a.$1.score);
    return s != 0 ? s : a.$2.compareTo(b.$2);
  });
  return [for (final x in indexed) x.$1];
}

TaskCandidate? _task(String t, RouteContext ctx, double score, [ReadTask? p]) {
  if (!ctx.has('today') || t.trim().isEmpty) return null;
  final task = p ?? _parsed(t, ctx);
  if (task.title.trim().isEmpty) return null;
  return TaskCandidate(
    score,
    task,
    inbox: task.dueDate == null && task.dueAt == null,
    unread: looksUnreadTask(task),
  );
}

EventCandidate? _event(ReadTask p, RouteContext ctx, double score) {
  if (!ctx.has('today') || p.dueAt == null || p.title.trim().isEmpty) return null;
  final duration = p.durationMin ?? 60;
  final start = DateTime.parse(p.dueAt!).toUtc();
  return EventCandidate(
    score,
    p.title,
    start.toIso8601String(),
    start.add(Duration(minutes: duration)).toIso8601String(),
    duration,
  );
}

NoteCandidate? _note(String t, RouteContext ctx, double score) {
  if (!ctx.has('library') || t.trim().isEmpty) return null;
  final first = t.split('\n').first.trim();
  final title = first.length > 60 ? '${first.substring(0, 57).replaceFirst(RegExp(r'\s+\S*$'), '')}…' : first;
  return NoteCandidate(score, title.isEmpty ? title : title[0].toUpperCase() + title.substring(1), t);
}

AskCandidate? _ask(String t, RouteContext ctx, double score) => ctx.has('assistant') ? AskCandidate(score, t) : null;

FindCandidate? _find(String q, double score) {
  final query = q.trim().replaceFirst(RegExp(r'\?+$'), '').trim();
  return query.isEmpty ? null : FindCandidate(score, query);
}

String _hostOf(String url) => url
    .replaceFirst(RegExp(r'^https?:\/\/', caseSensitive: false), '')
    .replaceFirst(RegExp(r'^www\.', caseSensitive: false), '')
    .split(RegExp(r'[/?#]'))
    .first;

/// The phone's own wall clock for the zone, as parseSpend reads days ("yesterday") from it.
DateTime _wallNow(RouteContext ctx) {
  final w = wallIn(ctx.now, ctx.timeZone);
  return DateTime(w.y, w.m, w.d, w.h, w.mi);
}

Spend? spendOf(String t, RouteContext ctx) => parseSpend(t, now: _wallNow(ctx));

MoneyCandidate? _spend(String t, ReadTask p, RouteContext ctx) {
  if (todoVerb.hasMatch(t)) return null;
  final s = spendOf(t, ctx);
  if (s == null || s.amountMinor < 100) return null;
  final cue = moneyCue.hasMatch(t);
  if (!cue && s.category == null && s.merchant.isEmpty) return null;
  if (!cue && p.dueAt != null && s.time == null) {
    final amount = _amountText(s.amountMinor);
    final timeSpan = p.spans.any((x) => x.kind == 'time' && x.text.contains(amount));
    if (timeSpan || s.amountMinor < 1000) return null;
  }
  return MoneyCandidate(
    cue ? 0.9 : 0.75,
    s,
    categoryId: _categoryFor(t, s, ctx.categories),
    accountId: _accountFor(t, ctx.accounts),
  );
}

/// JS String(n / 100): "240", "2.5"
String _amountText(int minor) => minor % 100 == 0 ? '${minor ~/ 100}' : '${minor / 100}';

String? _categoryFor(String t, Spend s, List<RouteCategory> cats) {
  if (cats.isEmpty) return null;
  if (s.category != null) {
    final bySlug = cats.where((c) => c.slug == s.category).firstOrNull;
    if (bySlug != null) return bySlug.id;
  }
  final lower = t.toLowerCase();
  return cats
      .where((c) => c.name.length >= 3 && RegExp('\\b${RegExp.escape(c.name.toLowerCase())}\\b').hasMatch(lower))
      .firstOrNull
      ?.id;
}

String? _accountFor(String t, List<RouteAccount> accounts) {
  if (accounts.isEmpty) return null;
  final lower = t.toLowerCase();
  final last4 = RegExp(
    r'\b(?:card|a\/c|ac|account|xx|ending)\s*(?:no\.?\s*)?(?:x+)?(\d{4})\b',
    caseSensitive: false,
  ).firstMatch(t)?.group(1);
  if (last4 != null) {
    final hit = accounts.where((a) => a.last4 == last4).firstOrNull;
    if (hit != null) return hit.id;
  }
  if (RegExp(r'\bcash\b').hasMatch(lower)) {
    final cash = accounts.where((a) => a.kind == 'cash').firstOrNull;
    if (cash != null) return cash.id;
  }
  final named = accounts
      .where(
        (a) => [a.name, a.institution ?? '']
            .where((w) => w.trim().length >= 3)
            .any((w) => RegExp('\\b${RegExp.escape(w.toLowerCase())}\\b').hasMatch(lower)),
      )
      .toList();
  return named.length == 1 ? named.first.id : null;
}

// ------------------------------------------------------------------ split (split.ts)

final _linkish = RegExp(r'https?:\/\/|www\.|\.(com|in|org|net|io)\b', caseSensitive: false);
final _prefixed = RegExp(r'^(note|idea|remember|task|todo|to-do|ask|q|find|search)\s*:', caseSensitive: false);

/// Many things at once: lines, ";" and — only when every piece stands alone or is a short list entry — ", ".
List<String> splitCapture(String text, RouteContext ctx) {
  final t = text.trim();
  if (t.isEmpty) return const [];
  final lines = t.split(RegExp(r'\r?\n'));
  if (t.length > 280 || lines.any((l) => l.trim().length > 120)) return [t];
  final out = <String>[];
  for (final line in lines) {
    final clean = line.replaceFirst(RegExp(r'^\s*(?:[-*•·]|\d{1,2}[.)]|\[[ xX]?\])\s+'), '').trim();
    if (clean.isEmpty) continue;
    for (final part in clean.split(RegExp(r'\s*;\s*'))) {
      final p = part.trim();
      if (p.isNotEmpty) out.addAll(_commaSplit(p, ctx));
    }
  }
  return out.isEmpty ? [t] : out;
}

List<String> _commaSplit(String p, RouteContext ctx) {
  if (!p.contains(', ') || p.contains('?') || _linkish.hasMatch(p) || _prefixed.hasMatch(p)) return [p];
  final pieces = p
      .split(RegExp(r',\s+'))
      .map((x) => x.replaceFirst(RegExp(r'^(?:and|&)\s+', caseSensitive: false), '').trim())
      .toList();
  if (pieces.length < 2 || pieces.any((x) => x.isEmpty)) return [p];
  bool standsAlone(String x) {
    if (todoVerb.hasMatch(x)) return true;
    final task = _parsed(x, ctx);
    if (task.dueAt != null || task.dueDate != null || task.rrule != null) return true;
    return moneyCue.hasMatch(x) && spendOf(x, ctx) != null;
  }

  if (pieces.every(standsAlone)) return pieces;
  bool listEntry(String x) => RegExp(r'^[^\d,]+$').hasMatch(x) && x.split(RegExp(r'\s+')).length <= 2;
  if (pieces.every(listEntry) && !pieces.any(standsAlone)) return pieces;
  return [p];
}

// ------------------------------------------------------------------ suggestions (suggestions.ts)

class CaptureSuggestion {
  const CaptureSuggestion(this.text, this.kind, this.feature);
  final String text;

  /// 'task' | 'expense' | 'event' | 'note' | 'ask'
  final String kind;
  final String feature;
}

const _morning = [
  CaptureSuggestion('What’s on today?', 'ask', 'assistant'),
  CaptureSuggestion('Call the bank at 11', 'task', 'today'),
  CaptureSuggestion('Paid 120 for chai and breakfast', 'expense', 'money'),
  CaptureSuggestion('Standup 10am for 15m', 'event', 'today'),
];
const _afternoon = [
  CaptureSuggestion('Spent 240 on lunch', 'expense', 'money'),
  CaptureSuggestion('Review the report by friday', 'task', 'today'),
  CaptureSuggestion('Meeting with Priya tomorrow 3pm', 'event', 'today'),
  CaptureSuggestion('How much did I spend this week?', 'ask', 'assistant'),
];
const _evening = [
  CaptureSuggestion('Dinner 650 at the cafe', 'expense', 'money'),
  CaptureSuggestion('Pay electricity bill tomorrow', 'task', 'today'),
  CaptureSuggestion('Note: ideas for the weekend trip', 'note', 'library'),
  CaptureSuggestion('What’s due tomorrow?', 'ask', 'assistant'),
];
const _night = [
  CaptureSuggestion('Gym 7am tomorrow', 'task', 'today'),
  CaptureSuggestion('Note: something to remember', 'note', 'library'),
  CaptureSuggestion('What’s on tomorrow?', 'ask', 'assistant'),
  CaptureSuggestion('Uber 180', 'expense', 'money'),
];

/// Suggestions for the time of day (morning 5–12, afternoon 12–17, evening 17–22, night); [features] keeps only what
/// the person has. The same list as the web, the Assistant and every other surface.
List<CaptureSuggestion> captureSuggestions(DateTime now, {String timeZone = 'Asia/Kolkata', List<String>? features}) {
  final h = wallIn(now, timeZone).h;
  final list = h >= 5 && h < 12
      ? _morning
      : (h < 17 && h >= 12 ? _afternoon : (h >= 17 && h < 22 ? _evening : _night));
  return features == null ? [...list] : list.where((s) => features.contains(s.feature)).toList();
}

/// Text on the clipboard worth offering as a one-tap paste: a link or an amount, never a code (OTP-like text).
String? clipboardOffer(String? clip) {
  final t = (clip ?? '').trim();
  if (t.isEmpty || t.length > 500) return null;
  if (RegExp(r'\b(otp|one[- ]time|verification|passcode|pin|cvv)\b', caseSensitive: false).hasMatch(t)) return null;
  if (RegExp(r'^\s*\d{4,8}\s*$').hasMatch(t)) return null; // a bare code
  if (_url.hasMatch(t)) return t;
  if (moneyCue.hasMatch(t) || RegExp(r'^₹?\s*\d[\d,]*(\.\d{1,2})?$').hasMatch(t)) return t;
  return null;
}
