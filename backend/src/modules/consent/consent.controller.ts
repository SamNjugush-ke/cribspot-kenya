// D-34 (T-044): thin HTTP handlers over consent.service.
import { Request, Response } from "express";
import * as C from "./consent.service";
import { logger } from "../../lib/logger";

const GENERIC = "Check your inbox: we sent you a link to confirm.";

export async function subscribeNewsletter(req: Request, res: Response) {
  try {
    await C.requestNewsletter(req.body.email, req.body.interest);
  } catch (err) {
    logger.warn({ code: (err as { code?: string })?.code }, "[newsletter] subscribe failed");
  }
  return res.json({ message: GENERIC });
}

function confirmHandler(fn: (t: string) => Promise<C.ConsentResult>, done: string) {
  return async (req: Request, res: Response) => {
    const r = await fn(String(req.body.token));
    if (r !== "CONFIRMED") return res.status(400).json({ message: "This link is invalid or has expired.", code: "INVALID_OR_EXPIRED" });
    return res.json({ message: done });
  };
}

function unsubscribeHandler(fn: (t: string) => Promise<boolean>, done: string) {
  return async (req: Request, res: Response) => {
    const token = String(req.body?.token ?? req.query?.token ?? "");
    if (token.length < 16 || token.length > 200) return res.status(400).json({ message: "This unsubscribe link is not valid." });
    if (!(await fn(token))) return res.status(404).json({ message: "This unsubscribe link is not valid." });
    return res.json({ message: done });
  };
}

export const confirmNewsletter = confirmHandler(C.confirmNewsletter, "You are subscribed to the CribSpot newsletter.");
export const unsubscribeNewsletter = unsubscribeHandler(C.unsubscribeNewsletter, "You have been unsubscribed from the newsletter.");
export const confirmAlert = confirmHandler(C.confirmAlert, "Your listing alert is active.");
export const unsubscribeAlert = unsubscribeHandler(C.unsubscribeAlert, "Your listing alert has been stopped.");

export async function createAlert(req: Request, res: Response) {
  try {
    const { email, ...criteria } = req.body;
    const alert = await C.requestAlert(email, criteria, req.user?.id);
    return res.status(201).json({ message: GENERIC, alert });
  } catch {
    return res.status(500).json({ message: "Failed to create alert" });
  }
}
