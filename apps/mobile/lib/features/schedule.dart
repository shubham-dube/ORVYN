import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/calendar.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import 'today_kit.dart';

/// Meetings in the list and the board (spec 0012 M). Their state is worked out from the clock, never stored:
/// upcoming → starting soon (10 min) → now (with how long is left) → ended, folded under "Earlier today".
/// A meeting ends by itself at its end time; it is not a task, so there is nothing to tick.

enum MeetingState { upcoming, soon, now, ended }

class Meeting {
  Meeting(this.instance, this.event, this.colour);
  final Instance instance;
  final EventItem? event;
  final String colour;
  DateTime get start => instance.start!;
  DateTime get end => instance.end!;
  int get minutes => end.difference(start).inMinutes;
  String? get join => event == null ? null : joinLinkIn(event!.location, event!.notes);
  MeetingState stateAt(DateTime now) {
    if (!now.isBefore(end)) return MeetingState.ended;
    if (!now.isBefore(start)) return MeetingState.now;
    if (start.difference(now).inMinutes < 10) return MeetingState.soon;
    return MeetingState.upcoming;
  }
}

/// A day's timed events from every visible calendar, in order; all-day ones separately.
final dayMeetingsProvider = Provider.autoDispose.family<({List<Meeting> timed, List<Instance> allDay}), String>((
  ref,
  day,
) {
  final events = ref.watch(eventsProvider).value ?? const <EventItem>[];
  final calendars = ref.watch(calendarsProvider).value ?? const <CalendarItem>[];
  final d0 = DateTime.parse(day);
  final hidden = {
    for (final c in calendars)
      if (!c.visible) c.id,
  };
  final colourOf = {for (final c in calendars) c.id: c.colour};
  final byId = {for (final e in events) e.id: e};
  final all = expandEvents(events, d0, DateTime(d0.year, d0.month, d0.day + 1), hidden: hidden);
  final timed = [
    for (final i in all)
      if (!i.allDay && i.start != null && i.end != null)
        Meeting(i, byId[i.eventId] ?? byId[i.seriesId], colourOf[i.calendarId] ?? 'sky'),
  ]..sort((a, b) => a.start.compareTo(b.start));
  return (
    timed: timed,
    allDay: [
      for (final i in all)
        if (i.allDay) i,
    ],
  );
});

/// Rebuilds every 30 s so "in 8 min", "ends in 20 min" and the progress stay true.
mixin Ticking<T extends StatefulWidget> on State<T> {
  Timer? _t;
  @override
  void initState() {
    super.initState();
    _t = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }
}

/// An all-day chip. A public holiday carries a small "hide" mark: one tap hides every holiday calendar.
class AllDayChip extends ConsumerWidget {
  const AllDayChip(this.a, {super.key, required this.holiday});
  final Instance a;
  final bool holiday;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final chip = Container(
      padding: EdgeInsets.fromLTRB(9, 3, holiday ? 6 : 9, 3),
      decoration: ShapeDecoration(
        color: holiday ? l.c.warningSoft : l.c.sunken,
        shape: smoothShape(OrvTokens.radiusSm),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (holiday) ...[Icon(LucideIcons.partyPopper, size: 12, color: l.c.warning), const SizedBox(width: 5)],
          Text(
            holiday ? a.title : 'All day · ${a.title}',
            style: OrvText.muted(l).copyWith(fontSize: 12, fontWeight: FontWeight.w600),
          ),
          if (holiday) ...[const SizedBox(width: 4), Icon(LucideIcons.eyeOff, size: 12, color: l.c.text3)],
        ],
      ),
    );
    if (!holiday) return chip;
    return Semantics(
      container: true,
      button: true,
      label: '${a.title}. Hide public holidays',
      excludeSemantics: true,
      child: GestureDetector(
        key: const Key('hide-holidays'),
        onTap: () async {
          final toaster = Toaster.of(context);
          final cals = ref.read(calendarsProvider).value ?? const <CalendarItem>[];
          final n = await ref.read(calendarActionsProvider).hideHolidays(cals);
          toaster.show(
            n == 0 ? 'Holidays are already hidden' : 'Public holidays hidden · turn them back on in Settings',
            tone: ToastTone.success,
          );
        },
        child: chip,
      ),
    );
  }
}
