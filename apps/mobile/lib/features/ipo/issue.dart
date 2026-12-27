import 'dart:async';
import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../design/theme.dart';
import 'data.dart';
import 'desk.dart' show planSheet;
import 'kit.dart';
import 'look.dart';
import 'sheets.dart';

/// One IPO (spec 0035 §12): the gain, is it worth it, the research, my round, and the dates.
class IpoIssueScreen extends ConsumerWidget {
  const IpoIssueScreen({super.key, required this.id});
  final String id;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(ipoGetProvider('/ipo/issues/$id')).value;
    final d = v == null ? null : mapOf(v);
    return IpoSubPage(
      docked: true,
      title: d?['name'] as String? ?? 'IPO',
      path: '/ipo/issues/$id',
      actions: [
        if (d != null) ...[
          HeadIcon(
            LucideIcons.star,
            d['starred'] == true ? 'Starred' : 'Star it',
            () => ipoDo(context, (api) => api.put<dynamic>('/ipo/issues/$id/star', {'on': d['starred'] != true})),
            color: d['starred'] == true ? context.orv.withModule('ipo').c.accentInk : null,
          ),
          HeadIcon(LucideIcons.share2, 'Share', () => openUrl(context, _share(d))),
        ],
      ],
      builder: (context, data) {
        final d = mapOf(data);
        return [_Gain(d), _Worth(d), _Research(d), _Round(d), _Dates(d), _More(d)];
      },
    );
  }
}

/// A line about it for a chat of my choosing.
String _share(J d) {
  final lot = lotOf(d);
  final text = [
    d['name'],
    if (d['priceMax'] != null) '₹${d['priceMax']} a share${lot == null ? '' : ', 1 lot ${rupees(lot)}'}',
    if (d['openDate'] != null && d['closeDate'] != null)
      'bids ${dayRange(d['openDate'] as String, d['closeDate'] as String)}',
    if (d['gmp'] != null) 'GMP ₹${d['gmp']} (unofficial)',
  ].join(' · ');
  return 'https://wa.me/?text=${Uri.encodeComponent(text)}';
}

// ------------------------------------------------------------------ the gain

class _Gain extends ConsumerWidget {
  const _Gain(this.d);
  final J d;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final now = nowOf(ref);
    final e = d['estimate'] as J?;
    final s = d['subscription'] as J?;
    final listed = d['status'] == 'listed' && d['listingGainPct'] != null;
    final gain = (listed ? d['listingGainPct'] : e?['gainPct']) as num?;
    final lot = lotOf(d);
    final src = rowsOf((d['gmpSources'] as J?)?['sources']);
    final at = s?['updatedAt'] as String?;
    final odds = rowsOf(d['odds']).where((o) => o['category'] == 'retail').firstOrNull;
    final p = odds?['chance'] as num?;
    final words = [
      if (listed)
        d['listingPrice'] == null ? null : 'Listed at ₹${d['listingPrice']}'
      else if (e != null)
        'Likely ${pct(e['low'] as num, sign: false)} to ${pct(e['high'] as num, sign: false)}',
      [
        if (d['gmp'] != null) 'GMP ₹${d['gmp']}${src.length > 1 ? ' from ${src.length} sources' : ''}',
        if (s?['total'] != null)
          '${times(s!['total'] as num)} subscribed${at != null && d['status'] == 'open' ? ' at ${clockTime(at)}' : ''}',
      ].join(', '),
    ].whereType<String>().where((x) => x.isNotEmpty).join('. ');
    return IpoCard(
      label: 'Estimated listing gain',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              CompanyTile(d['name'] as String, logo: d['logo'] as String?, size: 44),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(d['name'] as String, style: ipoText(l, 16, w: FontWeight.w600)),
                    Text(
                      [
                        if (d['type'] == 'sme') 'SME',
                        d['priceMax'] == null ? 'price soon' : '₹${d['priceMax']}',
                        if (d['lotSize'] != null) 'lot ${d['lotSize']}',
                        if (lot != null) rupees(lot),
                        if (d['issueSizeCr'] != null) crore(d['issueSizeCr'] as num),
                      ].join(' · '),
                      style: ipoText(l, 13, c: l.c.text2),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          Hero36(
            listed ? 'Listing gain' : 'Estimated listing gain',
            gain == null ? 'Not yet' : pct(gain),
            tone: gain == null
                ? 'dim'
                : gain >= 0
                ? 'good'
                : 'warn',
          ),
          const SizedBox(height: 4),
          Text(words.isEmpty ? 'Comes with the first GMP.' : '$words.', style: ipoText(l, 13, c: l.c.text2)),
          if (e != null && !listed) ...[const SizedBox(height: 18), _Range(e)],
          const SizedBox(height: 14),
          Pair([
            FigureTile(
              'Retail',
              s?['retail'] == null ? 'not yet' : times(s!['retail'] as num),
              sub: at == null ? 'once bids come in' : ago(at, now),
            ),
            FigureTile(
              'Allot odds',
              p == null || p <= 0
                  ? 'not yet'
                  : p >= 0.95
                  ? 'Sure'
                  : '1 in ${math.max(2, (1 / p).round())}',
              sub: 'per account',
            ),
          ]),
        ],
      ),
    );
  }
}

