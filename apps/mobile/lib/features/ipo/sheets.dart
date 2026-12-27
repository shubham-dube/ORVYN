import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/calendar.dart' show urlOpenerProvider;
import '../../app/state.dart';
import '../../design/controls.dart';
import '../../design/theme.dart';
import '../../design/toast.dart';
import 'data.dart';
import 'kit.dart';
import 'look.dart';

num? _n(TextEditingController c) => num.tryParse(c.text.replaceAll(RegExp(r'[₹,\s]'), ''));
String _plain(num n) => n == n.roundToDouble() ? '${n.round()}' : n.toStringAsFixed(2);

// ------------------------------------------------------------------ money

/// Send money to someone (spec 0035 §2). ORVYN never pays: the UPI app opens with everything filled in, and the money
/// is written down only once I say it's sent.
class SendSheet extends ConsumerStatefulWidget {
  const SendSheet({
    super.key,
    required this.partnerId,
    required this.name,
    required this.upi,
    required this.amountMinor,
    this.roundId,
    this.roundName,
  });
  final String partnerId;
  final String name;
  final String upi;
  final num amountMinor;
  final String? roundId;
  final String? roundName;
  @override
  ConsumerState<SendSheet> createState() => _SendSheetState();
}

class _SendSheetState extends ConsumerState<SendSheet> {
  late final _amount = TextEditingController(text: _plain(widget.amountMinor / 100))..addListener(_redraw);
  String? _from;
  void _redraw() => setState(() {});

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final sources = rowsOf(ref.watch(ipoGetProvider('/ipo/pool/sources')).value)
        .where((s) => s['active'] != false)
        .toList();
    final mine = sources.where((s) => s['kind'] == 'self').firstOrNull ?? sources.firstOrNull;
    final from = sources.where((s) => s['id'] == _from).firstOrNull ?? mine;
    final n = _n(_amount) ?? 0;
    final fee = (from?['feePct'] as num?) ?? 0;
    final pay = upiPayUri(
      widget.upi,
      widget.name,
      (n * 100).round(),
      widget.roundName == null ? 'IPO' : 'IPO ${widget.roundName}',
    );
    return IpoSheet(
      title: 'Send to ${firstName(widget.name)}',
      sub: '${widget.roundName == null ? '' : 'For ${widget.roundName}. '}Pay in your UPI app, then say it’s sent.',
      foot: Act(
        'I sent ${rupees(n)}',
        look: 'pri',
        size: 52,
        wide: true,
        onTap: n <= 0
            ? null
            : () async {
                final nav = Navigator.of(context);
                final ok = await ipoDo(
                  context,
                  (api) => api.post<dynamic>('/ipo/pool/ledger', {
                    'kind': 'fund',
                    'partnerId': widget.partnerId,
                    'sourceId': from?['id'],
                    'roundId': widget.roundId,
                    'amount': n,
                  }),
                  done: 'Sent ${firstName(widget.name)} ${rupees(n)}',
                );
                if (ok) nav.pop();
              },
      ),
      children: [
        IpoField(_amount, label: 'Amount (₹)', number: true),
        if (widget.upi.isEmpty)
          Nothing('No UPI ID saved for ${firstName(widget.name)}. Add it on their page.')
        else
          Line(
            widget.upi,
            lead: PersonTile(widget.name),
            sub: 'Their UPI ID',
            end: Act(
              'Copy',
              icon: LucideIcons.copy,
              size: 34,
              onTap: () {
                final toaster = Toaster.of(context);
                unawaited(
                  Clipboard.setData(ClipboardData(text: widget.upi)).then((_) {
                    toaster.show('UPI ID copied', tone: ToastTone.success);
                  }),
                );
              },
            ),
          ),
        if (pay != null)
          Act(
            'Open my UPI app',
            look: 'soft',
            icon: LucideIcons.wallet,
            wide: true,
            onTap: () async {
              final toaster = Toaster.of(context);
              var ok = false;
              try {
                ok = await ref.read(urlOpenerProvider)(pay);
              } catch (_) {
                // no app takes it
              }
              if (!ok) toaster.show('No UPI app opened. Copy the UPI ID instead.', tone: ToastTone.danger);
            },
          ),
        if (sources.length > 1)
          ChoiceField<String>(
            label: 'Paid from',
            value: from?['id'] as String?,
            options: [for (final s in sources) (s['id'] as String, s['name'] as String)],
            onChanged: (v) => setState(() => _from = v),
          ),
        if (fee > 0)
          Text(
            '${from!['name']} costs $fee%: ${inr((n * fee).round())} is added to this round’s costs.',
            style: ipoText(l, 12.5, c: l.c.text2),
          ),
      ],
    );
  }
}

/// Money I sent or got back, written down in two taps (spec 0035 §2). ORVYN never moves money.
class RecordSheet extends StatefulWidget {
  const RecordSheet({super.key, required this.record, required this.sent, this.partnerId, this.amountMinor});
  final J record;
  final bool sent;
  final String? partnerId;
  final num? amountMinor;
  @override
  State<RecordSheet> createState() => _RecordSheetState();
}

class _RecordSheetState extends State<RecordSheet> {
  late bool _sent = widget.sent;
  late String? _who = widget.partnerId;
  late num? _amount = widget.amountMinor;
  final _typed = TextEditingController();
  bool _typing = false;
  bool _picking = false;
  int _payer = 0;

