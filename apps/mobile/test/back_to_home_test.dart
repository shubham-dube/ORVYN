import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:orvyn/features/shell.dart' show BackToHome;

// Spec 0025 Navigation: Back never leaves the app from a section. Sections are reached with go(), so there is
// nothing under them; Back closes what is open on top first, then goes Home.
void main() {
  late List<bool> handles;
  late GoRouter router;

  Future<void> pump(WidgetTester tester) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    handles = [];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'SystemNavigator.setFrameworkHandlesBack') handles.add(call.arguments as bool);
      return null;
    });
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    router = GoRouter(
      routes: [
        ShellRoute(
          builder: (_, _, child) => Scaffold(body: child),
          routes: [
            GoRoute(path: '/', builder: (_, _) => const Text('HOME')),
            GoRoute(
              path: '/settings',
              pageBuilder: (_, _) => NoTransitionPage(
                child: BackToHome(
                  child: Builder(
                    builder: (context) => TextButton(
                      onPressed: () =>
                          Navigator.of(context)
                              .push(MaterialPageRoute<void>(builder: (_) => const Scaffold(body: Text('INNER')))),
                      child: const Text('SETTINGS'),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ],
    );
    await tester.pumpWidget(MaterialApp.router(routerConfig: router));
    router.go('/settings');
    await tester.pumpAndSettle();
  }

  testWidgets('Back on a section goes Home instead of closing the app', (tester) async {
    await pump(tester);
    expect(find.text('SETTINGS'), findsOneWidget);
    expect(handles.last, isTrue, reason: 'Android must leave Back to the app, or predictive back closes it');
    expect(await tester.binding.handlePopRoute(), isTrue);
    await tester.pumpAndSettle();
    expect(find.text('HOME'), findsOneWidget);
    expect(handles.last, isFalse, reason: 'on Home, Back may leave the app');
  });

  testWidgets('Back closes a page open on top of a section first', (tester) async {
    await pump(tester);
    await tester.tap(find.text('SETTINGS'));
    await tester.pumpAndSettle();
    expect(find.text('INNER'), findsOneWidget);
    expect(await tester.binding.handlePopRoute(), isTrue);
    await tester.pumpAndSettle();
    expect(find.text('INNER'), findsNothing);
    expect(find.text('SETTINGS'), findsOneWidget);
    expect(await tester.binding.handlePopRoute(), isTrue);
    await tester.pumpAndSettle();
    expect(find.text('HOME'), findsOneWidget);
  });
}