class _Range extends StatelessWidget {
  const _Range(this.e);
  final J e;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final gain = (e['gainPct'] as num).toDouble();
    final low = (e['low'] as num).toDouble(), high = (e['high'] as num).toDouble();
    final top = math.max(10, ((math.max(high, gain) * 1.4) / 10).ceil() * 10).toDouble();
    final bottom = math.min(0, (low / 10).floor() * 10).toDouble();
    double x(double p) => ((p - bottom) / (top - bottom)).clamp(0, 1);
    Text mark(double p) => Text(pct(p, sign: false), style: ipoText(l, 12, c: l.c.text3));
    return Column(
      children: [
        Semantics(
          label:
              'Estimated listing gain ${pct(gain)}, likely between ${pct(low, sign: false)} and ${pct(high, sign: false)}',
          child: SizedBox(
            height: 28,
            child: LayoutBuilder(
              builder: (context, box) {
                final w = box.maxWidth;
                Widget bar(double top, double h, Color c, double from, double to) => Positioned(
                  left: from,
                  width: math.max(0, to - from),
                  top: top,
                  height: h,
                  child: DecoratedBox(
                    decoration: BoxDecoration(color: c, borderRadius: BorderRadius.circular(h)),
                  ),
                );
                return Stack(
                  clipBehavior: Clip.none,
                  children: [
                    bar(12, 4, l.dark ? l.c.line : l.c.sunken, 0, w),
                    bar(10, 8, chartColour(l, 'range'), x(low) * w, x(high) * w),
                    Positioned(
                      left: x(gain) * w - 9,
                      top: 5,
                      child: Container(
                        width: 18,
                        height: 18,
                        decoration: BoxDecoration(
                          color: l.c.success,
                          shape: BoxShape.circle,
                          border: Border.all(color: l.c.surface, width: 3),
                        ),
                      ),
                    ),
                  ],
                );
              },
            ),
          ),
        ),
        ExcludeSemantics(
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [mark(bottom), mark(low), mark(high), mark(top)],
          ),
        ),
      ],
    );
  }
}

// ------------------------------------------------------------------ worth it

class _Worth extends StatefulWidget {
  const _Worth(this.d);
  final J d;
  @override
  State<_Worth> createState() => _WorthState();
}

