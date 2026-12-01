import { db } from '@/db';
import { auditLogs } from '@/db/schema';

export async function writePlatformAuditLog(input: {
  tenantId?: number | null;
  actorPlatformUserId?: number | null;
  actorMemberId?: number | null;
  actorLabel: string;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  targetLabel?: string | null;
  reason?: string | null;
  metadataJson?: Record<string, unknown> | null;
}): Promise<number> {
  const [res] = await db.insert(auditLogs).values({
    tenantId: input.tenantId ?? null,
    actorPlatformUserId: input.actorPlatformUserId ?? null,
    actorMemberId: input.actorMemberId ?? null,
    actorLabel: input.actorLabel.slice(0, 120),
    action: input.action.slice(0, 64),
    targetType: input.targetType ? input.targetType.slice(0, 64) : null,
    targetId: input.targetId ? input.targetId.slice(0, 64) : null,
    targetLabel: input.targetLabel ? input.targetLabel.slice(0, 120) : null,
    reason: input.reason ? input.reason.slice(0, 255) : null,
    metadataJson: input.metadataJson ?? null,
    createdAt: new Date(),
  });
  return Number(res.insertId);
}
