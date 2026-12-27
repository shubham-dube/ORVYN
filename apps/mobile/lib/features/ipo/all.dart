import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import 'data.dart';
import 'kit.dart';
import 'look.dart';

/// Every IPO: open and upcoming, awaiting listing, listed; SME too.
class IpoAllScreen extends ConsumerStatefulWidget {
  const IpoAllScreen({super.key});
  @override
  ConsumerState<IpoAllScreen> createState() => _IpoAllScreenState();
}

class _IpoAllScreenState extends ConsumerState<IpoAllScreen> {
  String _when = 'current';
  String _show = 'all';
  @override
  Widget build(BuildContext context) => IpoSubPage(
    title: 'All IPOs',
    path: '/ipo/issues?when=$_when&type=$_show',
    builder: (context, data) {
      final now = nowOf(ref);
      final issues = rowsOf(mapOf(data)['issues']);
      return [
        Choose(
          label: 'Which IPOs',
          value: _when,
          options: const [('current', 'Open, upcoming'), ('closed', 'To list'), ('listed', 'Listed')],
          onChanged: (v) => setState(() => _when = v),
        ),
        Choose(
          label: 'Mainboard or SME',
          value: _show,
          options: const [('all', 'All'), ('mainboard', 'Mainboard'), ('sme', 'SME')],
          onChanged: (v) => setState(() => _show = v),
        ),
        IpoCard(
          child: issues.isEmpty
              ? const Nothing('Nothing here right now.')
              : Rows([
                  for (final i in issues)
                    () {
                      final listed = i['status'] == 'listed';
                      final g =
                          (listed ? i['listingGainPct'] : ((i['estimate'] as J?)?['gainPct'] ?? i['gmpPct'])) as num?;
                      return Line(
                        i['name'] as String,
                        lead: CompanyTile(i['name'] as String, logo: i['logo'] as String?),
                        sub: [
                          if (i['type'] == 'sme') 'SME',
                          momentOf(i, now).$1,
                          if (i['priceMax'] != null) '₹${i['priceMax']}',
                        ].join(' · '),
                        value: g == null ? '—' : pct(g),
                        tone: g == null
                            ? 'dim'
                            : g >= 0
                            ? 'good'
                            : 'warn',
                        note: listed ? 'listed' : 'estimate',
                        onTap: () => context.push('/ipo/${i['id']}'),
                      );
                    }(),
                ]),
        ),
      ];
    },
  );
}
