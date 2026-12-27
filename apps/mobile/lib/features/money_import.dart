import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../core/api.dart' show ApiError;
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/money.dart';
import '../vault/vault.dart';
import 'money_kit.dart';
import 'money_ui.dart' show CategoryLook;
import 'today_kit.dart' show PickOption, pickOne;

/// Import statements on the phone (spec 0034 §7, boards PImport and PImportReview): pick PDFs, Excel or CSV files;
/// each is read by the server, which says which account it is, whether it adds up and what is new. Then a review of
/// what is new, one group at a time (spec 0037): each row cleaned and filed, a change going to every payment with that
/// name; and one tap brings it in (and one tap takes it back).

typedef StatementFile = ({Uint8List bytes, String name});

/// Picks statement files. Swapped for a fake in tests.
final statementPickerProvider = Provider<Future<List<StatementFile>> Function()>(
  (_) => () async {
    final files = await FilePicker.pickFiles(
      type: FileType.custom,
      allowedExtensions: const ['pdf', 'csv', 'xlsx', 'xls'],
    );
    return [for (final f in files) (bytes: await f.readAsBytes(), name: f.name)];
  },
);

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _monthsLong = [
  'January', 'February', 'March', 'April', 'May', 'June', //
  'July', 'August', 'September', 'October', 'November', 'December',
];
String _day(String d) {
  final x = DateTime.parse('${d.substring(0, 10)}T12:00:00');
  return '${x.day} ${_months[x.month - 1]}';
}

String _span(String from, String to) => from.substring(0, 4) == to.substring(0, 4)
    ? '${_day(from)} to ${_day(to)} ${to.substring(0, 4)}'
    : '${_day(from)} ${from.substring(0, 4)} to ${_day(to)} ${to.substring(0, 4)}';
int _n(Object? v) => (v as num? ?? 0).toInt();
String _mime(String name) {
  final n = name.toLowerCase();
  if (n.endsWith('.pdf')) return 'application/pdf';
  if (n.endsWith('.csv')) return 'text/csv';
  if (n.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (n.endsWith('.xls')) return 'application/vnd.ms-excel';
  return 'application/octet-stream';
}

const _vaultTitle = 'Statement password';

/// The other answer offered beside a suggestion that needs the person (the same as the web).
const _other = {
  'came-in': ('person', 'Paid me back'),
  'person': ('spend', 'Spending'),
  'spend': ('leave', 'Not mine'),
  'atm': ('spend', 'Spending'),
  'transfer': ('spend', 'Spending'),
  'refund': ('came-in', 'Income'),
  'card-bill': ('transfer', 'My transfer'),
  'cost': ('spend', 'Spending'),
  'leave': ('spend', 'Bring it in'),
};
const kindLabels = {
  'spend': 'Spending',
  'came-in': 'Came in',
  'transfer': 'My transfer',
  'person': 'With a person',
  'card-bill': 'Card bill',
  'atm': 'Move to Cash',
  'refund': 'Refund',
  'cost': 'Bank charge',
  'leave': 'Leave out',
};

/// The kinds that only move money: kept, never counted.
const _moved = ['person', 'transfer', 'card-bill', 'atm'];

/// "Axis ··4417": what the file says about its account; empty when it says nothing.
String _printed(Map<String, dynamic> r) =>
    [r['institution'] as String?, if (r['last4'] != null) '··${r['last4']}'].whereType<String>().join(' ');

class _Item {
  _Item(this.file) : key = '${file.name}-${DateTime.now().microsecondsSinceEpoch}';
  final String key;
  final StatementFile file;
  String status = 'reading'; // reading, locked, read, failed
  Map<String, dynamic>? read;
  String? error;
  bool wrong = false;
  int ms = 0;
}

/// The files being read, kept while moving between the start and a review.
final _store = <_Item>[];

/// Of the accounts a file could be, the one used most.
String? _bestOf(List<String> choices, List<TxItem> txs) {
  if (choices.isEmpty) return null;
  final n = <String, int>{};
  for (final t in txs) {
    if (t.accountId != null && choices.contains(t.accountId)) n[t.accountId!] = (n[t.accountId!] ?? 0) + 1;
  }
  return ([...choices]..sort((a, b) => (n[b] ?? 0).compareTo(n[a] ?? 0))).first;
}

/// A sub-page header: back, then the title.
class SubTop extends StatelessWidget {
  const SubTop(this.title, {super.key, this.aside});
  final String title;
  final Widget? aside;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Padding(
      // a full-screen page (no dock, no bell): a compact back header, 52 high (board PAccount)
      padding: EdgeInsets.fromLTRB(4, MediaQuery.paddingOf(context).top, 8, 0),
      child: SizedBox(
        height: 52,
        child: Row(
          children: [
            Semantics(
              button: true,
              label: 'Back',
              excludeSemantics: true,
              child: Press(
                onTap: () => Navigator.of(context).maybePop(),
                child: SizedBox(width: 44, height: 44, child: Icon(LucideIcons.chevronLeft, size: 24, color: l.c.text)),
              ),
            ),
            const SizedBox(width: 2),
            Expanded(
              child: Semantics(
                header: true,
                child: Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: OrvText.title(l).copyWith(fontSize: 18, fontWeight: FontWeight.w600, letterSpacing: -0.3),
                ),
              ),
            ),
            ?aside,
          ],
        ),
      ),
    );
  }
}

