import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../design/theme.dart';
import 'data.dart';
import 'kit.dart';
import 'look.dart';
import 'sheets.dart';

/// The desk (spec 0035 §12): the IPO that presses most, what needs me, what's coming, and who holds money.
class IpoDeskScreen extends StatelessWidget {
  const IpoDeskScreen({super.key});
  @override
  Widget build(BuildContext context) => IpoTabPage(
    tab: 'Desk',
    path: '/ipo/desk',
    builder: (context, data) {
      final d = mapOf(data);
      final issues = rowsOf(d['issues']);
      final after = rowsOf(d['after']);
      final needs = rowsOf(d['needs']);
      final month = d['month'] as J;
      final feed = d['feed'] as J;
      return [
        if (issues.isEmpty)
          IpoCard(
            label: 'Open and upcoming',
            child: Line(
              'Nothing open right now',
              lead: const IconBox(LucideIcons.calendarDays),
              sub: feed['ready'] == true
                  ? 'The next IPO shows here once its dates are out.'
                  : 'No market feed yet. Add one by hand in IPO settings.',
            ),
          )
        else
          _Main(issues.first),
        if (needs.isNotEmpty)
          _Needs(
            needs,
            names: {
              for (final a in [...after, ...issues]) a['issueId'] ?? a['id']: a['name'] as String,
            },
          ),
        if (issues.length > 1 || after.isNotEmpty) _Coming(issues: issues.skip(1).toList(), after: after, month: month),
        _Held(d),
        if (feed['credit'] != null)
          GestureDetector(
            onTap: () => openUrl(context, feed['credit'] as String),
            child: Text(
              'Data: ${feed['name']} · GMP is unofficial · not investment advice',
              textAlign: TextAlign.center,
              style: ipoText(context.orv, 12, c: context.orv.c.text3),
            ),
          ),
      ];
    },
  );
}

Future<void> planSheet(BuildContext context, J i) =>
    showIpoSheet<void>(context, (_) => PlanSheet(issueId: i['id'] as String, name: i['name'] as String));

