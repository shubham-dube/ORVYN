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

num? _n(TextEditingController c) => num.tryParse(c.text.replaceAll(RegExp(r'[₹,\s]'), ''));

/// Everything about IPOs that isn't a screen of its own.
Future<void> showIpoSettings(BuildContext context) => showIpoSheet<void>(context, (c) => _Menu(page: context));

class _Menu extends ConsumerWidget {
  const _Menu({required this.page});

  /// the page under the sheet: the next sheet or page opens from it
  final BuildContext page;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(ipoGetProvider('/ipo/pool/me/pan')).value;
    final pan = v == null ? null : mapOf(v)['pan'] as String?;
    Widget row(IconData icon, String title, String sub, Widget Function(BuildContext) sheet) => Line(
      title,
      sub: sub,
      lead: IconBox(icon),
      chevron: true,
      onTap: () {
        Navigator.of(context).pop();
        showIpoSheet<void>(page, sheet);
      },
    );
    return IpoSheet(
      title: 'IPO settings',
      children: [
        Rows([
          row(
            LucideIcons.bellRing,
            'Desk and notifications',
            'What shows, what pings you, and when',
            (_) => const DeskSettings(),
          ),
          row(LucideIcons.idCard, 'My PAN', pan ?? 'Add it to check your own allotments', (_) => IdsSheet(mask: pan)),
          row(
            LucideIcons.wallet,
            'Where the money comes from',
            'You, family, a card, and what it costs',
            (_) => const SourcesSheet(),
          ),
          row(
            LucideIcons.messageCircle,
            'WhatsApp messages',
            'Ask, apply, mandate, allotment, send back',
            (_) => const TemplatesSheet(),
          ),
          row(LucideIcons.plus, 'Add an IPO by hand', 'One the calendar doesn’t have', (_) => const AddIssueSheet()),
          Line(
            'All IPOs',
            sub: 'SME, skipped, closed and listed',
            lead: const IconBox(LucideIcons.listChecks),
            chevron: true,
            onTap: () {
              Navigator.of(context).pop();
              page.push('/ipo/all');
            },
          ),
        ]),
      ],
    );
  }
}

const _events = {
  'announced': ('A new IPO is announced', 'With its size, price, a lot and the GMP'),
  'opens': ('It opens today', 'The morning bidding starts'),
  'closes': ('Last day to apply', 'In the morning, with retail demand so far'),
  'gmp': ('GMP moves a lot', 'Up or down by more than you set below'),
  'subscription': ('Retail demand milestones', 'When retail crosses 1×, 10× and 50×'),
  'allotment': ('Allotment day', 'The day results come out'),
  'listing': ('Listing day', 'With the gain at the open'),
};

class DeskSettings extends ConsumerStatefulWidget {
  const DeskSettings({super.key});
  @override
  ConsumerState<DeskSettings> createState() => _DeskSettingsState();
}

