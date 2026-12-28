import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';
import 'dart:ui' show Rect;

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/state.dart';
import '../chat/chat_crypto.dart' show b64, unb64;
import '../core/session_store.dart';
import 'pc_crypto.dart';
import 'pc_video.dart';

/// The PCs this phone is paired with. Kept in Android's encrypted storage; gone when signing out. The PIN is never kept.
const pcPairingsKey = 'orvyn.pcs';

class PcPairings {
  PcPairings(this._store);
  final SessionStore _store;

  Future<List<PcPairing>> list() async {
    final raw = await _store.read(pcPairingsKey);
    if (raw == null) return [];
    return [for (final p in jsonDecode(raw) as List) PcPairing.fromJson(p as Map<String, dynamic>)];
  }

  Future<void> add(PcPairing p) async {
    final rest = (await list()).where((x) => x.id != p.id);
    await _store.write(pcPairingsKey, jsonEncode([...rest, p]));
  }

  Future<void> remove(String id) async {
    final rest = (await list()).where((x) => x.id != id).toList();
    await _store.write(pcPairingsKey, rest.isEmpty ? null : jsonEncode(rest));
  }
}

/// How the PC's screen comes as video; a test puts its own here.
final pcFilmProvider = Provider<PcFilmMaker?>(
  (_) =>
      ({required offer, required shown, required gone}) => PcVideo(offer: offer, shown: shown, gone: gone),
);

final pcPairingsProvider = Provider((ref) => PcPairings(ref.watch(storeProvider)));

class PcTerm {
  PcTerm(this.id, this.name, this.exit, {this.watch = false});
  factory PcTerm.fromJson(Map<String, dynamic> j) =>
      PcTerm(j['id'] as String, j['name'] as String, (j['exit'] as num?)?.toInt(), watch: j['watch'] == true);
  final String id;
  final String name;
  final int? exit;

  /// tells me when what runs in it ends
  final bool watch;
}

class PcEntry {
  PcEntry.fromJson(Map<String, dynamic> j)
    : name = j['name'] as String,
      path = j['path'] as String,
      dir = j['dir'] as bool,
      size = (j['size'] as num).toInt(),
      modified = (j['modified'] as num?)?.toInt();
  final String name;
  final String path;
  final bool dir;
  final int size;

  /// unix ms
  final int? modified;
}

/// Pilot on the PC (spec 0039): what it was asked, what it does, and what it waits for.
class PcPilot {
  PcPilot.fromJson(Map<String, dynamic> j)
    : status = j['status'] as String,
      wish = j['wish'] as String? ?? '',
      say = j['say'] as String? ?? '',
      spent = (j['spent'] as num? ?? 0).toDouble(),
      cap = (j['cap'] as num? ?? 0).toDouble(),
      skill = j['skill'] == true,
      hasKey = (j['keys'] as List? ?? const []).isNotEmpty,
      later = [
        for (final l in (j['later'] as List? ?? const []).cast<Map<String, dynamic>>())
          (id: l['id'] as String, wish: l['wish'] as String, when: l['when'] as String),
      ],
      steps = [
        for (final s in (j['steps'] as List? ?? const []).cast<Map<String, dynamic>>())
          (text: s['text'] as String, ok: s['ok'] as bool?, at: pcArea(s['at'])),
      ];

  /// idle, thinking, working, paused, allow, asking, done, failed, stopped
  final String status;
  final String wish;
  final String say;
  final double spent;
  final double cap;
  final bool hasKey;

  /// done from memory, without an AI
  final bool skill;

  /// what waits for its time; `when` in words
  final List<({String id, String wish, String when})> later;

  /// `at`: where it is at work, of all screens together, 0..1
  final List<({String text, bool? ok, Rect? at})> steps;
  bool get busy => const {'thinking', 'working', 'paused', 'allow', 'asking'}.contains(status);
}

