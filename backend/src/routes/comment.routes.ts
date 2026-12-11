//src/routes/comment.routes.ts

import express from "express";
import { addComment, getCommentsByBlog, deleteComment } from "../controllers/comment.controller";
import { verifyToken } from "../middlewares";
import { requireAuth } from "../middlewares/requireAuth";

const router = express.Router();

router.post("/", verifyToken, requireAuth, addComment);
router.get("/:blogId", getCommentsByBlog);
router.delete("/:id", verifyToken, requireAuth, deleteComment);

export default router;