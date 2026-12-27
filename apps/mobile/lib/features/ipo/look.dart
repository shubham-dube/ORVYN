import 'package:material_ui/material_ui.dart';

import '../../design/theme.dart';

/// Words, numbers and colours of the IPO screens (spec 0035 §12): the twin of the web's `lib/ipo-look.ts`.
typedef J = Map<String, dynamic>;

int _pick(String text, int seed, int of) {
  var h = seed & 0xFFFFFFFF;
  for (final c in text.runes) {
    h = (h * 31 + c) & 0xFFFFFFFF;
  }
  return ((h ^ (h >> 15)) & 0xFFFFFFFF) % of;
}

String firstName(String name) => name.trim().split(RegExp(r'\s+')).first;

/// One of the nine people colours, by first name.
Color personColour(String name) =>
    OrvTokens.avatarPeople[_pick(firstName(name).toLowerCase(), 195702378, OrvTokens.avatarPeople.length)];

/// One of the six company colours, by the whole name.
Color companyColour(String name) =>
    OrvTokens.avatarCompanies[_pick(name.trim().toLowerCase(), 28069177, OrvTokens.avatarCompanies.length)];

/// "NM" for Nexa Mobility, "LU" for Lumen.
String companyLetters(String name) {
  final w = name.trim().split(RegExp(r'\s+'));
  final a = w.first.characters;
  if (a.isEmpty) return '?';
  return (w.length > 1 ? '${a.first}${w[1].characters.first}' : a.take(2).toString()).toUpperCase();
}

Color chartColour(OrvLook l, String key) => l.dark ? OrvTokens.chart[key]!.dark : OrvTokens.chart[key]!.light;

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

DateTime _at(String d) => DateTime.parse('${d.substring(0, 10)}T00:00:00');
String isoDay(DateTime n) => '${n.year}-${n.month.toString().padLeft(2, '0')}-${n.day.toString().padLeft(2, '0')}';
int daysTo(String d, DateTime now) {
  final a = _at(d);
  return DateTime.utc(a.year, a.month, a.day).difference(DateTime.utc(now.year, now.month, now.day)).inDays;
}

/// "26 Dec"
String dayMonth(String d) => '${_at(d).day} ${_months[_at(d).month - 1]}';
String weekday(String d) => _days[_at(d).weekday - 1];

/// "Thu 26 Dec"
String longDay(String d) => '${weekday(d)} ${dayMonth(d)}';

/// "7 to 12 Jan", "30 Dec to 2 Jan"
String dayRange(String a, String b) =>
    a.substring(0, 7) == b.substring(0, 7) ? '${_at(a).day} to ${dayMonth(b)}' : '${dayMonth(a)} to ${dayMonth(b)}';

/// "Jul 2023"
String monthYear(String d) => '${_months[_at(d).month - 1]} ${_at(d).year}';

/// "today", "tomorrow", "Thu", "6 Jan"
String near(String d, DateTime now) {
  final n = daysTo(d, now);
  return n == 0
      ? 'today'
      : n == 1
      ? 'tomorrow'
      : n > 0 && n < 7
      ? weekday(d)
      : dayMonth(d);
}

/// "3:40 pm", "5 pm"
String clockTime(String iso) {
  final t = DateTime.parse(iso).toLocal();
  final h = t.hour % 12 == 0 ? 12 : t.hour % 12;
  return '$h${t.minute == 0 ? '' : ':${t.minute.toString().padLeft(2, '0')}'} ${t.hour < 12 ? 'am' : 'pm'}';
}

/// "15 min ago", "3 h ago", "21 Dec"
String ago(String iso, DateTime now) {
  final m = now.difference(DateTime.parse(iso).toLocal()).inMinutes;
  return m < 1
      ? 'just now'
      : m < 60
      ? '$m min ago'
      : m < 1440
      ? '${m ~/ 60} h ago'
      : dayMonth(DateTime.parse(iso).toLocal().toIso8601String());
}

/// 1234567 → "12,34,567"
String grouped(int n) {
  final s = n.abs().toString();
  if (s.length <= 3) return s;
  final head = s.substring(0, s.length - 3).replaceAllMapped(RegExp(r'\B(?=(\d{2})+$)'), (_) => ',');
  return '$head,${s.substring(s.length - 3)}';
}

