import 'dart:async';
import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/state.dart';
import '../../design/theme.dart';
import '../../design/toast.dart';
import 'data.dart';
import 'desk.dart' show askForPan;
import 'kit.dart';
import 'look.dart';
import 'sheets.dart';

/// Allotment day (spec 0035 §5, §12): everyone's result, and the captchas only I can read.
class IpoAllotScreen extends ConsumerStatefulWidget {
  const IpoAllotScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<IpoAllotScreen> createState() => _IpoAllotScreenState();
}

class _IpoAllotScreenState extends ConsumerState<IpoAllotScreen> {
  bool _asked = false;
  String get _path => '/ipo/issues/${widget.id}/allotment';

  Future<void> _need([String? applicationId]) => showIpoSheet<void>(
    context,
    (_) => NeedResultSheet(issueId: widget.id, start: applicationId ?? 'me', any: applicationId == null),
  );

  @override
  Widget build(BuildContext context) {
    // the first one that waits for me opens by itself, once
    ref.listen(ipoGetProvider(_path), (_, v) {
      if (_asked || !v.hasValue) return;
      _asked = true;
      final needs = rowsOf(mapOf(v.value)['needs']);
      if (needs.any((n) => n['kind'] == 'captcha')) {
        WidgetsBinding.instance.addPostFrameCallback((_) => mounted ? unawaited(_need()) : null);
      }
    });
    final v = ref.watch(ipoGetProvider(_path)).value;
    final a = v == null ? null : mapOf(v);
    final me = myName(ref);
    return IpoSubPage(
      title: 'Allotment',
      back: '/ipo/${widget.id}',
      path: _path,
      actions: [
        if (a?['statusPage'] != null)
          HeadIcon(LucideIcons.externalLink, 'Their page', () => openUrl(context, a!['statusPage'] as String)),
        if (a?['canCheck'] == true)
          Act(
            '',
            look: 'ghost',
            icon: LucideIcons.refreshCw,
            label: 'Check again',
            onTap: () => ipoDo(context, (api) => api.post<dynamic>(_path)),
          ),
      ],
      builder: (context, data) {
        final a = mapOf(data);
        final rows = rowsOf(a['rows']);
        final round = a['roundId'] as String?;
        final money = rowsOf(a['money']);
        final tell = (a['tell'] as List? ?? const []).cast<String>();
        final back = rowsOf(a['askBack']);
        final now = nowOf(ref);
        final checked = (a['checkedAt'] as List? ?? const []).cast<String>();
        final l = context.orv;
        return [
          IpoCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                CardHead(
                  a['name'] as String,
                  aside: Text('${a['allotted']} of ${a['of']}', style: ipoText(l, 13, c: l.c.text2)),
                ),
                if (rows.isEmpty)
                  const Nothing('Nobody applied to this one.')
                else
                  Rows([for (final r in rows) _row(context, r, me, round, a)]),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4),
            child: Text(
              [
                a['registrarName'] ?? 'Registrar not known yet',
                if (checked.isNotEmpty)
                  'checked ${and([for (final x in checked.skip(checked.length > 2 ? checked.length - 2 : 0)) clockTime(x)])}'
                else if (a['startsAt'] != null && DateTime.parse(a['startsAt'] as String).isAfter(now))
                  'first check ${near(DateTime.parse(a['startsAt'] as String).toLocal().toIso8601String(), now)}, ${clockTime(a['startsAt'] as String)}',
                if (a['listingDate'] != null)
                  a['listingPrice'] != null
                      ? 'listed at ₹${a['listingPrice']}'
                      : 'lists ${longDay(a['listingDate'] as String)}',
              ].join(' · '),
              style: ipoText(l, 12.5, c: l.c.text2),
            ),
          ),
          if (money.isNotEmpty || tell.isNotEmpty || back.isNotEmpty)
            IpoCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const CardHead('What happens to the money'),
                  Rows([
                    for (final m in money)
                      Line(
                        m['title'] as String,
                        sub: m['sub'] as String?,
                        lead: IconBox(
                          m['kind'] == 'shares' ? LucideIcons.package : LucideIcons.repeat,
                          tone: m['kind'] == 'shares' ? 'good' : 'accent',
                        ),
                        value: inr(m['amountMinor'] as num),
                        note: m['note'] as String?,
                      ),
                  ]),
                  if (round != null && (tell.isNotEmpty || back.isNotEmpty)) ...[
                    const SizedBox(height: 12),
                    Pair([
                      if (tell.isNotEmpty)
                        Act(
                          'Tell everyone',
                          icon: LucideIcons.messageCircle,
                          onTap: () => showIpoSheet<void>(
                            context,
                            (_) => QueueSheet(roundId: round, kind: 'allotment', ids: tell),
                          ),
                        ),
                      if (back.isNotEmpty)
                        Act(
                          'Ask for it back',
                          onTap: () => showIpoSheet<void>(
                            context,
                            (_) => QueueSheet(
                              roundId: round,
                              kind: 'settle',
                              ids: [for (final b in back) b['partnerId'] as String],
                            ),
                          ),
                        ),
                    ]),
                  ],
                ],
              ),
            ),
        ];
      },
    );
  }

  Widget _row(BuildContext context, J r, String me, String? round, J a) {
    final self = r['partnerId'] == null;
    final name = r['name'] as String;
    final res = r['result'] as J;
    final forName = r['forName'] as String?;
    return Line(
      self ? meWords(me) : name,
      lead: PersonTile(self ? (me.isEmpty ? 'Me' : me) : name, size: 32, me: self),
      tag: forName == null ? null : IpoChip('for ${firstName(forName)}', tone: 'accent', small: true),
      onTap: switch (r['action']) {
        'captcha' || 'look' => () => _need(r['applicationId'] as String? ?? 'me'),
        'pan' => () => showIpoSheet<void>(context, (_) => const IdsSheet()),
        'ask' => () => showIpoSheet<void>(context, (_) => _AskSheet(r: r, a: a, page: context)),
        _ =>
          self
              ? () => showIpoSheet<void>(context, (_) => MeSheet(issueId: widget.id))
              : round == null
              ? null
              : () => showIpoSheet<void>(
                  context,
                  (_) => RoundPersonSheet(roundId: round, partnerId: r['partnerId'] as String, name: name),
                ),
      },
      end: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 170),
        child: IpoChip(
          res['text'] as String,
          tone: res['tone'] as String?,
          icon: switch (res['icon']) {
            'check' => LucideIcons.check,
            'scan' => LucideIcons.scanText,
            _ => null,
          },
        ),
      ),
    );
  }
}

