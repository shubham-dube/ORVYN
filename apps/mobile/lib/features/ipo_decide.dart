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
import 'common.dart' show PageTitle;

// ------------------------------------------------------------------ decide (spec 0035 §8)

typedef J = Map<String, dynamic>;

const worthWord = {'all': 'Apply with all', 'ready': 'Apply with Ready only', 'skip': 'Skip'};

String _rs(num n) {
  final s = n.abs().round().toString();
  final grouped = s.length <= 3
      ? s
      : '${s.substring(0, s.length - 3).replaceAllMapped(RegExp(r'\B(?=(\d{2})+(?!\d))'), (_) => ',')},${s.substring(s.length - 3)}';
  return '${n < 0 ? '−' : ''}₹$grouped';
}

String signedPct(num n) => '${n >= 0 ? '+' : '−'}${n.abs().toStringAsFixed(1)}%';

String thisMonth([DateTime? now]) {
  final n = now ?? DateTime.now();
  return '${n.year}-${n.month.toString().padLeft(2, '0')}';
}

String shiftMonth(String m, int by) {
  final p = m.split('-').map(int.parse).toList();
  final d = DateTime.utc(p[0], p[1] + by);
  return '${d.year}-${d.month.toString().padLeft(2, '0')}';
}

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
String monthName(String m) => '${_months[int.parse(m.substring(5, 7)) - 1]} ${m.substring(0, 4)}';
String _day(String? d) =>
    d == null ? '—' : '${int.parse(d.substring(8, 10))} ${_months[int.parse(d.substring(5, 7)) - 1]}';

/// The days money changes, each as a share of the peak (0–1).
List<({String day, int outMinor, double share, bool peak})> outBars(J m) {
  final peak = (m['peakMinor'] as num).toInt();
  final days = [for (final d in m['days'] as List) d as J];
  return [
    for (var i = 0; i < days.length; i++)
      if (i == 0 || days[i]['outMinor'] != days[i - 1]['outMinor'])
        (
          day: days[i]['day'] as String,
          outMinor: (days[i]['outMinor'] as num).toInt(),
          share: (days[i]['outMinor'] as num) / (peak < 1 ? 1 : peak),
          peak: days[i]['day'] == m['peakDay'],
        ),
  ];
}

String cashLine(J m) {
  if ((m['issues'] as List).isEmpty) return 'Nothing to apply for this month yet.';
  final card = (m['cardCashMinor'] as num).toInt();
  if (card <= 0) {
    return 'You have enough: ${formatMoney((m['peakMinor'] as num).toInt())} out at the peak, '
        '${formatMoney((m['haveMinor'] as num).toInt())} at hand.';
  }
  final by = m['cardCashBy'] as String?;
  return '${formatMoney(card)} short at the peak${by == null ? '' : ' on ${_day(by)}'}: card cash at about '
      '${m['feePct']}% costs ${formatMoney((m['cardCostMinor'] as num).toInt())}.';
}

class WorthCard extends StatelessWidget {
  const WorthCard({super.key, required this.w});
  final J w;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final all = w['all'] as J;
    final ready = w['ready'] as J;
    Widget row(String k, String a, String b, {bool head = false}) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        children: [
          Expanded(flex: 5, child: Text(k, style: OrvText.muted(l).copyWith(fontSize: 12))),
          Expanded(
            flex: 3,
            child: Text(
              a,
              textAlign: TextAlign.right,
              style: head ? OrvText.muted(l).copyWith(fontSize: 12) : OrvText.body(l).copyWith(fontSize: 13),
            ),
          ),
          Expanded(
            flex: 3,
            child: Text(
              b,
              textAlign: TextAlign.right,
              style: head ? OrvText.muted(l).copyWith(fontSize: 12) : OrvText.body(l).copyWith(fontSize: 13),
            ),
          ),
        ],
      ),
    );
    return Glass(
      key: const Key('ipo-worth'),
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(LucideIcons.scale, size: 16, color: l.accent),
              const SizedBox(width: 8),
              Expanded(child: Text('WORTH IT?', style: OrvText.label(l))),
              OrvBadge(worthWord[w['verdict']] ?? '', tone: w['verdict'] == 'skip' ? l.c.warning : l.c.success),
            ],
          ),
          const SizedBox(height: 6),
          Text(w['why'] as String? ?? '', style: OrvText.body(l).copyWith(fontSize: 13.5)),
          const SizedBox(height: 6),
          row('', 'All (${all['accounts']})', 'Ready (${ready['accounts']})', head: true),
          row(
            'Expected allotments',
            (all['expectedAllotments'] as num).toStringAsFixed(1),
            (ready['expectedAllotments'] as num).toStringAsFixed(1),
          ),
          row('Expected gain', _rs(all['gain'] as num), _rs(ready['gain'] as num)),
          row('Costs', _rs(all['costs'] as num), _rs(ready['costs'] as num)),
          row('Expected profit', _rs(all['profit'] as num), _rs(ready['profit'] as num)),
          const SizedBox(height: 4),
          Text('At the estimated listing; an estimate, not advice.', style: OrvText.muted(l).copyWith(fontSize: 11.5)),
        ],
      ),
    );
  }
}

