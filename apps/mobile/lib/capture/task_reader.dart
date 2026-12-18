/// The task reader on the phone (spec 0028 §A): a Dart port of `packages/today-parse` `parseTask` — the same rules
/// in the same order, minus its last step (chrono-node, which reads the leftovers such as "25/12/2027 at 3"). What
/// those leftovers would have been is caught by [looksUnreadTask] and read by the server (`POST /today/parse`, with
/// `ai:true`) when the person presses Add online; offline the rules' reading is used. `fixtures/route.json` in
/// `packages/capture` is the contract both sides pass.
library;

class TaskSpan {
  const TaskSpan(this.kind, this.text, this.start, this.end);
  final String kind;
  final String text;
  final int start;
  final int end;
}

class ReadTask {
  const ReadTask({
    required this.title,
    this.dueDate,
    this.dueAt,
    this.durationMin,
    this.rrule,
    this.priority = 0,
    this.tags = const [],
    this.projectId,
    this.projectName,
    this.deadline,
    this.notes,
    this.spans = const [],
  });
  final String title;

  /// a day without a time (YYYY-MM-DD)
  final String? dueDate;

  /// a moment (ISO, UTC)
  final String? dueAt;
  final int? durationMin;
  final String? rrule;
  final int priority;
  final List<String> tags;
  final String? projectId;
  final String? projectName;
  final String? deadline;
  final String? notes;
  final List<TaskSpan> spans;

  /// The task's fields, the shape `POST /today/parse` returns (so ParsedTask can wrap it).
  Map<String, dynamic> toJson() => {
    'title': title,
    'dueDate': dueDate,
    'dueAt': dueAt,
    'durationMin': durationMin,
    'rrule': rrule,
    'priority': priority,
    'tags': tags,
    'projectId': projectId,
    'projectName': projectName,
    'deadline': deadline,
    'notes': notes,
    'spans': [
      for (final s in spans) {'kind': s.kind, 'text': s.text, 'start': s.start, 'end': s.end},
    ],
  };
}

// ------------------------------------------------------------------ wall time in a zone

/// Wall-clock parts in a zone (weekday 0 = Sunday, as in JS).
typedef Wall = ({int y, int m, int d, int h, int mi, int weekday});

const _fixedZones = {
  'Asia/Kolkata': 330,
  'Asia/Calcutta': 330,
  'UTC': 0,
  'Etc/UTC': 0,
  'GMT': 0,
  'Asia/Dubai': 240,
  'Asia/Singapore': 480,
  'Asia/Tokyo': 540,
  'Asia/Kathmandu': 345,
  'Asia/Dhaka': 360,
};

/// Minutes east of UTC. Zones without daylight saving are known by name; any other zone is read as the phone's own
/// (on a phone the person's Today zone is, in practice, the device's).
int zoneOffsetMinutes(String timeZone, DateTime instant) =>
    _fixedZones[timeZone] ?? instant.toLocal().timeZoneOffset.inMinutes;

Wall wallIn(DateTime instant, String timeZone) {
  final w = instant.toUtc().add(Duration(minutes: zoneOffsetMinutes(timeZone, instant)));
  return (y: w.year, m: w.month, d: w.day, h: w.hour, mi: w.minute, weekday: w.weekday % 7);
}

/// The instant at a wall-clock time in a zone.
DateTime instantAt(int y, int m, int d, int h, int mi, String timeZone) {
  var guess = DateTime.utc(y, m, d, h, mi);
  for (var i = 0; i < 2; i++) {
    guess = DateTime.utc(y, m, d, h, mi).subtract(Duration(minutes: zoneOffsetMinutes(timeZone, guess)));
  }
  return guess;
}

String _p2(int n) => n.toString().padLeft(2, '0');
String ymd(int y, int m, int d) => '${y.toString().padLeft(4, '0')}-${_p2(m)}-${_p2(d)}';
String addDays(String date, int n) {
  final t = DateTime.parse('${date}T00:00:00Z').add(Duration(days: n));
  return ymd(t.year, t.month, t.day);
}

int weekdayOf(String date) => DateTime.parse('${date}T00:00:00Z').weekday % 7;
int _daysIn(int y, int m) => DateTime.utc(y, m + 1, 0).day;