Future<void> openImport(BuildContext context) =>
    Navigator.of(context, rootNavigator: true).push(MaterialPageRoute<void>(builder: (_) => const ImportScreen()));

class ImportScreen extends ConsumerStatefulWidget {
  const ImportScreen({super.key});
  @override
  ConsumerState<ImportScreen> createState() => _ImportScreenState();
}

class _ImportScreenState extends ConsumerState<ImportScreen> {
  List<OpenItem> get _saved {
    final v = ref.read(vaultProvider);
    return v.status == VaultStatus.unlocked ? v.items.where((i) => i.title.startsWith(_vaultTitle)).toList() : const [];
  }

  Future<Map<String, dynamic>> _send(_Item it, String? password) => ref
      .read(apiProvider)
      .postBytes(
        '/money/statements',
        it.file.bytes,
        name: it.file.name,
        mime: _mime(it.file.name),
        headers: {'x-statement-password': ?password},
      );

  Future<bool> _read(_Item it, [String? password]) async {
    final t0 = DateTime.now();
    setState(() {
      it.status = 'reading';
      it.wrong = false;
    });
    try {
      final r = await _send(it, password);
      if (!mounted) return true;
      setState(() {
        it.status = 'read';
        it.read = r;
        it.ms = DateTime.now().difference(t0).inMilliseconds;
      });
      return true;
    } on ApiError catch (e) {
      if (e.code == 'password_needed' || e.code == 'password_wrong') {
        // a password kept in the Vault is tried first, once each
        if (password == null) {
          for (final s in _saved) {
            final pw = s.fields['password'];
            if (pw == null || pw.isEmpty) continue;
            try {
              final r = await _send(it, pw);
              if (!mounted) return true;
              setState(() {
                it.status = 'read';
                it.read = r;
                it.ms = DateTime.now().difference(t0).inMilliseconds;
              });
              return true;
            } on ApiError catch (_) {
              // the next one
            }
          }
        }
        if (mounted) {
          setState(() {
            it.status = 'locked';
            it.wrong = e.code == 'password_wrong' && password != null;
          });
        }
      } else if (mounted) {
        setState(() {
          it.status = 'failed';
          it.error = e.message;
        });
      }
      return false;
    }
  }

  Future<void> _pick() async {
    unawaited(HapticFeedback.selectionClick());
    final files = await ref.read(statementPickerProvider)();
    if (files.isEmpty || !mounted) return;
    final fresh = [for (final f in files) _Item(f)];
    setState(() => _store.insertAll(0, fresh));
    for (final it in fresh) {
      unawaited(_read(it));
    }
  }

