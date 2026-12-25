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

const _groups = [
  ('ready', 'Ready'),
  ('ask', 'Ask first'),
  ('backer', 'Backers'),
  ('checked', 'Checked only'),
  ('quiet', 'Quiet'),
  ('archived', 'Archived'),
];
String _groupOf(J p) => const ['archived', 'quiet'].contains(p['way'])
    ? p['way'] as String
    : const ['backer', 'checked'].contains(p['role'])
    ? p['role'] as String
    : p['way'] as String;

/// People (spec 0035 §9, §12): who applies with me, how they work, and what they hold.
class IpoPeopleScreen extends StatefulWidget {
  const IpoPeopleScreen({super.key});
  @override
  State<IpoPeopleScreen> createState() => _IpoPeopleScreenState();
}

class _IpoPeopleScreenState extends State<IpoPeopleScreen> {
  late final _q = TextEditingController()..addListener(() => setState(() {}));
  bool _archived = false;

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => IpoTabPage(
    tab: 'People',
    path: '/ipo/people',
    builder: (context, data) {
      final l = context.orv;
      final all = rowsOf(data);
      final q = _q.text.trim().toLowerCase();
      final shown = all
          .where(
            (p) =>
                (_archived || p['way'] != 'archived') &&
                '${p['name']} ${p['phone']} ${p['upi']}'.toLowerCase().contains(q),
          )
          .toList();
      final gone = all.where((p) => p['way'] == 'archived').length;
      return [
        IpoField(_q, label: 'Search people', hint: 'Search people', showLabel: false),
        IpoCard(
          label: 'Everyone',
          padding: const EdgeInsets.fromLTRB(8, 8, 8, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final (key, word) in _groups)
                if (shown.where((p) => _groupOf(p) == key).toList() case final rows when rows.isNotEmpty) ...[
                  Padding(
                    padding: const EdgeInsets.fromLTRB(4, 10, 4, 4),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            word,
                            style: ipoText(l, 12, w: FontWeight.w500, c: l.c.text2),
                          ),
                        ),
                        if (key == 'quiet')
                          Text(
                            'kept at the bottom',
                            style: ipoText(l, 12, w: FontWeight.w500, c: l.c.text2),
                          ),
                      ],
                    ),
                  ),
                  for (final p in rows) _person(context, p, key),
                ],
              if (shown.isEmpty)
                Padding(
                  padding: const EdgeInsets.all(8),
                  child: Nothing(
                    all.isEmpty
                        ? 'Add the people whose accounts apply with you, or import your contacts.'
                        : 'Nobody here by that name.',
                  ),
                ),
            ],
          ),
        ),
        Pair([
          Act(
            'Import contacts',
            size: 48,
            icon: LucideIcons.contact,
            onTap: () => unawaited(context.push('/ipo/contacts')),
          ),
          Act(
            'Add person',
            size: 48,
            icon: LucideIcons.plus,
            onTap: () => showIpoSheet<void>(context, (_) => const PartnerSheet()),
          ),
        ], gap: 10),
        if (gone > 0)
          Act(
            _archived ? 'Hide archived' : '$gone archived',
            look: 'ghost',
            onTap: () => setState(() => _archived = !_archived),
          ),
      ];
    },
  );

  Widget _person(BuildContext context, J p, String group) {
    final l = context.orv;
    final checked = group == 'checked';
    final balance = p['balanceMinor'] as num;
    final name = p['name'] as String;
    return Opacity(
      opacity: group == 'quiet' || group == 'archived' ? 0.62 : 1,
      child: Semantics(
        container: true,
        button: true,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: () => context.push('/ipo/people/${p['id']}'),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
            child: Row(
              children: [
                PersonTile(name, unknown: checked, quiet: group == 'quiet'),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: ipoText(l, 14, w: FontWeight.w500),
                      ),
                      Text(
                        p['sub'] as String,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: ipoText(l, 12, c: l.c.text2),
                      ),
                    ],
                  ),
                ),
                if (!checked) ...[
                  const SizedBox(width: 12),
                  Text(
                    inr(balance),
                    style: ipoText(
                      l,
                      14,
                      w: FontWeight.w600,
                      c: balance < 0
                          ? l.c.warning
                          : balance == 0
                          ? l.c.text3
                          : null,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ one person

/// One person: what they hold, sending and getting back, how they work, the money between us, and their IPOs.
class IpoPersonScreen extends ConsumerWidget {
  const IpoPersonScreen({super.key, required this.id});
  final String id;

  Future<J?> _partner(BuildContext context) async {
    J? one;
    await ipoDo(context, (api) async {
      one = rowsOf(await api.get<List<dynamic>>('/ipo/pool/partners')).where((x) => x['id'] == id).firstOrNull;
    });
    return one;
  }

  Future<void> _edit(BuildContext context) async {
    final p = await _partner(context);
    if (p != null && context.mounted) await showIpoSheet<void>(context, (_) => PartnerSheet(partner: p));
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final path = '/ipo/people/$id';
    final v = ref.watch(ipoGetProvider(path)).value;
    final row = v == null ? null : mapOf(v)['row'] as J;
    return IpoSubPage(
      docked: true,
      back: '/ipo/people',
      title: row?['name'] as String? ?? 'Person',
      path: path,
      actions: [if (v != null) HeadIcon(LucideIcons.ellipsis, 'More', () => _menu(context, mapOf(v)))],
      builder: (context, data) {
        final p = mapOf(data);
        final r = p['row'] as J;
        final who = firstName(r['name'] as String);
        final checked = r['role'] == 'checked';
        final money = rowsOf(p['money']), ipos = rowsOf(p['ipos']);
        return [
          _head(context, p),
          if (!checked)
            IpoCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  CardHead(
                    'Money with $who',
                    aside: money.length <= 4
                        ? null
                        : Semantics(
                            container: true,
                            button: true,
                            label: 'All of it',
                            excludeSemantics: true,
                            child: GestureDetector(
                              behavior: HitTestBehavior.opaque,
                              onTap: () => showIpoSheet<void>(
                                context,
                                (_) => IpoSheet(
                                  title: 'Money with $who',
                                  sub: '+ they hold more of yours · − it came back to you',
                                  children: [_Moves(money)],
                                ),
                              ),
                              child: Text(
                                'All of it',
                                style: ipoText(context.orv, 13, w: FontWeight.w500, c: context.orv.c.accentInk),
                              ),
                            ),
                          ),
                  ),
                  _Moves(money.take(4).toList()),
                ],
              ),
            ),
          _ids(context, p),
          if (ipos.isNotEmpty) _ipos(context, p, ipos),
        ];
      },
    );
  }

  Widget _head(BuildContext context, J p) {
    final l = context.orv;
    final r = p['row'] as J;
    final s = p['stats'] as J;
    final name = r['name'] as String;
    final checked = r['role'] == 'checked';
    final balance = r['balanceMinor'] as num;
    final asked = (s['asked'] as num).toInt();
    final round = p['sendRound'] as J?;
    final phone = r['phone'] as String? ?? '';
    final sub = checked
        ? r['sub'] as String
        : [
            asked > 0 ? 'Answered ${s['answered']} of $asked' : 'Not asked yet',
            if ((s['allotted'] as num) > 0) 'allotted ${s['allotted']}',
          ].join(' · ');
    Future<bool> chat() => ipoDo(context, (api) async {
      if (round != null) {
        try {
          final x = await api.post<List<dynamic>>('/ipo/pool/rounds/${round['id']}/messages', {
            'partnerIds': [id],
            'kind': 'ask',
          });
          if (context.mounted) await openUrl(context, (x.first as Map)['url'] as String);
          return;
        } catch (_) {
          // they aren't in it: a plain chat then
        }
      }
      if (context.mounted) await openUrl(context, waUri(phone, 'Hi ${firstName(name)}, ').toString());
    });
    return IpoCard(
      label: name,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              PersonTile(name, size: 48, unknown: checked, quiet: r['way'] == 'quiet'),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(name, style: ipoText(l, 18, w: FontWeight.w600)),
                    Text(sub, style: ipoText(l, 13, c: l.c.text2)),
                  ],
                ),
              ),
            ],
          ),
          if (!checked) ...[
            const SizedBox(height: 16),
            Hero36(
              balance < 0 ? 'You hold of theirs' : 'Holds of yours',
              inr(balance.abs()),
              tone: balance < 0 ? 'warn' : null,
            ),
            if (p['holdsAs'] != null)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(p['holdsAs'] as String, style: ipoText(l, 13, c: l.c.text2)),
              ),
          ],
          const SizedBox(height: 14),
          Pair([
            if (!checked) ...[
              Act(
                'Send',
                look: 'pri',
                tight: true,
                size: 48,
                icon: LucideIcons.arrowUpRight,
                onTap: () => showIpoSheet<void>(
                  context,
                  (_) => SendSheet(
                    partnerId: id,
                    name: name,
                    upi: r['upi'] as String? ?? '',
                    amountMinor: p['sendMinor'] as num,
                    roundId: round?['id'] as String?,
                    roundName: round?['name'] as String?,
                  ),
                ),
              ),
              Act(
                'Received',
                tight: true,
                size: 48,
                icon: LucideIcons.arrowDownLeft,
                onTap: () async {
                  J? record;
                  await ipoDo(context, (api) async => record = (await api.get<J>('/ipo/settle'))['record'] as J);
                  if (record == null || !context.mounted) return;
                  await showIpoSheet<void>(
                    context,
                    (_) => RecordSheet(
                      record: record!,
                      sent: false,
                      partnerId: id,
                      amountMinor: balance > 0 ? balance : null,
                    ),
                  );
                },
              ),
            ],
            Act(
              checked ? 'Message' : '',
              size: 48,
              icon: LucideIcons.messageCircle,
              label: 'Message',
              onTap: phone.isEmpty ? null : chat,
            ),
          ]),
          if (r['role'] != 'backer' && !checked) ...[
            const SizedBox(height: 14),
            Choose<String>(
              label: 'Way of working',
              value: r['way'] as String,
              options: ways,
              onChanged: (way) => ipoDo(context, (api) async {
                final one = rowsOf(await api.get<List<dynamic>>('/ipo/pool/partners')).firstWhere((x) => x['id'] == id);
                await api.put<dynamic>('/ipo/pool/partners/$id', {...one, 'way': way, 'active': way != 'archived'});
              }),
            ),
          ],
        ],
      ),
    );
  }

  Widget _ids(BuildContext context, J p) {
    final r = p['row'] as J;
    final pan = p['pan'] as String?;
    final vault = p['panVaultOnly'] == true;
    final share = p['share'] as J;
    return IpoCard(
      child: Rows([
        Line(
          vault
              ? 'PAN in your Vault only'
              : pan == null
              ? 'No PAN yet'
              : 'PAN $pan',
          sub: vault
              ? 'You check their allotments yourself'
              : pan == null
              ? 'Add it and allotments check themselves'
              : 'Allotments checked by themselves',
          lead: const IconBox(LucideIcons.idCard),
          chevron: true,
          onTap: () => showIpoSheet<void>(
            context,
            (_) => IdsSheet(partnerId: id, name: r['name'] as String, mask: pan, vaultOnly: vault),
          ),
        ),
        if (r['role'] != 'checked')
          Line(
            'Their share',
            sub: switch (share['kind']) {
              'percent' => '${share['value']}% of the profit',
              'fixed' => '₹${share['value']} an allotment',
              _ => 'Nothing: the profit is yours',
            },
            lead: const IconBox(LucideIcons.percent),
            chevron: true,
            onTap: () => _edit(context),
          ),
      ]),
    );
  }

  Widget _ipos(BuildContext context, J p, List<J> ipos) {
    final l = context.orv;
    final net = (p['stats'] as J)['netMinor'] as num;
    return IpoCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          CardHead(
            'Their IPOs',
            aside: net == 0 ? null : Text('your net ${inr(net, plus: true)}', style: ipoText(l, 13, c: l.c.text2)),
          ),
          Rows([
            for (final i in ipos)
              Line(
                i['ipo'] as String,
                lead: CompanyTile(i['ipo'] as String, size: 32),
                sub: [i['result'], if ((i['state'] as String? ?? '').isNotEmpty) i['state']].join(' · '),
                value: i['gainMinor'] == null ? '—' : inr(i['gainMinor'] as num, plus: true),
                tone: i['gainMinor'] == null
                    ? 'dim'
                    : (i['gainMinor'] as num) >= 0
                    ? 'good'
                    : 'warn',
                note: (i['shareMinor'] as num? ?? 0) > 0 ? 'share ${inr(i['shareMinor'] as num)}' : null,
                onTap: () => context.push('/ipo/${i['issueId']}'),
              ),
          ]),
        ],
      ),
    );
  }

  Future<void> _menu(BuildContext context, J p) async {
    final r = p['row'] as J;
    final who = firstName(r['name'] as String);
    final balance = r['balanceMinor'] as num;
    final phone = r['phone'] as String? ?? '';
    final about = [p['relation'], phone, r['upi']].whereType<String>().where((x) => x.isNotEmpty).join(' · ');
    final what = await showIpoSheet<String>(
      context,
      (context) => IpoSheet(
        title: r['name'] as String,
        sub: about.isEmpty ? 'No phone or UPI ID yet' : about,
        children: [
          Rows([
            Line(
              'Change details',
              sub: 'Name, phone, UPI ID, share, role',
              lead: const IconBox(LucideIcons.pencilLine),
              onTap: () => Navigator.of(context).pop('edit'),
            ),
            if (balance > 0 && phone.isNotEmpty)
              Line(
                'Ask for it back',
                sub: 'WhatsApp, for ${inr(balance)}',
                lead: const IconBox(LucideIcons.messageCircle),
                onTap: () => Navigator.of(context).pop('back'),
              ),
          ]),
        ],
      ),
    );
    if (!context.mounted) return;
    if (what == 'edit') await _edit(context);
    if (what == 'back' && context.mounted) {
      await openUrl(
        context,
        waUri(phone, 'Hi $who, could you send back the ${inr(balance)} when you get a minute? Thank you!').toString(),
      );
    }
  }
}

class _Moves extends StatelessWidget {
  const _Moves(this.rows);
  final List<J> rows;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    if (rows.isEmpty) return const Nothing('No money between you yet.');
    return Rows([
      for (final m in rows)
        Line(
          m['title'] as String,
          lead: SizedBox(
            width: 46,
            child: Text(dayMonth(m['on'] as String), style: ipoText(l, 12, c: l.c.text2)),
          ),
          sub: m['sub'] as String?,
          value: inr(m['amountMinor'] as num, plus: true),
          tone: (m['amountMinor'] as num) < 0 ? 'good' : null,
        ),
    ], pad: 8);
  }
}
