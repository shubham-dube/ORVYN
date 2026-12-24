import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/calendar.dart' show urlOpenerProvider;
import '../app/state.dart';
import '../core/api.dart';
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import 'common.dart';
import 'sheets.dart';

typedef J = Map<String, dynamic>;

/// Apply on the phone (spec 0036): paste links, answer what it asks, read what was written, Submit or Stop. The forms
/// are filled in Chrome on the computer.
void _onChange(Ref ref) {
  Timer? soon;
  final sub = ref.watch(realtimeProvider).messages.listen((m) {
    if (m['type'] != 'apply.changed') return;
    soon?.cancel();
    soon = Timer(const Duration(milliseconds: 250), ref.invalidateSelf);
  });
  ref.onDispose(() {
    soon?.cancel();
    sub.cancel();
  });
}

final applyProvider = FutureProvider.autoDispose<J>((ref) {
  _onChange(ref);
  return ref.read(apiProvider).get<J>('/apply');
});
final applyOneProvider = FutureProvider.autoDispose.family<J, String>((ref, id) {
  _onChange(ref);
  return ref.read(apiProvider).get<J>('/apply/applications/$id');
});
final applySettingsProvider = FutureProvider.autoDispose<J>((ref) => ref.read(apiProvider).get<J>('/apply/settings'));

const _sites = {
  'greenhouse': 'Greenhouse',
  'lever': 'Lever',
  'ashby': 'Ashby',
  'workable': 'Workable',
  'gforms': 'Google Forms',
  'workday': 'Workday',
  'smartrecruiters': 'SmartRecruiters',
  'oracle': 'Oracle',
  'eightfold': 'Eightfold',
  'successfactors': 'SuccessFactors',
  'icims': 'iCIMS',
  'linkedin': 'LinkedIn',
  'own': 'Own site',
};

/// What waits for me in its tab on the computer, not here.
const _onPc = {
  'captcha',
  'login',
  'code',
  'promise',
  'warning',
  'stuck',
  'unknown',
  'account',
  'vault',
  'unconfirmed',
  'tab',
};
const _mailWord = {
  'interview': 'Interview',
  'offer': 'Offer',
  'test': 'Test',
  'question': 'Asks you',
  'confirmation': 'Received',
  'rejection': 'No',
  'fake': 'Looks fake',
  'other': 'Mail',
};

List<J> _list(dynamic v) => [for (final x in (v as List? ?? const [])) Map<String, dynamic>.from(x as Map)];
String _name(J a) {
  final c = a['company'] as String? ?? '';
  if (c.isNotEmpty) return c;
  return (Uri.tryParse(a['url'] as String? ?? '')?.host ?? 'A job').replaceFirst('www.', '');
}

String _clock(String iso) {
  final d = DateTime.parse(iso).toLocal();
  final now = DateTime.now();
  final h = d.hour % 12 == 0 ? 12 : d.hour % 12;
  final t = '$h:${d.minute.toString().padLeft(2, '0')} ${d.hour < 12 ? 'am' : 'pm'}';
  const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return d.year == now.year && d.month == now.month && d.day == now.day ? t : '${d.day} ${m[d.month - 1]}, $t';
}

/// Runs one press and says it when the server refuses.
Future<bool> _do(BuildContext context, Future<void> Function() f) async {
  try {
    await f();
    return true;
  } on ApiError catch (e) {
    if (context.mounted) Toaster.of(context).show(e.message, tone: ToastTone.danger);
    return false;
  }
}

class _Mark extends StatelessWidget {
  const _Mark(this.name, {this.size = 36});
  final String name;
  final double size;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final words = name.split(RegExp(r'[\s.\-]+')).where((w) => w.isNotEmpty).take(2);
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        alignment: Alignment.center,
        decoration: ShapeDecoration(color: l.tint(l.accent), shape: smoothShape(OrvTokens.radiusSm)),
        child: Text(
          words.map((w) => w.characters.first.toUpperCase()).join(),
          style: OrvText.caption(l).copyWith(color: l.accent, fontWeight: FontWeight.w600),
        ),
      ),
    );
  }
}

class _Card extends StatelessWidget {
  const _Card({this.title, this.right, required this.children});
  final String? title;
  final Widget? right;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Glass(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (title != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Semantics(
                        header: true,
                        child: Text(title!, style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600)),
                      ),
                    ),
                    ?right,
                  ],
                ),
              ),
            ...children,
          ],
        ),
      ),
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({this.icon, required this.title, this.sub, this.right, this.onTap, this.first = false});
  final Widget? icon;
  final String title;
  final String? sub;
  final Widget? right;
  final VoidCallback? onTap;
  final bool first;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Column(
      children: [
        if (!first) Divider(height: 1, thickness: 1, color: l.c.line),
        InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 10),
            child: Row(
              children: [
                if (icon != null) ...[icon!, const SizedBox(width: 12)],
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(title, style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600)),
                      if (sub != null && sub!.isNotEmpty) Text(sub!, style: OrvText.small(l)),
                    ],
                  ),
                ),
                if (right != null) ...[const SizedBox(width: 10), right!],
              ],
            ),
          ),
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------- home

