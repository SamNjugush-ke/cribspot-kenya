//backend/src/controllers/alert.controller.ts
// Admin side of listing alerts (T-052, R-M8). Creating, confirming and stopping alerts: modules/consent (D-34, T-044).
import { Request, Response } from "express";
import prisma from "../utils/prisma";
import { serverError } from "../lib/http/serverError";
import { pageOf, setTotal } from "../lib/http/paging";
import { sendLocationAlert } from "../modules/consent/consent.service";
import { auditLog } from "../utils/audit";

// GET /api/alerts — subscriptions for administration (never the confirmation or unsubscribe tokens).
export const getAllAlerts = async (req: Request, res: Response) => {
  try {
    const { take, skip } = pageOf(req, { def: 100, max: 500 });
    const [alerts, total] = await Promise.all([
      prisma.alert.findMany({
        orderBy: { createdAt: "desc" },
        take,
        skip,
        select: {
          id: true,
          email: true,
          location: true,
          minPrice: true,
          maxPrice: true,
          propertyType: true,
          createdAt: true,
          confirmedAt: true,
          unsubscribedAt: true,
        },
      }),
      prisma.alert.count(),
    ]);
    setTotal(res, total);
    res.json(
      alerts.map((a) => ({ ...a, status: a.unsubscribedAt ? "UNSUBSCRIBED" : a.confirmedAt ? "CONFIRMED" : "PENDING" }))
    );
  } catch (err) {
    serverError(res, "Failed to fetch alerts", err);
  }
};

// POST /api/alerts/send — emails confirmed subscribers of a location, one email each (audited).
export const sendAlertNotification = async (req: Request, res: Response) => {
  try {
    const { message, location } = req.body as { message: string; location: string };
    const result = await sendLocationAlert(location, message);
    if (result.recipients === 0) {
      return res.status(404).json({ message: "No confirmed alerts for this location" });
    }
    await auditLog(req, { action: "ALERTS_SENT", targetType: "ALERT", metadata: { location, recipients: result.recipients, failed: result.failed } });
    res.json({ message: `Alert sent to ${result.recipients - result.failed} of ${result.recipients} subscribers for ${location}`, ...result });
  } catch (err) {
    serverError(res, "Failed to send alerts", err);
  }
};