class _AskSheet extends StatelessWidget {
  const _AskSheet({required this.r, required this.a, required this.page});
  final J r;
  final J a;
  final BuildContext page;
  @override
  Widget build(BuildContext context) {
    final name = r['name'] as String;
    return IpoSheet(
      title: '${firstName(name)}’s allotment',
      sub: 'No PAN or application number here, so ORVYN can’t check it.',
      children: [
        Act(
          'Ask on WhatsApp',
          look: 'pri',
          size: 48,
          icon: LucideIcons.messageCircle,
          onTap: () async {
            final nav = Navigator.of(context);
            if (await askForPan(context, r['partnerId'] as String, name, ipo: a['name'] as String)) nav.pop();
          },
        ),
        Act(
          'Type it in',
          size: 48,
          onTap: () {
            Navigator.of(context).pop();
            unawaited(
              showIpoSheet<void>(
                page,
                (_) => IdsSheet(
                  partnerId: r['partnerId'] as String,
                  name: name,
                  applicationId: r['applicationId'] as String?,
                ),
              ),
            );
          },
        ),
      ],
    );
  }
}

/// The results only I can get, one after another: read the registrar's captcha, or look it up on their page.
class NeedResultSheet extends ConsumerStatefulWidget {
  const NeedResultSheet({super.key, required this.issueId, required this.start, this.any = false});
  final String issueId;

  /// an application's id, or `me`
  final String start;

  /// begin with the first that needs me instead
  final bool any;
  @override
  ConsumerState<NeedResultSheet> createState() => _NeedResultSheetState();
}

class _NeedResultSheetState extends ConsumerState<NeedResultSheet> {
  final _text = TextEditingController();
  J? _a;
  J? _at;
  J? _pic;
  bool _wrong = false;
  String? _error;

  static String _key(J n) => n['applicationId'] as String? ?? 'me';

  @override
  void initState() {
    super.initState();
    _text.addListener(() => setState(() {}));
    unawaited(_next(first: true));
  }

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _next({bool first = false}) async {
    final box = ProviderScope.containerOf(context, listen: false);
    try {
      final a = await ref.read(apiProvider).get<J>('/ipo/issues/${widget.issueId}/allotment');
      if (!first) box.invalidate(ipoGetProvider);
      if (!mounted) return;
      final needs = rowsOf(a['needs']);
      final at = first && !widget.any
          ? needs.where((n) => _key(n) == widget.start).firstOrNull
          : needs.where((n) => n['kind'] == 'captcha').firstOrNull ?? needs.firstOrNull;
      if (at == null) {
        Navigator.of(context).pop();
        return;
      }
      setState(() {
        _a = a;
        _at = at;
        _pic = null;
        _wrong = false;
        _text.clear();
      });
      if (at['kind'] == 'captcha') await _picture();
    } catch (e) {
      if (mounted) setState(() => _error = ipoError(e));
    }
  }

  Future<void> _picture() async {
    setState(() => _error = null);
    try {
      final r = await ref.read(apiProvider).post<J>('/ipo/issues/${widget.issueId}/captcha', {
        'applicationId': _at!['applicationId'],
      });
      if (!mounted) return;
      // it answered without asking this time
      if (r['captcha'] == null) return await _next();
      setState(() => _pic = r['captcha'] as J);
    } catch (e) {
      if (mounted) setState(() => _error = ipoError(e));
    }
  }