class ApplyScreen extends ConsumerStatefulWidget {
  const ApplyScreen({super.key});
  @override
  ConsumerState<ApplyScreen> createState() => _ApplyScreenState();
}

class _ApplyScreenState extends ConsumerState<ApplyScreen> {
  final _links = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _links.dispose();
    super.dispose();
  }

  Future<void> _start() async {
    if (_links.text.trim().isEmpty || _busy) return;
    setState(() => _busy = true);
    await _do(context, () async {
      final r = await ref.read(apiProvider).post<J>('/apply/batches', {'text': _links.text});
      if (!mounted) return;
      final none = r['none'] == true;
      if (!none) _links.clear();
      final already = (r['already'] as num?) ?? 0;
      Toaster.of(context).show(
        none
            ? 'There is no job link in this text'
            : '${r['added']} added${already > 0 ? ', $already already there' : ''}',
        tone: none ? ToastTone.danger : ToastTone.success,
      );
      ref.invalidate(applyProvider);
    });
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _post(String id, String what) => _do(context, () async {
    await ref.read(apiProvider).post<dynamic>('/apply/applications/$id/$what');
    ref.invalidate(applyProvider);
  });

  @override
  Widget build(BuildContext context) => OrvModule(
    module: 'jobs',
    child: Builder(
      builder: (context) {
        final l = context.orv;
        final got = ref.watch(applyProvider);
        final h = got.value;
        final paused = h?['mode'] == 'paused';
        return RefreshIndicator(
          color: l.accent,
          onRefresh: () => ref.refresh(applyProvider.future),
          child: ListView(
            padding: const EdgeInsets.fromLTRB(16, 52, 16, 120),
            children: [
              Row(
                children: [
                  const Expanded(child: PageTitle('Apply')),
                  if (h != null)
                    OrvIconButton(
                      icon: paused ? LucideIcons.play : LucideIcons.pause,
                      label: paused ? 'Go on, in Review' : 'Pause everything',
                      bare: true,
                      onTap: () => _do(context, () async {
                        await ref.read(apiProvider).put<dynamic>('/apply/settings', {
                          'mode': paused ? 'review' : 'paused',
                        });
                        ref
                          ..invalidate(applyProvider)
                          ..invalidate(applySettingsProvider);
                      }),
                    ),
                  OrvIconButton(
                    icon: LucideIcons.slidersHorizontal,
                    label: 'Apply settings',
                    bare: true,
                    onTap: () => context.push('/apply/settings'),
                  ),
                ],
              ),
              if (h == null)
                got.hasError
                    ? Text('Couldn’t open Apply. Pull to try again.', style: OrvText.muted(l))
                    : const LinearProgressIndicator(minHeight: 2)
              else
                ..._body(context, l, h),
            ],
          ),
        );
      },
    ),
  );

  List<Widget> _body(BuildContext context, OrvLook l, J h) {
    final items = _list(h['items']);
    List<J> of(String s) => items.where((a) => a['state'] == s).toList();
    final needs = of('needs_me'), ready = of('ready'), filling = of('filling'), queued = of('queued');
    final today = DateTime.now();
    final sent = of('submitted').where((a) {
      final at = DateTime.tryParse(a['submittedAt'] as String? ?? '')?.toLocal();
      return at != null && at.year == today.year && at.month == today.month && at.day == today.day;
    }).toList();
    final news = _list(h['mails'])
        .where((m) => m['seen'] != true && !const ['confirmation', 'other'].contains(m['kind']))
        .toList();
    final setup = [for (final s in (h['setup'] as List? ?? const [])) '$s'];
    final waiting = h['waiting'] as String? ?? '';
    void open(J a) => context.push('/apply/${a['id']}');
    return [
      if (setup.isNotEmpty)
        _Card(
          title: 'Before it can start',
          children: [
            Text('${setup.join('. ')}.', style: OrvText.callout(l)),
            const SizedBox(height: 4),
            Text('Your files are easiest to add in ORVYN on the web: Apply, My answers.', style: OrvText.small(l)),
          ],
        ),
      _Card(
        title: 'Paste job links',
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(
                child: OrvField(label: '', controller: _links, hint: 'Links, or any text with links', maxLines: 4),
              ),
              const SizedBox(width: 8),
              OrvButton(
                label: 'Start',
                variant: ButtonVariant.primary,
                loading: _busy,
                onPressed: () => unawaited(_start()),
              ),
            ],
          ),
          if (waiting.isNotEmpty) ...[const SizedBox(height: 8), Text('$waiting.', style: OrvText.small(l))],
        ],
      ),
      for (final a in of('sending'))
        _Card(
          children: [
            _Row(
              first: true,
              icon: _Mark(_name(a), size: 40),
              title: 'Sending to ${_name(a)}',
              sub: '${a['role']}${a['sentBy'] == 'rules' ? ' · every rule passed' : ''}',
              right: _Countdown(a['sendAt'] as String?),
            ),
            const SizedBox(height: 4),
            Row(
              children: [
                Expanded(
                  child: OrvButton(label: 'Read it', medium: true, expand: true, onPressed: () => open(a)),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OrvButton(
                    label: 'Stop',
                    icon: LucideIcons.hand,
                    variant: ButtonVariant.danger,
                    medium: true,
                    expand: true,
                    onPressed: () => unawaited(_post('${a['id']}', 'stop')),
                  ),
                ),
              ],
            ),
          ],
        ),
      if (news.isNotEmpty)
        _Card(
          title: 'From employers',
          right: OrvBadge('${news.length}', tone: l.c.success),
          children: [for (final (i, m) in news.take(8).indexed) _MailRow(m, first: i == 0)],
        ),
      _Card(
        title: 'Needs you',
        right: needs.isEmpty ? null : OrvBadge('${needs.length}', tone: l.c.warning),
        children: [
          if (needs.isEmpty) Text('Nothing waits for you.', style: OrvText.muted(l)),
          for (final (i, a) in needs.take(20).indexed)
            _Row(
              first: i == 0,
              icon: IconTile(
                icon: _onPc.contains(a['need']) ? LucideIcons.monitor : LucideIcons.messageCircleQuestionMark,
                colour: l.c.warning,
              ),
              title: ((a['questions'] as num?) ?? 0) > 0
                  ? '${_name(a)}: ${a['questions']} question${a['questions'] == 1 ? '' : 's'}'
                  : _name(a),
              sub: a['reason'] as String?,
              onTap: () => open(a),
              right: _onPc.contains(a['need'])
                  ? const OrvBadge('On your PC')
                  : OrvButton(
                      label: 'Answer',
                      semanticLabel: 'Answer ${_name(a)}',
                      small: true,
                      variant: i == 0 ? ButtonVariant.primary : ButtonVariant.secondary,
                      onPressed: () => open(a),
                    ),
            ),
        ],
      ),
      if (ready.isNotEmpty)
        _Card(
          title: 'Ready for your Submit',
          right: OrvBadge('${ready.length}', tone: l.c.success),
          children: [
            for (final (i, a) in ready.take(20).indexed)
              _Row(
                first: i == 0,
                icon: _Mark(_name(a)),
                title: _name(a),
                sub: _aiLine(a),
                onTap: () => open(a),
                right: OrvButton(
                  label: 'Review',
                  semanticLabel: 'Review ${_name(a)}',
                  small: true,
                  onPressed: () => open(a),
                ),
              ),
          ],
        ),
      if (filling.isNotEmpty || queued.isNotEmpty)
        _Card(
          title: 'Working now',
          right: queued.isEmpty ? null : OrvBadge('${queued.length} waiting'),
          children: [
            if (filling.isEmpty)
              Text(
                waiting.isEmpty ? 'Goes on when Chrome is open on your computer.' : waiting,
                style: OrvText.muted(l),
              ),
            for (final (i, a) in filling.indexed)
              _Row(
                first: i == 0,
                icon: _Mark(_name(a)),
                title: _name(a),
                sub: [_sites[a['platform']], a['step']].where((x) => x != null && x != '').join(', '),
                onTap: () => open(a),
              ),
          ],
        ),
      _Card(
        title: 'Sent today',
        right: Text('${h['sentToday']} of ${h['perDay']}', style: OrvText.small(l)),
        children: [
          if (sent.isEmpty) Text('Nothing sent today.', style: OrvText.muted(l)),
          for (final (i, a) in sent.take(20).indexed)
            _Row(
              first: i == 0,
              icon: _Mark(_name(a)),
              title: _name(a),
              sub: '${a['sentBy'] == 'rules' ? 'By your rules' : 'You'}, ${_clock(a['submittedAt'] as String)}',
              onTap: () => open(a),
              right: a['confirmed'] == true
                  ? OrvBadge('Confirmed', tone: l.c.success)
                  : OrvBadge('Not confirmed', tone: l.c.warning),
            ),
        ],
      ),
    ];
  }
}

