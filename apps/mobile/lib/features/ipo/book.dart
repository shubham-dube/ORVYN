import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/state.dart' show clockProvider;
import '../../core/files.dart' show externalOpenerProvider;
import '../../design/theme.dart';
import 'data.dart';
import 'kit.dart';
import 'look.dart';
import 'sheets.dart';

typedef BookFile = ({Uint8List bytes, String name});

/// Picks the Excel or CSV file to bring in (a test gives its own).
final bookPickerProvider = Provider<Future<BookFile?> Function()>(
  (_) => () async {
    final files = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: const ['xlsx', 'csv']);
    if (files.isEmpty) return null;
    return (bytes: await files.first.readAsBytes(), name: files.first.name);
  },
);

const _outcomes = [
  ('got', 'Allotted'),
  ('', 'Any result'),
  ('waiting', 'Waiting'),
  ('not_allotted', 'Not allotted'),
  ('sold', 'Sold'),
  ('settled', 'Settled'),
];
const _step = 20;

/// The Book (spec 0035 §10, §12): what it all left me, and every sale behind it.
class IpoBookScreen extends ConsumerStatefulWidget {
  const IpoBookScreen({super.key, this.undo, this.added});

  /// an import just brought in, to undo
  final String? undo;
  final String? added;
  @override
  ConsumerState<IpoBookScreen> createState() => _IpoBookScreenState();
}

class _IpoBookScreenState extends ConsumerState<IpoBookScreen> {
  late int? _year = ref.read(clockProvider)().year;
  String? _person;
  String _outcome = 'got';
  int _many = _step;
  J? _totals;

  void _set(VoidCallback change) => setState(() {
    change();
    _many = _step;
  });

  Future<void> _import() async {
    final router = GoRouter.of(context);
    final file = await ref.read(bookPickerProvider)();
    if (file == null || !mounted) return;
    await ipoDo(context, (api) async {
      final p = await api.postBytes(
        '/ipo/book/imports',
        file.bytes,
        name: file.name,
        mime: file.name.toLowerCase().endsWith('.csv') ? 'text/csv' : 'application/octet-stream',
      );
      unawaited(router.push('/ipo/book/import?id=${(p as Map)['id']}'));
    });
  }

