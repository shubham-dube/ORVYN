import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/calendar.dart';
import '../app/state.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../money/money.dart' show formatMoney;
import 'sheets.dart';
import 'tools.dart' show MailTaskSheet;

typedef J = Map<String, dynamic>;

/// Home in one call (spec 0017 A) and the smart inbox (spec 0017 B).
final homeProvider = FutureProvider.autoDispose<J>((ref) => ref.read(apiProvider).get<J>('/home'));
final inboxProvider = FutureProvider.autoDispose<J>((ref) => ref.read(apiProvider).get<J>('/inbox'));

const _cat = {
  'needs_reply': ('Needs a reply', LucideIcons.messageCircleReply),
  'action': ('To do', LucideIcons.squareCheck),
  'bill': ('Bill', LucideIcons.creditCard),
  'money': ('Money', LucideIcons.circleDollarSign),
  'security': ('Security', LucideIcons.shieldAlert),
  'travel': ('Travel', LucideIcons.plane),
  'delivery': ('Delivery', LucideIcons.truck),
  'event': ('Invite', LucideIcons.calendarDays),
  'work': ('Work', LucideIcons.briefcase),
  'update': ('Update', LucideIcons.info),
  'newsletter': ('Newsletter', LucideIcons.newspaper),
  'promotion': ('Promotion', LucideIcons.megaphone),
  'social': ('Social', LucideIcons.users),
};

Color catTone(OrvLook l, String c) => switch (c) {
  'bill' => l.c.danger,
  'security' => l.c.warning,
  'money' || 'delivery' => l.c.success,
  'newsletter' || 'promotion' || 'social' => l.c.text3,
  'work' || 'update' => l.c.text2,
  _ => l.accent,
};

Color accountTone(OrvLook l, String account, List<String> all) {
  final tones = [l.accent, l.c.success, l.c.warning, l.c.danger];
  final i = all.indexOf(account);
  return tones[(i < 0 ? 0 : i) % tones.length];
}

String _ago(String? iso) {
  if (iso == null) return '';
  final m = DateTime.now().difference(DateTime.parse(iso)).inMinutes;
  if (m < 60) return '${m < 1 ? 1 : m}m';
  if (m < 24 * 60) return '${(m / 60).round()}h';
  final d = DateTime.parse(iso).toLocal();
  return '${d.day}/${d.month}';
}

String dueWords(String d) {
  final now = DateTime.now();
  final n = DateTime.parse(d).difference(DateTime(now.year, now.month, now.day)).inDays;
  if (n < 0) return 'overdue';
  if (n == 0) return 'due today';
  if (n == 1) return 'due tomorrow';
  const w = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return 'due ${w[DateTime.parse(d).weekday - 1]} ${DateTime.parse(d).day}';
}

/// Mail swiped away: gone from every list at once, before the server's answer, so a swiped row never stays.
class SweptMail extends Notifier<Set<String>> {
  @override
  Set<String> build() => const {};
  void add(String id) => state = {...state, id};
  void remove(String id) => state = {...state}..remove(id);
}

final sweptMailProvider = NotifierProvider<SweptMail, Set<String>>(SweptMail.new);

/// One mail as the smart inbox shows it: who, what's in it for me, its kind, money and date — and actions.
class SmartMailRow extends ConsumerWidget {
  const SmartMailRow({super.key, required this.m, required this.accounts, this.compact = false});
  final J m;
  final List<String> accounts;
  final bool compact;

  Future<void> _act(WidgetRef ref, BuildContext context, String action) async {
    final toaster = Toaster.of(context);
    unawaited(HapticFeedback.selectionClick());
    final r = await ref.read(apiProvider).post<J>('/inbox/items/${m['id']}/act', {'action': action});
    if (action == 'remind' && r['taskId'] != null) {
      toaster.show('Reminder set', body: 'A task for tomorrow at 9:00.', tone: ToastTone.success);
    }
    ref.invalidate(inboxProvider);
    ref.invalidate(homeProvider);
  }

  Future<void> _sender(WidgetRef ref, BuildContext context, String? rule) async {
    final toaster = Toaster.of(context);
    await ref.read(apiProvider).put<dynamic>('/inbox/senders', {'email': m['fromEmail'], 'rule': rule});
    toaster.show(
      rule == 'vip' ? '${m['fromName']} is VIP' : (rule == 'mute' ? '${m['fromName']} muted' : 'Back to normal'),
      body: rule == 'vip' ? 'Always in Important from now on.' : (rule == 'mute' ? 'Always in Everything else.' : null),
    );
    ref.invalidate(inboxProvider);
    ref.invalidate(homeProvider);
  }