String _aiLine(J a) {
  final n = ((a['aiLong'] as num?) ?? 0) + ((a['aiShort'] as num?) ?? 0);
  final role = a['role'] as String? ?? '';
  return [if (role.isNotEmpty) role, n == 0 ? 'nothing by AI' : '$n answer${n == 1 ? '' : 's'} by AI'].join(' · ');
}

/// Seconds until it is sent.
class _Countdown extends StatefulWidget {
  const _Countdown(this.at);
  final String? at;
  @override
  State<_Countdown> createState() => _CountdownState();
}

class _CountdownState extends State<_Countdown> {
  late final Timer _t = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
  @override
  void initState() {
    super.initState();
    _t;
  }

  @override
  void dispose() {
    _t.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final at = DateTime.tryParse(widget.at ?? '');
    final s = at == null ? 0 : (at.difference(DateTime.now()).inMilliseconds / 1000).ceil();
    return OrvBadge(s > 0 ? 'in $s s' : 'now', tone: context.orv.accent);
  }
}

class _MailRow extends ConsumerWidget {
  const _MailRow(this.m, {this.first = false});
  final J m;
  final bool first;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final fake = m['kind'] == 'fake';
    final who = (m['company'] as String? ?? '').isEmpty ? '${m['from']}' : '${m['company']}';
    final line = (m['line'] as String? ?? '').isEmpty ? '${m['subject']}' : '${m['line']}';
    final at = m['when'] as String?;
    final link = m['link'] as String?;
    Future<void> post(String what) => _do(context, () async {
      await ref.read(apiProvider).post<dynamic>('/apply/mails/${m['id']}/$what');
      ref.invalidate(applyProvider);
    });
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _Row(
          first: first,
          icon: _Mark(who),
          title: who,
          sub: at == null ? line : '$line\n${_clock(at)}',
          right: OrvBadge(
            _mailWord[m['kind']] ?? 'Mail',
            tone: fake
                ? l.c.danger
                : const ['interview', 'offer'].contains(m['kind'])
                ? l.c.success
                : null,
          ),
        ),
        if (fake)
          Text(
            'It says it is an employer, but where it comes from does not fit. Do not open its links or pay anything.',
            style: OrvText.small(l).copyWith(color: l.c.danger),
          ),
        Wrap(
          spacing: 8,
          runSpacing: 6,
          children: [
            if (at != null && !fake)
              OrvButton(
                label: m['addedToToday'] == true ? 'In Today' : 'Add to Today',
                small: true,
                onPressed: m['addedToToday'] == true ? null : () => unawaited(post('today')),
              ),
            if (link != null && !fake)
              OrvButton(
                label: '${m['linkHost']}',
                icon: LucideIcons.externalLink,
                small: true,
                onPressed: () => unawaited(ref.read(urlOpenerProvider)(Uri.parse(link))),
              ),
            if (m['seen'] != true)
              OrvButton(
                label: 'Seen',
                semanticLabel: 'Seen: $who',
                small: true,
                variant: ButtonVariant.ghost,
                onPressed: () => unawaited(post('seen')),
              ),
          ],
        ),
        const SizedBox(height: 8),
      ],
    );
  }
}

