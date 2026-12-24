import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/calendar.dart' show urlOpenerProvider;
import '../app/state.dart';
import '../core/api.dart' show ApiError;
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/money.dart' show formatMoney;
import 'common.dart';
import 'money_ui.dart' show Segment, SheetCard, SheetRule;
import 'ipo_contacts.dart' show ContactsSheet;
import 'ipo_decide.dart' show EstimateCard, GmpSources, ResearchCard, WorthCard;
import 'sheets.dart';

// ------------------------------------------------------------------ data (spec 0010)

typedef J = Map<String, dynamic>;

class IpoWhen extends Notifier<String> {
  @override
  String build() => 'current';
  void set(String v) => state = v;
}

final ipoWhenProvider = NotifierProvider<IpoWhen, String>(IpoWhen.new);
final ipoIssuesProvider = FutureProvider.autoDispose<J>((ref) {
  final when = ref.watch(ipoWhenProvider);
  final show = ref.watch(ipoShowProvider);
  return ref.read(apiProvider).get<J>('/ipo/issues', query: {'when': when, 'type': ?show});
});
final ipoIssueProvider = FutureProvider.autoDispose.family<J, String>(
  (ref, id) => ref.read(apiProvider).get<J>('/ipo/issues/$id'),
);
final poolSummaryProvider = FutureProvider.autoDispose<J>((ref) => ref.read(apiProvider).get<J>('/ipo/pool/summary'));
final poolPartnersProvider = FutureProvider.autoDispose<List<J>>(
  (ref) async => [for (final x in await ref.read(apiProvider).get<List<dynamic>>('/ipo/pool/partners')) x as J],
);
final poolSourcesProvider = FutureProvider.autoDispose<List<J>>(
  (ref) async => [for (final x in await ref.read(apiProvider).get<List<dynamic>>('/ipo/pool/sources')) x as J],
);
final poolRoundProvider = FutureProvider.autoDispose.family<J, String>(
  (ref, id) => ref.read(apiProvider).get<J>('/ipo/pool/rounds/$id'),
);

/// The round's allotment checks (spec 0035 §5); null from an older server.
final poolChecksProvider = FutureProvider.autoDispose.family<J?, String>((ref, id) async {
  try {
    return await ref.read(apiProvider).get<J>('/ipo/pool/rounds/$id/checks');
  } on ApiError {
    return null;
  }
});

const _sourceName = {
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
(String, String)? checkWords(Map<String, dynamic>? c) {
  if (c == null) return null;
  final src = c['source'] as String?;
  final from = src == null ? 'The registrar' : (_sourceName[src] ?? src);
  final what = c['by'] == 'application' ? 'this application number' : 'this PAN';
  final got = (c['allottedShares'] as num?) ?? 0;
  final applied = c['appliedShares'] as num?;
  switch (c['state']) {
    case 'found':
      return got > 0
          ? ('$from: $got${applied != null ? ' of $applied' : ''} shares allotted', 'good')
          : ('$from: not allotted${applied != null ? ' (applied $applied)' : ''}', 'plain');
    case 'not_found':
      return ('$from has no application for $what', 'warn');
    case 'waiting':
      return ('Results not out yet: ORVYN checks again every 2 hours', 'plain');
    case 'failed':
      return ('Couldn’t reach $from: trying again in 2 hours', 'plain');
    case 'needs_you':
      return ('$from’s page needs you: open it to check', 'warn');
    case 'no_id':
      return ('No PAN or application number: add one to check', 'warn');
    case 'vault_only':
      return ('PAN kept in the Vault only: check by hand', 'plain');
  }
  return null;
}

String _rs(num? n) => n == null ? '—' : '₹${_group(n.round())}';
String _group(int n) {
  final s = n.abs().toString();
  if (s.length <= 3) return '${n < 0 ? '-' : ''}$s';
  final last3 = s.substring(s.length - 3);
  var rest = s.substring(0, s.length - 3);
  final parts = <String>[];
  while (rest.length > 2) {
    parts.insert(0, rest.substring(rest.length - 2));
    rest = rest.substring(0, rest.length - 2);
  }
  if (rest.isNotEmpty) parts.insert(0, rest);
  return '${n < 0 ? '-' : ''}${parts.join(',')},$last3';
}

String _m(num minor) => formatMoney(minor.toInt());

/// "Send ₹15,000" (spec 0035 §2): opens the UPI app with their UPI ID, the amount and a note filled in. ORVYN never
/// pays: the app asks for the PIN, and the bank's SMS that follows is matched. The same link as the web's upiPayUrl.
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

/// The money my bank blocked for my own bid, in words (spec 0035 §6).
String? holdWords(J? h) {
  if (h == null) return null;
  final where = h['accountName'] as String? ?? (h['last4'] != null ? '••${h['last4']}' : 'your bank');
  final amount = _m(h['amountMinor'] as num);
  return switch (h['state']) {
    'blocked' => '$amount blocked in $where. Still your money until allotment.',
    'used' => '$amount taken from $where for the shares.',
    _ => '$amount released in $where.',
  };
}

String _chance(num? p) => p == null
    ? '—'
    : p >= 0.995
    ? '100%'
    : p < 0.01
    ? '<1%'
    : '${(p * 100).round()}%';
String _times(num? t) => t == null ? '—' : '$t×';
String _day(String? d) {
  if (d == null) return '—';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  final p = d.split('-');
  return '${int.parse(p[2])} ${months[int.parse(p[1]) - 1]}';
}

ChoiceChip _chip(BuildContext context, String label, bool on, VoidCallback tap) {
  final l = context.orv;
  return ChoiceChip(
    label: Text(label),
    selected: on,
    showCheckmark: false,
    onSelected: (_) => tap(),
    selectedColor: l.c.accentSoft,
    side: BorderSide(color: on ? l.c.accentFill : l.c.line),
    backgroundColor: Colors.transparent,
  );
}

// ------------------------------------------------------------------ the screen: Desk | My Pool

class IpoScreen extends ConsumerStatefulWidget {
  const IpoScreen({super.key, this.pool = false});
  final bool pool;
  @override
  ConsumerState<IpoScreen> createState() => _IpoScreenState();
}

class _IpoScreenState extends ConsumerState<IpoScreen> {
  late bool _pool = widget.pool;

  @override
  Widget build(BuildContext context) {
    return OrvModule(
      module: 'ipo',
      child: Builder(
        builder: (context) {
          final l = context.orv;
          return RefreshIndicator(
            color: l.accent,
            onRefresh: () async {
              ref.invalidate(ipoIssuesProvider);
              ref.invalidate(poolSummaryProvider);
              ref.invalidate(poolPartnersProvider);
              ref.invalidate(poolSourcesProvider);
            },
            child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 56, 16, 120),
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    const Expanded(child: PageTitle('IPO desk', overline: 'GMP, demand, odds — and what you’ll do')),
                    Padding(
                      padding: const EdgeInsets.only(bottom: 14),
                      child: IconButton(
                        key: const Key('ipo-book'),
                        tooltip: 'The Book',
                        icon: Icon(LucideIcons.bookOpen, color: l.c.text2),
                        onPressed: () => context.push('/ipo/book'),
                      ),
                    ),
                    if (!_pool)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 14),
                        child: IconButton(
                          key: const Key('ipo-month'),
                          tooltip: 'This month',
                          icon: Icon(LucideIcons.calendarRange, color: l.c.text2),
                          onPressed: () => context.push('/ipo/month'),
                        ),
                      ),
                    if (!_pool)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 14),
                        child: IconButton(
                          tooltip: 'IPO desk & notifications',
                          icon: Icon(LucideIcons.bellRing, color: l.c.text2),
                          onPressed: () => showGlassSheet<void>(context, (_) => const IpoSettingsSheet()),
                        ),
                      ),
                  ],
                ),
                Wrap(
                  spacing: 6,
                  children: [
                    _chip(context, 'Desk', !_pool, () => setState(() => _pool = false)),
                    _chip(context, 'My Pool', _pool, () => setState(() => _pool = true)),
                  ],
                ),
                const SizedBox(height: 10),
                if (_pool) const _PoolBody() else const _DeskBody(),
              ],
            ),
          );
        },
      ),
    );
  }
}

// ------------------------------------------------------------------ the desk (spec 0016 A)

String _crore(num? n) => n == null ? '—' : '₹${_group(n.round())} cr';
String _signed(num? n) => n == null ? '—' : '${n >= 0 ? '+' : '−'}₹${_group(n.abs().round())}';
String _today() {
  final n = DateTime.now();
  return '${n.year}-${n.month.toString().padLeft(2, '0')}-${n.day.toString().padLeft(2, '0')}';
}

int _daysTo(String d) => DateTime.parse('${d}T00:00:00').difference(DateTime.parse('${_today()}T00:00:00')).inDays;
String _weekday(String d) => const ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][DateTime.parse(d).weekday - 1];

/// "Closes today · 5 pm", "Opens Mon", "Lists Thu"… and how urgent it is (0 hot, 1 live, 2 soon, 3 quiet).
(String, int) ipoMoment(J i) {
  final status = i['status'] as String;
  final open = i['openDate'] as String?;
  final close = i['closeDate'] as String?;
  final allot = i['allotmentDate'] as String?;
  final list = i['listingDate'] as String?;
  if (status == 'open' && close != null) {
    final n = _daysTo(close);
    if (n <= 0) return ('Closes today · 5 pm', 0);
    if (n == 1) return ('Closes tomorrow', 1);
    return ('Open · closes ${_weekday(close)}', 1);
  }
  if (status == 'upcoming') {
    if (open == null) return ('Dates soon', 3);
    final n = _daysTo(open);
    if (n <= 0) return ('Opens today', 0);
    if (n == 1) return ('Opens tomorrow', 2);
    return (n < 7 ? 'Opens ${_weekday(open)}' : 'Opens ${_day(open)}', 2);
  }
  if (status == 'closed') {
    if (allot != null && _daysTo(allot) == 0) return ('Allotment today', 0);
    if (list != null) return (_daysTo(list) == 0 ? 'Lists today' : 'Lists ${_weekday(list)}', 2);
    return ('Closed', 3);
  }
  final g = i['listingGainPct'] as num?;
  return (g == null ? 'Listed' : 'Listed ${g >= 0 ? '+' : ''}${g.toStringAsFixed(1)}%', 3);
}

class _MomentPill extends StatelessWidget {
  const _MomentPill({required this.i});
  final J i;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final (text, tone) = ipoMoment(i);
    final c = switch (tone) {
      0 => l.c.danger,
      1 => l.c.success,
      2 => l.accent,
      _ => l.c.text2,
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: c.withValues(alpha: tone == 3 ? 0.1 : 0.14),
        borderRadius: BorderRadius.circular(OrvTokens.radiusLg),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (tone <= 1) ...[
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(color: c, shape: BoxShape.circle),
            ),
            const SizedBox(width: 5),
          ],
          Text(
            text,
            style: OrvText.body(l).copyWith(fontSize: 11.5, fontWeight: FontWeight.w700, color: c),
          ),
        ],
      ),
    );
  }
}

/// The company's logo, or its first letter on the accent.
class IpoLogo extends StatelessWidget {
  const IpoLogo({super.key, required this.i, this.size = 44});
  final J i;
  final double size;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final logo = i['logo'] as String?;
    final letter = Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: l.c.accentFill, borderRadius: BorderRadius.circular(size * 0.3)),
      child: Text(
        (i['name'] as String? ?? '?').characters.first,
        style: TextStyle(
          fontFamily: fontFamily,
          color: l.c.onAccent,
          fontSize: size * 0.42,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
    if (logo == null) return letter;
    return Container(
      width: size,
      height: size,
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: l.c.onAccent,
        borderRadius: BorderRadius.circular(size * 0.3),
        border: Border.all(color: l.c.line),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(size * 0.25),
        child: Image.network(logo, fit: BoxFit.contain, errorBuilder: (_, _, _) => letter),
      ),
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile({required this.k, required this.v, this.sub, this.tone});
  final String k;
  final String v;
  final String? sub;
  final Color? tone;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Container(
      padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
      decoration: BoxDecoration(color: l.c.line, borderRadius: BorderRadius.circular(OrvTokens.radiusMd)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(k.toUpperCase(), style: OrvText.label(l).copyWith(fontSize: 9.5, color: l.c.text2, letterSpacing: 0.8)),
          const SizedBox(height: 2),
          Text(
            v,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: OrvText.body(l).copyWith(
              fontSize: 16.5,
              fontWeight: FontWeight.w700,
              color: tone,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
          if (sub != null && sub!.isNotEmpty)
            Text(sub!, maxLines: 1, overflow: TextOverflow.ellipsis, style: OrvText.muted(l).copyWith(fontSize: 11)),
        ],
      ),
    );
  }
}

/// How many times a category is subscribed: a bar on a log scale with 1× marked.
class _DemandBar extends StatelessWidget {
  const _DemandBar({required this.label, required this.x, this.strong = false});
  final String label;
  final num? x;
  final bool strong;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final v = x;
    if (v == null) return const SizedBox.shrink();
    final w = ((math.log(math.max(v.toDouble(), 0.1)) / math.ln10 + 1) / 3).clamp(0.02, 1.0);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2.5),
      child: Row(
        children: [
          SizedBox(
            width: 68,
            child: Text(
              label,
              style: OrvText.muted(l)
                  .copyWith(fontSize: 12, fontWeight: strong ? FontWeight.w700 : null, color: strong ? l.c.text : null),
            ),
          ),
          Expanded(
            child: LayoutBuilder(
              builder: (_, c) => Stack(
                children: [
                  Container(
                    height: 7,
                    decoration: BoxDecoration(color: l.c.line, borderRadius: BorderRadius.circular(OrvTokens.radiusXs)),
                  ),
                  AnimatedContainer(
                    duration: OrvTokens.durationBase,
                    height: 7,
                    width: c.maxWidth * w,
                    decoration: BoxDecoration(
                      color: v >= 1 ? l.c.success : l.c.warning,
                      borderRadius: BorderRadius.circular(OrvTokens.radiusXs),
                    ),
                  ),
                  Positioned(
                    left: c.maxWidth / 3,
                    top: 0,
                    bottom: 0,
                    child: Container(width: 1, color: l.c.line),
                  ),
                ],
              ),
            ),
          ),
          SizedBox(
            width: 58,
            child: Text(
              _times(v),
              textAlign: TextAlign.right,
              style: OrvText.body(l).copyWith(fontSize: 12.5, fontWeight: FontWeight.w700),
            ),
          ),
        ],
      ),
    );
  }
}

const _decisionLabel = {
  'applying': 'You’ll apply',
  'skipped': 'Skipped',
  'applied': 'Applied',
  'allotted': 'Allotted 🎉',
  'not_allotted': 'Not allotted',
};

/// I'll apply · Skip; then what was decided, and the next step (Applied ✓, Got it, Not this time).
class _DecisionBar extends ConsumerStatefulWidget {
  const _DecisionBar({required this.i, this.big = false});
  final J i;
  final bool big;
  @override
  ConsumerState<_DecisionBar> createState() => _DecisionBarState();
}

class _DecisionBarState extends ConsumerState<_DecisionBar> {
  bool _busy = false;

