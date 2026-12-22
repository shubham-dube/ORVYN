/// Which of the person's accounts a payment belongs to (spec 0034 §2, ADR-0023). ORVYN never makes an account by
/// itself: a payment it can't place keeps a hint ("HDFC ··7734") and waits for one answer, which is remembered.
/// The same rules as packages/money/src/accounts.ts, held to packages/money/fixtures/accounts.json.
library;

RegExp _i(String p) => RegExp(p, caseSensitive: false);

/// One bank or card issuer: the name everything is filed under, and what SMS, mail and names call it.
final _banks = <(String, RegExp)>[
  ('HDFC', _i(r'\bhdfc\b')),
  ('ICICI', _i(r'\bicici\b')),
  ('SBI', _i(r'\bsbi\b|\bstate bank\b')),
  ('Axis', _i(r'\baxis\b')),
  ('Kotak', _i(r'\bkotak\b')),
  ('Amex', _i(r'\bamex\b|\bamerican express\b')),
  ('IDFC', _i(r'\bidfc\b')),
  ('Yes Bank', _i(r'\byes ?bank\b')),
  ('IndusInd', _i(r'\bindusind\b')),
  ('AU', _i(r'\bau (?:small finance )?bank\b')),
  ('RBL', _i(r'\brbl\b')),
  ('Federal', _i(r'\bfederal\b')),
  ('Bank of Baroda', _i(r'\bbob\b|\bbank of baroda\b')),
  ('PNB', _i(r'\bpnb\b|\bpunjab national\b')),
  ('Canara', _i(r'\bcanara\b')),
  ('Union Bank', _i(r'\bunion bank\b')),
  ('IDBI', _i(r'\bidbi\b')),
  ('Bandhan', _i(r'\bbandhan\b')),
  ('Indian Overseas Bank', _i(r'\biob\b|\bindian overseas\b')),
  ('Indian Bank', _i(r'\bindian bank\b')),
  ('Standard Chartered', _i(r'\bstandard chartered\b|\bstanchart\b')),
  ('HSBC', _i(r'\bhsbc\b')),
  ('Citi', _i(r'\bciti(?:bank)?\b')),
  ('DBS', _i(r'\bdbs\b')),
];
final _apps = <(String, RegExp)>[
  ('GPay', _i(r'\bgpay\b|\bgoogle pay\b')),
  ('PhonePe', _i(r'\bphone ?pe\b')),
  ('Paytm', _i(r'\bpaytm\b')),
];

/// The banks, by the name ORVYN files them under (for pickers).
final bankNames = [for (final (n, _) in _banks) n];

/// The bank a text names ("HDFC Bank", "SBI Card", "IDFC First"), or null.
String? institutionOf(String? text) {
  if (text == null || text.isEmpty) return null;
  for (final (n, re) in _banks) {
    if (re.hasMatch(text)) return n;
  }
  return null;
}

String? upiAppOf(String? text) {
  if (text == null || text.isEmpty) return null;
  for (final (n, re) in _apps) {
    if (re.hasMatch(text)) return n;
  }
  return null;
}

/// Something a message can name an account by: `t` digits | app | name; `by` you | learned | answer.
class Identity {
  const Identity(this.t, this.v, this.by);
  final String t;
  final String v;
  final String by;
  factory Identity.fromJson(Map<String, dynamic> m) =>
      Identity(m['t'] as String? ?? 'digits', m['v'] as String? ?? '', m['by'] as String? ?? 'you');
  Map<String, dynamic> toJson() => {'t': t, 'v': v, 'by': by};
  @override
  bool operator ==(Object other) => other is Identity && other.t == t && other.v == v && other.by == by;
  @override
  int get hashCode => Object.hash(t, v, by);
}

/// What a message said about the account. `kind`: 'card' only for a credit card; 'upi' with the app in institution.
class AccountHint {
  const AccountHint({this.institution, this.last4, this.kind});
  final String? institution;
  final String? last4;
  final String? kind;
  static AccountHint? fromJson(Object? o) => o is Map
      ? AccountHint(institution: o['institution'] as String?, last4: o['last4'] as String?, kind: o['kind'] as String?)
      : null;
  Map<String, dynamic> toJson() => {'institution': institution, 'last4': last4, 'kind': kind};
}