  @override
  void initState() {
    super.initState();
    _typed.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _typed.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final people = rowsOf(widget.record['people']);
    final payers = rowsOf(widget.record['payers']);
    final p = people.where((x) => x['partnerId'] == _who).firstOrNull ?? people.firstOrNull;
    if (p == null) {
      return const IpoSheet(title: 'Record money', children: [Nothing('Add someone in People first.')]);
    }
    if (_picking) {
      return PickPerson(
        title: _sent ? 'Who did you send it to?' : 'Who sent it back?',
        people: [for (final x in people) (x['partnerId'] as String, x['name'] as String, null)],
        onPick: (id) => setState(() {
          _who = id;
          _amount = null;
          _typing = _picking = false;
        }),
      );
    }
    final pills = <num>{
      if (widget.amountMinor != null && widget.partnerId == p['partnerId']) widget.amountMinor!,
      ...(p['amounts'] as List).cast<num>(),
    }.take(3).toList();
    final minor = _typing ? ((_n(_typed) ?? 0) * 100).round() : (_amount ?? pills.firstOrNull ?? 0);
    final round = p['round'] as J?;
    final from = payers.isEmpty ? null : payers[_payer % payers.length];
    final other = payers.length > 1 ? payers[(_payer + 1) % payers.length] : null;
    final who = firstName(p['name'] as String);
    return IpoSheet(
      title: 'Record money',
      foot: Act(
        _sent
            ? 'Save: sent $who ${inr(minor)}${round == null ? '' : ' for ${firstName(round['name'] as String)}'}'
            : 'Save: $who returned ${inr(minor)}',
        look: 'pri',
        size: 52,
        wide: true,
        onTap: minor <= 0
            ? null
            : () async {
                final nav = Navigator.of(context);
                final ok = await ipoDo(
                  context,
                  (api) => api.post<dynamic>('/ipo/pool/ledger', {
                    'kind': _sent ? 'fund' : 'return',
                    'partnerId': p['partnerId'],
                    'sourceId': _sent ? (from?['sourceId']) : null,
                    'roundId': _sent ? (round?['id']) : null,
                    'amount': minor / 100,
                  }),
                  done: _sent ? 'Sent $who ${inr(minor)}' : 'Got ${inr(minor)} back from $who',
                );
                if (ok) nav.pop();
              },
      ),
      children: [
        Choose<bool>(
          label: 'Direction',
          value: _sent,
          options: const [(true, 'I sent'), (false, 'I got back')],
          onChanged: (v) => setState(() => _sent = v),
        ),
        Line(
          p['name'] as String,
          lead: PersonTile(p['name'] as String),
          end: Act('Change', look: 'ghost', size: 34, onTap: () => setState(() => _picking = true)),
        ),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final x in pills)
              Act(
                inr(x),
                look: !_typing && x == minor ? 'soft' : 'out',
                size: 40,
                onTap: () => setState(() {
                  _typing = false;
                  _amount = x;
                }),
              ),
            Act('Other', look: _typing ? 'soft' : 'out', size: 40, onTap: () => setState(() => _typing = true)),
          ],
        ),
        if (_typing)
          IpoField(_typed, label: 'Amount in rupees', hint: '₹', showLabel: false, number: true, autofocus: true),
        if (_sent && (round != null || from != null))
          Wrap(
            spacing: 8,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              if (round != null) ...[
                Text('For', style: ipoText(l, 13, c: l.c.text2)),
                IpoChip(round['name'] as String, tone: 'accent'),
              ],
              if (from != null) ...[
                Text('Paid by', style: ipoText(l, 13, c: l.c.text2)),
                IpoChip(from['name'] as String),
              ],
              if (other != null)
                IpoChip('${other['name']} paid', tone: 'accent', onTap: () => setState(() => _payer++)),
            ],
          ),
        if (!_sent) Text('Into your bank', style: ipoText(l, 13, c: l.c.text2)),
      ],
    );
  }
}

// ------------------------------------------------------------------ picking people

/// A searchable list of people: (id, name, a line about them).
class PickPerson extends StatefulWidget {
  const PickPerson({super.key, required this.title, this.sub, required this.people, required this.onPick, this.none});
  final String title;
  final String? sub;
  final List<(String, String, String?)>? people;
  final ValueChanged<String> onPick;
  final String? none;
  @override
  State<PickPerson> createState() => _PickPersonState();
}

class _PickPersonState extends State<PickPerson> {
  late final _q = TextEditingController()..addListener(() => setState(() {}));
  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final q = _q.text.trim().toLowerCase();
    final shown = (widget.people ?? const []).where((p) => p.$2.toLowerCase().contains(q)).toList();
    return IpoSheet(
      title: widget.title,
      sub: widget.sub,
      children: [
        IpoField(_q, label: 'Search people', hint: 'Search people', showLabel: false),
        if (widget.people == null)
          const IpoBlank(120)
        else if (shown.isEmpty)
          Nothing(widget.none ?? 'Nobody by that name.')
        else
          Rows([
            for (final p in shown) Line(p.$2, sub: p.$3, lead: PersonTile(p.$2), onTap: () => widget.onPick(p.$1)),
          ]),
      ],
    );
  }
}

/// Whose payment is it: anyone Money knows. Pops their person id.
class WhoSheet extends ConsumerWidget {
  const WhoSheet({super.key, required this.title, this.not});
  final String title;
  final String? not;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(ipoGetProvider('/money/people')).value;
    return PickPerson(
      title: 'Who is it?',
      sub: title,
      none: 'Nobody by that name yet. Add them in People.',
      people: v == null
          ? null
          : [
              for (final p in rowsOf(v))
                if (p['personId'] != not)
                  (
                    p['personId'] as String,
                    p['name'] as String,
                    switch (p['balanceMinor'] as num) {
                      > 0 && final b => 'Holds ${inr(b)} of yours',
                      < 0 && final b => 'You hold ${inr(-b)}',
                      _ => 'Square',
                    },
                  ),
            ],
      onPick: (id) => Navigator.of(context).pop(id),
    );
  }
}

