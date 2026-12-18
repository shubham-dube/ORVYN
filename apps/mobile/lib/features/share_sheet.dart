import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../capture/capture_actions.dart';
import '../capture/route.dart';
import '../capture/upload_queue.dart';
import '../core/api.dart';
import '../design/controls.dart';
import '../design/glass.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import '../drop/drop.dart';
import '../library/library.dart';
import 'capture_preview.dart';
import 'common.dart';
import 'sheets.dart';

/// Share to ORVYN (spec 0028 §F): one or many things from another app — words, links, photos, PDFs, any file. A
/// preview, where it goes (`Auto · Task · Payment · Library · Drop`, the router's pick first) and a note; saved where
/// it belongs (files offline wait in the upload queue). Nothing jumps to Drop.
class ShareSheet extends ConsumerStatefulWidget {
  const ShareSheet({super.key, required this.shared});
  final Shared shared;
  @override
  ConsumerState<ShareSheet> createState() => _ShareSheetState();
}

const shareTargets = ['auto', 'task', 'payment', 'library', 'drop'];

class _ShareSheetState extends ConsumerState<ShareSheet> {
  final _note = TextEditingController();
  String _target = 'auto';
  bool _busy = false;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  String get _text => (widget.shared.text ?? '').trim();

  /// The router's reading of the shared words (the note comes first when there is one).
  CaptureDraft? _draft() {
    final words = [_note.text.trim(), _text].where((x) => x.isNotEmpty).join(' ');
    if (words.isEmpty) return null;
    final ctx = ref.read(routeContextProvider)();
    final items = routeCapture(words, ctx);
    return items.isEmpty ? null : CaptureDraft(CaptureItem(words, items.first.candidates), ctx);
  }