  Future<void> _export() => ipoDo(context, (api) async {
    final bytes = await api.downloadPath(
      '/ipo/book/export${bookQuery(year: _year, person: _person, outcome: _outcome.isEmpty ? null : _outcome)}',
    );
    await ref.read(externalOpenerProvider)(
      bytes,
      'orvyn-ipo-book${_year == null ? '' : '-$_year'}.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });

  @override
  Widget build(BuildContext context) {
    final whole = ref.watch(ipoGetProvider('/ipo/book${bookQuery(year: _year, person: _person)}'));
    if (whole.hasValue) _totals = mapOf(whole.value);
    return IpoTabPage(
      tab: 'Book',
      path: '/ipo/book${bookQuery(year: _year, person: _person, outcome: _outcome.isEmpty ? null : _outcome)}',
      builder: (context, data) {
        final l = context.orv;
        final b = mapOf(data);
        final all = _totals ?? b;
        final t = all['totals'] as J;
        final rows = rowsOf(b['rows']);
        final net = t['netMinor'] as num;
        final people = [
          ('', 'Everyone'),
          for (final p in rowsOf(b['people'])) (p['id'] as String, p['id'] == 'me' ? 'Me' : p['name'] as String),
        ];
        final years = {?_year, ...(b['years'] as List).cast<num>().map((y) => y.toInt())}.toList()
          ..sort((x, y) => y - x);
        final byPerson = rowsOf(all['byPerson']);
        return [
          if (widget.undo != null)
            Container(
              padding: const EdgeInsets.fromLTRB(14, 4, 8, 4),
              decoration: ShapeDecoration(color: l.c.successSoft, shape: ipoShape(OrvTokens.radiusMd)),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      '${widget.added ?? 'Your'} rows came in',
                      style: ipoText(l, 14, w: FontWeight.w500, c: l.c.success),
                    ),
                  ),
                  Act(
                    'Undo',
                    size: 32,
                    onTap: () async {
                      final router = GoRouter.of(context);
                      if (await ipoDo(
                        context,
                        (api) => api.delete<dynamic>('/ipo/book/imports/${widget.undo}'),
                        done: 'The import is undone',
                      )) {
                        router.go('/ipo/book');
                      }
                    },
                  ),
                ],
              ),
            ),
          IpoCard(
            label: 'Net to you',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Hero36(
                  'Net to you, ${_year ?? 'all years'}',
                  inr(net, plus: true),
                  tone: net > 0
                      ? 'good'
                      : net < 0
                      ? 'warn'
                      : null,
                ),
                const SizedBox(height: 12),
                Pair([
                  FigureTile('Allotted', '${t['allotted']}', sub: 'of ${t['rows']}'),
                  FigureTile('Shares', inr(t['sharesMinor'] as num), sub: 'to partners'),
                ]),
              ],
            ),
          ),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                IpoChip(
                  _year == null ? 'All years' : '$_year',
                  tall: true,
                  end: LucideIcons.chevronDown,
                  onTap: () async {
                    final v = await chooseOne<int>(context, 'Year', [
                      for (final y in years) (y, '$y'),
                      (0, 'All years'),
                    ], now: _year ?? 0);
                    if (v != null) _set(() => _year = v == 0 ? null : v);
                  },
                ),
                const SizedBox(width: 8),
                IpoChip(
                  people.where((p) => p.$1 == (_person ?? '')).firstOrNull?.$2 ?? 'Everyone',
                  tall: true,
                  end: LucideIcons.chevronDown,
                  onTap: () async {
                    final v = await chooseOne<String>(context, 'Whose', people, now: _person ?? '');
                    if (v != null) _set(() => _person = v.isEmpty ? null : v);
                  },
                ),
                const SizedBox(width: 8),
                IpoChip(
                  _outcomes.firstWhere((o) => o.$1 == _outcome).$2,
                  tall: true,
                  end: LucideIcons.chevronDown,
                  onTap: () async {
                    final v = await chooseOne<String>(context, 'Result', _outcomes, now: _outcome);
                    if (v != null) _set(() => _outcome = v);
                  },
                ),
              ],
            ),
          ),
          IpoCard(
            label: 'Book',
            child: rows.isEmpty
                ? Nothing(
                    (b['years'] as List).isEmpty
                        ? 'Nothing here yet. IPOs show once you apply, or bring your old sheet in.'
                        : 'Nothing matches. Try another year or “Any result”.',
                  )
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Rows([for (final r in rows.take(_many)) _row(context, r)]),
                      if (rows.length > _many)
                        Act(
                          '${rows.length - _many} more',
                          look: 'ghost',
                          size: 34,
                          onTap: () => setState(() => _many += _step * 3),
                        ),
                    ],
                  ),
          ),
          Pair([
            Act('Import my sheet', size: 48, icon: LucideIcons.fileUp, onTap: _import),
            Act('Export', size: 48, icon: LucideIcons.fileDown, onTap: _export),
          ], gap: 10),
          if ((t['grossMinor'] as num) > 0) _Where(t),
          if (byPerson.isNotEmpty)
            IpoCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  CardHead('By person', sub: 'Your net, ${_year ?? 'all years'}'),
                  Rows([
                    for (final p in byPerson)
                      Line(
                        p['id'] == 'me' ? 'Me' : p['name'] as String,
                        lead: PersonTile(
                          p['id'] == 'me' && myName(ref).isNotEmpty ? myName(ref) : p['name'] as String,
                          size: 32,
                          me: p['id'] == 'me',
                          quiet: p['quiet'] == true,
                        ),
                        sub: 'allotted ${p['allotted']} of ${p['rows']}',
                        value: inr(p['netMinor'] as num, plus: true),
                        tone: (p['netMinor'] as num) > 0
                            ? 'good'
                            : (p['netMinor'] as num) < 0
                            ? 'warn'
                            : 'dim',
                        onTap: () => _set(() => _person = p['id'] as String),
                      ),
                  ]),
                ],
              ),
            ),
        ];
      },
    );
  }

  Widget _row(BuildContext context, J r) {
    final on = (r['listingDate'] ?? r['date']) as String?;
    final sold = r['soldPrice'] as num?;
    final forName = r['forName'] as String?;
    final net = r['netMinor'] as num?;
    final mine = r['mine'] == true;
    return Line(
      '${r['ipo']} · ${mine ? 'Me' : (forName != null ? firstName(r['person'] as String) : r['person'])}',
      lead: CompanyTile(r['ipo'] as String, logo: r['logo'] as String?, size: 32),
      sub: [
        if (on != null) '${dayMonth(on)}${_year == null ? ' ${on.substring(0, 4)}' : ''}',
        if (sold != null)
          'sold ₹${sold == sold.roundToDouble() ? grouped(sold.round()) : sold}'
        else
          switch (r['outcome']) {
            'waiting' => 'waiting',
            'not_allotted' => 'not allotted',
            _ => 'holding',
          },
      ].join(' · '),
      value: forName != null
          ? '${firstName(forName)}’s'
          : net == null
          ? '—'
          : inr(net, plus: true),
      tone: forName != null
          ? null
          : net == null || net == 0
          ? 'dim'
          : net > 0
          ? 'good'
          : 'warn',
      onTap: () => mine
          ? showIpoSheet<void>(
              context,
              (_) => MySaleSheet(
                issueId: r['issueId'] as String,
                issueName: r['ipo'] as String,
                lotSize: r['lotSize'] as num?,
                lots: r['allottedLots'] as num?,
                price: sold,
              ),
            )
          : r['roundId'] == null
          ? context.push('/ipo/people/${r['partnerId']}')
          : showIpoSheet<void>(
              context,
              (_) => RoundPersonSheet(
                roundId: r['roundId'] as String,
                partnerId: r['partnerId'] as String,
                name: r['person'] as String,
              ),
            ),
    );
  }
}

