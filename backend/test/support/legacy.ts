// W6: before pay now went through CribSpot, a PAY_NOW booking used the host's own payment methods and a manual
// reference (PAYMENT_SUBMITTED). That path remains for bookings already in flight; these tests set a freshly
// accepted booking up the way such a booking looks (not collected by CribSpot, methods snapshotted).
import { snapshotMethods } from "../../src/modules/stays/paymentMethods";
import { prisma } from "./db";

export async function legacyPayNow(reservationId: string) {
  const r = await prisma.reservation.findUniqueOrThrow({ where: { id: reservationId } });
  const methods = await snapshotMethods(prisma as never, r.hostId);
  await prisma.reservation.update({
    where: { id: reservationId },
    data: { collectedViaCribSpot: false, platformFeeKes: null, hostNetKes: null, feeScheduleId: null, releaseAt: null, paymentInstructions: JSON.parse(JSON.stringify(methods)) },
  });
}
