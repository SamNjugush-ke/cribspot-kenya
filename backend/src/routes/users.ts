import { Router } from "express";
import prisma from "../utils/prisma";
import { changeMyPassword, deactivateMe, updateMyProfile } from "../controllers/user.controller";
import { legacyValidate } from "../lib/http/legacyValidate";
import { ChangePasswordBodySchema, DeactivateBodySchema } from "../modules/docs/remaining.docs";
import { verifyToken } from "../middlewares/verifyToken";
import { requireAuth } from "../middlewares/requireAuth";
import { requirePermission } from "../middlewares/requirePermission";
import { Role } from "@prisma/client";
import { actorDbRole, PRIVILEGED_ROLES } from "../modules/admin/adminGuards";

const router = Router();

// GET /api/users?q=&role=  — T-032 (R-H3): user administration only (MANAGE_USERS; the only caller
// is the super-admin Access page). Admin accounts are listed only to a SUPER_ADMIN (T-030).
router.get("/", verifyToken, requireAuth, requirePermission("MANAGE_USERS"), async (req, res) => {
  const q = String(req.query.q || ""); const role = String(req.query.role || "");
  if (role && !Object.values(Role).includes(role as Role)) return res.status(400).json({ message: "Invalid role" });
  const isSuper = (await actorDbRole(req.user?.id)) === Role.SUPER_ADMIN;
  const where: any = {
    AND: [
      q ? { OR: [{ name:{contains:q, mode:"insensitive"} }, { email:{contains:q, mode:"insensitive"} }] } : {},
      role ? { role: role as any } : {},
      isSuper ? {} : { role: { notIn: [...PRIVILEGED_ROLES] } },
    ]
  };
  const users = await prisma.user.findMany({
    where,
    select: { id:true, name:true, email:true, role:true, createdAt:true },
    orderBy: { createdAt: "desc" }
  });
  res.json(users);
});

// The caller's own password and deactivation (T-042). Before "/:id".
router.post(
  "/me/password",
  verifyToken,
  requireAuth,
  legacyValidate({ body: ChangePasswordBodySchema }, { message: "Enter your current password and a new password of at least 10 characters." }),
  changeMyPassword
);
router.post("/me/deactivate", verifyToken, requireAuth, legacyValidate({ body: DeactivateBodySchema }, { message: "Enter your password to confirm." }), deactivateMe);

// PATCH /api/users/:id
router.patch("/:id", verifyToken, requireAuth, updateMyProfile);

export default router;
