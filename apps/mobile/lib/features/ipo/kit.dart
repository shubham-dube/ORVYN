import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../design/controls.dart';
import '../../design/theme.dart';
import '../sheets.dart';
import 'data.dart';
import 'look.dart';
import 'settings.dart';

/// The parts every IPO screen is made of (spec 0035 §12, the "ORVYN IPO redesign" canvas).

/// Text in the canvas's sizes, on the app's font and figures.
TextStyle ipoText(OrvLook l, double size, {FontWeight w = FontWeight.w400, Color? c, double h = 1.4, double ls = 0}) =>
    OrvText.body(l).copyWith(fontSize: size, fontWeight: w, color: c, height: h, letterSpacing: ls);

/// The canvas's plain rounded corners: the app's smoother ones look bulged on the small buttons here.
RoundedRectangleBorder ipoShape(double radius, {BorderSide side = BorderSide.none}) =>
    RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius), side: side);

(Color, Color) toneOf(OrvLook l, String? tone) => switch (tone) {
  'good' => (l.c.success, l.c.successSoft),
  'accent' => (l.c.accentInk, l.c.accentSoft),
  'warn' => (l.c.warning, l.c.warningSoft),
  'bad' => (l.c.danger, l.c.dangerSoft),
  _ => (l.c.text2, l.c.sunken),
};

Color inkOf(OrvLook l, String? tone) => switch (tone) {
  'good' => l.c.success,
  'warn' => l.c.warning,
  'dim' => l.c.text3,
  _ => l.c.text,
};

const _bold = FontWeight.w600;
const _mid = FontWeight.w500;

// ------------------------------------------------------------------ pages

/// Desk, People and Book share this header; it stays while the list scrolls under it.
class IpoTabPage extends ConsumerWidget {
  const IpoTabPage({super.key, required this.tab, required this.path, required this.builder});
  final String tab;
  final String path;
  final List<Widget> Function(BuildContext context, Object? data) builder;

  @override
  Widget build(BuildContext context, WidgetRef ref) => OrvModule(
    module: 'ipo',
    child: Builder(
      builder: (context) {
        final l = context.orv;
        return Column(
          children: [
            SizedBox(
              height: 56,
              child: Padding(
                padding: const EdgeInsets.only(left: 18, right: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Semantics(
                        header: true,
                        child: Text('IPO', style: ipoText(l, 24, w: _bold, ls: -0.6, h: 1.2)),
                      ),
                    ),
                    HeadIcon(LucideIcons.users, 'Money with people', () => context.push('/ipo/settle')),
                    HeadIcon(LucideIcons.calendarDays, 'Plan the month', () => context.push('/ipo/month')),
                    HeadIcon(LucideIcons.settings2, 'IPO settings', () => showIpoSettings(context)),
                  ],
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 0, 14, 12),
              child: Row(
                children: [
                  for (final (n, (t, to)) in const [
                    ('Desk', '/ipo'),
                    ('People', '/ipo/people'),
                    ('Book', '/ipo/book'),
                  ].indexed) ...[
                    if (n > 0) const SizedBox(width: 4),
                    Expanded(
                      child: _Tab(t, on: t == tab, onTap: () => context.go(to)),
                    ),
                  ],
                ],
              ),
            ),
            Expanded(
              child: IpoList(path: path, builder: builder, bottom: 104),
            ),
          ],
        );
      },
    ),
  );
}

class _Tab extends StatelessWidget {
  const _Tab(this.text, {required this.on, required this.onTap});
  final String text;
  final bool on;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      container: true,
      button: true,
      selected: on,
      label: text,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () {
          unawaited(HapticFeedback.selectionClick());
          onTap();
        },
        child: Container(
          height: 36,
          alignment: Alignment.center,
          decoration: ShapeDecoration(color: on ? l.c.inverse : l.c.sunken, shape: ipoShape(12)),
          child: Text(
            text,
            style: ipoText(l, 13, w: on ? _bold : _mid, c: on ? l.c.onInverse : l.c.text2, h: 1),
          ),
        ),
      ),
    );
  }
}

