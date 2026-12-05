import { useEffect } from "react";
import { useLocation, useParams } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { describeStage, isActive, progressPercent } from "@/lib/uploads";
import { Button } from "@/components/ui/button";
import { AppShell, PageSpinner, PageTitle } from "@/components/AppShell";

export default function Processing() {
  const params = useParams<{ uploadId: string }>();
  const uploadId = Number.parseInt(params.uploadId ?? "", 10);
  const [, setLocation] = useLocation();
  const { isAuthenticated } = useAuth();
  const utils = trpc.useUtils();

  const uploadQuery = trpc.processing.getUpload.useQuery(
    { uploadId },
    {
      enabled: isAuthenticated && uploadId > 0,
      retry: false,
      // Poll only while the job is still running.
      refetchInterval: (query) =>
        query.state.data && !isActive(query.state.data.processingStatus) ? false : 2000,
    }
  );
  const retry = trpc.processing.retryUpload.useMutation({
    onSuccess: () => utils.processing.getUpload.invalidate({ uploadId }),
    onError: (error) => toast.error(error.message),
  });

  const status = uploadQuery.data?.processingStatus;
  useEffect(() => {
    if (status === "completed") setLocation(`/results/${uploadId}`, { replace: true });
  }, [status, uploadId, setLocation]);

  const upload = uploadQuery.data;

  return (
    <AppShell requireAuth>
      {uploadQuery.isLoading ? (
        <PageSpinner />
      ) : !upload ? (
        <div className="container py-24 text-center text-lg">Upload not found</div>
      ) : (
        <>
          <PageTitle title="Processing" subtitle={upload.fileName} />
          <div className="container py-16">
            <div className="max-w-2xl mx-auto border border-black p-8">
              <div className="flex justify-between items-center mb-2">
                <span className="text-sm font-bold text-black">{describeStage(upload)}</span>
                <span className="text-sm text-gray-600">{progressPercent(upload)}%</span>
              </div>
              <div
                className="w-full h-2 bg-gray-200 border border-black mb-8"
                role="progressbar"
                aria-valuenow={progressPercent(upload)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="h-full bg-red-600 transition-all duration-300" style={{ width: `${progressPercent(upload)}%` }} />
              </div>

              <div className="grid grid-cols-2 gap-4 mb-8">
                <div className="border-l-4 border-red-600 pl-4">
                  <p className="text-xs text-gray-600 mb-1">DETECTED</p>
                  <p className="text-3xl font-bold text-black">{upload.totalImagesDetected ?? 0}</p>
                </div>
                <div className="border-l-4 border-red-600 pl-4">
                  <p className="text-xs text-gray-600 mb-1">PROCESSED</p>
                  <p className="text-3xl font-bold text-black">{upload.totalImagesProcessed ?? 0}</p>
                </div>
              </div>

              {upload.processingStatus === "failed" && (
                <div className="bg-gray-100 border border-black p-4">
                  <p className="text-sm text-red-600 font-bold mb-2">ERROR</p>
                  <p className="text-gray-700 mb-4">{upload.errorMessage ?? "Processing failed"}</p>
                  <Button
                    onClick={() => retry.mutate({ uploadId })}
                    disabled={retry.isPending}
                    className="bg-black text-white border border-black hover:bg-gray-900 px-6 py-2 font-bold"
                  >
                    {retry.isPending ? "Retrying..." : "Retry"}
                  </Button>
                </div>
              )}

              {isActive(upload.processingStatus) && (
                <p className="text-sm text-gray-600">
                  You can leave this page. Processing continues and the result appears in your archive.
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
}
