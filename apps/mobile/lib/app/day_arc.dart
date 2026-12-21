import 'dart:math' as math;
import 'dart:ui' show Offset;

/// The day as a half circle (spec 0033 §2): geometry and what comes next. Pure; the same as the web's `day-arc.ts`.
class ArcItem {
  const ArcItem({required this.key, required this.title, required this.start, required this.end, this.closed = false});
  final String key;
  final String title;
  final DateTime start;

  /// equal to start for a moment without a length
  final DateTime end;

  /// finished: a done task
  final bool closed;
}

/// The hours the arc covers: 7 AM to 11 PM, wider when something lies outside.
({int from, int to}) arcHours(Iterable<ArcItem> items, DateTime dayStart) {
  var from = 7;
  var to = 23;
  for (final i in items) {
    from = math.min(from, (i.start.difference(dayStart).inMinutes / 60).floor());
    to = math.max(to, (i.end.difference(dayStart).inMinutes / 60).ceil());
  }
  return (from: math.max(0, from), to: math.min(24, to));
}

/// How far [at] is along the arc, 0 to 1.
double arcFraction(DateTime at, DateTime dayStart, ({int from, int to}) hours) =>
    ((at.difference(dayStart).inSeconds / 3600 - hours.from) / (hours.to - hours.from)).clamp(0.0, 1.0);

/// A point at [f] (0 left, 1 right) of the half circle.
Offset arcPoint(Offset centre, double r, double f) {
  final t = math.pi * (1 - f);
  return Offset(centre.dx + r * math.cos(t), centre.dy - r * math.sin(t));
}

/// What is on now, else what is next.
T? upNext<T extends ArcItem>(Iterable<T> items, DateTime now) {
  final open = items.where((i) => !i.closed).toList()..sort((a, b) => a.start.compareTo(b.start));
  return open.where((i) => !i.start.isAfter(now) && i.end.isAfter(now)).firstOrNull ??
      open.where((i) => i.start.isAfter(now)).firstOrNull;
}

/// "in 36 min", "in 2h 5m", "Now", "Earlier", "Done"
String bigWords(ArcItem i, DateTime now) {
  if (i.closed) return 'Done';
  if (i.start.isAfter(now)) {
    final m = math.max(1, (i.start.difference(now).inSeconds / 60).round());
    if (m < 60) return 'in $m min';
    return m % 60 == 0 ? 'in ${m ~/ 60}h' : 'in ${m ~/ 60}h ${m % 60}m';
  }
  return i.end.isAfter(now) ? 'Now' : 'Earlier';
}
