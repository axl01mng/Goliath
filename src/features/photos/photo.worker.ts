import { runPhotoJob, type PhotoRequest } from "./scanJobs";

interface WorkerScope {
  onmessage: ((event: MessageEvent<{ id: number; request: PhotoRequest }>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = ({ data: { id, request } }) => {
  try {
    const { result, transfer } = runPhotoJob(request);
    scope.postMessage({ id, ok: true, result }, transfer);
  } catch (err) {
    scope.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
