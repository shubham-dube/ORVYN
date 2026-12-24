import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../design/theme.dart';
import '../money/accounts.dart' show institutionOf;
import '../money/money.dart';

/// The pieces every Money screen on the phone is built from (the Money redesign, spec 0034), the same as the web's
/// money-kit: a panel, a tile, a row, a pill, a figure, a key, a bar, a card face.

String money(int minor) => '${minor < 0 ? '−' : ''}${formatMoney(minor.abs())}';
String signed(int minor) => '${minor < 0 ? '−' : '+'}${formatMoney(minor.abs())}';

/// A rupee figure rounded up to the rupee, for plans and costs worked out from percentages.
String rupees(int minor) => money(((minor + 99) ~/ 100) * 100);

const _tab = [FontFeature.tabularFigures()];

/// The chart colours (web globals.css `--orv-chart-*`).
class MoneyInk {
  const MoneyInk._(this.dark);
  final bool dark;
  static MoneyInk of(OrvLook l) => MoneyInk._(l.dark);
  Color get cards => const Color(0xFFC9731A);
  Color get cards2 => const Color(0xFFE3A05E);
  Color get mine => dark ? const Color(0xFF2E9E72) : const Color(0xFF0B7950);
  Color get hand => dark ? const Color(0xFF7A72FF) : const Color(0xFF4F46E5);
  Color get bad => dark ? const Color(0xFFFF8A7E) : const Color(0xFFB42318);
  Color get past => dark ? const Color(0xFF4A4A55) : const Color(0xFFBDB7AA);
  Color get part1 => dark ? const Color(0xFF8C8A85) : const Color(0xFF6C6963);
  Color get part2 => dark ? const Color(0xFF4A4A55) : const Color(0xFFBDB7AA);
  Color get part3 => dark ? const Color(0xFF3A3A43) : const Color(0xFFCFCABF);
  Color get hatchA => dark ? const Color(0xFF3A3A43) : const Color(0xFFCFCABF);
  Color get hatchB => dark ? const Color(0xFF4A4A55) : const Color(0xFFBDB7AA);
}

/// Each bank's tile colour; anything else gets a quiet grey.
const _bank = <String, Color>{
  'hdfc': Color(0xFF123F8C),
  'icici': Color(0xFFA8501A),
  'sbi': Color(0xFF1C6FA8),
  'kotak': Color(0xFFB4231E),
  'axis': Color(0xFF8A1F4D),
  'federal': Color(0xFF1F5A96),
  'yes': Color(0xFF1B4F8C),
  'idfc': Color(0xFF8C1C1C),
  'au': Color(0xFF6B2F8F),
  'indusind': Color(0xFF7A2E2E),
};

/// The banks whose own mark ships in assets/banks (never fetched from anyone else: that would say which banks you
/// use). Keyed by the name ORVYN files a bank under (`institutionOf`).
const _logo = <String, String>{
  'HDFC': 'hdfc',
  'ICICI': 'icici',
  'SBI': 'sbi',
  'Axis': 'axis',
  'Kotak': 'kotak',
  'Amex': 'amex',
  'IDFC': 'idfc',
  'Yes Bank': 'yes',
  'IndusInd': 'indusind',
  'AU': 'au',
  'RBL': 'rbl',
  'Federal': 'federal',
  'Bank of Baroda': 'bob',
  'PNB': 'pnb',
  'Canara': 'canara',
  'Union Bank': 'union',
  'IDBI': 'idbi',
  'Bandhan': 'bandhan',
  'Indian Overseas Bank': 'iob',
  'Indian Bank': 'indian',
  'Standard Chartered': 'sc',
  'HSBC': 'hsbc',
  'Citi': 'citi',
  'DBS': 'dbs',
};

/// The bank's own mark for an institution ("hdfc", "State Bank of India"), as an asset path, or null.
String? bankLogo(String? institution) {
  if (institution == null || institution.isEmpty) return null;
  final name =
      institutionOf(institution) ?? _logo.keys.where((k) => k.toLowerCase() == institution.toLowerCase()).firstOrNull;
  final f = _logo[name];
  return f == null ? null : 'assets/banks/$f.png';
}

