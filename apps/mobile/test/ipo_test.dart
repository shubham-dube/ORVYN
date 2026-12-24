import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:orvyn/core/files.dart' show externalOpenerProvider;
import 'package:orvyn/features/ipo_book.dart' show bookPickerProvider, importLine;
import 'package:orvyn/features/ipo_contacts.dart' show contactsReaderProvider;
import 'package:orvyn/features/ipo_decide.dart' show cashLine, outBars, shiftMonth;
import 'package:orvyn/features/ipo_screen.dart' show checkWords, upiPayUri;

import 'calendar_screen_test.dart' show tapIt;
import 'support/harness.dart';

Map<String, dynamic> _issue({bool starred = false}) => {
  'id': 'i1',
  'slug': 'mega-power',
  'name': 'Mega Power Ltd',
  'type': 'mainboard',
  'status': 'open',
  'openDate': '2026-11-19',
  'closeDate': '2026-11-21',
  'allotmentDate': '2026-11-24',
  'refundDate': null,
  'listingDate': '2026-11-26',
  'priceMin': 140,
  'priceMax': 148,
  'lotSize': 101,
  'issueSizeCr': 1000,
  'gmp': 40,
  'gmpPct': 27.0,
  'gmpUpdatedAt': null,
  'estListingPrice': 188,
  'subscription': {
    'total': 3.1,
    'qib': 1.2,
    'nii': 4.4,
    'snii': null,
    'bnii': null,
    'retail': 12.5,
    'employee': null,
    'shareholder': null,
    'applications': null,
    'updatedAt': null,
  },
  'listingPrice': null,
  'minInvestment': 14948,
  'gainPerLot': 4040,
  'logo': null,
  'decision': null,
  'taskId': null,
  'hold': null,
  'source': 'IPO Guru',
  'sourceUrl': 'https://www.ipoguru.in',
  'manual': <String>[],
  'starred': starred,
  'odds': [
    {
      'category': 'retail',
      'minLots': 1,
      'minAmount': 14948,
      'lotsOnOffer': 234145,
      'chance': 0.08,
      'basis': 'estimate',
    },
    {'category': 'snii', 'minLots': 14, 'minAmount': 209272, 'lotsOnOffer': 2788, 'chance': null, 'basis': 'none'},
  ],
  'pool': {'accounts': 3, 'expectedAllotments': 0.24, 'chanceAtLeastOne': 0.22, 'expectedGain': 969, 'cardCost': 0},
  'verdict': 'GMP 27% · retail odds ~8%.',
  'history': [
    {'at': '2026-11-19T04:00:00Z', 'gmp': 32, 'retail': null, 'total': null},
    {'at': '2026-11-19T07:00:00Z', 'gmp': 40, 'retail': 12.5, 'total': 3.1},
  ],
  'roundId': 'r1',
};