class EstimateCard extends StatelessWidget {
  const EstimateCard({super.key, required this.e});
  final J e;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final g = e['gainPct'] as num;
    final acc = e['accuracy'] as J?;
    final x = e['inputs'] as J? ?? const {};
    return Glass(
      key: const Key('ipo-estimate'),
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('ESTIMATED LISTING', style: OrvText.label(l)),
          const SizedBox(height: 4),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(signedPct(g), style: OrvText.title(l).copyWith(color: g >= 0 ? l.c.success : l.c.danger)),
              const SizedBox(width: 10),
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Text(
                  '${signedPct(e['low'] as num)} to ${signedPct(e['high'] as num)}',
                  style: OrvText.muted(l).copyWith(fontSize: 13),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            (e['basis'] == 'fitted'
                    ? 'From GMP, QIB and retail demand and the Nifty’s last 5 days, fitted on ${e['n']} past IPOs.'
                    : '90% of the GMP for now: ORVYN fits its own model once it has 12 listed IPOs (${e['n']} so far).') +
                (acc == null ? '' : ' Last ${acc['n']}: within ±${acc['within']}% on average.'),
            style: OrvText.muted(l).copyWith(fontSize: 12),
          ),
          const SizedBox(height: 4),
          Text(
            'GMP ${x['gmpPct'] ?? '—'}% · QIB ${x['qib'] ?? '—'}× · retail ${x['retail'] ?? '—'}×'
            ' · Nifty 5 days ${x['market5d'] == null ? '—' : signedPct(x['market5d'] as num)}',
            style: OrvText.muted(l).copyWith(fontSize: 11.5),
          ),
        ],
      ),
    );
  }
}

/// Where the GMP comes from: each source with its figure, and the median when they disagree.
class GmpSources extends ConsumerWidget {
  const GmpSources({super.key, required this.g});
  final J g;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final list = [for (final s in g['sources'] as List) s as J];
    return Column(
      key: const Key('gmp-sources'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final s in list)
          GestureDetector(
            onTap: s['url'] == null ? null : () => ref.read(urlOpenerProvider)(Uri.parse(s['url'] as String)),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 2),
              child: Row(
                children: [
                  Expanded(child: Text(s['name'] as String, style: OrvText.muted(l).copyWith(fontSize: 12))),
                  Text('₹${s['gmp']}', style: OrvText.body(l).copyWith(fontSize: 12.5)),
                ],
              ),
            ),
          ),
        if (list.length > 1)
          Text(
            'Median ₹${g['median']}${g['disagree'] == true ? ': the sources disagree by more than 5% of the price' : ''}',
            style: OrvText.muted(l).copyWith(fontSize: 12, color: g['disagree'] == true ? l.c.warning : null),
          ),
      ],
    );
  }
}

class ResearchCard extends ConsumerStatefulWidget {
  const ResearchCard({super.key, required this.d, required this.onDone});
  final J d;
  final VoidCallback onDone;
  @override
  ConsumerState<ResearchCard> createState() => _ResearchCardState();
}

class _ResearchCardState extends ConsumerState<ResearchCard> {
  bool _busy = false;