/// "YYYY-MM-DD HH:MM" in the zone (what the fixtures compare).
String localStamp(String iso, String timeZone) {
  final w = wallIn(DateTime.parse(iso), timeZone);
  return '${ymd(w.y, w.m, w.d)} ${_p2(w.h)}:${_p2(w.mi)}';
}

// ------------------------------------------------------------------ vocabulary (as in today-parse)

const _days = ['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa'];
const _allDays = {
  'sun': 0, 'sunday': 0, 'sundays': 0, 'mon': 1, 'monday': 1, 'mondays': 1, 'tue': 2, 'tues': 2, 'tuesday': 2, //
  'tuesdays': 2, 'wed': 3, 'weds': 3, 'wednesday': 3, 'wednesdays': 3, 'thu': 4, 'thur': 4, 'thurs': 4,
  'thursday': 4, 'thursdays': 4, 'fri': 5, 'friday': 5, 'fridays': 5, 'sat': 6, 'saturday': 6, 'saturdays': 6,
  'ravivar': 0, 'ravivaar': 0, 'itwar': 0, 'itvaar': 0, 'somvar': 1, 'somvaar': 1, 'mangalvar': 2,
  'mangalvaar': 2, 'mangal': 2, 'budhvar': 3, 'budhvaar': 3, 'budh': 3, 'guruvar': 4, 'guruvaar': 4,
  'brihaspativar': 4, 'veervar': 4, 'shukravar': 5, 'shukravaar': 5, 'shukra': 5, 'shanivar': 6, 'shanivaar': 6,
  'shani': 6,
};
const _months = {
  'jan': 1, 'january': 1, 'feb': 2, 'february': 2, 'mar': 3, 'march': 3, 'apr': 4, 'april': 4, 'may': 5, //
  'jun': 6, 'june': 6, 'jul': 7, 'july': 7, 'aug': 8, 'august': 8, 'sep': 9, 'sept': 9, 'september': 9,
  'oct': 10, 'october': 10, 'nov': 11, 'november': 11, 'dec': 12, 'december': 12,
};
const _parts = <String, (int, bool?)>{
  'morning': (9, false), 'subah': (9, false), 'subha': (9, false), 'savere': (9, false), //
  'afternoon': (14, true), 'dopahar': (14, true), 'dopehar': (14, true), 'evening': (18, true),
  'shaam': (18, true), 'sham': (18, true), 'night': (21, true), 'raat': (21, true), 'rat': (21, true),
};

String _alt(Iterable<String> keys) => (keys.toList()..sort((a, b) => b.length.compareTo(a.length))).join('|');
final _dayRe = _alt(_allDays.keys);
final _monthRe = _alt(_months.keys);
final _partRe = _alt(_parts.keys);
const _mer = r'[ap]\.?\s?m\.?';
const _b = r'(^|\s)';

int _h24(int h, String? mer) {
  if (mer == null) return h;
  final pm = mer.toLowerCase().startsWith('p');
  if (h == 12) return pm ? 12 : 0;
  return pm ? h + 12 : h;
}

final _dayPhrase = [
  r'day\s+after\s+tomorrow',
  'today',
  'tod',
  'tomorrow',
  'tmrw',
  'tmr',
  'tomo',
  'kal',
  'parso',
  r'next\s+week',
  r'next\s+month',
  r'end\s+of\s+(?:the\s+)?month',
  'eom',
  r'month\s+end',
  r'(?:this\s+)?weekend',
  r'in\s+\d+\s+(?:days?|weeks?)',
  '(?:(?:next|this|coming)\\s+)?(?:$_dayRe)',
  '\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:$_monthRe)(?:\\s+\\d{4})?',
  '(?:$_monthRe)\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?',
  r'\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?',
  r'(?:the\s+)?\d{1,2}(?:st|nd|rd|th)',
].join('|');

RegExp _re(String s, {bool i = true}) => RegExp(s, caseSensitive: !i, unicode: true);

class _Hit {
  _Hit(this.start, this.end, this.kind);
  int start;
  final int end;
  final String kind;
}

