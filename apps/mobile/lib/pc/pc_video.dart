import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

/// The PC's screen as video, straight from it (spec 0039 step 2, ADR-0035), like apps/web/lib/pc-video.ts. The offer and
/// the answer go through the sealed session, so only the PC of that key can be at the other end.
abstract class PcFilm {
  void answer(String sdp);

  /// False when it did not go this way.
  bool send(Map<String, dynamic> m);

  /// Width by height, once there is something to see.
  double get aspect;
  Widget view();
  void close();
}

typedef PcFilmMaker = PcFilm Function({
  required void Function(String sdp) offer,

  /// something to see
  required void Function() shown,

  /// no way through, or it broke: the pictures go on
  required void Function() gone,
});

class PcVideo implements PcFilm {
  PcVideo({required this.offer, required this.shown, required this.gone}) {
    _late = Timer(const Duration(seconds: 10), _end);
    unawaited(_begin().catchError((Object _) => _end()));
  }
  final void Function(String sdp) offer;
  final void Function() shown;
  final void Function() gone;

  final _screen = RTCVideoRenderer();
  RTCPeerConnection? _pc;
  RTCDataChannel? _taps;
  late final Timer _late;
  bool _over = false;

  Future<void> _begin() async {
    await _screen.initialize();
    final pc = await createPeerConnection({
      // tells a phone the address the world sees it at, and learns nothing else
      'iceServers': [
        {'urls': 'stun:stun.cloudflare.com:3478'},
      ],
      'sdpSemantics': 'unified-plan',
    });
    _pc = pc;
    if (_over) return _free();
    _screen.onFirstFrameRendered = () => _over ? null : shown();
    pc.onTrack = (e) async {
      if (_over) return;
      if (e.streams.isNotEmpty) _screen.srcObject = e.streams.first;
    };
    pc.onConnectionState = (s) {
      if (s == RTCPeerConnectionState.RTCPeerConnectionStateConnected) _late.cancel();
      if (s == RTCPeerConnectionState.RTCPeerConnectionStateFailed) _end();
    };
    // in order and never lost: a click that comes before its move lands elsewhere
    _taps = await pc.createDataChannel('input', RTCDataChannelInit());
    await pc.addTransceiver(
      kind: RTCRtpMediaType.RTCRtpMediaTypeVideo,
      init: RTCRtpTransceiverInit(direction: TransceiverDirection.RecvOnly),
    );
    final gathered = Completer<void>();
    pc.onIceGatheringState = (s) {
      if (s == RTCIceGatheringState.RTCIceGatheringStateComplete && !gathered.isCompleted) gathered.complete();
    };
    await pc.setLocalDescription(await pc.createOffer());
    await gathered.future.timeout(const Duration(milliseconds: 800), onTimeout: () {});
    if (_over) return;
    final sdp = (await pc.getLocalDescription())?.sdp;
    if (!_over && sdp != null) offer(sdp);
  }

  @override
  void answer(String sdp) {
    if (_over) return;
    unawaited(
      (_pc?.setRemoteDescription(RTCSessionDescription(sdp, 'answer')) ?? Future.value()).catchError(
        (Object _) => _end(),
      ),
    );
  }

  @override
  bool send(Map<String, dynamic> m) {
    final t = _taps;
    if (_over || t == null || t.state != RTCDataChannelState.RTCDataChannelOpen) return false;
    unawaited(t.send(RTCDataChannelMessage(jsonEncode(m))).catchError((Object _) {}));
    return true;
  }

  @override
  double get aspect => _screen.videoHeight == 0 ? 16 / 9 : _screen.videoWidth / _screen.videoHeight;

  @override
  Widget view() => RTCVideoView(_screen);

  void _end() {
    if (_over) return;
    close();
    gone();
  }

  Future<void> _free() async {
    final pc = _pc;
    _pc = null;
    try {
      await pc?.close();
      await pc?.dispose();
      await _screen.dispose();
    } catch (_) {
      // gone already
    }
  }

  @override
  void close() {
    if (_over) return;
    _over = true;
    _late.cancel();
    unawaited(_free());
  }
}