Color bankColour(String? institution, {String kind = 'bank'}) {
  if (kind == 'cash') return const Color(0xFF0B7950);
  final k = (institution ?? '').toLowerCase().replaceAll(RegExp(r'[^a-z]'), '');
  for (final e in _bank.entries) {
    if (k.startsWith(e.key)) return e.value;
  }
  return const Color(0xFF5F5E5A);
}

/// A card face's colour: the bank's deep shade; a second card on one limit graphite, a borrowed one plum.
const _face = <String, Color>{
  'icici': Color(0xFF7A2E12),
  'hdfc': Color(0xFF123F8C),
  'sbi': Color(0xFF0D6470),
  'kotak': Color(0xFF8C1C17),
  'axis': Color(0xFF8A1F4D),
};
Color faceColour(String? institution, int i, {bool borrowed = false}) {
  if (borrowed) return const Color(0xFF8A1F4D);
  if (i > 0) return const Color(0xFF2B2B30);
  final k = (institution ?? '').toLowerCase().replaceAll(RegExp(r'[^a-z]'), '');
  for (final e in _face.entries) {
    if (k.startsWith(e.key)) return e.value;
  }
  return const Color(0xFF3A3A43);
}

/// The letter on an account's tile: Cash gets ₹, anything else its first letter.
String initialOf(String name, [String? institution]) {
  if (name.toLowerCase() == 'cash') return '₹';
  final s = (institution?.isNotEmpty ?? false) ? institution! : name;
  return s.trim().isEmpty ? '?' : s.trim()[0].toUpperCase();
}

String accountLabel(AccountItem a) =>
    a.last4 != null && a.last4!.isNotEmpty && !a.name.contains(a.last4!) ? '${a.name} ··${a.last4}' : a.name;

/// A white panel: a title with a total or an action on the right, a line under it, and its rows.
class Panel extends StatelessWidget {
  const Panel({
    super.key,
    this.title,
    this.sub,
    this.total,
    this.aside,
    this.padding = const EdgeInsets.fromLTRB(14, 12, 14, 10),
    this.label,
    this.border,
    required this.child,
  });
  final String? title;
  final String? sub;
  final String? total;
  final Widget? aside;
  final EdgeInsets padding;
  final String? label;
  final Color? border;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final head = title == null && aside == null && total == null
        ? null
        : Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (title != null)
                        Semantics(
                          header: true,
                          child: Text(
                            title!,
                            style: OrvText.body(l).copyWith(fontSize: 15, fontWeight: FontWeight.w600, height: 1.6),
                          ),
                        ),
                      if (sub != null) ...[const SizedBox(height: 2), Text(sub!, style: OrvText.small(l))],
                    ],
                  ),
                ),
                if (total != null)
                  Text(
                    total!,
                    style: OrvText.body(l).copyWith(fontSize: 14.5, fontWeight: FontWeight.w600, fontFeatures: _tab),
                  ),
                ?aside,
              ],
            ),
          );
    return Semantics(
      container: true,
      label: label ?? title,
      explicitChildNodes: true,
      child: Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: padding,
        decoration: BoxDecoration(
          color: l.c.surface,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: border ?? l.c.line, width: border == null ? 1 : 1.5),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [?head, child],
        ),
      ),
    );
  }
}

/// A 34 px square tile: a bank's colour with a letter, or a soft tint with an icon.
class Tile extends StatelessWidget {
  const Tile({super.key, this.colour, this.letter, this.icon, this.soft, this.size = 32, this.bank});
  final Color? colour;

  /// the account's bank: its own mark on white when ORVYN has it, else the coloured letter
  final String? bank;
  final String? letter;
  final IconData? icon;

