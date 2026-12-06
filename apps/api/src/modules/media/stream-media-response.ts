import type { Response } from 'express';
import type { Readable, Transform } from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';

/** Own every opened stream, including when a client leaves before piping starts. */
export async function streamMediaResponse(
  res: Response,
  source: Readable,
  headers:
    | Readonly<Record<string, string | number>>
    | ((signal: AbortSignal) => Promise<Readonly<Record<string, string | number>>>),
  transforms: readonly Transform[] = [],
): Promise<void> {
  const inputs = [source, ...transforms];
  // A restricted legacy object may need a bounded signature probe before its
  // content headers are known. Keep that read under the same stream ownership
  // as piping, including a browser leaving while the probe is still pending.
  const preparationAbort = new AbortController();
  let upstreamError: Error | null = inputs.find((stream) => stream.errored)?.errored ?? null;
  let origin: 'response' | 'upstream' | undefined = upstreamError
    ? 'upstream'
    : res.destroyed || res.writableEnded
      ? 'response'
      : undefined;
  const onUpstreamError = (error: Error) => {
    origin ??= 'upstream';
    if (!upstreamError || !isDisconnectError(error)) upstreamError = error;
  };
  const upstreamClosures = inputs.map((stream) => () => {
    if (!stream.readableEnded) origin ??= 'upstream';
  });
  const onResponseClose = () => {
    if (!res.writableFinished) {
      origin ??= 'response';
      preparationAbort.abort();
    }
  };
  const onResponseError = () => {
    origin ??= 'response';
    preparationAbort.abort();
  };

  res.on('close', onResponseClose);
  res.on('error', onResponseError);
  const settled = inputs.map((stream, index) => {
    stream.on('error', onUpstreamError);
    stream.on('close', upstreamClosures[index]);
    // Observe errors before starting; destroy() can complete asynchronously.
    // The listeners above retain genuine failures for the caller below.
    return finished(stream, { cleanup: true }).catch(() => undefined);
  });

  let failure: unknown;
  try {
    if (origin !== 'response') {
      const prepared =
        typeof headers === 'function' ? await headers(preparationAbort.signal) : headers;
      // The response can close during asynchronous header preparation. Never
      // attach download headers or hand a closed response to pipeline then.
      if (!res.destroyed && !res.writableEnded) {
        for (const [name, value] of Object.entries(prepared)) res.setHeader(name, value);
        await pipeline([source, ...transforms, res]);
      }
    }
  } catch (error) {
    failure = error;
  } finally {
    // Node can reject a pipeline into an already closed response before it
    // takes ownership of the source. autoClose only helps once it is destroyed.
    for (const stream of inputs) stream.destroy();
    await Promise.all(settled);
    inputs.forEach((stream, index) => {
      stream.off('error', onUpstreamError);
      stream.off('close', upstreamClosures[index]);
    });
    res.off('close', onResponseClose);
    res.off('error', onResponseError);
  }

  // A read/size failure also makes pipeline destroy the response. Its final
  // `destroyed` flag alone cannot distinguish that fault from a browser abort.
  if (upstreamError && !(origin === 'response' && isDisconnectError(upstreamError))) {
    throw upstreamError;
  }
  if (failure !== undefined && !(origin === 'response' && isDisconnectError(failure))) {
    throw failure;
  }
}

function isDisconnectError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return (
    code === 'ERR_STREAM_PREMATURE_CLOSE' ||
    code === 'ERR_STREAM_UNABLE_TO_PIPE' ||
    code === 'ECONNRESET' ||
    code === 'EPIPE'
  );
}