class _WorthState extends State<_Worth> {
  int? _picked;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final w = widget.d['worth'] as J?;
    final steps = rowsOf(w?['steps']);
    if (w == null || steps.isEmpty) {
      return const IpoCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            CardHead('Worth it?', gap: 6),
            Nothing('Once there’s a GMP: what each number of accounts would leave you after every cost.'),
          ],
        ),
      );
    }
    final all = ((w['all'] as J)['accounts'] as num).toInt(), ready = ((w['ready'] as J)['accounts'] as num).toInt();
    final n = (_picked ?? (w['verdict'] == 'ready' ? ready : all)).clamp(1, steps.length);
    final s = steps[n - 1];
    final net = s['net'] as num, card = s['cardCost'] as num, shares = s['shares'] as num;
    final retail = w['retail'] as num?;
    Widget step(IconData icon, String label, int to) => Semantics(
      container: true,
      button: true,
      enabled: to >= 1 && to <= steps.length,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: to >= 1 && to <= steps.length ? () => setState(() => _picked = to) : null,
        child: Opacity(
          opacity: to >= 1 && to <= steps.length ? 1 : 0.45,
          child: Container(
            width: 44,
            height: 44,
            decoration: ShapeDecoration(
              color: l.c.surface,
              shape: ipoShape(OrvTokens.radiusSm, side: BorderSide(color: l.c.lineStrong)),
            ),
            child: Icon(icon, size: 16, color: l.c.text),
          ),
        ),
      ),
    );
    return IpoCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          CardHead(
            'Worth it?',
            sub:
                'At the estimated gain${retail == null ? '' : ', if retail ends near ${times((retail * 10).round() / 10)}'}',
            gap: 14,
          ),
          Row(
            children: [
              Expanded(child: Text('Accounts applying', style: ipoText(l, 14))),
              step(LucideIcons.minus, 'One fewer', n - 1),
              SizedBox(
                width: 48,
                child: Semantics(
                  liveRegion: true,
                  child: Text(
                    '$n',
                    textAlign: TextAlign.center,
                    style: ipoText(l, 20, w: FontWeight.w600),
                  ),
                ),
              ),
              step(LucideIcons.plus, 'One more', n + 1),
            ],
          ),
          const SizedBox(height: 12),
          Container(
            decoration: BoxDecoration(
              border: Border(top: BorderSide(color: l.c.line)),
            ),
            child: Rows([
              Line(
                'Expected allotments',
                sub: 'at least one: ${chance(s['atLeastOne'] as num)}',
                value: (s['allotments'] as num).toStringAsFixed(1),
              ),
              Line('Gain at ${pct(w['gainPct'] as num)}', value: rupees(s['gain'] as num)),
              Line(
                'Card cash cost',
                sub: card > 0 ? 'for money people don’t hold' : 'people hold enough',
                value: card > 0 ? rupees(-card) : '₹0',
                tone: card > 0 ? 'warn' : 'dim',
              ),
              Line(
                'Partners’ shares',
                sub: 'by their rules',
                value: shares > 0 ? rupees(-shares) : '₹0',
                tone: shares > 0 ? 'warn' : 'dim',
              ),
            ], pad: 7),
          ),
          const SizedBox(height: 6),
          Verdict(
            net <= 0
                ? 'Skip'
                : n == all
                ? 'Apply with all'
                : n == ready
                ? 'Ready partners only'
                : 'Apply with $n',
            rupees(net, plus: net > 0),
            sub: 'Expected profit for you',
            tone: net > 0 ? 'good' : 'warn',
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ research

class _Research extends StatelessWidget {
  const _Research(this.d);
  final J d;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final r = d['research'] as J?;
    final paper = d['abridgedUrl'] as String?;
    if (r == null) {
      return IpoCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const CardHead('Research', sub: 'Read it, then decide. Not advice.', gap: 10),
            Nothing(
              paper != null
                  ? 'ORVYN reads the prospectus and the news, and gives every line its source.'
                  : 'Comes once the offer document is filed with SEBI.',
            ),
            if (paper != null) ...[
              const SizedBox(height: 8),
              Act(
                'Read it for me',
                look: 'soft',
                icon: LucideIcons.sparkles,
                onTap: () => ipoDo(context, (api) => api.post<dynamic>('/ipo/issues/${d['id']}/research')),
              ),
            ],
          ],
        ),
      );
    }
    final sources = rowsOf(r['sources']);
    final risks = rowsOf(r['risks']);
    final g = growthOf(rowsOf(r['financials']));
    (String, int)? cited(String k) {
      final c = r[k] as J?;
      return c == null ? null : (c['text'] as String, (c['src'] as num).toInt());
    }

    final rows = [
      ('What it does', cited('about')),
      ('Growth', g),
      ('Price', cited('valuation')),
      ('The money', cited('offer')),
      ('Anchors', cited('anchors')),
    ].where((x) => x.$2 != null).toList();
    final used = {for (final x in rows) x.$2!.$2};
    final news = sources
        .skip(1)
        .where(
          (s) =>
              !used.contains(s['n']) && !RegExp('RHP|prospectus', caseSensitive: false).hasMatch(s['label'] as String),
        )
        .take(2)
        .toList();
    InlineSpan cite(J s) => WidgetSpan(alignment: PlaceholderAlignment.middle, child: _Cite(s));
    J? src(int n) => sources.where((s) => s['n'] == n).firstOrNull;
    final n = sources.length - 1;
    return IpoCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          CardHead(
            'Research',
            aside: IpoChip('AI, read the RHP${n > 0 ? ' and ${count(n, 'article')}' : ''}', tone: 'accent'),
            sub: 'Read it, then decide. Not advice.',
            gap: 14,
          ),
          for (final (i, x) in rows.indexed)
            Padding(
              padding: EdgeInsets.only(top: i == 0 ? 0 : 10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(x.$1, style: ipoText(l, 13.5, c: l.c.text2, h: 1.45)),
                  const SizedBox(height: 2),
                  Text.rich(
                    TextSpan(
                      children: [
                        TextSpan(text: '${x.$2!.$1} '),
                        if (src(x.$2!.$2) case final s?) cite(s),
                      ],
                    ),
                    style: ipoText(l, 13.5, h: 1.45),
                  ),
                ],
              ),
            ),
          if (risks.isNotEmpty) ...[
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              decoration: ShapeDecoration(color: l.c.warningSoft, shape: ipoShape(OrvTokens.radiusMd)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Risks it names first',
                    style: ipoText(l, 13, w: FontWeight.w600, c: l.c.warning),
                  ),
                  const SizedBox(height: 4),
                  for (final (i, c) in risks.indexed)
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SizedBox(width: 18, child: Text('${i + 1}.', style: ipoText(l, 13, h: 1.5))),
                        Expanded(child: Text(c['text'] as String, style: ipoText(l, 13, h: 1.5))),
                      ],
                    ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 12),
          Text.rich(
            TextSpan(
              children: [
                if (news.isNotEmpty) ...[
                  const TextSpan(text: 'News: '),
                  for (final s in news) ...[cite(s), const TextSpan(text: ' ')],
                  const TextSpan(text: '· '),
                ],
                TextSpan(text: 'Read on ${dayMonth(r['at'] as String)}'),
              ],
            ),
            style: ipoText(l, 12.5, c: l.c.text2, h: 1.6),
          ),
        ],
      ),
    );
  }
}