/// x, y, width, height, 0..1
Rect? pcArea(Object? j) {
  if (j is! List || j.length != 4) return null;
  final [x, y, w, h] = [for (final n in j) (n as num).toDouble()];
  return Rect.fromLTWH(x, y, w, h);
}

enum PcStatus { finding, offline, off, locked, pin, open, idle, removed, ended }

/// A terminal session with my PC (spec 0021 step 3), like apps/web/lib/pc.ts. Shells live on the PC: when the network
/// drops, this finds the PC again and goes on where it was.
class PcLink extends ChangeNotifier {
  PcLink(
    this.pair, {
    required this.send,
    required Stream<Map<String, dynamic>> messages,
    required this.deviceName,
    required this.output,
    required this.opened,
    required this.problem,
    this.did,
    this.clip,
    this.file,
    this.filmed,
  }) {
    _sub = messages.listen(_heard);
  }

  final PcPairing pair;

  /// False when there is no connection now.
  final bool Function(Map<String, dynamic> frame) send;
  final String deviceName;
  final void Function(String id, String text, bool reset) output;
  final void Function(String id) opened;
  final void Function(String text) problem;

  /// The remote deck (spec 0021 #11).
  final void Function(String what)? did;
  final void Function(String text)? clip;
  final void Function(String name, Uint8List bytes)? file;
  ({int volume, bool muted})? sound;
  ({String path, String? parent, List<PcEntry> list, bool cut})? files;

  /// Of the file or picture on its way, 0..1.
  double? progress;
  ({int id, String name, int size})? _coming;

  /// The screen as it changes, its latest picture (spec 0021 #11).
  Uint8List? screen;
  bool liveOn = false;
  bool _sharp = true;

  /// Makes the video; none in tests and where there is none.
  final PcFilmMaker? filmed;

  /// This PC can send its screen as video; not tried again in this session once it failed.
  bool _canFilm = false;
  PcFilm? _film;

  /// The live screen as video, when there is a straight way to the PC; it wins over [screen].
  PcFilm? video;

  /// The part of all its screens that is shown.
  Rect get area => video == null ? _all : _area;
  static const _all = Rect.fromLTWH(0, 0, 1, 1);
  Rect _area = _all;

  /// Desktop, Downloads… and the drives.
  List<PcEntry> places = [];

  /// Of a file going to the PC, 0..1.
  double? sending;
  ({Uint8List bytes, Completer<String?> done})? _outgoing;
  static const _putPart = 24 * 1024;
  BytesBuilder _parts = BytesBuilder();
  int _part = 0;

  static const findTime = Duration(seconds: 6);
  static const pingTime = Duration(seconds: 20);
  static const quietTime = Duration(seconds: 8);
  static const _paste = 8000;

  PcStatus status = PcStatus.finding;
  List<({String id, String name})> shells = [];
  List<PcTerm> terms = [];

  /// This PC has Pilot; an older ORVYN there would end the session if asked.
  bool hasPilot = false;
  PcPilot? pilot;

  /// Tries left after a wrong PIN.
  int? left;

  late final StreamSubscription<Map<String, dynamic>> _sub;
  String _s = '';
  String _to = '';
  PcChannel? _chan;
  String? _pin;
  final _ends = <String, int>{};
  final _sizes = <String, (int, int)>{};
  final _timers = <Timer>[];
  int _again = 0;
  bool _stopped = false;

  void connect() {
    if (_stopped) return;
    _clear();
    _chan = null;
    _to = '';
    _unfilm();
    _coming = null;
    progress = null;
    _outgoing?.done.complete(null);
    _outgoing = null;
    sending = null;
    _s = pcNonce();
    _set(PcStatus.finding);
    send({'type': 'pc', 's': _s, 'd': 'o.${pair.id}'});
    _later(findTime, () {
      if (status == PcStatus.finding) _set(PcStatus.offline);
    });
  }

  @override
  void dispose() {
    _ask({'t': 'bye'});
    _unfilm();
    _stopped = true;
    _pin = null;
    _clear();
    unawaited(_sub.cancel());
    super.dispose();
  }

