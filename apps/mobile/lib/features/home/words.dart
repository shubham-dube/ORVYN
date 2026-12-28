import 'dart:math' as math;

/// The dashboard's small words and sums that change by the minute (spec 0038): the twin of the web's
/// `components/home/words.ts`.
typedef J = Map<String, dynamic>;

/// Minutes of the person's day now: the server's, plus what has gone by since.
int minuteNow(J view, DateTime now) {
  final since = now.difference(DateTime.parse(view['generatedAt'] as String)).inMinutes;
  return ((view['dash'] as Map)['nowMin'] as num).toInt() + math.max(0, since);
}

String hhmm(num min) {
  final m = min.toInt() % 1440;
  return '${(m ~/ 60).toString().padLeft(2, '0')}:${(m % 60).toString().padLeft(2, '0')}';
}

/// "20 m", "6h 20m", "2d 4h": time still to go
String leftWords(num min) {
  final m = math.max(0, min.round());
  if (m < 60) return '$m m';
  if (m < 1440) return m % 60 == 0 ? '${m ~/ 60}h' : '${m ~/ 60}h ${m % 60}m';
  final h = (m % 1440) ~/ 60;
  return h == 0 ? '${m ~/ 1440}d' : '${m ~/ 1440}d ${h}h';
}

/// "5 h 20 m": a length of time in a line of text
String spanWords(num min) {
  final h = min.toInt() ~/ 60, m = min.toInt() % 60;
  return h > 0 && m > 0 ? '$h h $m m' : (h > 0 ? '$h h' : '$m m');
}

String _sign(num minor, bool plus) => minor < 0 ? '−' : (plus && minor > 0 ? '+' : '');

String indian(num n) {
  final s = n.abs().round().toString();
  if (s.length <= 3) return s;
  final head = s.substring(0, s.length - 3).replaceAllMapped(RegExp(r'\B(?=(\d{2})+$)'), (_) => ',');
  return '$head,${s.substring(s.length - 3)}';
}

String inr(num minor, {bool plus = false}) => '${_sign(minor, plus)}₹${indian(minor / 100)}';

/// "₹640", "₹4.1k", "₹18k", "₹1.2L", "₹3Cr"
String shortInr(num minor, {bool plus = false}) {
  final n = minor.abs() / 100;
  String one(double x) => x.toStringAsFixed(1).replaceFirst(RegExp(r'\.0$'), '');
  final t = n < 1000
      ? '${n.round()}'
      : (n < 99950 ? '${one(n / 1000)}k' : (n < 9995000 ? '${one(n / 1e5)}L' : '${one(n / 1e7)}Cr'));
  return '${_sign(minor, plus)}₹$t';
}

String pctWords(num p) {
  final a = p.abs();
  return '${p < 0 ? '−' : '+'}${a >= 10 || a == a.roundToDouble() ? a.round() : a.toStringAsFixed(1)}%';
}

/// What a row says under its title: when it is due, if that is what matters.
String phoneMeta(J n) {
  final when = n['when'] as String?;
  final meta = n['meta'] as String;
  final group = n['group'];
  if (when == null || group == 'mail') return meta;
  if (RegExp(r'^\d\d:').hasMatch(when)) return 'By $when';
  if (when.startsWith('Was ')) return 'Due ${when.toLowerCase()}';
  if (RegExp(r'^\d+ days?$').hasMatch(when)) return 'In $when';
  if (n['icon'] == 'bill' || group == 'docs' || group == 'money') {
    return 'Due ${when == 'Today' || when == 'Tomorrow' ? when.toLowerCase() : when}';
  }
  return meta;
}

/// The web's addresses as this app's places: a page inside a section opens the section.
String phonePath(String href) {
  final u = Uri.parse(href);
  final p = u.path;
  if (p.startsWith('/money')) return '/money';
  if (p.startsWith('/today')) return '/today';
  if (p == '/drop' || p == '/library' || p == '/mail') return p;
  return href;
}