/// Add someone to the round who isn't in it yet.
class AddToRoundSheet extends StatelessWidget {
  const AddToRoundSheet({super.key, required this.roundId, required this.people});
  final String roundId;
  final List<J> people;
  @override
  Widget build(BuildContext context) {
    Future<void> add(String id, String status) async {
      final nav = Navigator.of(context);
      if (await ipoDo(
        context,
        (api) => api.put<dynamic>('/ipo/pool/rounds/$roundId/partners', {
          'partnerIds': [id],
          'status': status,
        }),
      )) {
        nav.pop();
      }
    }

    return IpoSheet(
      title: 'Add to this round',
      children: [
        if (people.isEmpty)
          const Nothing('Everyone is in it already.')
        else
          Rows([
            for (final p in people)
              Line(
                p['name'] as String,
                sub: p['why'] as String?,
                lead: PersonTile(p['name'] as String),
                end: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Act('To ask', size: 32, onTap: () => add(p['partnerId'] as String, 'to_ask')),
                    const SizedBox(width: 6),
                    Act(
                      'In',
                      look: 'soft',
                      size: 32,
                      label: 'Will apply',
                      onTap: () => add(p['partnerId'] as String, 'planned'),
                    ),
                  ],
                ),
              ),
          ]),
      ],
    );
  }
}

// ------------------------------------------------------------------ my own application

const _decisionWord = {
  'applying': 'You’ll apply',
  'applied': 'Applied',
  'skipped': 'Skipped',
  'allotted': 'Allotted',
  'not_allotted': 'Not allotted',
};

/// The money my bank blocked for my own bid, in words (spec 0035 §6).
String? holdWords(J? h) {
  if (h == null) return null;
  final where = h['accountName'] as String? ?? (h['last4'] != null ? '••${h['last4']}' : 'your bank');
  final amount = inr(h['amountMinor'] as num);
  return switch (h['state']) {
    'blocked' => '$amount blocked in $where. Still your money until allotment.',
    'used' => '$amount taken from $where for the shares.',
    _ => '$amount released in $where.',
  };
}

/// My own application: will I, did I, what I got and sold at.
class MeSheet extends ConsumerWidget {
  const MeSheet({super.key, required this.issueId});
  final String issueId;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(ipoGetProvider('/ipo/issues/$issueId')).value;
    if (v == null) return const IpoSheet(title: 'My application', children: [IpoBlank(140)]);
    final d = mapOf(v);
    final status = d['status'] as String;
    final live = status == 'open' || status == 'upcoming';
    final over = status == 'closed' || status == 'listed';
    final decision = d['decision'] as String?;
    final h = d['hold'] as J?;
    Future<void> decide(String? to) => ipoDo(
      context,
      (api) => api.put<dynamic>('/ipo/issues/$issueId/decision', {'decision': to}),
      done: to == 'applying' ? 'Added to Today, due on the last day' : null,
    );
    return IpoSheet(
      title: 'My application',
      sub: d['name'] as String,
      children: [
        if (h != null)
          Line(
            holdWords(h)!,
            lead: const IconBox(LucideIcons.landmark, tone: 'accent'),
            sub: h['source'] == 'sms' ? 'From your bank’s SMS' : null,
            end: h['source'] == 'sms'
                ? Act(
                    'Not this IPO',
                    size: 32,
                    onTap: () => ipoDo(
                      context,
                      (api) => api.post<dynamic>('/ipo/mine/holds/${h['id']}/not-this'),
                      done: 'Taken off this IPO',
                    ),
                  )
                : null,
          ),
        if (decision != null)
          Line(
            _decisionWord[decision] ?? decision,
            lead: PersonTile('Me', me: true),
            sub: decision == 'applying' ? 'Bids close at 5 pm; approve the UPI mandate the same day.' : null,
            end: Act('Clear', look: 'ghost', size: 32, onTap: () => decide(null)),
          ),
        if (decision == null && live)
          Pair([
            Act('I’ll apply', look: 'pri', onTap: () => decide('applying')),
            Act('I’ve applied', onTap: () => decide('applied')),
          ]),
        if (decision == null && live) Act('Skip this one', look: 'ghost', onTap: () => decide('skipped')),
        if (decision == null && over) Act('I applied for this', onTap: () => decide('applied')),
        if (decision == 'applying') Act('I’ve applied', look: 'pri', wide: true, onTap: () => decide('applied')),
        if (decision == 'applied' && over)
          Pair([
            Act('Allotted', look: 'pri', onTap: () => decide('allotted')),
            Act('Not allotted', onTap: () => decide('not_allotted')),
          ]),
        if (over && const ['applied', 'allotted', 'not_allotted'].contains(decision))
          Act(
            'What I got and sold at',
            onTap: () async {
              J? row;
              final ok = await ipoDo(context, (api) async {
                final b = await api.get<J>('/ipo/book', query: {'person': 'me'});
                row = rowsOf(b['rows']).where((r) => r['issueId'] == issueId).firstOrNull;
              });
              if (!ok || !context.mounted) return;
              await showIpoSheet<void>(
                context,
                (_) => MySaleSheet(
                  issueId: issueId,
                  issueName: d['name'] as String,
                  lotSize: d['lotSize'] as num?,
                  lots: row?['allottedLots'] as num?,
                  price: row?['soldPrice'] as num?,
                ),
              );
            },
          ),
      ],
    );
  }
}

/// My own application's figures for the Book (spec 0035 §10): lots I got, and what I sold at.
class MySaleSheet extends StatefulWidget {
  const MySaleSheet({super.key, required this.issueId, required this.issueName, this.lotSize, this.lots, this.price});
  final String issueId;
  final String issueName;
  final num? lotSize;
  final num? lots;
  final num? price;
  @override
  State<MySaleSheet> createState() => _MySaleSheetState();
}