class HeadIcon extends StatelessWidget {
  const HeadIcon(this.icon, this.label, this.onTap, {super.key, this.color});
  final IconData icon;
  final String label;
  final VoidCallback? onTap;
  final Color? color;
  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    button: true,
    label: label,
    excludeSemantics: true,
    child: GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: SizedBox.square(dimension: 44, child: Icon(icon, size: 20, color: color ?? context.orv.c.text)),
    ),
  );
}

/// A page under Desk, People or Book: Back, its name, the content, and a bar at the bottom when it has one.
class IpoSubPage extends StatelessWidget {
  const IpoSubPage({
    super.key,
    required this.title,
    required this.path,
    required this.builder,
    this.back = '/ipo',
    this.actions = const [],
    this.bar,
    this.docked = false,
  });
  final String title;
  final String? path;
  final String back;
  final List<Widget> actions;
  final List<Widget> Function(BuildContext context, Object? data) builder;
  final Widget? bar;

  /// inside the shell, so the dock floats over the end of the list
  final bool docked;

  @override
  Widget build(BuildContext context) => OrvModule(
    module: 'ipo',
    child: Builder(
      builder: (context) {
        final l = context.orv;
        final body = Column(
          children: [
            SizedBox(
              height: 56,
              child: Padding(
                padding: const EdgeInsets.only(left: 6, right: 8),
                child: Row(
                  children: [
                    HeadIcon(
                      LucideIcons.chevronLeft,
                      'Back',
                      () => context.canPop() ? context.pop() : context.go(back),
                    ),
                    const SizedBox(width: 2),
                    Expanded(
                      child: Semantics(
                        header: true,
                        child: Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: ipoText(l, 18, w: _bold, ls: -0.27, h: 1.3),
                        ),
                      ),
                    ),
                    ...actions,
                  ],
                ),
              ),
            ),
            Expanded(
              child: path == null
                  ? _Scroll(bottom: docked ? 104 : 20, children: builder(context, null))
                  : IpoList(path: path!, builder: builder, bottom: docked ? 104 : 20),
            ),
            if (bar != null)
              Container(
                padding: EdgeInsets.fromLTRB(16, 12, 16, math.max(20, MediaQuery.paddingOf(context).bottom + 8)),
                decoration: BoxDecoration(
                  color: l.c.surface,
                  border: Border(top: BorderSide(color: l.c.line)),
                ),
                child: bar,
              ),
          ],
        );
        if (docked) return body;
        return Scaffold(body: SafeArea(bottom: false, child: body));
      },
    ),
  );
}

class _Scroll extends StatelessWidget {
  const _Scroll({required this.children, required this.bottom});
  final List<Widget> children;
  final double bottom;
  @override
  Widget build(BuildContext context) => ListView(
    physics: const AlwaysScrollableScrollPhysics(),
    padding: EdgeInsets.fromLTRB(14, 0, 14, bottom),
    children: [
      for (final (n, w) in children.indexed) ...[if (n > 0) const SizedBox(height: 12), w],
    ],
  );
}

/// Loads one answer and shows it as a column of cards; pull to refresh, quiet blocks while the first one loads.
class IpoList extends ConsumerStatefulWidget {
  const IpoList({super.key, required this.path, required this.builder, this.bottom = 20});
  final String path;
  final double bottom;
  final List<Widget> Function(BuildContext context, Object? data) builder;
  @override
  ConsumerState<IpoList> createState() => _IpoListState();
}

class _IpoListState extends ConsumerState<IpoList> {
  // the last answer stays up while another filter's loads
  (Object?,)? _last;