  Future<void> _run() async {
    final toaster = Toaster.of(context);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post<dynamic>('/ipo/issues/${widget.d['id']}/research');
      widget.onDone();
    } catch (e) {
      toaster.show(
        e is ApiError && e.status != 404 ? e.message : 'Couldn’t write it now. Try again later.',
        tone: ToastTone.danger,
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final d = widget.d;
    final r = d['research'] as J?;
    final open = ref.read(urlOpenerProvider);
    final sources = [for (final s in (r?['sources'] as List? ?? const [])) s as J];
    String cite(J? c) {
      if (c == null) return '';
      return '${c['text']} [${c['src']}]';
    }

    Widget link(String label, String? url, Key key) => url == null
        ? const SizedBox.shrink()
        : GestureDetector(
            key: key,
            onTap: () => open(Uri.parse(url)),
            child: Padding(
              padding: const EdgeInsets.only(left: 10),
              child: Text(label, style: OrvText.body(l).copyWith(fontSize: 12.5, color: l.accent)),
            ),
          );

    return Glass(
      key: const Key('ipo-research'),
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(LucideIcons.sparkles, size: 16, color: l.accent),
              const SizedBox(width: 8),
              Expanded(child: Text('RESEARCH', style: OrvText.label(l))),
              link('Abridged', d['abridgedUrl'] as String?, const Key('abridged-link')),
              link('RHP', d['rhpUrl'] as String?, const Key('rhp-link')),
            ],
          ),
          const SizedBox(height: 8),
          if (r == null) ...[
            Text(
              d['abridgedUrl'] != null
                  ? 'ORVYN reads the prospectus and the news and writes a card, every line with its source.'
                  : 'Comes once the offer document is filed with SEBI.',
              style: OrvText.muted(l).copyWith(fontSize: 12.5),
            ),
            if (d['abridgedUrl'] != null) ...[
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: OrvButton(
                  key: const Key('research-run'),
                  label: _busy ? 'Reading…' : 'Research it',
                  variant: ButtonVariant.primary,
                  small: true,
                  loading: _busy,
                  onPressed: _busy ? null : _run,
                ),
              ),
            ],
          ] else ...[
            if (r['about'] != null) Text(cite(r['about'] as J), style: OrvText.body(l).copyWith(fontSize: 13.5)),
            for (final f in (r['financials'] as List? ?? const []))
              Text(
                '${(f as J)['year']}: revenue ${f['revenueCr'] == null ? '—' : '₹${f['revenueCr']} cr'}'
                ' · profit ${f['profitCr'] == null ? '—' : '₹${f['profitCr']} cr'}',
                style: OrvText.body(l).copyWith(fontSize: 12.5),
              ),
            for (final (k, v) in [('Valuation', r['valuation']), ('The offer', r['offer']), ('Anchors', r['anchors'])])
              if (v != null)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Text('$k: ${cite(v as J)}', style: OrvText.body(l).copyWith(fontSize: 13)),
                ),
            if ((r['risks'] as List? ?? const []).isNotEmpty) ...[
              const SizedBox(height: 6),
              Text('Top risks', style: OrvText.muted(l).copyWith(fontSize: 12)),
              for (final c in r['risks'] as List)
                Text('• ${cite(c as J)}', style: OrvText.body(l).copyWith(fontSize: 13)),
            ],
            const SizedBox(height: 8),
            for (final s in sources)
              GestureDetector(
                onTap: () => open(Uri.parse(s['url'] as String)),
                child: Text(
                  '[${s['n']}] ${s['label']}',
                  style: OrvText.muted(l).copyWith(fontSize: 11.5, decoration: TextDecoration.underline),
                ),
              ),
            const SizedBox(height: 4),
            Text(
              'Written by AI from these sources. To read, not advice.',
              style: OrvText.muted(l).copyWith(fontSize: 11.5),
            ),
          ],
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ the month

class IpoMonthPick extends Notifier<String> {
  @override
  String build() => thisMonth();
  void set(String m) => state = m;
}

final ipoMonthPickProvider = NotifierProvider<IpoMonthPick, String>(IpoMonthPick.new);
final ipoMonthProvider = FutureProvider.autoDispose<J>((ref) {
  final m = ref.watch(ipoMonthPickProvider);
  return ref.read(apiProvider).get<J>('/ipo/month', query: {'month': m});
});