class _Main extends ConsumerWidget {
  const _Main(this.i);
  final J i;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final r = i['round'] as J?;
    final (moment, tone) = momentOf(i, nowOf(ref));
    final gain = (i['estimate'] as J?)?['gainPct'] as num?;
    final send = r?['send'] as J?;
    final left = (r?['left'] as num? ?? 0).toInt();
    final id = i['id'] as String;
    return IpoCard(
      label: i['name'] as String,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Semantics(
            container: true,
            button: true,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => context.push('/ipo/$id'),
              child: Row(
                children: [
                  CompanyTile(i['name'] as String, logo: i['logo'] as String?, size: 44),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(i['name'] as String, style: ipoText(l, 16, w: FontWeight.w600)),
                        Text(
                          moment,
                          style: ipoText(
                            l,
                            13,
                            w: tone == 'warn' ? FontWeight.w500 : FontWeight.w400,
                            c: tone == 'warn' ? l.c.warning : l.c.text2,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (gain != null) ...[
                    const SizedBox(width: 10),
                    IpoChip(pct(gain), tone: gain >= 0 ? 'good' : 'warn'),
                  ],
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),
          if (r != null) ...[
            RoundBarView(r),
            const SizedBox(height: 14),
          ] else if (i['line'] != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 14),
              child: Text.rich(
                TextSpan(
                  children: [
                    TextSpan(
                      text: '${(i['line'] as J)['strong']} ',
                      style: ipoText(l, 13.5, w: FontWeight.w600),
                    ),
                    TextSpan(text: (i['line'] as J)['text'] as String),
                  ],
                ),
                maxLines: 3,
                overflow: TextOverflow.ellipsis,
                style: ipoText(l, 13.5, c: l.c.text2),
              ),
            ),
          Pair([
            if (r == null) ...[
              Act('Plan it', look: 'pri', onTap: () => planSheet(context, i)),
              Act('Read it', onTap: () => unawaited(context.push('/ipo/$id'))),
            ] else ...[
              if (left > 0)
                Act(
                  'Ask the $left left',
                  icon: LucideIcons.messageCircle,
                  onTap: () => showIpoSheet<void>(context, (_) => QueueSheet(roundId: r['id'] as String)),
                )
              else
                Act('Open round', onTap: () => unawaited(context.push('/ipo/$id'))),
              if (send != null)
                Act(
                  'Send ${firstName(send['name'] as String)} ${inr(send['amountMinor'] as num)}',
                  look: 'pri',
                  onTap: () => showIpoSheet<void>(
                    context,
                    (_) => SendSheet(
                      partnerId: send['partnerId'] as String,
                      name: send['name'] as String,
                      upi: send['upi'] as String? ?? '',
                      amountMinor: send['amountMinor'] as num,
                      roundId: r['id'] as String,
                      roundName: i['name'] as String,
                    ),
                  ),
                )
              else if (left > 0)
                Act('Open round', look: 'pri', onTap: () => unawaited(context.push('/ipo/$id'))),
            ],
          ]),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ needs you

class _Needs extends StatefulWidget {
  const _Needs(this.needs, {required this.names});
  final List<J> needs;

  /// IPO names by id, for the captchas' line
  final Map<Object?, String> names;
  @override
  State<_Needs> createState() => _NeedsState();
}

class _NeedsState extends State<_Needs> {
  bool _all = false;

  @override
  Widget build(BuildContext context) {
    final sms = widget.needs.where((n) => n['kind'] == 'sms').toList();
    // payments go together: they are answered on one page
    final rows = [
      ...widget.needs.where((n) => n['kind'] == 'captcha' || n['kind'] == 'look'),
      if (sms.isNotEmpty) sms.first,
      ...widget.needs.where((n) => !const ['captcha', 'look', 'sms'].contains(n['kind'])),
    ];
    final shown = _all ? rows : rows.take(4).toList();
    return IpoCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          CardHead('Needs you', aside: IpoChip('${rows.length}')),
          Rows([for (final n in shown) _need(context, n, sms.length)]),
          if (rows.length > shown.length)
            Act(
              '${rows.length - shown.length} more',
              look: 'ghost',
              size: 34,
              onTap: () => setState(() => _all = true),
            ),
        ],
      ),
    );
  }

  Widget _need(BuildContext context, J n, int payments) {
    final kind = n['kind'] as String;
    void open() => showIpoSheet<void>(context, (_) => NeedSheet(n, page: context));
    final sms = kind == 'sms';
    // short here; the sheet behind the row says all of it
    final body = n['body'] as String;
    final stop = body.indexOf('. ');
    var title = n['title'] as String, sub = stop < 0 ? body : body.substring(0, stop);
    final ipo = widget.names[n['issueId']];
    final who = RegExp(r'^(.+) asks a captcha for (.+)\.$').firstMatch(body);
    if (kind == 'captcha' && ipo != null && who != null) {
      title = '${firstName(ipo)}: ${count((n['count'] as num).toInt(), 'captcha')}';
      sub = '${who[2]}, ${who[1]}';
    }
    return Line(
      sms ? '$payments bank SMS to file' : title,
      sub: sms ? n['title'] as String : sub,
      lead: IconBox(_icon(kind), tone: sms ? 'accent' : n['tone'] as String?),
      onTap: sms ? () => context.push('/ipo/settle') : open,
      end: switch (kind) {
        'sms' => Act('Answer', size: 34, onTap: () => unawaited(context.push('/ipo/settle'))),
        'captcha' => Act('Type', size: 34, onTap: () => unawaited(context.push('/ipo/${n['issueId']}/allotment'))),
        'look' => Act('Look', size: 34, onTap: () => unawaited(context.push('/ipo/${n['issueId']}/allotment'))),
        'own' => Act(
          'OK',
          size: 34,
          onTap: () =>
              ipoDo(context, (api) => api.post<dynamic>('/ipo/pool/applications/${n['applicationId']}/own-ok')),
        ),
        'no_answer' => Act(
          'Ask',
          size: 34,
          label: 'Ask ${n['name']} again',
          onTap: () => openRoundChat(context, n['roundId'] as String, n['partnerId'] as String, 'ask'),
        ),
        'no_id' => Act(
          'Ask',
          size: 34,
          label: 'Ask ${n['name']} for it',
          onTap: () => askForPan(context, n['partnerId'] as String, n['name'] as String),
        ),
        _ => Act('Quiet', size: 34, label: 'Quiet ${n['name']}', onTap: () => quiet(context, n, true)),
      },
    );
  }
}

IconData _icon(String kind) => switch (kind) {
  'sms' => LucideIcons.messageSquareText,
  'own' => LucideIcons.messageCircle,
  'captcha' => LucideIcons.scanText,
  'look' => LucideIcons.search,
  'no_id' => LucideIcons.idCard,
  'quiet' => LucideIcons.userMinus,
  _ => LucideIcons.clock,
};

Future<bool> quiet(BuildContext context, J n, bool agree) => ipoDo(
  context,
  (api) => api.post<dynamic>('/ipo/pool/partners/${n['partnerId']}/quiet', {'agree': agree}),
  done: agree ? '${n['name']} is Quiet now' : null,
);

/// Writes to someone for the number their allotment is checked with.
Future<bool> askForPan(BuildContext context, String partnerId, String name, {String? ipo}) {
  final router = GoRouter.of(context);
  return ipoDo(context, (api) async {
    final all = rowsOf(await api.get<List<dynamic>>('/ipo/pool/partners'));
    final phone = all.where((x) => x['id'] == partnerId).firstOrNull?['phone'] as String? ?? '';
    if (phone.isEmpty || !context.mounted) {
      unawaited(router.push('/ipo/people/$partnerId'));
      return;
    }
    await openUrl(
      context,
      waUri(
        phone,
        'Hi ${firstName(name)}, could you send me your application number${ipo == null ? '' : ' for $ipo'}? '
        'I’ll check your allotment with it.',
      ).toString(),
    );
  });
}

/// One thing that needs me, whole, with every answer it takes.
class NeedSheet extends StatelessWidget {
  const NeedSheet(this.n, {super.key, required this.page});
  final J n;
  final BuildContext page;
  @override
  Widget build(BuildContext context) {
    Future<void> then(Future<bool> work) async {
      final nav = Navigator.of(context);
      if (await work) nav.pop();
    }

    void go(String to) {
      Navigator.of(context).pop();
      unawaited(page.push(to));
    }

    final instead = n['instead'] as J?;
    final buttons = switch (n['kind']) {
      'captcha' ||
      'look' => [Act('Open allotment', look: 'pri', size: 48, onTap: () => go('/ipo/${n['issueId']}/allotment'))],
      'own' => [
        Act(
          'OK',
          look: 'pri',
          size: 48,
          onTap: () =>
              then(ipoDo(context, (api) => api.post<dynamic>('/ipo/pool/applications/${n['applicationId']}/own-ok'))),
        ),
        if (instead != null)
          Act(
            'Ask ${instead['name']} instead',
            size: 48,
            onTap: () => then(
              ipoDo(
                context,
                (api) => api.post<dynamic>('/ipo/pool/applications/${n['applicationId']}/instead', {
                  'partnerId': instead['partnerId'],
                }),
                done: '${instead['name']} is in the round',
              ),
            ),
          ),
      ],
      'no_answer' => [
        Act(
          'Ask again',
          look: 'pri',
          size: 48,
          icon: LucideIcons.messageCircle,
          onTap: () => then(openRoundChat(context, n['roundId'] as String, n['partnerId'] as String, 'ask')),
        ),
        Act('Quiet them', size: 48, onTap: () => then(quiet(context, n, true))),
      ],
      'no_id' => [
        Act(
          'Ask on WhatsApp',
          look: 'pri',
          size: 48,
          icon: LucideIcons.messageCircle,
          onTap: () => then(askForPan(context, n['partnerId'] as String, n['name'] as String)),
        ),
        Act(
          'Type it in',
          size: 48,
          onTap: () {
            Navigator.of(context).pop();
            unawaited(
              showIpoSheet<void>(page, (_) => IdsSheet(partnerId: n['partnerId'] as String, name: n['name'] as String)),
            );
          },
        ),
      ],
      _ => [
        Act('Quiet them', look: 'pri', size: 48, onTap: () => then(quiet(context, n, true))),
        Act('Not now', size: 48, onTap: () => then(quiet(context, n, false))),
      ],
    };
    return IpoSheet(
      title: n['title'] as String,
      sub: n['body'] as String,
      children: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final (i, b) in buttons.indexed) ...[if (i > 0) const SizedBox(height: 8), b],
          ],
        ),
      ],
    );
  }
}

