import { useRef, useState } from 'react';

export default function PdfExtractor() {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [jobId, setJobId] = useState(null);
  const [jsonText, setJsonText] = useState('');
  const [error, setError] = useState('');

  async function poll(job) {
    setStatus('Processing with Gemini...');
    while (true) {
      const r = await fetch(`/api/status/${job}`);
      if (!r.ok) throw new Error('Status check failed');
      const s = await r.json();
      if (s.status === 'done') {
        const res = await fetch(`/api/result/${job}`);
        const data = await res.json();
        setJsonText(JSON.stringify(data, null, 2));
        setStatus('');
        break;
      }
      if (s.status === 'error') {
        throw new Error(s.error || 'Extraction failed');
      }
      await new Promise(r => setTimeout(r, 1500));
    }
  }

  async function onSubmit(e) {
    e.preventDefault();
    setError('');
    setJsonText('');
    setJobId(null);
    setBusy(true);
    setStatus('Uploading file...');

    const file = inputRef.current?.files?.[0];
    if (!file) {
      setBusy(false);
      setStatus('');
      setError('Please select a PDF first.');
      return;
    }

    const fd = new FormData();
    fd.append('file', file);

    try {
      setStatus('Sending to server...');
      const resp = await fetch('/api/extract', { method: 'POST', body: fd });
      const body = await resp.json();

      if (resp.status === 202 && body.job_id) {
        setJobId(body.job_id);
        await poll(body.job_id);
      } else if (resp.ok) {
        setJsonText(JSON.stringify(body, null, 2));
        setStatus('');
      } else {
        throw new Error(body.error || `HTTP ${resp.status}`);
      }
    } catch (err) {
      setError(err?.message || String(err));
      setStatus('');
    } finally {
      setBusy(false);
      e.target.reset();
    }
  }

  return (
    <div className="max-w-3xl mx-auto p-4">
      <h1 className="text-2xl font-bold mb-4">PDF Data Extractor (Gemini)</h1>
      <form onSubmit={onSubmit} className="space-y-4 bg-white p-4 rounded border">
        <input ref={inputRef} type="file" accept=".pdf" className="block w-full" disabled={busy} />
        <button className="px-4 py-2 bg-blue-600 text-white rounded disabled:bg-gray-400" disabled={busy} type="submit">
          {busy ? 'Processing���' : 'Extract'}
        </button>
        {status && <p className="text-gray-600">{status}{jobId ? ` (Job: ${jobId})` : ''}</p>}
        {error && <pre className="text-red-500 whitespace-pre-wrap">{error}</pre>}
      </form>

      {jsonText && (
        <div className="mt-6">
          <h2 className="text-xl font-semibold mb-2">Extracted JSON</h2>
          <pre className="bg-gray-900 text-white p-3 rounded overflow-auto text-sm">{jsonText}</pre>
        </div>
      )}
    </div>
  );
}
