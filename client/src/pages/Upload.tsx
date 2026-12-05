import { useRef, useState } from "react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { ACCEPTED_MIME_TYPES, MAX_UPLOAD_BYTES, MAX_UPLOAD_MB, type AcceptedMimeType } from "@shared/const";
import { trpc } from "@/lib/trpc";
import { readAsBase64 } from "@/lib/uploads";
import { Button } from "@/components/ui/button";
import { AppShell, PageTitle } from "@/components/AppShell";

const isAccepted = (type: string): type is AcceptedMimeType =>
  (ACCEPTED_MIME_TYPES as readonly string[]).includes(type);

export default function Upload() {
  const [, setLocation] = useLocation();
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();
  const uploadMutation = trpc.processing.uploadBooklet.useMutation();
  const isUploading = progress !== null;

  const processFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    const valid = files.filter((file) => {
      if (!isAccepted(file.type)) {
        toast.error(`${file.name}: use a JPG, PNG or WebP image`);
        return false;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        toast.error(`${file.name}: larger than ${MAX_UPLOAD_MB} MB`);
        return false;
      }
      return true;
    });
    if (valid.length === 0) return;

    setProgress({ done: 0, total: valid.length });
    const uploadIds: number[] = [];
    for (const file of valid) {
      try {
        const result = await uploadMutation.mutateAsync({
          fileName: file.name,
          imageBase64: await readAsBase64(file),
          mimeType: file.type as AcceptedMimeType,
        });
        uploadIds.push(result.uploadId);
      } catch (error) {
        toast.error(`${file.name}: ${error instanceof Error ? error.message : "upload failed"}`);
      }
      setProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
    }
    setProgress(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    await utils.processing.listUploads.invalidate();

    if (uploadIds.length === 1) {
      setLocation(`/processing/${uploadIds[0]}`);
    } else if (uploadIds.length > 1) {
      toast.success(`${uploadIds.length} pages uploaded. Processing started.`);
      setLocation("/history");
    }
  };

  return (
    <AppShell requireAuth>
      <PageTitle title="Upload Pages" subtitle="Scanned booklet pages, one image per page" />

      <div className="container py-16">
        <div className="grid grid-cols-12 gap-8">
          <div className="col-span-12 lg:col-span-8">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (!isUploading && e.dataTransfer.files.length > 0) void processFiles(e.dataTransfer.files);
              }}
              className={`border-2 border-black p-16 text-center transition-colors ${isDragging ? "bg-gray-100" : "bg-white"}`}
            >
              <div className="inline-block w-16 h-16 bg-red-600 mb-6" aria-hidden />
              <h2 className="text-2xl font-bold text-black mb-2">Drag and drop page images</h2>
              <p className="text-gray-700 mb-6">or select one or more files</p>
              <p className="text-sm text-gray-600 mb-8">
                JPG, PNG or WebP • Max {MAX_UPLOAD_MB} MB per page
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPTED_MIME_TYPES.join(",")}
                onChange={(e) => e.currentTarget.files && void processFiles(e.currentTarget.files)}
                className="hidden"
              />
              <Button
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                className="bg-black text-white border border-black hover:bg-gray-900 px-8 py-3 font-bold"
              >
                {progress ? `Uploading ${progress.done + 1} of ${progress.total}...` : "Select Files"}
              </Button>
            </div>
          </div>

          <div className="col-span-12 lg:col-span-4">
            <div className="border-l-4 border-red-600 pl-6">
              <h3 className="text-xl font-bold text-black mb-4">How it works</h3>
              <ol className="space-y-4 text-gray-700">
                {[
                  "Upload scanned booklet pages",
                  "AI reads each page and finds every image and diagram",
                  "Each one is cropped at full resolution",
                  "AI writes a description using the page's text and captions",
                ].map((step, i) => (
                  <li key={step} className="flex gap-3">
                    <span className="font-bold text-red-600 flex-shrink-0">{i + 1}</span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