class _MySaleSheetState extends State<MySaleSheet> {
  late final _lots = TextEditingController(text: widget.lots?.toString() ?? '');
  late final _price = TextEditingController(text: widget.price?.toString() ?? '');
  final _costs = TextEditingController();
  @override
  void dispose() {
    _lots.dispose();
    _price.dispose();
    _costs.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => IpoSheet(
    title: 'My application',
    sub: '${widget.issueName}${widget.lotSize == null ? '' : ' · ${widget.lotSize} shares a lot'}',
    foot: Act(
      'Save',
      look: 'pri',
      size: 52,
      wide: true,
      onTap: () async {
        final nav = Navigator.of(context);
        if (await ipoDo(
          context,
          (api) => api.put<dynamic>('/ipo/issues/${widget.issueId}/mine', {
            'allottedLots': _n(_lots)?.toInt(),
            'soldPrice': _n(_price),
            if (_n(_costs) != null) 'saleCosts': _n(_costs),
          }),
          done: 'Saved',
        )) {
          nav.pop();
        }
      },
    ),
    children: [
      IpoField(_lots, label: 'Lots I got', hint: '0 if not allotted', number: true),
      IpoField(_price, label: 'Sold at (₹ a share)', hint: 'Empty if you still hold them', number: true),
      IpoField(_costs, label: 'Brokerage and charges (₹)', number: true),
    ],
  );
}

// ------------------------------------------------------------------ one person in a round

const statusWord = {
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
  'no_reply': 'No reply',
  'on_own': 'Applying for themselves',
  'missed': 'Missed',
};
const _menu = [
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

/// What moves a person along from where they are: (label, status or null, message or null, the main one).
List<(String, String?, String?, bool)> nextActions(String status, bool phone) {
  List<(String, String?, String?, bool)> wa(String kind, String label, [bool main = false]) => [
    if (phone) (label, null, kind, main),
  ];
  return switch (status) {
    'to_ask' => [
      ...wa('ask', 'Ask on WhatsApp', true),
      ('Will apply', 'planned', null, !phone),
      ('Can’t', 'declined', null, false),
    ],
    'asked' => [('Will apply', 'planned', null, true), ('Can’t', 'declined', null, false), ...wa('ask', 'Ask again')],
    'planned' || 'funded' => [('Applied', 'applied', null, true), ...wa('apply', 'Send apply details')],
    'applied' => [('Mandate done', 'mandate', null, true), ...wa('mandate', 'Remind: mandate')],
    'mandate' => [
      ('Allotted', 'allotted', null, false),
      ('Not allotted', 'not_allotted', null, false),
      ...wa('allotment', 'Ask: got it?'),
    ],
    'sold' => wa('settle', 'Ask to send back'),
    'declined' || 'on_own' || 'no_reply' || 'missed' => [('Will apply after all', 'planned', null, false)],
    _ => const [],
  };
}

/// Where they are, the next step, money, whose it is, the result, PAN and number.
class RoundPersonSheet extends ConsumerWidget {
  const RoundPersonSheet({super.key, required this.roundId, required this.partnerId, required this.name});
  final String roundId;
  final String partnerId;
  final String name;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final rv = ref.watch(ipoGetProvider('/ipo/pool/rounds/$roundId'));
    final partners = rowsOf(ref.watch(ipoGetProvider('/ipo/pool/partners')).value);
    final checks = ref.watch(ipoGetProvider('/ipo/pool/rounds/$roundId/checks')).value;
    if (!rv.hasValue) {
      return IpoSheet(title: name, children: [rv.hasError ? Nothing(ipoError(rv.error!)) : const IpoBlank(180)]);
    }
    final r = mapOf(rv.value);
    final issue = r['issue'] as J;
    final a = rowsOf(r['applications']).where((x) => (x['partner'] as J)['id'] == partnerId).firstOrNull;
    if (a == null) {
      return IpoSheet(title: name, children: const [Nothing('They aren’t in this round any more.')]);
    }
    final p = a['partner'] as J;
    final status = a['status'] as String;
    final id = a['id'] as String;
    final said = checkWords(a['check'] as J?);
    final page = checks == null ? null : mapOf(checks)['statusPage'] as String?;
    final backers = partners.where((x) => x['role'] == 'backer' && x['id'] != partnerId).toList();
    final forId = (a['forPartner'] as J?)?['id'] as String? ?? '';
    final need = (a['needMinor'] as num? ?? 0);
    final gain = a['gainMinor'] as num?;
    Future<bool> change(Map<String, dynamic> body) =>
        ipoDo(context, (api) => api.put<dynamic>('/ipo/pool/applications/$id', body));
    Future<void> move(String to) => ipoDo(
      context,
      (api) => api.put<dynamic>('/ipo/pool/rounds/$roundId/partners', {
        'partnerIds': [partnerId],
        'status': to,
      }),
    );
    return IpoSheet(
      title: p['name'] as String,
      sub: issue['name'] as String,
      gap: 14,
      children: [
        Line(
          '${count((a['lots'] as num).toInt(), 'lot')} · ${inr(a['amountMinor'] as num)}',
          lead: PersonTile(p['name'] as String),
          sub: a['reportedBy'] == 'partner' ? 'said so themselves' : null,
          end: IpoChip(
            statusWord[status] ?? status,
            tone: const ['applied', 'mandate', 'allotted', 'settled'].contains(status) ? 'good' : 'accent',
          ),
        ),
        Wrap(
          spacing: 8,
          runSpacing: 4,
          children: [
            for (final (label, to, message, main) in nextActions(status, (p['phone'] as String? ?? '').isNotEmpty))
              Act(
                label,
                look: main ? 'pri' : 'out',
                size: 40,
                icon: message != null ? LucideIcons.messageCircle : null,
                onTap: () => message != null
                    ? openRoundChat(context, roundId, partnerId, message)
                    : to == 'allotted'
                    ? change({'allottedLots': a['lots']})
                    : move(to!),
              ),
            if (need > 0)
              Act(
                'Send ${inr(need)}',
                look: 'soft',
                size: 40,
                onTap: () => showIpoSheet<void>(
                  context,
                  (_) => SendSheet(
                    partnerId: partnerId,
                    name: p['name'] as String,
                    upi: p['upi'] as String? ?? '',
                    amountMinor: need,
                    roundId: roundId,
                    roundName: issue['name'] as String,
                  ),
                ),
              ),
            if (status == 'allotted')
              Act(
                'Record the sale',
                look: 'pri',
                size: 40,
                onTap: () {
                  final listed = issue['listingPrice'] as num?;
                  final max = issue['priceMax'] as num?, gmp = issue['gmp'] as num?;
                  return showIpoSheet<void>(
                    context,
                    (_) => SaleSheet(
                      name: p['name'] as String,
                      suggested: listed ?? (max != null && gmp != null ? max + gmp : null),
                      onSave: (price, costs) => change({'soldPrice': price, 'saleCosts': costs}),
                    ),
                  );
                },
              ),
            if (status == 'sold')
              Act(
                'Settle',
                look: 'pri',
                size: 40,
                onTap: () => showIpoSheet<void>(context, (_) => SettleSheet(app: a)),
              ),
            if (a['canUndo'] == true)
              Act(
                'Undo',
                look: 'ghost',
                icon: LucideIcons.rotateCcw,
                size: 40,
                onTap: () => ipoDo(context, (api) => api.post<dynamic>('/ipo/pool/applications/$id/undo')),
              ),
          ],
        ),
        Rows([
          if (gain != null)
            Line(
              'Gain',
              sub: 'Sold at ₹${a['soldPrice']} · their share ${inr(a['shareMinor'] as num? ?? 0)}',
              value: inr(gain, plus: true),
              tone: gain >= 0 ? 'good' : 'warn',
              note: a['backMinor'] == null ? null : '${inr(a['backMinor'] as num)} to come back',
            ),
          Line(
            'Allotment check',
            sub:
                said?.$1 ??
                (a['applicationNo'] != null
                    ? 'Application ${a['applicationNo']}'
                    : 'By PAN, from the allotment evening'),
            end: Act(
              'PAN, number',
              size: 32,
              label: 'PAN and number',
              onTap: () => showIpoSheet<void>(
                context,
                (_) => IdsSheet(
                  partnerId: partnerId,
                  name: p['name'] as String,
                  mask: partners.where((x) => x['id'] == partnerId).firstOrNull?['panMask'] as String?,
                  vaultOnly: partners.where((x) => x['id'] == partnerId).firstOrNull?['panVaultOnly'] == true,
                  applicationId: id,
                  applicationNo: a['applicationNo'] as String?,
                ),
              ),
            ),
          ),
          if ((a['check'] as J?)?['state'] == 'needs_you' && page != null)
            Line('Their page', sub: 'Look it up there', chevron: true, onTap: () => openUrl(context, page)),
        ]),
        if (backers.isNotEmpty || forId.isNotEmpty)
          ChoiceField<String>(
            label: 'Whose money and profit',
            value: forId,
            options: [('', 'Mine'), for (final b in backers) (b['id'] as String, 'For ${b['name']}')],
            onChanged: (v) => ipoDo(
              context,
              (api) => api.put<dynamic>('/ipo/pool/applications/$id/for', {'forPartnerId': v.isEmpty ? null : v}),
            ),
          ),
        if (status != 'sold' && status != 'settled') ...[
          ChoiceField<String>(
            label: 'Where they are',
            value: status,
            options: [for (final s in _menu) (s, statusWord[s]!)],
            onChanged: (v) => unawaited(move(v)),
          ),
          Act(
            'Take out of this round',
            look: 'ghost',
            onTap: () async {
              final nav = Navigator.of(context);
              if (await ipoDo(context, (api) => api.delete<dynamic>('/ipo/pool/rounds/$roundId/partners/$partnerId'))) {
                nav.pop();
              }
            },
          ),
        ],
        if (status == 'settled') Text('Everything with them is closed.', style: ipoText(l, 13, c: l.c.text2)),
      ],
    );
  }
}

class SaleSheet extends StatefulWidget {
  const SaleSheet({super.key, required this.name, required this.suggested, required this.onSave});
  final String name;
  final num? suggested;
  final Future<bool> Function(num price, num costs) onSave;
  @override
  State<SaleSheet> createState() => _SaleSheetState();
}

class _SaleSheetState extends State<SaleSheet> {
  late final _price = TextEditingController(text: widget.suggested?.toString() ?? '')
    ..addListener(() => setState(() {}));
  final _costs = TextEditingController(text: '20');
  @override
  void dispose() {
    _price.dispose();
    _costs.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => IpoSheet(
    title: '${firstName(widget.name)} sold',
    sub: 'The price per share, and the broker’s charges.',
    foot: Act(
      'Save',
      look: 'pri',
      size: 52,
      wide: true,
      onTap: (_n(_price) ?? 0) <= 0
          ? null
          : () async {
              final nav = Navigator.of(context);
              if (await widget.onSave(_n(_price)!, _n(_costs) ?? 0)) nav.pop();
            },
    ),
    children: [
      Pair([
        IpoField(_price, label: 'Sold at (₹ a share)', number: true, autofocus: true),
        IpoField(_costs, label: 'Charges (₹)', number: true),
      ]),
    ],
  );
}

class SettleSheet extends StatefulWidget {
  const SettleSheet({super.key, required this.app});
  final J app;
  @override
  State<SettleSheet> createState() => _SettleSheetState();
}

class _SettleSheetState extends State<SettleSheet> {
  num get _full => (widget.app['backMinor'] as num? ?? 0) / 100;
  num get _profit {
    final p = ((widget.app['gainMinor'] as num? ?? 0) - (widget.app['shareMinor'] as num? ?? 0)) / 100;
    return p < 0 ? 0 : p;
  }

