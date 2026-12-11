// T-045 (D-35): blog Trash/Restore with soft delete; trashed posts are hidden from the public.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { prisma, truncateAll } from "./support/db";

const app = createApp();
let admin: string, editor: string, postId: string;

beforeEach(async () => {
  await truncateAll();
  const a = await prisma.user.create({ data: { name: "A", email: "a@blog.cribspot.test", password: "x", role: "ADMIN" } });
  const e = await prisma.user.create({ data: { name: "E", email: "e@blog.cribspot.test", password: "x", role: "EDITOR" } });
  admin = `Bearer ${generateToken({ id: a.id, role: "ADMIN" })}`;
  editor = `Bearer ${generateToken({ id: e.id, role: "EDITOR" })}`;
  const post = await prisma.blog.create({ data: { title: "Moving to Nairobi", slug: "moving-to-nairobi", authorId: e.id, published: true, publishedAt: new Date(), contentHtml: "<p>Hi</p>" } });
  postId = post.id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("blog Trash/Restore", () => {
  it("trash hides the post from the public and lists it under Trash; restore brings it back as a draft", async () => {
    expect((await request(app).post(`/api/blogs/${postId}/trash`).set("Authorization", editor)).status).toBe(403);
    const t = await request(app).post(`/api/blogs/${postId}/trash`).set("Authorization", admin);
    expect(t.status).toBe(200);
    expect(t.body.blog).toMatchObject({ published: false });
    expect(t.body.blog.deletedAt).toBeTruthy();
    expect(await prisma.auditLog.count({ where: { action: "BLOG_TRASHED", targetId: postId } })).toBe(1);

    expect((await request(app).get(`/api/blogs/${postId}`)).status).toBe(404);
    expect((await request(app).get(`/api/blogs/slug/moving-to-nairobi`)).status).toBe(404);
    expect((await request(app).get("/api/blogs")).body.items).toHaveLength(0);
    expect((await request(app).get("/api/blogs/latest")).body).toHaveLength(0);
    const all = await request(app).get("/api/blogs").query({ status: "all" }).set("Authorization", editor);
    expect(all.body.items).toHaveLength(0); // trashed posts appear only in the Trash view
    const trash = await request(app).get("/api/blogs").query({ status: "trash" }).set("Authorization", editor);
    expect(trash.body.items.map((b: { id: string }) => b.id)).toEqual([postId]);
    expect((await request(app).get("/api/blogs").query({ status: "trash" })).body.items).toHaveLength(0); // not for the public
    expect((await request(app).get(`/api/blogs/${postId}`).set("Authorization", editor)).status).toBe(200);

    const pub = await request(app).put(`/api/blogs/${postId}`).set("Authorization", editor).send({ published: true });
    expect(pub.status).toBe(409);
    expect(pub.body.code).toBe("BLOG_IN_TRASH");

    const r = await request(app).post(`/api/blogs/${postId}/restore`).set("Authorization", admin);
    expect(r.status).toBe(200);
    expect(r.body.blog).toMatchObject({ deletedAt: null, published: false });
    expect((await request(app).get("/api/blogs").query({ status: "draft" }).set("Authorization", editor)).body.items).toHaveLength(1);
  });

  it("DELETE without hard=1 trashes; hard delete only from Trash", async () => {
    expect((await request(app).delete(`/api/blogs/${postId}?hard=1`).set("Authorization", admin)).status).toBe(409);
    expect(await prisma.blog.count()).toBe(1);
    expect((await request(app).delete(`/api/blogs/${postId}`).set("Authorization", admin)).status).toBe(200);
    expect((await prisma.blog.findUniqueOrThrow({ where: { id: postId } })).deletedAt).not.toBeNull();
    expect((await request(app).delete(`/api/blogs/${postId}?hard=1`).set("Authorization", admin)).status).toBe(200);
    expect(await prisma.blog.count()).toBe(0);
  });
});