  Future<void> _go(String? d) async {
    final toaster = Toaster.of(context);
    final id = widget.i['id'] as String;
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).put<dynamic>('/ipo/issues/$id/decision', {'decision': d});
      unawaited(HapticFeedback.lightImpact());
      if (d == 'applying') {
        toaster.show(
          'Added to Today',
          body:
              'Apply for ${widget.i['name']} by ${_day(widget.i['closeDate'] as String?)}. You’ll be reminded that morning.',
          tone: ToastTone.success,
        );
      }
      ref.invalidate(ipoIssuesProvider);
      ref.invalidate(ipoIssueProvider(id));
    } catch (e) {
      toaster.show('That didn’t work', body: messageFor(e), tone: ToastTone.danger);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final i = widget.i;
    final d = i['decision'] as String?;
    final live = i['status'] == 'open' || i['status'] == 'upcoming';
    if (d == null) {
      if (!live) return const SizedBox.shrink();
      return Row(
        children: [
          if (widget.big)
            Expanded(
              child: Text('Will you apply?', style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600)),
            ),
          OrvButton(
            key: Key('ipo-apply-${i['id']}'),
            label: 'I’ll apply',
            small: true,
            icon: LucideIcons.hand,
            variant: ButtonVariant.primary,
            loading: _busy,
            onPressed: () => _go('applying'),
          ),
          const SizedBox(width: 6),
          OrvButton(
            label: 'Skip',
            small: true,
            variant: ButtonVariant.ghost,
            onPressed: _busy ? null : () => _go('skipped'),
          ),
        ],
      );
    }
    final quiet = d == 'skipped' || d == 'not_allotted';
    final next = d == 'applying'
        ? [('applied', 'Applied ✓')]
        : d == 'applied' && (i['status'] == 'closed' || i['status'] == 'listed')
        ? [('allotted', 'Got it 🎉'), ('not_allotted', 'Not this time')]
        : <(String, String)>[];
    return Wrap(
      spacing: 6,
      runSpacing: 6,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
          decoration: BoxDecoration(
            color: (quiet ? l.c.text2 : l.accent).withValues(alpha: 0.13),
            borderRadius: BorderRadius.circular(OrvTokens.radiusLg),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                d == 'applying' ? LucideIcons.calendarCheck : (quiet ? LucideIcons.circleX : LucideIcons.circleCheck),
                size: 14,
                color: quiet ? l.c.text2 : l.accent,
              ),
              const SizedBox(width: 5),
              Text(
                '${_decisionLabel[d] ?? d}${d == 'applying' && i['closeDate'] != null ? ' · by ${_day(i['closeDate'] as String?)}' : ''}'
                '${(i['hold'] as J?)?['state'] == 'blocked' ? ' · ${_m((i['hold'] as J)['amountMinor'] as num)} blocked' : ''}',
                style: OrvText.body(l)
                    .copyWith(fontSize: 12, fontWeight: FontWeight.w700, color: quiet ? l.c.text2 : l.accent),
              ),
            ],
          ),
        ),
        for (final (v, label) in next)
          OrvButton(
            label: label,
            small: true,
            variant: v == 'not_allotted' ? ButtonVariant.ghost : ButtonVariant.primary,
            loading: _busy,
            onPressed: () => _go(v),
          ),
        if (widget.big) TextButton(onPressed: _busy ? null : () => _go(null), child: const Text('Undo')),
      ],
    );
  }
}

class IpoShow extends Notifier<String?> {
  @override
  String? build() => null;
  void set(String? v) => state = v;
}

/// mainboard | sme | all; null until the server says what this person chose last (spec 0016 A1)
final ipoShowProvider = NotifierProvider<IpoShow, String?>(IpoShow.new);

class _DeskBody extends ConsumerWidget {
  const _DeskBody();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final when = ref.watch(ipoWhenProvider);
    final data = ref.watch(ipoIssuesProvider);
    final issues = [for (final x in (data.value?['issues'] as List? ?? const [])) x as J];
    final feed = data.value?['feed'] as J?;
    final show = ref.watch(ipoShowProvider) ?? data.value?['show'] as String? ?? 'mainboard';
    final today = _today();
    final last = issues.where((i) => i['status'] == 'open' && i['closeDate'] == today).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Segment<String>(
          value: when,
          dense: true,
          options: const [
            ('current', 'Open & soon', null, null),
            ('closed', 'Awaiting', null, null),
            ('listed', 'Listed', null, null),
          ],
          onChanged: (v) => ref.read(ipoWhenProvider.notifier).set(v),
        ),
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(
              child: Segment<String>(
                value: show,
                dense: true,
                options: const [
                  ('mainboard', 'Mainboard', null, null),
                  ('sme', 'SME', null, null),
                  ('all', 'All', null, null),
                ],
                onChanged: (v) async {
                  ref.read(ipoShowProvider.notifier).set(v);
                  // remembered on every device: SME on or off
                  final api = ref.read(apiProvider);
                  final s = await api.get<J>('/ipo/settings');
                  if ((s['showSme'] == true) != (v != 'mainboard')) {
                    await api.put<dynamic>('/ipo/settings', {...s, 'showSme': v != 'mainboard'});
                  }
                },
              ),
            ),
          ],
        ),
        if (last.isNotEmpty)
          Container(
            margin: const EdgeInsets.only(top: 10),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
            decoration: BoxDecoration(
              color: l.c.danger.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
            ),
            child: Row(
              children: [
                Container(
                  width: 7,
                  height: 7,
                  decoration: BoxDecoration(color: l.c.danger, shape: BoxShape.circle),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Last day: ${last.map((i) => i['name']).join(', ')} — bids close at 5 pm.',
                    style: OrvText.body(l).copyWith(fontSize: 13, fontWeight: FontWeight.w600),
                  ),
                ),
              ],
            ),
          ),
        if (feed != null && feed['ready'] != true)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text(
              'No market feed connected yet — figures are typed in by hand (web: Add by hand).',
              style: OrvText.muted(l).copyWith(fontSize: 12.5),
            ),
          ),
        if (data.isLoading && issues.isEmpty)
          const Padding(padding: EdgeInsets.only(top: 12), child: LinearProgressIndicator(minHeight: 2)),
        if (!data.isLoading && issues.isEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 16),
            child: Text('Nothing here right now.', style: OrvText.muted(l)),
          ),
        for (final i in issues) _IssueCard(i: i),
        if (feed?['credit'] != null)
          Padding(
            padding: const EdgeInsets.only(top: 12),
            child: GestureDetector(
              onTap: () => ref.read(urlOpenerProvider)(Uri.parse(feed['credit'] as String)),
              child: Text(
                'Data: ${feed!['name']} · GMP is unofficial · not investment advice',
                style: OrvText.muted(l).copyWith(fontSize: 11.5, decoration: TextDecoration.underline),
              ),
            ),
          ),
      ],
    );
  }
}