  @override
  Widget build(BuildContext context) {
    final path = widget.path;
    final v = ref.watch(ipoGetProvider(path));
    final l = context.orv;
    if (v.hasValue) _last = (v.value,);
    return RefreshIndicator(
      color: l.accent,
      onRefresh: () async {
        ref.invalidate(ipoGetProvider);
        await ref.read(ipoGetProvider(path).future).then((_) {}, onError: (_) {});
      },
      child: _Scroll(
        bottom: widget.bottom,
        children: v.hasValue || (_last != null && !v.hasError)
            ? widget.builder(context, _last!.$1)
            : v.hasError
            ? [
                IpoCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('This didn’t load', style: ipoText(l, 14, w: _mid)),
                      Text(ipoError(v.error!), style: ipoText(l, 13, c: l.c.text2)),
                      const SizedBox(height: 12),
                      Act('Try again', onTap: () => ref.invalidate(ipoGetProvider(path))),
                    ],
                  ),
                ),
              ]
            : [
                for (final h in const [170.0, 210.0, 210.0]) IpoBlank(h),
              ],
      ),
    );
  }
}

/// A quiet block where something is loading.
class IpoBlank extends StatelessWidget {
  const IpoBlank(this.height, {super.key});
  final double height;
  @override
  Widget build(BuildContext context) => Semantics(
    label: 'Loading',
    child: Container(
      height: height,
      decoration: ShapeDecoration(color: context.orv.c.sunken, shape: ipoShape(OrvTokens.radiusLg)),
    ),
  );
}

// ------------------------------------------------------------------ cards and rows

class IpoCard extends StatelessWidget {
  const IpoCard({super.key, required this.child, this.label, this.padding = const EdgeInsets.all(16), this.onTap});
  final Widget child;
  final String? label;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final box = Container(
      width: double.infinity,
      padding: padding,
      decoration: ShapeDecoration(
        color: l.c.surface,
        shape: ipoShape(OrvTokens.radiusLg, side: BorderSide(color: l.c.line)),
      ),
      child: child,
    );
    return Semantics(
      container: true,
      explicitChildNodes: onTap == null,
      button: onTap != null,
      label: label,
      child: onTap == null ? box : GestureDetector(behavior: HitTestBehavior.opaque, onTap: onTap, child: box),
    );
  }
}

class CardHead extends StatelessWidget {
  const CardHead(this.title, {super.key, this.aside, this.sub, this.gap = 12});
  final String title;
  final Widget? aside;
  final String? sub;
  final double gap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Padding(
      padding: EdgeInsets.only(bottom: gap),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Semantics(
                  header: true,
                  child: Text(title, style: ipoText(l, 16, w: _bold, ls: -0.16, h: 1.4)),
                ),
              ),
              if (aside != null) ...[const SizedBox(width: 10), Flexible(flex: 0, child: aside!)],
            ],
          ),
          if (sub != null)
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text(sub!, style: ipoText(l, 13, c: l.c.text2)),
            ),
        ],
      ),
    );
  }
}

/// Rows with a hairline between them.
class Rows extends StatelessWidget {
  const Rows(this.children, {super.key, this.pad = 9});
  final List<Widget> children;
  final double pad;
  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      for (final (n, w) in children.indexed)
        Container(
          padding: EdgeInsets.symmetric(vertical: pad),
          decoration: n == 0
              ? null
              : BoxDecoration(
                  border: Border(top: BorderSide(color: context.orv.c.line)),
                ),
          child: w,
        ),
    ],
  );
}

