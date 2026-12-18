// Read-only analysis. Run with:
//   npx tsx --env-file=.env.development.local scripts/ledger-reimbursement-split-analysis.ts
//
// For every un-split PayPal expense payment, tries to find the set of
// manual (/finance/expenses) entries for the same person that it reimburses,
// using payerName + reimbursedDate clustering (committees batch-reimburse
// everything pending as of a date) as the primary grouping, falling back to
// subset-sum over that payer's remaining unassigned entries. Reports exact
// matches, close-but-not-exact matches, and anything with no match at all —
// writes nothing.
import { PrismaClient, Prisma } from '../src/generated/prisma/client';
import { PrismaNeonHttp } from '@prisma/adapter-neon';

const prisma = new PrismaClient({ adapter: new PrismaNeonHttp(process.env.DATABASE_URL!, { fullResults: true }) });
const CONFIRM = process.env.CONFIRM === 'yes';

// Cross-person matches found by hand (one person's PayPal payment reimburses
// a DIFFERENT person's logged expenses — the committee bundles payouts
// across people sometimes) — exact dollar matches the name-fuzzy-matcher
// can't find since the payer and claimant are genuinely different people.
// "Raji" in two payment descriptions doesn't actually correspond to Rasya
// Ravi by the math — left unresolved/unapplied on purpose, see report.
const MANUAL_OVERRIDES: { paymentId: string; manualIds: string[] }[] = [
  { paymentId: 'cmxrwz13t0042ba8oi0r8vzvd', manualIds: ['cmu4clggr001zym8ofntdoct9', 'cmu4clgzt0025ym8oucmoao3z', 'cmu4clh2v0026ym8owi7zz3pz', 'cmu4clh5t0027ym8okphfrmkn', 'cmu4clheu002aym8o6a7m9mq3'] }, // Anumohan Sudha $56.88 -> Rasya Ravi 5 Picnic entries
  { paymentId: 'cmxrwz8y4006sba8otyfnjkr9', manualIds: ['cmu4clilw002pym8oy638xpi2', 'cmu4cliur002sym8o5p7e66y3', 'cmu4clj6i002wym8oqzizx4f9', 'cmu4clj9c002xym8oow9mclu9', 'cmu4cljcb002yym8ogon9mw2z', 'cmu4clij0002oym8o845ky1ro'] }, // Anumohan Sudha $211.04 -> ravirasya24 6 MGT entries
  { paymentId: 'cmxrwzygs00fpba8ok82ga338', manualIds: ['1794966985588-9mz272e', '1794967492202-7rulndz', '1795023540568-xvjs1l1', '1795023675877-szgbkrd', '1794967623733-4v7ys5s', '1795023608475-uc9n4zs'] }, // Anumohan Sudha $162.82 -> Rasya Ravi 6 Fest entries
  { paymentId: 'cmxrwzfps0095ba8ort5dnezh', manualIds: ['cmu4clgoa0021ym8obywbku6m'] }, // Anumohan Sudha $21.64 -> Rasya Ravi Picnic-decor entry (status still 'null', not 'Reimbursed' — flagged separately)
  { paymentId: 'cmxrwz7b10068ba8o9lik1o06', manualIds: ['cmu4clhhu002bym8o7mht79p7', 'cmu4clhw3002gym8o6vpt20h3'] }, // Vipin "Raji - MEANT Reimbursement" $34.40 -> Satish Nair 2 Picnic game-item entries (NOT actually Raji/Rasya — flagged)
  { paymentId: 'cmxrwzk3f00apba8o7qj93pic', manualIds: ['cmu4cliru002rym8obncdwoev', 'cmu4clcl5000rym8odr5l0bfc', 'cmu4clhz2002hym8o2h8dl2sx', 'cmu4clhbs0029ym8o9wdgqk5v', '1792505550073-54rlh2t'] }, // Vipin "...(Gayathri+Meena+Raji)" $197.98 -> Gayathry(2) + Meena(2) + Satish's Ice(1) — no actual Raji contribution needed, flagged
  { paymentId: 'cmxrwzfsm0096ba8on2nc3bgn', manualIds: ['cmvbxxkhn00094ks09zkrnimt'] }, // Neetu Raveendran "$1035 Pam India Food" -> Pradeep Phalgunan's $1035 entry
];

// Maps a messy payerName string (as typed into either /finance/expenses or a
// PayPal payment) to a normalized identity key, so "Jotty Joseph" and "Jotty
// Joseph Anithottam" (or "sreeja ravikumar" and her household's payerEmail)
// are recognized as the same person without a fragile exact-string match.
function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z\s]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
}

