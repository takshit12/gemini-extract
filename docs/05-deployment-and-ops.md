# Deployment and Operations

This guide covers configuration, deployment, scaling, and observability for the extractor backend.

## Configuration
- `.env`
  - `GEMINI_API_KEY=...` (AI Studio key)
  - `PORT=3000`
- Reverse proxy (e.g., Nginx) body size limits for PDFs
- Temp directory permissions for uploads

## Running Locally
```bash
cd gemini-extractor/backend
npm install
npm start
```

## Production Considerations
- Replace in-memory job store with Redis
- Add health endpoints (`/healthz`, `/readyz`)
- Structured logging (e.g., pino) with job_id tracing
- Rate limiting and error boundaries
- Secure upload path; scan PDFs in regulated environments

## Scaling
- Horizontal scaling of backend instances behind a load balancer
- Sticky sessions not required (status/result can be fetched from Redis)
- Consider a worker process for background jobs if traffic grows

## Observability
- Metrics to track:
  - Job queue length, active jobs, completion times
  - Upload/generation latency percentiles
  - Error rates (upload, ACTIVE wait, generation)
  - Token usage and model version metadata
- Tracing: instrument upload → ACTIVE wait → generation spans

## Cost & Quotas
- Monitor API quota and token usage
- Cache results for commonly reprocessed PDFs by hash if appropriate

## Security
- Validate file extension/type and size limits
- Store secrets in a secure vault (not in repo)
- Use HTTPS end-to-end; secure proxies and headers

## Backup & DR
- If persisting results, back up DB regularly
- Keep model version and schema version tags in results for replay

## Common Runbooks
- API key invalid: rotate GEMINI_API_KEY and restart
- Persistent 5xx from API: exponential backoff; retry later
- Storage spikes: ensure temp cleanup jobs; enforce TTL on results

## Upgrade Notes
- Keep `@google/genai` up to date for API improvements
- Pin Node LTS in container images
- Regression-test normalization if schema changes
