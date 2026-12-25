import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/design/controls.dart';

import 'calendar_screen_test.dart' show tapIt;
import 'support/harness.dart';

/// Apply on the phone (spec 0036): links in, Stop, a question answered, words read and changed, Submit, the mode.
Map<String, dynamic> row(String id, String company, String state, [Map<String, dynamic> o = const {}]) => {
  'id': id,
  'url': 'https://jobs.example.test/$id',
  'platform': 'lever',
  'company': company,
  'role': 'SDE I',
  'location': '',
  'state': state,
  'need': null,
  'reason': '',
  'step': '',
  'questions': 0,
  'aiLong': 0,
  'aiShort': 0,
  'sendAt': null,
  'sentBy': null,
  'confirmed': false,
  'submittedAt': null,
  'updatedAt': DateTime.now().toUtc().toIso8601String(),
  'createdAt': DateTime.now().toUtc().toIso8601String(),
  'reply': null,
  ...o,
};

void main() {
  testWidgets('home, an answer, a review with a change and Submit, Stop, and the mode', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['today', 'jobs']));
    final now = DateTime.now().toUtc();
    var state = 'ready';
    h.server.on(
      'GET /apply',
      (_) => {
        'mode': 'auto',
        'items': [
          row('a1', 'Northwind Labs', 'sending', {
            'sentBy': 'rules',
            'sendAt': now.add(const Duration(seconds: 50)).toIso8601String(),
          }),
          row('a2', 'Fernway', 'needs_me', {'need': 'question', 'questions': 1, 'reason': '“How many hours?”'}),
          row('a3', 'Tidepool', 'needs_me', {'need': 'captcha', 'reason': 'A CAPTCHA: do it in its tab'}),
          row('a4', 'Kestrel Pay', state, {'aiLong': 1}),
          row('a5', 'Harbor AI', 'submitted', {
            'sentBy': 'me',
            'confirmed': true,
            'submittedAt': now.toIso8601String(),
          }),
        ],
        'mails': [
          {
            'id': 'm1',
            'applicationId': 'a5',
            'kind': 'interview',
            'company': 'Harbor AI',
            'subject': 'Interview',
            'from': 'jobs@harbor.example.test',
            'line': 'Asks for an interview',
            'when': '2026-12-28T05:30:00Z',
            'link': 'https://meet.example.test/x',
            'linkHost': 'meet.example.test',
            'at': now.toIso8601String(),
            'seen': false,
            'addedToToday': false,
          },
        ],
        'sentToday': 1,
        'sentByRules': 0,
        'perDay': 25,
        'aiTodayUsd': 0.1,
        'aiCapUsd': 0.5,
        'chromeAt': null,
        'waiting': '',
        'setup': <String>[],
        'suggest': <dynamic>[],
      },
    );
    Map<String, dynamic> one(String id) => {
      ...row(id, id == 'a2' ? 'Fernway' : 'Kestrel Pay', id == 'a2' ? 'needs_me' : state),
      'answers': id == 'a2'
          ? <dynamic>[]
          : [
              {
                'key': 'why',
                'label': 'Why Kestrel Pay?',
                'type': 'textarea',
                'options': <String>[],
                'value': 'I built a billing tool.',
                'source': 'ai',
                'from': 'AI',
                'ai': 'wrote',
                'long': true,
                'refs': ['Billing tool'],
                'required': true,
                'edited': false,
              },
              {
                'key': 'notice',
                'label': 'When can you join?',
                'type': 'text',
                'options': <String>[],
                'value': '30 days',
                'source': 'pref',
                'from': 'Preference',
                'ai': null,
                'long': false,
                'refs': <String>[],
                'required': true,
                'edited': false,
              },
            ],
      'open': id == 'a2'
          ? [
              {
                'key': 'hours',
                'label': 'How many hours a week can you work?',
                'type': 'radio',
                'options': ['40', '20'],
                'why': 'Nothing in your profile answers this',
                'legal': null,
                'canWrite': false,
              },
            ]
          : <dynamic>[],
      'wants': [
        {'need': 'PostgreSQL', 'have': '3 projects'},
        {'need': 'Kubernetes', 'have': null},
      ],
      'says': '',
      'rules': [
        {'key': 'complete', 'ok': true, 'text': 'Every required field is filled', 'mine': false},
      ],
      'mails': <dynamic>[],
      'log': <dynamic>[],
    };
    for (final id in ['a2', 'a4']) {
      h.server.on('GET /apply/applications/$id', (_) => one(id));
    }
    final did = <String, dynamic>{};
    void catches(String route, dynamic Function() reply) => h.server.on(route, (r) {
      did[route] = r.body;
      return reply();
    });
    catches('POST /apply/batches', () => {'added': 2, 'already': 1, 'none': false});
    catches('POST /apply/applications/a1/stop', () => {'ok': true});
    catches('POST /apply/mails/m1/today', () => {'ok': true});
    catches('POST /apply/applications/a2/answer', () => one('a2'));
    catches(
      'POST /apply/applications/a4/rewrite',
      () => {
        'value': 'I built billing.',
        'refs': ['x'],
        'why': '',
      },
    );
    catches('POST /apply/applications/a4/edit', () => one('a4'));
    h.server.on('POST /apply/applications/a4/submit', (_) {
      state = 'sending';
      return one('a4');
    });
    h.server.on(
      'GET /apply/settings',
      (_) => {
        'mode': 'auto',
        'auto': {'greenhouse': true},
        'perDay': 25,
        'perCompany': 2,
        'waitSec': 60,
        'aiUnread': 'none',
      },
    );
    catches('PUT /apply/settings', () => {'mode': 'review'});

    await h.pump(tester);
    tester.view.physicalSize = const Size(1170, 6000);
    addTearDown(tester.view.reset);
    await settle(tester, 20);
    await tester.tap(find.bySemanticsLabel('Spaces'));
    await settle(tester);
    await tester.tap(find.bySemanticsLabel('Open Apply'));
    await settle(tester, 20);

    expect(find.text('Sending to Northwind Labs'), findsOneWidget);
    expect(find.text('Fernway: 1 question'), findsOneWidget);
    expect(find.text('On your PC'), findsOneWidget);
    expect(find.text('1 of 25'), findsOneWidget);
    expect(find.text('Confirmed'), findsOneWidget);
    expect(find.text('Interview'), findsOneWidget);

    await tester.enterText(find.byType(TextField).first, 'https://jobs.lever.co/x/1 https://jobs.lever.co/x/2');
    await tapIt(tester, find.text('Start'));
    expect((did['POST /apply/batches'] as Map)['text'], contains('lever.co/x/2'));
    expect(find.text('2 added, 1 already there'), findsOneWidget);
    await tapIt(tester, find.text('Stop'));
    expect(did, contains('POST /apply/applications/a1/stop'));
    await tapIt(tester, find.text('Add to Today'));
    expect(did, contains('POST /apply/mails/m1/today'));

    // one question, with its choices
    await tapIt(tester, find.text('Answer'));
    await settle(tester, 20);
    expect(find.text('How many hours a week can you work?'), findsOneWidget);
    await tapIt(tester, find.text('40'));
    await tapIt(tester, find.text('Answer and go on'));
    final said = did['POST /apply/applications/a2/answer'] as Map;
    expect(said['answers'], [
      {'key': 'hours', 'value': '40'},
    ]);
    expect(said['remember'], true);
    await tester.tap(find.byTooltip('Back'));
    await settle(tester, 20);

    // what AI wrote is read, changed, and only then sent
    await tapIt(tester, find.text('Review'));
    await settle(tester, 20);
    expect(find.text('I built a billing tool.'), findsOneWidget);
    expect(find.text('Not in your profile, so not claimed'), findsOneWidget);
    await tapIt(tester, find.widgetWithText(OrvButton, 'Change'));
    await tester.tap(find.text('Shorter'));
    await settle(tester);
    expect(did, isNot(contains('POST /apply/applications/a4/edit')));
    await tester.tap(find.text('Use this'));
    await settle(tester, 20);
    expect(did['POST /apply/applications/a4/edit'], {'key': 'why', 'value': 'I built billing.'});
    await tester.tap(find.text('Submit'));
    await settle(tester, 20);
    expect(find.text('Sending'), findsOneWidget);
    expect(find.text('Stop'), findsOneWidget);
    await tester.tap(find.byTooltip('Back'));
    await settle(tester, 20);

    await tester.tap(find.bySemanticsLabel('Apply settings'));
    await settle(tester, 20);
    await tapIt(tester, find.text('You press Submit on every application.'));
    expect(did['PUT /apply/settings'], {'mode': 'review'});
    await tapIt(tester, find.descendant(of: find.widgetWithText(OrvSwitchRow, 'Lever'), matching: find.byType(Switch)));
    expect(did['PUT /apply/settings'], {
      'auto': {'greenhouse': true, 'lever': true},
    });
    expect(tester.takeException(), isNull);
    await finish(tester);
  });

  testWidgets('narrow and dark: nothing overflows', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['today', 'jobs']));
    h.server.on(
      'GET /apply',
      (_) => {
        'mode': 'paused',
        'items': [
          row('a1', 'A company with a very long name that goes on', 'ready', {'aiLong': 2, 'aiShort': 1}),
        ],
        'mails': <dynamic>[],
        'sentToday': 0,
        'perDay': 25,
        'waiting': 'Apply is paused',
        'setup': ['Upload a resume'],
      },
    );
    await h.pump(tester);
    tester.view.physicalSize = const Size(960, 2000);
    tester.platformDispatcher.platformBrightnessTestValue = Brightness.dark;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
    await settle(tester, 20);
    GoRouter.of(tester.element(find.byType(Navigator).last)).go('/apply');
    await settle(tester, 20);
    expect(find.text('Before it can start'), findsOneWidget);
    expect(find.text('SDE I · 3 answers by AI'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await finish(tester);
  });
}