  void enterPin(String pin) {
    _pin = pin;
    _ask({'t': 'auth', 'pin': pin, 'name': deviceName});
  }

  void open(String? shell, int cols, int rows) => _ask({'t': 'new', 'shell': shell, 'cols': cols, 'rows': rows});

  void attach(String id, int cols, int rows) {
    _sizes[id] = (cols, rows);
    _ask({'t': 'attach', 'id': id, 'cols': cols, 'rows': rows, 'from': _ends[id] ?? 0});
  }

  void resize(String id, int cols, int rows) {
    _sizes[id] = (cols, rows);
    if (status == PcStatus.open) _ask({'t': 'size', 'id': id, 'cols': cols, 'rows': rows});
  }

  /// False when it did not go out: nothing typed is sent later by surprise.
  bool type(String id, String text) {
    if (status != PcStatus.open) return false;
    for (var i = 0; i < text.length;) {
      var end = min(i + _paste, text.length);
      // not between the halves of one character
      if (end < text.length && (text.codeUnitAt(end - 1) & 0xFC00) == 0xD800) end--;
      _ask({'t': 'in', 'id': id, 'd': text.substring(i, end)});
      i = end;
    }
    return true;
  }

  /// Sharp sends more; fast is for a slow connection.
  /// [quiet] while a screen is going away: nothing may redraw then.
  void live(bool on, {bool? sharp, bool quiet = false}) {
    if (!on && !liveOn) return;
    liveOn = on;
    _sharp = sharp ?? _sharp;
    final was = _film != null;
    _unfilm();
    if (status == PcStatus.open) {
      if (was && !on) _ask({'t': 'video'});
      // pictures at once; the PC stops them when the video is there
      _ask({'t': 'live', 'on': on, 'width': _sharp ? 1600 : 960, 'quality': _sharp ? 65 : 45});
      if (on && _canFilm) _roll();
    }
    if (!_stopped && !quiet) notifyListeners();
  }

  /// A mouse or a key on the PC; x and y are 0..1 of all its screens together.
  void input(Map<String, dynamic> i) {
    if (status != PcStatus.open) return;
    if (!(_film?.send(i) ?? false)) _ask({'t': 'input', ...i});
  }

  void _roll() {
    late final PcFilm film;
    film = filmed!(
      offer: (sdp) {
        if (identical(film, _film)) _ask({'t': 'video', 'sdp': sdp, 'width': _sharp ? 1920 : 1280});
      },
      shown: () {
        if (!identical(film, _film)) return;
        video = film;
        notifyListeners();
      },
      gone: () {
        if (identical(film, _film)) _unfilmed();
      },
    );
    _film = film;
  }

  void _unfilm() {
    _film?.close();
    _film = video = null;
    _area = _all;
  }

  /// No way through, or it broke: pictures from here on.
  void _unfilmed() {
    _canFilm = false;
    if (liveOn) live(true);
  }

  /// A file into the PC's Downloads; its path there, or null.
  Future<String?> put(String name, Uint8List bytes) {
    if (status != PcStatus.open || _outgoing != null) return Future.value(null);
    final done = Completer<String?>();
    _outgoing = (bytes: bytes, done: done);
    sending = 0;
    notifyListeners();
    _ask({'t': 'put', 'name': name, 'size': bytes.length});
    return done.future;
  }

  void deck(Map<String, dynamic> m) => status == PcStatus.open ? _ask(m) : problem('Not connected');

  /// view, start (wish), stop, continue, yes (n: how many steps were shown with the question), no, say (text).
  void pilotAsk(String what, [Map<String, dynamic> more = const {}]) {
    if (status != PcStatus.open) return problem('Not connected');
    if (hasPilot) _ask({'t': 'pilot', 'do': what, ...more});
  }

  void watch(String id, bool on) => _ask({'t': 'watch', 'id': id, 'on': on});

