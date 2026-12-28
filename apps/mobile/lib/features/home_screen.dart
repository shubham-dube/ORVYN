import 'dart:async';

import 'package:flutter/semantics.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/notifications.dart';
import '../app/state.dart';
import '../app/today.dart';
import '../design/controls.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import 'home/cards.dart';
import 'home/data.dart';
import 'home/evening.dart';
import 'home/kit.dart';
import 'home/words.dart';
import 'home_cards.dart' show homeProvider;
import 'ipo/kit.dart' show ipoText;
import 'sheets.dart';

/// Home (spec 0038): the one dashboard. The morning board, and from the evening time on, closing the day. What a person
/// hasn't got leaves no hole; the others share its place.
class HomeScreen extends ConsumerStatefulWidget {
  const HomeScreen({super.key});
  @override
  ConsumerState<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends ConsumerState<HomeScreen> with WidgetsBindingObserver {
  late final Timer _tick;
  Timer? _soon;
  int _beats = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    // the minutes move every 15 seconds; every two minutes the page asks again
    _tick = Timer.periodic(const Duration(seconds: 15), (_) {
      if (++_beats % 8 == 0) ref.invalidate(homeProvider);
      setState(() {});
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) ref.invalidate(homeProvider);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _tick.cancel();
    _soon?.cancel();
    super.dispose();
  }

  Future<void> _finish(J task, bool done) async {
    final id = task['id'] as String;
    final ticks = ref.read(homeTicksProvider.notifier)..set(id, done);
    final actions = ref.read(todayActionsProvider);
    final toaster = Toaster.of(context);
    await actions.complete(id, done);
    if (done) {
      toaster.show(
        'Done',
        body: task['title'] as String?,
        action: 'Undo',
        onAction: () {
          ticks.set(id, false);
          unawaited(actions.complete(id, false));
        },
      );
    }
    // the change goes up first, then the page asks again
    _soon?.cancel();
    _soon = Timer(const Duration(milliseconds: 2500), () {
      if (mounted) ref.invalidate(homeProvider);
    });
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final now = ref.watch(clockProvider)();
    final session = ref.watch(sessionProvider);
    final me = session is SignedIn ? session.me : null;
    final home = ref.watch(homeProvider);
    final v = home.value;
    final dash = jm(v?['dash']);
    ref.listen(homeProvider, (_, n) {
      final rows = jl(jm(jm(n.value?['dash'])?['tasks'])?['rows']);
      if (rows.isNotEmpty) ref.read(homeTicksProvider.notifier).settle(rows);
    });
    final min = dash == null ? now.hour * 60 + now.minute : minuteNow(v!, now);
    return RefreshIndicator(
      color: l.c.accentFill,
      onRefresh: () async {
        ref.invalidate(homeProvider);
        await ref.read(notificationsProvider.notifier).load();
        await ref.read(sessionProvider.notifier).refreshMe();
      },
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 18, 16, 110),
        children: [
          _top(l, now, min, v, dash, me?.name ?? '', me?.email ?? ''),
          const SizedBox(height: 12),
          if (dash != null)
            for (final (i, c) in _cards(dash, v!, min, me?.can('vault') ?? false).indexed) ...[
              if (i > 0) const SizedBox(height: 12),
              c,
            ]
          else if (home.hasError || v != null)
            _away(l)
          else
            for (final x in const [118.0, 118.0, 126.0, 320.0])
              Container(
                height: x,
                margin: const EdgeInsets.only(bottom: 12),
                decoration: BoxDecoration(color: l.c.sunken, borderRadius: BorderRadius.circular(20)),
              ),
        ],
      ),
    );
  }

  Widget _top(OrvLook l, DateTime now, int min, J? v, J? dash, String name, String email) {
    final w = jm(v?['weather']);
    final deg = (w?['now'] ?? w?['high']) as num?;
    final evening = v?['evening'] == true;
    final unread = ref.watch(notificationsProvider).where((n) => n.readAt == null).length;
    void bell() => showGlassSheet<void>(context, (_) => const NotificationsSheet());
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    final date = dash?['date'] as String? ?? '${days[now.weekday - 1]}, ${now.day} ${months[now.month - 1]}';
    final hello =
        dash?['hello'] as String? ??
        (now.hour < 12 ? 'Good morning' : (now.hour < 17 ? 'Good afternoon' : 'Good evening'));
    return Row(
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(evening ? '$date · ${hhmm(min)}' : date, style: k(l)),
              const SizedBox(height: 2),
              Semantics(
                header: true,
                child: Text(
                  hello,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: ipoText(l, 24, w: bold, ls: -0.24, h: 1.2),
                ),
              ),
            ],
          ),
        ),
        if (deg != null)
          Semantics(
            label: '${deg.round()} degrees, ${w!['sky']} in ${w['place']}',
            excludeSemantics: true,
            child: Container(
              height: 38,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              decoration: ShapeDecoration(
                color: l.c.surface,
                shape: StadiumBorder(side: BorderSide(color: l.c.line)),
              ),
              child: Row(
                children: [
                  Icon(
                    _sky(w['code'] as num?, min),
                    size: 17,
                    color: min >= 1140 || min < 360 ? l.place('core') : l.place('today'),
                  ),
                  const SizedBox(width: 7),
                  Text('${deg.round()}°', style: ipoText(l, 14, w: mid, h: 1.2)),
                ],
              ),
            ),
          ),
        if (unread > 0)
          Semantics(
            container: true,
            button: true,
            label: 'Notifications, $unread unread',
            excludeSemantics: true,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: bell,
              child: Padding(
                padding: const EdgeInsets.only(left: 8),
                child: Container(
                  width: 38,
                  height: 38,
                  decoration: BoxDecoration(
                    color: l.c.surface,
                    shape: BoxShape.circle,
                    border: Border.all(color: l.c.line),
                  ),
                  child: Stack(
                    alignment: Alignment.center,
                    children: [
                      Icon(LucideIcons.bell, size: 17, color: l.c.text2),
                      Positioned(
                        right: 9,
                        top: 9,
                        child: Container(
                          width: 7,
                          height: 7,
                          decoration: BoxDecoration(color: l.c.danger, shape: BoxShape.circle),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        Semantics(
          container: true,
          button: true,
          label: 'Settings',
          excludeSemantics: true,
          customSemanticsActions: {const CustomSemanticsAction(label: 'Notifications'): bell},
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => context.go('/settings'),
            onLongPress: bell,
            child: SizedBox(
              height: 44,
              child: Padding(
                padding: const EdgeInsets.only(left: 10),
                child: Center(child: OrvAvatar(name: name.isEmpty ? email : name, size: 38)),
              ),
            ),
          ),
        ),
      ],
    );
  }

  IconData _sky(num? code, int min) {
    final night = min >= 1140 || min < 360;
    if (code == null || (code >= 2 && code <= 48)) return LucideIcons.cloud;
    if (code < 2) return night ? LucideIcons.moon : LucideIcons.sun;
    return code >= 95 ? LucideIcons.cloudLightning : LucideIcons.cloudRain;
  }

  Widget _away(OrvLook l) => DashCard(
    padding: const EdgeInsets.all(18),
    child: Column(
      children: [
        Text('ORVYN can’t be reached', style: ipoText(l, 15, w: bold)),
        const SizedBox(height: 4),
        Text('Your tasks, money and notes on this phone still open.', textAlign: TextAlign.center, style: k(l)),
        const SizedBox(height: 6),
        Pill('Try again', look: 'p', onTap: () => ref.invalidate(homeProvider)),
      ],
    ),
  );

  List<Widget> _cards(J d, J v, int now, bool vault) {
    final acts = HomeActions(context, ref);
    final ticks = ref.watch(homeTicksProvider);
    final t = jm(d['tasks']);
    final was = jl(t?['rows']);
    final rows = [
      for (final r in was) {...r, 'done': ticks[r['id']] ?? r['done']},
    ];
    var done = (t?['done'] as num? ?? 0).toInt();
    var late = (t?['overdue'] as num? ?? 0).toInt();
    for (final (i, r) in rows.indexed) {
      if (r['done'] == was[i]['done']) continue;
      done += r['done'] == true ? 1 : -1;
      if (r['done'] == true && r['late'] != null) late--;
    }
    final total = (t?['total'] as num? ?? 0).toInt();
    final safe = jm(d['safe']), next = jm(d['next']), ipo = jm(d['ipo']), due = jm(d['due']);
    final line = jm(d['line']), money = jm(d['money']), desk = jm(d['desk']);
    final glance = jm(d['glance']) ?? const {};
    final pc = jm(glance['pc']);
    final e = jm(d['evening']);
    final waiting = jl(d['needs']).isNotEmpty || d['first'] != null;

    if (e != null) {
      final allotment = jm(e['allotment']);
      return [
        if (t != null || safe != null || e['focus'] != null)
          EveningStats(done: t == null ? null : done, total: total, safe: safe, focus: jm(e['focus']), acts: acts),
        CloseDayCard(e, tomorrowMinor: safe?['tomorrowMinor'] as num?, acts: acts),
        if (allotment != null) AllotmentCard(allotment, onTap: () => acts.go('/ipo/${allotment['issueId']}/allotment')),
        TomorrowCard(jm(e['tomorrow'])!, acts: acts),
        if (waiting) NeedsCard(d, acts: acts),
      ];
    }
    // the only one, or the third with no fourth: it has a row to itself
    final alone = ipo == null && due == null && pc == null && (safe != null) == (next != null);
    final stats = [
      if (safe != null) SafeCard(safe, month: money?['spentMinor'] as num? ?? 0, onTap: () => acts.go('/money')),
      if (next != null) NextCard(next, now: now, acts: acts),
      if (t != null)
        TasksCard(
          done: done,
          total: total,
          overdue: late,
          onTap: () => acts.go('/today'),
          onAdd: alone ? () => context.go('/today?add=1') : null,
        ),
      if (ipo != null)
        ClosingCard(ipo, now: now, onTap: () => acts.go('/ipo/${ipo['id']}'))
      else if (due != null)
        DueCard(due, onTap: () => acts.go('/money'))
      else if (pc != null)
        PcCard(pc['focusMin'] as num, onTap: () => acts.go('/day')),
    ];
    return [
      if (stats.isNotEmpty) Twos(stats, min: 118),
      if (line != null) DayCard(line, now: now, onTap: () => acts.go('/today')),
      NeedsCard(d, acts: acts),
      if (t != null) TodayRows(rows, onTick: _finish, onOpen: () => acts.go('/today')),
      if (money != null)
        MoneyBox(
          money,
          spentToday: safe?['spentMinor'] as num?,
          due: due,
          people: jm(d['people']),
          onTap: () => acts.go('/money'),
        ),
      if (desk != null) DeskCard(desk, onOpen: acts.go),
      if (glance.values.any((x) => x != null)) GlanceGrid(glance, vault: vault, onOpen: acts.go),
    ];
  }
}