  /// 'neutral', 'accent', 'warning', 'success': a tinted tile
  final String? soft;
  final double size;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final logo = soft == null && icon == null ? bankLogo(bank) : null;
    if (logo != null) {
      return Container(
        width: size,
        height: size,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(size * 0.3),
          border: Border.all(color: l.c.line),
        ),
        child: Image.asset(logo, width: size * 0.66, height: size * 0.66, fit: BoxFit.contain),
      );
    }
    final (bg, fg) = switch (soft) {
      'accent' => (l.c.accentSoft, l.c.accentInk),
      'warning' => (l.c.warningSoft, l.c.warning),
      'success' => (l.c.successSoft, l.c.success),
      'danger' => (l.c.dangerSoft, l.c.danger),
      'neutral' => (l.c.sunken, l.c.text2),
      _ => (colour ?? const Color(0xFF5F5E5A), Colors.white),
    };
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(size * 0.3)),
      child: icon != null
          ? Icon(icon, size: size * 0.5, color: fg)
          : Text(
              letter ?? '',
              style: TextStyle(color: fg, fontWeight: FontWeight.w700, fontSize: size * 0.44),
            ),
    );
  }
}

/// A list row: tile, a title over a line, the value on the right with a line under it. Rows are separated by a rule.
class MRow extends StatelessWidget {
  const MRow({
    super.key,
    this.tile,
    required this.title,
    this.sub,
    this.subColour,
    this.value,
    this.valueColour,
    this.valueSub,
    this.valueSubColour,
    this.first = false,
    this.onTap,
    this.semantics,
    this.trailing,
    this.titleWeight = FontWeight.w500,
  });
  final Widget? tile;
  final String title;
  final String? sub;
  final Color? subColour;
  final String? value;
  final Color? valueColour;
  final String? valueSub;
  final Color? valueSubColour;
  final bool first;
  final VoidCallback? onTap;
  final String? semantics;
  final Widget? trailing;
  final FontWeight titleWeight;

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final row = Container(
      constraints: const BoxConstraints(minHeight: 44),
      padding: const EdgeInsets.symmetric(vertical: 6),
      decoration: BoxDecoration(
        border: first ? null : Border(top: BorderSide(color: l.c.line)),
      ),
      child: Row(
        children: [
          if (tile != null) ...[tile!, const SizedBox(width: 10)],
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: OrvText.body(l).copyWith(fontSize: 14.5, fontWeight: titleWeight, height: 1.3),
                ),
                if (sub != null)
                  Text(
                    sub!,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: OrvText.small(l).copyWith(fontSize: 12.5, color: subColour, height: 1.3),
                  ),
              ],
            ),
          ),
          if (value != null) ...[
            const SizedBox(width: 10),
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(
                  value!,
                  style: OrvText.body(l)
                      .copyWith(fontSize: 14.5, fontWeight: FontWeight.w600, color: valueColour, fontFeatures: _tab),
                ),
                if (valueSub != null)
                  Text(
                    valueSub!,
                    style: OrvText.small(l).copyWith(fontSize: 12, color: valueSubColour, fontFeatures: _tab),
                  ),
              ],
            ),
          ],
          ?trailing,
        ],
      ),
    );
    if (onTap == null) return Semantics(label: semantics, child: row);
    return Semantics(
      button: true,
      label: semantics,
      child: Press(onTap: onTap!, child: row),
    );
  }
}

/// A light give when pressed, and a tick of the haptics: every tap answers at once.
class Press extends StatefulWidget {
  const Press({super.key, required this.onTap, required this.child, this.radius = 12});
  final VoidCallback onTap;
  final Widget child;
  final double radius;
  @override
  State<Press> createState() => _PressState();
}

class _PressState extends State<Press> {
  bool _down = false;
  @override
  Widget build(BuildContext context) => GestureDetector(
    behavior: HitTestBehavior.opaque,
    onTapDown: (_) => setState(() => _down = true),
    onTapCancel: () => setState(() => _down = false),
    onTapUp: (_) => setState(() => _down = false),
    onTap: () {
      HapticFeedback.selectionClick();
      widget.onTap();
    },
    child: AnimatedScale(
      scale: _down ? 0.98 : 1,
      duration: const Duration(milliseconds: 90),
      child: AnimatedOpacity(
        opacity: _down ? 0.75 : 1,
        duration: const Duration(milliseconds: 90),
        child: widget.child,
      ),
    ),
  );
}

