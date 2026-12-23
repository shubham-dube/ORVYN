'use client';

/**
 * Money settings: what has no place on the redesigned pages but stays one click away (from My money on Accounts):
 * how payments get here, people money sits with, categories, what ORVYN learned, old accounts, and a spreadsheet
 * of every payment.
 */
import { Download } from 'lucide-react';
import { useToast } from '@/components/ui/bits';
import { useMoney } from '@/lib/money';
import { zone } from './money-bits';
import { Categories, Learned, ManageAccounts, transactionsCsv } from './money-extras';
import { PeopleCard } from './money-hand';
import { Btn, Panel, SubHeader } from './money-kit';
import { CaptureCard } from './money-spending';

export function MoneySettingsPage() {
  const { transactions, categories, accounts } = useMoney();
  const toast = useToast();
  const exportCsv = () => {
    const csv = transactionsCsv(transactions, categories, accounts, zone());
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `orvyn-money-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: `${transactions.length} payments saved`, body: 'A CSV that opens in any spreadsheet.' });
  };
  return (
    <>
      <SubHeader
        title="Money settings"
        back="/money?view=accounts"
        sub="How payments get here, and what ORVYN keeps for you."
        actions={
          <Btn onClick={exportCsv}>
            <Download size={16} aria-hidden />
            Export to a spreadsheet
          </Btn>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <CaptureCard />
          <PeopleCard />
          <Panel title="Accounts">
            <ManageAccounts />
          </Panel>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="Categories">
            <Categories />
          </Panel>
          <Panel
            title="What ORVYN learned"
            sub="Answers you gave once, used again. Remove one to be asked next time."
          >
            <Learned />
          </Panel>
        </div>
      </div>
    </>
  );
}