class _DeskSettingsState extends ConsumerState<DeskSettings> {
  J? _s;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final v = ref.watch(ipoGetProvider('/ipo/settings')).value;
    if (_s == null && v != null) _s = {...mapOf(v)};
    final s = _s;
    if (s == null) return const IpoSheet(title: 'Desk and notifications', children: [IpoBlank(200)]);
    final types = (s['types'] as List).cast<String>();
    final events = (s['events'] as List).cast<String>();
    List<String> flip(List<String> xs, String x, bool on) => [...xs.where((y) => y != x), if (on) x];
    void event(String e, bool on) => setState(() => s['events'] = flip(events, e, on));
    void type(String t, bool on) => setState(() {
      final next = flip(types, t, on);
      if (next.isNotEmpty) s['types'] = next;
    });
    Widget head(String t) => Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Text(t, style: ipoText(l, 15, w: FontWeight.w600)),
    );
    Widget pick<T>(String name, T now, List<(T, String)> options, ValueChanged<T> set) => Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(name, style: ipoText(l, 13, c: l.c.text2)),
        const SizedBox(height: 6),
        Choose<T>(label: name, value: now, options: options, onChanged: (v) => setState(() => set(v))),
      ],
    );
    return IpoSheet(
      title: 'Desk and notifications',
      foot: Act(
        'Save',
        look: 'pri',
        size: 52,
        wide: true,
        onTap: () async {
          final nav = Navigator.of(context);
          if (await ipoDo(context, (api) => api.put<dynamic>('/ipo/settings', s), done: 'Saved')) nav.pop();
        },
      ),
      children: [
        OrvSwitchRow(
          label: 'Show SME IPOs too',
          value: s['showSme'] == true,
          onChanged: (v) => setState(() => s['showSme'] = v),
        ),
        OrvSwitchRow(
          label: 'Ask me if I’ll apply',
          subtitle: 'Then “applied?” on the last day, “allotted?” that evening, and the listing',
          value: events.contains('decide'),
          onChanged: (v) => event('decide', v),
        ),
        pick<String>('Apply by, on the last day', s['applyBy'] as String? ?? '14:00', const [
          ('11:00', '11 am'),
          ('13:00', '1 pm'),
          ('14:00', '2 pm'),
          ('15:30', '3:30 pm'),
        ], (v) => s['applyBy'] = v),
        head('Which IPOs ping you'),
        pick<int>('Issue size of at least (₹ crore)', (s['minIssueSizeCr'] as num).toInt(), const [
          (0, 'Any'),
          (500, '500'),
          (1000, '1,000'),
          (2500, '2,500'),
          (5000, '5,000'),
        ], (v) => s['minIssueSizeCr'] = v),
        pick<int>('GMP of at least', (s['minGmpPct'] as num?)?.toInt() ?? -1, const [
          (-1, 'Any'),
          (5, '5%'),
          (10, '10%'),
          (20, '20%'),
          (30, '30%'),
        ], (v) => s['minGmpPct'] = v < 0 ? null : v),
        OrvSwitchRow(label: 'Mainboard', value: types.contains('mainboard'), onChanged: (v) => type('mainboard', v)),
        OrvSwitchRow(label: 'SME', value: types.contains('sme'), onChanged: (v) => type('sme', v)),
        OrvSwitchRow(
          label: 'Only IPOs I starred',
          value: s['onlyStarred'] == true,
          onChanged: (v) => setState(() => s['onlyStarred'] = v),
        ),
        head('Moments'),
        for (final e in _events.entries)
          OrvSwitchRow(
            label: e.value.$1,
            subtitle: e.value.$2,
            value: events.contains(e.key),
            onChanged: (v) => event(e.key, v),
          ),
        pick<int>('A GMP move worth a ping (points)', (s['gmpMovePct'] as num).toInt(), const [
          (3, '3'),
          (5, '5'),
          (10, '10'),
          (20, '20'),
        ], (v) => s['gmpMovePct'] = v),
        pick<int>('At most a day', (s['maxPerDay'] as num).toInt(), const [
          (2, '2'),
          (4, '4'),
          (6, '6'),
          (10, '10'),
          (20, '20'),
        ], (v) => s['maxPerDay'] = v),
      ],
    );
  }
}

const _kinds = [('self', 'My own'), ('family', 'Family'), ('card', 'Card'), ('other', 'Other')];

class SourcesSheet extends ConsumerWidget {
  const SourcesSheet({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(ipoGetProvider('/ipo/pool/sources'));
    return IpoSheet(
      title: 'Where the money comes from',
      foot: Act(
        'Add a source',
        icon: LucideIcons.plus,
        look: 'pri',
        size: 52,
        wide: true,
        onTap: () => showIpoSheet<void>(context, (_) => const SourceSheet()),
      ),
      children: [
        if (!v.hasValue)
          const IpoBlank(120)
        else
          Rows([
            for (final s in rowsOf(v.value))
              Line(
                s['name'] as String,
                lead: const IconBox(LucideIcons.wallet, tone: 'accent'),
                sub: [
                  _kinds.where((k) => k.$1 == s['kind']).firstOrNull?.$2 ?? 'Other',
                  if ((s['feePct'] as num? ?? 0) > 0) 'costs ${s['feePct']}%',
                  if (s['repay'] == true) 'to be paid back',
                ].join(' · '),
                chevron: true,
                onTap: () => showIpoSheet<void>(context, (_) => SourceSheet(source: s)),
              ),
          ]),
      ],
    );
  }
}

class SourceSheet extends StatefulWidget {
  const SourceSheet({super.key, this.source});
  final J? source;
  @override
  State<SourceSheet> createState() => _SourceSheetState();
}

class _SourceSheetState extends State<SourceSheet> {
  late final _name = TextEditingController(text: widget.source?['name'] as String? ?? '')
    ..addListener(() => setState(() {}));
  late final _fee = TextEditingController(text: '${widget.source?['feePct'] ?? 0}');
  late String _kind = widget.source?['kind'] as String? ?? 'family';
  late bool _repay = widget.source?['repay'] as bool? ?? true;
  @override
  void dispose() {
    _name.dispose();
    _fee.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => IpoSheet(
    title: widget.source == null ? 'Add a source' : 'Change ${widget.source!['name']}',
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
                ...?widget.source,
                'name': _name.text.trim(),
                'kind': _kind,
                'feePct': _n(_fee) ?? 0,
                'repay': _repay,
              };
              if (await ipoDo(
                context,
                (api) => widget.source == null
                    ? api.post<dynamic>('/ipo/pool/sources', body)
                    : api.put<dynamic>('/ipo/pool/sources/${widget.source!['id']}', body),
              )) {
                nav.pop();
              }
            },
    ),
    children: [
      IpoField(_name, label: 'Name', hint: 'Brother, Dad, HDFC card cash'),
      Choose(
        label: 'Kind',
        value: _kind,
        options: _kinds,
        onChanged: (v) => setState(() {
          _kind = v;
          _repay = v == 'family';
          if (v == 'card' && (_n(_fee) ?? 0) == 0) _fee.text = '2.5';
        }),
      ),
      IpoField(_fee, label: 'What it costs to use (%)', number: true),
      OrvSwitchRow(label: 'Has to be paid back', value: _repay, onChanged: (v) => setState(() => _repay = v)),
    ],
  );
}