// ------------------------------------------------------------------ coming, and who holds money

class _Coming extends ConsumerWidget {
  const _Coming({required this.issues, required this.after, required this.month});
  final List<J> issues;
  final List<J> after;
  final J month;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final now = nowOf(ref);
    final peak = month['peakDay'] as String?;
    // the IPO whose money the card cash is for: one that is out on the peak day and hasn't opened yet
    final forCash = (month['cardCashMinor'] as num? ?? 0) > 0 && peak != null
        ? (rowsOf(month['issues'])
              .where(
                (i) =>
                    i['applied'] != true &&
                    (i['openDate'] as String).compareTo(peak) <= 0 &&
                    ((i['refundDate'] ?? i['closeDate'] ?? i['openDate']) as String).compareTo(peak) >= 0,
              )
              .firstOrNull?['id'])
        : null;
    Widget issue(J i) {
      final r = i['round'] as J?;
      final worth = i['worth'] as J?;
      final gain = (i['estimate'] as J?)?['gainPct'] as num? ?? i['gmpPct'] as num?;
      final id = i['id'] as String;
      final cash = id == forCash;
      final left = (r?['left'] as num? ?? 0).toInt();
      return Line(
        i['name'] as String,
        lead: CompanyTile(i['name'] as String, logo: i['logo'] as String?),
        sub: [
          momentOf(i, now).$1,
          if (gain != null) pct(gain),
          if (cash)
            'peak money'
          else if (worth != null)
            switch (worth['verdict']) {
              'all' => 'Apply with all',
              'ready' => 'Ready partners only',
              _ => 'Skip',
            },
        ].join(' · '),
        onTap: () => context.push('/ipo/$id'),
        end: cash
            ? IpoChip('Card cash', tone: 'warn', onTap: () => context.push('/ipo/month'))
            : r != null
            ? IpoChip(left > 0 ? '$left to ask' : '${r['people']} in', tone: left > 0 ? 'accent' : 'good')
            : worth != null && worth['verdict'] == 'skip'
            ? const IpoChip('Skip')
            : IpoChip('Plan', tone: 'accent', onTap: () => planSheet(context, i)),
      );
    }