/// One row: something in front, a name with a line under it, and a figure or buttons at the end.
class Line extends StatelessWidget {
  const Line(
    this.title, {
    super.key,
    this.lead,
    this.sub,
    this.value,
    this.tone,
    this.note,
    this.noteTone,
    this.end,
    this.tag,
    this.onTap,
    this.chevron = false,
    this.label,
  });
  final String title;
  final Widget? lead;
  final String? sub;
  final String? value;
  final String? tone;
  final String? note;
  final String? noteTone;
  final Widget? end;
  final Widget? tag;
  final VoidCallback? onTap;
  final bool chevron;
  final String? label;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final words = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Flexible(
              child: Text(title, style: ipoText(l, 14, w: _mid, h: 1.35)),
            ),
            if (tag != null) ...[const SizedBox(width: 6), tag!],
          ],
        ),
        if (sub != null && sub!.isNotEmpty) Text(sub!, style: ipoText(l, 13, c: l.c.text2)),
      ],
    );
    final front = Row(
      children: [
        if (lead != null) ...[lead!, const SizedBox(width: 12)],
        Expanded(child: words),
        if (value != null)
          Padding(
            padding: const EdgeInsets.only(left: 10),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(
                  value!,
                  style: ipoText(l, 14, w: _bold, c: inkOf(l, tone)),
                ),
                if (note != null) Text(note!, style: ipoText(l, 12, c: noteTone == 'warn' ? l.c.warning : l.c.text2)),
              ],
            ),
          ),
        if (chevron)
          Padding(
            padding: const EdgeInsets.only(left: 8),
            child: Icon(LucideIcons.chevronRight, size: 18, color: l.c.text2),
          ),
      ],
    );
    return Row(
      children: [
        Expanded(
          child: onTap == null
              ? front
              : Semantics(
                  container: true,
                  button: true,
                  label: label,
                  child: GestureDetector(behavior: HitTestBehavior.opaque, onTap: onTap, child: front),
                ),
        ),
        if (end != null) ...[const SizedBox(width: 10), end!],
      ],
    );
  }
}

class Nothing extends StatelessWidget {
  const Nothing(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 4),
    child: Text(text, style: ipoText(context.orv, 13.5, c: context.orv.c.text2, h: 1.45)),
  );
}

// ------------------------------------------------------------------ small parts

class IpoChip extends StatelessWidget {
  const IpoChip(
    this.text, {
    super.key,
    this.tone,
    this.icon,
    this.end,
    this.small = false,
    this.tall = false,
    this.onTap,
  });
  final String text;
  final String? tone;
  final IconData? icon;
  final IconData? end;
  final bool small;
  final bool tall;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final (ink, soft) = toneOf(l, tone);
    final box = Container(
      height: tall ? 32 : (small ? 20 : 24),
      padding: EdgeInsets.symmetric(horizontal: tall ? 12 : (small ? 7 : 9)),
      decoration: ShapeDecoration(color: soft, shape: const StadiumBorder()),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[Icon(icon, size: 13, color: ink), const SizedBox(width: 5)],
          Flexible(
            child: Text(
              text,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: ipoText(l, tall ? 13 : (small ? 11 : 12), w: _mid, c: ink, h: 1.2),
            ),
          ),
          if (end != null) ...[const SizedBox(width: 5), Icon(end, size: 13, color: ink)],
        ],
      ),
    );
    if (onTap == null) return box;
    return Semantics(
      container: true,
      button: true,
      label: text,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Padding(
          padding: EdgeInsets.symmetric(vertical: tall ? 0 : 8),
          child: box,
        ),
      ),
    );
  }
}

/// A button in the canvas's looks (pri, out, soft, ghost). It shows a spinner while what it started is running.
class Act extends StatefulWidget {
  const Act(
    this.text, {
    super.key,
    required this.onTap,
    this.look = 'out',
    this.icon,
    this.size = 44,
    this.wide = false,
    this.tight = false,
    this.label,
  });
  final String text;
  final FutureOr<void> Function()? onTap;
  final String look;
  final IconData? icon;
  final double size;
  final bool wide;

  /// little room at the sides, for three in a row
  final bool tight;
  final String? label;
  @override
  State<Act> createState() => _ActState();
}

class _ActState extends State<Act> {
  bool _busy = false;
  bool _down = false;