class _Cite extends StatelessWidget {
  const _Cite(this.s);
  final J s;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final url = s['url'] as String?;
    return Semantics(
      container: true,
      link: true,
      label: s['label'] as String,
      excludeSemantics: true,
      child: GestureDetector(
        onTap: url == null ? null : () => openUrl(context, url),
        child: Container(
          height: 22,
          constraints: const BoxConstraints(maxWidth: 240),
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: ShapeDecoration(
            shape: StadiumBorder(side: BorderSide(color: l.c.line)),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(LucideIcons.fileText, size: 11, color: l.c.text2),
              const SizedBox(width: 4),
              Flexible(
                child: Text(
                  s['label'] as String,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: ipoText(l, 11.5, c: l.c.text2, h: 1.2),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ my round

class _Round extends ConsumerWidget {
  const _Round(this.d);
  final J d;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final id = d['id'] as String;
    final v = ref.watch(ipoGetProvider('/ipo/issues/$id/round'));
    if (!v.hasValue && !v.hasError) return const IpoBlank(260);
    final r = v.value == null ? null : mapOf(v.value)['round'] as J?;
    final bidding = d['status'] == 'open' || d['status'] == 'upcoming';
    void mine() => showIpoSheet<void>(context, (_) => MeSheet(issueId: id));
    if (r == null) {
      return IpoCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const CardHead('My round', gap: 6),
            Nothing(bidding ? 'Plan it fills the round from how each person works.' : 'You had no round for this one.'),
            const SizedBox(height: 8),
            Pair([
              if (bidding) Act('Plan it', look: 'pri', onTap: () => planSheet(context, d)),
              Act(d['decision'] == null ? 'Only me' : 'My application', onTap: mine),
            ]),
          ],
        ),
      );
    }
    final bar = r['bar'] as J;
    final round = bar['id'] as String;
    final me = myName(ref);
    final notIn = rowsOf(r['notIn']);
    final names = [for (final x in notIn) '${firstName(x['name'] as String)} (${x['why']})'];
    final left = (bar['left'] as num? ?? 0).toInt();
    final rows = rowsOf(r['rows']);
    return IpoCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          CardHead(
            'My round',
            aside: Text(count((bar['people'] as num).toInt(), 'person', 'people'), style: ipoText(l, 13, c: l.c.text2)),
          ),
          RoundBarView(bar),
          const SizedBox(height: 8),
          Rows([
            for (final x in rows)
              _RoundRow(
                x,
                me: me,
                onTap: x['partnerId'] == null
                    ? mine
                    : () => showIpoSheet<void>(
                        context,
                        (_) => RoundPersonSheet(
                          roundId: round,
                          partnerId: x['partnerId'] as String,
                          name: x['name'] as String,
                        ),
                      ),
                onSend: () => showIpoSheet<void>(
                  context,
                  (_) => SendSheet(
                    partnerId: x['partnerId'] as String,
                    name: x['name'] as String,
                    upi: x['upi'] as String? ?? '',
                    amountMinor: x['sendMinor'] as num,
                    roundId: round,
                    roundName: d['name'] as String,
                  ),
                ),
              ),
          ], pad: 10),
          if (names.isNotEmpty)
            Container(
              padding: const EdgeInsets.only(top: 8),
              decoration: BoxDecoration(
                border: Border(top: BorderSide(color: l.c.line)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      'Not in this round: ${names.take(3).join(', ')}${names.length > 3 ? ' and ${names.length - 3} more' : ''}',
                      style: ipoText(l, 13, c: l.c.text2),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Act(
                    'Add',
                    size: 32,
                    icon: LucideIcons.plus,
                    onTap: () => showIpoSheet<void>(context, (_) => AddToRoundSheet(roundId: round, people: notIn)),
                  ),
                ],
              ),
            ),
          if (left > 0 && bidding) ...[
            const SizedBox(height: 10),
            Act(
              'Ask the $left left',
              look: 'soft',
              icon: LucideIcons.messageCircle,
              wide: true,
              onTap: () => showIpoSheet<void>(context, (_) => QueueSheet(roundId: round)),
            ),
          ],
          if (!bidding) ...[
            const SizedBox(height: 10),
            Act('Allotment', look: 'soft', wide: true, onTap: () => unawaited(context.push('/ipo/$id/allotment'))),
          ],
        ],
      ),
    );
  }
}

