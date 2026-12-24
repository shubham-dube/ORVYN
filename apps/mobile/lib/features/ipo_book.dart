import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../core/api.dart' show ApiError;
import '../core/files.dart' show externalOpenerProvider;
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/money.dart' show formatMoney;
import 'common.dart' show PageTitle;
import 'sheets.dart';

// ------------------------------------------------------------------ the Book (spec 0035 §10, ADR-0029)

typedef J = Map<String, dynamic>;
typedef BookFile = ({Uint8List bytes, String name});

const outcomeWord = {
  'waiting': 'Waiting',
  'allotted': 'Allotted',
  'not_allotted': 'Not allotted',
  'sold': 'Sold',
  'settled': 'Settled',
};
const bookFieldWord = {
  'ipo': 'IPO',
  'person': 'Person',
  'date': 'Date',
  'lots': 'Lots',
  'applied': 'Applied (₹)',
  'allotted': 'Allotted lots',
  'soldAt': 'Sold at (₹)',
  'price': 'Price (₹)',
  'lotSize': 'Lot size',
  'gain': 'Gain (₹)',
  'share': 'Their share (₹)',
  'settled': 'Settled',
};
const _actionWord = {'add': 'Add', 'same': 'Already here', 'skip': 'Skip'};

/// One line on what Confirm will do (the same words as the web).
String importLine(J p) {
  final c = p['counts'] as J;
  final parts = [
    '${c['add']} to add',
    if ((c['same'] as num) > 0) '${c['same']} already in the Book',
    if ((c['skip'] as num) > 0) '${c['skip']} skipped',
  ];
  final np = c['newPeople'] as num;
  final ni = c['newIpos'] as num;
  final extra = [
    if (np > 0) '$np new ${np == 1 ? 'person' : 'people'} (added as Quiet)',
    if (ni > 0) '$ni IPO${ni == 1 ? '' : 's'} only you will see',
  ];
  return '${parts.join(' · ')}${extra.isEmpty ? '.' : '. New: ${extra.join(', ')}.'}';
}

Map<String, String> bookQuery(({int? year, String? person, String? outcome}) f) => {
  if (f.year != null) 'year': '${f.year}',
  if (f.person != null) 'person': f.person!,
  if (f.outcome != null) 'outcome': f.outcome!,
};

class BookFilter extends Notifier<({int? year, String? person, String? outcome})> {
  @override
  ({int? year, String? person, String? outcome}) build() => (year: null, person: null, outcome: null);
  void set({
    int? year,
    String? person,
    String? outcome,
    bool clearYear = false,
    bool clearPerson = false,
    bool clearOutcome = false,
  }) => state = (
    year: clearYear ? null : (year ?? state.year),
    person: clearPerson ? null : (person ?? state.person),
    outcome: clearOutcome ? null : (outcome ?? state.outcome),
  );
}

final bookFilterProvider = NotifierProvider<BookFilter, ({int? year, String? person, String? outcome})>(BookFilter.new);
final ipoBookProvider = FutureProvider.autoDispose<J>((ref) {
  final f = ref.watch(bookFilterProvider);
  return ref.read(apiProvider).get<J>('/ipo/book', query: bookQuery(f));
});

/// Picks a sheet to bring in. Swapped for a fake in tests.
final bookPickerProvider = Provider<Future<BookFile?> Function()>(
  (_) => () async {
    final files = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: const ['xlsx', 'csv']);
    if (files.isEmpty) return null;
    return (bytes: await files.first.readAsBytes(), name: files.first.name);
  },
);

class IpoBookScreen extends ConsumerStatefulWidget {
  const IpoBookScreen({super.key});
  @override
  ConsumerState<IpoBookScreen> createState() => _IpoBookScreenState();
}

class _IpoBookScreenState extends ConsumerState<IpoBookScreen> {
  ({String id, int added})? _last;
  bool _busy = false;

