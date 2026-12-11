'use client';
// W7i (A-65, Form archetype): upload one image to the blog media library (POST /api/uploads?dir=blog). Choose a
// file or drop it on the area; after uploading the library opens.
import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ImageUp } from 'lucide-react';
import { apiPost } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { FormSection, PageHeader, SideSticky } from '@/components/dashboard/blocks';

export default function EditorMediaNewPage() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [over, setOver] = useState(false);

  const upload = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);

    setUploading(true);
    const res = await apiPost<{ url: string }>('/api/uploads?dir=blog', fd);
    setUploading(false);

    if (res.ok) {
      toast.success('Uploaded');
      router.push('/dashboard/editor/media');
    } else {
      toast.error('Upload failed');
    }
  };

  return (
    <div className="space-y-5">
      <Link href="/dashboard/editor/media" className="dash-focus inline-flex items-center gap-1 rounded text-sm font-semibold text-[#004AAD] hover:text-[#003a8a]">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Back to library
      </Link>
      <PageHeader title="Upload media" description="Upload an image to the blog media library." />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <FormSection id="media-file" title="Image">
          <input
            id="media-file-input"
            ref={fileRef}
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              if (fileRef.current) fileRef.current.value = '';
            }}
          />
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f && !uploading) void upload(f);
            }}
            className={`flex flex-col items-center justify-center gap-3 rounded-[18px] border-2 border-dashed p-10 text-center ${over ? 'border-[#004AAD] bg-[#EAF3FE]' : 'border-[#D5DCE6] bg-[#F6F8FB]'}`}
          >
            <ImageUp className="h-10 w-10 text-[#004AAD]" aria-hidden />
            <p className="text-sm font-semibold">Drop an image here</p>
            <p className="text-xs text-[#5F6673]">or</p>
            <Button disabled={uploading} onClick={() => fileRef.current?.click()}>
              {uploading ? 'Uploading…' : 'Choose file to upload'}
            </Button>
            <p className="text-xs text-[#5F6673]" aria-live="polite">
              {uploading ? 'Uploading your image…' : 'One image at a time.'}
            </p>
          </div>
        </FormSection>

        <SideSticky>
          <section className="rounded-[18px] border border-[#E8EBF0] bg-white p-5" aria-labelledby="media-tips">
            <h2 id="media-tips" className="text-base font-bold text-[#00214F]">
              Before you upload
            </h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm">
              <li>JPEG, PNG, GIF or WebP images.</li>
              <li>Up to 5 MB per image.</li>
              <li>Wide photos (about 1200 px across) look best as post covers.</li>
              <li>Use your own photos or ones you have the right to use.</li>
            </ul>
          </section>
        </SideSticky>
      </div>
    </div>
  );
}
