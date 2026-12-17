import { runJob, type JobRequest } from "./jobs";

interface WorkerScope {
  onmessage: ((event: MessageEvent<{ id: number; request: JobRequest }>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = async (event) => {
  const { id, request } = event.data;
  try {
    const { result, transfer } = await runJob(request, (done, total) => scope.postMessage({ id, progress: { done, total } }));
    scope.postMessage({ id, ok: true, result }, transfer);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    scope.postMessage({ id, ok: false, error: message });
  }
};