  Future<void> _go() async {
    unawaited(HapticFeedback.selectionClick());
    // a sheet it opens is the answer: nothing spins behind it
    final before = _sheets.value;
    final r = widget.onTap!();
    if (r is! Future<void> || _sheets.value != before) return;
    void stop() {
      if (mounted) setState(() => _busy = false);
    }

    setState(() => _busy = true);
    _sheets.addListener(stop);
    try {
      await r;
    } finally {
      _sheets.removeListener(stop);
      stop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final on = widget.onTap != null && !_busy;
    final (bg, fg, edge) = switch (widget.look) {
      'pri' => (c.accentFill, c.onAccent, null),
      'soft' => (c.accentSoft, c.accentInk, null),
      'ghost' => (Colors.transparent, c.text2, null),
      _ => (c.surface, c.text, c.lineStrong),
    };
    final s = widget.size;
    final font = s >= 52 ? 15.0 : (s >= 40 ? 14.0 : 13.0);
    final box = AnimatedScale(
      scale: _down ? 0.97 : 1,
      duration: OrvTokens.durationFast,
      child: AnimatedOpacity(
        opacity: widget.onTap == null ? 0.5 : 1,
        duration: OrvTokens.durationFast,
        child: Container(
          height: s,
          padding: EdgeInsets.symmetric(horizontal: widget.tight ? 4 : (s >= 44 ? 12 : 13)),
          decoration: ShapeDecoration(
            color: bg,
            shape: ipoShape(
              s >= 44 ? OrvTokens.radiusMd : OrvTokens.radiusSm,
              side: edge == null ? BorderSide.none : BorderSide(color: edge),
            ),
          ),
          child: Row(
            mainAxisSize: widget.wide ? MainAxisSize.max : MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (_busy)
                SizedBox.square(dimension: 15, child: CircularProgressIndicator(strokeWidth: 2, color: fg))
              else if (widget.icon != null)
                Icon(widget.icon, size: s >= 44 && !widget.tight ? 17 : 15, color: fg),
              if ((_busy || widget.icon != null) && widget.text.isNotEmpty) const SizedBox(width: 7),
              if (widget.text.isNotEmpty)
                Flexible(
                  child: Text(
                    widget.text,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: ipoText(l, font, w: _mid, c: fg, h: 1.2),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
    return Semantics(
      container: true,
      button: true,
      enabled: on,
      label: widget.label ?? widget.text,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTapDown: on ? (_) => setState(() => _down = true) : null,
        onTapCancel: () => setState(() => _down = false),
        onTapUp: (_) => setState(() => _down = false),
        onTap: on ? () => unawaited(_go()) : null,
        // small buttons keep a finger-sized target
        child: s >= 40
            ? box
            : Padding(
                padding: EdgeInsets.symmetric(vertical: (40 - s) / 2),
                child: box,
              ),
      ),
    );
  }
}

/// Two buttons side by side, equal widths.
class Pair extends StatelessWidget {
  const Pair(this.children, {super.key, this.gap = 8});
  final List<Widget> children;
  final double gap;
  @override
  Widget build(BuildContext context) => Row(
    children: [
      for (final (n, w) in children.indexed) ...[if (n > 0) SizedBox(width: gap), Expanded(child: w)],
    ],
  );
}

class IconBox extends StatelessWidget {
  const IconBox(this.icon, {super.key, this.tone, this.size = 34});
  final IconData icon;
  final String? tone;
  final double size;
  @override
  Widget build(BuildContext context) {
    final (ink, soft) = toneOf(context.orv, tone);
    return Container(
      width: size,
      height: size,
      decoration: ShapeDecoration(color: soft, shape: ipoShape(OrvTokens.radiusSm)),
      child: Icon(icon, size: size / 2, color: ink),
    );
  }
}

Widget _letters(OrvLook l, String text, Color bg, double size, double radius, double font) => ExcludeSemantics(
  child: Container(
    width: size,
    height: size,
    alignment: Alignment.center,
    decoration: ShapeDecoration(color: bg, shape: ipoShape(radius)),
    child: Text(
      text,
      style: ipoText(l, font, w: _bold, c: OrvTokens.light.onAccent, h: 1),
    ),
  ),
);

/// A person's letter on their colour.
class PersonTile extends StatelessWidget {
  const PersonTile(this.name, {super.key, this.size = 34, this.me = false, this.unknown = false, this.quiet = false});
  final String name;
  final double size;
  final bool me;
  final bool unknown;
  final bool quiet;
  @override
  Widget build(BuildContext context) {
    final n = name.trim();
    return _letters(
      context.orv,
      unknown || n.isEmpty ? '?' : n.characters.first.toUpperCase(),
      unknown
          ? OrvTokens.avatarUnknown
          : quiet
          ? OrvTokens.avatarQuiet
          : me
          ? OrvTokens.light.accentFill
          : personColour(n),
      size,
      OrvTokens.radiusSm,
      size * 0.42,
    );
  }
}

/// A company's logo, or its letters on its colour.
class CompanyTile extends StatelessWidget {
  const CompanyTile(this.name, {super.key, this.logo, this.size = 34});
  final String name;
  final String? logo;
  final double size;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final radius = size >= 44 ? 14.0 : 12.0;
    final letters = _letters(l, companyLetters(name), companyColour(name), size, radius, size * 0.34);
    if (logo == null) return letters;
    return Container(
      width: size,
      height: size,
      padding: const EdgeInsets.all(3),
      decoration: ShapeDecoration(
        color: OrvTokens.light.surface,
        shape: ipoShape(radius, side: BorderSide(color: l.c.line)),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(radius - 3),
        child: Image.network(logo!, fit: BoxFit.contain, errorBuilder: (_, _, _) => letters),
      ),
    );
  }
}

/// A big figure under its name.
class Hero36 extends StatelessWidget {
  const Hero36(this.name, this.value, {super.key, this.tone});
  final String name;
  final String value;
  final String? tone;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          name,
          style: ipoText(l, 13, w: _mid, c: l.c.text2),
        ),
        const SizedBox(height: 2),
        FittedBox(
          fit: BoxFit.scaleDown,
          alignment: Alignment.centerLeft,
          child: Text(
            value,
            style: ipoText(l, 36, w: _bold, c: inkOf(l, tone), h: 1.1, ls: -1.26),
          ),
        ),
      ],
    );
  }
}

/// A small figure on a quiet tile.
class FigureTile extends StatelessWidget {
  const FigureTile(this.name, this.value, {super.key, this.sub, this.tone});
  final String name;
  final String value;
  final String? sub;
  final String? tone;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    Widget one(String t, TextStyle s) => Text(t, maxLines: 1, overflow: TextOverflow.ellipsis, style: s);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: ShapeDecoration(color: l.c.raised, shape: ipoShape(OrvTokens.radiusMd)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          one(name, ipoText(l, 12, c: l.c.text2)),
          one(value, ipoText(l, 16, w: _bold, c: inkOf(l, tone))),
          one(sub ?? ' ', ipoText(l, 12, c: l.c.text3)),
        ],
      ),
    );
  }
}

