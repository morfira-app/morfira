/**
 * A fake `Response` for the fetch tests.
 *
 * It must offer a **stream**, not just `text()`: The fetch reads the response as a stream with a
 * counter so that an overlong response is aborted instead of arriving in full first.
 */
export function response(init: {
  status: number;
  location?: string;
  body?: string | Uint8Array;
  contentType?: string;
  contentLength?: number;
  disposition?: string;
  /** `Link: <…>; rel="next"` — the header through which many APIs let you page. */
  linkHeader?: string;
}): Response {
  const headers = new Headers();
  if (init.location) headers.set('location', init.location);
  if (init.contentType) headers.set('content-type', init.contentType);
  if (init.contentLength !== undefined) headers.set('content-length', String(init.contentLength));
  if (init.disposition) headers.set('content-disposition', init.disposition);
  if (init.linkHeader) headers.set('link', init.linkHeader);
  // The fetch reads the response **as a stream with a counter** (size limit), not via `text()`.
  const bytes =
    typeof init.body === 'string'
      ? new TextEncoder().encode(init.body)
      : (init.body ?? new Uint8Array());
  return {
    status: init.status,
    ok: init.status >= 200 && init.status < 300,
    headers,
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        if (bytes.length > 0) controller.enqueue(bytes);
        controller.close();
      },
    }),
    text: async () => new TextDecoder().decode(bytes),
  } as unknown as Response;
}
