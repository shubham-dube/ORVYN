import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../design/controls.dart';
import '../design/theme.dart';
import '../drop/drop.dart' show speechProvider;
import '../pc/pc.dart';
import 'pc_deck.dart' show PcPicture;

const _words = {
  'idle': 'Ready',
  'thinking': 'Thinking…',
  'working': 'Working…',
  'paused': 'Paused',
  'allow': 'Needs your yes',
  'asking': 'Has a question',
  'done': 'Done',
  'failed': 'Not done',
  'stopped': 'Stopped',
};

/// Pilot from the phone (spec 0039): say or write a wish; the PC does it, and asks before what can't be undone.
class PcPilotView extends ConsumerStatefulWidget {
  const PcPilotView({super.key, required this.link});
  final PcLink link;
  @override
  ConsumerState<PcPilotView> createState() => _PcPilotViewState();
}

class _PcPilotViewState extends ConsumerState<PcPilotView> {
  final _text = TextEditingController();
  bool _listening = false;

  @override
  void dispose() {
    widget.link.live(false, quiet: true); // nothing streams unseen
    _text.dispose();
    super.dispose();
  }

  void _go() {
    final words = _text.text.trim();
    if (words.isEmpty || widget.link.status != PcStatus.open) return;
    if (widget.link.pilot?.status == 'asking') {
      widget.link.pilotAsk('say', {'text': words});
    } else {
      widget.link.pilotAsk('start', {'wish': words});
    }
    _text.clear();
  }

