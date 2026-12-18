import 'money.dart';

/// Search across all payments in plain words (spec 0027 §D), the Dart twin of `packages/money/src/search.ts`, tested
/// against the same fixtures (packages/money/fixtures/search.json): merchant or note text, `>500`, `<2k`, `₹1,240`,
/// `1.5k`, a category name, an account ("hdfc card", "··5678"), a month ("dec", "last month"), `in` / `out`,
/// "to check", "from mail". Rules only.
class MoneyQuery {
  MoneyQuery({
    this.text = '',
    this.min,
    this.max,
    this.exact,
    List<String>? categoryIds,
    List<String>? accountIds,
    this.month,
    this.from,
    this.to,
    this.direction,
    this.toCheck,
    this.source,
  }) : categoryIds = categoryIds ?? [],
       accountIds = accountIds ?? [];

  /// what is left: words that must all appear in the merchant, title, note or tags
  String text;

  /// amounts in paise, inclusive
  int? min;
  int? max;

  /// an exact amount; a whole-rupee figure also matches amounts that round to it
  int? exact;
  final List<String> categoryIds;
  final List<String> accountIds;

  /// YYYY-MM
  String? month;

  /// YYYY-MM-DD, inclusive
  String? from;
  String? to;

  /// 'debit' | 'credit'
  String? direction;

  /// only payments not looked at yet
  bool? toCheck;

  /// seen in this source ('email', 'sms', 'notification', 'manual', 'statement', 'recurring')
  String? source;

  bool get isEmpty =>
      text.isEmpty &&
      min == null &&
      max == null &&
      exact == null &&
      categoryIds.isEmpty &&
      accountIds.isEmpty &&
      month == null &&
      from == null &&
      to == null &&
      direction == null &&
      toCheck != true &&
      source == null;

  /// Only what is set, as the TypeScript returns it.
  Map<String, dynamic> toJson() => {
    'text': text,
    'min': ?min,
    'max': ?max,
    'exact': ?exact,
    'categoryIds': categoryIds,
    'accountIds': accountIds,
    'month': ?month,
    'from': ?from,
    'to': ?to,
    'direction': ?direction,
    'toCheck': ?toCheck,
    'source': ?source,
  };
}

/// What the words are read against: today in the person's zone, their categories and accounts.
class MoneyQueryContext {
  const MoneyQueryContext({required this.today, required this.categories, required this.accounts});

  /// YYYY-MM-DD
  final String today;
  final List<({String id, String name, String? slug})> categories;
  final List<({String id, String name, String? institution, String? last4, String kind})> accounts;

  factory MoneyQueryContext.of(DateTime now, List<CategoryItem> cats, List<AccountItem> accounts) => MoneyQueryContext(
    today: _ymd(DateTime.utc(now.year, now.month, now.day)),
    categories: [for (final c in cats) (id: c.id, name: c.name, slug: c.slug)],
    accounts: [
      for (final a in accounts) (id: a.id, name: a.name, institution: a.institution, last4: a.last4, kind: a.kind),
    ],
  );
}

const _months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const _mon =
    '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const _prep = r'(?:\b(?:in|on|during|for|from|since)\s+)?';
const _num = r'(\d[\d,]*(?:\.\d+)?)\s*(k|l|lakh|lakhs)?\b';

String _norm(String s) => s
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replaceAll(RegExp('[^a-z0-9 ]+'), ' ')
    .replaceAll(RegExp(r'\s+'), ' ')
    .trim();

int _toMinor(String n, [String? unit]) {
  final v = double.parse(n.replaceAll(',', ''));
  final mult = unit == null ? 1 : (unit == 'k' ? 1000 : 100000);
  return (v * mult * 100).round();
}

String _two(int n) => n.toString().padLeft(2, '0');
String _ymd(DateTime d) => '${d.year.toString().padLeft(4, '0')}-${_two(d.month)}-${_two(d.day)}';
String _monthKey(int y, int m) => '${y.toString().padLeft(4, '0')}-${_two(m)}';
String _shiftMonth(int y, int m, int by) {
  final i = y * 12 + (m - 1) + by;
  return _monthKey(i ~/ 12, i % 12 + 1);
}