  late final _amount = TextEditingController(text: _plain(_full));
  bool _keep = false;
  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => IpoSheet(
    title: 'Settle with ${firstName((widget.app['partner'] as J)['name'] as String)}',
    sub: 'They keep ${inr(widget.app['shareMinor'] as num? ?? 0)}. It is all written down.',
    foot: Act(
      'Settle',
      look: 'pri',
      size: 52,
      wide: true,
      onTap: () async {
        final nav = Navigator.of(context);
        if (await ipoDo(
          context,
          (api) =>
              api.post<dynamic>('/ipo/pool/applications/${widget.app['id']}/settle', {'returned': _n(_amount) ?? 0}),
          done: 'Settled',
        )) {
          nav.pop();
        }
      },
    ),
    children: [
      OrvSwitchRow(
        label: 'They keep the money for the next IPO',
        subtitle: 'They send only the profit',
        value: _keep,
        onChanged: (v) => setState(() {
          _keep = v;
          _amount.text = _plain(v ? _profit : _full);
        }),
      ),
      IpoField(_amount, label: 'They sent you (₹)', number: true),
    ],
  );
}

/// A PAN (a partner's, or mine without a [partnerId]) and an application's number. Kept sealed on the server and
/// shown back only as ABCDE····F; Vault only keeps none of it there, and ORVYN doesn't check them by itself.
class IdsSheet extends StatefulWidget {
  const IdsSheet({
    super.key,
    this.partnerId,
    this.name,
    this.mask,
    this.vaultOnly = false,
    this.applicationId,
    this.applicationNo,
  });
  final String? partnerId;
  final String? name;
  final String? mask;
  final bool vaultOnly;
  final String? applicationId;
  final String? applicationNo;
  @override
  State<IdsSheet> createState() => _IdsSheetState();
}

class _IdsSheetState extends State<IdsSheet> {
  final _pan = TextEditingController();
  late final _no = TextEditingController(text: widget.applicationNo ?? '');
  late bool _vault = widget.vaultOnly;
  @override
  void dispose() {
    _pan.dispose();
    _no.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => IpoSheet(
    title: widget.partnerId == null ? 'My PAN' : '${firstName(widget.name!)}’s allotment check',
    sub: 'Used only to ask the registrar. Kept encrypted, shown masked, never sent to the AI.',
    foot: Act(
      'Save',
      look: 'pri',
      size: 52,
      wide: true,
      onTap: () async {
        final nav = Navigator.of(context);
        final pan = _pan.text.trim().toUpperCase();
        final no = _no.text.trim();
        if (await ipoDo(context, (api) async {
          if (_vault != widget.vaultOnly || pan.isNotEmpty) {
            await api.put<dynamic>(
              widget.partnerId == null ? '/ipo/pool/me/pan' : '/ipo/pool/partners/${widget.partnerId}/pan',
              _vault ? {'vaultOnly': true} : {if (pan.isNotEmpty) 'pan': pan, 'vaultOnly': false},
            );
          }
          if (widget.applicationId != null && no != (widget.applicationNo ?? '')) {
            await api.put<dynamic>('/ipo/pool/applications/${widget.applicationId}/number', {
              'applicationNo': no.isEmpty ? null : no,
            });
          }
        })) {
          nav.pop();
        }
      },
    ),
    children: [
      if (!_vault)
        IpoField(
          _pan,
          label: widget.mask == null ? 'PAN' : 'PAN (now ${widget.mask})',
          hint: 'ABCDE1234F',
          upper: true,
          plain: true,
        ),
      if (widget.partnerId != null)
        OrvSwitchRow(
          label: 'Keep PAN in the Vault only',
          subtitle: 'Then you check their allotments yourself',
          value: _vault,
          onChanged: (v) => setState(() => _vault = v),
        ),
      if (widget.applicationId != null) IpoField(_no, label: 'Application number (optional)', plain: true),
    ],
  );
}

// ------------------------------------------------------------------ a person

const ways = [('ready', 'Ready'), ('ask', 'Ask first'), ('quiet', 'Quiet'), ('archived', 'Archive')];
const _wayHint = {
  'ready': 'Just tell them: Plan it puts them at Will apply.',
  'ask': 'Plan it puts them at To ask.',
  'quiet': 'Rarely replies: kept at the bottom, never asked automatically.',
  'archived': 'Hidden from rounds and the list.',
};
const roles = [('partner', 'Applies'), ('backer', 'Backer'), ('checked', 'Check only')];
const _roleHint = {
  'partner': 'Applies from their account, with your money or a backer’s.',
  'backer': 'Gives money; someone else applies for them.',
  'checked': 'You only check their allotments. No money.',
};

/// Add a person, or change one.
class PartnerSheet extends StatefulWidget {
  const PartnerSheet({super.key, this.partner});
  final J? partner;
  @override
  State<PartnerSheet> createState() => _PartnerSheetState();
}

class _PartnerSheetState extends State<PartnerSheet> {
  J get _p => widget.partner ?? const {};
  J get _share => _p['share'] as J? ?? const {};
  late final _name = TextEditingController(text: _p['name'] as String? ?? '')..addListener(() => setState(() {}));
  late final _phone = TextEditingController(text: _p['phone'] as String? ?? '');
  late final _upi = TextEditingController(text: _p['upi'] as String? ?? '');
  late final _rel = TextEditingController(text: _p['relation'] as String? ?? '');
  late final _value = TextEditingController(text: '${_share['kind'] == 'none' ? 20 : _share['value'] ?? 20}');
  late String _kind = _share['kind'] as String? ?? 'none';
  late String _way = _p['way'] as String? ?? 'ask';
  late String _role = _p['role'] as String? ?? 'partner';

