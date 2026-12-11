// T-034 (R-H4): blog HTML is sanitised on write and on read (including posts stored before T-034).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app";
import { generateToken } from "../src/utils/jwt";
import { safeLinkUrl, sanitizeBlogHtml } from "../src/lib/html/sanitize";
import { prisma, truncateAll } from "./support/db";

const app = createApp();

/** Classic XSS payloads; none may survive with an executable form. */
const CORPUS = [
  `<script>alert(1)</script>`,
  `<img src=x onerror=alert(1)>`,
  `<a href="javascript:alert(1)">x</a>`,
  `<a href="JaVaScRiPt:alert(1)">x</a>`,
  `<a href="&#106;avascript:alert(1)">x</a>`,
  `<a href="  javascript:alert(1)">x</a>`,
  `<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>`,
  `<img src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+">`,
  `<iframe src="https://evil.example"></iframe>`,
  `<svg onload=alert(1)><circle/></svg>`,
  `<p style="background:url(javascript:alert(1))" onclick="alert(1)">x</p>`,
  `<div onmouseover="alert(1)">x</div>`,
  `<object data="evil.swf"></object><embed src="evil.swf">`,
  `<form action="https://evil.example"><input name="password"></form>`,
  `<math><mi xlink:href="javascript:alert(1)">x</mi></math>`,
  `<base href="https://evil.example/">`,
  `<meta http-equiv="refresh" content="0;url=javascript:alert(1)">`,
  `<a href="//evil.example/steal">x</a>`,
];
const DANGEROUS = [/<script/i, /on[a-z]+\s*=/i, /javascript:/i, /data:/i, /<iframe/i, /<svg/i, /<object/i, /<embed/i, /<form/i, /<input/i, /style=/i, /<base/i, /<meta/i, /href="\/\//i];

beforeEach(async () => {
  await truncateAll();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("sanitizeBlogHtml", () => {
  it("neutralises an XSS corpus", () => {
    for (const payload of CORPUS) {
      const out = sanitizeBlogHtml(payload) ?? "";
      for (const bad of DANGEROUS) expect(out, `${payload} → ${out}`).not.toMatch(bad);
    }
  });

  it("leaves a known-good post identical", () => {
    const good =
      '<h2>Finding a home in Nairobi</h2><p>Start with <strong>your budget</strong> and <em>commute</em>. ' +
      'See <a href="https://cribspot.co.ke/browse" target="_blank" rel="noopener noreferrer">listings</a> or ' +
      '<a href="mailto:help@cribspot.co.ke" rel="noopener noreferrer">email us</a>.</p>' +
      '<ul><li>Water</li><li>Security</li></ul><blockquote>Tip: visit twice.</blockquote>' +
      '<p><img src="https://cribspot.co.ke/uploads/blogs/a.png" alt="A flat" /></p>';
    expect(sanitizeBlogHtml(good)).toBe(good);
  });

  it("safeLinkUrl allows only http, https, mailto and site-relative paths", () => {
    expect(safeLinkUrl("https://x.test")).toBe("https://x.test");
    expect(safeLinkUrl("mailto:a@b.test")).toBe("mailto:a@b.test");
    expect(safeLinkUrl("/browse")).toBe("/browse");
    for (const bad of ["javascript:alert(1)", " JAVASCRIPT:x", "data:text/html,x", "//evil.example", "vbscript:x", "noscheme"]) {
      expect(safeLinkUrl(bad), bad).toBeNull();
    }
  });
});

describe("blog API", () => {
  async function editor() {
    const u = await prisma.user.create({
      data: { name: "Ed", email: "ed@blog.cribspot.test", password: await bcrypt.hash("x".repeat(12), 4), role: "EDITOR" },
    });
    return { id: u.id, auth: `Bearer ${generateToken({ id: u.id, role: "EDITOR" })}` };
  }

  it("TipTap content: text is escaped and a javascript: link is dropped (write path)", async () => {
    const ed = await editor();
    const contentJson = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "<script>alert('x')</script>" },
            { type: "text", text: "click", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] },
            { type: "text", text: "ok", marks: [{ type: "link", attrs: { href: "https://cribspot.co.ke" } }] },
          ],
        },
        { type: "heading", attrs: { level: '1><script>alert(1)</script' }, content: [{ type: "text", text: "H" }] },
      ],
    };
    const res = await request(app)
      .post("/api/blogs")
      .set("Authorization", ed.auth)
      .send({ title: "Safe", contentFormat: "TIPTAP", contentJson, published: true });
    expect(res.status).toBeLessThan(300);
    const stored = await prisma.blog.findFirstOrThrow();
    for (const html of [stored.contentHtml ?? "", (await request(app).get(`/api/blogs/slug/${stored.slug}`)).body.contentHtml]) {
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/javascript:/i);
      expect(html).toContain("&lt;script&gt;");
      expect(html).toContain('<a href="https://cribspot.co.ke"');
    }
  });

  it("a post stored before T-034 with raw HTML is sanitised on read", async () => {
    const ed = await editor();
    await prisma.blog.create({
      data: {
        title: "Old",
        slug: "old-post",
        authorId: ed.id,
        published: true,
        publishedAt: new Date(),
        contentHtml: `<p>Hello</p><img src=x onerror=alert(1)><a href="javascript:alert(1)">x</a><script>alert(2)</script>`,
      },
    });
    const r = await request(app).get("/api/blogs/slug/old-post");
    expect(r.status).toBe(200);
    expect(r.body.contentHtml).toContain("<p>Hello</p>");
    for (const bad of DANGEROUS) expect(r.body.contentHtml).not.toMatch(bad);
  });
});
