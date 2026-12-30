import { prisma } from '@/lib/db';
import { memberRepository, settingRepository } from '@/repositories';

export interface RolloverEligibleMember {
  id: string;
  name: string;
  email: string;
  status: string;
  membershipType: string;
}

export interface RolloverRecord {
  year: number;
  ranAt: string;
  ranBy: string;
  count: number;
}

function membershipRolloverKey(year: number): string {
  return `membership_rollover_${year}`;
}

function parseRolloverRecord(json: string | null | undefined): RolloverRecord | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as RolloverRecord;
  } catch {
    return null;
  }
}

async function getRolloverStatus(year: number): Promise<RolloverRecord | null> {
  const value = await settingRepository.get(membershipRolloverKey(year));
  return parseRolloverRecord(value);
}

/**
 * Non-life members who haven't renewed for `year`: no MemberMembership row
 * for it yet, and not already in a "didn't renew" status (idempotent —
 * running this again after a prior rollover only picks up members who
 * still haven't renewed since then).
 */
async function findEligibleMembers(year: number): Promise<RolloverEligibleMember[]> {
  const rows = await prisma.member.findMany({
    where: {
      membershipType: { not: 'Life Member' },
      status: { notIn: ['Not Renewed', 'Expired'] },
      memberships: { none: { year: String(year) } },
    },
    select: { id: true, firstName: true, lastName: true, email: true, status: true, membershipType: true },
  });
  return rows.map((r) => ({
    id: r.id,
    name: `${r.firstName} ${r.lastName}`.trim(),
    email: r.email,
    status: r.status,
    membershipType: r.membershipType,
  }));
}

export const membershipRolloverService = {
  async previewRollover(year: number) {
    const [alreadyRan, eligible] = await Promise.all([getRolloverStatus(year), findEligibleMembers(year)]);
    return { year, alreadyRan, eligible };
  },

  async runRollover(year: number, performedBy: string): Promise<RolloverRecord> {
    // Recomputed fresh here rather than trusting a client-held preview list —
    // keeps this safe to re-run even if membership data changed since the
    // preview was fetched (e.g. someone renewed in the meantime).
    const eligible = await findEligibleMembers(year);
    const ids = eligible.map((m) => m.id);
    const now = new Date().toISOString();
    const count = await memberRepository.bulkUpdateStatus(ids, 'Not Renewed', now);

    const record: RolloverRecord = { year, ranAt: now, ranBy: performedBy, count };
    await settingRepository.upsert(membershipRolloverKey(year), JSON.stringify(record), performedBy);
    return record;
  },
};

export { membershipRolloverKey };