  Future<void> _answer() async {
    final toaster = Toaster.of(context);
    try {
      final r = await ref.read(apiProvider).post<J>('/ipo/issues/${widget.issueId}/captcha/answer', {
        'applicationId': _at!['applicationId'],
        'text': _text.text.trim(),
      });
      if (!mounted) return;
      if (r['captcha'] == null) return await _next();
      setState(() {
        _wrong = r['wrong'] == true;
        _pic = r['captcha'] as J;
        _text.clear();
      });
    } catch (e) {
      toaster.show(ipoError(e), tone: ToastTone.danger);
    }
  }

  Future<void> _looked(bool got) async {
    final app = _at!['applicationId'] as String?;
    if (await ipoDo(
      context,
      (api) => app == null
          ? api.put<dynamic>('/ipo/issues/${widget.issueId}/decision', {'decision': got ? 'allotted' : 'not_allotted'})
          : api.put<dynamic>('/ipo/pool/applications/$app', {'allottedLots': got ? 1 : 0}),
    )) {
      if (mounted) await _next();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final a = _a, at = _at;
    if (a == null || at == null) {
      return IpoSheet(title: 'Allotment', children: [_error == null ? const IpoBlank(150) : Nothing(_error!)]);
    }
    final needs = rowsOf(a['needs']);
    final i = needs.indexWhere((n) => _key(n) == _key(at));
    final who = at['partnerId'] == null ? 'you' : firstName(at['name'] as String);
    final then = i + 1 < needs.length
        ? (needs[i + 1]['partnerId'] == null ? 'you are' : '${firstName(needs[i + 1]['name'] as String)} is')
        : null;
    final place = needs.length > 1 ? ' ${i + 1} of ${needs.length}${then == null ? '' : ', $then next'}.' : '';
    final title = at['partnerId'] == null ? 'Your allotment' : '$who’s allotment';
    final reg = a['registrarShort'] as String;
    if (at['kind'] == 'look') {
      final page = a['statusPage'] as String?;
      return IpoSheet(
        title: title,
        sub: '$reg can’t be asked from here. Look on their page.$place',
        children: [
          if (page != null)
            Act('Open $reg’s page', icon: LucideIcons.externalLink, size: 48, onTap: () => openUrl(context, page)),
          Pair([
            Act('Allotted', look: 'pri', size: 52, onTap: () => _looked(true)),
            Act('Not allotted', size: 52, onTap: () => _looked(false)),
          ]),
        ],
      );
    }
    final ok = _pic != null && _text.text.trim().isNotEmpty;
    return IpoSheet(
      title: title,
      sub: '$reg wants the letters.$place',
      children: [
        if (_error != null)
          Nothing(_error!)
        else if (_pic == null)
          const IpoBlank(96)
        else
          CaptchaPicture(_pic!['image'] as String, 'Captcha from $reg'),
        if (_wrong) Text('That wasn’t it. Try this one.', style: ipoText(l, 13, c: l.c.danger)),
        IpoField(
          _text,
          label: 'Captcha for $who',
          hint: 'Type the letters',
          showLabel: false,
          plain: true,
          style: ipoText(l, 18, w: FontWeight.w600, ls: 2.5),
          onSubmitted: (_) => ok ? unawaited(_answer()) : null,
        ),
        Row(
          children: [
            Expanded(
              child: Act('Check $who', look: 'pri', size: 52, wide: true, onTap: ok ? _answer : null),
            ),
            const SizedBox(width: 8),
            Act('', icon: LucideIcons.refreshCw, size: 52, label: 'New picture', onTap: _picture),
          ],
        ),
      ],
    );
  }
}

/// The registrar's picture, always on white: its letters are drawn for that.
class CaptchaPicture extends StatelessWidget {
  const CaptchaPicture(this.image, this.label, {super.key});
  final String image;
  final String label;
  @override
  Widget build(BuildContext context) {
    final data = Uri.tryParse(image)?.data;
    return Container(
      height: 96,
      padding: const EdgeInsets.all(8),
      alignment: Alignment.center,
      decoration: ShapeDecoration(
        color: OrvTokens.light.surface,
        shape: ipoShape(12, side: BorderSide(color: context.orv.c.line)),
      ),
      child: data == null
          ? Text('The picture didn’t load', style: ipoText(context.orv, 13, c: OrvTokens.light.text2))
          : Image.memory(
              data.isBase64 ? base64Decode(data.contentText) : data.contentAsBytes(),
              semanticLabel: label,
              fit: BoxFit.contain,
              gaplessPlayback: true,
              errorBuilder: (_, _, _) => Text(
                'The picture didn’t load. Ask for a new one.',
                style: ipoText(context.orv, 13, c: OrvTokens.light.text2),
              ),
            ),
    );
  }
}