/// A rounded pill: neutral, success, warning, danger or accent.
class MPill extends StatelessWidget {
  const MPill(this.text, {super.key, this.tone = 'neutral', this.icon});
  final String text;
  final String tone;
  final IconData? icon;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final (bg, fg) = switch (tone) {
      'success' => (l.c.successSoft, l.c.success),
      'warning' => (l.c.warningSoft, l.c.warning),
      'danger' => (l.c.dangerSoft, l.c.danger),
      'accent' => (l.c.accentSoft, l.c.accentInk),
      _ => (l.c.sunken, l.c.text2),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(999)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[Icon(icon, size: 13, color: fg), const SizedBox(width: 4)],
          Text(
            text,
            style: OrvText.small(l).copyWith(color: fg, fontWeight: FontWeight.w500, fontFeatures: _tab),
          ),
        ],
      ),
    );
  }
}

/// A label over a figure, with a quiet line under it.
class Figure extends StatelessWidget {
  const Figure({super.key, required this.label, required this.value, this.sub, this.colour, this.size = 17});
  final String label;
  final String value;
  final String? sub;
  final Color? colour;
  final double size;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(label, style: OrvText.small(l).copyWith(fontSize: 12.5)),
        const SizedBox(height: 1),
        Text(
          value,
          style: OrvText.body(l).copyWith(
            fontSize: size,
            fontWeight: FontWeight.w600,
            letterSpacing: -0.3,
            color: colour,
            fontFeatures: _tab,
          ),
        ),
        if (sub != null) Text(sub!, style: OrvText.small(l).copyWith(fontSize: 12.5)),
      ],
    );
  }
}

/// A dot, a word and a figure: what a colour in a bar stands for.
class KeyDot extends StatelessWidget {
  const KeyDot({super.key, required this.colour, required this.label, this.value, this.hatched = false});
  final Color colour;
  final String label;
  final String? value;
  final bool hatched;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 9,
          height: 9,
          decoration: BoxDecoration(color: colour, borderRadius: BorderRadius.circular(2.5)),
        ),
        const SizedBox(width: 6),
        Text(label, style: OrvText.small(l).copyWith(fontSize: 12.5)),
        if (value != null) ...[
          const SizedBox(width: 6),
          Text(
            value!,
            style: OrvText.body(l).copyWith(fontSize: 12.5, fontWeight: FontWeight.w600, fontFeatures: _tab),
          ),
        ],
      ],
    );
  }
}

/// A thin track with its fill: budgets, limits, Why it changed.
class Track extends StatelessWidget {
  const Track({super.key, required this.parts, this.height = 8, this.from = 0, this.radius});

  /// (share 0..1, colour), drawn left to right with a 2 px gap
  final List<(double, Color)> parts;
  final double height;

  /// where the first part starts (0..1), for bars that float
  final double from;