/// Gross gains, then what came off them, down to my net.
class _Where extends StatelessWidget {
  const _Where(this.t);
  final J t;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    num v(String k) => t[k] as num;
    final gross = v('grossMinor');
    var left = gross;
    (String, num, num, num, Color) off(String k, num x, String c) {
      left -= x;
      return (k, -x, math.max(0, left), x, chartColour(l, c));
    }

    final rows = [
      ('Gross gains', gross, 0 as num, gross, chartColour(l, 'gain')),
      off('Card cash', v('costsMinor'), 'cost'),
      off('Sale charges', v('saleCostsMinor'), 'cost'),
      off('Partners’ shares', v('sharesMinor'), 'over'),
      ('Net to you', v('netMinor'), 0 as num, math.max<num>(0, v('netMinor')), l.c.accentFill),
    ];
    return IpoCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const CardHead('Where the profit went'),
          for (final (i, (k, amount, at, w, colour)) in rows.indexed)
            Padding(
              padding: EdgeInsets.only(top: i == 0 ? 0 : 10),
              child: Row(
                children: [
                  SizedBox(
                    width: 104,
                    child: Text(
                      k,
                      style: ipoText(
                        l,
                        13,
                        w: i == 4 ? FontWeight.w600 : FontWeight.w400,
                        c: i == 4 ? null : l.c.text2,
                      ),
                    ),
                  ),
                  Expanded(
                    child: LayoutBuilder(
                      builder: (context, box) => Container(
                        height: 16,
                        clipBehavior: Clip.antiAlias,
                        decoration: BoxDecoration(
                          color: l.dark ? l.c.line : l.c.sunken,
                          borderRadius: BorderRadius.circular(4),
                        ),
                        child: Stack(
                          children: [
                            if (w > 0)
                              Positioned(
                                left: math.min(box.maxWidth - 3, at / gross * box.maxWidth),
                                width: math.max(3, w / gross * box.maxWidth),
                                top: 0,
                                bottom: 0,
                                child: DecoratedBox(
                                  decoration: BoxDecoration(color: colour, borderRadius: BorderRadius.circular(4)),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ),
                  SizedBox(
                    width: 82,
                    child: Text(
                      inr(amount),
                      textAlign: TextAlign.right,
                      style: ipoText(l, 13, w: FontWeight.w600),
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

// ------------------------------------------------------------------ import my sheet

const _fields = [
  ('ipo', 'IPO'),
  ('date', 'Date'),
  ('person', 'Person'),
  ('lots', 'Lots'),
  ('applied', 'Applied'),
  ('allotted', 'Allotted'),
  ('soldAt', 'Sold at'),
  ('price', 'Price'),
  ('lotSize', 'Lot size'),
  ('gain', 'Gain'),
  ('share', 'Their share'),
  ('settled', 'Settled'),
  ('shares', 'Shares'),
  ('note', 'Note'),
];

/// Import my sheet (spec 0035 §10, §12): what each row means, then one button. Nothing saves before it.
class IpoImportScreen extends ConsumerStatefulWidget {
  const IpoImportScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<IpoImportScreen> createState() => _IpoImportScreenState();
}

class _IpoImportScreenState extends ConsumerState<IpoImportScreen> {
  bool _columns = false;
  int _many = _step;
  String get _path => '/ipo/book/imports/${widget.id}';

  Future<bool> _put(String what, Map<String, dynamic> body) =>
      ipoDo(context, (api) => api.put<dynamic>('$_path/$what', body));

  static int _rank(J r) => switch (r['action']) {
    'ask' => 0,
    'skip' => 1,
    _ => 2,
  };

  @override
  Widget build(BuildContext context) {
    final v = ref.watch(ipoGetProvider(_path)).value;
    final p = v == null ? null : mapOf(v);
    final add = p == null ? 0 : ((p['counts'] as J)['add'] as num).toInt();
    return IpoSubPage(
      title: 'Import my sheet',
      back: '/ipo/book',
      path: _path,
      bar: Act(
        'Bring in ${count(add, 'row')}',
        look: 'pri',
        size: 52,
        wide: true,
        onTap: add == 0 || p!['state'] != 'preview'
            ? null
            : () async {
                final router = GoRouter.of(context);
                Object? added;
                if (await ipoDo(context, (api) async => added = (await api.post<J>('$_path/confirm'))['added'])) {
                  router.go('/ipo/book?undo=${widget.id}&added=$added');
                }
              },
      ),
      builder: (context, data) {
        final l = context.orv;
        final p = mapOf(data);
        final c = p['counts'] as J;
        int n(String k) => (c[k] as num).toInt();
        final rows = rowsOf(p['rows'])
          ..sort((a, b) {
            final r = _rank(a) - _rank(b);
            return r != 0 ? r : ((a['n'] as num) - (b['n'] as num)).toInt();
          });
        final mapping = (p['mapping'] as Map).cast<String, dynamic>();
        final since = p['since'] as String?;
        return [
          IpoCard(
            label: 'Ready to bring in',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Hero36('Ready to bring in', count(n('add'), 'row')),
                const SizedBox(height: 6),
                Text(
                  '${count(n('ipos'), 'IPO')}${since == null ? '' : ' from ${monthYear(since)}'}, ${count(n('people'), 'person', 'people')}. Nothing is saved until you press the button, and you can undo it for 30 days.',
                  style: ipoText(l, 13.5, c: l.c.text2),
                ),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    IpoChip('${n('add')} ready', tone: 'good'),
                    if (n('ask') > 0) IpoChip('${n('ask')} need you', tone: 'warn'),
                    if (n('same') > 0) IpoChip('${n('same')} already here'),
                    if (n('skip') > 0) IpoChip('${n('skip')} skipped', tone: 'bad'),
                  ],
                ),
              ],
            ),
          ),
          IpoCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Line(
                  'Your columns',
                  sub: p['mappedBy'] == 'ai' ? 'Read by AI from the first 20 rows' : 'Matched by their names',
                  lead: const IconBox(LucideIcons.fileSpreadsheet),
                  end: Act(_columns ? 'Done' : 'Change', size: 34, onTap: () => setState(() => _columns = !_columns)),
                ),
                if (_columns) ...[
                  const SizedBox(height: 8),
                  Rows([
                    for (final col in (p['columns'] as List).cast<String>())
                      Line(
                        col,
                        end: IpoChip(
                          _fields.where((f) => f.$1 == mapping[col]).firstOrNull?.$2 ?? 'Not used',
                          tone: mapping[col] == null ? null : 'accent',
                          end: LucideIcons.chevronDown,
                          onTap: () async {
                            final f = await chooseOne<String>(context, col, [
                              ('', 'Not used'),
                              ..._fields,
                            ], now: mapping[col] as String? ?? '');
                            if (f != null) {
                              await _put('mapping', {
                                'mapping': {...mapping, col: f.isEmpty ? null : f},
                              });
                            }
                          },
                        ),
                      ),
                  ], pad: 4),
                ],
              ],
            ),
          ),
          IpoCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                CardHead(count(rows.length, 'row'), sub: p['fileName'] as String),
                Rows([for (final r in rows.take(_many)) _row(context, p, r)]),
                if (rows.length > _many)
                  Act(
                    '${rows.length - _many} more',
                    look: 'ghost',
                    size: 34,
                    onTap: () => setState(() => _many += _step * 5),
                  ),
              ],
            ),
          ),
          Act(
            'Don’t import',
            look: 'ghost',
            onTap: () async {
              final router = GoRouter.of(context);
              // leave first: once it is gone, asking for it again would only fail
              final box = ProviderScope.containerOf(context, listen: false);
              if (await ipoDo(context, (api) async {
                await api.delete<dynamic>(_path);
                router.go('/ipo/book');
              })) {
                box.invalidate(ipoGetProvider);
              }
            },
          ),
        ];
      },
    );
  }

  Widget _row(BuildContext context, J p, J r) {
    final l = context.orv;
    final action = r['action'];
    final person = r['person'] as String? ?? '';
    final on = r['ipoOn'] as String?;
    final lots = r['allottedLots'] as num?;
    final sold = r['soldPrice'] as num?;
    final needs = r['needs'] == 'person';
    final who = r['mine'] == true ? 'Me' : (r['personFound'] as String? ?? (person.isEmpty ? '—' : person));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Line(
          '${r['ipoFound'] ?? r['ipo'] ?? '—'}${needs ? '' : ' · $who'}',
          sub: action == 'skip' && r['why'] != null
              ? r['why'] as String
              : [
                  if (on != null) monthYear(on),
                  if (lots != null) (lots > 0 ? 'allotted' : 'not allotted'),
                  if (sold != null) 'sold ₹${sold == sold.roundToDouble() ? grouped(sold.round()) : sold}',
                ].join(' · '),
          end: switch (action) {
            'skip' => const IpoChip('Skipped', tone: 'bad'),
            'same' => const IpoChip('Already here'),
            'ask' => null,
            _ => const IpoChip('Ready', tone: 'good'),
          },
        ),
        if (needs) ...[
          const SizedBox(height: 6),
          Row(
            children: [
              Expanded(
                child: Text('“$person”: new person?', style: ipoText(l, 13, c: l.c.warning)),
              ),
              Act('Add', look: 'soft', size: 34, onTap: () => _put('person', {'name': person, 'as': 'add'})),
              const SizedBox(width: 6),
              Act(
                'Pick',
                size: 34,
                onTap: () async {
                  final id = await showIpoSheet<String>(
                    context,
                    (context) => PickPerson(
                      title: 'Who is “$person”?',
                      none: 'Nobody in People yet. Add them instead.',
                      people: [for (final x in rowsOf(p['partners'])) (x['id'] as String, x['name'] as String, null)],
                      onPick: (id) => Navigator.of(context).pop(id),
                    ),
                  );
                  if (id != null) await _put('person', {'name': person, 'as': id});
                },
              ),
            ],
          ),
        ],
      ],
    );
  }
}