/// A list sorted longest first, ties kept in their order (JavaScript's sort is stable; Dart's isn't promised).
List<T> _longestFirst<T>(List<T> list, int Function(T) len) {
  final indexed = [for (var i = 0; i < list.length; i++) (i, list[i])];
  indexed.sort((a, b) {
    final d = len(b.$2) - len(a.$2);
    return d != 0 ? d : a.$1 - b.$1;
  });
  return [for (final e in indexed) e.$2];
}

/// Reads a search box's words into filters; what it doesn't understand stays as text.
MoneyQuery parseMoneyQuery(String q, MoneyQueryContext ctx) {
  final out = MoneyQuery();
  var s = ' ${q.toLowerCase().replaceAll(RegExp(r'\s+'), ' ').trim()} ';
  void take(RegExp re, bool? Function(RegExpMatch m) f) {
    for (var guard = 0; guard < 10; guard++) {
      final m = re.firstMatch(s);
      if (m == null) return;
      if (f(m) == false) return;
      s = '${s.substring(0, m.start)} ${s.substring(m.end)}';
    }
  }

  void addAll(List<String> into, Iterable<String> ids) {
    for (final id in ids) {
      if (!into.contains(id)) into.add(id);
    }
  }

  final todayParts = ctx.today.split('-').map(int.parse).toList();
  final today = DateTime.utc(todayParts[0], todayParts[1], todayParts[2]);
  String daysFrom(int n) => _ymd(today.add(Duration(days: n)));

  // what state, which source
  take(RegExp(r'\b(?:to check|to review|unreviewed|not reviewed|needs? (?:a )?(?:look|review)|new ones?)\b'), (_) {
    out.toCheck = true;
    return null;
  });
  final sources = <(RegExp, String)>[
    (RegExp(r'\b(?:from |via |in |by )?(?:e-?mails?|gmail|mail)\b'), 'email'),
    (RegExp(r'\b(?:from |via |by )?sms\b'), 'sms'),
    (RegExp(r'\b(?:from |via )?(?:app )?notifications?\b'), 'notification'),
    (RegExp(r'\b(?:typed|manual|by hand|added by me)\b'), 'manual'),
    (RegExp(r'\b(?:from |via )?(?:statements?|imported)\b'), 'statement'),
    (RegExp(r'\b(?:recurring|repeating)\b'), 'recurring'),
  ];
  for (final (re, src) in sources) {
    take(re, (_) {
      out.source = src;
      return null;
    });
  }

  // when
  take(RegExp('$_prep\\b(this|last|previous)\\s+month\\b'), (m) {
    out.month = _shiftMonth(today.year, today.month, m[1] == 'this' ? 0 : -1);
    return null;
  });
  take(RegExp('$_prep\\b(this|last|previous)\\s+week\\b'), (m) {
    final back = today.weekday - 1; // since Monday
    if (m[1] == 'this') {
      out.from = daysFrom(-back);
      out.to = ctx.today;
    } else {
      out.from = daysFrom(-back - 7);
      out.to = daysFrom(-back - 1);
    }
    return null;
  });
  take(RegExp('$_prep\\b(?:the\\s+)?(?:last|past)\\s+(\\d{1,3})\\s+days?\\b'), (m) {
    out.from = daysFrom(-(int.parse(m[1]!) - 1));
    out.to = ctx.today;
    return null;
  });
  take(RegExp('$_prep\\b(today|yesterday)\\b'), (m) {
    final d = m[1] == 'today' ? ctx.today : daysFrom(-1);
    out.from = d;
    out.to = d;
    return null;
  });
  take(RegExp('$_prep\\b(\\d{4})-(0[1-9]|1[0-2])\\b'), (m) {
    out.month = '${m[1]}-${m[2]}';
    return null;
  });
  take(RegExp("$_prep\\b$_mon\\b(?:\\s*'?(\\d{4}|\\d{2})\\b)?"), (m) {
    final mo = _months.indexOf(m[1]!.substring(0, 3)) + 1;
    if (m[2] != null) {
      final y = m[2]!.length == 2 ? 2000 + int.parse(m[2]!) : int.parse(m[2]!);
      out.month = _monthKey(y, mo);
    } else {
      out.month = _monthKey(mo > today.month ? today.year - 1 : today.year, mo); // the latest one, not the future
    }
    return null;
  });

  // how much
  take(RegExp('(?:\\bbetween\\s+)?(?:₹|rs\\.?\\s*)?$_num\\s*(?:-|–|to|and)\\s*(?:₹|rs\\.?\\s*)?$_num'), (m) {
    final a = _toMinor(m[1]!, m[2]);
    final b = _toMinor(m[3]!, m[4]);
    out.min = a < b ? a : b;
    out.max = a < b ? b : a;
    return null;
  });
  take(
    RegExp(
      '(>=|<=|>|<|\\bover\\b|\\babove\\b|\\bmore than\\b|\\bunder\\b|\\bbelow\\b|\\bless than\\b|\\bat least\\b|\\bat most\\b)\\s*(?:₹|rs\\.?\\s*)?$_num',
    ),
    (m) {
      final v = _toMinor(m[2]!, m[3]);
      if (RegExp(r'^(?:>|>=|over|above|more than|at least)$').hasMatch(m[1]!)) {
        out.min = v;
      } else {
        out.max = v;
      }
      return null;
    },
  );
  // accounts by their last digits: ··5678, xx5678, *5678, ending 5678
  take(RegExp(r'(?:··|\.\.|xx+|\*+|ending\s+|card\s+)(\d{3,6})\b'), (m) {
    final hit = ctx.accounts.where((a) => a.last4 == m[1]).map((a) => a.id).toList();
    if (hit.isEmpty) return false;
    addAll(out.accountIds, hit);
    return null;
  });
  take(RegExp(r'(?:₹|\brs\.?\s*|\binr\s*)(\d[\d,]*(?:\.\d+)?)\s*(k|l|lakh|lakhs)?\b'), (m) {
    out.exact = _toMinor(m[1]!, m[2]);
    return null;
  });
  take(RegExp(r'(?<![\w.])(\d+(?:\.\d+)?)\s*(k|l|lakh|lakhs)\b'), (m) {
    out.exact = _toMinor(m[1]!, m[2]);
    return null;
  });
  // a bare number: an account's last digits if one has them, else an amount
  take(RegExp(r'(?<![\w.,])(\d[\d,]*(?:\.\d{1,2})?)(?![\w.,])'), (m) {
    final hit = ctx.accounts.where((a) => a.last4 != null && a.last4 == m[1]).map((a) => a.id).toList();
    if (hit.isNotEmpty) {
      addAll(out.accountIds, hit);
    } else if (out.exact == null) {
      out.exact = _toMinor(m[1]!);
    } else {
      return false;
    }
    return null;
  });

  // which account: "hdfc card", "icici bank", an account's own name
  final kinds = <(RegExp, List<String>)>[
    (RegExp(r'^(?:credit )?cards?$'), ['card']),
    (RegExp(r'^(?:bank|account|a\/?c|savings)$'), ['bank']),
    (RegExp(r'^upi$'), ['upi']),
    (RegExp(r'^wallet$'), ['wallet']),
    (RegExp(r'^loan$'), ['loan']),
  ];
  final institutions = <String>[];
  for (final a in ctx.accounts) {
    final i = a.institution?.toLowerCase();
    if (i != null && i.isNotEmpty && !institutions.contains(i)) institutions.add(i);
  }
  for (final inst in _longestFirst(institutions, (x) => x.length)) {
    take(
      RegExp(
        '\\b${RegExp.escape(inst)}\\b(?:\\s+((?:credit\\s+)?cards?|bank|account|a\\/?c|savings|upi|wallet|loan)\\b)?',
      ),
      (m) {
        final want = m[1] == null ? null : kinds.where((k) => k.$1.hasMatch(m[1]!)).firstOrNull?.$2;
        final hit = ctx.accounts
            .where((a) => a.institution?.toLowerCase() == inst && (want == null || want.contains(a.kind)))
            .map((a) => a.id)
            .toList();
        if (hit.isEmpty) return false;
        addAll(out.accountIds, hit);
        return null;
      },
    );
  }
  for (final a in _longestFirst(ctx.accounts, (x) => x.name.length)) {
    final n = _norm(a.name);
    if (n.length < 3) continue;
    take(RegExp('\\b${n.replaceAll(' ', r'\s+')}\\b'), (_) {
      addAll(out.accountIds, [a.id]);
      return null;
    });
  }

  // which category: its name, its slug, or a word of its name ("food" → Food & dining)
  const stop = {'and', 'the', 'for', 'other', 'personal', 'care'};
  for (final c in _longestFirst(ctx.categories, (x) => x.name.length)) {
    final n = _norm(c.name);
    if (n.isEmpty) continue;
    take(RegExp('\\b${n.replaceAll(' and ', ' (?:and |& )?').replaceAll(' ', r'\s+')}\\b'), (_) {
      addAll(out.categoryIds, [c.id]);
      return null;
    });
  }
  final kept = <String>[];
  for (final w in s.split(' ').where((w) => w.isNotEmpty)) {
    final bare = _norm(w);
    final hit = bare.length >= 3
        ? ctx.categories.where(
            (c) =>
                c.slug == bare ||
                (!stop.contains(bare) &&
                    _norm(c.name)
                        .split(' ')
                        .any(
                          (x) =>
                              x.length >= 4 &&
                              (x == bare || (bare.length >= 4 && x == bare.replaceFirst(RegExp(r's$'), ''))),
                        )),
          )
        : const <({String id, String name, String? slug})>[];
    if (hit.isEmpty) kept.add(w);
    addAll(out.categoryIds, hit.map((c) => c.id));
  }

  // in / out: alone, at the ends, or as "money in"
  final dirs = <(RegExp, String)>[
    (RegExp(r'(?:^|\s)(?:money\s+)?out(?:\s|$)|\b(?:spent|spending|debits?|paid out|outgoing)\b'), 'debit'),
    (RegExp(r'(?:^|\s)(?:money\s+)?in(?:\s|$)|\b(?:income|credits?|received|incoming)\b'), 'credit'),
  ];
  var text = ' ${kept.join(' ')} ';
  for (final (re, d) in dirs) {
    final m = re.firstMatch(text);
    if (m == null) continue;
    final word = m[0]!.trim();
    final alone = word == 'in' || word == 'out';
    final t = text.trim();
    final atEdge = t == word || t.startsWith('$word ') || t.endsWith(' $word');
    if (alone && !atEdge) continue;
    out.direction = d;
    text = '${text.substring(0, m.start)} ${text.substring(m.end)}';
    break;
  }
  final filler = RegExp(r'^(?:payments?|transactions?|show|me|all|my|with|at|on|in|to|the|and|for|of|from)$');
  out.text = text
      .replaceAll(RegExp(r"[^\p{L}\p{N}@.'&\- ]+", unicode: true), ' ')
      .split(' ')
      .where((w) => w.isNotEmpty && !filler.hasMatch(w))
      .join(' ')
      .replaceAll(RegExp(r"^[.\-'\s]+|[.\-'\s]+$"), '')
      .trim();
  return out;
}

