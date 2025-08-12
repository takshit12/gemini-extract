# Backend API and Jobs Integration Guide

This guide explains the backend API surface, async job model, and how to integrate the extractor backend into any application.

## Endpoints

### POST /api/extract
- Content-Type: multipart/form-data
- Field: `file` (.pdf)
- Response:
```json
{ "job_id": "<uuid>", "status": "queued" }
```
- Status: 202 Accepted

### GET /api/status/:jobId
- Response:
```json
{ "job_id": "<uuid>", "status": "queued|processing|done|error", "error": "optional" }
```

### GET /api/result/:jobId
- Response: JSON extracted from PDF
- Status: 200 (or 409 if not yet `done`)

## Request Lifecycle

1. Receive PDF via `multer` → save to temp folder.
2. Create `job_id`; enqueue background worker.
3. Upload to Gemini Files → wait `ACTIVE`.
4. `models.generateContent({ responseMimeType: 'application/json', responseSchema })`.
5. Parse and lightly normalize the model JSON.
6. Delete local and remote files; set job result.
7. Client polls status and fetches result.

## Background Worker (extract.js)
- Upload: `ai.files.upload({ file, config: { mimeType: 'application/pdf', displayName } })`
- Wait ACTIVE: loop `ai.files.get({ name })` until `state === 'ACTIVE'`
- Generate: `ai.models.generateContent({ model, contents, config: { responseMimeType, responseSchema } })`
- Parse: `const json = JSON.parse(response.text)`
- Normalize: small format fixes (e.g., prices `.00`, `SL-` removal)
- Cleanup: `ai.files.delete({ name })` + `fs.unlink(localPath)`

## Job Storage
- In-memory `Map` keyed by `job_id`.
- Use Redis or database for production durability.

## Error Handling
- Upload failure → delete temp file, set `status=error`.
- Generation failure → attempt remote delete, delete temp file, set `status=error`.
- Cleanup failures are logged as warnings.

## Example cURL Flow
```bash
curl -F "file=@/absolute/path/to/document.pdf" http://localhost:3000/api/extract
# => { "job_id": "...", "status": "queued" }

curl http://localhost:3000/api/status/<job_id>
# poll until status === done

curl http://localhost:3000/api/result/<job_id>
# => JSON
```

## Authentication and Rate Limiting
- If your app requires auth, add middleware before the router.
- Consider rate limiting to protect the service and downstream costs.

## Extending the API
- Add `DELETE /api/job/:jobId` to forget results if needed.
- Add `GET /api/jobs/:jobId/logs` if you persist logs per job.

## Operational Concerns
- Memory store does not survive restarts.
- Large PDFs can be slow; measure and budget for timeouts.
- Observe token usage and set quotas.