/// One IPO as a card: the four numbers that decide it, when, how hot, and what you'll do.
class _IssueCard extends ConsumerWidget {
  const _IssueCard({required this.i});
  final J i;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final sub = i['subscription'] as J?;
    final gmp = i['gmp'] as num?;
    final lot =
        (i['minInvestment'] as num?) ??
        (i['priceMax'] != null && i['lotSize'] != null ? (i['priceMax'] as num) * (i['lotSize'] as num) : null);
    final gain = i['gainPerLot'] as num?;
    final size = i['issueSizeCr'] as num?;
    final status = i['status'] as String;
    return Padding(
      padding: const EdgeInsets.only(top: 10),
      child: Semantics(
        button: true,
        label: 'Open ${i['name']}',
        child: GestureDetector(
          onTap: () => context.push('/ipo/${i['id']}'),
          child: Glass(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    IpoLogo(i: i, size: 42),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            i['name'] as String,
                            style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700, fontSize: 15.5),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          Text(
                            [
                              i['type'] == 'sme' ? 'SME' : 'Mainboard',
                              if (i['priceMax'] != null)
                                '₹${i['priceMin'] != null && i['priceMin'] != i['priceMax'] ? '${i['priceMin']}–' : ''}${i['priceMax']}',
                            ].join(' · '),
                            style: OrvText.muted(l)
                                .copyWith(fontSize: 12, color: i['type'] == 'sme' ? l.c.warning : null),
                          ),
                        ],
                      ),
                    ),
                    if (i['starred'] == true)
                      Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: Icon(LucideIcons.star, size: 15, color: l.c.warning),
                      ),
                    _MomentPill(i: i),
                  ],
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: _Tile(
                        k: 'Issue size',
                        v: _crore(size),
                        sub: size == null ? null : (size >= 5000 ? 'Large' : (size >= 1000 ? 'Mid-size' : 'Small')),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: _Tile(
                        k: 'GMP',
                        v: gmp == null ? '—' : '${gmp > 0 ? '+' : (gmp < 0 ? '−' : '')}₹${gmp.abs()}',
                        sub: gmp == null ? 'not reported' : '${(i['gmpPct'] as num?)?.toStringAsFixed(1)}%',
                        tone: gmp == null ? null : (gmp > 0 ? l.c.success : (gmp < 0 ? l.c.danger : null)),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Row(
                  children: [
                    Expanded(
                      child: _Tile(
                        k: '1 lot',
                        v: _rs(lot),
                        sub: i['lotSize'] == null ? null : '${i['lotSize']} shares',
                      ),
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: _Tile(
                        k: status == 'listed' ? 'Listed' : 'Dates',
                        v: status == 'listed'
                            ? _day(i['listingDate'] as String?)
                            : i['openDate'] == null
                            ? 'Soon'
                            : '${_day(i['openDate'] as String?)}–${i['closeDate'] == null ? '' : int.parse((i['closeDate'] as String).substring(8))}',
                        sub: status == 'listed'
                            ? _rs(i['listingPrice'] as num?)
                            : (i['listingDate'] == null ? null : 'lists ${_day(i['listingDate'] as String?)}'),
                      ),
                    ),
                  ],
                ),
                if (sub != null && status != 'upcoming' && (sub['retail'] != null || sub['total'] != null)) ...[
                  const SizedBox(height: 8),
                  _DemandBar(label: 'Retail', x: sub['retail'] as num?, strong: true),
                  _DemandBar(label: 'Total', x: sub['total'] as num?),
                ],
                const SizedBox(height: 8),
                Row(
                  children: [
                    if (gain != null && status != 'listed') ...[
                      Icon(
                        gain >= 0 ? LucideIcons.trendingUp : LucideIcons.trendingDown,
                        size: 15,
                        color: gain >= 0 ? l.c.success : l.c.danger,
                      ),
                      const SizedBox(width: 4),
                      Text(
                        '${_signed(gain)} a lot',
                        style: OrvText.body(l).copyWith(
                          fontSize: 13,
                          fontWeight: FontWeight.w700,
                          color: gain >= 0 ? l.c.success : l.c.danger,
                        ),
                      ),
                      const SizedBox(width: 10),
                    ],
                    Expanded(
                      child: Text(
                        i['verdict'] as String? ?? '',
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: OrvText.muted(l).copyWith(fontSize: 12.5),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                _DecisionBar(i: i),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ one IPO

class _Sparkline extends CustomPainter {
  _Sparkline(this.points, this.color);
  final List<double> points;
  final Color color;
  @override
  void paint(Canvas canvas, Size size) {
    if (points.length < 2) return;
    final lo = points.reduce(math.min);
    final hi = points.reduce(math.max);
    Offset at(int n) => Offset(
      n / (points.length - 1) * size.width,
      size.height - ((points[n] - lo) / (hi - lo == 0 ? 1 : hi - lo)) * (size.height - 10) - 5,
    );
    final line = Path()..moveTo(at(0).dx, at(0).dy);
    for (var n = 1; n < points.length; n++) {
      line.lineTo(at(n).dx, at(n).dy);
    }
    final area = Path.from(line)
      ..lineTo(size.width, size.height)
      ..lineTo(0, size.height)
      ..close();
    canvas.drawPath(area, Paint()..color = color.withValues(alpha: 0.10));
    canvas.drawPath(
      line,
      Paint()
        ..color = color
        ..strokeWidth = 2.2
        ..style = PaintingStyle.stroke
        ..strokeJoin = StrokeJoin.round
        ..strokeCap = StrokeCap.round,
    );
    canvas.drawCircle(at(points.length - 1), 4, Paint()..color = color);
  }

  @override
  bool shouldRepaint(_Sparkline o) => o.points != points || o.color != color;
}

class IpoDetailScreen extends ConsumerWidget {
  const IpoDetailScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final d = ref.watch(ipoIssueProvider(id)).value;
    return OrvModule(
      module: 'ipo',
      child: Builder(
        builder: (context) {
          final l = context.orv;
          if (d == null) return const Scaffold(body: Center(child: CircularProgressIndicator()));
          final gmp = d['gmp'] as num?;
          final up = (gmp ?? 0) >= 0;
          final lot =
              (d['minInvestment'] as num?) ??
              (d['priceMax'] != null && d['lotSize'] != null ? (d['priceMax'] as num) * (d['lotSize'] as num) : null);
          final gain = d['gainPerLot'] as num?;
          final x = d['details'] as J?;
          return Scaffold(
            body: SafeArea(
              child: RefreshIndicator(
                color: l.accent,
                onRefresh: () async => ref.invalidate(ipoIssueProvider(id)),
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(16, 4, 16, 40),
                  children: [
                    Row(
                      children: [
                        IconButton(
                          tooltip: 'Back',
                          icon: Icon(LucideIcons.arrowLeft, color: l.c.text),
                          onPressed: () => context.canPop() ? context.pop() : context.go('/ipo'),
                        ),
                        const Spacer(),
                        IconButton(
                          tooltip: d['starred'] == true ? 'Unstar' : 'Star',
                          icon: Icon(LucideIcons.star, color: d['starred'] == true ? l.c.warning : l.c.text2),
                          onPressed: () async {
                            await ref.read(apiProvider).put<dynamic>('/ipo/issues/$id/star', {
                              'on': d['starred'] != true,
                            });
                            ref.invalidate(ipoIssueProvider(id));
                            ref.invalidate(ipoIssuesProvider);
                          },
                        ),
                        IconButton(
                          tooltip: 'Type figures',
                          icon: Icon(LucideIcons.pencilLine, color: l.c.text2),
                          onPressed: () => showGlassSheet<void>(context, (_) => _FiguresSheet(d: d)),
                        ),
                      ],
                    ),
                    // the hero
                    Container(
                      padding: const EdgeInsets.all(16),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(OrvTokens.radiusLg),
                        color: l.accentTint,
                        border: Border.all(color: l.c.line),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              IpoLogo(i: d, size: 56),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    _MomentPill(i: d),
                                    const SizedBox(height: 6),
                                    Text(d['name'] as String, style: OrvText.title2(l)),
                                    Text(
                                      [
                                        d['type'] == 'sme' ? 'SME' : 'Mainboard',
                                        ?d['listingOn'] as String?,
                                      ].join(' · '),
                                      style: OrvText.muted(l).copyWith(fontSize: 12.5),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          Text(
                            d['priceMax'] == null
                                ? 'Price soon'
                                : '₹${d['priceMin'] != null && d['priceMin'] != d['priceMax'] ? '${d['priceMin']}–' : ''}${d['priceMax']} a share'
                                      '${d['lotSize'] != null ? ' · ${d['lotSize']} a lot' : ''}',
                            style: OrvText.body(l).copyWith(fontSize: 14),
                          ),
                          const SizedBox(height: 12),
                          Row(
                            children: [
                              Expanded(
                                child: _Tile(k: 'Issue size', v: _crore(d['issueSizeCr'] as num?)),
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: _Tile(
                                  k: '1 lot',
                                  v: _rs(lot),
                                  sub: d['lotSize'] == null ? null : '${d['lotSize']} shares',
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 6),
                          Row(
                            children: [
                              Expanded(
                                child: _Tile(
                                  k: 'GMP',
                                  v: gmp == null ? '—' : '${up ? '+' : '−'}₹${gmp.abs()}',
                                  sub: gmp == null ? 'not reported' : '${(d['gmpPct'] as num?)?.toStringAsFixed(1)}%',
                                  tone: gmp == null ? null : (up ? l.c.success : l.c.danger),
                                ),
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: _Tile(
                                  k: 'A lot may make',
                                  v: _signed(gain),
                                  sub: 'at today’s GMP',
                                  tone: gain == null ? null : (gain >= 0 ? l.c.success : l.c.danger),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                    // your plan
                    Glass(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Icon(LucideIcons.sparkles, size: 17, color: l.accent),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  d['verdict'] as String? ?? '',
                                  style: OrvText.body(l).copyWith(fontSize: 14),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          _DecisionBar(i: d, big: true),
                          if (holdWords(d['hold'] as J?) != null)
                            Padding(
                              padding: const EdgeInsets.only(top: 6),
                              child: Text(
                                '${holdWords(d['hold'] as J?)}'
                                '${(d['hold'] as J)['source'] == 'sms' ? ' Read from your bank’s SMS.' : ''}',
                                style: OrvText.muted(l).copyWith(fontSize: 12),
                              ),
                            ),
                          if (d['decision'] == 'applying')
                            Padding(
                              padding: const EdgeInsets.only(top: 6),
                              child: Text(
                                'A task in Today is due on the last day, with a reminder that morning. Bids close at 5 pm; approve the UPI mandate the same day.',
                                style: OrvText.muted(l).copyWith(fontSize: 12),
                              ),
                            ),
                        ],
                      ),
                    ),
                    if (d['worth'] != null) ...[const SizedBox(height: 12), WorthCard(w: d['worth'] as J)],
                    if (d['estimate'] != null) ...[const SizedBox(height: 12), EstimateCard(e: d['estimate'] as J)],
                    const SizedBox(height: 12),
                    ResearchCard(d: d, onDone: () => ref.invalidate(ipoIssueProvider(id))),
                    const SizedBox(height: 12),
                    _GmpCard(d: d),
                    const SizedBox(height: 12),
                    _DemandCard(d: d),
                    const SizedBox(height: 12),
                    _Timeline(d: d),
                    const SizedBox(height: 12),
                    _Facts(d: d, lot: lot),
                    const SizedBox(height: 12),
                    _Odds(d: d),
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        if (d['roundId'] != null)
                          OrvButton(
                            label: 'Open your round',
                            variant: ButtonVariant.primary,
                            icon: LucideIcons.users,
                            onPressed: () => context.push('/ipo/pool/rounds/${d['roundId']}'),
                          )
                        else if (d['status'] == 'open' || d['status'] == 'upcoming')
                          OrvButton(
                            label: 'Plan with my partners',
                            icon: LucideIcons.users,
                            onPressed: () => showGlassSheet<void>(
                              context,
                              (_) => StartRoundSheet(issueId: id, issueName: d['name'] as String),
                            ),
                          ),
                      ],
                    ),
                    if (x != null) _Company(x: x),
                    const SizedBox(height: 12),
                    GestureDetector(
                      onTap: d['sourceUrl'] == null
                          ? null
                          : () => ref.read(urlOpenerProvider)(Uri.parse(d['sourceUrl'] as String)),
                      child: Text(
                        d['sourceUrl'] == null
                            ? 'Typed in by hand · GMP is unofficial · not investment advice'
                            : 'Data: ${d['source']} · GMP is unofficial · not investment advice',
                        style: OrvText.muted(l).copyWith(
                          fontSize: 11.5,
                          decoration: d['sourceUrl'] == null ? null : TextDecoration.underline,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

Widget _fact(OrvLook l, String k, String v) => Column(
  crossAxisAlignment: CrossAxisAlignment.start,
  children: [
    Text(k.toUpperCase(), style: OrvText.label(l).copyWith(fontSize: 10, color: l.c.text2)),
    const SizedBox(height: 2),
    Text(v, style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600, fontSize: 14)),
  ],
);

class _GmpCard extends StatelessWidget {
  const _GmpCard({required this.d});
  final J d;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final gmp = d['gmp'] as num?;
    final up = (gmp ?? 0) >= 0;
    final pts = [
      for (final h in (d['history'] as List? ?? const []))
        if ((h as J)['gmp'] != null) (h['gmp'] as num).toDouble(),
    ];
    final updated = d['gmpUpdatedAt'] as String?;
    return Glass(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(child: Text('GREY-MARKET PREMIUM', style: OrvText.label(l))),
              OrvBadge('unofficial', tone: l.c.warning),
            ],
          ),
          const SizedBox(height: 4),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                gmp == null ? '—' : '${up ? '+' : '−'}₹${gmp.abs()}',
                style: OrvText.title(l).copyWith(color: gmp == null ? null : (up ? l.c.success : l.c.danger)),
              ),
              const SizedBox(width: 10),
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Text(
                  '${(d['gmpPct'] as num?)?.toStringAsFixed(1) ?? '—'}% · est. ${_rs(d['estListingPrice'] as num?)}',
                  style: OrvText.muted(l).copyWith(fontSize: 13),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (pts.length > 1)
            SizedBox(height: 64, child: CustomPaint(painter: _Sparkline(pts, l.accent)))
          else
            Text('The trend shows after a few refreshes.', style: OrvText.muted(l).copyWith(fontSize: 12)),
          if (d['gmpSources'] != null) ...[const SizedBox(height: 6), GmpSources(g: d['gmpSources'] as J)],
          const SizedBox(height: 6),
          Text(
            [
              if (updated != null)
                'Updated ${_day(updated.substring(0, 10))} ${updated.substring(11, 16)} UTC'
              else
                'Not reported yet',
              if ((d['manual'] as List? ?? const []).contains('gmp')) 'typed in',
              if (d['sauda'] != null) 'sauda ₹${_group((d['sauda'] as num).round())}',
            ].join(' · '),
            style: OrvText.muted(l).copyWith(fontSize: 11.5),
          ),
        ],
      ),
    );
  }
}

class _DemandCard extends StatelessWidget {
  const _DemandCard({required this.d});
  final J d;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final s = d['subscription'] as J?;
    return Glass(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('HOW HOT IS IT', style: OrvText.label(l)),
          const SizedBox(height: 8),
          if (s == null)
            Text('No figures yet — they come once bidding starts.', style: OrvText.muted(l))
          else ...[
            _DemandBar(label: 'Retail', x: s['retail'] as num?, strong: true),
            _DemandBar(label: 'Small HNI', x: s['snii'] as num?),
            _DemandBar(label: 'Big HNI', x: s['bnii'] as num?),
            if (s['snii'] == null) _DemandBar(label: 'NII', x: s['nii'] as num?),
            _DemandBar(label: 'QIB', x: s['qib'] as num?),
            _DemandBar(label: 'Employee', x: s['employee'] as num?),
            _DemandBar(label: 'Total', x: s['total'] as num?, strong: true),
          ],
        ],
      ),
    );
  }
}

/// Open → close → allotment → refund → demat → listing, with today marked.
class _Timeline extends StatelessWidget {
  const _Timeline({required this.d});
  final J d;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final steps = [
      ('Opens', d['openDate'] as String?),
      ('Closes', d['closeDate'] as String?),
      ('Allotment', d['allotmentDate'] as String?),
      ('Refunds', d['refundDate'] as String?),
      ('In demat', (d['details'] as J?)?['creditToDematDate'] as String?),
      ('Listing', d['listingDate'] as String?),
    ].where((s) => s.$2 != null).toList();
    if (steps.isEmpty) return const SizedBox.shrink();
    final today = _today();
    final next = steps.indexWhere((s) => s.$2!.compareTo(today) >= 0);
    return Glass(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('WHEN', style: OrvText.label(l)),
          const SizedBox(height: 10),
          for (final (n, (k, v)) in steps.indexed)
            IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SizedBox(
                    width: 22,
                    child: Column(
                      children: [
                        Container(
                          width: 18,
                          height: 18,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: v!.compareTo(today) < 0 ? l.accent : Colors.transparent,
                            border: Border.all(
                              color: v.compareTo(today) < 0 || n == next ? l.accent : l.c.line,
                              width: 2,
                            ),
                          ),
                          child: v.compareTo(today) < 0
                              ? Icon(LucideIcons.check, size: 11, color: l.c.onAccent)
                              : (n == next
                                    ? Center(
                                        child: Container(
                                          width: 6,
                                          height: 6,
                                          decoration: BoxDecoration(color: l.accent, shape: BoxShape.circle),
                                        ),
                                      )
                                    : null),
                        ),
                        if (n < steps.length - 1)
                          Expanded(child: Container(width: 2, color: v.compareTo(today) < 0 ? l.accent : l.c.line)),
                      ],
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              k,
                              style: OrvText.body(l).copyWith(
                                fontSize: 14,
                                fontWeight: n == next ? FontWeight.w700 : FontWeight.w500,
                                color: n == next ? l.accent : null,
                              ),
                            ),
                          ),
                          Text(
                            '${_weekday(v)}, ${_day(v)}',
                            style: OrvText.muted(l).copyWith(fontSize: 13, color: n == next ? l.accent : null),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _Facts extends StatelessWidget {
  const _Facts({required this.d, required this.lot});
  final J d;
  final num? lot;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final cells = [
      (
        'Price band',
        d['priceMax'] == null
            ? '—'
            : '₹${d['priceMin'] != null && d['priceMin'] != d['priceMax'] ? '${d['priceMin']}–' : ''}${d['priceMax']}',
      ),
      ('Min. investment', _rs(lot)),
      ('Face value', d['faceValue'] == null ? '—' : '₹${d['faceValue']}'),
      ('Est. listing', _rs(d['estListingPrice'] as num?)),
      ('Listing at', d['listingOn'] as String? ?? '—'),
      ('Sale', d['saleType'] as String? ?? '—'),
      if (d['status'] == 'listed')
        (
          'Listed at',
          '${_rs(d['listingPrice'] as num?)} (${(d['listingGainPct'] as num?)?.toStringAsFixed(1) ?? '—'}%)',
        ),
      if (d['cmp'] != null) ('Price now', _rs(d['cmp'] as num?)),
    ];
    return Glass(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('KEY FACTS', style: OrvText.label(l)),
          const SizedBox(height: 8),
          Wrap(
            runSpacing: 12,
            children: [
              for (final (k, v) in cells)
                FractionallySizedBox(
                  widthFactor: 0.5,
                  child: Padding(padding: const EdgeInsets.only(right: 8), child: _fact(l, k, v)),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _Odds extends StatelessWidget {
  const _Odds({required this.d});
  final J d;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final pool = d['pool'] as J?;
    return Glass(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('YOUR ODDS', style: OrvText.label(l)),
          const SizedBox(height: 6),
          Row(
            children: [
              for (final o in (d['odds'] as List).cast<J>())
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        o['category'] == 'retail' ? 'Retail' : 'Small HNI',
                        style: OrvText.muted(l).copyWith(fontSize: 12),
                      ),
                      Text(_chance(o['chance'] as num?), style: OrvText.title2(l)),
                      Text(
                        '${o['minLots']} lot${o['minLots'] == 1 ? '' : 's'} · ${_rs(o['minAmount'] as num)}',
                        style: OrvText.muted(l).copyWith(fontSize: 12),
                      ),
                      Text(
                        o['basis'] == 'exact'
                            ? 'from applications'
                            : (o['basis'] == 'estimate' ? 'estimate' : 'once bidding starts'),
                        style: OrvText.muted(l).copyWith(fontSize: 11.5),
                      ),
                    ],
                  ),
                ),
            ],
          ),
          if (pool != null) ...[
            Divider(height: 22, color: l.c.line),
            Text(
              'With your ${pool['accounts']} accounts',
              style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 6),
            Row(
              children: [
                Expanded(
                  child: _fact(
                    l,
                    'Expected',
                    pool['expectedAllotments'] == null ? '—' : (pool['expectedAllotments'] as num).toStringAsFixed(2),
                  ),
                ),
                Expanded(child: _fact(l, 'At least one', _chance(pool['chanceAtLeastOne'] as num?))),
                Expanded(child: _fact(l, 'Card cost', _rs(pool['cardCost'] as num?))),
                Expanded(child: _fact(l, 'Expected gain', _signed(pool['expectedGain'] as num?))),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

/// What the company is, when the plan gives it (paid plans); else a line saying so.
class _Company extends ConsumerWidget {
  const _Company({required this.x});
  final J x;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    List<String> list(String k) => [for (final v in (x[k] as List? ?? const [])) '$v'];
    final about = x['about'] as String?;
    final strengths = list('strengths');
    final risks = list('risks');
    final objects = list('objects');
    final leads = list('leadManagers');
    final reg = x['registrar'] as J?;
    final has = about != null || strengths.isNotEmpty || objects.isNotEmpty || leads.isNotEmpty || reg != null;
    if (!has) {
      if ((x['locked'] as List? ?? const []).isEmpty) return const SizedBox.shrink();
      return Padding(
        padding: const EdgeInsets.only(top: 12),
        child: Row(
          children: [
            Icon(LucideIcons.lock, size: 13, color: l.c.text2),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                'Company details, financials and lead managers need IPO Guru’s Basic plan (₹99 a month).',
                style: OrvText.muted(l).copyWith(fontSize: 12),
              ),
            ),
          ],
        ),
      );
    }
    Widget bullets(String title, List<String> xs) => xs.isEmpty
        ? const SizedBox.shrink()
        : Padding(
            padding: const EdgeInsets.only(top: 10),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title.toUpperCase(), style: OrvText.label(l).copyWith(fontSize: 10.5)),
                for (final t in xs)
                  Padding(
                    padding: const EdgeInsets.only(top: 3),
                    child: Text('•  $t', style: OrvText.body(l).copyWith(fontSize: 13.5)),
                  ),
              ],
            ),
          );
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Glass(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('THE COMPANY', style: OrvText.label(l)),
            if (about != null)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(about, style: OrvText.body(l).copyWith(fontSize: 14, height: 1.45)),
              ),
            bullets('Strengths', strengths),
            bullets('Risks', risks),
            bullets('What the money is for', objects),
            if (leads.isNotEmpty) bullets('Lead managers', [leads.join(', ')]),
            if (reg != null)
              Padding(
                padding: const EdgeInsets.only(top: 10),
                child: GestureDetector(
                  onTap: reg['statusPage'] == null
                      ? null
                      : () => ref.read(urlOpenerProvider)(Uri.parse(reg['statusPage'] as String)),
                  child: Text(
                    'Registrar: ${reg['name']}${reg['statusPage'] != null ? ' — check allotment' : ''}',
                    style: OrvText.body(l).copyWith(fontSize: 13.5, color: reg['statusPage'] != null ? l.accent : null),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _FiguresSheet extends ConsumerStatefulWidget {
  const _FiguresSheet({required this.d});
  final J d;
  @override
  ConsumerState<_FiguresSheet> createState() => _FiguresSheetState();
}

class _FiguresSheetState extends ConsumerState<_FiguresSheet> {
  late final _gmp = TextEditingController(text: widget.d['gmp']?.toString() ?? '');
  late final _retail = TextEditingController(text: (widget.d['subscription'] as J?)?['retail']?.toString() ?? '');
  late final _apps = TextEditingController(
    text: ((widget.d['subscription'] as J?)?['applications'] as J?)?['retail']?.toString() ?? '',
  );

  @override
  void dispose() {
    _gmp.dispose();
    _retail.dispose();
    _apps.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    num? n(TextEditingController c) => c.text.trim().isEmpty ? null : num.tryParse(c.text.trim());
    return StickySheet(
      title: 'Type figures',
      footer: Align(
        alignment: Alignment.centerRight,
        child: OrvButton(
          label: 'Save',
          variant: ButtonVariant.primary,
          onPressed: () async {
            final id = widget.d['id'] as String;
            await ref.read(apiProvider).put<dynamic>('/ipo/issues/$id/figures', {
              if (n(_gmp) != null) 'gmp': n(_gmp),
              'subscription': {
                if (n(_retail) != null) 'retail': n(_retail),
                if (n(_apps) != null) 'retailApplications': n(_apps)!.toInt(),
              },
            });
            ref.invalidate(ipoIssueProvider(id));
            ref.invalidate(ipoIssuesProvider);
            if (context.mounted) Navigator.of(context).pop();
          },
        ),
      ),
      children: [
        OrvField(label: 'GMP (₹)', controller: _gmp, keyboardType: TextInputType.number),
        const SizedBox(height: 8),
        OrvField(label: 'Retail (×)', controller: _retail, keyboardType: TextInputType.number),
        const SizedBox(height: 8),
        OrvField(
          label: 'Retail applications',
          controller: _apps,
          keyboardType: TextInputType.number,
          hint: 'Makes the odds exact',
        ),
      ],
    );
  }
}

// ------------------------------------------------------------------ the desk & notifications settings (spec 0016 A6)

const _events = {
  'announced': ('A new IPO is announced', 'With its size, price, a lot and the GMP.'),
  'opens': ('It opens today', 'The morning bidding starts.'),
  'closes': ('Last day to apply', 'In the morning, with retail demand so far.'),
  'gmp': ('GMP moves a lot', 'Up or down by more than your threshold.'),
  'subscription': ('Retail demand milestones', 'When retail crosses 1×, 10× and 50×.'),
  'allotment': ('Allotment day', 'The day results come out.'),
  'listing': ('Listing day', 'With the gain at the open.'),
};

class IpoSettingsSheet extends ConsumerStatefulWidget {
  const IpoSettingsSheet({super.key});
  @override
  ConsumerState<IpoSettingsSheet> createState() => _IpoSettingsSheetState();
}

class _IpoSettingsSheetState extends ConsumerState<IpoSettingsSheet> {
  J? _s;

  @override
  void initState() {
    super.initState();
    ref.read(apiProvider).get<J>('/ipo/settings').then((s) => mounted ? setState(() => _s = s) : null);
  }

  Widget _label(OrvLook l, String t) => Padding(
    padding: const EdgeInsets.fromLTRB(4, 16, 4, 6),
    child: Text(t.toUpperCase(), style: OrvText.label(l)),
  );

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final s = _s;
    if (s == null) return const SizedBox(height: 160, child: Center(child: CircularProgressIndicator()));
    final types = (s['types'] as List).cast<String>();
    final events = (s['events'] as List).cast<String>();
    void event(String e, bool on) => setState(() {
      final next = {...events};
      on ? next.add(e) : next.remove(e);
      s['events'] = next.toList();
    });
    void type(String t, bool on) => setState(() {
      final next = {...types};
      on ? next.add(t) : next.remove(t);
      if (next.isNotEmpty) s['types'] = next.toList();
    });
    return StickySheet(
      title: 'IPO desk & notifications',
      footer: OrvButton(
        label: 'Save',
        variant: ButtonVariant.primary,
        expand: true,
        onPressed: () async {
          final toaster = Toaster.of(context);
          await ref.read(apiProvider).put<dynamic>('/ipo/settings', s);
          ref.read(ipoShowProvider.notifier).set(null);
          ref.invalidate(ipoIssuesProvider);
          if (context.mounted) Navigator.of(context).pop();
          toaster.show('Saved', tone: ToastTone.success);
        },
      ),
      children: [
        _label(l, 'On the desk'),
        SheetCard(
          children: [
            OrvSwitchRow(
              label: 'Show SME IPOs too',
              value: s['showSme'] == true,
              onChanged: (v) => setState(() => s['showSme'] = v),
            ),
          ],
        ),
        _label(l, 'Will you apply?'),
        SheetCard(
          children: [
            OrvSwitchRow(
              label: 'Ask me and follow up',
              value: events.contains('decide'),
              onChanged: (v) => event('decide', v),
            ),
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Text(
                'I’ll apply makes a task; then “applied?” on the last day, “allotted?” that evening, and the listing.',
                style: OrvText.muted(l).copyWith(fontSize: 12),
              ),
            ),
            const SheetRule(),
            const SizedBox(height: 10),
            Text('Apply by, on the last day', style: OrvText.body(l).copyWith(fontSize: 14)),
            const SizedBox(height: 8),
            Segment<String>(
              value: s['applyBy'] as String? ?? '14:00',
              dense: true,
              options: const [
                ('11:00', '11 am', null, null),
                ('13:00', '1 pm', null, null),
                ('14:00', '2 pm', null, null),
                ('15:30', '3:30', null, null),
              ],
              onChanged: (v) => setState(() => s['applyBy'] = v),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Text(
                'Bids close at 5 pm, and UPI mandates can be slow late in the day.',
                style: OrvText.muted(l).copyWith(fontSize: 12),
              ),
            ),
          ],
        ),
        _label(l, 'Which IPOs ping you'),
        SheetCard(
          children: [
            const SizedBox(height: 10),
            Text('Issue size', style: OrvText.body(l).copyWith(fontSize: 14)),
            const SizedBox(height: 8),
            Segment<int>(
              value: (s['minIssueSizeCr'] as num).toInt(),
              dense: true,
              options: const [
                (0, 'Any', null, null),
                (500, '500+', null, null),
                (1000, '1k+', null, null),
                (2500, '2.5k+', null, null),
                (5000, '5k+', null, null),
              ],
              onChanged: (v) => setState(() => s['minIssueSizeCr'] = v),
            ),
            const SizedBox(height: 12),
            Text('GMP of at least', style: OrvText.body(l).copyWith(fontSize: 14)),
            const SizedBox(height: 8),
            Segment<int>(
              value: (s['minGmpPct'] as num?)?.toInt() ?? -1,
              dense: true,
              options: const [
                (-1, 'Any', null, null),
                (5, '5%', null, null),
                (10, '10%', null, null),
                (20, '20%', null, null),
                (30, '30%', null, null),
              ],
              onChanged: (v) => setState(() => s['minGmpPct'] = v < 0 ? null : v),
            ),
            const SizedBox(height: 6),
            OrvSwitchRow(
              label: 'Mainboard',
              value: types.contains('mainboard'),
              onChanged: (v) => type('mainboard', v),
            ),
            OrvSwitchRow(label: 'SME', value: types.contains('sme'), onChanged: (v) => type('sme', v)),
            OrvSwitchRow(
              label: 'Only IPOs I starred',
              value: s['onlyStarred'] == true,
              onChanged: (v) => setState(() => s['onlyStarred'] = v),
            ),
          ],
        ),
        _label(l, 'Moments'),
        SheetCard(
          children: [
            for (final (n, e) in _events.entries.indexed) ...[
              if (n > 0) const SheetRule(),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(e.value.$1, style: OrvText.body(l).copyWith(fontSize: 14)),
                          Text(e.value.$2, style: OrvText.muted(l).copyWith(fontSize: 12)),
                        ],
                      ),
                    ),
                    Switch(value: events.contains(e.key), onChanged: (v) => event(e.key, v)),
                  ],
                ),
              ),
            ],
          ],
        ),
        _label(l, 'Keep it calm'),
        SheetCard(
          children: [
            const SizedBox(height: 10),
            Text('A GMP move worth a ping', style: OrvText.body(l).copyWith(fontSize: 14)),
            const SizedBox(height: 8),
            Segment<int>(
              value: (s['gmpMovePct'] as num).toInt(),
              dense: true,
              options: const [
                (3, '3 pts', null, null),
                (5, '5 pts', null, null),
                (10, '10 pts', null, null),
                (20, '20 pts', null, null),
              ],
              onChanged: (v) => setState(() => s['gmpMovePct'] = v),
            ),
            const SizedBox(height: 12),
            Text('At most a day', style: OrvText.body(l).copyWith(fontSize: 14)),
            const SizedBox(height: 8),
            Segment<int>(
              value: (s['maxPerDay'] as num).toInt(),
              dense: true,
              options: const [
                (2, '2', null, null),
                (4, '4', null, null),
                (6, '6', null, null),
                (10, '10', null, null),
                (20, '20', null, null),
              ],
              onChanged: (v) => setState(() => s['maxPerDay'] = v),
            ),
            const SizedBox(height: 12),
          ],
        ),
      ],
    );
  }
}

// ------------------------------------------------------------------ the Pool

class _PoolBody extends ConsumerWidget {
  const _PoolBody();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final s = ref.watch(poolSummaryProvider).value;
    final partners = ref.watch(poolPartnersProvider).value ?? const [];
    final sources = ref.watch(poolSourcesProvider).value ?? const [];
    if (s == null) return const LinearProgressIndicator(minHeight: 2);
    final pos = {for (final p in (s['partners'] as List).cast<J>()) p['partnerId'] as String: p};
    final bal = {for (final b in (s['sources'] as List).cast<J>()) b['sourceId'] as String: b};
    final net = s['netMinor'] as num;
    Widget tile(String k, String v, {Color? tone}) => Expanded(
      child: Glass(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(k.toUpperCase(), style: OrvText.label(l).copyWith(fontSize: 10.5)),
            const SizedBox(height: 2),
            Text(v, style: OrvText.heading(l).copyWith(color: tone)),
          ],
        ),
      ),
    );
    void money({String? partnerId, String? kind, String? sourceId, num? amount, String? roundId}) =>
        showGlassSheet<void>(
          context,
          (_) => MoneySheet(
            partners: partners,
            sources: sources,
            kind: kind ?? 'fund',
            partnerId: partnerId,
            sourceId: sourceId,
            amount: amount,
            roundId: roundId,
          ),
        );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            tile('Net profit', _m(net), tone: net >= 0 ? l.c.success : l.c.danger),
            const SizedBox(width: 8),
            tile('With partners', _m(s['withPartnersMinor'] as num)),
          ],
        ),
        const SizedBox(height: 8),
        Row(
          children: [
            tile('In shares', _m(s['inSharesMinor'] as num)),
            const SizedBox(width: 8),
            tile('You owe', _m(s['owedMinor'] as num), tone: (s['owedMinor'] as num) > 0 ? l.c.danger : null),
          ],
        ),
        const SizedBox(height: 12),
        Glass(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('WHERE THE PROFIT WENT', style: OrvText.label(l)),
              const SizedBox(height: 6),
              for (final (k, v, good) in [
                ('Listing gains', s['gainMinor'] as num, true),
                ('Card & other costs', -(s['costsMinor'] as num), false),
                ('Partners’ shares', -(s['sharesMinor'] as num), false),
                ('Net to you', net, net >= 0),
              ])
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 3),
                  child: Row(
                    children: [
                      Expanded(child: Text(k, style: OrvText.muted(l))),
                      Text(
                        '${v < 0 ? '−' : ''}${_m(v.abs())}',
                        style: OrvText.body(l)
                            .copyWith(fontWeight: FontWeight.w600, color: good ? l.c.success : l.c.danger),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        Glass(
          padding: const EdgeInsets.fromLTRB(14, 10, 6, 6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(child: Text('PARTNERS', style: OrvText.label(l))),
                  TextButton(onPressed: () => money(), child: const Text('Record money')),
                  IconButton(
                    tooltip: 'Add from contacts',
                    icon: Icon(LucideIcons.contact, size: 18, color: l.accent),
                    onPressed: () => showGlassSheet<void>(context, (_) => const ContactsSheet()),
                  ),
                  IconButton(
                    tooltip: 'Add a partner',
                    icon: Icon(LucideIcons.userPlus, size: 18, color: l.accent),
                    onPressed: () => showGlassSheet<void>(context, (_) => const PartnerSheet()),
                  ),
                ],
              ),
              if (partners.isEmpty)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Text('Add the people whose accounts apply.', style: OrvText.muted(l)),
                ),
              for (final p in partners.where((p) => p['suggestQuiet'] == true))
                Container(
                  margin: const EdgeInsets.only(bottom: 6, right: 8),
                  padding: const EdgeInsets.fromLTRB(12, 10, 6, 6),
                  decoration: BoxDecoration(color: l.c.sunken, borderRadius: BorderRadius.circular(OrvTokens.radiusMd)),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        '${p['name']} hasn’t replied to the last ${(p['record'] as J?)?['noReplyRun'] ?? 3} asks. '
                        'Move them to Quiet?',
                        style: OrvText.body(l).copyWith(fontSize: 13.5),
                      ),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.end,
                        children: [
                          for (final (agree, label) in const [(false, 'Not now'), (true, 'Move to Quiet')])
                            TextButton(
                              onPressed: () async {
                                await ref.read(apiProvider).post<dynamic>('/ipo/pool/partners/${p['id']}/quiet', {
                                  'agree': agree,
                                });
                                ref.invalidate(poolPartnersProvider);
                              },
                              child: Text(label),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
              for (final p in partners.where((p) => ref.watch(showArchivedProvider) || p['way'] != 'archived'))
                InkWell(
                  onTap: () => showGlassSheet<void>(context, (_) => PartnerSheet(partner: p)),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Flexible(
                                    child: Text(
                                      p['name'] as String,
                                      style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600),
                                    ),
                                  ),
                                  if (p['way'] != null && p['way'] != 'ask') ...[
                                    const SizedBox(width: 6),
                                    OrvBadge(
                                      {for (final (k, w) in wayWords) k: w}[p['way']] ?? '',
                                      tone: p['way'] == 'ready' ? l.c.success : l.c.text2,
                                    ),
                                  ],
                                ],
                              ),
                              Text(
                                [
                                  switch ((p['share'] as J)['kind']) {
                                    'fixed' => '₹${(p['share'] as J)['value']} per allotment',
                                    'percent' => '${(p['share'] as J)['value']}% of the gain',
                                    _ => 'No share',
                                  },
                                  if (((p['record'] as J?)?['asked'] as num? ?? 0) > 0)
                                    'answered ${(p['record'] as J)['answered']} of ${(p['record'] as J)['asked']}',
                                ].join(' · '),
                                style: OrvText.muted(l).copyWith(fontSize: 12),
                              ),
                            ],
                          ),
                        ),
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Text(
                              _m(pos[p['id']]?['cash'] as num? ?? 0),
                              style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700),
                            ),
                            Text(
                              (pos[p['id']]?['blocked'] as num? ?? 0) > 0
                                  ? '${_m(pos[p['id']]!['blocked'] as num)} blocked'
                                  : 'free',
                              style: OrvText.muted(l).copyWith(fontSize: 12),
                            ),
                          ],
                        ),
                        TextButton(
                          onPressed: () => money(partnerId: p['id'] as String),
                          child: const Text('Send'),
                        ),
                      ],
                    ),
                  ),
                ),
              if (partners.any((p) => p['way'] == 'archived'))
                Align(
                  alignment: Alignment.centerLeft,
                  child: TextButton(
                    onPressed: () => ref.read(showArchivedProvider.notifier).flip(),
                    child: Text(
                      ref.watch(showArchivedProvider)
                          ? 'Hide archived'
                          : 'Show archived (${partners.where((p) => p['way'] == 'archived').length})',
                    ),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        Glass(
          padding: const EdgeInsets.fromLTRB(14, 10, 6, 6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(child: Text('WHERE THE MONEY COMES FROM', style: OrvText.label(l))),
                  IconButton(
                    tooltip: 'Add a source',
                    icon: Icon(LucideIcons.plus, size: 18, color: l.accent),
                    onPressed: () => showGlassSheet<void>(context, (_) => const SourceSheet()),
                  ),
                ],
              ),
              for (final x in sources)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(x['name'] as String, style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600)),
                            Text(
                              '${x['kind'] == 'card' ? 'Card · ${x['feePct']}%' : x['kind']}${x['repay'] == true ? ' · to pay back' : ''}',
                              style: OrvText.muted(l).copyWith(fontSize: 12),
                            ),
                          ],
                        ),
                      ),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          Text('${_m(bal[x['id']]?['given'] as num? ?? 0)} given', style: OrvText.body(l)),
                          if ((bal[x['id']]?['owed'] as num? ?? 0) > 0)
                            Text(
                              'you owe ${_m(bal[x['id']]!['owed'] as num)}',
                              style: OrvText.muted(l).copyWith(fontSize: 12, color: l.c.danger),
                            ),
                        ],
                      ),
                      if ((bal[x['id']]?['owed'] as num? ?? 0) > 0)
                        TextButton(
                          onPressed: () => money(
                            kind: 'repay',
                            sourceId: x['id'] as String,
                            amount: (bal[x['id']]!['owed'] as num) / 100,
                          ),
                          child: const Text('Repay'),
                        ),
                    ],
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        Glass(
          padding: const EdgeInsets.fromLTRB(14, 10, 10, 6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('IPOS YOU APPLIED TO', style: OrvText.label(l)),
              if ((s['rounds'] as List).isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Text('Open an IPO in the Desk and choose “Plan with my partners”.', style: OrvText.muted(l)),
                ),
              for (final r in (s['rounds'] as List).cast<J>())
                InkWell(
                  onTap: () => context.push('/ipo/pool/rounds/${r['id']}'),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                (r['issue'] as J)['name'] as String,
                                style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600),
                              ),
                              Text(
                                '${r['applied']}/${r['accounts']} applied · ${r['allotted']} allotted',
                                style: OrvText.muted(l).copyWith(fontSize: 12),
                              ),
                            ],
                          ),
                        ),
                        Text(
                          (r['netMinor'] as num) == 0 ? '—' : _m(r['netMinor'] as num),
                          style: OrvText.body(l).copyWith(
                            fontWeight: FontWeight.w700,
                            color: (r['netMinor'] as num) >= 0 ? l.c.success : l.c.danger,
                          ),
                        ),
                        Icon(LucideIcons.chevronRight, size: 16, color: l.c.text3),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
      ],
    );
  }
}