  /// Said and done: no second tap. What can't be undone still asks.
  Future<void> _speak() async {
    if (_listening) return;
    setState(() => _listening = true);
    String? words;
    try {
      words = await ref
          .read(speechProvider)
          .listen(
            onPartial: (w) {
              if (mounted) _text.text = w;
            },
          );
    } catch (_) {
      words = null;
    }
    if (!mounted) return;
    setState(() => _listening = false);
    if (words == null || words.trim().isEmpty) return widget.link.problem('Didn’t hear that.');
    _text.text = words;
    _go();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final link = widget.link;
    final v = link.pilot;
    if (v == null) return Center(child: Text('Asking the PC…', style: OrvText.muted(l)));
    final asking = v.status == 'asking';
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
      children: [
        if (!v.busy || asking) ...[
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(
                child: OrvField(
                  label: asking ? 'Your answer' : 'What should the PC do?',
                  hint: asking ? null : 'open notepad and write a list',
                  controller: _text,
                  onSubmitted: (_) => _go(),
                ),
              ),
              IconButton(
                onPressed: _listening ? null : _speak,
                tooltip: _listening ? 'Listening…' : 'Speak',
                icon: Icon(LucideIcons.mic, color: _listening ? l.c.danger : l.c.text),
              ),
            ],
          ),
          const SizedBox(height: 8),
          OrvButton(label: asking ? 'Answer' : 'Go', variant: ButtonVariant.primary, onPressed: _go),
          if (!v.hasKey)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                'No AI key on the PC yet: only simple things like “open notepad” work. Add one there: tray icon → Pilot.',
                style: OrvText.muted(l),
              ),
            ),
          const SizedBox(height: 16),
        ],
        Row(
          children: [
            OrvBadge(
              _words[v.status] ?? v.status,
              tone: switch (v.status) {
                'done' => l.c.success,
                'failed' || 'allow' => l.c.danger,
                _ => null,
              },
            ),
            const Spacer(),
            Text('\$${v.spent.toStringAsFixed(2)} of \$${v.cap.toStringAsFixed(2)} today', style: OrvText.muted(l)),
          ],
        ),
        if (v.wish.isNotEmpty) ...[const SizedBox(height: 8), Text(v.wish, style: OrvText.heading(l))],
        if (v.say.isNotEmpty) ...[
          const SizedBox(height: 8),
          Semantics(liveRegion: true, child: Text(v.say, style: OrvText.body(l))),
        ],
        if (v.busy) ...[
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              if (v.status == 'allow') ...[
                OrvButton(
                  label: 'Allow once',
                  medium: true,
                  variant: ButtonVariant.primary,
                  onPressed: () => link.pilotAsk('yes', {'n': v.steps.length}),
                ),
                OrvButton(label: 'Don’t', medium: true, onPressed: () => link.pilotAsk('no')),
              ],
              if (v.status == 'paused')
                OrvButton(
                  label: 'Continue',
                  medium: true,
                  variant: ButtonVariant.primary,
                  onPressed: () => link.pilotAsk('continue'),
                ),
              OrvButton(
                label: 'Stop',
                medium: true,
                icon: LucideIcons.square,
                variant: ButtonVariant.danger,
                onPressed: () => link.pilotAsk('stop'),
              ),
            ],
          ),
        ],
        if (v.skill && !v.busy) ...[
          const SizedBox(height: 8),
          Text('Done from memory, without AI.', style: OrvText.muted(l)),
          Align(
            alignment: Alignment.centerLeft,
            child: OrvButton(label: 'Not right: ask the AI', small: true, onPressed: () => link.pilotAsk('wrong')),
          ),
        ],
        const SizedBox(height: 12),
        for (final s in v.steps)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 3),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  s.ok == null ? LucideIcons.loader : (s.ok! ? LucideIcons.check : LucideIcons.x),
                  size: 15,
                  color: s.ok == null ? l.c.text : (s.ok! ? l.c.success : l.c.danger),
                  semanticLabel: s.ok == null ? 'Now' : (s.ok! ? 'Done' : 'Didn’t work'),
                ),
                const SizedBox(width: 8),
                Expanded(child: Text(s.text, style: OrvText.muted(l))),
              ],
            ),
          ),
        if (v.later.isNotEmpty) ...[
          const SizedBox(height: 12),
          Text('Later', style: OrvText.heading(l)),
          for (final x in v.later)
            Row(
              children: [
                Expanded(child: Text('${x.wish}\n${x.when}', style: OrvText.muted(l))),
                IconButton(
                  onPressed: () => link.pilotAsk('drop', {'id': x.id}),
                  tooltip: 'Remove: ${x.wish}',
                  icon: Icon(LucideIcons.x, size: 16, color: l.c.text),
                ),
              ],
            ),
        ],
        const SizedBox(height: 12),
        OrvButton(
          label: link.liveOn ? 'Stop watching' : 'Watch the screen',
          medium: true,
          icon: link.liveOn ? LucideIcons.square : LucideIcons.play,
          onPressed: () => link.live(!link.liveOn),
        ),
        if (link.liveOn && PcPicture.any(link)) ...[
          const SizedBox(height: 10),
          ClipRRect(
            borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
            child: Stack(
              children: [
                PcPicture(link: link),
                Positioned.fill(child: _Mark(link: link)),
              ],
            ),
          ),
        ],
      ],
    );
  }
}

/// Where Pilot is at work, over the picture; nothing when that is on a screen not shown.
class _Mark extends StatelessWidget {
  const _Mark({required this.link});
  final PcLink link;
  @override
  Widget build(BuildContext context) {
    final v = link.pilot;
    final at = v != null && v.busy ? v.steps.lastOrNull?.at : null;
    if (at == null || !at.overlaps(link.area)) return const SizedBox();
    final a = link.area;
    return IgnorePointer(
      child: LayoutBuilder(
        builder: (_, box) => Stack(
          children: [
            AnimatedPositioned(
              duration: MediaQuery.disableAnimationsOf(context) ? Duration.zero : const Duration(milliseconds: 150),
              left: (at.left - a.left) / a.width * box.maxWidth,
              top: (at.top - a.top) / a.height * box.maxHeight,
              width: at.width / a.width * box.maxWidth,
              height: at.height / a.height * box.maxHeight,
              child: DecoratedBox(
                key: const Key('pilot-mark'),
                decoration: BoxDecoration(
                  border: Border.all(color: context.orv.accent, width: 2),
                  borderRadius: BorderRadius.circular(4),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
