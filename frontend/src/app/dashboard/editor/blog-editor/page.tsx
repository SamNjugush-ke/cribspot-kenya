"use client";
import { dateTimeLabel } from '@/lib/format';

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { OutputData } from "@editorjs/editorjs";
import { useSearchParams, useRouter } from "next/navigation";

import { apiGet, apiPut, apiPost, apiDelete, API_BASE } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { Save, Eye, Image as ImageIcon, Trash2, RotateCcw, CheckCircle2, AlertTriangle, Loader2, Upload, ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Label } from "@/components/ui/label";
import { FormSection, PageHeader, SideSticky, StatusPill } from "@/components/dashboard/blocks";

import MediaPickerModal from "@/components/media/MediaPickerModal";
import SearchMultiSelect, { SelectItem } from "@/components/ui/SearchMultiSelect";
import { confirmAction } from "@/lib/feedback";

/* ---------------- Types ---------------- */

type Role = "RENTER" | "LISTER" | "EDITOR" | "ADMIN" | "SUPER_ADMIN";
type Me = { id: string; role: Role };

type Blog = {
  id: string;
  title: string;
  slug: string;
  coverImage?: string | null;
  excerpt?: string | null;
  contentJson?: any;
  contentFormat?: string | null;
  published: boolean;

  seoTitle?: string | null;
  seoDesc?: string | null;
  seoKeywords?: string | null;

  deletedAt?: string | null;
};

type SlugCheck = { available: boolean };

const normalizeRole = (r: any) => (typeof r === "string" ? r.toUpperCase() : "");

const slugify = (input: string) =>
  (input || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80);

const safeEditorData = (raw: any): OutputData => {
  if (!raw || typeof raw !== "object") return { time: Date.now(), blocks: [] };
  return {
    time: typeof raw.time === "number" ? raw.time : Date.now(),
    version: typeof raw.version === "string" ? raw.version : undefined,
    blocks: Array.isArray(raw.blocks) ? raw.blocks : [],
  };
};

const resolveUrl = (u?: string | null) => (!u ? "" : u.startsWith("http") ? u : `${API_BASE}${u}`);

const parseKeywordString = (s: string) =>
  (s || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

const toKeywordString = (arr: string[]) => Array.from(new Set(arr.map((x) => x.trim()).filter(Boolean))).join(", ");

/* ---------------- Page Wrapper (Suspense) ---------------- */

export default function BlogEditorPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-[#5F6673]">Loading editor…</div>}>
      <BlogEditorInner />
    </Suspense>
  );
}

/* ---------------- Inner Page ---------------- */