void main() {
  test('allotment check words match the web (spec 0035 §5)', () {
    Map<String, dynamic> c(Map<String, dynamic> x) => {
      'state': 'found',
      'by': 'pan',
      'source': 'bigshare',
      'appliedShares': null,
      'allottedShares': null,
      'at': null,
      ...x,
    };
    expect(checkWords(c({'allottedShares': 150, 'appliedShares': 300})), (
      'Bigshare: 150 of 300 shares allotted',
      'good',
    ));
    expect(checkWords(c({'allottedShares': 0, 'appliedShares': 150}))!.$1, 'Bigshare: not allotted (applied 150)');
    expect(
      checkWords(c({'state': 'not_found', 'by': 'application', 'source': 'mufg'}))!.$1,
      'MUFG Intime has no application for this application number',
    );
    expect(checkWords(c({'state': 'vault_only', 'source': null}))!.$1, 'PAN kept in the Vault only: check by hand');
    expect(checkWords(null), isNull);
  });

  testWidgets('IPO desk: GMP, odds and what my accounts can expect; the round says who needs money (spec 0010)', (
    tester,
  ) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['ipo']));
    final updates = <dynamic>[];
    h.server.on(
      'GET /ipo/issues',
      (_) => {
        'issues': [_issue()],
        'feed': {'name': 'IPO Guru', 'ready': true, 'credit': 'https://www.ipoguru.in', 'subscription': false},
      },
    );
    h.server.on('GET /ipo/issues/i1', (_) => _issue());
    h.server.on('GET /ipo/pool/partners', (_) => <dynamic>[]);
    h.server.on('GET /ipo/pool/sources', (_) => <dynamic>[]);
    h.server.on(
      'GET /ipo/pool/rounds/r1',
      (_) => {
        'id': 'r1',
        'issue': {
          'id': 'i1',
          'name': 'Mega Power Ltd',
          'status': 'open',
          'closeDate': '2026-11-21',
          'listingDate': '2026-11-26',
          'priceMax': 148,
          'lotSize': 101,
          'gmp': 40,
          'listingPrice': null,
        },
        'accounts': 2,
        'applied': 0,
        'allotted': 0,
        'gainMinor': 0,
        'costsMinor': 0,
        'sharesMinor': 0,
        'netMinor': 0,
        'toSendMinor': 1494800,
        'feesIfCheapestMinor': 37370,
        'cardCostMinor': 60000,
        'me': {
          'decision': 'applied',
          'hold': {
            'id': 'h1',
            'amountMinor': 1494800,
            'state': 'blocked',
            'at': '2026-11-20T05:00:00Z',
            'accountName': 'HDFC savings',
            'last4': '1234',
            'source': 'sms',
          },
        },
        'closed': false,
        'closesAt': '5 pm, Fri 21 Nov',
        'board': {
          'stages': {'not_asked': 0, 'asked': 0, 'will_apply': 2, 'applied': 0, 'mandate': 0, 'out': 0},
          'applied': 0,
          'mandates': 0,
          'missed': <dynamic>[],
          'noReply': <dynamic>[],
          'mandatePending': <dynamic>[],
        },
        'roster': [
          {
            'partner': {'id': 'p1', 'name': 'Ravi', 'upi': '', 'phone': '', 'relation': ''},
            'applicationId': 'a1',
            'status': 'planned',
            'stage': 'will_apply',
            'record': {'applied': 3, 'of': 4, 'missed': 1, 'lastMissed': 'Tiny Foods', 'missedLast': true},
          },
          {
            'partner': {'id': 'p2', 'name': 'Amit', 'upi': 'amit@okaxis', 'phone': '', 'relation': ''},
            'applicationId': 'a2',
            'status': 'planned',
            'stage': 'will_apply',
            'record': {'applied': 0, 'of': 0, 'missed': 0, 'lastMissed': null, 'missedLast': false},
          },
          {
            'partner': {'id': 'p3', 'name': 'Neha', 'upi': '', 'phone': '9876543210', 'relation': ''},
            'applicationId': null,
            'status': null,
            'stage': null,
            'record': {'applied': 0, 'of': 0, 'missed': 0, 'lastMissed': null, 'missedLast': false},
          },
        ],
        'applications': [
          {
            'id': 'a1',
            'partner': {'id': 'p1', 'name': 'Ravi', 'upi': '', 'phone': ''},
            'category': 'retail',
            'lots': 1,
            'amountMinor': 1494800,
            'status': 'planned',
            'reportedBy': 'owner',
            'allottedLots': null,
            'soldPrice': null,
            'holdsMinor': 1500000,
            'fundedMinor': 0,
            'needMinor': 0,
            'suggestion': null,
            'gainMinor': null,
            'shareMinor': null,
            'backMinor': null,
            'applicationNo': null,
            'check': {
              'state': 'no_id',
              'by': null,
              'source': null,
              'appliedShares': null,
              'allottedShares': null,
              'at': null,
            },
          },
          {
            'id': 'a2',
            'partner': {'id': 'p2', 'name': 'Amit', 'upi': '', 'phone': ''},
            'category': 'retail',
            'lots': 1,
            'amountMinor': 1494800,
            'status': 'planned',
            'reportedBy': 'owner',
            'allottedLots': null,
            'soldPrice': null,
            'holdsMinor': 0,
            'fundedMinor': 0,
            'needMinor': 1494800,
            'suggestion': {'sourceId': 's1', 'source': 'HDFC card cash', 'feeMinor': 37370},
            'gainMinor': null,
            'shareMinor': null,
            'backMinor': null,
            'applicationNo': null,
            'check': {
              'state': 'found',
              'by': 'pan',
              'source': 'bigshare',
              'appliedShares': 101,
              'allottedShares': 101,
              'at': '2026-11-24T13:00:00Z',
            },
          },
        ],
      },
    );
    // allotment checks (spec 0035 §5)
    h.server.on(
      'GET /ipo/pool/rounds/r1/checks',
      (_) => {
        'registrar': 'bigshare',
        'registrarName': 'Bigshare',
        'statusPage': 'https://ipo.bigshareonline.com/IPO_Status.html',
        'startsAt': '2026-11-24T12:30:00Z',
        'lastRunAt': '2026-11-24T13:00:00Z',
        'me': {'pan': 'ZYXWV····U', 'check': null},
      },
    );
    final pans = <dynamic>[];
    h.server.on('PUT /ipo/pool/partners/p1/pan', (r) {
      pans.add(r.body);
      return {'id': 'p1', 'pan': 'ABCDE····F', 'panVaultOnly': false};
    });
    h.server.on('POST /ipo/pool/rounds/r1/checks', (_) => {'registrar': 'bigshare'});
    final decided = <dynamic>[];
    h.server.on('PUT /ipo/issues/i1/decision', (r) {
      decided.add(r.body);
      return {'decision': 'applying', 'taskId': 't1'};
    });
    h.server.on('PUT /ipo/pool/applications/a1', (r) {
      updates.add(r.body);
      return {'ok': true};
    });
    h.server.on('POST /ipo/mine/holds/h1/not-this', (_) => null);
    final moved = <dynamic>[];
    h.server.on('PUT /ipo/pool/rounds/r1/partners', (r) {
      moved.add(r.body);
      return {'ok': true};
    });
    await h.pump(tester);
    tester.view.physicalSize = const Size(1170, 4000);
    addTearDown(tester.view.reset);
    await tester.tap(find.bySemanticsLabel('Spaces'));
    await settle(tester);
    await tester.tap(find.bySemanticsLabel('Open IPO'));
    await settle(tester, 20);
    expect(find.text('Mega Power Ltd'), findsOneWidget);
    // the four numbers that decide it (spec 0016 A3)
    expect(find.text('₹1,000 cr'), findsOneWidget);
    expect(find.text('+₹40'), findsOneWidget);
    expect(find.text('₹14,948'), findsOneWidget);
    expect(find.text('+₹4,040 a lot'), findsOneWidget);
    // will you apply? — straight from the card
    await tapIt(tester, find.byKey(const Key('ipo-apply-i1')));
    expect(decided.single, {'decision': 'applying'});
    expect(find.text('Added to Today'), findsOneWidget);

    await tester.tap(find.text('Mega Power Ltd'));
    await settle(tester, 20);
    expect(find.text('With your 3 accounts'), findsOneWidget);
    expect(find.text('22%'), findsOneWidget);
    expect(find.text('+₹969'), findsOneWidget);
    expect(find.text('GREY-MARKET PREMIUM'), findsOneWidget);
    expect(find.text('HOW HOT IS IT'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Open your round'), 300, scrollable: find.byType(Scrollable).first);
    await tapIt(tester, find.text('Open your round'));
    expect(find.text('Already holds enough — nothing to send.'), findsOneWidget);
    expect(find.text('Needs ₹14,948 — cheapest: HDFC card cash'), findsOneWidget);
    // Send ₹ opens the UPI app with Amit's UPI ID and what he needs (spec 0035 §2)
    await tapIt(tester, find.byKey(const Key('send-upi-p2')));
    expect(h.opened.last.toString(), 'upi://pay?pa=amit%40okaxis&pn=Amit&am=14948.00&cu=INR&tn=IPO');
    // Me: my own application, read from my bank's SMS (§6); this round's part of the card cash (§7)
    expect(find.text('My application · Applied'), findsOneWidget);
    expect(find.textContaining('₹14,948 blocked in HDFC savings'), findsOneWidget);
    expect(find.text('CARD CASH'), findsOneWidget);
    await tapIt(tester, find.byKey(const Key('me-not-this')));
    expect(h.server.count('POST /ipo/mine/holds/h1/not-this'), 1);
    // allotment checks (spec 0035 §5): the registrar, my PAN masked, each person's result in a line
    expect(find.text('Allotment · Bigshare'), findsOneWidget);
    expect(find.text('ZYXWV····U'), findsOneWidget);
    expect(find.textContaining('No PAN for'), findsNothing); // only applied ones count
    expect(find.text('Bigshare: 101 of 101 shares allotted'), findsOneWidget);
    expect(find.text('No PAN or application number: add one to check'), findsOneWidget);
    await tapIt(tester, find.byKey(const Key('pan-p1')));
    expect(find.text('Ravi: allotment check'), findsOneWidget);
    await tester.enterText(
      find.descendant(of: find.byKey(const Key('pan-field')), matching: find.byType(TextField)),
      'abcde1234f',
    );
    await tapIt(tester, find.byKey(const Key('pan-save')));
    expect(pans.single, {'pan': 'ABCDE1234F', 'vaultOnly': false});
    await tapIt(tester, find.byKey(const Key('checks-run')));
    expect(h.server.count('POST /ipo/pool/rounds/r1/checks'), 1);
    expect(find.text('Checked with the registrar'), findsOneWidget);
    // the board: who missed last time, who isn't in yet (spec 0018)
    expect(find.text('0 of 2 applied · 0 mandates'), findsOneWidget);
    expect(find.text('missed Tiny Foods last time'), findsOneWidget);
    expect(find.text('Not in this round'), findsOneWidget);
    await tapIt(tester, find.byKey(const Key('act-a1-applied')));
    expect(moved.single, {
      'partnerIds': ['p1'],
      'status': 'applied',
    });
    // someone added later starts at To ask
    await tapIt(tester, find.byKey(const Key('act-p3-to_ask')));
    expect(moved.last, {
      'partnerIds': ['p3'],
      'status': 'to_ask',
    });
    // Ask and tell (spec 0035 §2): one queue, Apply now for whoever will apply
    h.server.on(
      'POST /ipo/pool/rounds/r1/ask',
      (_) => [
        {
          'partnerId': 'p1',
          'name': 'Ravi',
          'phone': '',
          'text': 'Hi Ravi, please apply to Mega Power Ltd',
          'url': 'https://wa.me/?text=hi',
          'kind': 'apply',
        },
      ],
    );
    await tester.scrollUntilVisible(
      find.byKey(const Key('ask-and-tell')),
      -300,
      scrollable: find.byType(Scrollable).first,
    );
    await tapIt(tester, find.byKey(const Key('ask-and-tell')));
    expect(find.text('Ask and tell'), findsWidgets);
    expect(find.textContaining('Apply now', findRichText: true), findsOneWidget);
    expect(h.server.count('POST /ipo/pool/rounds/r1/ask'), 1);
    await finish(tester);
  });

  test('the month plan matches the web (spec 0035 §8)', () {
    expect(shiftMonth('2026-12', 1), '2027-01');
    expect(shiftMonth('2026-01', -1), '2025-12');
    final m = {
      'issues': [{}],
      'peakMinor': 400,
      'peakDay': '2026-12-11',
      'haveMinor': 0,
      'cardCashMinor': 1000000,
      'cardCashBy': '2026-12-10',
      'cardCostMinor': 20000,
      'feePct': 2,
      'days': [
        {'day': '2026-12-10', 'outMinor': 200},
        {'day': '2026-12-11', 'outMinor': 400},
        {'day': '2026-12-12', 'outMinor': 400},
        {'day': '2026-12-15', 'outMinor': 0},
      ],
    };
    expect(
      [for (final b in outBars(m)) (b.day, b.share, b.peak)],
      [('2026-12-10', 0.5, false), ('2026-12-11', 1.0, true), ('2026-12-15', 0.0, false)],
    );
    expect(cashLine(m), '₹10,000 short at the peak on 10 Dec: card cash at about 2% costs ₹200.');
    expect(cashLine({...m, 'issues': <dynamic>[]}), 'Nothing to apply for this month yet.');
  });

  testWidgets('decide: worth it, the estimate, GMP sources, research with sources, and the month (spec 0035 §8)', (
    tester,
  ) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['ipo']));
    Map<String, dynamic> side(int n, num profit) => {
      'accounts': n,
      'expectedAllotments': n * 0.1,
      'gain': profit + 100,
      'costs': 100,
      'profit': profit,
    };
    Map<String, dynamic>? research;
    Map<String, dynamic> issue() => {
      ..._issue(),
      'roundId': null,
      'rhpUrl': 'https://example.com/rhp',
      'abridgedUrl': 'https://example.com/abridged.pdf',
      'gmpSources': {
        'median': 40,
        'disagree': true,
        'sources': [
          {'name': 'IPO Guru', 'gmp': 40, 'url': null, 'at': null},
          {'name': 'Investorgain', 'gmp': 50, 'url': 'https://example.com/ig', 'at': null},
        ],
      },
      'estimate': {
        'gainPct': 21.6,
        'low': 12.0,
        'high': 31.2,
        'listingPrice': 180,
        'basis': 'prior',
        'n': 4,
        'accuracy': null,
        'inputs': {'gmpPct': 27, 'qib': null, 'retail': 12.5, 'market5d': 1.2},
        'at': '2026-11-20T00:00:00Z',
      },
      'worth': {
        'verdict': 'ready',
        'why': 'Ready only makes more: card cash for the others costs more than they’d gain.',
        'all': side(3, -50),
        'ready': side(1, 600),
      },
      'research': research,
    };
    h.server.on(
      'GET /ipo/issues',
      (_) => {
        'issues': [issue()],
        'feed': {'name': 'IPO Guru', 'ready': true, 'credit': null, 'subscription': false},
      },
    );
    h.server.on('GET /ipo/issues/i1', (_) => issue());
    h.server.on('POST /ipo/issues/i1/research', (_) {
      research = {
        'at': '2026-11-20T00:00:00Z',
        'about': {'text': 'Makes transformers for utilities.', 'src': 1},
        'financials': [
          {'year': 'FY26', 'revenueCr': 820, 'profitCr': 61},
        ],
        'valuation': null,
        'offer': {'text': 'Mostly a fresh issue.', 'src': 1},
        'anchors': null,
        'risks': [
          {'text': 'Two customers are 60% of sales.', 'src': 2},
        ],
        'sources': [
          {'n': 1, 'label': 'Abridged prospectus', 'url': 'https://example.com/abridged.pdf'},
          {'n': 2, 'label': 'A news story', 'url': 'https://example.com/news'},
        ],
      };
      return research;
    });
    h.server.on(
      'GET /ipo/month',
      (_) => {
        'month': '2026-12',
        'issues': [
          {
            'id': 'i1',
            'name': 'Mega Power Ltd',
            'openDate': '2026-12-10',
            'refundDate': '2026-12-15',
            'listingDate': '2026-12-16',
            'verdict': 'ready',
            'accounts': 1,
            'needMinor': 1494800,
            'profitMinor': 60000,
            'from': 'worth',
          },
        ],
        'days': [
          {'day': '2026-12-10', 'outMinor': 1494800},
          {'day': '2026-12-15', 'outMinor': 0},
        ],
        'peakMinor': 1494800,
        'peakDay': '2026-12-10',
        'haveMinor': 2000000,
        'cardCashMinor': 0,
        'cardCashBy': null,
        'cardCostMinor': 0,
        'feePct': 2,
        'profitMinor': 60000,
      },
    );
    await h.pump(tester);
    await tester.tap(find.bySemanticsLabel('Spaces'));
    await settle(tester);
    await tester.tap(find.bySemanticsLabel('Open IPO'));
    await settle(tester, 20);
    await tester.tap(find.text('Mega Power Ltd'));
    await settle(tester, 20);
    expect(find.text('WORTH IT?'), findsOneWidget);
    expect(find.text('Apply with Ready only'), findsOneWidget);
    expect(find.text('+21.6%'), findsOneWidget);
    expect(find.text('+12.0% to +31.2%'), findsOneWidget);
    expect(find.textContaining('fits its own model once it has 12'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.byKey(const Key('gmp-sources')),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Investorgain'), findsOneWidget);
    expect(find.textContaining('the sources disagree'), findsOneWidget);
    // research: one tap, then every line carries its source
    await tester.scrollUntilVisible(
      find.byKey(const Key('ipo-research')),
      -300,
      scrollable: find.byType(Scrollable).first,
    );
    await tapIt(tester, find.byKey(const Key('rhp-link')));
    expect(h.opened.last.toString(), 'https://example.com/rhp');
    await tapIt(tester, find.byKey(const Key('research-run')));
    expect(h.server.count('POST /ipo/issues/i1/research'), 1);
    await settle(tester, 20);
    expect(find.text('Makes transformers for utilities. [1]'), findsOneWidget);
    expect(find.text('• Two customers are 60% of sales. [2]'), findsOneWidget);
    expect(find.text('[2] A news story'), findsOneWidget);

    // the month
    await tester.scrollUntilVisible(find.byTooltip('Back'), -300, scrollable: find.byType(Scrollable).first);
    await tapIt(tester, find.byTooltip('Back'));
    await tapIt(tester, find.byKey(const Key('ipo-month')));
    await settle(tester, 20);
    expect(find.text('PEAK OUT'), findsOneWidget);
    expect(find.text('Apply with Ready only'), findsOneWidget);
    expect(find.text('You have enough: ₹14,948 out at the peak, ₹20,000 at hand.'), findsOneWidget);
    expect(find.text('MONEY OUT BY DAY'), findsOneWidget);
    await finish(tester);
  });

  test('the import line matches the web (spec 0035 §10)', () {
    expect(
      importLine({
        'counts': {'add': 2, 'same': 1, 'skip': 2, 'newPeople': 1, 'newIpos': 1},
      }),
      '2 to add · 1 already in the Book · 2 skipped. New: 1 new person (added as Quiet), 1 IPO only you will see.',
    );
  });

  testWidgets('the Book: totals, filters, export, and a sheet brought in only on confirm (spec 0035 §10)', (
    tester,
  ) async {
    final opened = <String>[];
    final h = AppHarness()
      ..signedInAs(userJson(ent: ['ipo']))
      ..extraOverrides.addAll([
        bookPickerProvider.overrideWithValue(() async => (bytes: Uint8List.fromList([1, 2, 3]), name: 'old.xlsx')),
        externalOpenerProvider.overrideWithValue((bytes, name, mime) async {
          opened.add(name);
          return true;
        }),
      ]);
    final queries = <Map<String, String>>[];
    var imported = false;
    Map<String, dynamic> row(String id, String ipo, String person, String outcome, int? net) => {
      'applicationId': id,
      'mine': person == 'Me',
      'roundId': 'r1',
      'issueId': 'i1',
      'ipo': ipo,
      'date': '2026-11-19',
      'partnerId': 'p-$person',
      'person': person,
      'lots': 1,
      'appliedMinor': 1494800,
      'allottedLots': outcome == 'not_allotted' ? 0 : 1,
      'soldPrice': outcome == 'sold' ? 130 : null,
      'price': 100,
      'lotSize': 150,
      'gainMinor': net,
      'shareMinor': null,
      'costsMinor': 0,
      'netMinor': net,
      'settled': outcome == 'settled',
      'outcome': outcome,
    };
    h.server.on(
      'GET /ipo/issues',
      (_) => {
        'issues': <dynamic>[],
        'feed': {'name': 'x', 'ready': false, 'credit': null, 'subscription': false},
      },
    );
    h.server.on('GET /ipo/book', (r) {
      queries.add(r.query.map((k, v) => MapEntry(k, '$v')));
      final rows = [
        row('me:i1', 'Mega Power Ltd', 'Me', 'allotted', null),
        row('a1', 'Mega Power Ltd', 'Ravi', 'sold', 450000),
        row('a2', 'Mega Power Ltd', 'Priya', 'not_allotted', null),
        if (imported) row('a3', 'Old Corp Ltd', 'Ravi', 'settled', 200000),
      ];
      return {
        'rows': rows,
        'totals': {
          'rows': rows.length,
          'appliedMinor': 1494800 * rows.length,
          'allotted': 1,
          'allottedPct': 50,
          'gainMinor': 450000,
          'costsMinor': 0,
          'sharesMinor': 112500,
          'netMinor': 337500,
        },
        'years': [2026],
        'people': [
          {'id': 'p-Priya', 'name': 'Priya'},
          {'id': 'p-Ravi', 'name': 'Ravi'},
        ],
      };
    });
    h.server.on('GET /ipo/book/export', (_) => 'xlsx-bytes');
    final sales = <dynamic>[];
    h.server.on('PUT /ipo/issues/i1/mine', (r) {
      sales.add(r.body);
      return {'decision': 'allotted'};
    });
    final preview = {
      'id': 'b1',
      'fileName': 'old.xlsx',
      'columns': ['Company', 'Applicant', 'Profit'],
      'mapping': {'Company': 'ipo', 'Applicant': 'person', 'Profit': 'gain'},
      'mappedBy': 'headers',
      'rows': [
        {
          'n': 1,
          'ipo': 'Old Corp Ltd',
          'person': 'Ravi',
          'issue': 'new',
          'partner': 'found',
          'action': 'add',
          'why': null,
        },
        {
          'n': 2,
          'ipo': 'Mega Power Ltd',
          'person': 'Ravi',
          'issue': 'found',
          'partner': 'found',
          'action': 'same',
          'why': 'Already in the Book: left as it is',
        },
      ],
      'counts': {'add': 1, 'same': 1, 'skip': 0, 'newPeople': 0, 'newIpos': 1},
      'state': 'preview',
    };
    h.server.on('POST /ipo/book/imports', (_) => preview);
    h.server.on('POST /ipo/book/imports/b1/confirm', (_) {
      imported = true;
      return {'added': 1, 'same': 1, 'skipped': 0};
    });
    h.server.on('DELETE /ipo/book/imports/b1', (_) {
      imported = false;
      return {'ok': true};
    });
    await h.pump(tester);
    await tester.tap(find.bySemanticsLabel('Spaces'));
    await settle(tester);
    await tester.tap(find.bySemanticsLabel('Open IPO'));
    await settle(tester, 20);
    await tapIt(tester, find.byKey(const Key('ipo-book')));
    await settle(tester, 20);
    expect(find.text('The Book'), findsOneWidget);
    expect(find.text('Mega Power Ltd · Ravi'), findsOneWidget);
    expect(find.text('50% · 1'), findsOneWidget);
    // my own row: tap to say what I got and sold at
    await tapIt(tester, find.text('Mega Power Ltd · Me'));
    expect(find.text('My application'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('my-price')), '130');
    await tapIt(tester, find.byKey(const Key('my-save')));
    expect(sales.single, {'allottedLots': 1, 'soldPrice': 130});
    expect(find.text('₹3,375'), findsOneWidget);
    // filters go to the server
    await tapIt(tester, find.byKey(const Key('book-person-p-Ravi')));
    await tapIt(tester, find.byKey(const Key('book-outcome-sold')));
    expect(queries.last, {'person': 'p-Ravi', 'outcome': 'sold'});
    // export hands the file to the phone
    await tapIt(tester, find.byKey(const Key('book-export')));
    expect(opened, ['orvyn-ipo-book.xlsx']);
    // import: the preview first; nothing added until Add
    await tapIt(tester, find.byKey(const Key('book-import')));
    await settle(tester, 20);
    expect(find.textContaining('1 to add · 1 already in the Book. New: 1 IPO only you will see.'), findsOneWidget);
    expect(h.server.count('POST /ipo/book/imports/b1/confirm'), 0);
    await tapIt(tester, find.byKey(const Key('book-confirm')));
    await settle(tester, 20);
    expect(h.server.count('POST /ipo/book/imports/b1/confirm'), 1);
    expect(find.text('Old Corp Ltd · Ravi'), findsOneWidget);
    await tapIt(tester, find.byKey(const Key('book-take-back')));
    await settle(tester, 20);
    expect(h.server.count('DELETE /ipo/book/imports/b1'), 1);
    expect(find.text('Old Corp Ltd · Ravi'), findsNothing);
    await finish(tester);
  });

  testWidgets('My Pool: where the profit went, partners’ float and what I owe', (tester) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['ipo']));
    h.server.on(
      'GET /ipo/issues',
      (_) => {
        'issues': <dynamic>[],
        'feed': {'name': 'manual', 'ready': false, 'credit': null, 'subscription': false},
      },
    );
    h.server.on(
      'GET /ipo/pool/partners',
      (_) => [
        {
          'id': 'p1',
          'name': 'Priya',
          'phone': '',
          'upi': '',
          'relation': '',
          'categories': ['retail'],
          'share': {'kind': 'fixed', 'value': 500},
          'active': true,
          'notes': '',
        },
      ],
    );
    h.server.on(
      'GET /ipo/pool/sources',
      (_) => [
        {'id': 's1', 'name': 'Brother', 'kind': 'family', 'feePct': 0, 'repay': true, 'active': true},
      ],
    );
    h.server.on(
      'GET /ipo/pool/summary',
      (_) => {
        'gainMinor': 642400,
        'costsMinor': 37370,
        'sharesMinor': 130300,
        'netMinor': 474730,
        'withPartnersMinor': 2989600,
        'inSharesMinor': 0,
        'sharesDueMinor': 0,
        'owedMinor': 500000,
        'fromMeMinor': 0,
        'backHomeMinor': 0,
        'rounds': <dynamic>[],
        'partners': [
          {
            'partnerId': 'p1',
            'name': 'Priya',
            'cash': 1494800,
            'blocked': 0,
            'available': 1494800,
            'inShares': 0,
            'shareDue': 0,
          },
        ],
        'sources': [
          {
            'sourceId': 's1',
            'name': 'Brother',
            'kind': 'family',
            'given': 1000000,
            'back': 500000,
            'fees': 0,
            'owed': 500000,
          },
        ],
      },
    );
    await h.pump(tester);
    tester.view.physicalSize = const Size(1170, 4000);
    addTearDown(tester.view.reset);
    await tester.tap(find.bySemanticsLabel('Spaces'));
    await settle(tester);
    await tester.tap(find.bySemanticsLabel('Open IPO'));
    await settle(tester, 20);
    await tester.tap(find.text('My Pool'));
    await settle(tester, 20);
    expect(find.text('₹4,747.30'), findsWidgets); // net to you
    expect(find.text('−₹1,303'), findsOneWidget); // partners' shares
    expect(find.text('₹500 per allotment'), findsOneWidget);
    expect(find.text('₹14,948'), findsOneWidget); // Priya's float
    expect(find.text('you owe ₹5,000'), findsOneWidget);
    await finish(tester);
  });

  testWidgets('people: ways of working, a Quiet suggestion, archived under a filter, and adding from contacts', (
    tester,
  ) async {
    final h = AppHarness()..signedInAs(userJson(ent: ['ipo']));
    Map<String, dynamic> partner(String id, String name, String way, {bool quiet = false}) => {
      'id': id,
      'name': name,
      'phone': '',
      'upi': '',
      'relation': '',
      'categories': ['retail'],
      'share': {'kind': 'none', 'value': 0},
      'active': way != 'archived',
      'way': way,
      'notes': '',
      'record': {'asked': quiet ? 3 : 4, 'answered': quiet ? 0 : 4, 'applied': 2, 'of': 3, 'noReplyRun': quiet ? 3 : 0},
      'suggestQuiet': quiet,
    };
    var partners = [
      partner('p1', 'Rhea', 'ready'),
      partner('p2', 'Omar', 'ask', quiet: true),
      partner('p3', 'Gita', 'archived'),
    ];
    h.server.on(
      'GET /ipo/issues',
      (_) => {
        'issues': <dynamic>[],
        'feed': {'name': 'manual', 'ready': false, 'credit': null, 'subscription': false},
      },
    );
    h.server.on('GET /ipo/pool/partners', (_) => partners);
    h.server.on('GET /ipo/pool/sources', (_) => <dynamic>[]);
    h.server.on(
      'GET /ipo/pool/summary',
      (_) => {
        'gainMinor': 0,
        'costsMinor': 0,
        'sharesMinor': 0,
        'netMinor': 0,
        'withPartnersMinor': 0,
        'inSharesMinor': 0,
        'sharesDueMinor': 0,
        'owedMinor': 0,
        'fromMeMinor': 0,
        'backHomeMinor': 0,
        'rounds': <dynamic>[],
        'partners': <dynamic>[],
        'sources': <dynamic>[],
      },
    );
    final quiet = <dynamic>[];
    h.server.on('POST /ipo/pool/partners/p2/quiet', (r) {
      quiet.add(r.body);
      partners = [
        partners[0],
        {...partners[1], 'way': 'quiet', 'suggestQuiet': false},
        partners[2],
      ];
      return partners[1];
    });
    final imported = <dynamic>[];
    h.server.on('POST /ipo/pool/partners/import', (r) {
      imported.add(r.body);
      return {'added': 1, 'skipped': 0};
    });
    h.extraOverrides.add(
      contactsReaderProvider.overrideWithValue(
        () async => const [(name: 'Kavya Iyer', phone: '+91 90000 22222'), (name: 'Zubin Rao', phone: '')],
      ),
    );
    await h.pump(tester);
    tester.view.physicalSize = const Size(1170, 4000);
    addTearDown(tester.view.reset);
    await tester.tap(find.bySemanticsLabel('Spaces'));
    await settle(tester);
    await tester.tap(find.bySemanticsLabel('Open IPO'));
    await settle(tester, 20);
    await tester.tap(find.text('My Pool'));
    await settle(tester, 20);

    expect(find.text('Ready'), findsOneWidget);
    expect(find.text('No share · answered 4 of 4'), findsOneWidget);
    expect(find.text('Gita'), findsNothing); // archived: under a filter
    await tapIt(tester, find.text('Show archived (1)'));
    expect(find.text('Gita'), findsOneWidget);

    expect(find.text('Omar hasn’t replied to the last 3 asks. Move them to Quiet?'), findsOneWidget);
    await tapIt(tester, find.text('Move to Quiet'));
    expect(quiet.single, {'agree': true});
    expect(find.textContaining('Move them to Quiet?'), findsNothing);

    await tapIt(tester, find.byTooltip('Add from contacts'));
    expect(find.text('Kavya Iyer'), findsOneWidget);
    await tapIt(tester, find.text('Kavya Iyer'));
    await tapIt(tester, find.byKey(const Key('contacts-add')));
    expect(imported.single, {
      'people': [
        {'name': 'Kavya Iyer', 'phone': '+91 90000 22222'},
      ],
    });
    expect(find.text('Added 1 person'), findsOneWidget);
    await finish(tester);
  });

  test('Send ₹: a UPI link only with a real UPI ID and an amount', () {
    expect(
      upiPayUri('ravi.k@okaxis', 'Ravi Kumar', 1500000, 'IPO Nexa').toString(),
      'upi://pay?pa=ravi.k%40okaxis&pn=Ravi%20Kumar&am=15000.00&cu=INR&tn=IPO%20Nexa',
    );
    expect(upiPayUri('', 'Ravi', 1500000, ''), isNull);
    expect(upiPayUri('ravi@upi', 'Ravi', 0, ''), isNull);
  });
}
