import { StaffLoginClient, type StaffRosterItem } from '@/components/chat/StaffLoginClient';
import {
  loadTenantForLayout,
  toTenantPublicInfo,
} from '@/components/chat/server/tenant-server';
import { createTenantScope } from '@/lib/tenant-dal';

export const dynamic = 'force-dynamic';

export default async function TenantStaffLoginPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { tenant, settings } = await loadTenantForLayout(slug);

  if (!tenant || tenant.status !== 'active') {
    return null;
  }

  const publicInfo = toTenantPublicInfo(tenant, settings);
  let roster: StaffRosterItem[] = [];

  if (publicInfo.settings.staffLoginShowRoster) {
    const scope = createTenantScope(tenant.id);
    const [membersList, ranksList] = await Promise.all([
      scope.listMembers({ onlyRegistered: true, limit: 100 }),
      scope.listRanks(),
    ]);
    const ranksMap = new Map(ranksList.map((r) => [r.id, r]));

    roster = membersList
      .map((m) => {
        const rank = m.rankId ? ranksMap.get(m.rankId) : undefined;
        const notExpired = m.rankExpiresAt === null || m.rankExpiresAt > new Date();
        if (!rank || !notExpired || rank.weight < 50 || !m.isActive) {
          return null;
        }
        return {
          id: m.id,
          nickname: m.decoratedNick ?? m.nickname,
          rankNameAr: rank.nameAr,
          rankColor: rank.color,
          rankWeight: rank.weight,
          avatarMediaId: m.avatarMediaId,
        };
      })
      .filter((item): item is StaffRosterItem => item !== null)
      .sort((a, b) => b.rankWeight - a.rankWeight);
  }

  return <StaffLoginClient tenant={publicInfo} roster={roster} />;
}