  Future<void> _open(_Item it, String pw, bool keep) async {
    final ok = await _read(it, pw);
    if (!ok || !keep || ref.read(vaultProvider).status != VaultStatus.unlocked) return;
    final inst = it.read?['institution'] as String?;
    await ref.read(vaultProvider.notifier).saveItem(null, {
      'kind': 'note',
      'title': '$_vaultTitle${inst != null ? ', $inst' : ''}',
      'fields': {'password': pw},
      'notes': 'Opens bank statements when you import them.',
      'attachments': const <Object>[],
    });
    if (mounted) Toaster.of(context).show('Kept in your Vault', body: 'The next locked statements open with it.');
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final bottom = MediaQuery.paddingOf(context).bottom;
    return Scaffold(
      backgroundColor: l.c.bg,
      body: Column(
        children: [
          const SubTop('Import statements'),
          Expanded(
            child: ListView(
              padding: EdgeInsets.fromLTRB(14, 4, 14, bottom + 40),
              children: [
                Semantics(
                  button: true,
                  label: 'Pick statements',
                  excludeSemantics: true,
                  child: Press(
                    radius: 22,
                    onTap: _pick,
                    child: CustomPaint(
                      painter: _Dashed(l.c.lineStrong),
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(24, 30, 24, 30),
                        child: Column(
                          children: [
                            Icon(LucideIcons.fileDown, size: 30, color: l.c.accentInk),
                            const SizedBox(height: 12),
                            Text(
                              'Pick statements',
                              style: OrvText.body(l).copyWith(fontSize: 16, fontWeight: FontWeight.w600),
                            ),
                            const SizedBox(height: 6),
                            Text(
                              'PDF, Excel or CSV. Or share them to ORVYN from your bank’s app or mail.',
                              textAlign: TextAlign.center,
                              style: OrvText.small(l).copyWith(fontSize: 15, height: 1.5),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                for (final it in _store)
                  _FileCard(
                    key: ValueKey(it.key),
                    it: it,
                    onOpen: (pw, keep) => _open(it, pw, keep),
                    onRemove: () => setState(() => _store.remove(it)),
                    onReview: () async {
                      final done = await Navigator.of(context, rootNavigator: true).push<bool>(
                        MaterialPageRoute(
                          builder: (_) => ImportReview(file: it.file, read: it.read!),
                        ),
                      );
                      if (done == true && mounted) setState(() => _store.remove(it));
                    },
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Dashed extends CustomPainter {
  _Dashed(this.colour);
  final Color colour;
  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = colour
      ..strokeWidth = 2
      ..style = PaintingStyle.stroke;
    final path = Path()..addRRect(RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(22)));
    for (final m in path.computeMetrics()) {
      for (var d = 0.0; d < m.length; d += 13) {
        canvas.drawPath(m.extractPath(d, d + 7), p);
      }
    }
  }

  @override
  bool shouldRepaint(_Dashed old) => old.colour != colour;
}

class _FileCard extends ConsumerStatefulWidget {
  const _FileCard({super.key, required this.it, required this.onOpen, required this.onRemove, required this.onReview});
  final _Item it;
  final void Function(String pw, bool keep) onOpen;
  final VoidCallback onRemove;
  final VoidCallback onReview;
  @override
  ConsumerState<_FileCard> createState() => _FileCardState();
}

class _FileCardState extends ConsumerState<_FileCard> {
  final _pw = TextEditingController();
  bool _keep = true;
  @override
  void dispose() {
    _pw.dispose();
    super.dispose();
  }

  Widget _shell(Widget tile, String sub, Widget body) {
    final l = context.orv;
    return Semantics(
      container: true,
      label: widget.it.file.name,
      explicitChildNodes: true,
      child: Container(
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
        decoration: BoxDecoration(
          color: l.c.surface,
          borderRadius: BorderRadius.circular(24),
          border: Border.all(color: l.c.line),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                tile,
                const SizedBox(width: 16),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        widget.it.file.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w600),
                      ),
                      Text(sub, style: OrvText.small(l).copyWith(fontSize: 15)),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),
            body,
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final it = widget.it;
    const tileSize = 48.0;
    if (it.status == 'reading') {
      return _shell(
        const Tile(soft: 'neutral', icon: LucideIcons.fileText, size: tileSize),
        'Reading…',
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (final w in [0.8, 0.65, 0.5])
              FractionallySizedBox(
                widthFactor: w,
                child: Container(
                  height: 14,
                  margin: const EdgeInsets.only(bottom: 8),
                  decoration: BoxDecoration(color: l.c.sunken, borderRadius: BorderRadius.circular(5)),
                ),
              ),
          ],
        ),
      );
    }
    if (it.status == 'failed') {
      return _shell(
        const Tile(soft: 'warning', icon: LucideIcons.triangleAlert, size: tileSize),
        'Not read',
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(it.error ?? '', style: OrvText.small(l).copyWith(fontSize: 14.5)),
            const SizedBox(height: 10),
            MButton('Remove', height: 40, onTap: widget.onRemove),
          ],
        ),
      );
    }
    if (it.status == 'locked') {
      final vaultOpen = ref.watch(vaultProvider).status == VaultStatus.unlocked;
      void open() {
        if (_pw.text.isNotEmpty) widget.onOpen(_pw.text, _keep);
      }

      return _shell(
        const Tile(soft: 'warning', icon: LucideIcons.lock, size: tileSize),
        'Locked by the bank',
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Password for this statement', style: OrvText.small(l).copyWith(fontSize: 15)),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _pw,
                    obscureText: true,
                    autocorrect: false,
                    enableSuggestions: false,
                    onSubmitted: (_) => open(),
                    onChanged: (_) => setState(() {}),
                    decoration: mField(
                      l,
                      hint: 'Your bank’s mail says how',
                      error: it.wrong ? 'That password didn’t open it.' : null,
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                MButton('Open', tone: 'primary', height: 48, onTap: _pw.text.isEmpty ? null : open),
              ],
            ),
            const SizedBox(height: 12),
            if (vaultOpen)
              Semantics(
                checked: _keep,
                label: 'Keep it in my Vault and open the next ones for me',
                excludeSemantics: true,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => setState(() => _keep = !_keep),
                  child: Row(
                    children: [
                      Icon(
                        _keep ? LucideIcons.squareCheck : LucideIcons.square,
                        size: 22,
                        color: _keep ? l.c.accentFill : l.c.text3,
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'Keep it in my Vault and open the next ones for me',
                          style: OrvText.small(l).copyWith(fontSize: 14.5),
                        ),
                      ),
                    ],
                  ),
                ),
              )
            else
              Text('Opened once, here. ORVYN doesn’t keep it.', style: OrvText.caption(l)),
          ],
        ),
      );
    }
    final r = it.read;
    if (r == null) return const SizedBox.shrink();
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    final imports = ref.watch(importsProvider).value ?? const <MoneyRow>[];
    final choices = [for (final c in (r['choices'] as List?) ?? const []) '$c'];
    final accId = (r['accountId'] as String?) ?? (choices.length > 1 ? _bestOf(choices, txs) : null);
    final acc = accounts.where((a) => a.id == accId).firstOrNull;
    final rows = [for (final x in (r['rows'] as List?) ?? const []) x as Map<String, dynamic>];
    if (r['same'] == true) {
      final was = imports
          .where(
            (i) =>
                i.data['accountId'] == r['accountId'] &&
                i.data['from'] == r['from'] &&
                i.data['to'] == r['to'] &&
                i.data['state'] == 'in',
          )
          .firstOrNull;
      final at = was?.data['broughtInAt'] as String?;
      final d = at == null ? null : DateTime.parse(at).toLocal();
      return _shell(
        const Tile(soft: 'success', icon: LucideIcons.check, size: tileSize),
        d != null ? 'Brought in before, ${d.day} ${_monthsLong[d.month - 1]}' : 'Brought in before',
        Text(
          'The same file, so there’s nothing new in it.${rows.isNotEmpty ? ' All ${rows.length} payments are here.' : ''}',
          style: OrvText.body(l).copyWith(fontSize: 14.5, color: l.c.text2, height: 1.5),
        ),
      );
    }
    final counts = {'needs': 0, 'spend': 0, 'income': 0, 'moved': 0, 'here': 0, 'left': 0};
    for (final x in rows) {
      counts[x['group'] as String] = (counts[x['group'] as String] ?? 0) + 1;
    }
    final last = rows.reversed.where((x) => x['balanceMinor'] != null).firstOrNull;
    final from = r['from'] as String?;
    final to = r['to'] as String?;
    final prev =
        imports
            .where(
              (i) =>
                  i.data['accountId'] != null &&
                  i.data['accountId'] == r['accountId'] &&
                  i.data['state'] == 'in' &&
                  i.data['to'] != null &&
                  from != null &&
                  (i.data['to'] as String).compareTo(from) < 0,
            )
            .toList()
          ..sort((a, b) => (b.data['to'] as String).compareTo(a.data['to'] as String));
    final gap = prev.isNotEmpty && from != null
        ? DateTime.parse(from).difference(DateTime.parse(prev.first.data['to'] as String)).inDays - 1
        : null;
    final proof = r['proof'] as Map?;
    final ok = proof?['ok'] as bool?;
    final secs = (it.ms / 1000).round().clamp(1, 999);
    final inst = r['institution'] as String?;
    final printed = _printed(r);
    Widget check(bool? good, String text, String aside) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 7),
      child: Row(
        children: [
          Icon(
            good == false ? LucideIcons.triangleAlert : LucideIcons.check,
            size: 19,
            color: good == false ? l.c.warning : l.c.success,
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Text(
              text,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: OrvText.body(l).copyWith(fontSize: 14.5),
            ),
          ),
          const SizedBox(width: 8),
          Text(
            aside,
            style: OrvText.small(l).copyWith(fontSize: 15, fontFeatures: const [FontFeature.tabularFigures()]),
          ),
        ],
      ),
    );
    return _shell(
      Tile(
        bank: inst ?? acc?.institution,
        colour: bankColour(inst ?? acc?.institution, kind: r['kind'] == 'card' ? 'card' : 'bank'),
        letter: initialOf(acc?.name ?? inst ?? '?', inst ?? acc?.institution),
        size: tileSize,
      ),
      '${rows.length} lines, read in $secs second${secs > 1 ? 's' : ''}',
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          check(
            acc != null || printed.isNotEmpty,
            acc != null && choices.isEmpty
                ? accountLabel(acc)
                : printed.isNotEmpty
                ? printed
                : (acc != null ? accountLabel(acc) : 'Account'),
            r['accountId'] != null
                ? 'from the header'
                : choices.length > 1
                ? 'check which'
                : printed.isNotEmpty
                ? 'new here'
                : 'pick one',
          ),
          if (from != null && to != null)
            check(
              gap == null || gap <= 0,
              _span(from, to),
              gap == null
                  ? 'first one'
                  : gap <= 0
                  ? 'no gap'
                  : '$gap days missing',
            ),
          check(
            ok,
            ok == false
                ? 'Doesn’t add up'
                : ok == true
                ? 'Adds up to the last rupee'
                : 'No balances in it to check',
            last != null ? 'ends ${money(_n(last['balanceMinor']))}' : '',
          ),
          check(
            counts['needs']! > 0 ? null : true,
            '${counts['spend']! + counts['income']! + counts['moved']!} new${counts['needs']! > 0 ? ', ${counts['needs']} need you' : ''}',
            '${counts['here']} already here',
          ),
          const SizedBox(height: 16),
          MButton('Look and bring in', tone: 'primary', height: 48, onTap: widget.onReview),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------------ review

const _tabs = [
  ('needs', 'Needs you'),
  ('spend', 'Spending'),
  ('income', 'Came in'),
  ('moved', 'Doesn’t count'),
  ('here', 'Already here'),
  ('left', 'Left out'),
];

class ImportReview extends ConsumerStatefulWidget {
  const ImportReview({super.key, required this.file, required this.read});
  final StatementFile file;
  final Map<String, dynamic> read;
  @override
  ConsumerState<ImportReview> createState() => _ImportReviewState();
}

class _ImportReviewState extends ConsumerState<ImportReview> {
  late Map<String, dynamic> _read = widget.read;
  late String? _accountId = widget.read['accountId'] as String?;
  final _answers = <String, Map<String, Object?>>{};
  String? _tab;
  bool _busy = false;
  bool _picked = false;
  late final _newName = TextEditingController(text: widget.read['institution'] != null ? _printed(widget.read) : '');

  /// the last change, when it went to the other payments with that name too
  ({int n, Map<String, Map<String, Object?>?> before})? _spread;

  @override
  void dispose() {
    _newName.dispose();
    super.dispose();
  }

  List<Map<String, dynamic>> get _rows => [
    for (final x in (_read['rows'] as List?) ?? const []) x as Map<String, dynamic>,
  ];
  List<String> get _choices => [for (final c in (_read['choices'] as List?) ?? const []) '$c'];
  String _kindOf(Map<String, dynamic> r) =>
      (_answers['${r['n']}']?['kind'] as String?) ?? ((r['suggestion'] as Map)['kind'] as String);

  Future<void> _choose(String? id) async {
    setState(() => _accountId = id);
    if (id == null) return;
    final r = await ref.read(apiProvider).post<Map<String, dynamic>>('/money/statements/${_read['importId']}/account', {
      'accountId': id,
    });
    // what the file itself said stays
    if (mounted) {
      setState(
        () => _read = {
          ...r,
          for (final k in const ['institution', 'choices', 'accountId']) k: _read[k],
        },
      );
    }
  }

  void _set(int n, Map<String, Object?>? a) {
    unawaited(HapticFeedback.selectionClick());
    setState(() => a == null ? _answers.remove('$n') : _answers['$n'] = a);
  }

  Map<String, Object?> _answerOf(Map<String, dynamic> r) =>
      _answers['${r['n']}'] ??
      {'kind': (r['suggestion'] as Map)['kind'], 'categoryId': (r['suggestion'] as Map)['categoryId']};
  bool _sure(Map<String, dynamic> r) => (r['suggestion'] as Map)['sure'] != false || _answers.containsKey('${r['n']}');

  /// What a row is, said once for every payment with that name.
  void _answer(Map<String, dynamic> r, Map<String, Object?> a) {
    unawaited(HapticFeedback.selectionClick());
    final others = a['kind'] == 'leave'
        ? const <Map<String, dynamic>>[]
        : [
            for (final x in _rows)
              if (x['n'] != r['n'] &&
                  x['payee'] == r['payee'] &&
                  x['direction'] == r['direction'] &&
                  (x['match'] as Map)['kind'] == 'new' &&
                  x['group'] != 'needs')
                x,
          ];
    setState(() {
      _spread = others.isEmpty
          ? null
          : (n: _n(r['n']), before: {for (final x in others) '${x['n']}': _answers['${x['n']}']});
      _answers['${r['n']}'] = a;
      for (final x in others) {
        _answers['${x['n']}'] = a;
      }
    });
  }

  void _onlyThis() => setState(() {
    for (final MapEntry(key: n, value: a) in _spread!.before.entries) {
      a == null ? _answers.remove(n) : _answers[n] = a;
    }
    _spread = null;
  });

  Future<void> _pick(Map<String, dynamic> r) async {
    final credit = r['direction'] == 'credit';
    final cats = [
      for (final c in ref.read(categoriesProvider).value ?? const <CategoryItem>[])
        if (!c.archived && c.kind == (credit ? 'income' : 'expense')) c,
    ];
    final now = _answerOf(r);
    final v = await pickOne<String>(context, '${r['payee']} is', [
      for (final c in cats) PickOption('c:${c.id}', c.name, icon: c.iconData, selected: now['categoryId'] == c.id),
      for (final k in _moved)
        if (!credit || k != 'atm')
          PickOption(
            k,
            kindLabels[k]!,
            sub: 'Doesn’t count',
            icon: LucideIcons.arrowLeftRight,
            selected: now['kind'] == k,
          ),
      PickOption('leave', 'Leave out', icon: LucideIcons.circleSlash, selected: now['kind'] == 'leave'),
    ]);
    if (v == null || !mounted) return;
    final c = v.startsWith('c:') ? cats.firstWhere((x) => 'c:${x.id}' == v) : null;
    _answer(
      r,
      c == null
          ? {'kind': v, 'categoryId': null}
          : {
              'kind': credit ? (c.slug == 'refunds' ? 'refund' : 'came-in') : (c.slug == 'fees' ? 'cost' : 'spend'),
              'categoryId': c.id,
            },
    );
  }

  Future<void> _bringIn() async {
    setState(() => _busy = true);
    final toaster = Toaster.of(context);
    final nav = Navigator.of(context);
    final api = ref.read(apiProvider);
    final sync = ref.read(syncProvider);
    try {
      var acct = _accountId;
      if (acct == null) {
        acct = await ref.read(moneyActionsProvider).saveAccount(null, {
          'name': _newName.text.trim(),
          'kind': _read['kind'],
          'institution': _read['institution'],
          'last4': _read['last4'],
        });
        await sync.sync().catchError((Object _) {});
      }
      final r = await api.post<Map<String, dynamic>>('/money/statements/${_read['importId']}/bring-in', {
        'accountId': acct,
        'answers': _answers,
        'missing': const <String, String>{},
      });
      unawaited(sync.sync().catchError((Object _) {}));
      final id = _read['importId'];
      final extra = [
        if (_n(r['joined']) > 0) '${r['joined']} already here',
        if (_n(r['toCheck']) > 0) '${r['toCheck']} to check',
      ].join(' · ');
      unawaited(HapticFeedback.mediumImpact());
      toaster.show(
        '${r['added']} brought in',
        body: extra.isEmpty ? null : extra,
        tone: ToastTone.success,
        action: 'Undo',
        onAction: () async {
          final u = await api.post<Map<String, dynamic>>('/money/statements/$id/undo', const {});
          unawaited(sync.sync().catchError((Object _) {}));
          u['undone'] == true
              ? toaster.show('Statement taken back')
              : toaster.show('Can’t take it back', body: u['blockedBy'] as String?, tone: ToastTone.danger);
        },
      );
      nav.pop(true);
    } on Exception catch (e) {
      if (mounted) setState(() => _busy = false);
      toaster.show('Not brought in', body: e is ApiError ? e.message : null, tone: ToastTone.danger);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final accounts = ref.watch(accountsProvider).value ?? const <AccountItem>[];
    final txs = ref.watch(transactionsProvider).value ?? const <TxItem>[];
    if (!_picked && _read['accountId'] == null) {
      _picked = true;
      // one account of that bank with other digits: most likely another account, so a new one is offered first
      final best = _choices.length > 1 ? _bestOf(_choices, txs) : null;
      if (best != null) WidgetsBinding.instance.addPostFrameCallback((_) => _choose(best));
    }
    final acc = accounts.where((a) => a.id == _accountId).firstOrNull;
    final rows = _rows;
    final groups = <String, List<Map<String, dynamic>>>{};
    for (final r in rows) {
      (groups[r['group'] as String] ??= []).add(r);
    }
    groups['spend']?.sort((a, b) {
      int late(Map<String, dynamic> r) => (r['suggestion'] as Map)['sure'] == false ? 0 : 1;
      return late(a) != late(b) ? late(a) - late(b) : _n(a['n']) - _n(b['n']);
    });
    final needs = groups['needs'] ?? const [];
    final open = needs.where((r) => !_answers.containsKey('${r['n']}')).length;
    final toAnswer = open + (groups['spend'] ?? const []).where((r) => !_sure(r)).length;
    final coming = rows
        .where((r) => r['group'] != 'here' && _kindOf(r) != 'leave' && _answers['${r['n']}']?['kind'] != 'join')
        .length;
    final inst = _read['institution'] as String?;
    final printed = _printed(_read);
    final title = acc != null ? accountLabel(acc) : (_printed(_read).isNotEmpty ? _printed(_read) : '${_read['name']}');
    final from = _read['from'] as String?;
    final to = _read['to'] as String?;
    final last = rows.reversed.where((x) => x['balanceMinor'] != null).firstOrNull;
    final ok = (_read['proof'] as Map?)?['ok'] as bool?;
    final tab = _tab ?? _tabs.where((t) => (groups[t.$1] ?? const []).isNotEmpty).firstOrNull?.$1;
    final cats = ref.watch(categoriesProvider).value ?? const <CategoryItem>[];
    final bottom = MediaQuery.paddingOf(context).bottom;
    final byId = {for (final t in txs) t.id: t};
    String txLabel(String id) {
      final t = byId[id];
      return t == null
          ? 'a payment'
          : '${t.merchant.isNotEmpty ? t.merchant : t.title}, ${_day(t.occurredAt.toIso8601String())}';
    }

    Widget section(String key, List<Widget> children) =>
        Column(key: ValueKey(key), crossAxisAlignment: CrossAxisAlignment.stretch, children: children);
    Widget listRow(Map<String, dynamic> r, Widget? control) => MRow(
      title: '${r['payee']}',
      sub: [
        _day(r['date'] as String),
        if (control == null)
          '${(r['match'] as Map)['why'] ?? (r['suggestion'] as Map)['why']}'
        else if ('${r['note'] ?? ''}'.isNotEmpty)
          '${r['note']}',
      ].join('. '),
      value: '${r['direction'] == 'credit' ? '+' : '−'}${money(_n(r['amountMinor']))}',
      valueColour: r['direction'] == 'credit' ? l.c.success : null,
      trailing: control,
    );
    Widget kindPick(Map<String, dynamic> r) {
      final a = _answerOf(r);
      final kind = '${a['kind']}';
      final cat = cats.where((c) => c.id == a['categoryId']).firstOrNull;
      final text = _moved.contains(kind) || kind == 'leave'
          ? kindLabels[kind]!
          : cat?.name ?? (r['direction'] == 'credit' ? 'Income' : 'Pick what for');
      return Padding(
        padding: const EdgeInsets.only(left: 10),
        child: Semantics(
          button: true,
          label: '${r['payee']} is $text',
          excludeSemantics: true,
          child: Press(
            onTap: () => _pick(r),
            child: MPill(text, icon: LucideIcons.chevronDown, tone: _sure(r) ? 'neutral' : 'warning'),
          ),
        ),
      );
    }

    return Scaffold(
      backgroundColor: l.c.bg,
      body: Column(
        children: [
          SubTop(title),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(14, 4, 14, 20),
              children: [
                Panel(
                  padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                  child: Row(
                    children: [
                      Tile(
                        bank: inst ?? acc?.institution,
                        colour: bankColour(inst ?? acc?.institution, kind: _read['kind'] == 'card' ? 'card' : 'bank'),
                        letter: initialOf(acc?.name ?? inst ?? '?', inst ?? acc?.institution),
                        size: 32,
                      ),
                      const SizedBox(width: 16),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              from != null && to != null ? _span(from, to) : '${_read['name']}',
                              style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w600),
                            ),
                            Text(
                              '${rows.length} lines${last != null ? ', ends at ${money(_n(last['balanceMinor']))}' : ''}',
                              style: OrvText.small(l).copyWith(fontSize: 15),
                            ),
                          ],
                        ),
                      ),
                      if (ok == true)
                        const MPill('Adds up', tone: 'success', icon: LucideIcons.check)
                      else if (ok == false)
                        const MPill('Doesn’t add up', tone: 'warning'),
                    ],
                  ),
                ),
                if (_read['accountId'] == null)
                  Panel(
                    title: printed.isEmpty || _choices.length > 1 ? 'Which account is it?' : '$printed is new here',
                    sub: _choices.length > 1
                        ? 'It could be one of these.'
                        : _choices.isNotEmpty
                        ? 'Bringing it in adds it. Pick yours if it’s the same one.'
                        : printed.isNotEmpty
                        ? 'Bringing it in adds the account.'
                        : 'The file doesn’t say.',
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (final (i, a)
                            in accounts
                                .where((a) => !a.archived && (_choices.isEmpty || _choices.contains(a.id)))
                                .indexed)
                          MRow(
                            first: i == 0,
                            tile: Tile(
                              bank: a.institution,
                              colour: bankColour(a.institution, kind: a.kind),
                              letter: initialOf(a.name, a.institution),
                            ),
                            title: accountLabel(a),
                            trailing: Icon(
                              a.id == _accountId ? LucideIcons.circleCheck : LucideIcons.circle,
                              color: a.id == _accountId ? l.c.accentFill : l.c.text3,
                            ),
                            onTap: () => _choose(a.id == _accountId ? null : a.id),
                          ),
                        if (_accountId == null) ...[
                          const SizedBox(height: 8),
                          TextField(
                            controller: _newName,
                            onChanged: (_) => setState(() {}),
                            decoration: mField(l, hint: 'Or a new account: HDFC Savings'),
                          ),
                        ],
                      ],
                    ),
                  ),
                SizedBox(
                  height: 48,
                  child: ListView(
                    scrollDirection: Axis.horizontal,
                    children: [
                      for (final t in _tabs)
                        if ((groups[t.$1] ?? const []).isNotEmpty)
                          Padding(
                            padding: const EdgeInsets.only(right: 8, bottom: 12),
                            child: Semantics(
                              button: true,
                              selected: tab == t.$1,
                              label: t.$2,
                              excludeSemantics: true,
                              child: Press(
                                onTap: () => setState(() => _tab = t.$1),
                                child: AnimatedContainer(
                                  duration: OrvTokens.durationFast,
                                  padding: const EdgeInsets.symmetric(horizontal: 18),
                                  alignment: Alignment.center,
                                  decoration: BoxDecoration(
                                    color: tab == t.$1 ? l.c.inverse : l.c.sunken,
                                    borderRadius: BorderRadius.circular(16),
                                  ),
                                  child: Text(
                                    '${t.$2} ${t.$1 == 'needs' ? open : groups[t.$1]!.length}',
                                    style: OrvText.body(l).copyWith(
                                      fontSize: 14.5,
                                      fontWeight: FontWeight.w500,
                                      color: tab == t.$1 ? l.c.onInverse : l.c.text2,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                    ],
                  ),
                ),
                if (tab == 'needs')
                  section('needs', [
                    for (final r in needs)
                      () {
                        final n = _n(r['n']);
                        final a = _answers['$n'];
                        final match = r['match'] as Map;
                        final unsure = match['kind'] == 'unsure';
                        final sugg = (r['suggestion'] as Map)['kind'] as String;
                        final other = _other[sugg] ?? ('leave', 'Leave out');
                        final choices = unsure
                            ? [
                                (
                                  'Same as ${txLabel('${(match['txIds'] as List).first}')}',
                                  <String, Object?>{'kind': 'join', 'txId': '${(match['txIds'] as List).first}'},
                                  a?['kind'] == 'join',
                                ),
                                ('A new one', <String, Object?>{'kind': sugg}, a != null && a['kind'] != 'join'),
                              ]
                            : [
                                (kindLabels[sugg] ?? sugg, <String, Object?>{'kind': sugg}, a?['kind'] == sugg),
                                (other.$2, <String, Object?>{'kind': other.$1}, a != null && a['kind'] == other.$1),
                              ];
                        return Panel(
                          padding: const EdgeInsets.fromLTRB(20, 18, 20, 20),
                          label: '${r['payee']}',
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Text(
                                '${r['payee']}, ${money(_n(r['amountMinor']))} ${r['direction'] == 'credit' ? 'in' : 'out'}',
                                style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w500),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                '${_day(r['date'] as String)}. ${unsure ? match['why'] : (r['suggestion'] as Map)['why']}',
                                style: OrvText.small(l).copyWith(fontSize: 15, height: 1.45),
                              ),
                              const SizedBox(height: 14),
                              Row(
                                children: [
                                  for (final (i, c) in choices.indexed) ...[
                                    if (i > 0) const SizedBox(width: 10),
                                    Expanded(
                                      child: Semantics(
                                        selected: c.$3,
                                        child: MButton(
                                          c.$1,
                                          height: 48,
                                          icon: c.$3 ? LucideIcons.check : null,
                                          tone: c.$3 ? 'primary' : (i == 0 && a == null ? 'soft' : 'outline'),
                                          onTap: () => _set(n, c.$3 ? null : c.$2),
                                        ),
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                            ],
                          ),
                        );
                      }(),
                  ]),
                for (final (key, title, note) in const [
                  ('spend', 'Spending', 'Change one and every payment with that name follows.'),
                  ('income', 'Came in', 'Change one and every payment with that name follows.'),
                  ('moved', 'Doesn’t count', 'Kept, and in your balances. Never in spending or income.'),
                  ('here', 'Already here', 'The statement only confirms them. Nothing is added twice.'),
                  ('left', 'Left out', 'Never counted. You can still bring one in.'),
                ])
                  if (tab == key)
                    section(key, [
                      Panel(
                        title: title,
                        sub: note,
                        child: Column(
                          children: [
                            for (final r in groups[key] ?? const <Map<String, dynamic>>[]) ...[
                              Opacity(
                                opacity:
                                    (_kindOf(r) == 'leave' && key != 'left') ||
                                        (_moved.contains(_kindOf(r)) && (key == 'spend' || key == 'income'))
                                    ? 0.55
                                    : 1,
                                child: listRow(r, key == 'here' ? null : kindPick(r)),
                              ),
                              if (_spread?.n == r['n'])
                                Row(
                                  mainAxisAlignment: MainAxisAlignment.end,
                                  children: [
                                    Text('And ${_spread!.before.length} more.', style: OrvText.small(l)),
                                    TextButton(onPressed: _onlyThis, child: const Text('Only this one')),
                                  ],
                                ),
                            ],
                          ],
                        ),
                      ),
                    ]),
              ],
            ),
          ),
          Container(
            padding: EdgeInsets.fromLTRB(16, 14, 16, bottom + 14),
            decoration: BoxDecoration(
              color: l.c.surface,
              border: Border(top: BorderSide(color: l.c.line)),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (toAnswer > 0) ...[
                  Text(
                    '$toAnswer still to answer. If you leave them, they come in marked “to check”.',
                    style: OrvText.small(l).copyWith(fontSize: 15, height: 1.45),
                  ),
                  const SizedBox(height: 12),
                ],
                MButton(
                  'Bring in $coming payment${coming == 1 ? '' : 's'}',
                  tone: 'primary',
                  height: 48,
                  busy: _busy,
                  onTap: _read['same'] == true || (_accountId == null && _newName.text.trim().isEmpty)
                      ? null
                      : _bringIn,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
