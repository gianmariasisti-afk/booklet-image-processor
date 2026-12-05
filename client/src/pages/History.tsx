import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { describeStage, isActive } from "@/lib/uploads";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { AppShell, PageSpinner, PageTitle } from "@/components/AppShell";

export default function History() {
  const { isAuthenticated } = useAuth();
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();

  const uploadsQuery = trpc.processing.listUploads.useQuery(undefined, {
    enabled: isAuthenticated,
    // Keep statuses fresh while anything is still processing.
    refetchInterval: (query) => (query.state.data?.some((u) => isActive(u.processingStatus)) ? 3000 : false),
  });
  const retry = trpc.processing.retryUpload.useMutation({
    onSuccess: () => utils.processing.listUploads.invalidate(),
    onError: (error) => toast.error(error.message),
  });

  const uploads = uploadsQuery.data ?? [];

  return (
    <AppShell requireAuth>
      <PageTitle
        title="Archive"
        subtitle="Your processed pages"
        actions={
          <Button
            onClick={() => setLocation("/upload")}
            className="bg-red-600 hover:bg-red-700 text-white font-bold px-6 py-2 border-0"
          >
            Upload Pages
          </Button>
        }
      />

      <div className="container py-12">
        {uploadsQuery.isLoading ? (
          <PageSpinner label="Loading archive..." />
        ) : uploads.length === 0 ? (
          <div className="max-w-2xl mx-auto text-center py-16">
            <p className="text-lg text-gray-600 mb-8">No pages processed yet</p>
            <Button
              onClick={() => setLocation("/upload")}
              className="bg-red-600 hover:bg-red-700 text-white font-bold px-8 py-3 border-0"
            >
              Upload Your First Page
            </Button>
          </div>
        ) : (
          <ul className="max-w-4xl mx-auto space-y-4">
            {uploads.map((upload) => {
              const href = isActive(upload.processingStatus) ? `/processing/${upload.id}` : `/results/${upload.id}`;
              return (
                <li key={upload.id} className="border border-black flex hover:bg-gray-50 transition-colors">
                  <Link href={href} className="flex flex-1 min-w-0 gap-4 p-4">
                    <img
                      src={upload.previewImageUrl ?? upload.originalImageUrl}
                      alt=""
                      loading="lazy"
                      className="w-16 h-20 object-cover border border-black flex-shrink-0 bg-white"
                    />
                    <div className="flex-1 min-w-0">
                      <h3 className="text-lg font-bold text-black mb-2 truncate">{upload.fileName}</h3>
                      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                        <span
                          className={cn(
                            "font-bold",
                            upload.processingStatus === "failed" ? "text-red-600" : "text-black"
                          )}
                        >
                          {describeStage(upload)}
                        </span>
                        <span className="text-gray-600">{new Date(upload.createdAt).toLocaleString()}</span>
                      </div>
                      {upload.processingStatus === "failed" && upload.errorMessage && (
                        <p className="text-sm text-gray-600 mt-1 truncate">{upload.errorMessage}</p>
                      )}
                    </div>
                  </Link>
                  {upload.processingStatus === "failed" && (
                    <div className="flex items-center pr-4">
                      <Button
                        onClick={() => retry.mutate({ uploadId: upload.id })}
                        disabled={retry.isPending}
                        className="bg-black text-white border border-black hover:bg-gray-900 px-4 py-2 font-bold text-sm"
                      >
                        Retry
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </AppShell>
  );
}