/// "₹1,23,456" and "−₹1,234"; [plus] adds + to gains.
String inr(num minor, {bool plus = false}) {
  final r = (minor / 100).round();
  return '${r < 0 ? '−' : (plus && r > 0 ? '+' : '')}₹${grouped(r)}';
}

String rupees(num n, {bool plus = false}) => inr(n * 100, plus: plus);

String _short(num n) => n.toStringAsFixed(1).replaceFirst(RegExp(r'\.0$'), '');

/// "+19%", "−3%", with a decimal only under 10 when it matters
String pct(num p, {bool sign = true}) {
  final a = p.abs();
  final t = a >= 10 ? '${a.round()}' : _short(a);
  return '${p < 0 ? '−' : (sign ? '+' : '')}$t%';
}

/// "20.9%"
String pct1(num p) => '${p < 0 ? '−' : ''}${_short(p.abs())}%';
String crore(num n) => '₹${grouped(n.round())} cr';
String times(num n) => n >= 1000 ? '${grouped(n.round())}×' : '${_short(n)}×';

/// "18.4 lakh", "2.1 crore", "94,000"
String lakh(num n) => n >= 1e7
    ? '${_short(n / 1e7)} crore'
    : n >= 1e5
    ? '${_short(n / 1e5)} lakh'
    : grouped(n.round());

/// "12%", "<1%"
String chance(num? p) => p == null
    ? '—'
    : p >= 0.995
    ? '100%'
    : p < 0.01
    ? '<1%'
    : '${(p * 100).round()}%';

String count(int n, String one, [String? many]) => '$n ${n == 1 ? one : (many ?? '${one}s')}';

/// "Dad and Mom", "Ravi, Sana and Mom"
String and(List<String> xs) =>
    xs.length < 2 ? (xs.firstOrNull ?? '') : '${xs.sublist(0, xs.length - 1).join(', ')} and ${xs.last}';

/// "Closes Thu, 5 pm", "Opens Mon", "Lists Fri", and whether it presses.
(String, String) momentOf(J i, DateTime now) {
  final open = i['openDate'] as String?, close = i['closeDate'] as String?;
  final allot = i['allotmentDate'] as String?, list = i['listingDate'] as String?;
  switch (i['status']) {
    case 'open':
      return (close == null ? 'Open now' : 'Closes ${near(close, now)}, 5 pm', 'warn');
    case 'upcoming':
      return (open == null ? 'Dates soon' : 'Opens ${near(open, now)}', 'plain');
    case 'closed':
      return (
        allot != null && daysTo(allot, now) >= 0
            ? 'Allotment ${near(allot, now)}'
            : (list == null ? 'Closed' : 'Lists ${near(list, now)}'),
        'plain',
      );
  }
  return (list == null ? 'Listed' : 'Listed ${near(list, now)}', 'plain');
}

/// One lot in rupees, when the price is known.
num? lotOf(J i) =>
    i['minInvestment'] as num? ??
    (i['priceMax'] != null && i['lotSize'] != null ? (i['priceMax'] as num) * (i['lotSize'] as num) : null);

const sourceNames = {
  'kfin': 'KFin',
  'mufg': 'MUFG Intime',
  'bigshare': 'Bigshare',
  'skyline': 'Skyline',
  'purva': 'Purva',
  'maashitla': 'Maashitla',
  'cameo': 'Cameo',
  'bse': 'BSE',
};