  Future<void> _export() async {
    final toaster = Toaster.of(context);
    final f = ref.read(bookFilterProvider);
    final q = bookQuery(f).entries.map((e) => '${e.key}=${Uri.encodeQueryComponent(e.value)}').join('&');
    try {
      final bytes = await ref.read(apiProvider).downloadPath('/ipo/book/export${q.isEmpty ? '' : '?$q'}');
      await ref.read(externalOpenerProvider)(
        bytes,
        'orvyn-ipo-book${f.year == null ? '' : '-${f.year}'}.xlsx',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
    } catch (_) {
      toaster.show('The export didn’t work. Try again.', tone: ToastTone.danger);
    }
  }

  Future<void> _import() async {
    final toaster = Toaster.of(context);
    final file = await ref.read(bookPickerProvider)();
    if (file == null || !mounted) return;
    setState(() => _busy = true);
    try {
      final preview = await ref
          .read(apiProvider)
          .postBytes(
            '/ipo/book/imports',
            file.bytes,
            name: file.name,
            mime: file.name.toLowerCase().endsWith('.csv') ? 'text/csv' : 'application/octet-stream',
          );
      if (!mounted) return;
      final added = await showGlassSheet<int>(context, (_) => BookImportSheet(preview: preview));
      if (added != null && mounted) {
        setState(() => _last = (id: preview['id'] as String, added: added));
        ref.invalidate(ipoBookProvider);
        toaster.show('$added rows added to the Book', tone: ToastTone.success);
      }
    } catch (e) {
      toaster.show(e is ApiError ? e.message : 'The sheet couldn’t be read.', tone: ToastTone.danger);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _takeBack() async {
    final id = _last?.id;
    if (id == null) return;
    await ref.read(apiProvider).delete<dynamic>('/ipo/book/imports/$id');
    if (!mounted) return;
    setState(() => _last = null);
    ref.invalidate(ipoBookProvider);
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final b = ref.watch(ipoBookProvider).value;
    final f = ref.watch(bookFilterProvider);
    final filter = ref.read(bookFilterProvider.notifier);
    Widget chip(String label, bool on, VoidCallback tap, {Key? key}) => Padding(
      padding: const EdgeInsets.only(right: 6),
      child: ChoiceChip(key: key, label: Text(label), selected: on, onSelected: (_) => tap()),
    );
    Widget stat(String k, String v) => Expanded(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(k.toUpperCase(), style: OrvText.label(l).copyWith(fontSize: 10, color: l.c.text2)),
          Text(v, style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600, fontSize: 15)),
        ],
      ),
    );
    return OrvModule(
      module: 'ipo',
      child: Scaffold(
        body: SafeArea(
          child: RefreshIndicator(
            color: l.accent,
            onRefresh: () async => ref.invalidate(ipoBookProvider),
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
                      key: const Key('book-import'),
                      tooltip: 'Import Excel',
                      icon: Icon(LucideIcons.upload, color: l.c.text2),
                      onPressed: _busy ? null : _import,
                    ),
                    IconButton(
                      key: const Key('book-export'),
                      tooltip: 'Export',
                      icon: Icon(LucideIcons.download, color: l.c.text2),
                      onPressed: _export,
                    ),
                  ],
                ),
                const PageTitle('The Book', overline: 'Every IPO, person, allotment, sale and profit'),
                if (_last != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: Glass(
                      padding: const EdgeInsets.all(12),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              '${_last!.added} rows came in from your sheet. Balances with people didn’t change.',
                              style: OrvText.body(l).copyWith(fontSize: 13),
                            ),
                          ),
                          OrvButton(
                            key: const Key('book-take-back'),
                            label: 'Take it back',
                            small: true,
                            onPressed: _takeBack,
                          ),
                        ],
                      ),
                    ),
                  ),
                if (b == null)
                  const Padding(
                    padding: EdgeInsets.all(40),
                    child: Center(child: CircularProgressIndicator()),
                  )
                else ...[
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: [
                        chip('All years', f.year == null, () => filter.set(clearYear: true)),
                        for (final y in b['years'] as List)
                          chip('$y', f.year == y, () => filter.set(year: y as int), key: Key('book-year-$y')),
                      ],
                    ),
                  ),
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: [
                        chip('Everyone', f.person == null, () => filter.set(clearPerson: true)),
                        for (final p in b['people'] as List)
                          chip(
                            (p as J)['name'] as String,
                            f.person == p['id'],
                            () => filter.set(person: p['id'] as String),
                            key: Key('book-person-${p['id']}'),
                          ),
                      ],
                    ),
                  ),
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: [
                        chip('Any outcome', f.outcome == null, () => filter.set(clearOutcome: true)),
                        for (final o in outcomeWord.entries)
                          chip(
                            o.value,
                            f.outcome == o.key,
                            () => filter.set(outcome: o.key),
                            key: Key('book-outcome-${o.key}'),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 10),
                  Builder(
                    builder: (_) {
                      final t = b['totals'] as J;
                      int n(String k) => (t[k] as num).toInt();
                      return Glass(
                        key: const Key('book-totals'),
                        padding: const EdgeInsets.all(14),
                        child: Column(
                          children: [
                            Row(
                              children: [
                                stat('Applied', formatMoney(n('appliedMinor'))),
                                stat('Allotted', '${t['allottedPct']}% · ${t['allotted']}'),
                                stat('Gross gain', formatMoney(n('gainMinor'))),
                              ],
                            ),
                            const SizedBox(height: 10),
                            Row(
                              children: [
                                stat('Costs', formatMoney(n('costsMinor'))),
                                stat('Their shares', formatMoney(n('sharesMinor'))),
                                stat('My net', formatMoney(n('netMinor'))),
                              ],
                            ),
                          ],
                        ),
                      );
                    },
                  ),
                  const SizedBox(height: 12),
                  if ((b['rows'] as List).isEmpty)
                    Text(
                      'Nothing here yet. Rounds you run show up once people apply, or bring your old sheet in with Import.',
                      style: OrvText.muted(l).copyWith(fontSize: 13),
                    ),
                  for (final r in (b['rows'] as List).cast<J>())
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Glass(
                        key: Key('book-row-${r['applicationId']}'),
                        padding: const EdgeInsets.all(12),
                        child: InkWell(
                          // my own row: what I got and sold at; a partner's: their round
                          onTap: r['mine'] == true
                              ? () async {
                                  final saved = await showGlassSheet<bool>(context, (_) => MySaleSheet(row: r));
                                  if (saved == true) ref.invalidate(ipoBookProvider);
                                }
                              : () => context.push('/ipo/pool/rounds/${r['roundId']}'),
                          child: Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      '${r['ipo']} · ${r['person']}',
                                      style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600),
                                    ),
                                    Text(
                                      [
                                        '${r['lots']} lot${r['lots'] == 1 ? '' : 's'}',
                                        formatMoney((r['appliedMinor'] as num).toInt()),
                                        if (r['allottedLots'] != null) 'allotted ${r['allottedLots']}',
                                        if (r['soldPrice'] != null) 'sold ₹${r['soldPrice']}',
                                        if (r['shareMinor'] != null)
                                          'share ${formatMoney((r['shareMinor'] as num).toInt())}',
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
                                    r['netMinor'] == null ? '—' : formatMoney((r['netMinor'] as num).toInt()),
                                    style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600),
                                  ),
                                  OrvBadge(
                                    outcomeWord[r['outcome']] ?? '',
                                    tone: r['outcome'] == 'settled' ? l.c.success : null,
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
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

/// The preview: columns, rows, and what Confirm would do. Nothing is saved until Add. Pops with the rows added.
class BookImportSheet extends ConsumerStatefulWidget {
  const BookImportSheet({super.key, required this.preview});
  final J preview;
  @override
  ConsumerState<BookImportSheet> createState() => _BookImportSheetState();
}

class _BookImportSheetState extends ConsumerState<BookImportSheet> {
  late J _p = widget.preview;
  late final _api = ref.read(apiProvider);
  bool _busy = false;
  bool _done = false;

  @override
  void dispose() {
    // closed without adding: the preview is dropped
    if (!_done) _api.delete<dynamic>('/ipo/book/imports/${_p['id']}').ignore();
    super.dispose();
  }

  Future<void> _remap(String column, String? field) async {
    final m = {...(_p['mapping'] as J), column: field};
    final next = await ref.read(apiProvider).put<J>('/ipo/book/imports/${_p['id']}/mapping', {'mapping': m});
    if (mounted) setState(() => _p = next);
  }

  Future<void> _confirm() async {
    setState(() => _busy = true);
    try {
      final r = await ref.read(apiProvider).post<J>('/ipo/book/imports/${_p['id']}/confirm');
      _done = true;
      if (mounted) Navigator.of(context).pop((r['added'] as num).toInt());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final add = (_p['counts'] as J)['add'] as num;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Bring your sheet in', style: OrvText.heading(l)),
          const SizedBox(height: 4),
          Text(
            '${_p['fileName']} · ${importLine(_p)} Nothing is saved until you confirm.',
            key: const Key('book-import-line'),
            style: OrvText.muted(l).copyWith(fontSize: 12.5),
          ),
          const SizedBox(height: 10),
          Flexible(
            child: ListView(
              shrinkWrap: true,
              children: [
                Text(
                  _p['mappedBy'] == 'ai'
                      ? 'The AI matched the columns from their names only. Check them:'
                      : 'Columns matched by their names. Change any that are wrong:',
                  style: OrvText.muted(l).copyWith(fontSize: 12),
                ),
                for (final c in (_p['columns'] as List).cast<String>())
                  Row(
                    children: [
                      Expanded(child: Text(c, style: OrvText.body(l).copyWith(fontSize: 13))),
                      DropdownButton<String?>(
                        key: Key('book-col-$c'),
                        value: (_p['mapping'] as J)[c] as String?,
                        items: [
                          const DropdownMenuItem<String?>(value: null, child: Text('Not used')),
                          for (final e in bookFieldWord.entries)
                            DropdownMenuItem<String?>(value: e.key, child: Text(e.value)),
                        ],
                        onChanged: (v) => _remap(c, v),
                      ),
                    ],
                  ),
                const SizedBox(height: 8),
                for (final r in (_p['rows'] as List).cast<J>())
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            '${r['n']}. ${(r['ipo'] as String).isEmpty ? '—' : r['ipo']}${r['issue'] == 'new' && (r['ipo'] as String).isNotEmpty ? ' (new)' : ''}'
                            ' · ${(r['person'] as String).isEmpty ? '—' : r['person']}${r['partner'] == 'new' && (r['person'] as String).isNotEmpty ? ' (new)' : ''}'
                            '${r['why'] == null ? '' : '\n${r['why']}'}',
                            style: OrvText.body(l)
                                .copyWith(fontSize: 12.5, color: r['action'] == 'add' ? null : l.c.text2),
                          ),
                        ),
                        OrvBadge(_actionWord[r['action']] ?? '', tone: r['action'] == 'add' ? l.c.success : null),
                      ],
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: OrvButton(label: 'Cancel', onPressed: () => Navigator.of(context).pop()),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: OrvButton(
                  key: const Key('book-confirm'),
                  label: 'Add $add rows',
                  variant: ButtonVariant.primary,
                  loading: _busy,
                  onPressed: add == 0 || _busy ? null : _confirm,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// My own application's figures for the Book (spec 0035 §10): lots I got, and what I sold at. Pops true when saved.
class MySaleSheet extends ConsumerStatefulWidget {
  const MySaleSheet({super.key, required this.row});
  final J row;
  @override
  ConsumerState<MySaleSheet> createState() => _MySaleSheetState();
}

class _MySaleSheetState extends ConsumerState<MySaleSheet> {
  late final _lots = TextEditingController(text: widget.row['allottedLots']?.toString() ?? '');
  late final _price = TextEditingController(text: widget.row['soldPrice']?.toString() ?? '');
  final _costs = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _lots.dispose();
    _price.dispose();
    _costs.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final toaster = Toaster.of(context);
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).put<dynamic>('/ipo/issues/${widget.row['issueId']}/mine', {
        'allottedLots': int.tryParse(_lots.text.trim()),
        'soldPrice': num.tryParse(_price.text.trim()),
        if (num.tryParse(_costs.text.trim()) != null) 'saleCosts': num.parse(_costs.text.trim()),
      });
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      toaster.show(e is ApiError ? e.message : 'That didn’t work', tone: ToastTone.danger);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final lotSize = widget.row['lotSize'];
    Widget field(String label, TextEditingController c, Key key, {String? hint}) => Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: TextField(
        key: key,
        controller: c,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        decoration: InputDecoration(labelText: label, helperText: hint),
      ),
    );
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 8, 16, 24 + MediaQuery.viewInsetsOf(context).bottom),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('My application', style: OrvText.heading(l)),
          Text(widget.row['ipo'] as String, style: OrvText.muted(l).copyWith(fontSize: 12.5)),
          const SizedBox(height: 10),
          field(
            'Lots I got',
            _lots,
            const Key('my-lots'),
            hint: lotSize == null ? '0 if not allotted' : '$lotSize shares a lot · 0 if not allotted',
          ),
          field('Sold at (₹ a share)', _price, const Key('my-price'), hint: 'Leave empty if you still hold them.'),
          field('Brokerage and charges (₹)', _costs, const Key('my-costs')),
          OrvButton(
            key: const Key('my-save'),
            label: 'Save',
            variant: ButtonVariant.primary,
            loading: _busy,
            onPressed: _busy ? null : _save,
          ),
        ],
      ),
    );
  }
}