// ---------------------------------------------------------------- one application

class ApplyOneScreen extends ConsumerStatefulWidget {
  const ApplyOneScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<ApplyOneScreen> createState() => _ApplyOneScreenState();
}

class _ApplyOneScreenState extends ConsumerState<ApplyOneScreen> {
  final _said = <String, String>{};
  bool _remember = true;
  bool _all = false;
  String? _busy;
  final _since = DateTime.now();

  Future<void> _act(String what, Future<void> Function(Api api) f) async {
    if (_busy != null) return;
    setState(() => _busy = what);
    await _do(context, () => f(ref.read(apiProvider)));
    ref
      ..invalidate(applyOneProvider(widget.id))
      ..invalidate(applyProvider);
    if (mounted) setState(() => _busy = null);
  }

  Future<void> _post(String what) => _act(what, (api) => api.post<dynamic>('/apply/applications/${widget.id}/$what'));

  Future<void> _answer() => _act('answer', (api) async {
    await api.post<dynamic>('/apply/applications/${widget.id}/answer', {
      'answers': [
        for (final e in _said.entries)
          if (e.value.trim().isNotEmpty) {'key': e.key, 'value': e.value},
      ],
      'remember': _remember,
      'took': DateTime.now().difference(_since).inSeconds.clamp(0, 3600),
    });
    _said.clear();
    if (mounted) Toaster.of(context).show('Saved. It goes on in Chrome.', tone: ToastTone.success);
  });

  void _edit(J a) => unawaited(
    showGlassSheet<void>(
      context,
      (_) => _EditSheet(id: widget.id, a: a),
    ).then((_) => ref.invalidate(applyOneProvider(widget.id))),
  );

