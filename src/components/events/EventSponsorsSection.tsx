import type { PublicSponsor } from '@/types';

// Prominence scales with tier instead of a uniform grid: Platinum gets a
// full-width block in the brand accent, Gold gets named two-up tiles, and
// everything else (Silver/Bronze/untiered) is a compact logo-only grid.
const TIER_ORDER = ['Platinum', 'Gold', 'Silver', 'Bronze', ''] as const;
const TIER_SIZE: Record<string, 'lg' | 'md' | 'sm'> = {
  Platinum: 'lg', Gold: 'md', Silver: 'sm', Bronze: 'sm', '': 'sm',
};

function SponsorTierTile({ sponsor, size }: { sponsor: PublicSponsor; size: 'lg' | 'md' | 'sm' }) {
  const Wrapper = sponsor.website ? 'a' : 'div';
  const wrapperProps = sponsor.website
    ? { href: sponsor.website, target: '_blank', rel: 'noopener noreferrer' }
    : {};

  if (size === 'lg') {
    return (
      <Wrapper {...wrapperProps} className="flex items-center gap-3 p-4 rounded-xl no-underline" style={{ backgroundColor: 'var(--btn-color)' }}>
        <div className="w-10 h-10 rounded-lg bg-white/20 flex items-center justify-center overflow-hidden flex-shrink-0">
          {sponsor.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={sponsor.logoUrl} alt={sponsor.name} className="w-full h-full object-contain" />
          ) : (
            <span className="text-white font-bold text-sm">{sponsor.name.charAt(0)}</span>
          )}
        </div>
        <p className="text-sm font-bold text-white truncate">{sponsor.name}</p>
      </Wrapper>
    );
  }

  if (size === 'md') {
    return (
      <Wrapper {...wrapperProps} className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 bg-white no-underline min-w-0">
        {sponsor.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={sponsor.logoUrl} alt="" className="w-6 h-6 rounded object-contain flex-shrink-0" />
        ) : null}
        <p className="text-xs font-bold text-slate-900 truncate">{sponsor.name}</p>
      </Wrapper>
    );
  }

  return (
    <Wrapper {...wrapperProps} className="aspect-[16/9] rounded-lg border border-slate-200 bg-white flex items-center justify-center overflow-hidden no-underline">
      {sponsor.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={sponsor.logoUrl} alt={sponsor.name} className="w-full h-full object-contain p-1.5" />
      ) : (
        <span className="text-[10px] font-semibold text-slate-400">{sponsor.name.charAt(0)}</span>
      )}
    </Wrapper>
  );
}

// Sponsors are already tier+amount sorted server-side; group by tier here
// purely for layout (each tier gets its own size/grid), not re-sorting.
export function SponsorGroupList({ sponsors }: { sponsors: PublicSponsor[] }) {
  return (
    <div className="space-y-3">
      {TIER_ORDER.map((tier) => {
        const group = sponsors.filter((s) => (s.tier || '') === tier);
        if (group.length === 0) return null;
        const size = TIER_SIZE[tier];
        return (
          <div key={tier || 'untiered'}>
            {tier && <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide mb-2">{tier}</p>}
            <div className={size === 'lg' ? 'space-y-2' : size === 'md' ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-2 sm:grid-cols-4 gap-2'}>
              {group.map((s) => <SponsorTierTile key={s.id} sponsor={s} size={size} />)}
            </div>
          </div>
        );
      })}
    </div>
  );
}
