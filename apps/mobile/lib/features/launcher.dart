import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../app/today.dart';
import '../design/theme.dart';
import '../drop/drop.dart';
import '../library/library.dart';
import '../vault/vault.dart';
import 'home_cards.dart' show inboxProvider;

/// One module as the launcher shows it.
class LauncherModule {
  const LauncherModule(this.key, this.name, this.icon, this.route, {this.entitlement});
  final String key;
  final String name;
  final IconData icon;
  final String route;

  /// null: everyone has it (Settings)
  final String? entitlement;
}

const launcherModules = <LauncherModule>[
  LauncherModule('brief', 'Brief', LucideIcons.sunrise, '/brief', entitlement: 'brief'),
  LauncherModule('assistant', 'Assistant', LucideIcons.sparkles, '/assistant', entitlement: 'assistant'),
  LauncherModule('today', 'Today', LucideIcons.circleCheck, '/today', entitlement: 'today'),
  LauncherModule('money', 'Money', LucideIcons.wallet, '/money', entitlement: 'money'),
  LauncherModule('drop', 'Drop', LucideIcons.inbox, '/drop', entitlement: 'drop'),
  LauncherModule('library', 'Library', LucideIcons.bookOpen, '/library', entitlement: 'library'),
  LauncherModule('vault', 'Vault', LucideIcons.lockKeyhole, '/vault', entitlement: 'vault'),
  LauncherModule('chat', 'Chat', LucideIcons.messageCircle, '/chat', entitlement: 'chat'),
  LauncherModule('split', 'Split', LucideIcons.receipt, '/split', entitlement: 'split'),
  LauncherModule('ipo', 'IPO', LucideIcons.trendingUp, '/ipo', entitlement: 'ipo'),
  LauncherModule('mail', 'Mail', LucideIcons.mail, '/mail', entitlement: 'today'),
  LauncherModule('day', 'My Day', LucideIcons.activity, '/day', entitlement: 'activity'),
  LauncherModule('pc', 'My PC', LucideIcons.squareTerminal, '/pc', entitlement: 'pc'),
  LauncherModule('people', 'People', LucideIcons.users, '/people', entitlement: 'owner'),
  LauncherModule('settings', 'Settings', LucideIcons.settings, '/settings'),
];

/// Routes that live behind "More" in the dock (so More lights up while you are in one of them).
const moreRoutes = ['/chat', '/split', '/ipo', '/brief', '/assistant', '/drop', '/library', '/vault', '/settings'];

/// Every module one tap away (spec 0007 B): a grid of tiles, each with a live line — what waits in Drop,
/// how many documents, whether the Vault is open — so the launcher is also a glance at your life.
class ModuleLauncher extends ConsumerWidget {
  const ModuleLauncher({super.key, required this.location});
  final String location;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = context.orv;
    final session = ref.watch(sessionProvider);
    final me = session is SignedIn ? session.me : null;
    final shown = launcherModules
        .where(
          (m) =>
              m.entitlement == null ||
              (m.entitlement == 'owner' ? (me?.isOwner ?? false) : (me?.can(m.entitlement!) ?? false)),
        )
        .toList();

    String? line(String key) {
      switch (key) {
        case 'today':
          final open = (ref.watch(tasksProvider).value ?? const []).where((t) => t.completedAt == null).length;
          return open == 0 ? 'All clear' : '$open open';
        case 'drop':
          final n = (ref.watch(dropItemsProvider).value ?? const []).where((i) => i.open).length;
          return n == 0 ? 'Nothing waiting' : '$n to decide';
        case 'library':
          final n = (ref.watch(docsProvider).value ?? const []).length;
          return n == 0 ? 'Empty' : '$n ${n == 1 ? 'item' : 'items'}';
        case 'vault':
          return switch (ref.watch(vaultProvider).status) {
            VaultStatus.unlocked => 'Open',
            VaultStatus.locked => 'Locked',
            VaultStatus.none => 'Set up',
            VaultStatus.loading => null,
          };
        case 'money':
          return 'Spend & budgets';
        case 'settings':
          return 'Devices, alerts';
        case 'assistant':
          return 'Ask anything';
        case 'mail':
          final boxes = (ref.watch(inboxProvider).value?['boxes'] as List? ?? const []).cast<Map<String, dynamic>>();
          final important = boxes.fold<int>(0, (a, b) => a + ((b['important'] as num?)?.toInt() ?? 0));
          final n = boxes.fold<int>(0, (a, b) => a + ((b['unread'] as num?)?.toInt() ?? 0));
          return important > 0 ? '$important need you' : (n == 0 ? 'All read' : '$n unread');
        case 'day':
          return 'Every device';
        case 'pc':
          return 'Terminal';
        case 'people':
          return 'Invites, access';
        case 'brief':
          return 'Your morning';
        case 'ipo':
          return 'GMP, odds, Pool';
        case 'chat':
          return 'Private, encrypted';
        case 'split':
          return 'Who owes whom';
      }
      return null;
    }

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 10, 16, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Center(
            child: Container(
              width: 36,
              height: 4,
              decoration: BoxDecoration(color: l.c.track, borderRadius: BorderRadius.circular(2)),
            ),
          ),
          const SizedBox(height: 14),
          Semantics(header: true, child: Text('Spaces', style: OrvText.heading(l))),
          const SizedBox(height: 12),
          GridView.count(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            crossAxisCount: 3,
            mainAxisSpacing: 8,
            crossAxisSpacing: 8,
            childAspectRatio: 1.08,
            children: [
              for (final m in shown)
                _Tile(
                  module: m,
                  line: line(m.key),
                  active: location.startsWith(m.route),
                  onTap: () {
                    HapticFeedback.selectionClick();
                    Navigator.of(context).pop();
                    const {'mail', 'people', 'pc', 'day'}.contains(m.key) ? context.push(m.route) : context.go(m.route);
                  },
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile({required this.module, required this.line, required this.active, required this.onTap});
  final LauncherModule module;
  final String? line;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final page = context.orv;
    // each place wears its own colour here, so the sheet doubles as the map of colours
    final l = page.withModule(switch (module.key) {
      'people' || 'settings' => 'core',
      _ => module.key,
    });
    return Semantics(
      button: true,
      selected: active,
      label: 'Open ${module.name}',
      excludeSemantics: true,
      child: Material(
        color: active ? l.c.sel : l.c.bg,
        borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
        child: InkWell(
          borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(OrvTokens.radiusMd),
              border: Border.all(color: active ? l.c.ink : l.c.edge, width: active ? 1.5 : 1),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 32,
                  height: 32,
                  decoration: BoxDecoration(color: l.fill, borderRadius: BorderRadius.circular(OrvTokens.radiusSm)),
                  child: Icon(module.icon, size: 17, color: l.onFill),
                ),
                const Spacer(),
                Text(
                  module.name,
                  style: OrvText.body(l).copyWith(fontWeight: FontWeight.w700, fontSize: 13.5, height: 1.2),
                  maxLines: 1,
                ),
                if (line != null)
                  Text(
                    line!,
                    style: OrvText.muted(l).copyWith(fontSize: 11),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