/// Reads a task the way today-parse does: "dentist fri 11 for 45m", "kal shaam 6 baje call mom".
ReadTask readTask(
  String input, {
  required DateTime now,
  required String timeZone,
  List<({String id, String name})> projects = const [],
  List<(int, int)> literal = const [],
  bool nested = false,
}) {
  final text = input;
  final hits = <_Hit>[];
  bool free(int s, int e) =>
      hits.every((h) => e <= h.start || s >= h.end) && literal.every((r) => e <= r.$1 || s >= r.$2);
  void take(RegExp re, String kind, bool? Function(RegExpMatch m) fn) {
    for (final m in re.allMatches(text)) {
      final g1 = m.groupCount >= 1 ? m.group(1) : null;
      final lead = g1 != null && RegExp(r'^\s+$').hasMatch(g1) ? g1.length : 0;
      final start = m.start + lead;
      final end = m.end;
      if (!free(start, end)) continue;
      if (fn(m) == false) continue;
      hits.add(_Hit(start, end, kind));
    }
  }

  final w = wallIn(now, timeZone);
  final today = ymd(w.y, w.m, w.d);
  final nowMin = w.h * 60 + w.mi;

  String? rrule;
  String? anchor;
  String? date;
  int? hour;
  int? bareHour;
  var minute = 0;
  int? durationMin;
  var priority = 0;
  final tags = <String>[];
  String? projectId;
  String? projectName;

  String nextWeekday(int wd, [bool includeToday = true]) {
    final diff = (wd - w.weekday + 7) % 7;
    return addDays(today, diff == 0 && !includeToday ? 7 : diff);
  }

  String? nextMonthDay(int md) {
    bool fits(int y, int m) => md <= _daysIn(y, m);
    if (md >= w.d && fits(w.y, w.m)) return ymd(w.y, w.m, md);
    var y = w.y;
    var m = w.m;
    for (var i = 0; i < 12; i++) {
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
      if (fits(y, m)) return ymd(y, m, md);
    }
    return null;
  }

  String nextYearDay(int mo, int d) {
    final thisYear = ymd(w.y, mo, d);
    return thisYear.compareTo(today) >= 0 ? thisYear : ymd(w.y + 1, mo, d);
  }

  List<int> dayCodes(String s) =>
      {for (final x in _re('\\b($_dayRe)\\b').allMatches(s.toLowerCase())) _allDays[x.group(1)!]!}.toList()..sort();

  // ------------------------------------------------------------------ 0. notes and deadline
  String? notes;
  take(_re(r'(^|\s)(?:\/\/|--(?=\s|$))\s*([\s\S]*)$'), 'notes', (m) {
    final n = m.group(2)!.trim();
    notes = n.isEmpty ? null : n;
    return null;
  });
  String? deadline;
  if (!nested) {
    take(
      _re('$_b(?:by|due(?:\\s+(?:on|by))?|deadline(?:\\s*:)?|before)\\s+($_dayPhrase)(?![\\w/.-]*\\d)\\b'),
      'deadline',
      (m) {
        final r = readTask(m.group(2)!, now: now, timeZone: timeZone, projects: projects, nested: true);
        final d = r.dueDate ?? (r.dueAt != null ? localStamp(r.dueAt!, timeZone).substring(0, 10) : null);
        if (d == null) return false;
        deadline = d;
        return null;
      },
    );
  }

  // ------------------------------------------------------------------ 1. repeats
  const every = '(?:every|each|har)';
  take(_re('$_b(?:$every\\s+(?:day|din|roz)|everyday|roz(?:ana)?)\\b'), 'repeat', (_) {
    rrule = 'FREQ=DAILY';
    return null;
  });
  take(_re('$_b(?:$every\\s+)?weekdays?\\b(?!\\s+(?:$_dayRe))'), 'repeat', (m) {
    if (!_re('every|each|har|weekdays').hasMatch(m.group(0)!)) return false;
    rrule = 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
    return null;
  });
  take(_re('$_b$every\\s+weekends?\\b'), 'repeat', (_) {
    rrule = 'FREQ=WEEKLY;BYDAY=SA,SU';
    return null;
  });
  take(_re('$_b$every\\s+(\\d+|other|second|alternate)\\s+(days?|weeks?|months?|years?)\\b'), 'repeat', (m) {
    final n = int.tryParse(m.group(2)!) ?? 2;
    final unit = m.group(3)!.toLowerCase().replaceFirst(RegExp(r's$'), '');
    rrule = 'FREQ=${const {'day': 'DAILY', 'week': 'WEEKLY', 'month': 'MONTHLY', 'year': 'YEARLY'}[unit]};INTERVAL=$n';
    return null;
  });
  take(
    _re('$_b(?:$every|on)\\s+($_dayRe)(?:(?:\\s*,\\s*|\\s+and\\s+|\\s+aur\\s+|\\s*&\\s*)($_dayRe))*\\b'),
    'repeat',
    (m) {
      final all = m.group(0)!;
      if (_re(r'^\s*on\s').hasMatch(all) &&
          !_re(r'\b(?:mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)\b').hasMatch(all)) {
        return false;
      }
      final codes = dayCodes(all);
      rrule = 'FREQ=WEEKLY;BYDAY=${codes.map((c) => _days[c].toUpperCase()).join(',')}';
      anchor = (codes.map(nextWeekday).toList()..sort()).first;
      return null;
    },
  );
  take(
    _re(
      '$_b$every\\s+(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?($_monthRe)|($_monthRe)\\s+(\\d{1,2})(?:st|nd|rd|th)?)\\b',
    ),
    'repeat',
    (m) {
      final mo = _months[(m.group(3) ?? m.group(4))!.toLowerCase()]!;
      final d = int.parse((m.group(2) ?? m.group(5))!);
      rrule = 'FREQ=YEARLY;BYMONTH=$mo;BYMONTHDAY=$d';
      anchor = nextYearDay(mo, d);
      return null;
    },
  );
  take(
    _re(
      '$_b(?:(?:$every\\s+(?:month\\s+on\\s+the\\s+)?)|(?:on\\s+the\\s+))(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+(?:of\\s+)?(?:the|every|each)?\\s*month)?\\b',
    ),
    'repeat',
    (m) {
      if (_re(r'^\s*on\s+the').hasMatch(m.group(0)!) && !_re('month').hasMatch(m.group(0)!)) return false;
      final md = int.parse(m.group(2)!);
      if (md < 1 || md > 31) return false;
      rrule = 'FREQ=MONTHLY;BYMONTHDAY=$md';
      anchor = nextMonthDay(md);
      return null;
    },
  );
  take(_re('$_b$every\\s+(?:last\\s+day\\s+of\\s+(?:the\\s+)?month|month\\s+end|month-end)\\b'), 'repeat', (_) {
    rrule = 'FREQ=MONTHLY;BYMONTHDAY=-1';
    anchor = ymd(w.y, w.m, _daysIn(w.y, w.m));
    return null;
  });
  take(_re('$_b$every\\s+(?:week|hafte|hafta)\\b'), 'repeat', (_) {
    rrule ??= 'FREQ=WEEKLY';
    return null;
  });
  take(_re('$_b$every\\s+(?:month|mahine|mahina)\\b'), 'repeat', (_) {
    rrule ??= 'FREQ=MONTHLY';
    return null;
  });
  take(_re('$_b$every\\s+(?:year|saal)\\b'), 'repeat', (_) {
    rrule ??= 'FREQ=YEARLY';
    return null;
  });
  take(_re(r'(^|\s)(daily|weekly|monthly|yearly|annually)\b'), 'repeat', (m) {
    if (rrule != null || text.substring(0, m.start + m.group(1)!.length).trim().isEmpty) return false;
    rrule = const {
      'daily': 'FREQ=DAILY',
      'weekly': 'FREQ=WEEKLY',
      'monthly': 'FREQ=MONTHLY',
      'yearly': 'FREQ=YEARLY',
      'annually': 'FREQ=YEARLY',
    }[m.group(2)!.toLowerCase()];
    return null;
  });

  // ------------------------------------------------------------------ 2. duration, priority, tags, project
  take(
    _re(
      r'(^|\s)(?<!\bin\s)(?:for\s+(?:about\s+)?)?(?:(\d+(?:\.\d+)?)\s*(?:h|hrs?|hours?)(?:\s*(\d{1,2})\s*(?:m|mins?|minutes?)?)?|(\d+)\s*(?:m|mins?|minutes?))(?=$|\s|[,.;!?)])',
    ),
    'duration',
    (m) {
      int v;
      if (m.group(2) != null) {
        v = (double.parse(m.group(2)!) * 60 + (m.group(3) != null ? int.parse(m.group(3)!) : 0)).round();
      } else {
        v = int.parse(m.group(4)!);
      }
      if (v == 0 || v > 24 * 60) return false;
      durationMin = v;
      return null;
    },
  );
  take(_re(r'(^|\s)(?:for\s+)?(?:half\s+(?:an\s+)?hour|an\s+hour|aadha\s+ghanta|ek\s+ghanta)(?=$|\s|[,.])'), 'duration', (
    m,
  ) {
    durationMin = _re('half|aadha').hasMatch(m.group(0)!) ? 30 : 60;
    return null;
  });
  take(_re(r'(^|\s)(!{1,3}|p[1-4])(?=$|\s|[,.])'), 'priority', (m) {
    final t = m.group(2)!.toLowerCase();
    priority = t.startsWith('p') ? (4 - int.parse(t[1])).clamp(0, 3) : t.length;
    return null;
  });
  take(_re(r'(^|\s)(?:!(high|hi|med|medium|low|lo|urgent)|(urgent|asap))(?=$|\s|[,.!])'), 'priority', (m) {
    final x = (m.group(2) ?? m.group(3))!.toLowerCase();
    priority = RegExp(r'^(high|hi|urgent|asap)$').hasMatch(x) ? 3 : (x.startsWith('med') ? 2 : 1);
    return null;
  });
  take(_re(r'(^|\s)(high|medium|low)\s+priority(?=$|\s|[,.])'), 'priority', (m) {
    priority = const {'high': 3, 'medium': 2, 'low': 1}[m.group(2)!.toLowerCase()]!;
    return null;
  });
  take(_re(r'(^|\s)#([\p{L}\p{N}][\p{L}\p{N}_-]*)'), 'tag', (m) {
    tags.add(m.group(2)!.toLowerCase());
    return null;
  });
  take(_re(r'(^|\s)@([\p{L}\p{N}][\p{L}\p{N}_-]*)'), 'project', (m) {
    final name = m.group(2)!;
    String norm(String s) => s.toLowerCase().replaceAll(RegExp(r'[\s_-]+'), '');
    final p = projects.where((x) => norm(x.name) == norm(name)).firstOrNull;
    if (p != null) {
      projectId = p.id;
    } else {
      projectName = name;
    }
    return null;
  });

  // ------------------------------------------------------------------ 3. Hinglish and relative days
  bool setDate(String? d) {
    if (d == null || date != null) return false;
    date = d;
    return true;
  }

  take(_re(r'(^|\s)(aaj|aj|today|tod)\b'), 'date', (_) => setDate(today));
  take(_re(r'(^|\s)(day\s+after\s+tomorrow|parso|parson)\b'), 'date', (_) => setDate(addDays(today, 2)));
  take(_re(r'(^|\s)(kal|tomorrow|tmrw|tmr|tomo)\b'), 'date', (_) => setDate(addDays(today, 1)));
  take(_re(r'(^|\s)(?:next\s+week|agle\s+hafte|agle\s+week)\b'), 'date', (_) => setDate(nextWeekday(1, false)));
  take(
    _re(r'(^|\s)(?:this\s+)?weekend\b'),
    'date',
    (_) => setDate(w.weekday == 6 || w.weekday == 0 ? today : nextWeekday(6)),
  );
  take(
    _re(r'(^|\s)(?:end\s+of\s+(?:the\s+)?month|eom|month\s+end)\b'),
    'date',
    (_) => setDate(ymd(w.y, w.m, _daysIn(w.y, w.m))),
  );
  take(
    _re(r'(^|\s)(?:next\s+month|agle\s+mahine)\b'),
    'date',
    (_) => setDate(w.m == 12 ? ymd(w.y + 1, 1, 1) : ymd(w.y, w.m + 1, 1)),
  );
  take(_re(r'(^|\s)in\s+(\d+|a|one|two|three|four|five|six|seven)\s+(days?|weeks?)\b'), 'date', (m) {
    const words = {'a': 1, 'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5, 'six': 6, 'seven': 7};
    final n = words[m.group(2)!.toLowerCase()] ?? int.parse(m.group(2)!);
    return setDate(addDays(today, _re('week').hasMatch(m.group(3)!) ? n * 7 : n));
  });
  take(
    _re(
      '$_b(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?($_monthRe)|($_monthRe)\\s+(\\d{1,2})(?:st|nd|rd|th)?)(?:,?\\s+(20\\d\\d))?\\b(?!\\s*[:.]\\d)',
    ),
    'date',
    (m) {
      final mo = _months[(m.group(3) ?? m.group(4))!.toLowerCase()]!;
      final d = int.parse((m.group(2) ?? m.group(5))!);
      if (d < 1 || d > _daysIn(2024, mo)) return false;
      return setDate(m.group(6) != null ? ymd(int.parse(m.group(6)!), mo, d) : nextYearDay(mo, d));
    },
  );
  take(_re('$_b(?:(next|this|coming|agle|is)\\s+)?($_dayRe)\\b'), 'date', (m) {
    final wd = _allDays[m.group(3)!.toLowerCase()]!;
    final q = m.group(2)?.toLowerCase();
    return setDate(nextWeekday(wd, q != 'next' && q != 'agle'));
  });
  take(
    _re(
      '$_b(?:from\\s+)?(\\d{1,2})(?:[:.](\\d{2}))?\\s*($_mer)?\\s*(?:-|–|to|till|until)\\s*(\\d{1,2})(?:[:.](\\d{2}))?\\s*($_mer)?(?=\$|\\s|[,;!?)])',
    ),
    'time',
    (m) {
      if (hour != null) return false;
      final sh = int.parse(m.group(2)!);
      final sm = int.parse(m.group(3) ?? '0');
      final smer = m.group(4);
      final eh = int.parse(m.group(5)!);
      final em = int.parse(m.group(6) ?? '0');
      final emer = m.group(7);
      if (smer == null && emer == null && !(m.group(3) != null && m.group(6) != null)) return false;
      if (sh > 23 || eh > 23 || sm > 59 || em > 59) return false;
      final e = _h24(eh, emer) * 60 + em;
      var st = _h24(sh, smer ?? emer) * 60 + sm;
      if (smer == null && emer != null && st >= e) {
        st = _h24(sh, emer.toLowerCase().startsWith('p') ? 'am' : 'pm') * 60 + sm;
      }
      if (st >= e) return false;
      hour = st ~/ 60;
      minute = st % 60;
      durationMin ??= e - st;
      return null;
    },
  );
  take(_re('$_b(\\d{1,2})(?:[:.](\\d{2}))?(?:\\s*($_mer)|([ap]))(?=\$|\\s|[,;!?)])'), 'time', (m) {
    final h = int.parse(m.group(2)!);
    final mi = int.parse(m.group(3) ?? '0');
    if (hour != null || h < 1 || h > 12 || mi > 59) return false;
    hour = _h24(h, m.group(4) ?? m.group(5));
    minute = mi;
    return null;
  });
  take(_re(r'(^|\s)(0\d|1[3-9]|2[0-3]):([0-5]\d)(?=$|\s|[,;!?)])', i: false), 'time', (m) {
    if (hour != null) return false;
    hour = int.parse(m.group(2)!);
    minute = int.parse(m.group(3)!);
    return null;
  });
  take(_re(r'(^|\s)(eod|end\s+of\s+(?:the\s+)?day|by\s+tonight|tonight)\b'), 'time', (m) {
    if (hour == null) {
      hour = _re('eod|end').hasMatch(m.group(0)!) ? 18 : 21;
      minute = 0;
    }
    setDate(today);
    return null;
  });
  take(_re(r'(^|\s)(noon|midday|dopahar\s+12)\b'), 'time', (_) {
    hour = 12;
    minute = 0;
    return null;
  });
  take(_re(r'(^|\s)midnight\b'), 'time', (_) {
    hour = 23;
    minute = 59;
    return null;
  });
  final weakParts = <_Hit>[];
  int? weakHour;
  take(
    _re(
      '$_b(?:(?:in\\s+the\\s+)?($_partRe)(?:\\s+ko)?(?:\\s+(?:at\\s+)?(\\d{1,2})(?:[:.](\\d{2}))?(?:\\s*baje)?)?|(\\d{1,2})(?:[:.](\\d{2}))?\\s*baje(?:\\s+($_partRe))?)\\b',
    ),
    'time',
    (m) {
      final part = _parts[(m.group(2) ?? m.group(7) ?? '').toLowerCase()];
      final n = m.group(3) ?? m.group(5);
      if (n == null) {
        if (part == null) return false;
        final g1 = m.group(1);
        final lead = g1 != null && RegExp(r'^\s+$').hasMatch(g1) ? g1.length : 0;
        weakParts.add(_Hit(m.start + lead, m.end, 'time'));
        weakHour ??= part.$1;
        return false;
      }
      var h = int.parse(n);
      if (h > 23) return false;
      final pm = part != null ? part.$2 : (h >= 1 && h <= 7);
      if (pm == true && h < 12) h += 12;
      if (part != null && part.$2 == false && h == 12) h = 0;
      hour = h;
      minute = int.parse(m.group(4) ?? m.group(6) ?? '0');
      return null;
    },
  );
  take(
    _re(r'(^|\s)(?:(on\s+(?:the\s+)?)(\d{1,2})(?:st|nd|rd|th)?|(\d{1,2})(?:st|nd|rd|th))(?=\s*$|\s+(?:at|by)\b|\s+\d)'),
    'date',
    (m) {
      final md = int.parse((m.group(3) ?? m.group(4))!);
      if (md < 1 || md > 31 || (m.group(2) == null && !_re(r'(st|nd|rd|th)$').hasMatch(m.group(0)!))) return false;
      return setDate(nextMonthDay(md));
    },
  );
  take(
    _re(r'(^|\s)at\s+(\d{1,2})(?:[:.](\d{2}))?(?!\s*(?:am|pm|a\.m|p\.m|%|kg|km|rs|inr|\/|[a-z]*\d))(?=\s|$|[,.;])'),
    'time',
    (m) {
      final h = int.parse(m.group(2)!);
      if (h > 23 || hour != null) return false;
      bareHour = h;
      minute = int.parse(m.group(3) ?? '0');
      return null;
    },
  );
  for (final h in [...hits.where((x) => x.kind == 'date')]) {
    final after = _re(
      r'^\s+(\d{1,2})(?:[:.](\d{2}))?(?=\s|$|[,.;])(?!\s*(?:am|pm|st|nd|rd|th|dec|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov))',
    ).firstMatch(text.substring(h.end));
    if (after == null || hour != null || bareHour != null || int.parse(after.group(1)!) > 23) continue;
    final a = after.group(0)!;
    final start = h.end + a.length - a.trimLeft().length;
    final end = h.end + a.length;
    if (!free(start, end)) continue;
    bareHour = int.parse(after.group(1)!);
    minute = int.parse(after.group(2) ?? '0');
    hits.add(_Hit(start, end, 'time'));
  }

  // ------------------------------------------------------------------ 4. (chrono's place) day/month numbers
  // only "25/12" and "25-12-2027" (day first, as chrono's en-GB reads them); the rest is left for the server
  take(_re(r'(^|\s)(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?(?=$|\s|[,;!?)])'), 'date', (m) {
    final d = int.parse(m.group(2)!);
    final mo = int.parse(m.group(3)!);
    if (mo < 1 || mo > 12 || d < 1 || d > _daysIn(2024, mo)) return false;
    final y = m.group(4);
    if (y != null) {
      final yy = int.parse(y);
      return setDate(ymd(yy < 100 ? 2000 + yy : yy, mo, d));
    }
    return setDate(nextYearDay(mo, d));
  });

  // ------------------------------------------------------------------ 5. assemble
  if (date == null && anchor != null) date = anchor;
  if (hour == null && bareHour == null && weakHour != null) {
    hour = weakHour;
    minute = 0;
    hits.addAll(weakParts.take(1));
  }
  if (bareHour != null && hour == null) {
    final b = bareHour!;
    if (b >= 13 || b == 0) {
      hour = b;
    } else if (b == 12) {
      hour = 12;
    } else if (b <= 7) {
      hour = b + 12;
    } else {
      final amPassed = (date == null || date == today) && b * 60 + minute <= nowMin;
      hour = amPassed ? b + 12 : b;
    }
  }
  final byday = rrule != null ? RegExp(r'BYDAY=([A-Z,]+)').firstMatch(rrule!) : null;
  if (rrule != null && byday != null && !rrule!.contains('INTERVAL')) {
    final want = byday.group(1)!.split(',').map((c) => _days.indexOf(c.toLowerCase())).toList();
    final passedToday = hour != null && hour! * 60 + minute <= nowMin;
    for (var i = 0; i < 8; i++) {
      final d = addDays(today, i);
      if (want.contains(weekdayOf(d)) && !(i == 0 && passedToday)) {
        if (date == null || date == anchor || date == today) date = d;
        break;
      }
    }
  }
  if (rrule != null && anchor == null && date == null) date = today;
  if (rrule == 'FREQ=WEEKLY' && date != null) rrule = 'FREQ=WEEKLY;BYDAY=${_days[weekdayOf(date!)].toUpperCase()}';
  if (rrule == 'FREQ=MONTHLY' && date != null) rrule = 'FREQ=MONTHLY;BYMONTHDAY=${int.parse(date!.substring(8, 10))}';
  if (hour != null && date == null) {
    date = hour! * 60 + minute <= nowMin ? addDays(today, 1) : today;
  } else if (hour != null && date == today && rrule != null && hour! * 60 + minute <= nowMin) {
    date = rrule!.startsWith('FREQ=DAILY') ? addDays(today, 1) : date;
  }

  String? dueAt;
  var dueDate = date;
  if (date != null && hour != null) {
    final p = date!.split('-').map(int.parse).toList();
    dueAt = instantAt(p[0], p[1], p[2], hour!, minute, timeZone).toIso8601String();
    dueDate = null;
  }

  hits.sort((a, b) => a.start.compareTo(b.start));
  for (final h in hits) {
    if (h.kind != 'date' && h.kind != 'time') continue;
    final before = _re(r'(^|\s)(on|at|by)\s+$').firstMatch(text.substring(0, h.start));
    if (before != null) {
      final s = before.start + before.group(1)!.length;
      if (free(s, before.end)) h.start = s;
    }
  }
  final title = StringBuffer();
  var last = 0;
  for (final h in hits) {
    if (h.start > last) title.write(text.substring(last, h.start));
    title.write(' ');
    last = h.end;
  }
  title.write(text.substring(last));
  final clean = _cleanTitle(title.toString());

  return ReadTask(
    title: clean.isEmpty ? input.trim() : clean,
    dueDate: dueDate,
    dueAt: dueAt,
    durationMin: durationMin,
    rrule: rrule,
    priority: priority,
    tags: tags,
    projectId: projectId,
    projectName: projectName,
    deadline: deadline,
    notes: notes,
    spans: [for (final h in hits) TaskSpan(h.kind, text.substring(h.start, h.end).trim(), h.start, h.end)],
  );
}

final _dangling = RegExp(r'^(?:on|at|by|for|in|from|to|the|every|each|har|todo:?|task:?)$', caseSensitive: false);
final _leadingOnly = RegExp(r'^(?:ko|se|tak|ki|ka|ke)$', caseSensitive: false);

String _cleanTitle(String t) {
  final words = t
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim()
      .replaceAllMapped(RegExp(r'\s+([,.;:!?])'), (m) => m.group(1)!)
      .split(' ');
  String strip(String w) => w.replaceAll(RegExp(r'^[,.;:\-–—]+|[,.;:\-–—]+$'), '');
  while (words.isNotEmpty && (_dangling.hasMatch(strip(words.last)) || strip(words.last).isEmpty)) {
    words.removeLast();
  }
  while (words.isNotEmpty &&
      (_dangling.hasMatch(strip(words.first)) ||
          _leadingOnly.hasMatch(strip(words.first)) ||
          strip(words.first).isEmpty)) {
    words.removeAt(0);
  }
  final joined = words
      .join(' ')
      .replaceFirst(RegExp(r'^remind\s+me\s+to\s+', caseSensitive: false), '')
      .replaceFirst(RegExp(r'^(?:todo|task)\s*:\s*', caseSensitive: false), '');
  final out = joined.replaceFirst(RegExp(r'[,;:\-–—]+$'), '').trim();
  return RegExp(r'^[a-z]+(?=[\s:,.;]|$)').hasMatch(out) ? out[0].toUpperCase() + out.substring(1) : out;
}

final _unread = RegExp(
  r'\b(\d{1,2}(:\d{2})?\s*(am|pm|baje|bje)|\d{1,2}:\d{2}|\d{1,2}(st|nd|rd|th)|\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?|'
  r'jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|'
  r'dec(ember)?|mon(day)?|tue(s(day)?)?|wed(nesday)?|thu(rs(day)?)?|fri(day)?|sat(urday)?|sun(day)?|tomorrow|tmrw|'
  r'tonight|kal|parso|subah|shaam|raat|morning|evening|afternoon|weekend|fortnight|every|har|next|after|before|end of)\b',
  caseSensitive: false,
);

/// Words that look like a date the rules left in the title: worth asking the server (with AI) on Add.
bool looksUnreadTask(ReadTask p) => !(p.dueAt != null && p.rrule != null) && _unread.hasMatch(p.title);