/// How a partner works (spec 0035 §9).
const wayWords = [('ready', 'Ready'), ('ask', 'Ask first'), ('quiet', 'Quiet'), ('archived', 'Archived')];
const _wayHint = {
  'ready': 'Just tell them: Plan it puts them at Will apply.',
  'ask': 'Plan it puts them at To ask.',
  'quiet': 'Rarely replies: kept at the bottom, never asked automatically.',
  'archived': 'Hidden from rounds and the list.',
};

/// "Answered 8 of 10 · applied 7 of 9"
String replyRecord(J rec) {
  final asked = (rec['asked'] as num? ?? 0).toInt(), of = (rec['of'] as num? ?? 0).toInt();
  return [
    if (asked > 0) 'Answered ${rec['answered']} of $asked',
    if (of > 0) 'applied ${rec['applied']} of $of',
  ].join(' · ');
}

/// Archived partners are under a filter (spec 0035 §9).
class ShowArchived extends Notifier<bool> {
  @override
  bool build() => false;
  void flip() => state = !state;
}

final showArchivedProvider = NotifierProvider<ShowArchived, bool>(ShowArchived.new);

class PartnerSheet extends ConsumerStatefulWidget {
  const PartnerSheet({super.key, this.partner});
  final J? partner;
  @override
  ConsumerState<PartnerSheet> createState() => _PartnerSheetState();
}

