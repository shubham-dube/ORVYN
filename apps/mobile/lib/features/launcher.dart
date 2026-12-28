import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart';
import '../app/today.dart';
import '../design/controls.dart';
import '../design/theme.dart';
import '../drop/drop.dart';
import '../library/library.dart';
import '../vault/vault.dart';
import 'home_cards.dart' show inboxProvider;
import 'sheets.dart' show NotificationsSheet, SheetHandle, showGlassSheet;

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
  LauncherModule('assistant', 'Assistant', LucideIcons.sparkles, '/assistant', entitlement: 'assistant'),
  LauncherModule('today', 'Today', LucideIcons.circleCheck, '/today', entitlement: 'today'),
  LauncherModule('money', 'Money', LucideIcons.wallet, '/money', entitlement: 'money'),
  LauncherModule('drop', 'Drop', LucideIcons.inbox, '/drop', entitlement: 'drop'),
  LauncherModule('library', 'Library', LucideIcons.bookOpen, '/library', entitlement: 'library'),
  LauncherModule('vault', 'Vault', LucideIcons.lockKeyhole, '/vault', entitlement: 'vault'),
  LauncherModule('chat', 'Chat', LucideIcons.messageCircle, '/chat', entitlement: 'chat'),
  LauncherModule('split', 'Split', LucideIcons.receipt, '/split', entitlement: 'split'),
  LauncherModule('ipo', 'IPO', LucideIcons.trendingUp, '/ipo', entitlement: 'ipo'),
  LauncherModule('jobs', 'Apply', LucideIcons.briefcaseBusiness, '/apply', entitlement: 'jobs'),
  LauncherModule('mail', 'Mail', LucideIcons.mail, '/mail', entitlement: 'today'),
  LauncherModule('day', 'My Day', LucideIcons.activity, '/day', entitlement: 'activity'),
  LauncherModule('pc', 'My PC', LucideIcons.squareTerminal, '/pc', entitlement: 'pc'),
  LauncherModule('people', 'People', LucideIcons.users, '/people', entitlement: 'owner'),
  LauncherModule('settings', 'Settings', LucideIcons.settings, '/settings'),
];

/// Routes that live behind "Spaces" in the dock (so Spaces lights up while you are in one of them).
const moreRoutes = ['/apply', '/chat', '/split', '/ipo', '/assistant', '/drop', '/library', '/vault', '/settings'];

/// The colour key of a place (tokens `modules`).
String placeKey(String key) => switch (key) {
  'day' || 'pc' || 'people' || 'settings' => 'devices',
  _ => key,
};

/// Spaces (spec 0025 Navigation): every other place one tap away, with search — a grid of tiles, each with a live
/// line (what waits in Drop, how many documents, whether the Vault is open), so it is also a glance at your life.
class SpacesSheet extends ConsumerStatefulWidget {
  const SpacesSheet({super.key, required this.location});
  final String location;
  @override
  ConsumerState<SpacesSheet> createState() => _SpacesSheetState();
}

class _SpacesSheetState extends ConsumerState<SpacesSheet> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final location = widget.location;
    final session = ref.watch(sessionProvider);
    final me = session is SignedIn ? session.me : null;
    final shown = launcherModules
        .where(
          (m) =>
              m.entitlement == null ||
              (m.entitlement == 'owner' ? (me?.isOwner ?? false) : (me?.can(m.entitlement!) ?? false)),
        )
        .where((m) => m.key != 'today' && m.key != 'money') // they live in the dock
        .where((m) => _q.isEmpty || m.name.toLowerCase().contains(_q.toLowerCase()))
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
        case 'ipo':
          return 'GMP, odds, Pool';
        case 'chat':
          return 'Private, encrypted';
        case 'split':
          return 'Who owes whom';
        case 'jobs':
          return 'Job applications';
      }
      return null;
    }

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 10, 16, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SheetHandle(),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: Semantics(header: true, child: Text('Spaces', style: OrvText.title2(l))),
              ),
              OrvIconButton(
                icon: LucideIcons.bell,
                label: 'Notifications',
                onTap: () {
                  Navigator.of(context).pop();
                  showGlassSheet<void>(context, (_) => const NotificationsSheet());
                },
              ),
            ],
          ),
          const SizedBox(height: 12),
          FocusRing(
            child: Row(
              children: [
                Icon(LucideIcons.search, size: 17, color: l.c.text3),
                const SizedBox(width: 10),
                Expanded(
                  child: TextField(
                    key: const Key('spaces-search'),
                    onChanged: (v) => setState(() => _q = v.trim()),
                    style: OrvText.body(l),
                    decoration: bareInput(l, hint: 'Find a place'),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
          if (shown.isEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: Text('No place called “$_q”.', textAlign: TextAlign.center, style: OrvText.small(l)),
            )
          else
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
                      const {'mail', 'people', 'pc', 'day'}.contains(m.key)
                          ? context.push(m.route)
                          : context.go(m.route);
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
    final l = context.orv;
    final colour = l.place(placeKey(module.key));
    return Semantics(
      button: true,
      selected: active,
      label: 'Open ${module.name}',
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: ShapeDecoration(
            color: active ? l.c.selected : l.c.surface,
            shape: smoothShape(OrvTokens.radiusLg, side: BorderSide(color: active ? l.c.accentFill : l.c.line)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              IconTile(icon: module.icon, colour: colour, size: 34),
              const Spacer(),
              Text(
                module.name,
                style: OrvText.callout(l).copyWith(fontWeight: FontWeight.w600),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              if (line != null) Text(line!, style: OrvText.caption(l), maxLines: 1, overflow: TextOverflow.ellipsis),
            ],
          ),
        ),
      ),
    );
  }
}