  @override
  Widget build(BuildContext context) => OrvModule(
    module: 'jobs',
    child: Builder(
      builder: (context) {
        final l = context.orv;
        final got = ref.watch(applyOneProvider(widget.id));
        final v = got.value;
        return Scaffold(
          backgroundColor: l.c.bg,
          body: SafeArea(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(8, 4, 16, 0),
                  child: Row(
                    children: [
                      IconButton(
                        onPressed: () => context.canPop() ? context.pop() : context.go('/apply'),
                        icon: Icon(LucideIcons.arrowLeft, color: l.c.text),
                        tooltip: 'Back',
                      ),
                      Expanded(
                        child: Text(
                          v == null ? 'Application' : _title(v),
                          style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600),
                        ),
                      ),
                    ],
                  ),
                ),
                Expanded(
                  child: v == null
                      ? Center(
                          child: got.hasError
                              ? Text('Couldn’t open this application.', style: OrvText.muted(l))
                              : const CircularProgressIndicator(strokeWidth: 2),
                        )
                      : ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), children: _body(l, v)),
                ),
                if (v != null) ?_foot(l, v),
              ],
            ),
          ),
        );
      },
    ),
  );

  String _title(J v) => switch (v['state']) {
    'needs_me' when _list(v['open']).isNotEmpty =>
      '${_list(v['open']).length} question${_list(v['open']).length == 1 ? '' : 's'}',
    'needs_me' => 'Needs you',
    'ready' => 'Ready',
    'sending' => 'Sending',
    'submitted' => v['confirmed'] == true ? 'Sent' : 'Sent, not confirmed',
    'filling' => 'Filling',
    'skipped' => 'Skipped',
    _ => 'Waiting',
  };

  List<Widget> _body(OrvLook l, J v) {
    final answers = _list(v['answers']);
    final ai = answers.where((a) => a['ai'] != null).toList();
    final rest = answers.where((a) => a['ai'] == null).toList();
    final open = _list(v['open']);
    final wants = _list(v['wants']);
    final have = wants.where((w) => w['have'] != null).length;
    final canEdit = !const ['submitted', 'sending', 'skipped'].contains(v['state']);
    final reason = v['reason'] as String? ?? '';
    final mails = _list(v['mails']);
    return [
      Padding(
        padding: const EdgeInsets.fromLTRB(4, 0, 4, 12),
        child: Row(
          children: [
            _Mark(_name(v), size: 40),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(_name(v), style: OrvText.body(l).copyWith(fontWeight: FontWeight.w600)),
                  Text(
                    [
                      if ((v['role'] as String? ?? '').isNotEmpty) v['role'],
                      if (wants.isEmpty) _sites[v['platform']] else 'matches $have of ${wants.length} things they want',
                    ].join(' · '),
                    style: OrvText.small(l),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
      if (reason.isNotEmpty && open.isEmpty)
        _Card(
          children: [
            Text(reason, style: OrvText.callout(l)),
            if (_onPc.contains(v['need']) && v['state'] == 'needs_me')
              Text('Its tab is in Chrome on your computer.', style: OrvText.small(l)),
          ],
        ),
      for (final q in open)
        _Card(
          children: [
            Text('${q['label']}', style: OrvText.heading(l)),
            const SizedBox(height: 2),
            Text('${q['why']}', style: OrvText.small(l)),
            const SizedBox(height: 10),
            _Ask(q: q, value: _said['${q['key']}'] ?? '', onChanged: (x) => setState(() => _said['${q['key']}'] = x)),
          ],
        ),
      if (open.any((q) => q['type'] != 'file'))
        _Card(
          children: [
            OrvSwitchRow(
              label: 'Remember this answer',
              subtitle: 'For every question that means the same',
              value: _remember,
              onChanged: (x) => setState(() => _remember = x),
            ),
          ],
        ),
      if (mails.isNotEmpty)
        _Card(
          title: 'From them',
          children: [for (final (i, m) in mails.indexed) _MailRow(m, first: i == 0)],
        ),
      if (ai.isNotEmpty)
        _Card(
          title: 'Written by AI',
          right: OrvBadge('${ai.length}', tone: l.c.accentInk),
          children: [
            for (final (i, a) in ai.indexed) ...[
              if (i > 0) Divider(height: 21, thickness: 1, color: l.c.line),
              Text('${a['label']}', style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600)),
              const SizedBox(height: 4),
              SelectableText('${a['value']}', style: OrvText.callout(l)),
              if ((a['refs'] as List? ?? const []).isNotEmpty) ...[
                const SizedBox(height: 4),
                Text('From your profile: ${(a['refs'] as List).join(', ')}', style: OrvText.small(l)),
              ],
              if (canEdit) ...[
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerLeft,
                  child: OrvButton(
                    label: 'Change',
                    semanticLabel: 'Change: ${a['label']}',
                    icon: LucideIcons.pencil,
                    small: true,
                    onPressed: () => _edit(a),
                  ),
                ),
              ],
            ],
          ],
        ),
      if (rest.isNotEmpty)
        _Card(
          title: ai.isEmpty ? 'What is written' : 'The rest',
          right: Text('${rest.length} answer${rest.length == 1 ? '' : 's'}', style: OrvText.small(l)),
          children: [
            for (final (i, a) in rest.take(_all ? rest.length : 3).indexed)
              _Row(
                first: i == 0,
                title: a['type'] == 'checkbox'
                    ? (a['value'] == 'yes' ? 'Ticked' : 'Not ticked')
                    : '${a['value']}'.isEmpty
                    ? 'Left empty'
                    : '${a['value']}',
                sub: '${a['label']}\n${a['from']}',
                right: canEdit && !const ['file', 'checkbox', 'multi'].contains(a['type'])
                    ? OrvIconButton(
                        icon: LucideIcons.pencil,
                        label: 'Change: ${a['label']}',
                        bare: true,
                        onTap: () => _edit(a),
                      )
                    : null,
              ),
            if (!_all && rest.length > 3) ...[
              const SizedBox(height: 6),
              OrvButton(
                label: 'See all ${rest.length}',
                medium: true,
                expand: true,
                onPressed: () => setState(() => _all = true),
              ),
            ],
          ],
        ),
      if (v['state'] == 'ready')
        _Card(
          title: 'Before it is sent',
          children: [
            for (final r in _list(v['rules']))
              if (r['mine'] != true)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 5),
                  child: Row(
                    children: [
                      Icon(
                        r['ok'] == true ? LucideIcons.check : LucideIcons.x,
                        size: 16,
                        color: r['ok'] == true ? l.c.success : l.c.warning,
                      ),
                      const SizedBox(width: 10),
                      Expanded(child: Text('${r['text']}', style: OrvText.callout(l))),
                    ],
                  ),
                ),
          ],
        ),
      if (wants.isNotEmpty)
        _Card(
          title: 'What they want',
          right: OrvBadge('$have of ${wants.length}', tone: l.c.success),
          children: [
            for (final (i, w) in wants.indexed)
              _Row(
                first: i == 0,
                icon: Icon(
                  w['have'] == null ? LucideIcons.minus : LucideIcons.check,
                  size: 16,
                  color: w['have'] == null ? l.c.text3 : l.c.success,
                ),
                title: '${w['need']}',
                sub: w['have'] as String? ?? 'Not in your profile, so not claimed',
              ),
          ],
        ),
    ];
  }

  Widget? _foot(OrvLook l, J v) {
    final open = _list(v['open']).where((q) => q['type'] != 'file');
    final said = _said.values.any((x) => x.trim().isNotEmpty);
    OrvButton b(String label, String what, {ButtonVariant variant = ButtonVariant.secondary, IconData? icon}) =>
        OrvButton(
          label: label,
          icon: icon,
          variant: variant,
          expand: true,
          loading: _busy == what,
          onPressed: () => unawaited(_post(what)),
        );
    final skip = OrvButton(
      label: 'Skip',
      loading: _busy == 'skip',
      onPressed: () => unawaited(_post('skip').then((_) => mounted && context.canPop() ? context.pop() : null)),
    );
    final buttons = switch (v['state']) {
      'ready' => [
        skip,
        const SizedBox(width: 8),
        Expanded(
          child: b('Submit', 'submit', variant: ButtonVariant.primary, icon: LucideIcons.send),
        ),
      ],
      'sending' => [
        Expanded(
          child: b('Stop', 'stop', variant: ButtonVariant.danger, icon: LucideIcons.hand),
        ),
      ],
      'needs_me' when open.isNotEmpty => [
        skip,
        const SizedBox(width: 8),
        Expanded(
          child: OrvButton(
            label: 'Answer and go on',
            variant: ButtonVariant.primary,
            expand: true,
            loading: _busy == 'answer',
            onPressed: said ? () => unawaited(_answer()) : null,
          ),
        ),
      ],
      'needs_me' when v['need'] == 'unconfirmed' => [
        Expanded(child: b('It was not sent', 'continue')),
        const SizedBox(width: 8),
        Expanded(child: b('It was sent', 'sent', variant: ButtonVariant.primary)),
      ],
      'needs_me' => [
        skip,
        const SizedBox(width: 8),
        Expanded(child: b('Go on', 'continue', variant: ButtonVariant.primary)),
      ],
      _ => null,
    };
    if (buttons == null) return null;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: l.c.surface,
        border: Border(top: BorderSide(color: l.c.line)),
      ),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
        child: Row(children: buttons),
      ),
    );
  }
}

