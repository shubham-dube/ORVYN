import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../design/controls.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/money.dart';
import 'common.dart' show messageFor;
import 'money_card_share.dart' show YourCards;
import 'money_ui.dart';

/// Cards (spec 0034 §4, §5): was this cash from a card (yes, always for this payee, no), cash on its way, card dues
/// for 30 days with the cheapest cover, and what debt costs by month. ORVYN records and plans; it never moves money.
/// Worked out on the server from the same rules as the web.
typedef J = Map<String, dynamic>;

final cardsViewProvider = FutureProvider.autoDispose<J>((ref) async {
  // again whenever a group or a payment changes
  ref.watch(groupsProvider);
  return ref.read(apiProvider).get<J>('/money/cards');
});

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
String _day(String iso) {
  final d = DateTime.parse(iso.length == 10 ? '${iso}T12:00:00' : iso).toLocal();
  return '${d.day} ${_months[d.month - 1]}';
}

String _month(String m) => '${_months[int.parse(m.substring(5, 7)) - 1]} ${m.substring(0, 4)}';
int _n(Object? v) => (v as num? ?? 0).toInt();
const _kind = {'cash': 'Cash charges', 'interest': 'Interest', 'late': 'Late fees', 'gst': 'GST', 'fee': 'Card fees'};