    return IpoCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const CardHead('Coming'),
          Rows([
            for (final i in issues.where((i) => i['id'] != forCash)) issue(i),
            for (final a in after)
              Line(
                a['name'] as String,
                lead: CompanyTile(a['name'] as String, logo: a['logo'] as String?),
                sub: a['sub'] as String,
                onTap: () => context.push(
                  a['action'] == 'allotment' ? '/ipo/${a['issueId']}/allotment' : '/ipo/${a['issueId']}',
                ),
                end: a['chip'] == null
                    ? null
                    : IpoChip((a['chip'] as J)['text'] as String, tone: (a['chip'] as J)['tone'] as String?),
              ),
            for (final i in issues.where((i) => i['id'] == forCash)) issue(i),
          ]),
        ],
      ),
    );
  }
}

class _Held extends StatelessWidget {
  const _Held(this.d);
  final J d;
  @override
  Widget build(BuildContext context) {
    final theirs = (d['stats'] as J)['withPeopleMinor'] as num;
    final mine = rowsOf(d['iHold']);
    return IpoCard(
      onTap: () => context.push('/ipo/settle'),
      child: Line(
        theirs > 0 ? 'People hold ${inr(theirs)} of yours' : 'Nobody holds your money',
        sub: mine.isEmpty
            ? 'You hold nobody’s'
            : 'You hold ${and([for (final x in mine.take(2)) '${firstName(x['name'] as String)}’s ${inr(x['amountMinor'] as num)}'])}',
        lead: const IconBox(LucideIcons.users, tone: 'accent'),
        chevron: true,
      ),
    );
  }
}