/// Whether a payment is one the query asks for. Dates are read on the phone's clock (the person's zone).
bool matchesQuery(TxItem tx, MoneyQuery q) {
  if (q.direction != null && (tx.credit ? 'credit' : 'debit') != q.direction) return false;
  if (q.toCheck == true && tx.reviewed) return false;
  if (q.source != null && tx.source != q.source && !tx.seenIn.contains(q.source)) return false;
  if (q.min != null && tx.amountMinor < q.min!) return false;
  if (q.max != null && tx.amountMinor > q.max!) return false;
  if (q.exact != null) {
    final same = tx.amountMinor == q.exact || (q.exact! % 100 == 0 && (tx.amountMinor / 100).round() * 100 == q.exact);
    if (!same) return false;
  }
  if (q.categoryIds.isNotEmpty && !(tx.categoryId != null && q.categoryIds.contains(tx.categoryId))) return false;
  if (q.accountIds.isNotEmpty && !(tx.accountId != null && q.accountIds.contains(tx.accountId))) return false;
  if (q.month != null && monthKey(tx.occurredAt) != q.month) return false;
  if (q.from != null || q.to != null) {
    final d = _ymd(tx.occurredAt);
    if (q.from != null && d.compareTo(q.from!) < 0) return false;
    if (q.to != null && d.compareTo(q.to!) > 0) return false;
  }
  if (q.text.isNotEmpty) {
    final hay = _norm([tx.merchant, tx.rawMerchant, tx.title, tx.note, ...tx.tags].join(' '));
    for (final w in _norm(q.text).split(' ')) {
      if (w.isNotEmpty && !hay.contains(w)) return false;
    }
  }
  return true;
}