class _PartnerSheetState extends ConsumerState<PartnerSheet> {
  late final _name = TextEditingController(text: widget.partner?['name'] as String? ?? '');
  late final _phone = TextEditingController(text: widget.partner?['phone'] as String? ?? '');
  late final _upi = TextEditingController(text: widget.partner?['upi'] as String? ?? '');
  late final _value = TextEditingController(text: '${(widget.partner?['share'] as J?)?['value'] ?? 25}');
  late String _kind = (widget.partner?['share'] as J?)?['kind'] as String? ?? 'none';
  late String _way =
      widget.partner?['way'] as String? ??
      (widget.partner == null || widget.partner!['active'] == true ? 'ask' : 'archived');

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    _upi.dispose();
    _value.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final p = widget.partner;
    return StickySheet(
      title: p == null ? 'Add a partner' : p['name'] as String,
      footer: Row(
        children: [
          if (p != null && (p['phone'] as String).isNotEmpty)
            TextButton.icon(
              icon: const Icon(LucideIcons.messageCircle, size: 16),
              label: const Text('Send their link'),
              onPressed: () async {
                final r = await ref.read(apiProvider).post<J>('/ipo/pool/partners/${p['id']}/link');
                final digits = (p['phone'] as String).replaceAll(RegExp(r'\D'), '');
                final phone = digits.length == 10 ? '91$digits' : digits;
                await ref.read(urlOpenerProvider)(
                  Uri.parse(
                    'https://wa.me/$phone?text=${Uri.encodeComponent('Hi ${p['name']}, your IPO page: ${r['url']}')}',
                  ),
                );
              },
            ),
          const Spacer(),
          OrvButton(
            label: 'Save',
            variant: ButtonVariant.primary,
            onPressed: () async {
              final body = {
                'name': _name.text.trim(),
                'phone': _phone.text.trim(),
                'upi': _upi.text.trim(),
                'share': {'kind': _kind, 'value': _kind == 'none' ? 0 : num.tryParse(_value.text) ?? 0},
                'way': _way,
                'active': _way != 'archived',
              };
              if (p == null) {
                await ref.read(apiProvider).post<dynamic>('/ipo/pool/partners', body);
              } else {
                await ref.read(apiProvider).put<dynamic>('/ipo/pool/partners/${p['id']}', {...p, ...body});
              }
              ref.invalidate(poolPartnersProvider);
              ref.invalidate(poolSummaryProvider);
              if (context.mounted) Navigator.of(context).pop();
            },
          ),
        ],
      ),
      children: [
        OrvField(label: 'Name', controller: _name, autofocus: p == null),
        const SizedBox(height: 8),
        OrvField(label: 'Phone (WhatsApp)', controller: _phone, keyboardType: TextInputType.phone),
        const SizedBox(height: 8),
        OrvField(label: 'UPI ID', controller: _upi),
        const SizedBox(height: 10),
        Text('THEIR SHARE OF A GAIN', style: OrvText.label(l)),
        const SizedBox(height: 6),
        Wrap(
          spacing: 6,
          children: [
            _chip(context, 'Nothing', _kind == 'none', () => setState(() => _kind = 'none')),
            _chip(context, 'Fixed ₹', _kind == 'fixed', () => setState(() => _kind = 'fixed')),
            _chip(context, '% of the gain', _kind == 'percent', () => setState(() => _kind = 'percent')),
          ],
        ),
        if (_kind != 'none') ...[
          const SizedBox(height: 8),
          OrvField(
            label: _kind == 'fixed' ? '₹ per allotment' : '% of the gain',
            controller: _value,
            keyboardType: TextInputType.number,
          ),
        ],
        const SizedBox(height: 12),
        Text('HOW THEY WORK', style: OrvText.label(l)),
        const SizedBox(height: 6),
        Wrap(
          spacing: 6,
          children: [for (final (k, w) in wayWords) _chip(context, w, _way == k, () => setState(() => _way = k))],
        ),
        const SizedBox(height: 4),
        Text(_wayHint[_way] ?? '', style: OrvText.muted(l).copyWith(fontSize: 12)),
        if (p?['record'] case final J rec when (rec['asked'] as num? ?? 0) > 0 || (rec['of'] as num? ?? 0) > 0) ...[
          const SizedBox(height: 8),
          Text(replyRecord(rec), style: OrvText.muted(l)),
        ],
      ],
    );
  }
}

class SourceSheet extends ConsumerStatefulWidget {
  const SourceSheet({super.key});
  @override
  ConsumerState<SourceSheet> createState() => _SourceSheetState();
}

class _SourceSheetState extends ConsumerState<SourceSheet> {
  final _name = TextEditingController();
  final _fee = TextEditingController(text: '0');
  String _kind = 'family';
  bool _repay = true;

  @override
  void dispose() {
    _name.dispose();
    _fee.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return StickySheet(
      title: 'Add a source',
      footer: Align(
        alignment: Alignment.centerRight,
        child: OrvButton(
          label: 'Save',
          variant: ButtonVariant.primary,
          onPressed: () async {
            await ref.read(apiProvider).post<dynamic>('/ipo/pool/sources', {
              'name': _name.text.trim(),
              'kind': _kind,
              'feePct': num.tryParse(_fee.text) ?? 0,
              'repay': _repay,
            });
            ref.invalidate(poolSourcesProvider);
            ref.invalidate(poolSummaryProvider);
            if (context.mounted) Navigator.of(context).pop();
          },
        ),
      ),
      children: [
        OrvField(label: 'Name (Brother, Dad, HDFC card cash…)', controller: _name, autofocus: true),
        const SizedBox(height: 8),
        Wrap(
          spacing: 6,
          children: [
            for (final (k, label) in const [
              ('self', 'My own'),
              ('family', 'Family'),
              ('card', 'Credit card'),
              ('other', 'Other'),
            ])
              _chip(context, label, _kind == k, () {
                setState(() {
                  _kind = k;
                  _repay = k == 'family';
                  if (k == 'card' && (num.tryParse(_fee.text) ?? 0) == 0) _fee.text = '2.5';
                });
              }),
          ],
        ),
        const SizedBox(height: 8),
        OrvField(label: 'What it costs to use (%)', controller: _fee, keyboardType: TextInputType.number),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text('Has to be paid back', style: OrvText.body(l)),
          value: _repay,
          onChanged: (v) => setState(() => _repay = v),
        ),
      ],
    );
  }
}

class MoneySheet extends ConsumerStatefulWidget {
  const MoneySheet({
    super.key,
    required this.partners,
    required this.sources,
    this.kind = 'fund',
    this.partnerId,
    this.sourceId,
    this.amount,
    this.roundId,
  });
  final List<J> partners;
  final List<J> sources;
  final String kind;
  final String? partnerId;
  final String? sourceId;
  final num? amount;
  final String? roundId;
  @override
  ConsumerState<MoneySheet> createState() => _MoneySheetState();
}

class _MoneySheetState extends ConsumerState<MoneySheet> {
  late String _kind = widget.kind;
  late String? _partner = widget.partnerId;
  late String? _source = widget.sourceId ?? widget.sources.firstOrNull?['id'] as String?;
  late final _amount = TextEditingController(text: widget.amount == null ? '' : '${widget.amount}');
  String _method = 'UPI';

  @override
  void initState() {
    super.initState();
    _amount.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final src = widget.sources.where((s) => s['id'] == _source).firstOrNull;
    final amount = num.tryParse(_amount.text) ?? 0;
    final fee = _kind == 'fund' && src != null ? amount * (src['feePct'] as num) / 100 : 0;
    Widget pick(String label, List<J> items, String? value, void Function(String) set) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label.toUpperCase(), style: OrvText.label(l)),
        const SizedBox(height: 4),
        Wrap(
          spacing: 6,
          runSpacing: 6,
          children: [
            for (final x in items)
              _chip(context, x['name'] as String, value == x['id'], () => setState(() => set(x['id'] as String))),
          ],
        ),
        const SizedBox(height: 8),
      ],
    );
    return StickySheet(
      title: 'Record money',
      footer: Row(
        children: [
          Expanded(
            child: Text(
              fee > 0 ? '${src!['name']} fee: ${_rs(fee)}' : 'ORVYN never moves money.',
              style: OrvText.muted(l).copyWith(fontSize: 12, color: fee > 0 ? l.c.warning : null),
            ),
          ),
          OrvButton(
            label: 'Record',
            variant: ButtonVariant.primary,
            onPressed: amount <= 0
                ? null
                : () async {
                    final toaster = Toaster.of(context);
                    try {
                      await ref.read(apiProvider).post<dynamic>('/ipo/pool/ledger', {
                        'kind': _kind,
                        'amount': amount,
                        'partnerId': _kind == 'fund' || _kind == 'return' ? _partner : null,
                        'sourceId': _kind == 'fund' || _kind == 'repay' || _kind == 'cost' ? _source : null,
                        'roundId': widget.roundId,
                        'method': _method,
                      });
                      ref.invalidate(poolSummaryProvider);
                      if (widget.roundId != null) ref.invalidate(poolRoundProvider(widget.roundId!));
                      if (context.mounted) Navigator.of(context).pop();
                      toaster.show('Recorded', tone: ToastTone.success);
                    } catch (e) {
                      toaster.show('Couldn’t record it', body: messageFor(e), tone: ToastTone.danger);
                    }
                  },
          ),
        ],
      ),
      children: [
        Wrap(
          spacing: 6,
          runSpacing: 6,
          children: [
            for (final (k, label) in const [
              ('fund', 'I sent money'),
              ('return', 'Money came back'),
              ('repay', 'I paid back'),
              ('cost', 'A cost'),
            ])
              _chip(context, label, _kind == k, () => setState(() => _kind = k)),
          ],
        ),
        const SizedBox(height: 10),
        if (_kind == 'fund' || _kind == 'repay' || _kind == 'cost')
          pick(_kind == 'repay' ? 'To' : 'From', widget.sources, _source, (v) => _source = v),
        if (_kind == 'fund' || _kind == 'return')
          pick(_kind == 'fund' ? 'To' : 'From', widget.partners, _partner, (v) => _partner = v),
        OrvField(label: 'Amount (₹)', controller: _amount, keyboardType: TextInputType.number),
        const SizedBox(height: 8),
        Wrap(
          spacing: 6,
          children: [
            for (final x in const ['UPI', 'IMPS', 'Cash'])
              _chip(context, x, _method == x, () => setState(() => _method = x)),
          ],
        ),
      ],
    );
  }
}

class StartRoundSheet extends ConsumerStatefulWidget {
  const StartRoundSheet({super.key, required this.issueId, required this.issueName});
  final String issueId;
  final String issueName;
  @override
  ConsumerState<StartRoundSheet> createState() => _StartRoundSheetState();
}

class _StartRoundSheetState extends ConsumerState<StartRoundSheet> {
  Set<String>? _chosen;
  String _start = 'to_ask';
  bool _byHand = false;