/// The answer in a coloured band: "Apply with all  +₹1,944".
class Verdict extends StatelessWidget {
  const Verdict(this.title, this.value, {super.key, this.sub, this.tone = 'good'});
  final String title;
  final String value;
  final String? sub;
  final String tone;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final (ink, soft) = toneOf(l, tone);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: ShapeDecoration(color: soft, shape: ipoShape(OrvTokens.radiusMd)),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: ipoText(l, 14, w: _bold, c: ink),
                ),
                if (sub != null) Text(sub!, style: ipoText(l, 12.5, c: l.c.text2)),
              ],
            ),
          ),
          Text(
            value,
            style: ipoText(l, sub == null ? 14 : 22, w: _bold, c: ink),
          ),
        ],
      ),
    );
  }
}

/// Where a round stands: a bar in four parts and its legend.
class RoundBarView extends StatelessWidget {
  const RoundBarView(this.bar, {super.key});
  final J bar;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    int n(String k) => (bar[k] as num? ?? 0).toInt();
    final parts = [
      (n('applied'), 'applied', l.c.success),
      (n('willApply'), 'will apply', l.c.accentFill),
      (n('asked'), 'asked', chartColour(l, 'asked')),
      (n('toAsk'), 'to ask', l.c.lineStrong),
      (n('out'), 'out', chartColour(l, 'out')),
    ].where((p) => p.$1 > 0).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
          label: 'Round progress',
          child: ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: Container(
              height: 8,
              color: l.c.sunken,
              child: Row(
                children: [
                  for (final (i, p) in parts.indexed) ...[
                    if (i > 0) ColoredBox(color: l.c.surface, child: const SizedBox(width: 2, height: 8)),
                    Expanded(
                      flex: p.$1,
                      child: ColoredBox(color: p.$3, child: const SizedBox.expand()),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 14,
          runSpacing: 4,
          children: [
            for (final p in parts)
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 9,
                    height: 9,
                    decoration: BoxDecoration(color: p.$3, borderRadius: BorderRadius.circular(3)),
                  ),
                  const SizedBox(width: 6),
                  Text('${p.$1} ${p.$2}', style: ipoText(l, 12.5, c: l.c.text2)),
                ],
              ),
          ],
        ),
      ],
    );
  }
}

