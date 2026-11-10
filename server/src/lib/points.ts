import { prisma } from "./prisma";
import { tierForPoints } from "./tiers";

interface AwardOptions {
  storeId?: string;
  // Purchase amount the points were computed from (store-registered purchases only).
  amountSpent?: number;
}

// Adds points atomically (safe under concurrent requests) and keeps the tier in sync.
export async function awardPoints(userId: string, amount: number, description: string, options: AwardOptions = {}) {
  const { storeId, amountSpent } = options;
  return prisma.$transaction(async (tx) => {
    await tx.pointsTransaction.create({
      data: { userId, amount, type: "EARN", description, storeId, amountSpent },
    });
    const user = await tx.user.update({
      where: { id: userId },
      data: { points: { increment: amount } },
    });
    const tier = tierForPoints(user.points);
    if (tier !== user.tier) {
      await tx.user.update({ where: { id: userId }, data: { tier } });
    }
    return { points: user.points, tier };
  });
}
