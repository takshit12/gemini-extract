# Gemini PDF Extractor: What Was Built, How It Works, and Why

This document explains exactly what is implemented in `gemini-extractor/`, how each part works, and the design choices made to reliably extract structured JSON from PDFs using the Gemini Developer API.

- Backend: Node.js + Express 4
- SDK: `@google/genai` (official Google Gen AI JavaScript SDK)
- Flow: Upload → wait ACTIVE → structured JSON → normalize → cleanup
- Async jobs: In-memory job store with status/result endpoints
- Frontend: Optional demo; you can use your own frontend

---

## 1) High-Level Flow

1. Client POSTs a `.pdf` to `/api/extract`.
2. Server saves the file, creates a `job_id`, and returns `202 { job_id }` immediately.
3. Background worker uploads the file to Gemini Files API and waits until `ACTIVE`.
4. Worker calls `models.generateContent()` with `responseMimeType: 'application/json'` and a descriptive `responseSchema`.
5. The JSON text is parsed and lightly normalized (format fixes only).
6. Local temp file and remote Gemini file are deleted; result is stored in-memory by `job_id`.
7. Client polls `/api/status/:jobId` and then fetches `/api/result/:jobId` when done.

```mermaid
sequenceDiagram
  participant U as User
  participant F as Frontend (Your App)
  participant B as Backend (Express)
  participant G as Gemini API

  U->>F: Choose PDF
  F->>B: POST /api/extract (multipart)
  B-->>F: 202 { job_id }
  loop background
    B->>G: files.upload()
    B->>G: files.get() until ACTIVE
    B->>G: models.generateContent({ responseMimeType: 'application/json', responseSchema })
    G-->>B: JSON string
    B->>B: normalize JSON (format fixes)
    B->>B: delete local + remote files
    B-->>F: status: done
  end
  F->>B: GET /api/result/:jobId
  B-->>F: JSON
```

---

## 2) Why This Architecture

- PDF processing + LLM generation can be long-running. Immediate `202` avoids gateway and browser timeouts.
- The `ACTIVE` wait guarantees the file is usable by the model.
- A descriptive schema and prompt help guide the model toward a clean JSON shape while avoiding excessive constraints that cause missing data.
- Light normalization standardizes minor format differences without risking data loss.

---

## 3) Repository Layout

```
 gemini-extractor/
 ├─ backend/
 │  ├─ server.js                # Express app and middleware
 │  ├─ routes/
 │  │  └─ extract.js           # Upload → ACTIVE → generate → normalize → cleanup
 │  ├─ uploads/                # Temporary storage for incoming PDFs (gitignored)
 │  ├─ package.json
 │  └─ .env                    # GEMINI_API_KEY, PORT
 │
 ├─ frontend/                  # Optional demo UI (Vite + React)
 │  ├─ src/pages/PdfExtractor.jsx
 │  ├─ vite.config.js          # Proxy /api → backend:3000 in dev
 │  └─ package.json
 │
 └─ docs/                      # Documentation for integrators and ops
```

Only the backend is required to integrate into your app. The frontend demonstrates the flow.

---

## 4) Backend Responsibilities

- Accept a single `.pdf` via `multer`
- Generate `job_id`, return `202` so client can poll
- Background task uploads to Gemini Files, waits `ACTIVE`
- Generate structured JSON response from the model using a schema and descriptive prompt
- Normalize output minimally and delete artifacts (temp + remote)
- Provide status/result endpoints for polling

---

## 5) Async Job Model

- In-memory `Map(job_id → { status, result, error })`
- Status transitions: `queued → processing → done|error`
- This keeps HTTP workers free; the job continues if the client drops
- For production, swap the Map for Redis or a durable store

---

## 6) Structured Output Strategy

- We use `responseMimeType: 'application/json'` to instruct Gemini to emit valid JSON.
- The `responseSchema` includes descriptive `description` for each field to nudge formatting (e.g., `.00` decimals for `otr_price`, strip `SL-` from `fibre_length`).
- We avoid strict regex/enums that reduce recall; the Python baseline showed that descriptions help more than rigid patterns for OCR-like data.

---

## 7) Normalization Philosophy

Normalization runs after generation and aims to fix presentation rather than content:
- Ensure `otr_price` ends with `.00` without changing numeric magnitude
- Trim `/ -` suffixes from prices
- Standardize `fibre_length` from `SL-28 mm` to `28 mm`
- Normalize `lifting_period` to `NN days` when clearly present
- Keep lots as emitted by the model (no heuristic merging that could collapse rows)

---

## 8) Error Handling and Cleanup

- If uploading to Gemini fails: remove local file, mark job `error`
- If generation fails: attempt remote delete, remove local file, mark job `error`
- Always delete remote file after success to avoid storage costs
- Log non-fatal cleanup failures and continue

---

## 9) Security Considerations

- Accept `.pdf` only; consider MIME and size checks upstream
- Keep API key in backend `.env`
- Sanitize filenames and avoid writing user paths directly
- Consider AV scanning if working with untrusted PDFs

---

## 10) Integrating With Your Own Frontend

- Send `multipart/form-data` with field name `file` to `POST /api/extract`
- Read `{ job_id }` from the `202` response
- Poll `GET /api/status/:jobId` until `status === 'done'`
- Fetch `GET /api/result/:jobId` to get the final JSON

Any web/mobile stack can do this since the API is plain HTTP.

---

## 11) Deployment Notes

- Set `GEMINI_API_KEY` in environment or `.env`
- Configure a reverse proxy and body size limits suitable for PDFs
- Replace in-memory store with Redis to survive restarts
- Add health endpoints and structured logging in production

---

## 12) Extending the Schema

- Add new fields with strong `description` to guide the model
- Avoid strict patterns at first; measure recall/precision before tightening
- Add normalization steps only for deterministic fixes observed in your data

---

## 13) Summary

This reference shows a robust, minimal surface area for Gemini-based PDF-to-JSON extraction:
- Async jobs + polling to survive long operations
- Descriptive schema + prompt to guide output
- Minimal normalization to standardize without data loss
- A clean HTTP API that any frontend can consume

