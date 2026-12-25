import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../features/apply_screen.dart';
import '../features/chat_screen.dart';
import '../features/split_screen.dart';
import '../features/ipo_book.dart' show IpoBookScreen;
import '../features/ipo_decide.dart' show IpoMonthScreen;
import '../features/ipo_screen.dart';
import '../features/brief_screen.dart';
import '../features/mail_screen.dart';
import '../features/day_screen.dart';
import '../features/pc_screen.dart';
import '../features/people_screen.dart';
import '../features/assistant_screen.dart';
import '../features/drop_screen.dart';
import '../features/library_screen.dart';
import '../features/money_screen.dart';
import '../features/vault_screen.dart';
import '../features/gallery_screen.dart';
import '../features/home_screen.dart';
import '../features/settings_screen.dart';
import '../features/clickup.dart' show ClickUpScreen;
import '../features/prs.dart' show PrsScreen;
import '../features/today_screen.dart';
import '../features/today_settings_screen.dart';
import '../features/shell.dart';
import '../features/sign_in_screen.dart';
import '../design/theme.dart';
import 'state.dart';

/// Bridges Riverpod's session into go_router's redirect.
class _SessionListenable extends ChangeNotifier {
  _SessionListenable(Ref ref) {
    ref.listen(sessionProvider, (_, _) => notifyListeners());
  }
}

final routerProvider = Provider<GoRouter>((ref) {
  final listenable = _SessionListenable(ref);
  final r = GoRouter(
    refreshListenable: listenable,
    initialLocation: '/',
    redirect: (context, state) {
      final s = ref.read(sessionProvider);
      final at = state.matchedLocation;
      final public = at == '/sign-in' || at.startsWith('/join/') || at == '/splash';
      return switch (s) {
        SessionLoading() => at == '/splash' ? null : '/splash?to=${Uri.encodeComponent(state.uri.toString())}',
        SignedOut() => public && at != '/splash' ? null : '/sign-in',
        SignedIn() => public ? (state.uri.queryParameters['to'] ?? '/') : null,
      };
    },
    routes: [
      GoRoute(
        path: '/splash',
        builder: (_, _) => Scaffold(
          body: Center(
            child: Semantics(
              label: 'Loading',
              child: Builder(
                builder: (context) => SizedBox.square(
                  dimension: 22,
                  child: CircularProgressIndicator(strokeWidth: 2, color: context.orv.c.text3),
                ),
              ),
            ),
          ),
        ),
      ),
      GoRoute(path: '/sign-in', builder: (_, _) => const SignInScreen()),
      GoRoute(
        path: '/join/:token',
        builder: (_, s) => JoinScreen(token: s.pathParameters['token']!),
      ),
      GoRoute(path: '/settings/today', builder: (_, _) => const TodaySettingsScreen()),
      GoRoute(
        path: '/settings/:section',
        builder: (_, s) => SettingsSectionScreen(section: s.pathParameters['section']!),
      ),
      GoRoute(path: '/people', builder: (_, _) => const PeopleScreen()),
      GoRoute(path: '/day', builder: (_, _) => const DayScreen()),
      GoRoute(path: '/pc', builder: (_, _) => const PcScreen()),
      GoRoute(path: '/mail', builder: (_, _) => const MailScreen()),
      GoRoute(path: '/clickup', builder: (_, _) => const ClickUpScreen()),
      GoRoute(path: '/prs', builder: (_, _) => const PrsScreen()),
      GoRoute(
        path: '/chat/:id',
        builder: (_, s) => ChatThreadScreen(id: s.pathParameters['id']!),
      ),
      GoRoute(
        path: '/split/:id',
        builder: (_, s) => SplitGroupScreen(id: s.pathParameters['id']!),
      ),
      GoRoute(path: '/apply/settings', builder: (_, _) => const ApplySettingsScreen()),
      GoRoute(
        path: '/apply/:id',
        builder: (_, s) => ApplyOneScreen(id: s.pathParameters['id']!),
      ),
      GoRoute(path: '/ipo/month', builder: (_, _) => const IpoMonthScreen()),
      GoRoute(path: '/ipo/book', builder: (_, _) => const IpoBookScreen()),
      GoRoute(
        path: '/ipo/pool/rounds/:id',
        builder: (_, s) => RoundScreen(id: s.pathParameters['id']!),
      ),
      GoRoute(
        path: '/ipo/:id',
        builder: (_, s) => IpoDetailScreen(id: s.pathParameters['id']!),
      ),
      GoRoute(path: '/gallery', builder: (_, _) => const GalleryScreen()),
      ShellRoute(
        builder: (context, state, child) => Shell(location: state.matchedLocation, child: child),
        routes: [
          GoRoute(
            path: '/',
            pageBuilder: (_, _) => const NoTransitionPage(child: HomeScreen()),
          ),
          GoRoute(
            path: '/today',
            pageBuilder: (_, _) => const NoTransitionPage(child: TodayScreen()),
          ),
          GoRoute(
            path: '/drop',
            pageBuilder: (_, _) => const NoTransitionPage(child: BackToHome(child: DropScreen())),
          ),
          GoRoute(
            path: '/money',
            // ?ask=: a card link's ask, from its push (spec 0034 §4)
            pageBuilder: (_, s) => NoTransitionPage(
              child: BackToHome(child: MoneyScreen(ask: s.uri.queryParameters['ask'])),
            ),
          ),
          GoRoute(
            path: '/apply',
            pageBuilder: (_, _) => const NoTransitionPage(child: BackToHome(child: ApplyScreen())),
          ),
          GoRoute(
            path: '/library',
            pageBuilder: (_, _) => const NoTransitionPage(child: BackToHome(child: LibraryScreen())),
          ),
          GoRoute(
            path: '/vault',
            // ?do=find / ?do=add: the app icon's shortcuts (spec 0015 A3)
            pageBuilder: (_, s) => NoTransitionPage(
              child: BackToHome(child: VaultScreen(quick: s.uri.queryParameters['do'])),
            ),
          ),
          GoRoute(
            path: '/settings',
            pageBuilder: (_, _) => const NoTransitionPage(child: BackToHome(child: SettingsScreen())),
          ),
          GoRoute(
            path: '/chat',
            pageBuilder: (_, _) => const NoTransitionPage(child: BackToHome(child: ChatListScreen())),
          ),
          GoRoute(
            path: '/split',
            pageBuilder: (_, _) => const NoTransitionPage(child: BackToHome(child: SplitListScreen())),
          ),
          GoRoute(
            path: '/ipo',
            pageBuilder: (_, s) => NoTransitionPage(
              child: BackToHome(child: IpoScreen(pool: s.uri.queryParameters['tab'] == 'pool')),
            ),
          ),
          GoRoute(
            path: '/brief',
            pageBuilder: (_, _) => const NoTransitionPage(child: BackToHome(child: BriefScreen())),
          ),
          GoRoute(
            path: '/assistant',
            pageBuilder: (_, s) => NoTransitionPage(child: BackToHome(child: assistantRoute(s))),
          ),
        ],
      ),
    ],
  );
  ref.onDispose(() {
    r.dispose();
    listenable.dispose();
  });
  return r;
});