  void close(String id) {
    _ends.remove(id);
    _sizes.remove(id);
    _ask({'t': 'close', 'id': id});
  }

  // ------------------------------------------------------------------ inside
  void _set(PcStatus s) {
    status = s;
    if (!_stopped) notifyListeners();
  }

  void _later(Duration d, void Function() f) => _timers.add(Timer(d, f));
  void _clear() {
    for (final t in _timers) {
      t.cancel();
    }
    _timers.clear();
  }

  void _ask(Map<String, dynamic> m) {
    final chan = _chan;
    if (chan == null) return;
    final (s, to) = (_s, _to);
    unawaited(
      chan.seal(jsonEncode(m), (d) {
        if (!identical(chan, _chan) && m['t'] != 'bye') return;
        if (!send({'type': 'pc', 'to': to, 's': s, 'd': d}) && identical(chan, _chan)) _chan = null;
      }),
    );
  }

  void _heard(Map<String, dynamic> m) {
    if (_stopped) return;
    if (m['type'] == 'hello') {
      if (const {PcStatus.finding, PcStatus.offline, PcStatus.open, PcStatus.pin}.contains(status)) connect();
      return;
    }
    if (m['type'] != 'pc' || m['s'] != _s || _s.isEmpty) return;
    final from = m['from'] as String;
    final d = m['d'] as String;
    if (_chan == null && _to.isEmpty && d.startsWith('r.')) {
      _to = from;
      _chan = PcChannel(pair.key, '$_s.${d.substring(2)}');
      _clear();
      if (_pin != null) {
        enterPin(_pin!);
        _later(findTime * 2, () {
          if (status == PcStatus.finding) _set(PcStatus.offline);
        });
      } else {
        _set(PcStatus.pin);
      }
      return;
    }
    if (_to.isNotEmpty && from != _to) return;
    final chan = _chan;
    if (d.startsWith('x.')) {
      // what came before it is still being opened
      final s = _s;
      unawaited(
        (chan?.idle ?? Future.value()).then((_) {
          if (s == _s && !_stopped) _ended(d.substring(2));
        }),
      );
      return;
    }
    if (chan == null) return;
    unawaited(
      chan.open(
        d,
        (plain) {
          if (identical(chan, _chan) && !_stopped) _told(jsonDecode(plain) as Map<String, dynamic>);
        },
        () {
          if (identical(chan, _chan) && !_stopped) _ended('gone');
        },
      ),
    );
  }

  void _ended(String why) {
    _chan = null;
    _s = '';
    _clear();
    if (why == 'gone') {
      // a message went missing on the way: start again, slower each time
      _set(PcStatus.finding);
      final wait = min(10000, 300 * pow(2, min(_again++, 6)).toInt());
      return _later(Duration(milliseconds: wait), connect);
    }
    _pin = null;
    left = null;
    _set(switch (why) {
      'off' => PcStatus.off,
      'locked' => PcStatus.locked,
      'idle' => PcStatus.idle,
      'removed' => PcStatus.removed,
      _ => PcStatus.ended,
    });
  }

  void _arrived() {
    final c = _coming!;
    final live = c.name == 'live.jpg';
    // a live picture shows no progress: it is replaced in a moment anyway
    if (!live) progress = c.size == 0 ? 1 : _parts.length / c.size;
    if (_parts.length >= c.size) {
      _coming = null;
      progress = null;
      if (live) {
        screen = _parts.takeBytes();
      } else {
        file?.call(c.name, _parts.takeBytes());
      }
    }
    notifyListeners();
  }

  void _beat() {
    _clear();
    _later(pingTime, () {
      _ask({'t': 'ping'});
      _later(quietTime, connect);
    });
  }

  List<PcTerm> _terms(dynamic x) => [for (final t in x as List) PcTerm.fromJson(t as Map<String, dynamic>)];