  Future<void> _open(J r) async {
    ref.invalidate(ipoIssueProvider(widget.issueId));
    if (!mounted) return;
    Navigator.of(context).pop();
    await context.push('/ipo/pool/rounds/${r['id']}');
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final partners = (ref.watch(poolPartnersProvider).value ?? const [])
        .where((p) => p['way'] != 'archived' && p['active'] != false)
        .toList();
    _chosen ??= partners.isEmpty
        ? null
        : {
            for (final p in partners)
              if (p['way'] != 'quiet') p['id'] as String,
          };
    int count(String w) => partners
        .where((p) => (p['way'] ?? 'ask') == w && (p['categories'] as List? ?? const ['retail']).contains('retail'))
        .length;
    if (!_byHand) {
      return StickySheet(
        title: 'Plan ${widget.issueName}',
        footer: Align(
          alignment: Alignment.centerRight,
          child: OrvButton(
            key: const Key('plan-it'),
            label: 'Plan it',
            variant: ButtonVariant.primary,
            onPressed: partners.isEmpty
                ? null
                : () async => _open(await ref.read(apiProvider).post<J>('/ipo/pool/plan', {'issueId': widget.issueId})),
          ),
        ),
        children: [
          Text('Plan it fills the round from how each person works.', style: OrvText.muted(l)),
          const SizedBox(height: 10),
          if (partners.isEmpty) Text('Add partners first in My Pool.', style: OrvText.muted(l)),
          if (partners.isNotEmpty) ...[
            Text('${count('ready')} Ready → Will apply', style: OrvText.body(l)),
            Text('${count('ask')} Ask first → To ask', style: OrvText.body(l)),
            Text('${count('quiet')} Quiet left out (add them by hand)', style: OrvText.muted(l)),
          ],
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              onPressed: () => setState(() => _byHand = true),
              child: const Text('Pick by hand instead'),
            ),
          ),
        ],
      );
    }
    return StickySheet(
      title: 'Plan ${widget.issueName}',
      footer: Align(
        alignment: Alignment.centerRight,
        child: OrvButton(
          label: (_chosen ?? const {}).isEmpty ? 'Open it empty' : 'Open the round',
          variant: ButtonVariant.primary,
          onPressed: () async {
            await _open(
              await ref.read(apiProvider).post<J>('/ipo/pool/rounds', {
                'issueId': widget.issueId,
                'status': _start,
                'partnerIds': (_chosen ?? const <String>{}).toList(),
              }),
            );
          },
        ),
      ),
      children: [
        Text(
          'Everyone is on the round’s board. Pick who’s in now — or nobody, and add people as you ask them.',
          style: OrvText.muted(l),
        ),
        const SizedBox(height: 10),
        if (partners.isEmpty) Text('Add partners first in My Pool.', style: OrvText.muted(l)),
        if (partners.isNotEmpty)
          Wrap(
            spacing: 6,
            children: [
              for (final (k, label) in const [('to_ask', 'They start at To ask'), ('planned', 'Already said yes')])
                ChoiceChip(
                  label: Text(label),
                  selected: _start == k,
                  showCheckmark: false,
                  onSelected: (_) => setState(() => _start = k),
                ),
            ],
          ),
        for (final p in partners)
          Row(
            children: [
              Checkbox(
                value: _chosen?.contains(p['id']) ?? false,
                onChanged: (v) =>
                    setState(() => v == true ? _chosen!.add(p['id'] as String) : _chosen!.remove(p['id'])),
              ),
              Expanded(child: Text(p['name'] as String, style: OrvText.body(l))),
            ],
          ),
      ],
    );
  }
}

// ------------------------------------------------------------------ one round (spec 0018: the roster)

const _word = {
  'to_ask': 'To ask',
  'asked': 'Asked',
  'planned': 'Will apply',
  'funded': 'Money sent',
  'applied': 'Applied',
  'mandate': 'Mandate done',
  'allotted': 'Allotted',
  'not_allotted': 'Not allotted',
  'sold': 'Sold',
  'settled': 'Settled',
  'declined': 'Can’t this time',
  'on_own': 'Applying for themselves',
  'no_reply': 'No reply',
  'missed': 'Missed',
};
const _menuStatuses = [
  'to_ask',
  'asked',
  'planned',
  'funded',
  'applied',
  'mandate',
  'allotted',
  'not_allotted',
  'declined',
  'no_reply',
  'missed',
  'on_own',
];
const _stages = [
  ('not_asked', 'Not asked', 'not asked yet'),
  ('asked', 'Asked', 'waiting for an answer'),
  ('will_apply', 'Will apply', 'said yes · money to sort'),
  ('applied', 'Applied', 'mandate to approve'),
  ('mandate', 'Mandate done', 'all set'),
  ('out', 'Not applying', 'can’t, on their own, no reply, missed'),
];
const _messageWord = {
  'ask': 'Will you apply?',
  'apply': 'Apply now',
  'mandate': 'Approve the mandate',
  'allotment': 'Did you get it?',
  'settle': 'Send back',
};

Color _stageTone(OrvLook l, String stage) => switch (stage) {
  'not_asked' => l.c.text3,
  'asked' => l.c.warning,
  'will_apply' => l.accent,
  'applied' => Color.lerp(l.accent, l.c.success, 0.5)!,
  'mandate' => l.c.success,
  _ => l.c.danger,
};

/// The next step from where someone is: (label, status to move to | null, message kind | null).
List<(String, String?, String?)> _next(String? status, bool phone) {
  List<(String, String?, String?)> wa(String kind, String label) => phone ? [(label, null, kind)] : const [];
  return switch (status) {
    null => [('Add', 'to_ask', null)],
    'to_ask' => [...wa('ask', 'Ask'), ('Will apply', 'planned', null), ('Can’t', 'declined', null)],
    'asked' => [('Will apply', 'planned', null), ('Can’t', 'declined', null), ...wa('ask', 'Ask again')],
    'planned' || 'funded' => [('Applied', 'applied', null), ...wa('apply', 'Send details')],
    'applied' => [('Mandate done', 'mandate', null), ...wa('mandate', 'Remind')],
    'mandate' => [('Allotted', 'allotted', null), ('Not allotted', 'not_allotted', null)],
    'sold' => wa('settle', 'Ask to send back'),
    'declined' || 'on_own' || 'no_reply' || 'missed' => [('Will apply after all', 'planned', null)],
    _ => const [],
  };
}

String _record(J rec) {
  final of = (rec['of'] as num? ?? 0).toInt();
  if (of == 0) return 'new to the Pool';
  final missed = (rec['missed'] as num? ?? 0).toInt();
  return 'applied ${rec['applied']} of $of${missed > 0 ? ' · missed $missed' : ''}';
}

/// One IPO with my partners (spec 0018): everyone on a board by stage, moved one at a time or many at once, forward
/// or back with Undo; WhatsApp in my words; and the summary at the close.
class RoundScreen extends ConsumerStatefulWidget {
  const RoundScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<RoundScreen> createState() => _RoundScreenState();
}

class _RoundScreenState extends ConsumerState<RoundScreen> {
  final _picked = <String>{};
  bool _showOut = false;

  String get id => widget.id;

  Future<void> _call(Future<dynamic> Function() f) async {
    final toaster = Toaster.of(context);
    try {
      await f();
    } on ApiError catch (e) {
      toaster.show(e.message, tone: ToastTone.danger);
    } finally {
      ref.invalidate(poolRoundProvider(id));
      ref.invalidate(poolSummaryProvider);
    }
  }

  Future<void> _move(List<String> ids, String status) async {
    await _call(
      () => ref.read(apiProvider).put<dynamic>('/ipo/pool/rounds/$id/partners', {'partnerIds': ids, 'status': status}),
    );
    if (mounted) setState(_picked.clear);
  }

  Future<void> _message(String pid, String kind) async {
    final api = ref.read(apiProvider);
    final open = ref.read(urlOpenerProvider);
    await _call(() async {
      final r = await api.post<List<dynamic>>('/ipo/pool/rounds/$id/messages', {
        'partnerIds': [pid],
        'kind': kind,
      });
      await open(Uri.parse((r.first as Map)['url'] as String));
    });
  }