class IpoMonthScreen extends ConsumerWidget {
  const IpoMonthScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final pick = ref.watch(ipoMonthPickProvider);
    final m = ref.watch(ipoMonthProvider).value;
    Widget stat(String k, String v, String s) => Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(k.toUpperCase(), style: OrvText.label(l).copyWith(fontSize: 10, color: l.c.text2)),
          Text(v, style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600, fontSize: 15)),
          Text(s, style: OrvText.muted(l).copyWith(fontSize: 11)),
        ],
      ),
    );
    return OrvModule(
      module: 'ipo',
      child: Scaffold(
        body: SafeArea(
          child: RefreshIndicator(
            color: l.accent,
            onRefresh: () async => ref.invalidate(ipoMonthProvider),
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
                      key: const Key('month-prev'),
                      tooltip: 'Last month',
                      icon: Icon(LucideIcons.chevronLeft, color: l.c.text2),
                      onPressed: () => ref.read(ipoMonthPickProvider.notifier).set(shiftMonth(pick, -1)),
                    ),
                    IconButton(
                      key: const Key('month-next'),
                      tooltip: 'Next month',
                      icon: Icon(LucideIcons.chevronRight, color: l.c.text2),
                      onPressed: () => ref.read(ipoMonthPickProvider.notifier).set(shiftMonth(pick, 1)),
                    ),
                  ],
                ),
                PageTitle(monthName(pick), overline: 'Plan the month'),
                if (m == null)
                  const Padding(
                    padding: EdgeInsets.all(40),
                    child: Center(child: CircularProgressIndicator()),
                  )
                else ...[
                  Glass(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            stat(
                              'Peak out',
                              formatMoney((m['peakMinor'] as num).toInt()),
                              'on ${_day(m['peakDay'] as String?)}',
                            ),
                            stat('At hand', formatMoney((m['haveMinor'] as num).toInt()), 'yours and partners’'),
                          ],
                        ),
                        const SizedBox(height: 10),
                        Row(
                          children: [
                            stat(
                              'Card cash',
                              formatMoney((m['cardCashMinor'] as num).toInt()),
                              (m['cardCashMinor'] as num) > 0
                                  ? 'costs ${formatMoney((m['cardCostMinor'] as num).toInt())}'
                                  : 'not needed',
                            ),
                            stat('Expected profit', formatMoney((m['profitMinor'] as num).toInt()), 'after costs'),
                          ],
                        ),
                        const SizedBox(height: 10),
                        Text(cashLine(m), key: const Key('month-cash'), style: OrvText.body(l).copyWith(fontSize: 13)),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                  Glass(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text('IPOS', style: OrvText.label(l)),
                        if ((m['issues'] as List).isEmpty)
                          Text(
                            'No open or upcoming IPOs in this month.',
                            style: OrvText.muted(l).copyWith(fontSize: 12.5),
                          ),
                        for (final i in m['issues'] as List)
                          InkWell(
                            key: Key('month-issue-${(i as J)['id']}'),
                            onTap: () => context.push('/ipo/${i['id']}'),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(vertical: 8),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  Row(
                                    children: [
                                      Expanded(
                                        child: Text(
                                          i['name'] as String,
                                          style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600),
                                        ),
                                      ),
                                      OrvBadge(
                                        worthWord[i['verdict']] ?? '',
                                        tone: i['verdict'] == 'skip' ? l.c.warning : l.c.success,
                                      ),
                                    ],
                                  ),
                                  Text(
                                    'Opens ${_day(i['openDate'] as String?)} · refund ${_day(i['refundDate'] as String?)}'
                                    ' · lists ${_day(i['listingDate'] as String?)} · ${i['accounts']} '
                                    '${i['accounts'] == 1 ? 'account' : 'accounts'} · ${formatMoney((i['needMinor'] as num).toInt())} out'
                                    ' · ${formatMoney((i['profitMinor'] as num).toInt())} expected'
                                    '${i['from'] == 'round' ? ' · from your round' : ''}',
                                    style: OrvText.muted(l).copyWith(fontSize: 12),
                                  ),
                                ],
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                  if ((m['days'] as List).isNotEmpty) ...[
                    const SizedBox(height: 12),
                    Glass(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text('MONEY OUT BY DAY', style: OrvText.label(l)),
                          const SizedBox(height: 6),
                          for (final b in outBars(m))
                            Padding(
                              padding: const EdgeInsets.symmetric(vertical: 3),
                              child: Row(
                                children: [
                                  SizedBox(
                                    width: 52,
                                    child: Text(_day(b.day), style: OrvText.muted(l).copyWith(fontSize: 12)),
                                  ),
                                  Expanded(
                                    child: ClipRRect(
                                      borderRadius: BorderRadius.circular(4),
                                      child: LinearProgressIndicator(
                                        value: b.share,
                                        minHeight: 8,
                                        backgroundColor: l.c.line,
                                        color: b.peak ? l.accent : l.c.text2,
                                      ),
                                    ),
                                  ),
                                  SizedBox(
                                    width: 90,
                                    child: Text(
                                      formatMoney(b.outMinor),
                                      textAlign: TextAlign.right,
                                      style: OrvText.body(l).copyWith(fontSize: 12),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                        ],
                      ),
                    ),
                  ],
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
