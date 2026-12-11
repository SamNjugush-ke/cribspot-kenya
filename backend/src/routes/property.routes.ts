// backend/src/routes/property.routes.ts
import express from "express";
import multer from "multer";

import {
  getAllProperties,
  getPropertyById,
  getAreaSuggestions,
  createProperty,
  deleteProperty,
  getPropertyDetails,
  getSimilarProperties,
  updateProperty,
  getPublishedProperties,
  publishProperty,
  changePropertyStatus,
  getMyProperties,
  getPropertyStatsByCounty,
  getPropertyStatsByConstituency,
  uploadPropertyImage,
  removePropertyImage,
  revealListerContact,
  featureProperty,
  unfeatureProperty,
  getMyContactReveals,
} from "../controllers/property.controller";

import { verifyToken } from "../middlewares/verifyToken";
import { requireAuth } from "../middlewares/requireAuth";
import { optionalVerifyToken } from "../middlewares/optionalVerifyToken";
import { validate } from "../middlewares/validate";
import { ContactRevealBodySchema, ContactRevealParamsSchema } from "../modules/properties/contactReveal.schemas";
import { CreateListingBodySchema, UpdateListingBodySchema, validateListingBody } from "../modules/properties/property.schemas";

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

/**
 * PUBLIC ROUTES (READ-ONLY)
 * Order matters: specific routes before "/:id"
 */
router.get("/published", getPublishedProperties);
router.get("/stats/counties", getPropertyStatsByCounty);
router.get("/stats/constituencies", getPropertyStatsByConstituency);
router.get("/areas", getAreaSuggestions);
router.get("/", optionalVerifyToken, getAllProperties);

/**
 * AUTHENTICATED ROUTES (OWNER-SCOPED)
 */
router.get("/mine", verifyToken, requireAuth, getMyProperties);
router.get("/mine/contact-reveals", verifyToken, requireAuth, getMyContactReveals);

// Must come after /mine
router.get("/:id/details", optionalVerifyToken, getPropertyDetails);
router.get("/:id/similar", optionalVerifyToken, getSimilarProperties);
router.get("/:id", optionalVerifyToken, getPropertyById);

// Masked lister contact (T-033, §16.8): no sign-in needed; rate-limited in the service.
router.post(
  "/:id/contact-reveal",
  optionalVerifyToken,
  validate({ params: ContactRevealParamsSchema, body: ContactRevealBodySchema }),
  revealListerContact
);

// Owner writes are validated, bounded and stripped (T-039b).
router.post("/", verifyToken, requireAuth, validateListingBody(CreateListingBodySchema), createProperty);
router.patch("/:id", verifyToken, requireAuth, validateListingBody(UpdateListingBodySchema), updateProperty);
router.patch("/:id/publish", verifyToken, requireAuth, publishProperty);
router.patch("/:id/status", verifyToken, requireAuth, changePropertyStatus);
// Featuring uses a featured allowance (T-035).
router.post("/:id/feature", verifyToken, requireAuth, featureProperty);
router.post("/:id/unfeature", verifyToken, requireAuth, unfeatureProperty);
router.delete("/:id", verifyToken, requireAuth, deleteProperty);

/**
 * IMAGES
 */
router.post("/:id/images", verifyToken, requireAuth, upload.single("file"), uploadPropertyImage);
router.delete("/:id/images/:imageId", verifyToken, requireAuth, removePropertyImage);

export default router;