function BlogEditorInner() {
  const router = useRouter();
  const sp = useSearchParams();
  const id = sp.get("id");

  const editorHolderId = "editorjs-holder";
  const editorRef = useRef<any>(null);
  const editorDataRef = useRef<OutputData>({ time: Date.now(), blocks: [] });

  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingManual, setSavingManual] = useState(false);
  const [initingEditor, setInitingEditor] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [excerpt, setExcerpt] = useState("");
  const [coverImage, setCoverImage] = useState("");
  const [published, setPublished] = useState(false);

  const [seoTitle, setSeoTitle] = useState("");
  const [seoDesc, setSeoDesc] = useState("");
  const [seoKeywordsArr, setSeoKeywordsArr] = useState<string[]>([]);
  const [keywordDraft, setKeywordDraft] = useState("");

  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);

  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [inlinePickerOpen, setInlinePickerOpen] = useState(false);

  const [deletedAt, setDeletedAt] = useState<string | null>(null);

  const canPublish = useMemo(() => {
    const r = normalizeRole(me?.role);
    return r === "EDITOR" || r === "ADMIN" || r === "SUPER_ADMIN";
  }, [me]);

  const canDelete = useMemo(() => {
    const r = normalizeRole(me?.role);
    return r === "ADMIN" || r === "SUPER_ADMIN";
  }, [me]);

  type AutoState = "idle" | "dirty" | "saving" | "saved" | "error";
  const [autoState, setAutoState] = useState<AutoState>("idle");
  const [autoMsg, setAutoMsg] = useState<string>("");
  const autosaveTimerRef = useRef<any>(null);
  const slugTimerRef = useRef<any>(null);
  const isBootstrappingRef = useRef(true);
  const lastSavedAtRef = useRef<number>(0);

  const markDirty = () => {
    if (isBootstrappingRef.current) return;
    setAutoState("dirty");
    setAutoMsg("Unsaved changes");
  };

  type SlugStatus = "idle" | "checking" | "available" | "taken" | "error";
  const [slugStatus, setSlugStatus] = useState<SlugStatus>("idle");

  const checkSlugAvailability = async (candidate: string, excludeId?: string | null) => {
    const s = (candidate || "").trim();
    if (!s) {
      setSlugStatus("idle");
      return;
    }

    setSlugStatus("checking");
    try {
      const res = await apiGet<SlugCheck | null>("/api/blogs/check-slug", {
        params: { slug: s, excludeId: excludeId || undefined },
      } as any);

      if (!res.ok || !res.json) throw new Error("Check failed");
      setSlugStatus(res.json.available ? "available" : "taken");
    } catch {
      setSlugStatus("error");
    }
  };

  const [pendingEditorData, setPendingEditorData] = useState<OutputData | null>(null);

  const destroyEditor = async () => {
    if (!editorRef.current) return;
    try {
      await editorRef.current.isReady;
      editorRef.current.destroy();
    } catch {}
    editorRef.current = null;
  };

  const normalizeEditorImageUrls = (data: OutputData): OutputData => {
    const blocks = (data?.blocks || []).map((b: any) => {
      if (b?.type === "image") {
        const url = b?.data?.file?.url || b?.data?.url;
        if (typeof url === "string" && url && !url.startsWith("http")) {
          return {
            ...b,
            data: {
              ...b.data,
              file: { ...(b.data?.file || {}), url: resolveUrl(url) },
            },
          };
        }
      }
      return b;
    });
    return { ...safeEditorData(data), blocks };
  };

  class MediaLibraryImageTool {
    private config: any;
    private wrapper: HTMLDivElement;

    static get toolbox() {
      return {
        title: "Media Library Image",
        icon: `<svg width="18" height="18" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 5h16v14H4V5zm2 2v10h12V7H6zm2 7l2-2 2 2 3-4 3 4v2H8v-2z" fill="currentColor"/></svg>`,
      };
    }

    constructor({ config }: any) {
      this.config = config;
      this.wrapper = document.createElement("div");
    }

    render() {
      window.setTimeout(() => this.config?.open?.(), 0);
      this.wrapper.innerHTML = `<div style="padding:10px;border:1px dashed #ddd;border-radius:10px;color:#666;font-size:13px;">Select an image from Media Library…</div>`;
      return this.wrapper;
    }

    save() {
      return {};
    }
  }

  const initEditor = async (data: OutputData) => {
    setInitingEditor(true);
    setErr(null);

    try {
      await destroyEditor();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      const holder = document.getElementById(editorHolderId);
      if (!holder) throw new Error("Editor holder missing");

      const [{ default: EditorJS }, { default: Header }, { default: List }, { default: Quote }, { default: Table }, { default: ImageTool }] =
        await Promise.all([
          import("@editorjs/editorjs"),
          import("@editorjs/header"),
          import("@editorjs/list"),
          import("@editorjs/quote"),
          import("@editorjs/table"),
          import("@editorjs/image"),
        ]);

      const tools: any = {
        header: { class: Header as any, inlineToolbar: true },
        list: { class: List as any, inlineToolbar: true },
        quote: { class: Quote as any, inlineToolbar: true },
        table: { class: Table as any, inlineToolbar: true },
        image: {
          class: ImageTool as any,
          config: {
            uploader: {
              uploadByFile: async (file: File) => {
                const fd = new FormData();
                fd.append("file", file);

                const res = await apiPost<any>("/api/uploads/editor-image", fd);
                if (!res.ok || !res.json) throw new Error("Upload failed");

                const url = res.json?.file?.url || res.json?.url;
                if (!url) throw new Error("Upload failed");

                return { success: 1, file: { url: resolveUrl(url) } };
              },
            },
          },
        },
        mediaLibraryImage: {
          class: MediaLibraryImageTool as any,
          config: { open: () => setInlinePickerOpen(true) },
        },
      };

      const normalized = normalizeEditorImageUrls(data);
      editorDataRef.current = normalized;

      editorRef.current = new EditorJS({
        holder: editorHolderId,
        data: normalized,
        autofocus: true,
        tools,
        onChange: async () => {
          markDirty();
          try {
            if (editorRef.current) {
              const snapshot = await editorRef.current.save();
              editorDataRef.current = normalizeEditorImageUrls(snapshot as OutputData);
            }
          } catch {
            // Keep last good snapshot.
          }
          scheduleAutosave("content");
        },
      });

      await editorRef.current.isReady;
    } catch (e: any) {
      const message = e?.message || "Failed to initialize editor";
      setErr(message);
      toast.error(message);
      editorRef.current = null;
    } finally {
      setInitingEditor(false);
    }
  };

  const insertLibraryImage = async (url: string) => {
    if (!editorRef.current) {
      toast.error("Editor not ready");
      return;
    }

    const abs = resolveUrl(url);

    try {
      editorRef.current.blocks.insert("image", { file: { url: abs } }, {}, undefined, true);

      const count = editorRef.current.blocks.getBlocksCount();
      for (let i = count - 1; i >= 0; i--) {
        const blk = editorRef.current.blocks.getBlockByIndex(i);
        if (blk?.name === "mediaLibraryImage") {
          editorRef.current.blocks.delete(i);
        }
      }

      const snapshot = await editorRef.current.save();
      editorDataRef.current = normalizeEditorImageUrls(snapshot as OutputData);
      markDirty();
      scheduleAutosave("content");
    } catch {
      toast.error("Failed to insert image");
    }
  };

  const searchTags = async (q: string) => {
    const query = (q || "").trim();
    if (!query) return (await apiGet<SelectItem[] | null>("/api/blogs/tags/all")).json || [];
    return (await apiGet<SelectItem[] | null>("/api/blogs/tags", { params: { q: query } } as any)).json || [];
  };

  const searchCategories = async (q: string) => {
    const query = (q || "").trim();
    if (!query) return (await apiGet<SelectItem[] | null>("/api/blogs/categories/all")).json || [];
    return (await apiGet<SelectItem[] | null>("/api/blogs/categories", { params: { q: query } } as any)).json || [];
  };

  const createTag = async (name: string) => {
    if (!id) throw new Error("Save draft first");
    const res = await apiPost<SelectItem | null>(`/api/blogs/${id}/tags/new`, { name });
    if (!res.json) throw new Error("Create failed");
    return res.json;
  };

  const createCategory = async (name: string) => {
    if (!id) throw new Error("Save draft first");
    const res = await apiPost<SelectItem | null>(`/api/blogs/${id}/categories/new`, { name });
    if (!res.json) throw new Error("Create failed");
    return res.json;
  };

  const buildPayload = async () => {
    let data = editorDataRef.current;

    if (editorRef.current) {
      const raw = await editorRef.current.save();
      data = normalizeEditorImageUrls(raw as OutputData);
      editorDataRef.current = data;
    }

    return {
      title: title.trim(),
      slug: (slug || slugify(title)).trim(),
      excerpt: excerpt?.trim() || undefined,
      coverImage: coverImage?.trim() || undefined,
      contentJson: data,
      contentFormat: "EDITORJS",
      published: !!published,
      seoTitle: seoTitle?.trim() || undefined,
      seoDesc: seoDesc?.trim() || undefined,
      seoKeywords: toKeywordString(seoKeywordsArr) || undefined,
    };
  };

  const autosave = async (_reason: string) => {
    if (!id) return;
    if (isBootstrappingRef.current) return;

    try {
      setAutoState("saving");
      setAutoMsg(`Saving…`);

      const payload = await buildPayload();
      const upd = await apiPut(`/api/blogs/${id}`, payload);
      if (!upd.ok) throw new Error("Autosave failed");

      await Promise.all([
        apiPost(`/api/blogs/${id}/tags`, { tagIds: selectedTagIds }).catch(() => null),
        apiPost(`/api/blogs/${id}/categories`, { categoryIds: selectedCategoryIds }).catch(() => null),
      ]);

      lastSavedAtRef.current = Date.now();
      setAutoState("saved");
      setAutoMsg(`Saved`);

      setTimeout(() => {
        if (Date.now() - lastSavedAtRef.current >= 900) {
          setAutoState("idle");
          setAutoMsg("");
        }
      }, 1000);
    } catch (e: any) {
      setAutoState("error");
      setAutoMsg(e?.message || "Autosave failed");
    }
  };

  const scheduleAutosave = (reason: string) => {
    if (!id) return;
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => void autosave(reason), 900);
  };

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setErr(null);
      setPublishError(null);

      isBootstrappingRef.current = true;
      setAutoState("idle");
      setAutoMsg("");
      setSlugStatus("idle");

      try {
        const meRes = await apiGet<any>("/api/auth/me");
        const u = meRes.json?.user || meRes.json;
        if (!u?.id) throw new Error("Profile load failed");
        setMe({ id: u.id, role: normalizeRole(u.role) as Role });

        if (id) {
          const res = await apiGet<Blog | null>(`/api/blogs/${id}`);
          if (!res.json) throw new Error("Blog not found");

          const b = res.json;
          setTitle(b.title);
          setSlug(b.slug);
          setExcerpt(b.excerpt || "");
          setCoverImage(b.coverImage || "");
          setPublished(!!b.published);
          setSeoTitle((b as any).seoTitle || "");
          setSeoDesc((b as any).seoDesc || "");
          setSeoKeywordsArr(parseKeywordString((b as any).seoKeywords || ""));
          setDeletedAt((b as any).deletedAt || null);

          const [tRes, cRes] = await Promise.all([
            apiGet<SelectItem[] | null>(`/api/blogs/${id}/tags`),
            apiGet<SelectItem[] | null>(`/api/blogs/${id}/categories`),
          ]);

          setSelectedTagIds((tRes.json || []).map((x) => x.id));
          setSelectedCategoryIds((cRes.json || []).map((x) => x.id));

          const nextEditorData = safeEditorData((b as any).contentJson);
          editorDataRef.current = normalizeEditorImageUrls(nextEditorData);
          setPendingEditorData(editorDataRef.current);
          await checkSlugAvailability(b.slug, id);
        } else {
          setTitle("");
          setSlug("");
          setExcerpt("");
          setCoverImage("");
          setPublished(false);
          setSeoTitle("");
          setSeoDesc("");
          setSeoKeywordsArr([]);
          setKeywordDraft("");
          setSelectedTagIds([]);
          setSelectedCategoryIds([]);
          setDeletedAt(null);

          const emptyData = { time: Date.now(), blocks: [] };
          editorDataRef.current = emptyData;
          setPendingEditorData(emptyData);
        }
      } catch (e: any) {
        setErr(e.message || "Failed to load");
      } finally {
        setLoading(false);
        setTimeout(() => {
          isBootstrappingRef.current = false;
        }, 150);
      }
    };

    void load();

    return () => {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
      if (slugTimerRef.current) clearTimeout(slugTimerRef.current);
      void destroyEditor();
    };
  }, [id]);

  useEffect(() => {
    if (loading || !pendingEditorData) return;
    void initEditor(pendingEditorData);
  }, [pendingEditorData, loading]);

  useEffect(() => {
    if (!slugTouched) setSlug(slugify(title));
  }, [title, slugTouched]);

  useEffect(() => {
    if (!slug) {
      setSlugStatus("idle");
      return;
    }
    if (slugTimerRef.current) clearTimeout(slugTimerRef.current);
    slugTimerRef.current = setTimeout(() => void checkSlugAvailability(slug, id), 450);
  }, [slug, id]);

  useEffect(() => {
    markDirty();
    scheduleAutosave("meta");
  }, [title, excerpt, coverImage, published, seoTitle, seoDesc, seoKeywordsArr]);

  useEffect(() => {
    if (isBootstrappingRef.current) return;
    markDirty();
    scheduleAutosave("relations");
  }, [selectedTagIds, selectedCategoryIds]);

  const save = async () => {
    setSavingManual(true);
    try {
      if (!title.trim()) throw new Error("Title required");
      if (slugStatus === "taken") throw new Error("Slug is already taken. Please change it.");

      const payload = await buildPayload();

      if (!id) {
        const created = await apiPost<Blog | null>("/api/blogs", payload);
        if (!created.json) throw new Error("Create failed");

        toast.success("Draft created");

        await Promise.all([
          apiPost(`/api/blogs/${created.json.id}/tags`, { tagIds: selectedTagIds }).catch(() => null),
          apiPost(`/api/blogs/${created.json.id}/categories`, { categoryIds: selectedCategoryIds }).catch(() => null),
        ]);

        router.replace(`/dashboard/editor/blog-editor?id=${created.json.id}`);
      } else {
        await apiPut(`/api/blogs/${id}`, payload);
        toast.success("Saved");

        await Promise.all([
          apiPost(`/api/blogs/${id}/tags`, { tagIds: selectedTagIds }).catch(() => null),
          apiPost(`/api/blogs/${id}/categories`, { categoryIds: selectedCategoryIds }).catch(() => null),
        ]);

        lastSavedAtRef.current = Date.now();
        setAutoState("saved");
        setAutoMsg("Saved");
        setTimeout(() => {
          setAutoState("idle");
          setAutoMsg("");
        }, 900);
      }
    } catch (e: any) {
      toast.error(e.message || "Save failed");
    } finally {
      setSavingManual(false);
    }
  };

  const setPublishState = async (next: boolean) => {
    if (!id) {
      toast.error("Save the draft first.");
      return;
    }
    if (!canPublish) {
      toast.error("You do not have permission to publish.");
      return;
    }
    if (deletedAt) {
      toast.error("Restore from Trash before publishing.");
      return;
    }

    if (next && !coverImage.trim()) {
      const message = "Add a cover image before publishing this post.";
      setPublishError(message);
      toast.error(message);
      return;
    }

    setPublishError(null);

    try {
      setPublished(next);
      await apiPut(`/api/blogs/${id}`, { published: next });
      toast.success(next ? "Published" : "Unpublished");
    } catch (e: any) {
      setPublished((prev) => (next ? false : prev));
      toast.error(e?.message || "Publish change failed");
    }
  };

  const moveToTrash = async () => {
    if (!id) return;
    if (!await confirmAction({ title: "Move this post to Trash?", description: "It will be unpublished. You can restore it from Trash.", confirmLabel: "Move to Trash", destructive: true })) return;

    try {
      const res = await apiPost(`/api/blogs/${id}/trash`, {});
      if (!res.ok) throw new Error("Trash failed");
      toast.success("Moved to Trash");
      const b = await apiGet<Blog | null>(`/api/blogs/${id}`);
      setDeletedAt((b.json as any)?.deletedAt || new Date().toISOString());
      setPublished(false);
    } catch (e: any) {
      toast.error(e?.message || "Trash failed");
    }
  };

  const restoreFromTrash = async () => {
    if (!id) return;
    try {
      const res = await apiPost(`/api/blogs/${id}/restore`, {});
      if (!res.ok) throw new Error("Restore failed");
      toast.success("Restored");
      const b = await apiGet<Blog | null>(`/api/blogs/${id}`);
      setDeletedAt((b.json as any)?.deletedAt || null);
    } catch (e: any) {
      toast.error(e?.message || "Restore failed");
    }
  };

  const addKeyword = (raw: string) => {
    const k = (raw || "").trim();
    if (!k) return;
    setSeoKeywordsArr((prev) => Array.from(new Set([...prev, k])));
    setKeywordDraft("");
  };

  const removeKeyword = (k: string) => setSeoKeywordsArr((prev) => prev.filter((x) => x !== k));

  const renderAutosaveBadge = () => {
    if (!id) return <span className="text-xs text-[#5F6673]">Autosave starts after you create the draft.</span>;

    if (autoState === "saving") {
      return (
        <span className="inline-flex items-center gap-2 text-xs text-[#5F6673]">
          <Loader2 className="h-4 w-4 animate-spin" /> Saving…
        </span>
      );
    }
    if (autoState === "saved") {
      return (
        <span className="inline-flex items-center gap-2 text-xs text-green-700">
          <CheckCircle2 className="h-4 w-4" /> Saved
        </span>
      );
    }
    if (autoState === "dirty") {
      return (
        <span className="inline-flex items-center gap-2 text-xs text-amber-700">
          <AlertTriangle className="h-4 w-4" /> Unsaved changes
        </span>
      );
    }
    if (autoState === "error") {
      return (
        <span className="inline-flex items-center gap-2 text-xs text-red-700">
          <AlertTriangle className="h-4 w-4" /> {autoMsg || "Autosave error"}
        </span>
      );
    }
    return <span className="text-xs text-[#5F6673]">{autoMsg || ""}</span>;
  };

  const renderSlugHint = () => {
    if (!slug.trim()) return null;
    if (slugStatus === "checking") return <span className="text-xs text-[#5F6673]">Checking slug…</span>;
    if (slugStatus === "available") return <span className="text-xs text-green-700">Slug available</span>;
    if (slugStatus === "taken") return <span className="text-xs text-red-700">Slug already taken</span>;
    if (slugStatus === "error") return <span className="text-xs text-amber-700">Could not verify slug</span>;
    return null;
  };

  if (loading) return <div className="p-6 text-sm text-[#5F6673]" aria-busy="true">Loading editor…</div>;

  // W7i (EditorPost board): what the post still needs before it is search-ready (same rule as the Posts list).
  const seoFixes = [
    seoTitle.trim().length >= 5 ? null : "Add a search title (at least 5 characters).",
    seoDesc.trim().length >= 30 ? null : "Add a meta description: 120 to 160 characters reads best (at least 30).",
  ].filter(Boolean) as string[];

  return (
    <div className="space-y-5">
      <Link href="/dashboard/editor/blogs" className="dash-focus inline-flex items-center gap-1 rounded text-sm font-semibold text-[#004AAD] hover:text-[#003a8a]">
        <ArrowLeft className="h-4 w-4" aria-hidden /> All posts
      </Link>
      <PageHeader
        title={id ? "Edit post" : "New post"}
        description={title.trim() || "Write the article, then publish it from the panel on the right."}
        actions={
          <>
            {id && (
              <Button variant="outline" onClick={() => router.push(`/dashboard/editor/preview/${id}`)}>
                <Eye className="mr-2 h-4 w-4" aria-hidden /> Preview
              </Button>
            )}
            {id && !deletedAt && canDelete && (
              <Button variant="outline" className="border-red-300 text-red-700 hover:bg-red-50" onClick={moveToTrash}>
                <Trash2 className="mr-2 h-4 w-4" aria-hidden /> Trash
              </Button>
            )}
            {id && !!deletedAt && canDelete && (
              <Button variant="outline" onClick={restoreFromTrash}>
                <RotateCcw className="mr-2 h-4 w-4" aria-hidden /> Restore
              </Button>
            )}
          </>
        }
      />

      {deletedAt && <p className="rounded-xl bg-[#FDECEC] px-3 py-2 text-sm text-[#B3261E]">This post is in Trash (since {dateTimeLabel(deletedAt)}).</p>}
      {err && <p className="rounded-xl bg-[#FDECEC] px-3 py-2 text-sm text-[#B3261E]">{err}</p>}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <FormSection id="post-basics" title="Post">
            <div>
              <Label htmlFor="post-title">Title</Label>
              <Input id="post-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" />
            </div>
            <div>
              <Label htmlFor="post-slug">Slug</Label>
              <Input
                id="post-slug"
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(slugify(e.target.value));
                }}
                placeholder="Slug"
                aria-describedby="post-slug-hint"
              />
              <div className="mt-1">{renderSlugHint()}</div>
              <p id="post-slug-hint" className="mt-1 text-xs text-[#5F6673]">
                Keep it short. If you change the title, the slug follows it until you edit the slug yourself.
              </p>
            </div>
            <div>
              <Label htmlFor="post-excerpt">Excerpt</Label>
              <Textarea id="post-excerpt" value={excerpt} onChange={(e) => setExcerpt(e.target.value)} placeholder="Excerpt" />
            </div>
          </FormSection>

          <section className="rounded-[18px] border border-[#E8EBF0] bg-white p-5" aria-labelledby="post-content">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="post-content" className="text-base font-bold text-[#00214F]">
                Content
              </h2>
              <Button variant="outline" size="sm" onClick={() => setInlinePickerOpen(true)} disabled={!editorRef.current}>
                <ImageIcon className="mr-2 h-4 w-4" aria-hidden /> Insert from Media
              </Button>
            </div>
            <div className="mt-3 rounded-xl border border-[#E8EBF0]">
              <div id={editorHolderId} className="min-h-[360px] p-3" />
            </div>
            <p className="mt-2 text-xs text-[#5F6673]">
              In the editor&apos;s &ldquo;+&rdquo; menu, use <span className="font-medium">Media Library Image</span> to insert an image from your library.
            </p>
          </section>
        </div>

        <SideSticky>
          <section className="rounded-[18px] border border-[#E8EBF0] bg-white p-5" aria-labelledby="post-publish">
            <div className="flex items-center justify-between gap-2">
              <h2 id="post-publish" className="text-base font-bold text-[#00214F]">
                Publish
              </h2>
              {deletedAt ? <StatusPill tone="grey">Trash</StatusPill> : published ? <StatusPill tone="green">Published</StatusPill> : <StatusPill tone="amber">Draft</StatusPill>}
            </div>
            <div className="mt-2" aria-live="polite">
              {renderAutosaveBadge()}
            </div>
            {!canPublish && <p className="mt-2 text-xs text-[#5F6673]">You do not have permission to publish.</p>}
            {!!deletedAt && <p className="mt-2 text-xs text-[#B3261E]">In Trash — restore to publish.</p>}
            {publishError && <p className="mt-2 text-xs text-[#B3261E]">{publishError}</p>}
            <div className="mt-3 flex flex-col gap-2">
              <Button variant="outline" onClick={save} disabled={savingManual || initingEditor || slugStatus === "taken"}>
                <Save className="mr-2 h-4 w-4" aria-hidden /> {savingManual ? "Saving…" : "Save"}
              </Button>
              <div className="grid grid-cols-2 gap-2">
                <Button variant={published ? "outline" : "default"} disabled={!id || !canPublish || !!deletedAt} onClick={() => setPublishState(true)}>
                  <Upload className="mr-2 h-4 w-4" aria-hidden /> Publish
                </Button>
                <Button variant="outline" disabled={!id || !canPublish} onClick={() => setPublishState(false)}>
                  Unpublish
                </Button>
              </div>
            </div>
          </section>

          <section className="rounded-[18px] border border-[#E8EBF0] bg-white p-5" aria-labelledby="post-settings">
            <h2 id="post-settings" className="text-base font-bold text-[#00214F]">
              Post settings
            </h2>
            <div className="mt-3 space-y-4">
              <SearchMultiSelect label="Categories" selectedIds={selectedCategoryIds} onChange={(ids) => setSelectedCategoryIds(ids)} onSearch={searchCategories} allowCreate={!!id} onCreate={createCategory} />
              <SearchMultiSelect label="Tags" selectedIds={selectedTagIds} onChange={(ids) => setSelectedTagIds(ids)} onSearch={searchTags} allowCreate={!!id} onCreate={createTag} />
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">Cover image</span>
                  <Button size="sm" variant="outline" onClick={() => setCoverPickerOpen(true)}>
                    <ImageIcon className="mr-2 h-4 w-4" aria-hidden /> {coverImage ? "Change" : "Choose"}
                  </Button>
                </div>
                {coverImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={resolveUrl(coverImage)} alt="Cover" className="mt-2 h-36 w-full rounded-xl object-cover" />
                ) : (
                  <p className="mt-2 text-xs text-[#5F6673]">No cover selected.</p>
                )}
              </div>
            </div>
          </section>

          <section className="rounded-[18px] border border-[#E8EBF0] bg-white p-5" aria-labelledby="post-seo">
            <div className="flex items-center justify-between gap-2">
              <h2 id="post-seo" className="text-base font-bold text-[#00214F]">
                Search appearance
              </h2>
              {seoFixes.length ? <StatusPill tone="red">Missing</StatusPill> : <StatusPill tone="blue">Complete</StatusPill>}
            </div>
            <div className="mt-3 space-y-3">
              <div>
                <Label htmlFor="post-seo-title">SEO title</Label>
                <Input id="post-seo-title" value={seoTitle} onChange={(e) => setSeoTitle(e.target.value)} placeholder="Optional (defaults to title)" />
              </div>
              <div>
                <Label htmlFor="post-seo-desc">Meta description</Label>
                <Textarea id="post-seo-desc" value={seoDesc} onChange={(e) => setSeoDesc(e.target.value)} placeholder="Optional (defaults to excerpt)" className="min-h-[90px]" aria-describedby="post-seo-count" />
                <p id="post-seo-count" className="mt-1 text-xs text-[#5F6673]">
                  {seoDesc.trim().length} characters
                </p>
              </div>
              <div>
                <Label htmlFor="post-seo-kw">SEO keywords</Label>
                <div className="mb-2 flex flex-wrap gap-2">
                  {seoKeywordsArr.length === 0 && <span className="text-xs text-[#5F6673]">Type a keyword and press Enter.</span>}
                  {seoKeywordsArr.map((k) => (
                    <span key={k} className="inline-flex items-center gap-2 rounded-full bg-[#EAF3FE] px-3 py-1 text-xs text-[#00214F]">
                      {k}
                      <button type="button" onClick={() => removeKeyword(k)} className="text-[#5F6673] hover:text-[#1E1E1E]" aria-label={`Remove keyword ${k}`}>
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <Input
                  id="post-seo-kw"
                  value={keywordDraft}
                  onChange={(e) => setKeywordDraft(e.target.value)}
                  placeholder="Type a keyword and press Enter"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      addKeyword(keywordDraft);
                    }
                  }}
                  onBlur={() => addKeyword(keywordDraft)}
                />
              </div>
              {seoFixes.length ? (
                <div className="rounded-xl bg-[#FFF3D6] p-3 text-xs text-[#8A5A00]">
                  <ul className="list-disc space-y-1 pl-4">
                    {seoFixes.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                  <p className="mt-1 font-semibold">
                    {seoFixes.length} {seoFixes.length === 1 ? "fix" : "fixes"} left before this post is search-ready.
                  </p>
                </div>
              ) : (
                <p className="rounded-xl bg-[#E8F6EE] p-3 text-xs text-[#1D6B3E]">This post is search-ready.</p>
              )}
            </div>
          </section>
        </SideSticky>
      </div>

      <MediaPickerModal
        open={coverPickerOpen}
        onOpenChange={setCoverPickerOpen}
        dir="blog"
        onSelect={(url: string) => {
          setPublishError(null);
          setCoverImage(url);
        }}
        autoSelectOnUpload
      />

      <MediaPickerModal
        open={inlinePickerOpen}
        onOpenChange={setInlinePickerOpen}
        dir="blog"
        onSelect={(url: string) => {
          insertLibraryImage(url);
          setInlinePickerOpen(false);
          toast.success("Image inserted");
        }}
      />
    </div>
  );
}