/// One open question: its choices when it has some, words when it has none.
class _Ask extends StatefulWidget {
  const _Ask({required this.q, required this.value, required this.onChanged});
  final J q;
  final String value;
  final ValueChanged<String> onChanged;
  @override
  State<_Ask> createState() => _AskState();
}

class _AskState extends State<_Ask> {
  late final TextEditingController _text = TextEditingController(text: widget.value)
    ..addListener(() => widget.onChanged(_text.text));
  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final type = widget.q['type'];
    final options = [for (final o in (widget.q['options'] as List? ?? const [])) '$o'];
    if (type == 'file') {
      return Text('Add this file in its tab on your computer.', style: OrvText.callout(l));
    }
    if (type == 'checkbox') {
      return OrvSwitchRow(
        label: 'I agree',
        value: widget.value == 'yes',
        onChanged: (x) => widget.onChanged(x ? 'yes' : ''),
      );
    }
    if (options.isEmpty) {
      return OrvField(label: '', controller: _text, hint: 'Your answer', maxLines: type == 'textarea' ? 8 : 1);
    }
    final picked = widget.value.isEmpty ? <String>[] : widget.value.split(' | ');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final o in options.take(60))
          Semantics(
            inMutuallyExclusiveGroup: type != 'multi',
            checked: picked.contains(o),
            button: true,
            child: InkWell(
              onTap: () => widget.onChanged(
                type == 'multi' ? (picked.contains(o) ? picked.where((x) => x != o) : [...picked, o]).join(' | ') : o,
              ),
              child: Container(
                margin: const EdgeInsets.only(bottom: 8),
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
                decoration: ShapeDecoration(
                  color: picked.contains(o) ? l.c.accentSoft : null,
                  shape: smoothShape(
                    OrvTokens.radiusMd,
                    side: BorderSide(color: picked.contains(o) ? l.c.accentInk : l.c.lineStrong),
                  ),
                ),
                child: Text(
                  o,
                  style: OrvText.callout(l)
                      .copyWith(fontWeight: picked.contains(o) ? FontWeight.w600 : FontWeight.w400),
                ),
              ),
            ),
          ),
      ],
    );
  }
}