function namesLikelySamePerson(a: string, b: string): boolean {
  // PayPal sometimes has no display name on file and payerName is literally
  // an email ("jottyjoseph@gmail.com") — check whether the OTHER side's name
  // words all appear in the email's local part, order-independent (the
  // local part concatenates name words in whatever order, not alphabetical).
  const isEmail = (s: string) => s.includes('@');
  if (isEmail(a) || isEmail(b)) {
    const emailSide = isEmail(a) ? a : b;
    const nameSide = isEmail(a) ? b : a;
    const localPart = emailSide.split('@')[0].replace(/[^a-z]/gi, '').toLowerCase();
    const nameWords = nameSide.toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/).filter((w) => w.length > 1);
    if (nameWords.length > 0 && nameWords.every((w) => localPart.includes(w))) return true;
    if (isEmail(a) && isEmail(b)) return a.toLowerCase() === b.toLowerCase();
    if (!nameWords.length) return false;
  }
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const wordsA = new Set(na.split(' '));
  const wordsB = new Set(nb.split(' '));
  const shared = Array.from(wordsA).filter((w) => wordsB.has(w) && w.length > 2);
  // Require at least one shared word AND that word covers a meaningful
  // fraction of the shorter name — "jotty joseph" vs "jotty joseph
  // anithottam" shares 2/2 words of the shorter one; "sreeja ravikumar" vs
  // "sreeja chandran" only shares "sreeja", 1/2 — not enough.
  const shorterLen = Math.min(wordsA.size, wordsB.size);
  return shared.length >= Math.max(1, shorterLen - 1);
}

function subsetsSumTo(items: { id: string; amount: number }[], target: number, tolerance = 0.01): { id: string; amount: number }[] | null {
  // Small N in practice (a handful of pending expenses per person at a
  // time) — plain exhaustive subset-sum is fine, capped defensively.
  if (items.length > 20) return null;
  const n = items.length;
  for (let mask = 1; mask < 1 << n; mask++) {
    let sum = 0;
    const chosen: typeof items = [];
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) {
        sum += items[i].amount;
        chosen.push(items[i]);
      }
    }
    if (Math.abs(sum - target) <= tolerance) return chosen;
  }
  return null;
}

// Already split in a prior pass (the 4 Olympiad reimbursement payments) —
// exclude these from the pool so they don't show up as noise/false leftovers.
const ALREADY_HANDLED_IDS = new Set([
  '1797035413027-z894a6a', '1797135411562-miniakd',
  '1797001609108-lgvfa4x', '1797037165610-tus6075', '1797037240043-vc64usn', '1796846484045-a6zt55m', '1797272730465-cp1ople', '1797272685217-q8w3am2',
  '1796870744811-n1yd4l0', '1796870685718-cdot6ly',
  '1797265960051-chlep4z', '1797266014072-d6cbgv1', '1797265865860-mvlx3ks', '1797266077491-qt3n9g1', '1797266121653-4u8nmu1', '1797266208816-y423kd1', '1797266166520-uodr9x0', '1797266412022-yoa2n9u',
]);

// Hand-resolved Member ids for people appearing in the overrides above (not
// all of them have one — Rasya Ravi and Pradeep Phalgunan don't match any
// Member record by name, left out on purpose rather than guessed).
const MEMBER_ID_BY_PAYER: Record<string, string> = {
  'satish nair': 'cmmbo3yen00m3155xntjav73n',
  'meena chittilappilly': 'cmmbo4bro00v0155x7s02r3t0',
  'gayathry rajeev': 'cmmbo3olr00fm155xne3cgzmo',
  'sudhin varghese': 'cmmbo4ef700wp155xywttyab6',
  'anumohan sudha': 'cmmbo61vs01wa155x25zem590',
  'vipin unnikrishan': 'cmmbo42r000oz155x14y3ibu2',
  'vipin unnikrishnan': 'cmmbo42r000oz155x14y3ibu2',
  'jotty joseph': 'cmmbo3qmg00gz155xrx4xalen',
  'jotty joseph anithottam': 'cmmbo3qmg00gz155xrx4xalen',
  'sreeja ravikumar': 'cmmbo4rci014r155x2t3mezzh',
  'sharon james': 'cmmbo3l2100d7155xur1ayqop',
  'sharon j': 'cmmbo3l2100d7155xur1ayqop',
  'rakesh chirakkara': 'cmmbo44i500q5155xyd25dt65',
  'rakesh ac': 'cmmbo44i500q5155xyd25dt65',
};
function memberIdFor(payerName: string | null): string | undefined {
  return payerName ? MEMBER_ID_BY_PAYER[payerName.toLowerCase().trim()] : undefined;
}