/// One of a few, on a sunken track.
class Choose<T> extends StatelessWidget {
  const Choose({super.key, required this.value, required this.options, required this.onChanged, this.label});
  final T value;
  final List<(T, String)> options;
  final ValueChanged<T> onChanged;
  final String? label;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Semantics(
      container: true,
      explicitChildNodes: true,
      label: label,
      child: Container(
        padding: const EdgeInsets.all(3),
        decoration: ShapeDecoration(color: l.c.sunken, shape: ipoShape(12)),
        child: Row(
          children: [
            for (final (v, text) in options)
              Expanded(
                // the longer word gets a little more room
                flex: 40 + text.length * 5,
                child: Semantics(
                  container: true,
                  button: true,
                  selected: v == value,
                  label: text,
                  excludeSemantics: true,
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: v == value
                        ? null
                        : () {
                            unawaited(HapticFeedback.selectionClick());
                            onChanged(v);
                          },
                    child: AnimatedContainer(
                      duration: OrvTokens.durationFast,
                      height: 36,
                      alignment: Alignment.center,
                      decoration: ShapeDecoration(
                        color: v == value ? (l.dark ? l.c.lineStrong : l.c.surface) : Colors.transparent,
                        shape: ipoShape(9),
                      ),
                      child: Text(
                        text,
                        maxLines: 1,
                        style: ipoText(l, 13, w: v == value ? _bold : _mid, c: v == value ? l.c.text : l.c.text2, h: 1),
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// A field with its name above it, or only a hint inside.
class IpoField extends StatelessWidget {
  const IpoField(
    this.c, {
    super.key,
    required this.label,
    this.hint,
    this.showLabel = true,
    this.number = false,
    this.autofocus = false,
    this.onSubmitted,
    this.style,
    this.lines = 1,
    this.upper = false,
    this.plain = false,
  });
  final TextEditingController c;
  final String label;
  final String? hint;
  final bool showLabel;
  final bool number;
  final bool autofocus;
  final ValueChanged<String>? onSubmitted;
  final TextStyle? style;
  final int lines;
  final bool upper;

  /// letters that mean only themselves: no suggestions, no corrections
  final bool plain;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (showLabel)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: ExcludeSemantics(
              child: Text(label, style: ipoText(l, 13, c: l.c.text2)),
            ),
          ),
        Semantics(
          label: label,
          child: FocusRing(
            radius: 12,
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: TextField(
              controller: c,
              autofocus: autofocus,
              autocorrect: !plain,
              enableSuggestions: !plain,
              minLines: 1,
              maxLines: lines,
              textCapitalization: upper ? TextCapitalization.characters : TextCapitalization.none,
              keyboardType: number ? const TextInputType.numberWithOptions(decimal: true) : null,
              onSubmitted: onSubmitted,
              style: style ?? ipoText(l, 15),
              decoration: bareInput(
                l,
                hint: hint,
                padding: const EdgeInsets.symmetric(vertical: 11),
              ).copyWith(hintStyle: (style ?? ipoText(l, 15)).copyWith(color: l.c.text3)),
            ),
          ),
        ),
      ],
    );
  }
}

// ------------------------------------------------------------------ sheets

/// Counts the sheets opened, so a button that opened one stops spinning.
final _sheets = ValueNotifier(0);

Future<T?> showIpoSheet<T>(BuildContext context, Widget Function(BuildContext) builder) {
  _sheets.value++;
  final l = context.orv.withModule('ipo');
  return showGlassSheet<T>(
    context,
    (c) => OrvTheme(
      look: l,
      child: Builder(builder: builder),
    ),
    color: l.c.surface,
  );
}

/// A sheet: a name, a line under it, the content, and its main button.
class IpoSheet extends StatelessWidget {
  const IpoSheet({super.key, required this.title, this.sub, required this.children, this.foot, this.gap = 12});
  final String title;
  final String? sub;
  final List<Widget> children;
  final Widget? foot;
  final double gap;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final max = MediaQuery.sizeOf(context).height * 0.9 - MediaQuery.viewInsetsOf(context).bottom;
    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: math.max(240, max)),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 10, bottom: 14),
            child: Center(
              child: Container(
                width: 36,
                height: 4,
                decoration: ShapeDecoration(color: l.c.lineStrong, shape: const StadiumBorder()),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 18),
            child: Semantics(
              header: true,
              child: Text(title, style: ipoText(l, 18, w: _bold, h: 1.3)),
            ),
          ),
          if (sub != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(18, 4, 18, 0),
              child: Text(sub!, style: ipoText(l, 13.5, c: l.c.text2)),
            ),
          Flexible(
            child: SingleChildScrollView(
              padding: EdgeInsets.fromLTRB(18, 14, 18, foot == null ? 22 : 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (final (n, w) in children.indexed) ...[if (n > 0) SizedBox(height: gap), w],
                ],
              ),
            ),
          ),
          if (foot != null) Padding(padding: const EdgeInsets.fromLTRB(18, 0, 18, 18), child: foot),
        ],
      ),
    );
  }
}

