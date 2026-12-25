import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/calendar.dart' show urlOpenerProvider;
import '../../app/state.dart';
import '../../core/api.dart';
import '../../design/toast.dart';
import '../common.dart' show messageFor;
import 'look.dart';

/// One IPO answer by its path. After anything changes the whole family is asked again, so every open screen agrees;
/// the last answer stays up meanwhile.
final ipoGetProvider = FutureProvider.autoDispose.family<Object?, String>((ref, path) {
  final u = Uri.parse(path);
  return ref.read(apiProvider).get<Object?>(u.path, query: u.queryParameters.isEmpty ? null : u.queryParameters);
});

List<J> rowsOf(Object? v) => [for (final x in (v as List? ?? const [])) (x as Map).cast<String, dynamic>()];
J mapOf(Object? v) => (v! as Map).cast<String, dynamic>();

String ipoError(Object e) => e is ApiError && e.code != 'offline' ? e.message : messageFor(e);

/// Runs something that changes data: a note when it is done or fails, then every IPO answer is asked again.
Future<bool> ipoDo(BuildContext context, Future<void> Function(Api api) work, {String? done}) async {
  final box = ProviderScope.containerOf(context, listen: false);
  final toaster = Toaster.of(context);
  try {
    await work(box.read(apiProvider));
    if (done != null) toaster.show(done, tone: ToastTone.success);
    box.invalidate(ipoGetProvider);
    return true;
  } catch (e) {
    toaster.show(ipoError(e), tone: ToastTone.danger);
    return false;
  }
}

Future<void> openUrl(BuildContext context, String url) =>
    ProviderScope.containerOf(context, listen: false).read(urlOpenerProvider)(Uri.parse(url));

/// Opens someone's chat with the message for this round written; they press send themselves.
Future<bool> openRoundChat(BuildContext context, String roundId, String partnerId, String kind) {
  final open = ProviderScope.containerOf(context, listen: false).read(urlOpenerProvider);
  return ipoDo(context, (api) async {
    final r = await api.post<List<dynamic>>('/ipo/pool/rounds/$roundId/messages', {
      'partnerIds': [partnerId],
      'kind': kind,
    });
    await open(Uri.parse((r.first as Map)['url'] as String));
  });
}

/// My own name, for "Me (Aarav)" and my tile's letter.
String myName(WidgetRef ref) {
  final s = ref.watch(sessionProvider);
  return s is SignedIn ? s.me.name.trim() : '';
}

String meWords(String name) => name.isEmpty ? 'Me' : 'Me (${firstName(name)})';

DateTime nowOf(WidgetRef ref) => ref.watch(clockProvider)();