  /// the corners; round ends when not given
  final double? radius;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return ClipRRect(
      borderRadius: BorderRadius.circular(radius ?? height),
      child: Container(
        height: height,
        color: l.c.sunken,
        child: LayoutBuilder(
          builder: (context, box) {
            final w = box.maxWidth;
            return Stack(
              children: [
                Positioned(
                  left: from.clamp(0, 1) * w,
                  top: 0,
                  bottom: 0,
                  child: Row(
                    children: [
                      for (final (i, (share, c)) in parts.indexed) ...[
                        if (i > 0) Container(width: 2, color: l.c.surface),
                        AnimatedContainer(
                          duration: const Duration(milliseconds: 400),
                          curve: Curves.easeOutCubic,
                          width: (share.clamp(0, 1) * w - (i > 0 ? 2 : 0)).clamp(0, w).toDouble(),
                          decoration: BoxDecoration(
                            color: c,
                            borderRadius: BorderRadius.circular(radius ?? height / 2),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

/// Diagonal stripes: stable debt, kept on purpose.
class Hatch extends StatelessWidget {
  const Hatch({super.key, required this.width, required this.height});
  final double width;
  final double height;
  @override
  Widget build(BuildContext context) {
    final ink = MoneyInk.of(context.orv);
    return CustomPaint(size: Size(width, height), painter: _HatchPainter(ink.hatchA, ink.hatchB));
  }
}

class _HatchPainter extends CustomPainter {
  _HatchPainter(this.a, this.b);
  final Color a;
  final Color b;
  @override
  void paint(Canvas canvas, Size size) {
    final r = RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(8));
    canvas.save();
    canvas.clipRRect(r);
    canvas.drawRect(Offset.zero & size, Paint()..color = a);
    final p = Paint()
      ..color = b
      ..strokeWidth = 3;
    for (double x = -size.height; x < size.width + size.height; x += 9) {
      canvas.drawLine(Offset(x, size.height), Offset(x + size.height, 0), p);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_HatchPainter old) => old.a != a || old.b != b;
}

/// A card as it looks in the hand: its colour, a chip, the last digits and the network.
class CardFace extends StatelessWidget {
  const CardFace({
    super.key,
    required this.colour,
    this.name,
    this.sub,
    this.last4,
    this.network,
    this.width = 160,
    this.corner,
    this.chip = true,
    this.bank,
  });
  final Color colour;

  /// the card's bank: its mark sits on a small white chip by the name
  final String? bank;
  final String? name;
  final String? sub;
  final String? last4;
  final String? network;
  final double width;
  final Widget? corner;
  final bool chip;

  @override
  Widget build(BuildContext context) {
    final h = width / 1.46;
    final net = switch ((network ?? 'visa').toLowerCase()) {
      'mastercard' => 'MC',
      'rupay' => 'RuPay',
      'amex' => 'AMEX',
      _ => 'VISA',
    };
    const white = TextStyle(color: Colors.white, fontWeight: FontWeight.w600);
    return Container(
      width: width,
      height: h,
      padding: EdgeInsets.fromLTRB(width * 0.11, width * 0.09, width * 0.11, width * 0.08),
      decoration: BoxDecoration(
        color: colour,
        borderRadius: BorderRadius.circular(width * 0.09),
        boxShadow: [BoxShadow(color: colour.withValues(alpha: 0.25), blurRadius: 14, offset: const Offset(0, 6))],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (bankLogo(bank) case final logo?) ...[
                Container(
                  width: width * 0.13,
                  height: width * 0.13,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(width * 0.035)),
                  child: Image.asset(logo, width: width * 0.09, height: width * 0.09, fit: BoxFit.contain),
                ),
                SizedBox(width: width * 0.04),
              ],
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (name != null)
                      Text(
                        name!,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: white.copyWith(fontSize: width * 0.085),
                      ),
                    if (sub != null)
                      Text(
                        sub!,
                        style: white.copyWith(fontSize: width * 0.06, fontWeight: FontWeight.w400),
                      ),
                  ],
                ),
              ),
              corner ?? Icon(LucideIcons.nfc, color: Colors.white, size: width * 0.1),
            ],
          ),
          if (chip) ...[
            SizedBox(height: width * 0.03),
            Container(
              width: width * 0.2,
              height: width * 0.15,
              decoration: BoxDecoration(color: const Color(0xFFE5C780), borderRadius: BorderRadius.circular(4)),
            ),
          ],
          const Spacer(),
          Row(
            children: [
              if (last4 != null)
                Text(
                  '•• $last4',
                  style: white.copyWith(fontSize: width * 0.08, fontWeight: FontWeight.w500, letterSpacing: 1),
                ),
              const Spacer(),
              Text(
                net,
                style: white.copyWith(fontSize: width * 0.08, fontWeight: FontWeight.w800),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Buttons as the boards draw them: filled, outlined, soft.
class MButton extends StatelessWidget {
  const MButton(
    this.text, {
    super.key,
    required this.onTap,
    this.tone = 'outline',
    this.icon,
    this.height = 44,
    this.busy = false,
  });
  final String text;
  final VoidCallback? onTap;

  /// 'primary', 'outline', 'soft'
  final String tone;
  final IconData? icon;
  final double height;
  final bool busy;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final (bg, fg, line) = switch (tone) {
      'primary' => (l.c.accentFill, l.c.onAccent, Colors.transparent),
      'soft' => (l.c.accentSoft, l.c.accentInk, Colors.transparent),
      _ => (l.c.surface, l.c.text, l.c.lineStrong),
    };
    final off = onTap == null || busy;
    return Semantics(
      button: true,
      enabled: !off,
      label: text,
      excludeSemantics: true,
      child: Opacity(
        opacity: off ? 0.55 : 1,
        child: Press(
          onTap: off ? () {} : onTap!,
          child: Container(
            height: height,
            padding: EdgeInsets.symmetric(horizontal: height < 40 ? 12 : 16),
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: bg,
              borderRadius: BorderRadius.circular(height * 0.28),
              border: Border.all(color: line),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (busy)
                  SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: fg))
                else if (icon != null)
                  Icon(icon, size: 17, color: fg),
                if (icon != null || busy) const SizedBox(width: 8),
                Flexible(
                  child: Text(
                    text,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: OrvText.body(l)
                        .copyWith(color: fg, fontWeight: FontWeight.w500, fontSize: height < 40 ? 13.5 : 14.5),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// A boxed field, as the boards draw them: a soft fill, a line, the accent when focused.
InputDecoration mField(OrvLook l, {String? hint, String? prefix, String? error}) {
  OutlineInputBorder line(Color c, [double w = 1]) => OutlineInputBorder(
    borderRadius: BorderRadius.circular(12),
    borderSide: BorderSide(color: c, width: w),
  );
  return InputDecoration(
    hintText: hint,
    prefixText: prefix,
    errorText: error,
    filled: true,
    fillColor: l.c.sunken.withValues(alpha: 0.45),
    contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
    border: line(l.c.lineStrong),
    enabledBorder: line(l.c.lineStrong),
    focusedBorder: line(l.c.accentFill, 1.6),
    errorBorder: line(l.c.danger),
    focusedErrorBorder: line(l.c.danger, 1.6),
  );
}

/// The label over a boxed field (15 px, second ink), as the boards draw it.
Widget mLabel(OrvLook l, String text) => Padding(
  padding: const EdgeInsets.only(bottom: 6, top: 10),
  child: Text(text, style: OrvText.small(l).copyWith(fontSize: 13.5)),
);

/// A segmented choice (boards PLink, PApprove): a sunken track, the chosen part a raised white pill.
class MSegment<T> extends StatelessWidget {
  const MSegment({super.key, required this.value, required this.options, required this.onChanged});
  final T value;
  final List<(T, String)> options;
  final ValueChanged<T> onChanged;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    return Container(
      height: 44,
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(color: l.c.sunken, borderRadius: BorderRadius.circular(12)),
      child: Row(
        children: [
          for (final (v, text) in options)
            Expanded(
              child: Semantics(
                button: true,
                selected: v == value,
                label: text,
                excludeSemantics: true,
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () {
                    if (v == value) return;
                    HapticFeedback.selectionClick();
                    onChanged(v);
                  },
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 160),
                    curve: Curves.easeOut,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: v == value ? l.c.surface : Colors.transparent,
                      borderRadius: BorderRadius.circular(9),
                      boxShadow: v == value
                          ? const [BoxShadow(color: Color(0x1417171A), blurRadius: 6, offset: Offset(0, 1))]
                          : null,
                    ),
                    child: Text(
                      text,
                      style: OrvText.body(l).copyWith(
                        fontSize: 14,
                        fontWeight: v == value ? FontWeight.w600 : FontWeight.w500,
                        color: v == value ? l.c.text : l.c.text2,
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// A dashed rounded box (board PAddCard's photo tiles, PImport's pick area).
class Dashed extends StatelessWidget {
  const Dashed({super.key, required this.child, this.radius = 14});
  final Widget child;
  final double radius;
  @override
  Widget build(BuildContext context) =>
      CustomPaint(painter: _DashPainter(context.orv.c.lineStrong, radius), child: child);
}

class _DashPainter extends CustomPainter {
  _DashPainter(this.colour, this.radius);
  final Color colour;
  final double radius;
  @override
  void paint(Canvas canvas, Size size) {
    final path = Path()..addRRect(RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(radius)));
    final paint = Paint()
      ..color = colour
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.3;
    for (final m in path.computeMetrics()) {
      for (var d = 0.0; d < m.length; d += 9) {
        canvas.drawPath(m.extractPath(d, math.min(d + 5, m.length)), paint);
      }
    }
  }

  @override
  bool shouldRepaint(_DashPainter old) => old.colour != colour || old.radius != radius;
}
