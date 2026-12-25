import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../features/apply_screen.dart';
import '../features/ipo/all.dart';
import '../features/ipo/allot.dart';
import '../features/ipo/book.dart';
import '../features/ipo/contacts.dart';
import '../features/ipo/desk.dart';
import '../features/ipo/issue.dart';
import '../features/ipo/month.dart';
import '../features/ipo/people.dart';
import '../features/ipo/settle.dart';
import '../features/chat_screen.dart';
import '../features/split_screen.dart';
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
      GoRoute(path: '/ipo/settle', builder: (_, _) => const IpoSettleScreen()),
      GoRoute(path: '/ipo/contacts', builder: (_, _) => const IpoContactsScreen()),
      GoRoute(path: '/ipo/all', builder: (_, _) => const IpoAllScreen()),
      GoRoute(
        path: '/ipo/book/import',
        builder: (_, s) => IpoImportScreen(id: s.uri.queryParameters['id'] ?? ''),
      ),
      // links in notifications name a round; it lives on its IPO's page
      GoRoute(
        path: '/ipo/pool/rounds/:id',
        builder: (_, s) => IpoRoundLink(id: s.pathParameters['id']!),
      ),
      GoRoute(
        path: '/ipo/:id/allotment',
        builder: (_, s) => IpoAllotScreen(id: s.pathParameters['id']!),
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
            // links from before the People page
            redirect: (_, s) => const ['people', 'pool'].contains(s.uri.queryParameters['tab']) ? '/ipo/people' : null,
            pageBuilder: (_, _) => const NoTransitionPage(child: BackToHome(child: IpoDeskScreen())),
          ),
          GoRoute(
            path: '/ipo/people',
            pageBuilder: (_, _) => const NoTransitionPage(child: BackToHome(child: IpoPeopleScreen())),
          ),
          GoRoute(
            path: '/ipo/book',
            pageBuilder: (_, s) => NoTransitionPage(
              child: BackToHome(
                child: IpoBookScreen(
                  // after an import it opens at the top, where Undo is
                  key: ValueKey(s.uri.queryParameters['undo']),
                  undo: s.uri.queryParameters['undo'],
                  added: s.uri.queryParameters['added'],
                ),
              ),
            ),
          ),
          GoRoute(
            path: '/ipo/people/:id',
            builder: (_, s) => IpoPersonScreen(id: s.pathParameters['id']!),
          ),
          GoRoute(
            path: '/ipo/:id',
            builder: (_, s) => IpoIssueScreen(id: s.pathParameters['id']!),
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