/// The parts of an account the rules read.
class AccountRef {
  const AccountRef({
    required this.id,
    required this.name,
    required this.kind,
    this.last4,
    this.institution,
    this.archived = false,
    this.identities = const [],
  });
  final String id;
  final String name;
  final String kind;
  final String? last4;
  final String? institution;
  final bool archived;
  final List<Identity> identities;
}

/// to: 'account' (id, maybe something to learn), 'ask' (ids), or 'none'.
class Resolution {
  const Resolution.account(String this.id, [this.learn]) : to = 'account', ids = const [];
  const Resolution.ask(this.ids) : to = 'ask', id = null, learn = null;
  const Resolution.none() : to = 'none', id = null, ids = const [], learn = null;
  final String to;
  final String? id;
  final List<String> ids;
  final Identity? learn;
}

/// The same last digits as banks print them: one ends with the other, 3 digits at least.
bool sameDigits(String? a, String? b) {
  if (a == null || b == null || a.length < 3 || b.length < 3) return false;
  return a.endsWith(b) || b.endsWith(a);
}

String? bankOf(AccountRef a) => institutionOf(a.institution) ?? institutionOf(a.name);
List<String> _digitsOf(AccountRef a) => [
  if (a.last4 != null) a.last4!,
  for (final i in a.identities)
    if (i.t == 'digits') i.v,
];
const _moneyKinds = {'bank', 'card', 'wallet', 'loan'};
bool _fits(AccountRef a, String? kind) => kind == 'card'
    ? a.kind == 'card'
    : kind == 'bank'
    ? a.kind == 'bank'
    : a.kind == 'bank' || a.kind == 'card';

({String? bank, String? app, String? last4, String? kind}) hintOf(AccountHint h) {
  final app = h.kind == 'upi' ? (upiAppOf(h.institution) ?? h.institution) : null;
  return (bank: app != null ? null : institutionOf(h.institution), app: app, last4: h.last4, kind: h.kind);
}

/// A key that groups payments waiting for the same answer ("HDFC|7734", "upi:GPay"); null = nothing to go on.
String? hintKey(AccountHint? h) {
  if (h == null) return null;
  final n = hintOf(h);
  if (n.app != null) return 'upi:${n.app}';
  if (n.bank == null && n.last4 == null) return null;
  return '${n.bank ?? ''}|${n.last4 ?? ''}';
}

/// The account a payment belongs to: identity, then the bank's only account of that kind (learning its digits),
/// then ask; a UPI app only by what was learned; else none.
Resolution resolveAccount(AccountHint hint, List<AccountRef> accounts) {
  final live = accounts.where((a) => !a.archived && _moneyKinds.contains(a.kind)).toList();
  final h = hintOf(hint);
  if (h.app != null) {
    final app = h.app!.toLowerCase();
    final found = live.where((a) => a.identities.any((i) => i.t == 'app' && i.v.toLowerCase() == app)).toList();
    return found.length == 1 ? Resolution.account(found.first.id) : const Resolution.none();
  }
  final sameBank = h.bank != null ? live.where((a) => bankOf(a) == h.bank).toList() : <AccountRef>[];
  if (h.last4 != null) {
    final pool = h.bank != null ? sameBank : live;
    final hits = pool.where((a) => _digitsOf(a).any((d) => sameDigits(d, h.last4))).toList();
    final exact = hits.where((a) => _digitsOf(a).contains(h.last4)).toList();
    if (hits.length == 1) return Resolution.account(hits.first.id);
    if (exact.length == 1) return Resolution.account(exact.first.id);
    if (hits.length > 1) return Resolution.ask([for (final a in hits) a.id]);
    if (h.bank == null) return const Resolution.none();
  }
  if (h.bank == null) return const Resolution.none();
  final typed = sameBank.where((a) => _fits(a, h.kind)).toList();
  if (typed.length == 1) {
    final a = typed.first;
    final known = _digitsOf(a);
    if (h.last4 != null && known.isNotEmpty && a.kind == 'card') return Resolution.ask([a.id]);
    return Resolution.account(
      a.id,
      h.last4 != null && !known.any((d) => sameDigits(d, h.last4)) ? Identity('digits', h.last4!, 'learned') : null,
    );
  }
  if (typed.length > 1) return Resolution.ask([for (final a in typed) a.id]);
  return const Resolution.none();
}

