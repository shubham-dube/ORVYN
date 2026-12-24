import 'accounts.dart';
import 'parse.dart';

/// Money blocked for an IPO, read from the bank's SMS (spec 0035 §6): an ASBA block or a UPI mandate, its release when
/// nothing is allotted, and the debit when something is. Rules only, and only messages that say IPO or ASBA. The same
/// rules as packages/money/src/holds.ts, tested against the same fixtures (fixtures/holds.json).
typedef HoldMessage = ({String kind, int amountMinor, String? last4, String? institution, String label});

RegExp _i(String p) => RegExp(p, caseSensitive: false);
final _not = _i(r'\bOTP\b|one[- ]time password|verification code|\bdo not share\b|\bdeclined\b|\bfailed\b');
final _company = RegExp(
  r"([A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*)*?\s+(?:LTD|LIMITED|Ltd|Limited))(?![A-Za-z])",
);

/// The company a message names: capitalised words ending in Ltd or Limited, without a leading "IPO" or "ASBA".
String companyOf(String t) {
  final m = _company.firstMatch(t);
  if (m == null) return '';
  return m.group(1)!.replaceFirst(RegExp(r'^(?:(?:IPO|ASBA|UPI|NSE|BSE)\s+)+'), '').trim();
}

HoldMessage? readHold(String text) {
  final t = text.replaceAll(RegExp(r'\s+'), ' ').trim();
  if (!_i(r'\bIPO\b|\bASBA\b').hasMatch(t) || _not.hasMatch(t)) return null;
  final amount = amountIn(t);
  if (amount == null) return null;
  String? kind;
  if (_i(r'\bun-?blocked\b|\breleased\b|\brevoked\b').hasMatch(t)) {
    kind = 'release';
  } else if (_i(r'\bblocked\b|\bmandate\b.*\b(?:created|approved|accepted|successful)\b').hasMatch(t)) {
    kind = 'block';
  } else if (_i(r'\bdebited\b').hasMatch(t)) {
    kind = 'debit';
  }
  if (kind == null) return null;
  return (kind: kind, amountMinor: amount, last4: last4In(t), institution: institutionOf(t), label: companyOf(t));
}