/// Changes one answer; AI proposes other words, and nothing is used until I press Use this.
class _EditSheet extends ConsumerStatefulWidget {
  const _EditSheet({required this.id, required this.a});
  final String id;
  final J a;
  @override
  ConsumerState<_EditSheet> createState() => _EditSheetState();
}

class _EditSheetState extends ConsumerState<_EditSheet> {
  late final _text = TextEditingController(text: '${widget.a['value']}');
  late String _pick = '${widget.a['value']}';
  String? _busy;
  String? _note;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _run(String what, Future<void> Function(Api api) f) async {
    setState(() {
      _busy = what;
      _note = null;
    });
    try {
      await f(ref.read(apiProvider));
    } on ApiError catch (e) {
      _note = e.message;
    }
    if (mounted) setState(() => _busy = null);
  }

  Future<void> _again(String how) => _run(how, (api) async {
    final r = await api.post<J>('/apply/applications/${widget.id}/rewrite', {'key': widget.a['key'], 'how': how});
    if ((r['value'] as String? ?? '').isNotEmpty) {
      _text.text = r['value'] as String;
    } else {
      _note = (r['why'] as String? ?? '').isEmpty ? 'AI had nothing better' : r['why'] as String;
    }
  });

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final options = [for (final o in (widget.a['options'] as List? ?? const [])) '$o'];
    return StickySheet(
      title: '${widget.a['label']}',
      footer: OrvButton(
        label: 'Use this',
        variant: ButtonVariant.primary,
        expand: true,
        loading: _busy == 'save',
        onPressed: () => unawaited(
          _run('save', (api) async {
            await api.post<dynamic>('/apply/applications/${widget.id}/edit', {
              'key': widget.a['key'],
              'value': options.isEmpty ? _text.text : _pick,
            });
            if (context.mounted) Navigator.of(context).pop();
          }),
        ),
      ),
      children: [
        if (options.isNotEmpty)
          Wrap(
            spacing: 8,
            children: [
              for (final o in options.take(60))
                OrvChip(label: o, selected: _pick == o, onTap: () => setState(() => _pick = o)),
            ],
          )
        else ...[
          OrvField(label: '', controller: _text, maxLines: 12),
          if (widget.a['ai'] != null) ...[
            const SizedBox(height: 10),
            Row(
              children: [
                OrvButton(
                  label: 'Shorter',
                  small: true,
                  loading: _busy == 'shorter',
                  onPressed: () => unawaited(_again('shorter')),
                ),
                const SizedBox(width: 8),
                OrvButton(
                  label: 'Write again',
                  small: true,
                  loading: _busy == 'again',
                  onPressed: () => unawaited(_again('again')),
                ),
              ],
            ),
          ],
        ],
        if (_note != null) ...[
          const SizedBox(height: 8),
          Text(_note!, style: OrvText.small(l).copyWith(color: l.c.danger)),
        ],
      ],
    );
  }
}