  Future<void> _save() async {
    final toaster = Toaster.of(context);
    final nav = Navigator.of(context);
    final drop = ref.read(dropActionsProvider);
    final queue = ref.read(uploadQueueProvider);
    final caption = _note.text.trim();
    setState(() => _busy = true);
    var made = 0;
    var waiting = 0;
    final captured = <Captured>[];
    try {
      // words: made directly when the target (or the router) says what they are
      if (_text.isNotEmpty || (widget.shared.files.isEmpty && caption.isNotEmpty)) {
        final d = _draft();
        if (d != null) {
          final kind = switch (_target) {
            'task' => 'task',
            'payment' => d.can('payment') ? 'payment' : null,
            'library' => 'note',
            'drop' => null,
            _ => d.makes && widget.shared.files.isEmpty ? d.kind : null,
          };
          if (kind != null && (kind == 'task' ? d.can('task') : d.can(kind))) {
            d.kind = kind;
            final c = await ref.read(captureActionsProvider).create(d, source: 'share');
            if (c != null) {
              captured.add(c);
              made++;
            }
          } else if (widget.shared.files.isEmpty) {
            await drop.dropText(d.text, source: 'share');
            made++;
          }
        }
      }
      // files: each its own Drop item (read in Drop), or straight into Library
      final hint = switch (_target) {
        'task' => 'task',
        'payment' => 'expense',
        'library' => 'note',
        _ => null,
      };
      final fileCaption = [caption, if (widget.shared.files.length == 1) _text].where((x) => x.isNotEmpty).join(' ');
      for (final f in widget.shared.files) {
        final file = File(f.path);
        if (!await file.exists()) continue;
        final bytes = await file.readAsBytes();
        try {
          if (_target == 'library') {
            await ref.read(libraryActionsProvider).addFile(bytes, name: f.name, mime: f.mime);
            made++;
          } else {
            final id = await dropOrQueue(
              drop,
              queue,
              bytes,
              name: f.name,
              mime: f.mime,
              caption: fileCaption,
              hint: hint,
              source: 'share',
            );
            id == null ? waiting++ : made++;
          }
        } on ApiError catch (e) {
          if (e.code != 'offline') rethrow;
          // Library needs a connection: keep it for Drop to read later instead
          await queue.add(bytes, name: f.name, mime: f.mime, caption: fileCaption, hint: 'note', source: 'share');
          waiting++;
        }
        unawaited(file.delete().catchError((Object _) => file));
      }
    } catch (e) {
      toaster.show('That couldn’t be saved', body: messageFor(e), tone: ToastTone.danger);
      if (mounted) setState(() => _busy = false);
      return;
    }
    if (captured.isNotEmpty) ref.read(justCapturedProvider.notifier).add(captured);
    nav.pop();
    toaster.show(
      waiting > 0 && made == 0
          ? 'Saved, will read when online'
          : (made + waiting == 1 ? 'Saved to ORVYN' : 'Saved ${made + waiting} things'),
      body: captured.isNotEmpty
          ? captured.map((c) => c.label).join(' · ')
          : (waiting > 0 && made > 0 ? '$waiting wait for a connection' : null),
      tone: ToastTone.success,
      action: captured.isNotEmpty ? 'Undo' : null,
      onAction: captured.isNotEmpty ? () => unawaited(ref.read(captureActionsProvider).undo(captured)) : null,
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final files = widget.shared.files;
    final d = _text.isNotEmpty ? _draft() : null;
    final auto = files.isNotEmpty
        ? (files.length == 1 ? 'Read in Drop' : 'Each read in Drop')
        : (d != null && d.makes ? captureKindName(d.kind) : 'Drop');
    String name(String t) => switch (t) {
      'auto' => 'Auto',
      'task' => 'Task',
      'payment' => 'Payment',
      'library' => 'Library',
      _ => 'Drop',
    };
    return StickySheet(
      title: 'Share to ORVYN',
      footer: OrvButton(
        key: const Key('share-save'),
        label: 'Save',
        variant: ButtonVariant.primary,
        expand: true,
        loading: _busy,
        onPressed: _save,
      ),
      children: [
        if (_text.isNotEmpty)
          Glass(
            padding: const EdgeInsets.all(12),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                IconTile(
                  icon: d == null ? LucideIcons.text : captureIcon(d.kind),
                  colour: d == null ? null : captureTone(l, d.kind),
                  size: 32,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(_text, maxLines: 4, overflow: TextOverflow.ellipsis, style: OrvText.body(l)),
                ),
              ],
            ),
          ),
        if (files.isNotEmpty) ...[
          if (_text.isNotEmpty) const SizedBox(height: 8),
          SizedBox(
            height: 84,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              itemCount: files.length,
              separatorBuilder: (_, _) => const SizedBox(width: 8),
              itemBuilder: (_, i) => _FileThumb(file: files[i]),
            ),
          ),
        ],
        const SizedBox(height: 14),
        const SectionLabel('Goes to'),
        const SizedBox(height: 8),
        Wrap(
          spacing: 6,
          runSpacing: 6,
          children: [
            for (final t in shareTargets)
              if (t != 'payment' || ref.read(routeContextProvider)().has('money'))
                OrvChip(label: name(t), selected: _target == t, onTap: () => setState(() => _target = t)),
          ],
        ),
        const SizedBox(height: 6),
        Text(
          switch (_target) {
            'auto' => 'Auto: $auto',
            'task' => files.isEmpty ? 'A task (no day: your Inbox)' : 'Read as a task',
            'payment' => files.isEmpty ? 'A payment' : 'Read as a bill or receipt',
            'library' => files.isEmpty ? 'A note in Library' : 'Kept in Library',
            _ => 'Waits in Drop for a look',
          },
          style: OrvText.caption(l).copyWith(color: c.accentInk),
        ),
        const SizedBox(height: 12),
        OrvField(label: 'Add a note (optional)', controller: _note),
      ],
    );
  }
}

class _FileThumb extends StatelessWidget {
  const _FileThumb({required this.file});
  final SharedFile file;
  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final image = file.mime.startsWith('image/');
    return Container(
      width: 84,
      decoration: ShapeDecoration(
        color: l.c.surface,
        shape: smoothShape(OrvTokens.radiusMd, side: BorderSide(color: l.c.line)),
      ),
      clipBehavior: Clip.antiAlias,
      child: image
          ? Image.file(
              File(file.path),
              fit: BoxFit.cover,
              errorBuilder: (_, _, _) => Icon(LucideIcons.image, color: l.c.text3),
            )
          : Padding(
              padding: const EdgeInsets.all(8),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(
                    file.mime == 'application/pdf' ? LucideIcons.fileText : LucideIcons.paperclip,
                    size: 22,
                    color: l.c.text2,
                  ),
                  const SizedBox(height: 6),
                  Text(
                    file.name,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    textAlign: TextAlign.center,
                    style: OrvText.caption(l),
                  ),
                ],
              ),
            ),
    );
  }
}

/// Opens the Share to ORVYN sheet for what arrived (with a light tap so it is felt).
Future<void> openShareSheet(BuildContext context, Shared s) {
  unawaited(HapticFeedback.selectionClick());
  return showGlassSheet<void>(context, (_) => ShareSheet(shared: s));
}
