import { useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { isActive } from "@/lib/uploads";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { AppShell, PageSpinner, PageTitle } from "@/components/AppShell";

function downloadText(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

export default function Results() {
  const params = useParams<{ uploadId: string }>();
  const uploadId = Number.parseInt(params.uploadId ?? "", 10);
  const [, setLocation] = useLocation();
  const { isAuthenticated } = useAuth();
  const utils = trpc.useUtils();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [showPageText, setShowPageText] = useState(false);

  const uploadQuery = trpc.processing.getUpload.useQuery(
    { uploadId },
    { enabled: isAuthenticated && uploadId > 0, retry: false }
  );
  const deleteMutation = trpc.processing.deleteUpload.useMutation({
    onSuccess: async () => {
      await utils.processing.listUploads.invalidate();
      toast.success("Upload deleted");
      setLocation("/history");
    },
    onError: (error) => toast.error(error.message),
  });

  const upload = uploadQuery.data;
  const images = upload?.croppedImages ?? [];
  const selected = images.find((img) => img.id === selectedId) ?? images[0] ?? null;

  const exportMarkdown = () => {
    if (!upload) return;
    const sections = images.map((img, i) => {
      const caption = img.description?.contextSummary ? `\n\nCaption: ${img.description.contextSummary}` : "";
      return `## ${i + 1}. ${img.imageType}${caption}\n\n${img.description?.description ?? "_No description_"}`;
    });
    downloadText(
      `${upload.fileName.replace(/\.[^.]+$/, "")}-descriptions.md`,
      `# ${upload.fileName}\n\n${sections.join("\n\n")}\n`
    );
  };

  return (
    <AppShell requireAuth>
      {uploadQuery.isLoading ? (
        <PageSpinner label="Loading results..." />
      ) : !upload ? (
        <div className="container py-24 text-center text-lg">Upload not found</div>
      ) : (
        <>
          <PageTitle
            title="Results"
            subtitle={upload.fileName}
            actions={
              <>
                {images.length > 0 && (
                  <Button
                    onClick={exportMarkdown}
                    className="bg-white text-black border-2 border-black hover:bg-gray-100 px-5 py-2 font-bold"
                  >
                    Export descriptions
                  </Button>
                )}
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      disabled={isActive(upload.processingStatus) || deleteMutation.isPending}
                      className="bg-white text-red-600 border-2 border-red-600 hover:bg-red-50 px-5 py-2 font-bold"
                    >
                      Delete
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Delete this upload?</AlertDialogTitle>
                      <AlertDialogDescription>
                        The page, its cropped images and their descriptions are removed permanently.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction onClick={() => deleteMutation.mutate({ uploadId })}>Delete</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </>
            }
          />

          <div className="container py-12">
            {isActive(upload.processingStatus) && (
              <div className="border-l-4 border-red-600 pl-4 mb-8">
                This page is still being processed.{" "}
                <Link href={`/processing/${uploadId}`} className="font-bold underline">
                  Follow progress
                </Link>
              </div>
            )}
            {upload.processingStatus === "completed" && upload.errorMessage && (
              <div className="border-l-4 border-red-600 pl-4 mb-8 text-gray-700">{upload.errorMessage}</div>
            )}

            <div className="grid grid-cols-12 gap-8">
              {/* Page with detected regions outlined */}
              <div className="col-span-12 lg:col-span-5">
                <h2 className="text-xl font-bold text-black mb-4">Original Page</h2>
                <div className="relative border border-black">
                  <img
                    src={upload.previewImageUrl ?? upload.originalImageUrl}
                    alt="Original booklet page"
                    className="w-full block"
                  />
                  {images.map((img, i) => {
                    const r = img.regionCoordinates;
                    return (
                      <button
                        key={img.id}
                        onClick={() => setSelectedId(img.id)}
                        aria-label={`Select image ${i + 1}: ${img.imageType}`}
                        className={cn(
                          "absolute border-2 transition-colors",
                          selected?.id === img.id ? "border-red-600 bg-red-600/10" : "border-black/60 hover:border-red-600"
                        )}
                        style={{
                          left: `${r.x * 100}%`,
                          top: `${r.y * 100}%`,
                          width: `${r.width * 100}%`,
                          height: `${r.height * 100}%`,
                        }}
                      >
                        <span className="absolute -top-px -left-px bg-black text-white text-xs font-bold px-1">{i + 1}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3 flex gap-4 text-sm">
                  <a href={upload.originalImageUrl} target="_blank" rel="noreferrer" className="underline text-gray-700">
                    Full-resolution original
                  </a>
                  {upload.pageText && (
                    <button onClick={() => setShowPageText((v) => !v)} className="underline text-gray-700">
                      {showPageText ? "Hide page text" : "Show page text"}
                    </button>
                  )}
                </div>
                {showPageText && upload.pageText && (
                  <pre className="mt-3 border border-black p-4 text-sm whitespace-pre-wrap font-sans max-h-96 overflow-y-auto">
                    {upload.pageText}
                  </pre>
                )}
              </div>

              <div className="col-span-12 lg:col-span-7">
                {images.length === 0 ? (
                  !isActive(upload.processingStatus) && (
                    <div className="text-center py-16 border border-black">
                      <p className="text-lg text-gray-600 mb-4">No images were found on this page</p>
                      <Button
                        onClick={() => setLocation("/upload")}
                        className="bg-black text-white border border-black hover:bg-gray-900 px-8 py-3 font-bold"
                      >
                        Upload Another
                      </Button>
                    </div>
                  )
                ) : (
                  <>
                    <h2 className="text-xl font-bold text-black mb-4">Detected Images ({images.length})</h2>
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-3 mb-8">
                      {images.map((img, i) => (
                        <button
                          key={img.id}
                          onClick={() => setSelectedId(img.id)}
                          className={cn(
                            "border-2 p-1 transition-colors text-left",
                            selected?.id === img.id ? "border-red-600 bg-gray-100" : "border-black hover:bg-gray-50"
                          )}
                        >
                          <img
                            src={img.croppedImageUrl}
                            alt={`Image ${i + 1}: ${img.imageType}`}
                            loading="lazy"
                            className="w-full aspect-square object-contain bg-white"
                          />
                          <p className="text-xs text-gray-600 mt-1 capitalize truncate">
                            {i + 1}. {img.imageType}
                          </p>
                        </button>
                      ))}
                    </div>

                    {selected && (
                      <div className="border-2 border-red-600 p-6">
                        <div className="grid grid-cols-12 gap-6">
                          <div className="col-span-12 md:col-span-5">
                            <img
                              src={selected.croppedImageUrl}
                              alt={selected.description?.contextSummary ?? selected.imageType}
                              className="w-full border border-black"
                            />
                            <p className="text-xs text-gray-600 mt-3">
                              Detection confidence: {Math.round(Number.parseFloat(selected.detectionConfidence) * 100)}%
                            </p>
                          </div>
                          <div className="col-span-12 md:col-span-7">
                            <h3 className="text-2xl font-bold text-black mb-4 capitalize">{selected.imageType}</h3>
                            {selected.description?.contextSummary && (
                              <>
                                <h4 className="text-sm font-bold text-black mb-1 uppercase">Caption</h4>
                                <p className="text-gray-700 mb-4">{selected.description.contextSummary}</p>
                              </>
                            )}
                            <h4 className="text-sm font-bold text-black mb-1 uppercase">Description</h4>
                            <p className="text-gray-700 mb-6 leading-relaxed whitespace-pre-line">
                              {selected.description?.description ??
                                (selected.processingStatus === "failed"
                                  ? "The description could not be generated. Retry processing from the archive."
                                  : "Not described yet.")}
                            </p>
                            <div className="flex flex-wrap gap-3">
                              <a href={selected.croppedImageUrl} download={`${upload.fileName.replace(/\.[^.]+$/, "")}-${images.indexOf(selected) + 1}-${selected.imageType}.jpg`}>
                                <Button className="bg-black text-white border border-black hover:bg-gray-900 px-5 py-2 font-bold text-sm">
                                  Download Image
                                </Button>
                              </a>
                              {selected.description && (
                                <Button
                                  onClick={async () => {
                                    await navigator.clipboard.writeText(selected.description!.description);
                                    toast.success("Description copied");
                                  }}
                                  className="bg-white text-black border-2 border-black hover:bg-gray-100 px-5 py-2 font-bold text-sm"
                                >
                                  Copy Description
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
}