/// The WhatsApp messages in my own words, with a preview (spec 0018 D).
class TemplatesSheet extends ConsumerStatefulWidget {
  const TemplatesSheet({super.key});
  @override
  ConsumerState<TemplatesSheet> createState() => _TemplatesSheetState();
}

class _TemplatesSheetState extends ConsumerState<TemplatesSheet> {
  String _kind = 'ask';
  final _drafts = <String, TextEditingController>{};
  @override
  void dispose() {
    for (final c in _drafts.values) {
      c.dispose();
    }
    super.dispose();
  }

  static const _sample = {
    'name': 'Ravi',
    'ipo': 'Mega Power',
    'lots': '1',
    'amount': '₹14,948',
    'closes': '5 pm, Thu',
    'link': 'https://orvyn.app/p/…',
    'upi': 'ravi@okaxis',
    'gmp': '₹40 (27%)',
    'back': '₹17,357',
    'missedLast': '',
  };

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final v = ref.watch(ipoGetProvider('/ipo/pool/templates')).value;
    if (v == null) return const IpoSheet(title: 'WhatsApp messages', children: [IpoBlank(200)]);
    final t = mapOf(v);
    if (_drafts.isEmpty) {
      for (final e in (t['templates'] as Map).entries) {
        _drafts[e.key as String] = TextEditingController(text: e.value as String)
          ..addListener(() => mounted ? setState(() {}) : null);
      }
    }
    final defaults = t['defaults'] as Map? ?? const {};
    final c = _drafts[_kind]!;
    final preview = c.text
        .replaceAllMapped(RegExp(r'\{(\w+)\}'), (m) => _sample[m[1]] ?? m[0]!)
        .replaceAll(RegExp(r'[ \t]{2,}'), ' ')
        .trim();
    return IpoSheet(
      title: 'WhatsApp messages',
      sub: 'Write them your way. The {words} fill in for each person.',
      foot: Act(
        'Save',
        look: 'pri',
        size: 52,
        wide: true,
        onTap: () async {
          final nav = Navigator.of(context);
          if (await ipoDo(
            context,
            (api) => api.put<dynamic>('/ipo/pool/templates', {for (final e in _drafts.entries) e.key: e.value.text}),
            done: 'Saved',
          )) {
            nav.pop();
          }
        },
      ),
      children: [
        ChoiceField<String>(
          label: 'Message',
          value: _kind,
          options: [
            for (final e in messageWord.entries)
              (e.key, '${e.value}${_drafts[e.key]?.text != defaults[e.key] ? ' (yours)' : ''}'),
          ],
          onChanged: (v) => setState(() => _kind = v),
        ),
        IpoField(c, key: ValueKey(_kind), label: 'The “${messageWord[_kind]}” message', lines: 8),
        Wrap(
          spacing: 6,
          children: [
            for (final p in (t['placeholders'] as List).cast<String>())
              IpoChip('{$p}', onTap: () => c.text = '${c.text}{$p}'),
          ],
        ),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          decoration: ShapeDecoration(color: l.c.successSoft, shape: ipoShape(OrvTokens.radiusMd)),
          child: Text(preview, style: ipoText(l, 13.5, h: 1.45)),
        ),
        if (c.text != defaults[_kind])
          Act(
            'ORVYN’s words',
            look: 'ghost',
            icon: LucideIcons.rotateCcw,
            onTap: () => c.text = defaults[_kind] as String,
          ),
      ],
    );
  }
}

