import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:orvyn/design/theme.dart';
import 'package:orvyn/features/money_kit.dart';

void main() {
  test('a bank is known by any of its names; others have no mark', () {
    expect(bankLogo('HDFC Bank'), 'assets/banks/hdfc.png');
    expect(bankLogo('State Bank of India'), 'assets/banks/sbi.png');
    expect(bankLogo('AU Small Finance Bank'), 'assets/banks/au.png');
    expect(bankLogo('Yes Bank'), 'assets/banks/yes.png');
    expect(bankLogo('Quill Co-op'), isNull);
    expect(bankLogo(null), isNull);
  });

  testWidgets('a tile shows the bank’s own mark, else its letter', (tester) async {
    Widget wrap(Widget w) => MaterialApp(
      home: OrvTheme(
        look: const OrvLook(dark: false),
        child: Center(child: w),
      ),
    );
    await tester.pumpWidget(wrap(const Tile(bank: 'ICICI', colour: Color(0xFFA8501A), letter: 'I')));
    expect(find.byType(Image), findsOneWidget);
    expect(find.text('I'), findsNothing);
    await tester.pumpWidget(wrap(const Tile(bank: 'Quill Co-op', colour: Color(0xFF5F5E5A), letter: 'Q')));
    expect(find.byType(Image), findsNothing);
    expect(find.text('Q'), findsOneWidget);
  });
}