  @override
  Widget build(BuildContext context) {
    final r = ref.watch(poolRoundProvider(id)).value;
    return OrvModule(
      module: 'ipo',
      child: Builder(
        builder: (context) {
          final l = context.orv;
          if (r == null) return const Scaffold(body: Center(child: CircularProgressIndicator()));
          final issue = r['issue'] as J;
          final roster = [for (final x in (r['roster'] as List? ?? const [])) Map<String, dynamic>.from(x as Map)];
          final apps = {for (final a in (r['applications'] as List).cast<J>()) (a['partner'] as J)['id'] as String: a};
          // an older server: no roster yet — the people in the round are the roster
          if (roster.isEmpty) {
            for (final a in apps.values) {
              roster.add({
                'partner': a['partner'],
                'applicationId': a['id'],
                'status': a['status'],
                'stage': a['stage'] ?? 'will_apply',
                'record': const {'applied': 0, 'of': 0, 'missed': 0},
              });
            }
          }
          final inRound = roster.where((x) => x['status'] != null).toList();
          final outside = roster.where((x) => x['status'] == null).toList();
          final board = (r['board'] as J?) ?? const {};
          final stages = (board['stages'] as Map?) ?? const {};
          final total = inRound.length;
          final closed = r['closed'] == true;
          final closesAt = r['closesAt'] as String?;
          return Scaffold(
            bottomNavigationBar: _picked.isEmpty
                ? null
                : SafeArea(
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(12, 0, 12, 10),
                      child: Glass(
                        level: GlassLevel.float,
                        padding: const EdgeInsets.fromLTRB(14, 6, 6, 6),
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(
                                '${_picked.length} picked',
                                style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700),
                              ),
                            ),
                            PopupMenuButton<String>(
                              tooltip: 'Move the picked people',
                              onSelected: (s) => _move(_picked.toList(), s),
                              itemBuilder: (_) => [
                                for (final s in _menuStatuses) PopupMenuItem(value: s, child: Text(_word[s]!)),
                              ],
                              child: Padding(
                                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                                child: Text(
                                  'Move to…',
                                  style: OrvText.body(l).copyWith(color: l.accent, fontWeight: FontWeight.w600),
                                ),
                              ),
                            ),
                            IconButton(
                              tooltip: 'WhatsApp the picked people',
                              icon: Icon(LucideIcons.messageCircle, color: l.accent),
                              onPressed: () {
                                final ids = [
                                  for (final x in inRound.followedBy(outside))
                                    if (_picked.contains((x['partner'] as Map)['id']) &&
                                        ((x['partner'] as Map)['phone'] as String? ?? '').isNotEmpty)
                                      (x['partner'] as Map)['id'] as String,
                                ];
                                if (ids.isEmpty) return;
                                showGlassSheet<void>(context, (_) => _QueueSheet(roundId: id, ids: ids)).then((_) {
                                  ref.invalidate(poolRoundProvider(id));
                                  if (mounted) setState(_picked.clear);
                                });
                              },
                            ),
                            IconButton(
                              tooltip: 'Clear the picks',
                              icon: Icon(LucideIcons.x, color: l.c.text2),
                              onPressed: () => setState(_picked.clear),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
            body: SafeArea(
              child: RefreshIndicator(
                color: l.accent,
                onRefresh: () async => ref.invalidate(poolRoundProvider(id)),
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 40),
                  children: [
                    Row(
                      children: [
                        IconButton(
                          tooltip: 'Back',
                          icon: Icon(LucideIcons.arrowLeft, color: l.c.text),
                          onPressed: () => context.canPop() ? context.pop() : context.go('/ipo'),
                        ),
                        Expanded(
                          child: PageTitle(
                            issue['name'] as String,
                            overline: closed
                                ? 'Bids closed'
                                : closesAt != null
                                ? 'Bids close $closesAt'
                                : 'closes ${_day(issue['closeDate'] as String?)}',
                          ),
                        ),
                        if (!closed &&
                            apps.values.any((a) => const ['to_ask', 'planned', 'funded'].contains(a['status'])))
                          Padding(
                            padding: const EdgeInsets.only(bottom: 10),
                            child: IconButton(
                              key: const Key('ask-and-tell'),
                              tooltip: 'Ask and tell',
                              icon: Icon(LucideIcons.send, color: l.accent, size: 19),
                              onPressed: () => showGlassSheet<void>(
                                context,
                                (_) => _QueueSheet(roundId: id, ids: const [], tell: true),
                              ).then((_) => ref.invalidate(poolRoundProvider(id))),
                            ),
                          ),
                        Padding(
                          padding: const EdgeInsets.only(bottom: 10),
                          child: IconButton(
                            tooltip: 'Edit the WhatsApp messages',
                            icon: Icon(LucideIcons.pencilLine, color: l.c.text2, size: 19),
                            onPressed: () => showGlassSheet<void>(
                              context,
                              (_) => _TemplatesSheet(
                                sample: roster.isEmpty ? 'Ravi' : (roster.first['partner'] as Map)['name'] as String,
                                issue: issue,
                                closesAt: closesAt,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                    // the round at a glance
                    Glass(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  total == 0
                                      ? 'Nobody in this round yet'
                                      : '${board['applied'] ?? r['applied']} of $total applied · ${board['mandates'] ?? 0} mandates',
                                  style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700),
                                ),
                              ),
                              if (outside.isNotEmpty)
                                OrvButton(
                                  label: 'Add all ${outside.length}',
                                  small: true,
                                  icon: LucideIcons.userPlus,
                                  onPressed: () =>
                                      _move([for (final x in outside) (x['partner'] as Map)['id'] as String], 'to_ask'),
                                ),
                            ],
                          ),
                          if (total > 0) ...[
                            const SizedBox(height: 10),
                            ClipRRect(
                              borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
                              child: SizedBox(
                                height: 9,
                                child: Row(
                                  children: [
                                    for (final (k, _, _) in _stages)
                                      if (((stages[k] as num?) ?? 0) > 0)
                                        Expanded(
                                          flex: (stages[k] as num).toInt(),
                                          child: ColoredBox(color: _stageTone(l, k)),
                                        ),
                                  ],
                                ),
                              ),
                            ),
                          ],
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 12,
                            runSpacing: 4,
                            children: [
                              for (final (k, label, _) in _stages)
                                Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Container(
                                      width: 7,
                                      height: 7,
                                      decoration: BoxDecoration(color: _stageTone(l, k), shape: BoxShape.circle),
                                    ),
                                    const SizedBox(width: 5),
                                    Text('$label ${stages[k] ?? 0}', style: OrvText.muted(l).copyWith(fontSize: 12)),
                                  ],
                                ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              Expanded(child: _fact(l, 'To send', _m(r['toSendMinor'] as num))),
                              Expanded(
                                child: ((r['cardCostMinor'] as num?) ?? 0) > 0
                                    ? _fact(l, 'Card cash', _m(r['cardCostMinor'] as num))
                                    : _fact(l, 'Card cost', _m(r['feesIfCheapestMinor'] as num)),
                              ),
                              Expanded(child: _fact(l, 'Net to you', _m(r['netMinor'] as num))),
                            ],
                          ),
                        ],
                      ),
                    ),
                    _MeCard(r: r, onChanged: () => ref.invalidate(poolRoundProvider(id))),
                    _AllotmentCard(r: r, roundId: id),
                    if (closed) _CloseCard(board: board),
                    for (final (k, label, hint) in _stages)
                      if (inRound.any((x) => x['stage'] == k)) ...[
                        const SizedBox(height: 14),
                        InkWell(
                          onTap: k == 'out' ? () => setState(() => _showOut = !_showOut) : null,
                          child: Row(
                            children: [
                              Container(
                                width: 9,
                                height: 9,
                                decoration: BoxDecoration(color: _stageTone(l, k), shape: BoxShape.circle),
                              ),
                              const SizedBox(width: 8),
                              Text(label, style: OrvText.heading(l).copyWith(fontSize: 15)),
                              const SizedBox(width: 6),
                              OrvBadge('${inRound.where((x) => x['stage'] == k).length}'),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  hint,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: OrvText.muted(l).copyWith(fontSize: 12),
                                ),
                              ),
                              if (k == 'out')
                                Icon(
                                  _showOut ? LucideIcons.chevronUp : LucideIcons.chevronDown,
                                  size: 17,
                                  color: l.c.text2,
                                ),
                            ],
                          ),
                        ),
                        if (k != 'out' || _showOut) ...[
                          const SizedBox(height: 6),
                          Glass(
                            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
                            child: Column(
                              children: [
                                for (final x in inRound.where((x) => x['stage'] == k))
                                  _PersonTile(
                                    x: x,
                                    a: apps[(x['partner'] as Map)['id']],
                                    issue: issue,
                                    roundId: id,
                                    picked: _picked.contains((x['partner'] as Map)['id']),
                                    picking: _picked.isNotEmpty,
                                    onPick: () => setState(() {
                                      final pid = (x['partner'] as Map)['id'] as String;
                                      _picked.contains(pid) ? _picked.remove(pid) : _picked.add(pid);
                                    }),
                                    onMove: (s) => _move([(x['partner'] as Map)['id'] as String], s),
                                    onMessage: (kind) => _message((x['partner'] as Map)['id'] as String, kind),
                                    call: _call,
                                  ),
                              ],
                            ),
                          ),
                        ],
                      ],
                    if (outside.isNotEmpty) ...[
                      const SizedBox(height: 14),
                      Row(
                        children: [
                          Text('Not in this round', style: OrvText.heading(l).copyWith(fontSize: 15)),
                          const SizedBox(width: 6),
                          OrvBadge('${outside.length}'),
                          const SizedBox(width: 8),
                          Text('add them as you ask', style: OrvText.muted(l).copyWith(fontSize: 12)),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Glass(
                        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
                        child: Column(
                          children: [
                            for (final x in outside)
                              _PersonTile(
                                x: x,
                                a: null,
                                issue: issue,
                                roundId: id,
                                picked: _picked.contains((x['partner'] as Map)['id']),
                                picking: _picked.isNotEmpty,
                                onPick: () => setState(() {
                                  final pid = (x['partner'] as Map)['id'] as String;
                                  _picked.contains(pid) ? _picked.remove(pid) : _picked.add(pid);
                                }),
                                onMove: (s) => _move([(x['partner'] as Map)['id'] as String], s),
                                onMessage: (kind) => _message((x['partner'] as Map)['id'] as String, kind),
                                call: _call,
                              ),
                          ],
                        ),
                      ),
                    ],
                    const SizedBox(height: 12),
                    Text(
                      'Tap someone for every status and Undo · long-press to pick several.',
                      style: OrvText.muted(l).copyWith(fontSize: 11.5),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}

/// One person: where they are, their record, the next step; tap for everything, long-press to pick.
class _PersonTile extends ConsumerWidget {
  const _PersonTile({
    required this.x,
    required this.a,
    required this.issue,
    required this.roundId,
    required this.picked,
    required this.picking,
    required this.onPick,
    required this.onMove,
    required this.onMessage,
    required this.call,
  });
  final J x;
  final J? a;
  final J issue;
  final String roundId;
  final bool picked;
  final bool picking;
  final VoidCallback onPick;
  final void Function(String status) onMove;
  final void Function(String kind) onMessage;
  final Future<void> Function(Future<dynamic> Function()) call;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final p = Map<String, dynamic>.from(x['partner'] as Map);
    final status = x['status'] as String?;
    final rec = Map<String, dynamic>.from((x['record'] as Map?) ?? const {});
    final phone = (p['phone'] as String? ?? '').isNotEmpty;
    final next = _next(status, phone);
    final a = this.a;
    final need = (a?['needMinor'] as num?) ?? 0;
    return Semantics(
      container: true,
      label: p['name'] as String,
      child: InkWell(
        borderRadius: BorderRadius.circular(OrvTokens.radiusSm),
        onLongPress: onPick,
        onTap: picking ? onPick : (a == null ? null : () => _openPerson(context, ref)),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(8, 10, 4, 10),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  if (picking)
                    Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: Icon(
                        picked ? LucideIcons.squareCheck : LucideIcons.square,
                        size: 20,
                        color: picked ? l.accent : l.c.text2,
                      ),
                    ),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Flexible(
                              child: Text(
                                p['name'] as String,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700),
                              ),
                            ),
                            if (status != null) ...[
                              const SizedBox(width: 6),
                              Text(_word[status] ?? status, style: OrvText.muted(l).copyWith(fontSize: 12)),
                            ],
                            if (a?['reportedBy'] == 'partner') ...[
                              const SizedBox(width: 6),
                              OrvBadge('said so', tone: l.accent),
                            ],
                          ],
                        ),
                        Text(
                          [
                            if (a != null) '${a['lots']} lot · ${_m(a['amountMinor'] as num)}',
                            _record(rec),
                          ].join(' · '),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: OrvText.muted(l).copyWith(fontSize: 12),
                        ),
                        if (rec['missedLast'] == true && rec['lastMissed'] != null)
                          Padding(
                            padding: const EdgeInsets.only(top: 3),
                            child: OrvBadge('missed ${rec['lastMissed']} last time', tone: l.c.warning),
                          ),
                      ],
                    ),
                  ),
                  if (!picking && next.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: OrvButton(
                        key: Key('act-${a?['id'] ?? p['id']}-${next.first.$2 ?? next.first.$3}'),
                        label: next.first.$1,
                        small: true,
                        icon: next.first.$3 != null ? LucideIcons.messageCircle : null,
                        variant: ButtonVariant.primary,
                        onPressed: () => _do(next.first, ref),
                      ),
                    ),
                ],
              ),
              if (a != null && ['planned', 'funded'].contains(status))
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          need > 0
                              ? 'Needs ${_m(need)}${a['suggestion'] == null ? '' : ' — cheapest: ${(a['suggestion'] as J)['source']}'}'
                              : 'Already holds enough — nothing to send.',
                          style: OrvText.body(l).copyWith(fontSize: 13, color: need > 0 ? l.c.warning : null),
                        ),
                      ),
                      if (need > 0 && upiPayUri('${p['upi'] ?? ''}', p['name'] as String, need.toInt(), 'IPO') != null)
                        TextButton(
                          key: Key('send-upi-${p['id']}'),
                          onPressed: () => ref.read(urlOpenerProvider)(
                            upiPayUri('${p['upi']}', p['name'] as String, need.toInt(), 'IPO')!,
                          ),
                          child: Text('Send ${_m(need)}'),
                        ),
                      if (need > 0)
                        TextButton(
                          onPressed: () => showGlassSheet<void>(
                            context,
                            (_) => MoneySheet(
                              partners: ref.read(poolPartnersProvider).value ?? const [],
                              sources: ref.read(poolSourcesProvider).value ?? const [],
                              partnerId: p['id'] as String,
                              sourceId: (a['suggestion'] as J?)?['sourceId'] as String?,
                              amount: need / 100,
                              roundId: roundId,
                            ),
                          ),
                          child: const Text('Record transfer'),
                        ),
                    ],
                  ),
                ),
              if (checkWords(a?['check'] as J?) case (final text, final tone))
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          text,
                          key: Key('check-${p['id']}'),
                          style: OrvText.body(l).copyWith(
                            fontSize: 12.5,
                            color: tone == 'good' ? l.c.success : (tone == 'warn' ? l.c.warning : l.c.text2),
                          ),
                        ),
                      ),
                      if (['no_id', 'not_found'].contains((a!['check'] as J)['state']))
                        TextButton(
                          key: Key('pan-${p['id']}'),
                          onPressed: () => showGlassSheet<void>(context, (_) => PanSheet(app: a, roundId: roundId)),
                          child: Text((a['check'] as J)['state'] == 'no_id' ? 'Add PAN' : 'Fix PAN'),
                        ),
                    ],
                  ),
                ),
              if (a?['gainMinor'] != null)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    'Gain ${_m(a!['gainMinor'] as num)} · their share ${_m(a['shareMinor'] as num? ?? 0)} · back ${_m(a['backMinor'] as num)}',
                    style: OrvText.body(l).copyWith(fontSize: 13),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  void _do((String, String?, String?) act, WidgetRef ref) {
    final a = this.a;
    if (act.$3 != null) return onMessage(act.$3!);
    if (act.$2 == 'allotted' && a != null) {
      call(() => ref.read(apiProvider).put<dynamic>('/ipo/pool/applications/${a['id']}', {'allottedLots': a['lots']}));
      return;
    }
    onMove(act.$2!);
  }

  void _openPerson(BuildContext context, WidgetRef ref) {
    final a = this.a!;
    final p = x['partner'] as Map;
    final status = x['status'] as String?;
    final api = ref.read(apiProvider);
    showGlassSheet<void>(
      context,
      (sheet) => StickySheet(
        title: p['name'] as String,
        footer: Row(
          children: [
            if (a['canUndo'] == true)
              OrvButton(
                label: 'Undo',
                small: true,
                icon: LucideIcons.rotateCcw,
                onPressed: () {
                  Navigator.of(sheet).pop();
                  call(() => api.post<dynamic>('/ipo/pool/applications/${a['id']}/undo'));
                },
              ),
            const Spacer(),
            if (!['sold', 'settled'].contains(status))
              TextButton(
                onPressed: () {
                  Navigator.of(sheet).pop();
                  call(() => api.delete<dynamic>('/ipo/pool/rounds/$roundId/partners/${p['id']}'));
                },
                child: Text('Take out', style: TextStyle(color: sheet.orv.c.danger)),
              ),
          ],
        ),
        children: [
          Text(
            '${_word[status] ?? status} · ${_record(Map<String, dynamic>.from((x['record'] as Map?) ?? const {}))}',
            style: OrvText.muted(sheet.orv),
          ),
          const SizedBox(height: 12),
          if ((p['phone'] as String? ?? '').isNotEmpty) ...[
            Text('WHATSAPP', style: OrvText.label(sheet.orv).copyWith(fontSize: 10.5)),
            const SizedBox(height: 6),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                for (final e in _messageWord.entries)
                  OrvButton(
                    label: e.value,
                    small: true,
                    icon: LucideIcons.messageCircle,
                    onPressed: () {
                      Navigator.of(sheet).pop();
                      onMessage(e.key);
                    },
                  ),
              ],
            ),
            const SizedBox(height: 14),
          ],
          if (!['sold', 'settled'].contains(status)) ...[
            Text('SET THE STATUS', style: OrvText.label(sheet.orv).copyWith(fontSize: 10.5)),
            const SizedBox(height: 6),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                for (final s in _menuStatuses)
                  ChoiceChip(
                    label: Text(_word[s]!),
                    selected: s == status,
                    showCheckmark: false,
                    onSelected: s == status
                        ? null
                        : (_) {
                            Navigator.of(sheet).pop();
                            if (s == 'allotted') {
                              call(
                                () =>
                                    api.put<dynamic>('/ipo/pool/applications/${a['id']}', {'allottedLots': a['lots']}),
                              );
                            } else {
                              onMove(s);
                            }
                          },
                  ),
              ],
            ),
          ],
          if (status == 'allotted') ...[
            const SizedBox(height: 14),
            OrvButton(
              label: 'Sold…',
              variant: ButtonVariant.primary,
              onPressed: () {
                Navigator.of(sheet).pop();
                showGlassSheet<void>(
                  context,
                  (_) => _SaleSheet(
                    suggested:
                        (issue['listingPrice'] as num?) ??
                        ((issue['priceMax'] as num?) != null && issue['gmp'] != null
                            ? (issue['priceMax'] as num) + (issue['gmp'] as num)
                            : null),
                    onSave: (price) => call(
                      () =>
                          api.put<dynamic>('/ipo/pool/applications/${a['id']}', {'soldPrice': price, 'saleCosts': 20}),
                    ),
                  ),
                );
              },
            ),
          ],
          if (status == 'sold') ...[
            const SizedBox(height: 14),
            OrvButton(
              label: 'Settle (all back)',
              variant: ButtonVariant.primary,
              onPressed: () {
                Navigator.of(sheet).pop();
                call(
                  () => api.post<dynamic>('/ipo/pool/applications/${a['id']}/settle', {
                    'returned': (a['backMinor'] as num) / 100,
                  }),
                );
              },
            ),
          ],
        ],
      ),
    );
  }
}

class _CloseCard extends StatelessWidget {
  const _CloseCard({required this.board});
  final J board;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    List<String> names(String k) => [for (final n in (board[k] as List? ?? const [])) n as String];
    final missed = names('missed'), noReply = names('noReply'), pending = names('mandatePending');
    Widget line(String label, List<String> who, Color tone) => who.isEmpty
        ? const SizedBox.shrink()
        : Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                OrvBadge(label, tone: tone),
                const SizedBox(width: 8),
                Expanded(child: Text(who.join(', '), style: OrvText.body(l).copyWith(fontSize: 13.5))),
              ],
            ),
          );
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Glass(
        level: GlassLevel.float,
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('BIDS CLOSED', style: OrvText.label(l).copyWith(fontSize: 10.5)),
            const SizedBox(height: 4),
            Text(
              '${board['applied'] ?? 0} applied · ${board['mandates'] ?? 0} mandates'
              '${missed.length + noReply.length > 0 ? ' · ${missed.length + noReply.length} missed' : ''}',
              style: OrvText.heading(l),
            ),
            line('Mandate pending', pending, l.c.warning),
            line('Missed', missed, l.c.danger),
            line('No reply', noReply, l.c.text2),
            const SizedBox(height: 6),
            Text(
              missed.isEmpty && noReply.isEmpty
                  ? 'Everyone who said yes got their bid in. 🎉'
                  : 'They’ll show as “missed last time” in the next round.',
              style: OrvText.muted(l).copyWith(fontSize: 12.5),
            ),
          ],
        ),
      ),
    );
  }
}

/// One tap per chat, in turn.
class _QueueSheet extends ConsumerStatefulWidget {
  const _QueueSheet({required this.roundId, required this.ids, this.tell = false});
  final String roundId;
  final List<String> ids;

  /// Ask and tell (spec 0035 §2): Apply now for whoever will apply, Ask for the rest
  final bool tell;
  @override
  ConsumerState<_QueueSheet> createState() => _QueueSheetState();
}

class _QueueSheetState extends ConsumerState<_QueueSheet> {
  String _kind = 'ask';
  List<J>? _msgs;
  final _sent = <String>{};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _msgs = null;
      _sent.clear();
    });
    final r = widget.tell
        ? await ref.read(apiProvider).post<List<dynamic>>('/ipo/pool/rounds/${widget.roundId}/ask')
        : await ref.read(apiProvider).post<List<dynamic>>('/ipo/pool/rounds/${widget.roundId}/messages', {
            'partnerIds': widget.ids,
            'kind': _kind,
          });
    if (mounted) setState(() => _msgs = [for (final x in r) Map<String, dynamic>.from(x as Map)]);
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final next = _msgs?.where((m) => !_sent.contains(m['partnerId'])).firstOrNull;
    return StickySheet(
      title: widget.tell
          ? 'Ask and tell'
          : 'WhatsApp ${widget.ids.length} ${widget.ids.length == 1 ? 'person' : 'people'}',
      footer: Align(
        alignment: Alignment.centerRight,
        child: OrvButton(label: 'Done', variant: ButtonVariant.primary, onPressed: () => Navigator.of(context).pop()),
      ),
      children: [
        if (!widget.tell)
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final e in _messageWord.entries)
                ChoiceChip(
                  label: Text(e.value),
                  selected: _kind == e.key,
                  showCheckmark: false,
                  onSelected: (_) {
                    _kind = e.key;
                    _load();
                  },
                ),
            ],
          ),
        const SizedBox(height: 10),
        if (_msgs == null) const LinearProgressIndicator(minHeight: 2),
        for (final m in _msgs ?? const <J>[])
          Container(
            margin: const EdgeInsets.only(bottom: 8),
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
              border: Border.all(color: next?['partnerId'] == m['partnerId'] ? l.accent : l.c.line),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text.rich(
                        TextSpan(
                          text: m['name'] as String,
                          children: [
                            if (m['kind'] != null)
                              TextSpan(
                                text: '  ${m['kind'] == 'apply' ? 'Apply now' : 'Ask'}',
                                style: OrvText.muted(l).copyWith(fontSize: 12),
                              ),
                          ],
                        ),
                        style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700),
                      ),
                    ),
                    if (_sent.contains(m['partnerId']))
                      OrvBadge('opened', tone: l.c.success)
                    else
                      OrvButton(
                        label: 'Open chat',
                        small: true,
                        icon: LucideIcons.messageCircle,
                        variant: next?['partnerId'] == m['partnerId'] ? ButtonVariant.primary : ButtonVariant.secondary,
                        onPressed: () async {
                          await ref.read(urlOpenerProvider)(Uri.parse(m['url'] as String));
                          if (mounted) setState(() => _sent.add(m['partnerId'] as String));
                        },
                      ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(m['text'] as String, style: OrvText.muted(l).copyWith(fontSize: 12.5)),
              ],
            ),
          ),
      ],
    );
  }
}

