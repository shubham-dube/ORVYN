import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../design/controls.dart';
import '../../design/theme.dart';
import 'data.dart';
import 'kit.dart';
import 'look.dart';
import 'sheets.dart';

/// Money with people (spec 0035 §2, §12): payments from bank SMS, settling directly, and every balance.
class IpoSettleScreen extends ConsumerStatefulWidget {
  const IpoSettleScreen({super.key});
  @override
  ConsumerState<IpoSettleScreen> createState() => _IpoSettleScreenState();
}

class _IpoSettleScreenState extends ConsumerState<IpoSettleScreen> {
  final _once = <String>{};

  Future<void> _answer(J a, String? personId) => ipoDo(
    context,
    (api) => api.post<dynamic>('/money/people/answer', {
      'txId': a['txId'],
      'personId': personId,
      'always': !_once.contains(a['txId']),
    }),
  );

  void _record(J record, {required bool sent, String? partnerId, num? amountMinor}) => showIpoSheet<void>(
    context,
    (_) => RecordSheet(record: record, sent: sent, partnerId: partnerId, amountMinor: amountMinor),
  );

  @override
  Widget build(BuildContext context) {
    final v = ref.watch(ipoGetProvider('/ipo/settle')).value;
    final record = v == null ? null : mapOf(v)['record'] as J;
    return IpoSubPage(
      title: 'Money with people',
      path: '/ipo/settle',
      bar: Pair([
        Act(
          'I sent',
          look: 'pri',
          size: 52,
          icon: LucideIcons.arrowUpRight,
          onTap: record == null ? null : () => _record(record, sent: true),
        ),
        Act(
          'I got back',
          size: 52,
          icon: LucideIcons.arrowDownLeft,
          onTap: record == null ? null : () => _record(record, sent: false),
        ),
      ], gap: 10),
      builder: (context, data) {
        final s = mapOf(data);
        final l = context.orv;
        final asks = rowsOf(s['asks']), filed = rowsOf(s['filed']);
        final chains = rowsOf(s['chains']), everyone = rowsOf(s['everyone']);
        final mine = s['iHoldMinor'] as num;
        Widget total(String k, num v, {bool warn = false}) => Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              k,
              style: ipoText(l, 13, w: FontWeight.w500, c: l.c.text2),
            ),
            const SizedBox(height: 2),
            Text(
              inr(v),
              style: ipoText(l, 24, w: FontWeight.w600, c: warn ? l.c.warning : null, ls: -0.5),
            ),
          ],
        );
        return [
          IpoCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Pair([total('They hold', s['theyHoldMinor'] as num), total('I hold', mine, warn: mine > 0)], gap: 12),
                const SizedBox(height: 10),
                Text('Counted in Money’s In hand as “With people”.', style: ipoText(l, 12.5, c: l.c.text2)),
              ],
            ),
          ),
          if (asks.isNotEmpty || filed.isNotEmpty)
            IpoCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  CardHead(
                    'From your bank SMS',
                    aside: asks.isEmpty ? null : IpoChip('${asks.length}', tone: 'accent'),
                    gap: 0,
                  ),
                  Rows([for (final a in asks) _ask(a), for (final f in filed) _filed(f)], pad: 12),
                ],
              ),
            ),
          for (final c in chains)
            IpoCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Line(
                    '${firstName(c['from'] as String)} can pay ${firstName(c['to'] as String)} directly',
                    sub:
                        '${firstName(c['to'] as String)}’s ${inr(c['amountMinor'] as num)} is with ${firstName(c['from'] as String)}. One tap closes both.',
                    lead: const IconBox(LucideIcons.repeat, tone: 'accent'),
                  ),
                  const SizedBox(height: 12),
                  Act(
                    '${firstName(c['from'] as String)} pays ${firstName(c['to'] as String)}',
                    look: 'soft',
                    onTap: () => ipoDo(
                      context,
                      (api) => api.post<dynamic>('/money/people/settle', {
                        'fromId': c['fromPersonId'],
                        'toId': c['toPersonId'],
                        'amountMinor': c['amountMinor'],
                      }),
                      done: 'Both are closed',
                    ),
                  ),
                ],
              ),
            ),
          IpoCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const CardHead('Everyone'),
                if (everyone.isEmpty)
                  const Nothing('Everyone is square.')
                else
                  Rows([
                    for (final p in everyone)
                      Line(
                        p['name'] as String,
                        lead: PersonTile(p['name'] as String),
                        sub: p['sub'] as String?,
                        value: inr(p['balanceMinor'] as num),
                        tone: (p['balanceMinor'] as num) < 0 ? 'warn' : null,
                        onTap: p['partnerId'] == null ? null : () => context.push('/ipo/people/${p['partnerId']}'),
                      ),
                  ]),
              ],
            ),
          ),
        ];
      },
    );
  }

  Widget _payment(J x, List<Widget> below) {
    final credit = x['credit'] == true;
    final l = context.orv;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        IconBox(credit ? LucideIcons.arrowDownLeft : LucideIcons.arrowUpRight, tone: credit ? 'good' : 'accent'),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(x['title'] as String, style: ipoText(l, 14, w: FontWeight.w500, h: 1.35)),
              Text(x['sub'] as String, style: ipoText(l, 13, c: l.c.text2)),
              ...below,
            ],
          ),
        ),
      ],
    );
  }

  Widget _ask(J a) {
    final l = context.orv;
    final id = a['txId'] as String;
    final payee = a['payee'] as String? ?? '';
    final always = !_once.contains(id);
    return _payment(a, [
      const SizedBox(height: 8),
      Wrap(
        spacing: 6,
        runSpacing: 6,
        children: [
          Act(a['yes'] as String, look: 'soft', size: 40, onTap: () => _answer(a, a['personId'] as String?)),
          Act(
            'Someone else',
            size: 40,
            onTap: () async {
              final who = await showIpoSheet<String>(
                context,
                (_) => WhoSheet(title: a['title'] as String, not: a['personId'] as String?),
              );
              if (who != null && mounted) await _answer(a, who);
            },
          ),
          Act('Not IPO', size: 40, onTap: () => _answer(a, null)),
        ],
      ),
      if (payee.isNotEmpty)
        Semantics(
          container: true,
          checked: always,
          label: 'Always file $payee as ${firstName(a['personName'] as String)}',
          excludeSemantics: true,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => setState(() => always ? _once.add(id) : _once.remove(id)),
            child: Padding(
              padding: const EdgeInsets.only(top: 10, bottom: 2),
              child: Row(
                children: [
                  OrvCheck(on: always, size: 16, tone: always ? l.c.accentFill : null),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Always file $payee as ${firstName(a['personName'] as String)}',
                      style: ipoText(l, 12.5, c: l.c.text2),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
    ]);
  }

  Widget _filed(J f) {
    final l = context.orv;
    return _payment(f, [
      Row(
        children: [
          Icon(LucideIcons.check, size: 15, color: l.c.success),
          const SizedBox(width: 6),
          Flexible(
            child: Text('Filed: ${f['said']}', style: ipoText(l, 13, c: l.c.success)),
          ),
          Text(' ·', style: ipoText(l, 13, c: l.c.text2)),
          Semantics(
            container: true,
            button: true,
            label: 'Undo',
            excludeSemantics: true,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => ipoDo(context, (api) => api.post<dynamic>('/money/people/undo/${f['txId']}')),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 10),
                child: Text(
                  'Undo',
                  style: ipoText(l, 13, c: l.c.text2).copyWith(decoration: TextDecoration.underline),
                ),
              ),
            ),
          ),
        ],
      ),
    ]);
  }
}