  void _told(Map<String, dynamic> m) {
    if (status == PcStatus.open) _beat();
    switch (m['t']) {
      case 'hello':
        shells = [
          for (final s in (m['shells'] as List).cast<Map<String, dynamic>>())
            (id: s['id'] as String, name: s['name'] as String),
        ];
        terms = _terms(m['terms']);
        left = null;
        _again = 0;
        hasPilot = m['pilot'] == true;
        if (!hasPilot) pilot = null;
        _canFilm = m['video'] == true && filmed != null;
        _set(PcStatus.open);
        pilotAsk('view');
        // back after a drop: the live screen goes on
        if (liveOn) live(true);
        _beat();
        for (final e in _sizes.entries.toList()) {
          if (terms.any((t) => t.id == e.key)) {
            attach(e.key, e.value.$1, e.value.$2);
          } else {
            _ends.remove(e.key);
          }
        }
      case 'badpin':
        _pin = null;
        left = (m['left'] as num).toInt();
        _set(PcStatus.pin);
      case 'video':
        if (_film == null) break;
        if (m['sdp'] case final String sdp) {
          _area = pcArea(m['area']) ?? _all;
          _film!.answer(sdp);
        } else {
          _unfilmed();
        }
      case 'pilot':
        pilot = PcPilot.fromJson(m['view'] as Map<String, dynamic>);
        notifyListeners();
      case 'opened':
        final id = m['id'] as String;
        terms = _terms(m['terms']);
        _ends[id] = 0;
        opened(id);
        notifyListeners();
      case 'terms':
        terms = _terms(m['terms']);
        notifyListeners();
      case 'out':
        final id = m['id'] as String;
        final end = (m['end'] as num).toInt();
        _ends[id] = end;
        output(id, m['d'] as String, m['reset'] == true);
        _ask({'t': 'ack', 'id': id, 'end': end});
      case 'exit':
        terms = [for (final t in terms) t.id == m['id'] ? PcTerm(t.id, t.name, (m['code'] as num).toInt()) : t];
        notifyListeners();
      case 'deck':
        final s = m['sound'] as Map<String, dynamic>?;
        sound = s == null ? null : (volume: (s['volume'] as num).toInt(), muted: s['muted'] as bool);
        notifyListeners();
      case 'files':
        files = (
          path: m['path'] as String,
          parent: m['parent'] as String?,
          list: [for (final e in m['list'] as List) PcEntry.fromJson(e as Map<String, dynamic>)],
          cut: m['cut'] as bool,
        );
        notifyListeners();
      case 'clip':
        clip?.call(m['text'] as String);
      case 'did':
        did?.call(m['what'] as String);
      case 'blob':
        _coming = (id: (m['id'] as num).toInt(), name: m['name'] as String, size: (m['size'] as num).toInt());
        _parts = BytesBuilder();
        _part = 0;
        _arrived();
      case 'part':
        final c = _coming;
        if (c == null || m['id'] != c.id || m['n'] != _part) break;
        _parts.add(unb64(m['d'] as String));
        _part++;
        _ask({'t': 'got', 'id': c.id, 'n': _part});
        _arrived();
      case 'places':
        places = [for (final e in m['list'] as List) PcEntry.fromJson(e as Map<String, dynamic>)];
        notifyListeners();
      case 'putgot':
        final o = _outgoing;
        if (o == null) break;
        final from = (m['n'] as num).toInt() * _putPart;
        sending = o.bytes.isEmpty ? 1 : from / o.bytes.length;
        notifyListeners();
        if (from < o.bytes.length) {
          final to = min(from + _putPart, o.bytes.length);
          _ask({'t': 'putpart', 'n': m['n'], 'd': b64(o.bytes.sublist(from, to))});
        }
      case 'saved':
        _outgoing?.done.complete(m['path'] as String);
        _outgoing = null;
        sending = null;
        notifyListeners();
      case 'error':
        if (_outgoing != null) {
          _outgoing!.done.complete(null);
          _outgoing = null;
          sending = null;
        }
        problem(m['text'] as String);
      case 'end':
        _ended(m['why'] as String);
    }
  }
}
