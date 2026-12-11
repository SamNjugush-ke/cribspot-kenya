import { Router } from "express";
import { legacyValidate } from "../lib/http/legacyValidate";
import * as M from "../modules/messaging/messaging.schemas";
import rateLimit from "express-rate-limit";
import { submitContactForm, validateContactEmail } from "../controllers/contact.controller";

const router = Router();

const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, message: "Too many contact requests. Please try again shortly." },
});

const validationLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { valid: false, message: "Too many email checks. Please try again shortly." },
});

router.post("/validate-email", validationLimiter, legacyValidate({ body: M.ContactEmailBodySchema }, { message: "Please enter a valid email address." }), validateContactEmail);
router.post("/", contactLimiter, legacyValidate({ body: M.ContactBodySchema }, { message: "Please keep each field within its length limit (message up to 10,000 characters)." }), submitContactForm);

export default router;