/// What a person's allotment check says, in a line (spec 0035 §5); the web's checkWords twin. Tone: good, plain, warn.
(String, String)? checkWords(J? c) {
  if (c == null) return null;
  final src = c['source'] as String?;
  final from = src == null ? 'The registrar' : (sourceNames[src] ?? src);
  final what = c['by'] == 'application' ? 'this application number' : 'this PAN';
  final got = (c['allottedShares'] as num?) ?? 0;
  final applied = c['appliedShares'] as num?;
  return switch (c['state']) {
    'found' =>
      got > 0
          ? ('$from: $got${applied != null ? ' of $applied' : ''} shares allotted', 'good')
          : ('$from: not allotted${applied != null ? ' (applied $applied)' : ''}', 'plain'),
    'not_found' => ('$from has no application for $what', 'warn'),
    'waiting' => ('Results not out yet: ORVYN checks again every 2 hours', 'plain'),
    'failed' => ('Couldn’t reach $from: trying again in 2 hours', 'plain'),
    'captcha' => ('$from asks a captcha: read it for them', 'warn'),
    'needs_you' => ('$from’s page needs you: open it to check', 'warn'),
    'no_id' => ('No PAN or application number: add one to check', 'warn'),
    'vault_only' => ('PAN kept in the Vault only: check by hand', 'plain'),
    _ => null,
  };
}

/// Opens the UPI app with their UPI ID, the amount and a note filled in. ORVYN never pays: the app asks for the PIN.
/// Only with a real UPI ID and an amount. The same link as the web's upiPayUrl.
Uri? upiPayUri(String upi, String name, int amountMinor, String note) {
  final vpa = upi.trim();
  if (!RegExp(r'^[\w.-]{2,256}@[a-zA-Z][\w.-]{1,64}$').hasMatch(vpa) || amountMinor <= 0) return null;
  String cut(String v) => v.trim().length > 50 ? v.trim().substring(0, 50) : v.trim();
  final q = [
    ('pa', vpa),
    ('pn', cut(name)),
    ('am', (amountMinor / 100).toStringAsFixed(2)),
    ('cu', 'INR'),
    ('tn', cut(note)),
  ].where((e) => e.$2.isNotEmpty).map((e) => '${e.$1}=${Uri.encodeComponent(e.$2)}').join('&');
  return Uri.parse('upi://pay?$q');
}

/// A WhatsApp chat with the text filled in; the person presses send.
Uri waUri(String phone, String text) {
  final d = phone.replaceAll(RegExp(r'\D'), '');
  return Uri.parse('https://wa.me/${d.length == 10 ? '91$d' : d}?text=${Uri.encodeComponent(text)}');
}

/// "Revenue ₹1,210 → ₹1,940 cr in 3 years (27% a year); profit ₹96 → ₹188 cr." with its source number.
(String, int)? growthOf(List<J> years) {
  final xs = [...years]..sort((a, b) => (a['year'] as String).compareTo(b['year'] as String));
  if (xs.isEmpty) return null;
  final a = xs.first, z = xs.last;
  String cr(num n) => '${n < 0 ? '−' : ''}₹${grouped(n.round())}';
  final src = (z['src'] as num).toInt();
  final ra = a['revenueCr'] as num?, rz = z['revenueCr'] as num?;
  final pa = a['profitCr'] as num?, pz = z['profitCr'] as num?;
  if (xs.length == 1) return ('${a['year']}: revenue ${ra == null ? '—' : '${cr(ra)} cr'}.', src);
  final parts = <String>[];
  if (ra != null && rz != null && ra > 0 && rz > 0) {
    final yearly = (_root(rz / ra, xs.length - 1) - 1) * 100;
    parts.add('Revenue ${cr(ra)} → ${cr(rz)} cr in ${xs.length} years (${pct(yearly, sign: false)} a year)');
  }
  if (pa != null && pz != null) parts.add('${parts.isEmpty ? 'Profit' : 'profit'} ${cr(pa)} → ${cr(pz)} cr');
  return parts.isEmpty ? null : ('${parts.join('; ')}.', src);
}

double _root(num x, int n) {
  var lo = 0.0, hi = x < 1 ? 1.0 : x.toDouble();
  for (var i = 0; i < 80; i++) {
    final m = (lo + hi) / 2;
    var p = 1.0;
    for (var k = 0; k < n; k++) {
      p *= m;
    }
    p < x ? lo = m : hi = m;
  }
  return lo;
}

/// The Book's filters as a query, leaving out what isn't set.
String bookQuery({int? year, String? person, String? outcome}) {
  final q = [
    if (year != null) 'year=$year',
    if (person != null) 'person=${Uri.encodeQueryComponent(person)}',
    if (outcome != null) 'outcome=$outcome',
  ].join('&');
  return q.isEmpty ? '' : '?$q';
}