  Future<void> _more(WidgetRef ref, BuildContext context) async {
    final choice = await showGlassSheet<String>(
      context,
      (ctx) => StickySheet(
        title: m['fromName'] as String? ?? 'Mail',
        footer: Text(m['fromEmail'] as String? ?? '', style: OrvText.muted(ctx.orv).copyWith(fontSize: 12)),
        children: [
          for (final (key, icon, label) in [
            if (m['url'] != null) ('open', LucideIcons.externalLink, 'Open in the mailbox'),
            ('task', LucideIcons.listPlus, 'Make a task'),
            ('remind', LucideIcons.alarmClock, 'Remind me tomorrow at 9'),
            (
              m['pinned'] == true ? 'unpin' : 'pin',
              m['pinned'] == true ? LucideIcons.pinOff : LucideIcons.pin,
              m['pinned'] == true ? 'Unpin' : 'Pin',
            ),
            if (m['sender'] != 'vip') ('vip', LucideIcons.star, 'Always important'),
            if (m['sender'] != 'mute') ('mute', LucideIcons.bellOff, 'Mute this sender'),
            if (m['sender'] != null) ('normal', LucideIcons.refreshCw, 'Treat normally'),
          ])
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: Icon(icon, size: 19),
              title: Text(label),
              onTap: () => Navigator.pop(ctx, key),
            ),
        ],
      ),
    );
    if (choice == null || !context.mounted) return;
    switch (choice) {
      case 'open':
        await ref.read(urlOpenerProvider)(Uri.parse(m['url'] as String));
      case 'task':
        await showGlassSheet<void>(
          context,
          (_) => MailTaskSheet(
            mail: {
              'id': m['id'],
              'from': '${m['fromName']} <${m['fromEmail']}>',
              'subject': m['subject'],
              'snippet': m['snippet'],
              'url': m['url'],
            },
          ),
        );
      case 'remind' || 'pin' || 'unpin':
        await _act(ref, context, choice);
      case 'vip' || 'mute':
        await _sender(ref, context, choice);
      case 'normal':
        await _sender(ref, context, null);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final cat = m['category'] as String;
    final (label, icon) = _cat[cat] ?? ('Mail', LucideIcons.mail);
    final tone = catTone(l, cat);
    final acc = accountTone(l, m['account'] as String, accounts);
    final name = (m['fromName'] as String?)?.isNotEmpty == true ? m['fromName'] as String : m['fromEmail'] as String;
    final amount = m['amountMinor'] as num?;
    final due = m['dueDate'] as String?;
    return Dismissible(
      key: ValueKey('mail-${m['id']}'),
      direction: DismissDirection.endToStart,
      background: Container(
        alignment: Alignment.centerRight,
        padding: const EdgeInsets.only(right: 20),
        decoration: BoxDecoration(
          color: l.c.success.withValues(alpha: 0.18),
          borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(LucideIcons.check, color: l.c.success),
            const SizedBox(width: 6),
            Text(
              'Done',
              style: OrvText.body(l).copyWith(color: l.c.success, fontWeight: FontWeight.w700),
            ),
          ],
        ),
      ),
      onDismissed: (_) {
        final id = m['id'] as String;
        final swept = ref.read(sweptMailProvider.notifier)..add(id);
        // on failure it comes back
        _act(ref, context, 'done').catchError((Object _) => swept.remove(id));
      },
      child: InkWell(
        borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
        onTap: m['url'] == null
            ? () => _more(ref, context)
            : () => ref.read(urlOpenerProvider)(Uri.parse(m['url'] as String)),
        onLongPress: () => _more(ref, context),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 4),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Stack(
                clipBehavior: Clip.none,
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(shape: BoxShape.circle, color: l.tint(acc)),
                    child: Text(
                      name.characters.first.toUpperCase(),
                      style: TextStyle(fontFamily: fontFamily, color: acc, fontWeight: FontWeight.w700, fontSize: 15),
                    ),
                  ),
                  if (m['sender'] == 'vip')
                    Positioned(right: -3, top: -3, child: Icon(LucideIcons.star, size: 13, color: l.c.warning)),
                ],
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700, fontSize: 14),
                          ),
                        ),
                        if (accounts.length > 1)
                          Container(
                            margin: const EdgeInsets.only(left: 6),
                            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                            decoration: BoxDecoration(
                              color: acc.withValues(alpha: 0.13),
                              borderRadius: BorderRadius.circular(OrvTokens.radiusXs),
                            ),
                            child: Text(
                              (m['account'] as String).split('@').first,
                              style: OrvText.body(l).copyWith(fontSize: 10.5, color: acc, fontWeight: FontWeight.w600),
                            ),
                          ),
                        const SizedBox(width: 6),
                        Text(
                          _ago(m['at'] as String?),
                          style: OrvText.muted(l).copyWith(fontSize: 11, color: l.c.text3),
                        ),
                      ],
                    ),
                    const SizedBox(height: 2),
                    Text(m['summary'] as String? ?? '', style: OrvText.body(l).copyWith(fontSize: 14, height: 1.3)),
                    if (!compact)
                      Text(
                        m['subject'] as String? ?? '',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: OrvText.muted(l).copyWith(fontSize: 12),
                      ),
                    const SizedBox(height: 5),
                    Wrap(
                      spacing: 5,
                      runSpacing: 4,
                      children: [
                        _chip(l, label, icon, tone),
                        if (amount != null) _chip(l, formatMoney(amount.toInt()), null, l.c.text),
                        if (due != null)
                          _chip(
                            l,
                            dueWords(due),
                            null,
                            dueWords(due) == 'due today' || dueWords(due) == 'overdue' ? l.c.danger : l.c.text2,
                          ),
                        if (m['pinned'] == true) Icon(LucideIcons.pin, size: 13, color: l.accent),
                      ],
                    ),
                  ],
                ),
              ),
              IconButton(
                tooltip: 'More for ${m['subject']}',
                visualDensity: VisualDensity.compact,
                icon: Icon(LucideIcons.ellipsis, size: 18, color: l.c.text2),
                onPressed: () => _more(ref, context),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _chip(OrvLook l, String text, IconData? icon, Color c) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
    decoration: BoxDecoration(
      color: c.withValues(alpha: 0.12),
      borderRadius: BorderRadius.circular(OrvTokens.radiusSm),
    ),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (icon != null) ...[Icon(icon, size: 11, color: c), const SizedBox(width: 3)],
        Text(
          text,
          style: OrvText.body(l).copyWith(fontSize: 11, fontWeight: FontWeight.w700, color: c),
        ),
      ],
    ),
  );
}