  @override
  void dispose() {
    for (final c in [_name, _phone, _upi, _rel, _value]) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    Widget hint(String? t) => Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Text(t ?? '', style: ipoText(l, 12.5, c: l.c.text2)),
    );
    Widget group(String name, List<Widget> children) => Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(name, style: ipoText(l, 13, c: l.c.text2)),
        const SizedBox(height: 6),
        ...children,
      ],
    );
    return IpoSheet(
      title: widget.partner == null ? 'Add a person' : 'Change ${firstName(_p['name'] as String)}',
      gap: 14,
      foot: Act(
        'Save',
        look: 'pri',
        size: 52,
        wide: true,
        onTap: _name.text.trim().isEmpty
            ? null
            : () async {
                final nav = Navigator.of(context);
                final body = {
                  ..._p,
                  'name': _name.text.trim(),
                  'phone': _phone.text.trim(),
                  'upi': _upi.text.trim(),
                  'relation': _rel.text.trim(),
                  'share': {'kind': _kind, 'value': _kind == 'none' ? 0 : _n(_value) ?? 0},
                  'way': _way,
                  'role': _role,
                  'active': _way != 'archived',
                };
                if (await ipoDo(
                  context,
                  (api) => widget.partner == null
                      ? api.post<dynamic>('/ipo/pool/partners', body)
                      : api.put<dynamic>('/ipo/pool/partners/${_p['id']}', body),
                )) {
                  nav.pop();
                }
              },
      ),
      children: [
        IpoField(_name, label: 'Name', autofocus: widget.partner == null),
        IpoField(_phone, label: 'Phone (WhatsApp)'),
        IpoField(_upi, label: 'UPI ID', plain: true),
        IpoField(_rel, label: 'Relation (optional)'),
        group('What they do', [
          Choose(value: _role, options: roles, onChanged: (v) => setState(() => _role = v)),
          hint(_roleHint[_role]),
        ]),
        if (_role != 'checked')
          group('Their share of the profit', [
            Choose(
              value: _kind,
              options: const [('none', 'Nothing'), ('percent', '% of it'), ('fixed', 'Fixed ₹')],
              onChanged: (v) => setState(() => _kind = v),
            ),
            if (_kind != 'none')
              Padding(
                padding: const EdgeInsets.only(top: 10),
                child: IpoField(_value, label: _kind == 'fixed' ? '₹ an allotment' : '% of the profit', number: true),
              ),
          ]),
        if (_role == 'partner')
          group('How they work', [
            Choose(value: _way, options: ways, onChanged: (v) => setState(() => _way = v)),
            hint(_wayHint[_way]),
          ]),
      ],
    );
  }
}