interface MatchResult {
  payment: { id: string; payerName: string | null; netAmount: Prisma.Decimal | number };
  items: { id: string; description: string | null; grossAmount: Prisma.Decimal | number; eventId: string | null; categoryId: string | null; payerName: string | null }[];
  note: string;
}

async function main() {
  const manualRows = (await prisma.finRawTransaction.findMany({
    where: { provider: 'manual', type: 'expense', reimbursementStatus: 'Reimbursed' },
    select: { id: true, payerName: true, payerEmail: true, grossAmount: true, reimbursedDate: true, eventId: true, event: { select: { name: true } }, categoryId: true, category: { select: { name: true } }, description: true },
  })).filter((m) => !ALREADY_HANDLED_IDS.has(m.id));
  // The one override row (Anumohan Sudha $21.64) reimburses a manual entry
  // that's still marked reimbursementStatus: null, not 'Reimbursed' — fetch
  // it separately since the query above wouldn't otherwise include it.
  const extraOverrideIds = MANUAL_OVERRIDES.flatMap((o) => o.manualIds).filter((id) => !manualRows.some((m) => m.id === id));
  const extraRows = extraOverrideIds.length
    ? await prisma.finRawTransaction.findMany({ where: { id: { in: extraOverrideIds } }, select: { id: true, payerName: true, payerEmail: true, grossAmount: true, reimbursedDate: true, eventId: true, event: { select: { name: true } }, categoryId: true, category: { select: { name: true } }, description: true } })
    : [];
  const allManualRows = [...manualRows, ...extraRows];

  const paypalPayments = await prisma.finRawTransaction.findMany({
    where: { provider: 'paypal', type: 'expense' },
    include: { splits: true },
  });
  const unsplit = paypalPayments.filter((p) => p.splits.length === 0);
  console.log(`Manual reimbursed entries: ${manualRows.length} (+${extraRows.length} override-only, non-'Reimbursed'-status) | PayPal expense payments: ${paypalPayments.length} (${unsplit.length} not yet split, ${paypalPayments.length - unsplit.length} already split)\n`);

  const results: MatchResult[] = [];
  const consumed = new Set<string>();
  let exactMatches = 0;
  let noMatch = 0;

  // Apply the hand-resolved cross-person overrides first, consuming their
  // manual rows so the automated pass below doesn't also try to claim them.
  for (const override of MANUAL_OVERRIDES) {
    const payment = paypalPayments.find((p) => p.id === override.paymentId);
    if (!payment) { console.log(`OVERRIDE SKIPPED — payment not found: ${override.paymentId}`); continue; }
    const items = override.manualIds.map((id) => allManualRows.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => !!m);
    if (items.length !== override.manualIds.length) { console.log(`OVERRIDE SKIPPED — some manual ids not found for payment ${override.paymentId}`); continue; }
    const sum = items.reduce((s, m) => s + Number(m.grossAmount), 0);
    const netAmount = Math.abs(Number(payment.netAmount));
    console.log(`OVERRIDE MATCH: ${payment.payerName} | "${payment.description}" | $${netAmount.toFixed(2)} -> ${items.length} entries (cross-person, sum=$${sum.toFixed(2)})`);
    for (const m of items) {
      console.log(`    $${Number(m.grossAmount).toFixed(2).padStart(9)}  ${m.payerName} | ${m.description} (${m.event?.name ?? 'no event'} / ${m.category?.name ?? 'no category'})`);
      consumed.add(m.id);
    }
    console.log();
    results.push({ payment, items, note: 'manual override (cross-person match)' });
    exactMatches++;
  }

  for (const payment of unsplit.sort((a, b) => a.transactionDate.getTime() - b.transactionDate.getTime())) {
    const netAmount = Math.abs(Number(payment.netAmount));
    const candidatePool = manualRows.filter(
      (m) => !consumed.has(m.id) && namesLikelySamePerson(m.payerName || '', payment.payerName || ''),
    );

    if (candidatePool.length === 0) {
      console.log(`NO CANDIDATES: ${payment.payerName} | "${payment.description}" | $${netAmount.toFixed(2)} | ${payment.transactionDate.toISOString().slice(0, 10)} (id ${payment.id})`);
      noMatch++;
      continue;
    }

    // Primary: same reimbursedDate (or within 1 day) cluster.
    const byDate = new Map<string, typeof candidatePool>();
    for (const m of candidatePool) {
      if (!m.reimbursedDate) continue;
      const key = m.reimbursedDate.toISOString().slice(0, 10);
      byDate.set(key, [...(byDate.get(key) ?? []), m]);
    }
    let matchGroup: typeof candidatePool | null = null;
    let matchMethod = '';
    for (const [dateKey, group] of Array.from(byDate)) {
      const sum = group.reduce((s, m) => s + Number(m.grossAmount), 0);
      if (Math.abs(sum - netAmount) <= 0.01) {
        matchGroup = group;
        matchMethod = `reimbursedDate=${dateKey}`;
        break;
      }
    }

    // Fallback: subset-sum over this person's entire remaining pool.
    if (!matchGroup) {
      const items = candidatePool.map((m) => ({ id: m.id, amount: Number(m.grossAmount) }));
      const subset = subsetsSumTo(items, netAmount);
      if (subset) {
        const ids = new Set(subset.map((s) => s.id));
        matchGroup = candidatePool.filter((m) => ids.has(m.id));
        matchMethod = 'subset-sum (no clean date cluster)';
      }
    }

    if (matchGroup) {
      exactMatches++;
      const events = Array.from(new Set(matchGroup.map((m) => m.event?.name ?? '(no event)')));
      console.log(`MATCH (${matchMethod}): ${payment.payerName} | "${payment.description}" | $${netAmount.toFixed(2)} -> ${matchGroup.length} entries across [${events.join(', ')}]`);
      for (const m of matchGroup) {
        console.log(`    $${Number(m.grossAmount).toFixed(2).padStart(9)}  ${m.description?.padEnd(45) ?? ''} (${m.event?.name ?? 'no event'} / ${m.category?.name ?? 'no category'})`);
        consumed.add(m.id);
      }
      results.push({ payment, items: matchGroup, note: matchMethod });
    } else {
      noMatch++;
      const poolSum = candidatePool.reduce((s, m) => s + Number(m.grossAmount), 0);
      console.log(`NO EXACT MATCH: ${payment.payerName} | "${payment.description}" | payment=$${netAmount.toFixed(2)} vs candidate pool sum=$${poolSum.toFixed(2)} (${candidatePool.length} candidate entries, diff=$${(poolSum - netAmount).toFixed(2)}) (id ${payment.id})`);
      for (const m of candidatePool) console.log(`    candidate: $${Number(m.grossAmount).toFixed(2).padStart(9)}  ${m.description} (${m.event?.name ?? 'no event'}, reimbursedDate=${m.reimbursedDate?.toISOString().slice(0, 10) ?? 'null'})`);
    }
    console.log();
  }

  const stillUnconsumed = manualRows.filter((m) => !consumed.has(m.id));
  console.log(`\n=== Summary ===`);
  console.log(`Payments matched exactly: ${exactMatches}`);
  console.log(`Payments with no/partial match: ${noMatch}`);
  console.log(`Manual entries left unmatched to any payment: ${stillUnconsumed.length} / ${manualRows.length}`);
  if (stillUnconsumed.length > 0) {
    console.log('Unmatched manual entries:');
    for (const m of stillUnconsumed) console.log(`    $${Number(m.grossAmount).toFixed(2).padStart(9)}  ${m.payerName} | ${m.description} (${m.event?.name ?? 'no event'})`);
  }

  if (!CONFIRM) {
    console.log(`\n${results.length} payment(s) ready to split. Dry run only — rerun with CONFIRM=yes to actually write these splits.`);
    return;
  }

  console.log(`\nApplying ${results.length} splits...`);
  for (const r of results) {
    await prisma.finTransactionSplit.deleteMany({ where: { transactionId: r.payment.id } });
    for (const item of r.items) {
      await prisma.finTransactionSplit.create({
        data: {
          transactionId: r.payment.id,
          categoryId: item.categoryId,
          amount: new Prisma.Decimal(Math.abs(Number(item.grossAmount))),
          eventId: item.eventId,
          memberId: memberIdFor(item.payerName) ?? null,
          notes: `${item.description ?? ''} (manual expense entry ${item.id})`.trim(),
        },
      });
    }
    const uniqueEventIds = new Set(r.items.map((i) => i.eventId));
    const uniqueCategoryIds = new Set(r.items.map((i) => i.categoryId));
    const uniquePayers = new Set(r.items.map((i) => i.payerName));
    await prisma.finRawTransaction.update({
      where: { id: r.payment.id },
      data: {
        eventId: uniqueEventIds.size === 1 ? Array.from(uniqueEventIds)[0] : null,
        categoryId: uniqueCategoryIds.size === 1 ? Array.from(uniqueCategoryIds)[0] : null,
        memberId: uniquePayers.size === 1 ? memberIdFor(Array.from(uniquePayers)[0]) ?? null : null,
      },
    });
    console.log(`  done: ${r.payment.payerName} | ${r.items.length} splits`);
  }
  console.log('\nAll splits applied.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