class _RoundRow extends StatelessWidget {
  const _RoundRow(this.x, {required this.me, required this.onTap, required this.onSend});
  final J x;
  final String me;
  final VoidCallback onTap;
  final VoidCallback onSend;
  @override
  Widget build(BuildContext context) {
    final self = x['partnerId'] == null;
    final chip = x['chip'] as J;
    final send = x['sendMinor'] as num? ?? 0;
    final forName = x['forName'] as String?;
    return Line(
      self ? meWords(me) : x['name'] as String,
      lead: PersonTile(self ? (me.isEmpty ? 'Me' : me) : x['name'] as String, size: 36, me: self),
      sub: x['sub'] as String?,
      tag: forName == null ? null : IpoChip('for ${firstName(forName)}', tone: 'accent', small: true),
      onTap: onTap,
      end: send > 0 && !self
          ? Act('Send ${inr(send)}', look: 'pri', size: 32, onTap: onSend)
          : ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 150),
              child: IpoChip(chip['text'] as String, tone: chip['tone'] as String?),
            ),
    );
  }
}

// ------------------------------------------------------------------ dates, and the rest folded away

class _Dates extends ConsumerWidget {
  const _Dates(this.d);
  final J d;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final now = nowOf(ref);
    final steps = [
      ('Opens', d['openDate']),
      ('Closes', d['closeDate']),
      ('Allotment', d['allotmentDate']),
      ('Refunds', d['refundDate']),
      ('In demat', (d['details'] as J?)?['creditToDematDate']),
      (d['status'] == 'listed' ? 'Listed' : 'Lists', d['listingDate']),
    ].where((x) => x.$2 != null).toList();
    if (steps.isEmpty) return const SizedBox.shrink();
    final next = steps.indexWhere((x) => daysTo(x.$2! as String, now) >= (x.$1 == 'Opens' ? 1 : 0));
    Widget one(int n) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          height: 6,
          margin: const EdgeInsets.only(bottom: 6),
          decoration: BoxDecoration(
            color: next == -1 || n < next
                ? l.c.success
                : n == next
                ? l.c.warning
                : (l.dark ? l.c.line : l.c.sunken),
            borderRadius: BorderRadius.circular(6),
          ),
        ),
        Text(steps[n].$1, style: ipoText(l, 12, c: l.c.text2)),
        Text(
          '${dayMonth(steps[n].$2! as String)}${steps[n].$1 == 'Closes' ? ', 5 pm' : ''}',
          style: ipoText(l, 12, w: FontWeight.w600),
        ),
      ],
    );
    return IpoCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const CardHead('Dates'),
          for (var i = 0; i < steps.length; i += 3)
            Padding(
              padding: EdgeInsets.only(top: i == 0 ? 0 : 10),
              child: Row(
                children: [
                  for (var k = i; k < i + 3; k++) ...[
                    if (k > i) const SizedBox(width: 4),
                    Expanded(child: k < steps.length ? one(k) : const SizedBox.shrink()),
                  ],
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _More extends StatefulWidget {
  const _More(this.d);
  final J d;
  @override
  State<_More> createState() => _MoreState();
}

class _MoreState extends State<_More> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final d = widget.d;
    final x = d['details'] as J?;
    final reg = x?['registrar'] as J?;
    final managers = (x?['leadManagers'] as List?)?.cast<String>() ?? const [];
    Widget fact(String k, String v, {String? url}) => Semantics(
      link: url != null,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: url == null ? null : () => openUrl(context, url),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 110,
              child: Text(k, style: ipoText(l, 13, c: l.c.text2)),
            ),
            Expanded(child: Text(v, style: ipoText(l, 13))),
            if (url != null) Icon(LucideIcons.externalLink, size: 13, color: l.c.text2),
          ],
        ),
      ),
    );
    return IpoCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            container: true,
            button: true,
            expanded: _open,
            label: 'Odds, papers and figures',
            excludeSemantics: true,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => setState(() => _open = !_open),
              child: Row(
                children: [
                  Expanded(
                    child: Text('Odds, papers and figures', style: ipoText(l, 14, w: FontWeight.w500)),
                  ),
                  AnimatedRotation(
                    turns: _open ? 0.5 : 0,
                    duration: OrvTokens.durationFast,
                    child: Icon(LucideIcons.chevronDown, size: 18, color: l.c.text2),
                  ),
                ],
              ),
            ),
          ),
          if (_open) ...[
            const SizedBox(height: 12),
            _Demand(d),
            Rows([
              for (final o in rowsOf(d['odds']))
                fact(
                  o['category'] == 'retail' ? 'Retail odds' : 'Small HNI odds',
                  '${chance(o['chance'] as num?)} an application · ${rupees(o['minAmount'] as num)}',
                ),
              if (d['faceValue'] != null) fact('Face value', '₹${d['faceValue']}'),
              if (d['saleType'] != null) fact('The offer', d['saleType'] as String),
              if (d['listingOn'] != null) fact('Lists on', d['listingOn'] as String),
              if (d['cmp'] != null) fact('Price now', rupees(d['cmp'] as num)),
              if (managers.isNotEmpty) fact('Lead managers', managers.join(', ')),
              if (reg != null) fact('Registrar', reg['name'] as String, url: reg['statusPage'] as String?),
              if (d['abridgedUrl'] != null) fact('Paper', 'Abridged prospectus', url: d['abridgedUrl'] as String),
              if (d['rhpUrl'] != null) fact('Paper', 'Full RHP', url: d['rhpUrl'] as String),
              for (final doc in rowsOf(x?['documents']))
                fact('Paper', doc['label'] as String, url: doc['url'] as String),
              if (d['sourceUrl'] != null) fact('Data from', '${d['source']}', url: d['sourceUrl'] as String),
            ], pad: 8),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              children: [
                Act(
                  'Type figures',
                  size: 34,
                  icon: LucideIcons.pencilLine,
                  onTap: () => showIpoSheet<void>(context, (_) => FiguresSheet(d: d)),
                ),
                if ((d['manual'] as List? ?? const []).isNotEmpty)
                  Act(
                    'Back to the feed',
                    look: 'ghost',
                    size: 34,
                    icon: LucideIcons.rotateCcw,
                    onTap: () => ipoDo(context, (api) => api.delete<dynamic>('/ipo/issues/${d['id']}/figures')),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

/// How many times each category is subscribed.
class _Demand extends StatelessWidget {
  const _Demand(this.d);
  final J d;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final s = d['subscription'] as J?;
    if (s == null) return const SizedBox.shrink();
    final split = s['snii'] != null || s['bnii'] != null;
    final rows = [
      ('QIB', s['qib']),
      if (split) ('NII, big', s['bnii']) else ('NII', s['nii']),
      if (split) ('NII, small', s['snii']),
      ('Retail', s['retail']),
      ('Employee', s['employee']),
      ('Shareholder', s['shareholder']),
    ].where((x) => x.$2 != null).map((x) => (x.$1, (x.$2! as num).toDouble())).toList();
    if (rows.isEmpty) return const SizedBox.shrink();
    final top = rows.map((x) => x.$2).fold(1.0, math.max);
    final apps = (s['applications'] as J?)?['total'] ?? (s['applications'] as J?)?['retail'];
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (final (k, v) in rows)
            Padding(
              padding: const EdgeInsets.only(bottom: 9),
              child: Row(
                children: [
                  SizedBox(
                    width: 86,
                    child: Text(k, style: ipoText(l, 13, c: l.c.text2)),
                  ),
                  Expanded(
                    child: Container(
                      height: 10,
                      alignment: Alignment.centerLeft,
                      decoration: BoxDecoration(
                        color: l.dark ? l.c.line : l.c.sunken,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: FractionallySizedBox(
                        widthFactor: math.max(0.03, v / top),
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            color: k == 'Retail' ? l.c.accentFill : chartColour(l, 'asked'),
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: const SizedBox.expand(),
                        ),
                      ),
                    ),
                  ),
                  SizedBox(
                    width: 58,
                    child: Text(
                      times(v),
                      textAlign: TextAlign.right,
                      style: ipoText(l, 13, w: FontWeight.w600),
                    ),
                  ),
                ],
              ),
            ),
          Text(
            [
              if (s['total'] != null) 'Total ${times(s['total'] as num)}',
              if (apps != null) '${lakh(apps as num)} applications',
              if ((d['manual'] as List? ?? const []).contains('subscription')) 'typed in by you',
            ].join(' · '),
            style: ipoText(l, 12.5, c: l.c.text2),
          ),
        ],
      ),
    );
  }
}

/// Where a round's link lands: its IPO's page.
class IpoRoundLink extends ConsumerWidget {
  const IpoRoundLink({super.key, required this.id});
  final String id;
  @override
  Widget build(BuildContext context, WidgetRef ref) => IpoSubPage(
    title: 'IPO',
    path: '/ipo/pool/rounds/$id',
    builder: (context, data) {
      final issue = (mapOf(data)['issue'] as J)['id'] as String;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (context.mounted) context.pushReplacement('/ipo/$issue');
      });
      return const [IpoBlank(170), IpoBlank(210)];
    },
  );
}