// ---------------------------------------------------------------- settings

class ApplySettingsScreen extends ConsumerWidget {
  const ApplySettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => OrvModule(
    module: 'jobs',
    child: Builder(
      builder: (context) {
        final l = context.orv;
        final got = ref.watch(applySettingsProvider);
        final s = got.value;
        Future<void> save(J patch) => _do(context, () async {
          await ref.read(apiProvider).put<dynamic>('/apply/settings', patch);
          ref
            ..invalidate(applySettingsProvider)
            ..invalidate(applyProvider);
        });
        Widget pick<T>(String label, String key, List<(T, String)> options, {String? sub, bool first = false}) => _Row(
          first: first,
          title: label,
          sub: sub,
          right: PopupMenuButton<T>(
            tooltip: label,
            onSelected: (x) => unawaited(save({key: x})),
            itemBuilder: (_) => [for (final (v, name) in options) PopupMenuItem(value: v, child: Text(name))],
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 10),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    options.where((o) => o.$1 == s![key]).firstOrNull?.$2 ?? '${s![key]}',
                    style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(width: 4),
                  Icon(LucideIcons.chevronDown, size: 15, color: l.c.text2),
                ],
              ),
            ),
          ),
        );
        List<(int, String)> nums(List<int> xs) => [for (final n in xs) (n, '$n')];
        final auto = Map<String, dynamic>.from(s?['auto'] as Map? ?? const {});
        return Scaffold(
          backgroundColor: l.c.bg,
          body: SafeArea(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 40),
              children: [
                Row(
                  children: [
                    IconButton(
                      onPressed: () => context.canPop() ? context.pop() : context.go('/apply'),
                      icon: Icon(LucideIcons.arrowLeft, color: l.c.text),
                      tooltip: 'Back',
                    ),
                    const Expanded(child: PageTitle('Apply settings')),
                  ],
                ),
                if (s == null)
                  got.hasError
                      ? Text('Couldn’t read the settings.', style: OrvText.muted(l))
                      : const LinearProgressIndicator(minHeight: 2)
                else ...[
                  _Card(
                    title: 'Who presses Submit?',
                    children: [
                      for (final (k, name, line) in const [
                        ('review', 'Review', 'You press Submit on every application.'),
                        ('auto', 'Auto if sure', 'Sends when every rule passes. The rest wait for you.'),
                        ('paused', 'Paused', 'Nothing opens, fills or is sent.'),
                      ])
                        Semantics(
                          inMutuallyExclusiveGroup: true,
                          checked: s['mode'] == k,
                          button: true,
                          child: InkWell(
                            onTap: s['mode'] == k ? null : () => unawaited(save({'mode': k})),
                            child: Container(
                              margin: const EdgeInsets.only(bottom: 8),
                              padding: const EdgeInsets.all(14),
                              decoration: ShapeDecoration(
                                color: s['mode'] == k ? l.c.accentSoft : null,
                                shape: smoothShape(
                                  OrvTokens.radiusMd,
                                  side: BorderSide(color: s['mode'] == k ? l.c.accentInk : l.c.lineStrong),
                                ),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(name, style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600)),
                                  Text(line, style: OrvText.small(l)),
                                ],
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                  _Card(
                    title: 'Which sites may send by themselves',
                    children: [
                      for (final e in _sites.entries)
                        OrvSwitchRow(
                          label: e.value,
                          subtitle: e.key == 'linkedin' ? 'LinkedIn may restrict your account for this' : null,
                          value: auto[e.key] == true,
                          onChanged: (x) => unawaited(
                            save({
                              'auto': {...auto, e.key: x},
                            }),
                          ),
                        ),
                    ],
                  ),
                  _Card(
                    title: 'Limits',
                    children: [
                      pick('Sent in a day', 'perDay', nums([5, 10, 25, 50, 100]), first: true),
                      pick('To one company in a day', 'perCompany', nums([1, 2, 3, 5, 10])),
                      pick('Wait before sending', 'waitSec', [
                        (10, '10 seconds'),
                        (30, '30 seconds'),
                        (60, '60 seconds'),
                        (300, '5 minutes'),
                        (1800, '30 minutes'),
                      ]),
                      pick('AI answers sent unread', 'aiUnread', [
                        ('none', 'None'),
                        ('short', 'Short ones'),
                        ('any', 'Any'),
                      ]),
                    ],
                  ),
                  _Card(
                    children: [
                      _Row(
                        first: true,
                        icon: IconTile(icon: LucideIcons.lock, colour: l.c.text2),
                        title: '6 rules are always on',
                        sub:
                            'Every field checked, every answer has a source, no made-up facts, no promise about AI, '
                            'never the same job twice, never Submit twice. The other settings are in ORVYN on the web.',
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        );
      },
    ),
  );
}
