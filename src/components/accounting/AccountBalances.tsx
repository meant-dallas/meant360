'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { formatCurrency } from '@/lib/utils';
import { HiOutlineBuildingLibrary } from 'react-icons/hi2';

interface Account {
  id: string;
  name: string;
  openingBalance: string;
  openingBalanceDate: string | null;
  notes: string | null;
  currentExpectedStanding: number | null;
}

/**
 * Opening balance + "Current Expected Standing" (opening balance plus every
 * ledger transaction dated on/after the opening balance date for that
 * account) per bank/PayPal account — lets the treasurer see what the
 * balance *should* be based on the ledger, to compare against the real
 * statement. See /api/fin/accounts for how each account maps to ledger
 * providers.
 */
export default function AccountBalances() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [arOutstanding, setArOutstanding] = useState(0);
  const [apOutstanding, setApOutstanding] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [acctRes, overviewRes] = await Promise.all([
          fetch('/api/fin/accounts'),
          fetch(`/api/fin/overview?startDate=1970-01-01&endDate=${new Date().toISOString().slice(0, 10)}`),
        ]);
        const json = await acctRes.json();
        if (json.success) setAccounts(json.data);
        const overviewJson = await overviewRes.json();
        if (overviewJson.success) {
          setArOutstanding(overviewJson.data.arOutstanding ?? 0);
          setApOutstanding(overviewJson.data.apOutstanding ?? 0);
        }
      } catch {
        // best-effort — section just stays empty on failure
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) {
    return (
      <div className="card p-6 mb-6 animate-pulse">
        <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-40 mb-4" />
        <div className="h-16 bg-gray-200 dark:bg-gray-700 rounded" />
      </div>
    );
  }

  if (accounts.length === 0) {
    return (
      <div className="card p-6 mb-6">
        <h3 className="text-sm font-semibold mb-2 uppercase tracking-wide text-gray-600 dark:text-gray-400">Account Balances</h3>
        <p className="text-sm text-gray-500">
          No accounts set up yet. <Link href="/accounting/accounts" className="text-primary-600 dark:text-primary-400 font-semibold hover:underline">Add one</Link> to track opening balances and reconcile against the ledger.
        </p>
      </div>
    );
  }

  const totalOpening = accounts.reduce((sum, acc) => sum + Number(acc.openingBalance), 0);
  const totalStanding = accounts.reduce((sum, acc) => sum + (acc.currentExpectedStanding ?? Number(acc.openingBalance)), 0);
  const totalGrowth = totalStanding - totalOpening;

  return (
    <div className="card p-6 mb-6">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-gray-600 dark:text-gray-400">Account Balances</h3>
        <Link href="/accounting/accounts" className="text-xs text-primary-600 dark:text-primary-400 font-semibold hover:underline">
          Manage accounts
        </Link>
      </div>

      {/* Total across all accounts — opening sum vs. expected-standing sum,
          so the overall org-wide growth is visible at a glance alongside
          the per-account breakdown below. AR/AP are money that hasn't
          actually moved yet (owed to us / owed by us) — shown separately
          rather than folded into any one account's balance, then combined
          into one "incl. pending AR/AP" figure for the full picture. */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 mb-6 pb-6 border-b border-gray-200 dark:border-gray-700">
        <div>
          <div className="text-xs text-gray-500 uppercase tracking-wide">Total Opening Balance</div>
          <div className="text-xl font-bold text-gray-900 dark:text-gray-100">{formatCurrency(totalOpening)}</div>
        </div>
        <div>
          <div className="text-xs text-gray-500 uppercase tracking-wide">Total Current Expected Standing</div>
          <div className="text-xl font-bold text-gray-900 dark:text-gray-100">{formatCurrency(totalStanding)}</div>
        </div>
        <div>
          <div className="text-xs text-gray-500 uppercase tracking-wide">Total Expected Growth</div>
          <div className={`text-xl font-bold ${totalGrowth >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
            {totalGrowth >= 0 ? '+' : ''}{formatCurrency(totalGrowth)}
          </div>
        </div>
        <div>
          <div className="text-xs text-gray-500 uppercase tracking-wide">Pending Receivable / Payable</div>
          <div className="text-sm font-semibold">
            <span className="text-amber-600 dark:text-amber-400">+{formatCurrency(arOutstanding)}</span>
            {' / '}
            <span className="text-red-600 dark:text-red-400">-{formatCurrency(apOutstanding)}</span>
          </div>
        </div>
        <div>
          <div className="text-xs text-gray-500 uppercase tracking-wide">Growth incl. Pending AR/AP</div>
          <div className={`text-xl font-bold ${totalGrowth + arOutstanding - apOutstanding >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
            {totalGrowth + arOutstanding - apOutstanding >= 0 ? '+' : ''}{formatCurrency(totalGrowth + arOutstanding - apOutstanding)}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {accounts.map((acc) => {
          const opening = Number(acc.openingBalance);
          const standing = acc.currentExpectedStanding;
          const delta = standing != null ? standing - opening : null;
          return (
            <div key={acc.id} className="p-4 rounded-lg bg-gray-50 dark:bg-gray-800/50">
              <div className="flex items-center gap-2 mb-2">
                <HiOutlineBuildingLibrary className="w-4 h-4 text-gray-400" />
                <span className="font-semibold text-gray-900 dark:text-gray-100">{acc.name}</span>
              </div>
              <div className="text-xs text-gray-500 uppercase tracking-wide">Opening Balance</div>
              <div className="text-sm font-medium text-gray-700 dark:text-gray-300">
                {formatCurrency(opening)}
                {acc.openingBalanceDate && (
                  <span className="text-xs text-gray-400 font-normal ml-1">
                    as of {new Date(acc.openingBalanceDate).toLocaleDateString()}
                  </span>
                )}
              </div>
              <div className="text-xs text-gray-500 uppercase tracking-wide mt-2">Current Expected Standing</div>
              {standing != null ? (
                <>
                  <div className="text-xl font-bold text-gray-900 dark:text-gray-100">{formatCurrency(standing)}</div>
                  <div className={`text-xs ${delta! >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                    {delta! >= 0 ? '+' : ''}{formatCurrency(delta!)} from ledger activity
                  </div>
                </>
              ) : (
                <div className="text-sm text-gray-400 italic">Set an opening balance date to track this</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