// ------------------------------------------------------------------ planning and messages

/// Plan it (spec 0035 §2): the round fills itself from how each person works.
class PlanSheet extends ConsumerStatefulWidget {
  const PlanSheet({super.key, required this.issueId, required this.name});
  final String issueId;
  final String name;
  @override
  ConsumerState<PlanSheet> createState() => _PlanSheetState();
}

class _PlanSheetState extends ConsumerState<PlanSheet> {
  bool _hand = false;
  final _in = <String>{};
  String _start = 'to_ask';

  @override
  Widget build(BuildContext context) {
    final v = ref.watch(ipoGetProvider('/ipo/people'));
    final people = rowsOf(v.value)
        .where((p) => p['way'] != 'archived' && p['role'] != 'backer' && p['role'] != 'checked')
        .toList();
    int n(String w) => people.where((p) => p['way'] == w).length;
    Future<void> go(String path, Map<String, dynamic> body) async {
      final nav = Navigator.of(context);
      if (await ipoDo(context, (api) => api.post<dynamic>(path, body), done: 'The round is open')) nav.pop(true);
    }

    return IpoSheet(
      title: 'Plan ${widget.name}',
      sub: _hand ? 'Pick who is in now. You can add people later.' : 'The round fills from how each person works.',
      foot: _hand
          ? Act(
              _in.isEmpty ? 'Open it empty' : 'Open the round',
              look: 'pri',
              size: 52,
              wide: true,
              onTap: () =>
                  go('/ipo/pool/rounds', {'issueId': widget.issueId, 'status': _start, 'partnerIds': _in.toList()}),
            )
          : Act(
              'Plan it',
              look: 'pri',
              size: 52,
              wide: true,
              onTap: people.isEmpty ? null : () => go('/ipo/pool/plan', {'issueId': widget.issueId}),
            ),
      children: [
        if (!v.hasValue)
          const IpoBlank(120)
        else if (people.isEmpty)
          const Nothing('Add people first, in People.')
        else if (!_hand)
          Rows([
            Line(
              'Ready',
              value: '${n('ready')}',
              sub: 'go to Will apply',
              lead: const IconBox(LucideIcons.check, tone: 'good'),
            ),
            Line(
              'Ask first',
              value: '${n('ask')}',
              sub: 'go to To ask',
              lead: const IconBox(LucideIcons.messageCircle, tone: 'accent'),
            ),
            Line(
              'Quiet',
              value: '${n('quiet')}',
              tone: 'dim',
              sub: 'left out',
              lead: const IconBox(LucideIcons.userMinus),
            ),
          ])
        else ...[
          Choose(
            value: _start,
            options: const [('to_ask', 'To ask'), ('planned', 'Already said yes')],
            onChanged: (v) => setState(() => _start = v),
          ),
          Rows([
            for (final p in people)
              Line(
                p['name'] as String,
                sub: p['sub'] as String?,
                lead: PersonTile(p['name'] as String, quiet: p['way'] == 'quiet'),
                end: OrvCheck(on: _in.contains(p['id']), tone: context.orv.c.accentFill),
                onTap: () => setState(() => _in.remove(p['id']) || _in.add(p['id'] as String)),
              ),
          ]),
        ],
        if (people.isNotEmpty)
          Act(
            _hand ? 'Use Plan it' : 'Pick by hand instead',
            look: 'ghost',
            onTap: () => setState(() => _hand = !_hand),
          ),
      ],
    );
  }
}

