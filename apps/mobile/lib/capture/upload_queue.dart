import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:path_provider/path_provider.dart';

import '../core/api.dart';
import '../drop/drop.dart';

/// A photo, file or voice note waiting for a connection (spec 0028 §C "Offline"): the bytes are kept in the app's
/// own support folder (never a shared one) with a small index next to them; once online each becomes a Drop item and
/// its copy is deleted.
class PendingUpload {
  const PendingUpload({
    required this.id,
    required this.file,
    required this.name,
    required this.mime,
    this.caption = '',
    this.hint,
    this.source = 'orb',
    this.voice = false,
    required this.at,
  });
  final String id;

  /// the kept copy's path
  final String file;
  final String name;
  final String mime;
  final String caption;
  final String? hint;
  final String source;
  final bool voice;
  final DateTime at;

  Map<String, dynamic> toJson() => {
    'id': id,
    'file': file,
    'name': name,
    'mime': mime,
    'caption': caption,
    'hint': hint,
    'source': source,
    'voice': voice,
    'at': at.toIso8601String(),
  };
  static PendingUpload fromJson(Map<String, dynamic> j) => PendingUpload(
    id: j['id'] as String,
    file: j['file'] as String,
    name: j['name'] as String,
    mime: j['mime'] as String,
    caption: (j['caption'] as String?) ?? '',
    hint: j['hint'] as String?,
    source: (j['source'] as String?) ?? 'orb',
    voice: j['voice'] == true,
    at: DateTime.parse(j['at'] as String),
  );
}

class UploadQueue {
  UploadQueue(this._dir);

  /// where the copies and the index live (the app support folder; a temp folder in tests)
  final Future<Directory> Function() _dir;
  final _changes = StreamController<int>.broadcast();
  bool _flushing = false;

  /// how many wait, each time that changes
  Stream<int> get changes => _changes.stream;

  Future<File> _index() async => File('${(await _dir()).path}/index.json');

  Future<List<PendingUpload>> pending() async {
    final f = await _index();
    if (!await f.exists()) return [];
    try {
      return [
        for (final j in (jsonDecode(await f.readAsString()) as List).cast<Map<String, dynamic>>())
          PendingUpload.fromJson(j),
      ];
    } catch (_) {
      return [];
    }
  }

  Future<void> _save(List<PendingUpload> all) async {
    final f = await _index();
    await f.parent.create(recursive: true);
    await f.writeAsString(jsonEncode([for (final p in all) p.toJson()]), flush: true);
    _changes.add(all.length);
  }

  /// Keeps the bytes until they can be sent.
  Future<PendingUpload> add(
    Uint8List bytes, {
    required String name,
    required String mime,
    String caption = '',
    String? hint,
    String source = 'orb',
    bool voice = false,
  }) async {
    final dir = await _dir();
    await dir.create(recursive: true);
    final id = '${DateTime.now().microsecondsSinceEpoch}';
    final f = File('${dir.path}/$id.bin');
    await f.writeAsBytes(bytes, flush: true);
    final p = PendingUpload(
      id: id,
      file: f.path,
      name: name,
      mime: mime,
      caption: caption,
      hint: hint,
      source: source,
      voice: voice,
      at: DateTime.now(),
    );
    await _save([...await pending(), p]);
    return p;
  }

  /// Sends what waits, oldest first; stops at the first "offline". Returns the Drop item ids made.
  Future<List<String>> flush(DropActions drop) async {
    if (_flushing) return const [];
    _flushing = true;
    final made = <String>[];
    try {
      var all = await pending();
      for (final p in [...all]) {
        final f = File(p.file);
        if (!await f.exists()) {
          all = all.where((x) => x.id != p.id).toList();
          await _save(all);
          continue;
        }
        try {
          final bytes = await f.readAsBytes();
          made.add(
            p.voice
                ? await drop.dropVoice(bytes, name: p.name, mime: p.mime, words: p.caption, source: p.source)
                : await drop.dropFile(
                    bytes,
                    name: p.name,
                    mime: p.mime,
                    caption: p.caption,
                    source: p.source,
                    hint: p.hint,
                  ),
          );
        } on ApiError catch (e) {
          if (e.code == 'offline') break;
          // refused for good (too big, a type the server won't take): don't keep trying it
        }
        all = all.where((x) => x.id != p.id).toList();
        await _save(all);
        unawaited(f.delete().catchError((Object _) => f));
      }
    } finally {
      _flushing = false;
    }
    return made;
  }
}

final uploadQueueProvider = Provider<UploadQueue>(
  (_) => UploadQueue(() async => Directory('${(await getApplicationSupportDirectory()).path}/capture-queue')),
);

/// How many photos and files wait for a connection.
final pendingUploadsProvider = StreamProvider<int>((ref) async* {
  final q = ref.watch(uploadQueueProvider);
  yield (await q.pending()).length;
  yield* q.changes;
});

/// Drops a file, or keeps it for later when there is no connection. Returns the Drop item id, or null when queued.
Future<String?> dropOrQueue(
  DropActions drop,
  UploadQueue queue,
  Uint8List bytes, {
  required String name,
  required String mime,
  String caption = '',
  String? hint,
  String source = 'orb',
  bool voice = false,
}) async {
  try {
    return voice
        ? await drop.dropVoice(bytes, name: name, mime: mime, words: caption, source: source)
        : await drop.dropFile(bytes, name: name, mime: mime, caption: caption, source: source, hint: hint);
  } on ApiError catch (e) {
    if (e.code != 'offline') rethrow;
    await queue.add(bytes, name: name, mime: mime, caption: caption, hint: hint, source: source, voice: voice);
    return null;
  }
}