Identity? identityFromHint(AccountHint hint) {
  final h = hintOf(hint);
  if (h.app != null) return Identity('app', h.app!, 'answer');
  if (h.last4 != null) return Identity('digits', h.last4!, 'answer');
  return null;
}

List<Identity> withIdentity(List<Identity> list, Identity? add) {
  if (add == null) return [...list];
  final dup = list.any(
    (i) => i.t == add.t && (add.t == 'digits' ? i.v == add.v : i.v.toLowerCase() == add.v.toLowerCase()),
  );
  if (dup) return [...list];
  final out = [...list, add];
  return out.length > 40 ? out.sublist(out.length - 40) : out;
}

/// Choices for a waiting hint: the resolver's, else every account of that bank, else every account.
List<String> choicesFor(AccountHint hint, List<AccountRef> accounts) {
  final r = resolveAccount(hint, accounts);
  if (r.to == 'ask') return r.ids;
  if (r.to == 'account') return [r.id!];
  final live = accounts.where((a) => !a.archived && _moneyKinds.contains(a.kind)).toList();
  final h = hintOf(hint);
  final bank = h.bank != null ? live.where((a) => bankOf(a) == h.bank).toList() : <AccountRef>[];
  return [for (final a in (bank.isNotEmpty ? bank : live)) a.id];
}

String nameFromHint(AccountHint hint) {
  final h = hintOf(hint);
  return [h.bank ?? h.app ?? 'Account', if (h.kind == 'card') 'card', if (h.last4 != null) '··${h.last4}'].join(' ');
}

/// An account ORVYN made by itself before 0034 ("HDFC ··1234", "HDFC card ··5678", "GPay").
bool looksAutomatic(AccountRef a) {
  if (a.kind == 'upi') return true;
  final bank = a.institution ?? '';
  if (bank.isEmpty) return false;
  return RegExp('^(?:${RegExp.escape(bank)}|Bank)(?: card)?(?: ··\\d{3,6})?\$').hasMatch(a.name.trim());
}

class JoinSuggestion {
  const JoinSuggestion(this.bank, this.keep, this.others, this.maybe);
  final String bank;
  final String keep;
  final List<String> others;
  final List<String> maybe;
}

/// Banks that appear more than once where at least one account was made automatically ("HDFC is here 4 times").
List<JoinSuggestion> suggestJoins(List<AccountRef> accounts, [int Function(String id)? paymentsOf]) {
  final count = paymentsOf ?? (_) => 0;
  final live = accounts.where((a) => !a.archived && _moneyKinds.contains(a.kind));
  final groups = <String, List<AccountRef>>{};
  for (final a in live) {
    final b = bankOf(a);
    if (b != null) (groups[b] ??= []).add(a);
  }
  final apps = accounts.where((a) => !a.archived && a.kind == 'upi').toList();
  final out = <JoinSuggestion>[];
  for (final MapEntry(key: bank, value: list) in groups.entries) {
    final withApps = groups.length == 1 ? [...list, ...apps] : list;
    if (withApps.length < 2 || !withApps.any(looksAutomatic)) continue;
    final sorted = withApps.where((a) => a.kind != 'upi').toList()
      ..sort((x, y) {
        final auto = (looksAutomatic(x) ? 1 : 0) - (looksAutomatic(y) ? 1 : 0);
        if (auto != 0) return auto;
        final bank = (y.kind == 'bank' ? 1 : 0) - (x.kind == 'bank' ? 1 : 0);
        if (bank != 0) return bank;
        return count(y.id) - count(x.id);
      });
    final keep = sorted.isNotEmpty ? sorted.first : withApps.first;
    final auto = withApps.where((a) => a.id != keep.id && looksAutomatic(a));
    bool same(AccountRef a) => a.kind == keep.kind || a.kind == 'upi';
    final others = [for (final a in auto.where(same)) a.id];
    final maybe = [for (final a in auto.where((a) => !same(a))) a.id];
    if (others.isNotEmpty || maybe.isNotEmpty) out.add(JoinSuggestion(bank, keep.id, others, maybe));
  }
  return out;
}
