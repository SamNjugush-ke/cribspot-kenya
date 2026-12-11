// D-34 (T-044): /api/newsletter
import { Router } from "express";
import { accountLimiter } from "../../middlewares/rateLimit";
import { legacyValidate } from "../../lib/http/legacyValidate";
import { ConsentTokenBodySchema, NewsletterSubscribeBodySchema } from "../docs/remaining.docs";
import { confirmNewsletter, subscribeNewsletter, unsubscribeNewsletter } from "./consent.controller";

const router = Router();
router.post("/subscribe", accountLimiter, legacyValidate({ body: NewsletterSubscribeBodySchema }, { message: "Please enter a valid email address." }), subscribeNewsletter);
router.post("/confirm", legacyValidate({ body: ConsentTokenBodySchema }, { message: "This link is invalid or has expired." }), confirmNewsletter);
router.post("/unsubscribe", unsubscribeNewsletter);
export default router;