/// Pick one from a short list; null when closed.
Future<T?> chooseOne<T>(BuildContext context, String title, List<(T, String)> options, {T? now}) => showIpoSheet<T>(
  context,
  (context) => IpoSheet(
    title: title,
    children: [
      Rows([
        for (final (v, text) in options)
          Line(
            text,
            onTap: () => Navigator.of(context).pop(v),
            end: v == now ? Icon(LucideIcons.check, size: 18, color: context.orv.c.accentInk) : null,
          ),
      ], pad: 12),
    ],
  ),
);

/// A row that opens a choice: "Paid from  HDFC Bank ⌄".
class ChoiceField<T> extends StatelessWidget {
  const ChoiceField({
    super.key,
    required this.label,
    required this.value,
    required this.options,
    required this.onChanged,
  });
  final String label;
  final T? value;
  final List<(T, String)> options;
  final ValueChanged<T> onChanged;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final now = options.where((o) => o.$1 == value).firstOrNull?.$2 ?? 'Choose';
    return Semantics(
      container: true,
      button: true,
      label: '$label, $now',
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () async {
          final v = await chooseOne<T>(context, label, options, now: value);
          if (v != null) onChanged(v);
        },
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(label, style: ipoText(l, 13, c: l.c.text2)),
            const SizedBox(height: 6),
            Container(
              height: 44,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              decoration: ShapeDecoration(
                color: l.c.raised,
                shape: ipoShape(12, side: BorderSide(color: l.c.lineStrong)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(now, maxLines: 1, overflow: TextOverflow.ellipsis, style: ipoText(l, 15)),
                  ),
                  Icon(LucideIcons.chevronDown, size: 16, color: l.c.text2),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