/// An IPO the calendar doesn't have, from its offer document.
class AddIssueSheet extends StatefulWidget {
  const AddIssueSheet({super.key});
  @override
  State<AddIssueSheet> createState() => _AddIssueSheetState();
}

class _AddIssueSheetState extends State<AddIssueSheet> {
  final _c = {
    for (final k in const ['name', 'priceMin', 'priceMax', 'lotSize', 'issueSizeCr']) k: TextEditingController(),
  };
  final _d = <String, String?>{};
  String _type = 'mainboard';

  @override
  void initState() {
    super.initState();
    for (final c in _c.values) {
      c.addListener(() => setState(() {}));
    }
  }

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  Widget _date(String key, String label) {
    final l = context.orv;
    final v = _d[key];
    return Semantics(
      container: true,
      button: true,
      label: '$label, ${v == null ? 'not set' : dayMonth(v)}',
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () async {
          final now = DateTime.now();
          final p = await showDatePicker(
            context: context,
            initialDate: v == null ? now : DateTime.parse(v),
            firstDate: DateTime(now.year - 2),
            lastDate: DateTime(now.year + 2),
          );
          if (p != null && mounted) setState(() => _d[key] = isoDay(p));
        },
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(label, style: ipoText(l, 13, c: l.c.text2)),
            const SizedBox(height: 6),
            Container(
              height: 44,
              alignment: Alignment.centerLeft,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              decoration: ShapeDecoration(
                color: l.c.raised,
                shape: ipoShape(12, side: BorderSide(color: l.c.lineStrong)),
              ),
              child: Text(v == null ? 'Pick' : dayMonth(v), style: ipoText(l, 15, c: v == null ? l.c.text3 : null)),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    num? n(String k) => _n(_c[k]!);
    final ok =
        _c['name']!.text.trim().isNotEmpty &&
        _d['openDate'] != null &&
        _d['closeDate'] != null &&
        [n('priceMax'), n('lotSize'), n('issueSizeCr')].every((x) => (x ?? 0) > 0);
    return IpoSheet(
      title: 'Add an IPO',
      sub: 'From the offer document or the exchange’s page.',
      foot: Act(
        'Add',
        look: 'pri',
        size: 52,
        wide: true,
        onTap: !ok
            ? null
            : () async {
                final nav = Navigator.of(context);
                if (await ipoDo(
                  context,
                  (api) => api.post<dynamic>('/ipo/issues', {
                    'name': _c['name']!.text.trim(),
                    'type': _type,
                    for (final k in const ['openDate', 'closeDate', 'allotmentDate', 'listingDate']) k: _d[k],
                    'priceMin': n('priceMin'),
                    'priceMax': n('priceMax'),
                    'lotSize': n('lotSize')!.toInt(),
                    'issueSizeCr': n('issueSizeCr'),
                  }),
                  done: 'Added',
                )) {
                  nav.pop();
                }
              },
      ),
      children: [
        IpoField(_c['name']!, label: 'Company'),
        Choose(
          label: 'Board',
          value: _type,
          options: const [('mainboard', 'Mainboard'), ('sme', 'SME')],
          onChanged: (v) => setState(() => _type = v),
        ),
        Pair([_date('openDate', 'Opens'), _date('closeDate', 'Closes')]),
        Pair([_date('allotmentDate', 'Allotment'), _date('listingDate', 'Listing')]),
        Pair([
          IpoField(_c['priceMin']!, label: 'Price from (₹)', number: true),
          IpoField(_c['priceMax']!, label: 'Price to (₹)', number: true),
        ]),
        Pair([
          IpoField(_c['lotSize']!, label: 'Lot (shares)', number: true),
          IpoField(_c['issueSizeCr']!, label: 'Issue size (₹ cr)', number: true),
        ]),
      ],
    );
  }
}
