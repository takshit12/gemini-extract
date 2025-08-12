# Using Your Own Frontend

This document shows how to integrate the extractor backend with any custom frontend stack (React, Next.js, Vue, Angular, native mobile, etc.). The API is plain HTTP.

## Minimal Sequence

1. User selects a `.pdf`.
2. Frontend sends `multipart/form-data` to `POST /api/extract`.
3. Read `{ job_id }` from the `202` response.
4. Poll `GET /api/status/:jobId` until `status === 'done'`.
5. Fetch `GET /api/result/:jobId` and render the JSON.

## React Example
```tsx
async function upload(pdfFile: File) {
  const fd = new FormData();
  fd.append('file', pdfFile);
  const r = await fetch('/api/extract', { method: 'POST', body: fd });
  const body = await r.json();
  return body.job_id as string;
}

async function poll(jobId: string) {
  while (true) {
    const r = await fetch(`/api/status/${jobId}`);
    const s = await r.json();
    if (s.status === 'done') break;
    if (s.status === 'error') throw new Error(s.error || 'Extraction failed');
    await new Promise((res) => setTimeout(res, 1500));
  }
  const res = await fetch(`/api/result/${jobId}`);
  return res.json();
}
```

## Next.js (App Router) Tips
- Use a server action or an API route that proxies to the backend.
- In dev, configure a proxy to `http://localhost:3000`.
- Use SWR/React Query for polling if you prefer declarative fetching.

## Vue/Angular
- Use standard `FormData` and `fetch`/`axios` to POST to `/api/extract`.
- Implement a polling loop with `setInterval` or a composable/service.

## Native Mobile (iOS/Android)
- Use HTTP multipart upload libraries to POST the file.
- Poll using a timer until complete.
- On success, parse JSON and show in your app.

## Handling Large Files
- Show progress UI on upload.
- Use chunked uploads/proxy tuning if needed.
- Surface server errors (invalid key, file too large).

## Error UI
- Display `status=error` messages from `/api/status/:jobId`.
- Provide a retry button to re-upload.

## Security
- Never expose service keys in the frontend.
- If needed, authenticate frontend requests to your backend before calling `/api/extract`.

## Customization
- Add a “Download JSON” button once you receive data.
- Add client-side schema validation to highlight missing fields.
- Convert the JSON to CSV for user export.
