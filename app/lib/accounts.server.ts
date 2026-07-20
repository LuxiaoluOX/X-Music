import type { Prisma, UserStatus } from "@prisma/client";
import { db } from "./db.server";
import { revokeAllUserSessions } from "./session.server";
import { WorkspaceServiceError } from "./workspace.server";

type AccountStatusAuditMetadata = Pick<
  Prisma.AuditLogUncheckedCreateInput,
  "ipAddress" | "userAgent"
>;

export async function updatePlatformAccountStatus(input: {
  userId: string;
  status: UserStatus;
  actorId: string;
  workspaceId: string;
  auditMetadata: AccountStatusAuditMetadata;
}) {
  if (input.userId === input.actorId && input.status !== "ACTIVE") {
    throw new WorkspaceServiceError("You cannot suspend your own account.");
  }

  return db.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: input.userId } });
    if (!user) throw new WorkspaceServiceError("Account not found.");

    if (input.status !== "ACTIVE") {
      const platform = await tx.workspace.findFirst({ where: { type: "PLATFORM" } });
      if (platform) {
        const isOwner = await tx.workspaceMembership.findFirst({
          where: {
            workspaceId: platform.id,
            userId: input.userId,
            status: "ACTIVE",
            roles: { some: { role: { systemKey: "OWNER" } } },
          },
        });
        if (isOwner) {
          const otherOwners = await tx.workspaceMembership.count({
            where: {
              workspaceId: platform.id,
              status: "ACTIVE",
              userId: { not: input.userId },
              roles: { some: { role: { systemKey: "OWNER" } } },
            },
          });
          if (otherOwners === 0) {
            throw new WorkspaceServiceError("The last platform owner cannot be suspended.");
          }
        }
      }
    }

    const updatedUser = await tx.user.update({
      where: { id: user.id },
      data: { status: input.status },
    });
    if (input.status !== "ACTIVE") {
      await revokeAllUserSessions(user.id, tx);
    }
    await tx.auditLog.create({
      data: {
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        action: "account.status_updated",
        targetType: "User",
        targetId: user.id,
        beforeState: { status: user.status },
        afterState: { status: input.status },
        ...input.auditMetadata,
      },
    });
    return updatedUser;
  });
}