/// The WhatsApp messages in my own words, with a preview (spec 0018 D).
class _TemplatesSheet extends ConsumerStatefulWidget {
  const _TemplatesSheet({required this.sample, required this.issue, required this.closesAt});
  final String sample;
  final J issue;
  final String? closesAt;
  @override
  ConsumerState<_TemplatesSheet> createState() => _TemplatesSheetState();
}

class _TemplatesSheetState extends ConsumerState<_TemplatesSheet> {
  J? _t;
  String _kind = 'ask';
  final _drafts = <String, TextEditingController>{};

  @override
  void initState() {
    super.initState();
    ref.read(apiProvider).get<J>('/ipo/pool/templates').then((t) {
      if (!mounted) return;
      setState(() {
        _t = t;
        for (final e in (t['templates'] as Map).entries) {
          _drafts[e.key as String] = TextEditingController(text: e.value as String)..addListener(_redraw);
        }
      });
    });
  }

  void _redraw() => setState(() {});

  @override
  void dispose() {
    for (final c in _drafts.values) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final t = _t;
    final c = _drafts[_kind];
    final defaults = (t?['defaults'] as Map?) ?? const {};
    final i = widget.issue;
    final vars = {
      'name': widget.sample.split(' ').first,
      'ipo': i['name'] as String,
      'lots': '1',
      'amount': (i['priceMax'] as num?) != null && (i['lotSize'] as num?) != null
          ? _m((i['priceMax'] as num) * (i['lotSize'] as num) * 100)
          : '₹—',
      'closes': widget.closesAt ?? 'it closes',
      'link': 'https://orvyn.app/p/…',
      'upi': 'ravi@okaxis',
      'gmp': i['gmp'] == null ? 'not out yet' : '₹${i['gmp']}',
      'back': '₹17,357',
      'missedLast': '',
    };
    String preview(String s) => s
        .replaceAllMapped(RegExp(r'\{(\w+)\}'), (m) => vars[m[1]] ?? m[0]!)
        .replaceAll(RegExp(r'[ \t]{2,}'), ' ')
        .trim();
    return StickySheet(
      title: 'WhatsApp messages',
      footer: Align(
        alignment: Alignment.centerRight,
        child: OrvButton(
          label: 'Save',
          variant: ButtonVariant.primary,
          onPressed: t == null
              ? null
              : () async {
                  final toaster = Toaster.of(context);
                  final nav = Navigator.of(context);
                  await ref.read(apiProvider).put<dynamic>('/ipo/pool/templates', {
                    for (final e in _drafts.entries) e.key: e.value.text,
                  });
                  toaster.show('Saved — your words from now on', tone: ToastTone.success);
                  nav.pop();
                },
        ),
      ),
      children: [
        if (t == null) const LinearProgressIndicator(minHeight: 2),
        if (t != null) ...[
          Text('Write them your way. The {placeholders} fill in for each person.', style: OrvText.muted(l)),
          const SizedBox(height: 10),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final e in _messageWord.entries)
                ChoiceChip(
                  label: Text('${e.value}${_drafts[e.key]?.text != defaults[e.key] ? ' •' : ''}'),
                  selected: _kind == e.key,
                  showCheckmark: false,
                  onSelected: (_) => setState(() => _kind = e.key),
                ),
            ],
          ),
          const SizedBox(height: 10),
          TextField(
            key: Key('template-$_kind'),
            controller: c,
            minLines: 4,
            maxLines: 8,
            decoration: InputDecoration(labelText: '“${_messageWord[_kind]}”'),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 4,
            runSpacing: 4,
            children: [
              for (final p in (t['placeholders'] as List).cast<String>())
                ActionChip(
                  label: Text('{$p}', style: const TextStyle(fontSize: 11.5)),
                  visualDensity: VisualDensity.compact,
                  onPressed: () => c?.text = '${c.text}{$p}',
                ),
            ],
          ),
          if (c != null && c.text != defaults[_kind])
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                icon: const Icon(LucideIcons.rotateCcw, size: 15),
                label: const Text('ORVYN’s words'),
                onPressed: () => c.text = defaults[_kind] as String,
              ),
            ),
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: l.c.success.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('PREVIEW · TO ${vars['name']!.toUpperCase()}', style: OrvText.label(l).copyWith(fontSize: 10)),
                const SizedBox(height: 4),
                Text(preview(c?.text ?? ''), style: OrvText.body(l).copyWith(fontSize: 14)),
              ],
            ),
          ),
        ],
      ],
    );
  }
}

class _SaleSheet extends StatefulWidget {
  const _SaleSheet({required this.suggested, required this.onSave});
  final num? suggested;
  final Future<void> Function(num price) onSave;
  @override
  State<_SaleSheet> createState() => _SaleSheetState();
}

class _SaleSheetState extends State<_SaleSheet> {
  late final _price = TextEditingController(text: widget.suggested?.toString() ?? '');
  @override
  void dispose() {
    _price.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => StickySheet(
    title: 'Sold at',
    footer: Align(
      alignment: Alignment.centerRight,
      child: OrvButton(
        label: 'Save',
        variant: ButtonVariant.primary,
        onPressed: () async {
          final p = num.tryParse(_price.text);
          if (p == null) return;
          unawaited(HapticFeedback.lightImpact());
          await widget.onSave(p);
          if (context.mounted) Navigator.of(context).pop();
        },
      ),
    ),
    children: [OrvField(label: '₹ a share', controller: _price, keyboardType: TextInputType.number, autofocus: true)],
  );
}

const _meWord = {
  'applying': 'Will apply',
  'applied': 'Applied',
  'allotted': 'Allotted',
  'not_allotted': 'Not allotted',
  'skipped': 'Skipped',
};

/// Me, always a row (spec 0035 §2, §6): my own decision, and what my bank blocked, released or took for it.
class _MeCard extends ConsumerWidget {
  const _MeCard({required this.r, required this.onChanged});
  final J r;
  final VoidCallback onChanged;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final me = (r['me'] as J?) ?? const {};
    final h = me['hold'] as J?;
    final d = me['decision'] as String?;
    final line =
        holdWords(h) ??
        (d != null
            ? 'Set on the IPO’s page'
            : 'Not applied. Your bank’s SMS sets this when it blocks the money, or tap I’ll apply on the IPO.');
    return Semantics(
      container: true,
      label: 'Me',
      child: Padding(
        padding: const EdgeInsets.only(top: 12),
        child: Glass(
          padding: const EdgeInsets.fromLTRB(14, 10, 8, 10),
          child: Row(
            children: [
              CircleAvatar(
                radius: 16,
                backgroundColor: l.c.accentSoft,
                child: Text('Me', style: OrvText.body(l).copyWith(fontSize: 12, fontWeight: FontWeight.w700)),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'My application${d != null ? ' · ${_meWord[d] ?? d}' : ''}',
                      style: OrvText.body(l).copyWith(fontSize: 14, fontWeight: FontWeight.w600),
                    ),
                    Text(
                      '$line${h?['source'] == 'sms' ? ' From your bank’s SMS.' : ''}',
                      style: OrvText.muted(l).copyWith(fontSize: 12),
                    ),
                  ],
                ),
              ),
              if (h?['source'] == 'sms')
                TextButton(
                  key: const Key('me-not-this'),
                  onPressed: () async {
                    final toaster = Toaster.of(context);
                    try {
                      await ref.read(apiProvider).post<dynamic>('/ipo/mine/holds/${h!['id']}/not-this');
                      toaster.show('Taken off this IPO', tone: ToastTone.success);
                    } on ApiError catch (e) {
                      toaster.show(e.message, tone: ToastTone.danger);
                    }
                    onChanged();
                  },
                  child: const Text('Not this IPO'),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

const _checkable = ['applied', 'mandate', 'allotted', 'not_allotted'];

String _when(String iso) {
  final t = DateTime.parse(iso).toLocal();
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  final h = t.hour % 12 == 0 ? 12 : t.hour % 12;
  return '${t.day} ${months[t.month - 1]}, $h:${t.minute.toString().padLeft(2, '0')} ${t.hour < 12 ? 'am' : 'pm'}';
}

/// Allotment (spec 0035 §5): from the allotment day at 6 pm ORVYN asks the registrar for everyone with a PAN or an
/// application number, every 2 hours until all are known. Check now asks at once.
class _AllotmentCard extends ConsumerStatefulWidget {
  const _AllotmentCard({required this.r, required this.roundId});
  final J r;
  final String roundId;
  @override
  ConsumerState<_AllotmentCard> createState() => _AllotmentCardState();
}

class _AllotmentCardState extends ConsumerState<_AllotmentCard> {
  bool _busy = false;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = ref.watch(poolChecksProvider(widget.roundId)).value;
    final apps = [
      for (final a in (widget.r['applications'] as List).cast<J>())
        if (_checkable.contains(a['status'])) a,
    ];
    final me = (c?['me'] as J?) ?? const {};
    final decision = ((widget.r['me'] as J?) ?? const {})['decision'];
    if (c == null || (apps.isEmpty && me['check'] == null && decision != 'applied')) return const SizedBox.shrink();
    final known = apps.where((a) => (a['check'] as J?)?['state'] == 'found').length;
    final missing = [
      for (final a in apps)
        if ((a['check'] as J?)?['state'] == 'no_id') (a['partner'] as J)['name'] as String,
    ];
    final startsAt = c['startsAt'] as String?;
    final last = c['lastRunAt'] as String?;
    final when = startsAt != null && DateTime.parse(startsAt).isAfter(DateTime.now())
        ? 'ORVYN starts checking ${_when(startsAt)}, then every 2 hours.'
        : last != null
        ? 'Last checked ${_when(last)}; again every 2 hours until all are known.'
        : 'ORVYN checks every 2 hours from the allotment evening.';
    final mine = checkWords(me['check'] as J?);
    final page = c['statusPage'] as String?;
    return Semantics(
      container: true,
      label: 'Allotment',
      child: Padding(
        padding: const EdgeInsets.only(top: 12),
        child: Glass(
          padding: const EdgeInsets.fromLTRB(14, 10, 8, 10),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      'Allotment${c['registrarName'] != null ? ' · ${c['registrarName']}' : ''}',
                      style: OrvText.body(l).copyWith(fontSize: 14, fontWeight: FontWeight.w600),
                    ),
                  ),
                  if (page != null)
                    TextButton(
                      onPressed: () => ref.read(urlOpenerProvider)(Uri.parse(page)),
                      child: const Text('Their page'),
                    ),
                  TextButton(
                    key: const Key('checks-run'),
                    onPressed: _busy
                        ? null
                        : () async {
                            final toaster = Toaster.of(context);
                            setState(() => _busy = true);
                            try {
                              await ref.read(apiProvider).post<dynamic>('/ipo/pool/rounds/${widget.roundId}/checks');
                              toaster.show('Checked with the registrar', tone: ToastTone.success);
                            } on ApiError catch (e) {
                              toaster.show(e.message, tone: ToastTone.danger);
                            } finally {
                              if (mounted) setState(() => _busy = false);
                              ref.invalidate(poolChecksProvider(widget.roundId));
                              ref.invalidate(poolRoundProvider(widget.roundId));
                            }
                          },
                    child: Text(_busy ? 'Checking…' : 'Check now'),
                  ),
                ],
              ),
              Text(
                '${apps.isNotEmpty ? '$known of ${apps.length} known. ' : ''}$when'
                '${missing.isNotEmpty ? ' No PAN for ${missing.join(', ')}.' : ''}',
                style: OrvText.muted(l).copyWith(fontSize: 12),
              ),
              Row(
                children: [
                  Text('My PAN  ', style: OrvText.muted(l).copyWith(fontSize: 12)),
                  Text('${me['pan'] ?? 'not set'}', style: OrvText.body(l).copyWith(fontSize: 12.5)),
                  TextButton(
                    key: const Key('my-pan'),
                    onPressed: () => showGlassSheet<void>(context, (_) => PanSheet(app: null, roundId: widget.roundId)),
                    child: Text(me['pan'] != null ? 'Change' : 'Add'),
                  ),
                ],
              ),
              if (mine != null)
                Text(
                  mine.$1,
                  style: OrvText.body(l).copyWith(fontSize: 12.5, color: mine.$2 == 'good' ? l.c.success : l.c.text2),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// A PAN (a partner's, or mine when [app] is null) and this round's application number. Kept sealed on the server
/// and shown back only as ABCDE····F; Vault only keeps none of it there, and ORVYN doesn't check them by itself.
class PanSheet extends ConsumerStatefulWidget {
  const PanSheet({super.key, required this.app, required this.roundId});
  final J? app;
  final String roundId;
  @override
  ConsumerState<PanSheet> createState() => _PanSheetState();
}

class _PanSheetState extends ConsumerState<PanSheet> {
  final _pan = TextEditingController();
  late final _appNo = TextEditingController(text: widget.app?['applicationNo'] as String? ?? '');
  bool _vaultOnly = false;

  @override
  void dispose() {
    _pan.dispose();
    _appNo.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final a = widget.app;
    final name = a == null ? null : (a['partner'] as J)['name'] as String;
    return StickySheet(
      title: name == null ? 'My PAN' : '$name: allotment check',
      footer: Align(
        alignment: Alignment.centerRight,
        child: OrvButton(
          key: const Key('pan-save'),
          label: 'Save',
          variant: ButtonVariant.primary,
          onPressed: () async {
            final api = ref.read(apiProvider);
            final toaster = Toaster.of(context);
            final nav = Navigator.of(context);
            final pan = _pan.text.trim().toUpperCase();
            try {
              final path = a == null ? '/ipo/pool/me/pan' : '/ipo/pool/partners/${(a['partner'] as J)['id']}/pan';
              if (_vaultOnly || pan.isNotEmpty) {
                await api.put<dynamic>(path, _vaultOnly ? {'vaultOnly': true} : {'pan': pan, 'vaultOnly': false});
              }
              final no = _appNo.text.trim();
              if (a != null && no != (a['applicationNo'] as String? ?? '')) {
                await api.put<dynamic>('/ipo/pool/applications/${a['id']}/number', {
                  'applicationNo': no.isEmpty ? null : no,
                });
              }
              ref.invalidate(poolChecksProvider(widget.roundId));
              ref.invalidate(poolRoundProvider(widget.roundId));
              ref.invalidate(poolPartnersProvider);
              nav.pop();
            } on ApiError catch (e) {
              toaster.show(e.message, tone: ToastTone.danger);
            }
          },
        ),
      ),
      children: [
        Text(
          'Used only to ask the registrar. Kept encrypted, shown masked, never sent to the AI.',
          style: OrvText.muted(context.orv).copyWith(fontSize: 12.5),
        ),
        const SizedBox(height: 10),
        if (!_vaultOnly)
          OrvField(key: const Key('pan-field'), label: 'PAN', controller: _pan, hint: 'ABCDE1234F', autofocus: true),
        if (a != null) ...[
          SheetCard(
            children: [
              OrvSwitchRow(
                label: 'Keep PAN in the Vault only',
                value: _vaultOnly,
                onChanged: (v) => setState(() => _vaultOnly = v),
              ),
            ],
          ),
          const SizedBox(height: 10),
          OrvField(key: const Key('appno-field'), label: 'Application number (optional)', controller: _appNo),
        ],
      ],
    );
  }
}