const messageWord = {
  'ask': 'Will you apply?',
  'apply': 'Apply now',
  'mandate': 'Approve the mandate',
  'allotment': 'Did you get it?',
  'settle': 'Send back',
};

/// One queue of WhatsApp chats, each already written. [kind] null is Ask and tell: Apply now for whoever will apply,
/// Ask for the rest.
class QueueSheet extends ConsumerStatefulWidget {
  const QueueSheet({super.key, required this.roundId, this.kind, this.ids = const []});
  final String roundId;
  final String? kind;
  final List<String> ids;
  @override
  ConsumerState<QueueSheet> createState() => _QueueSheetState();
}

class _QueueSheetState extends ConsumerState<QueueSheet> {
  late final Future<List<dynamic>> _load = widget.kind == null
      ? ref.read(apiProvider).post<List<dynamic>>('/ipo/pool/rounds/${widget.roundId}/ask')
      : ref.read(apiProvider).post<List<dynamic>>('/ipo/pool/rounds/${widget.roundId}/messages', {
          'partnerIds': widget.ids,
          'kind': widget.kind,
        });
  final _sent = <Object?>{};

  @override
  Widget build(BuildContext context) => FutureBuilder(
    future: _load,
    builder: (context, s) {
      final l = context.orv;
      final rows = rowsOf(s.data);
      final next = rows.where((m) => !_sent.contains(m['partnerId'])).firstOrNull;
      return IpoSheet(
        title: widget.kind == null ? 'Ask and tell' : messageWord[widget.kind]!,
        sub: 'WhatsApp opens with each message written. You press send.',
        foot: Act(
          'Done',
          look: next == null ? 'pri' : 'out',
          size: 52,
          wide: true,
          onTap: () => Navigator.of(context).pop(),
        ),
        children: [
          if (s.hasError)
            Nothing(ipoError(s.error!))
          else if (!s.hasData)
            const IpoBlank(140)
          else if (rows.isEmpty)
            const Nothing('Nobody is left to tell.')
          else
            Rows([
              for (final m in rows)
                Line(
                  m['name'] as String,
                  lead: PersonTile(m['name'] as String),
                  sub: m['text'] as String,
                  tag: m['kind'] == null ? null : IpoChip(m['kind'] == 'apply' ? 'Apply now' : 'Ask', small: true),
                  end: _sent.contains(m['partnerId'])
                      ? const IpoChip('Opened', tone: 'good', icon: LucideIcons.check)
                      : Act(
                          'Chat',
                          size: 34,
                          look: next?['partnerId'] == m['partnerId'] ? 'pri' : 'out',
                          label: 'Open chat with ${m['name']}',
                          onTap: () async {
                            await openUrl(context, m['url'] as String);
                            if (mounted) setState(() => _sent.add(m['partnerId']));
                          },
                        ),
                ),
            ]),
          if (rows.any((m) => (m['phone'] as String? ?? 'x').isEmpty))
            Text('No phone saved for some of them; add it on their page.', style: ipoText(l, 12.5, c: l.c.text2)),
        ],
      );
    },
  );
}

// ------------------------------------------------------------------ figures

/// Correct the GMP or demand by hand; what I type wins over the feed until I put it back.
class FiguresSheet extends StatefulWidget {
  const FiguresSheet({super.key, required this.d});
  final J d;
  @override
  State<FiguresSheet> createState() => _FiguresSheetState();
}

class _FiguresSheetState extends State<FiguresSheet> {
  J? get _s => widget.d['subscription'] as J?;
  late final _gmp = TextEditingController(text: widget.d['gmp']?.toString() ?? '');
  late final _retail = TextEditingController(text: _s?['retail']?.toString() ?? '');
  late final _apps = TextEditingController(text: (_s?['applications'] as J?)?['retail']?.toString() ?? '');
  @override
  void dispose() {
    _gmp.dispose();
    _retail.dispose();
    _apps.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => IpoSheet(
    title: 'Type figures',
    sub: 'Yours win over the feed until you put them back.',
    foot: Act(
      'Save',
      look: 'pri',
      size: 52,
      wide: true,
      onTap: () async {
        final nav = Navigator.of(context);
        if (await ipoDo(
          context,
          (api) => api.put<dynamic>('/ipo/issues/${widget.d['id']}/figures', {
            if (_n(_gmp) != null) 'gmp': _n(_gmp),
            'subscription': {
              if (_n(_retail) != null) 'retail': _n(_retail),
              if (_n(_apps) != null) 'retailApplications': _n(_apps)!.toInt(),
            },
          }),
        )) {
          nav.pop();
        }
      },
    ),
    children: [
      Pair([IpoField(_gmp, label: 'GMP (₹)', number: true), IpoField(_retail, label: 'Retail (×)', number: true)]),
      IpoField(_apps, label: 'Retail applications', hint: 'Makes the odds exact', number: true),
    ],
  );
}