class CardsSheet extends ConsumerWidget {
  const CardsSheet({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final view = ref.watch(cardsViewProvider);
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    String nameOf(Object? id) => accounts.where((a) => a.id == id).firstOrNull?.name ?? '';
    Future<void> act(String path, [Object? body, String? done]) async {
      final toaster = Toaster.of(context);
      try {
        await ref.read(apiProvider).post<dynamic>(path, body);
        await HapticFeedback.lightImpact();
        if (done != null) toaster.show(done, tone: ToastTone.success);
        ref.invalidate(cardsViewProvider);
        await ref.read(syncProvider).sync().catchError((Object _) {});
      } catch (e) {
        toaster.show('That didn’t work', body: messageFor(e), tone: ToastTone.danger);
      }
    }

    Widget label(String t) => Padding(
      padding: const EdgeInsets.fromLTRB(2, 14, 2, 6),
      child: Text(t.toUpperCase(), style: OrvText.label(l)),
    );
    Widget line(String title, String sub, {String? value, Color? tone, List<Widget> actions = const []}) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 2),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(child: Text(title, style: OrvText.body(l).copyWith(fontSize: 14.5))),
              if (value != null)
                Text(
                  value,
                  style: OrvText.body(l).copyWith(
                    fontWeight: FontWeight.w700,
                    color: tone,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
            ],
          ),
          if (sub.isNotEmpty) Text(sub, style: OrvText.muted(l).copyWith(fontSize: 12)),
          if (actions.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Wrap(spacing: 8, runSpacing: 8, children: actions),
            ),
        ],
      ),
    );

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SheetHead(title: 'Cards', subtitle: 'Cash from a card, what’s due, and what debt costs.'),
        Flexible(
          child: view.when(
            loading: () => const Padding(
              padding: EdgeInsets.all(24),
              child: Center(child: CircularProgressIndicator()),
            ),
            error: (e, _) => Padding(
              padding: const EdgeInsets.all(16),
              child: Text('Cards need the internet to open.', style: OrvText.muted(l)),
            ),
            data: (v) {
              final suggestions = [for (final s in v['suggestions'] as List) s as J];
              final groups = [for (final g in v['groups'] as List) g as J];
              final onWay = groups.where((g) => g['state'] == 'on_the_way').toList();
              final dues = v['dues'] as J;
              final dueRows = [for (final d in dues['dues'] as List) d as J];
              final plan = [for (final p in dues['plan'] as List) p as J];
              final costs = [for (final c in v['costs'] as List) c as J];
              return ListView(
                shrinkWrap: true,
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
                children: [
                  if (suggestions.isNotEmpty) ...[
                    label('Was this cash from a card?'),
                    SheetCard(
                      children: [
                        for (final (i, s) in suggestions.indexed) ...[
                          if (i > 0) const SheetRule(),
                          line(
                            '${formatMoney(_n(s['chargeMinor']))} on ${nameOf(s['cardId'])} to ${s['payee']}',
                            '${_day(s['day'] as String)} · ${s['arrivalId'] != null ? '${formatMoney(_n(s['expectedMinor']))} came into ${nameOf(s['toAccountId'])} · ' : ''}'
                                'cost ${formatMoney(_n(s['costMinor']))}',
                            actions: [
                              OrvButton(
                                key: Key('cash-yes-${s['chargeId']}'),
                                label: 'Yes',
                                small: true,
                                variant: ButtonVariant.primary,
                                onPressed: () => act('/money/cash', {
                                  'chargeIds': [s['chargeId']],
                                  'arrivalIds': [if (s['arrivalId'] != null) s['arrivalId']],
                                  'expectedMinor': s['expectedMinor'],
                                }, 'Cash from the card: only the cost counts'),
                              ),
                              if ((s['payee'] as String).isNotEmpty)
                                OrvButton(
                                  label: 'Always for ${s['payee']}',
                                  small: true,
                                  onPressed: () => act('/money/cash', {
                                    'chargeIds': [s['chargeId']],
                                    'arrivalIds': [if (s['arrivalId'] != null) s['arrivalId']],
                                    'expectedMinor': s['expectedMinor'],
                                    'always': true,
                                  }, 'Always for ${s['payee']}'),
                                ),
                              OrvButton(
                                key: Key('cash-no-${s['chargeId']}'),
                                label: 'No',
                                small: true,
                                variant: ButtonVariant.ghost,
                                onPressed: () => act('/money/cash/not/${s['chargeId']}'),
                              ),
                            ],
                          ),
                        ],
                      ],
                    ),
                  ],
                  if (onWay.isNotEmpty) ...[
                    label('On the way'),
                    SheetCard(
                      children: [
                        for (final (i, g) in onWay.indexed) ...[
                          if (i > 0) const SheetRule(),
                          line(
                            '${formatMoney(_n(g['expectedMinor']) - _n(g['arrivedMinor']))} from ${g['payee']}',
                            'Charged ${_day(g['chargedAt'] as String)} · cost ${formatMoney(_n(g['costMinor']))}'
                                '${g['late'] == true ? ' · late: did it arrive?' : ''}',
                            actions: [
                              if (g['arrivalId'] != null)
                                OrvButton(
                                  label: 'It arrived',
                                  small: true,
                                  variant: ButtonVariant.primary,
                                  onPressed: () => act('/money/cash/${g['id']}/arrived', {
                                    'arrivalIds': [g['arrivalId']],
                                  }, 'Arrived'),
                                ),
                              OrvButton(
                                label: 'Undo',
                                small: true,
                                variant: ButtonVariant.ghost,
                                onPressed: () => act('/money/cash/${g['id']}/undo', null, 'Taken back'),
                              ),
                            ],
                          ),
                        ],
                      ],
                    ),
                  ],
                  label('Card dues, next 30 days'),
                  SheetCard(
                    children: [
                      if (dueRows.isEmpty)
                        line('Nothing due', 'No card wants paying in the next 30 days, or no pay-by day is set.')
                      else
                        for (final (i, d) in dueRows.indexed) ...[
                          if (i > 0) const SheetRule(),
                          line(
                            d['name'] as String,
                            'Pay by ${_day(d['dueOn'] as String)}'
                            '${d['guessed'] == true ? ' · nothing billed yet' : ''}'
                            '${_n(d['paidMinor']) > 0 ? ' · paid ${formatMoney(_n(d['paidMinor']))}' : ''}',
                            value: formatMoney(_n(d['leftMinor'])),
                          ),
                        ],
                    ],
                  ),
                  if (_n(dues['shortMinor']) > 0)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Text(
                        'Short by ${formatMoney(_n(dues['shortMinor']))}. '
                        '${plan.map((p) => 'Cash ${formatMoney(_n(p['amountMinor']))} from ${p['name']}${p['costMinor'] == null ? '' : ', about ${formatMoney(_n(p['costMinor']))}'}').join('; ')}'
                        '${plan.isEmpty ? '' : '. '}This only plans; ORVYN never moves money.',
                        style: OrvText.body(l).copyWith(fontSize: 13.5, color: l.c.warning),
                      ),
                    ),
                  label('Cost of debt'),
                  SheetCard(
                    children: [
                      if (costs.isEmpty)
                        line('None yet', 'Cash charges, interest, late fees and GST show here, apart from spending.')
                      else
                        for (final (i, c) in costs.indexed) ...[
                          if (i > 0) const SheetRule(),
                          line(
                            _month(c['month'] as String),
                            [
                              for (final e in (c['byKind'] as J).entries)
                                '${_kind[e.key] ?? e.key} ${formatMoney(_n(e.value))}',
                              if (c['yearRateBp'] != null) '${(_n(c['yearRateBp']) / 100).toStringAsFixed(1)} % a year',
                            ].join(' · '),
                            value: '−${formatMoney(_n(c['costMinor']))}',
                            tone: l.c.danger,
                          ),
                        ],
                    ],
                  ),
                  const YourCards(),
                ],
              );
            },
          ),
        ),
      ],
    );
  }
}
