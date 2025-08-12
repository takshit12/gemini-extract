import express from 'express';
import multer from 'multer';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { GoogleGenAI, createPartFromUri, createUserContent } from '@google/genai';

const router = express.Router();
const upload = multer({ dest: path.join(process.cwd(), 'uploads') });

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const jobs = new Map();
const setJob = (id, data) => jobs.set(id, { ...(jobs.get(id) || {}), ...data });

function getJsonSchema() {
  return {
    type: 'object',
    properties: {
      indent_number: { type: 'string', description: "Allocation/indent reference number from the header (e.g., 'NO.CCI/HO/SALES/ 2024-25')" },
      final_allocation_date: { type: 'string', description: 'Date of the allocation letter in YYYY-MM-DD format' },
      firm_name: { type: 'string', description: 'Name of the mill/buyer company' },
      total_bales: { type: 'string', description: 'Total quantity of bales across all lots (from TOTAL row at bottom)' },
      deposit_terms: { type: 'string', description: 'Deposit payment terms from bottom of document' },
      payment_terms: { type: 'string', description: 'Payment terms from bottom of document' },
      lots: {
        type: 'array',
        description: "Array of individual cotton lots. CRITICAL: Capture complete rows even when split across pages",
        items: {
          type: 'object',
          properties: {
            auction_code: { type: 'string', description: 'Auction short code like ABC/123456' },
            indent_reference: { type: 'string', description: 'Indent/tender reference from Indent No column; ends with /' },
            buyer_type: { type: 'string', description: 'Type of buyer; convert to lowercase' },
            center_name: { type: 'string', description: 'Center/location name; single word; exclude Branch/Center words' },
            variety: { type: 'string', description: 'Cotton variety from Variety column (before branch name)' },
            branch_name: { type: 'string', description: 'Branch name; always ends with "Branch" e.g., Akola Branch' },
            fibre_length: { type: 'string', description: "Staple/fibre length; normalize like '28 mm' (strip 'SL-')" },
            crop_year: { type: 'string', description: 'Crop year e.g., 2024-25' },
            bale_quantity: { type: 'integer', description: 'Quantity in number of bales' },
            offer_price: { type: 'number', description: 'Offer rate in Rupees (numeric only, no symbols) e.g., 55000' },
            bid_price: { type: 'number', description: 'Bid rate in Rupees (numeric only, no symbols) e.g., 55000' },
            cci_discount: { type: 'string', description: "Discount as string; normalize to '0' if applicable (no '/-')" },
            brokerage_rate: { type: 'number', description: 'Brokerage rate in Rupees' },
            otr_price: { type: 'string', description: "Net sale rate as string with .00 decimals e.g., '55000.00' (no '/-')" },
            allocation_days: { type: 'integer', description: 'Lifting period in days (extract number from remarks)' },
            lifting_period: { type: 'string', description: "Lifting period string e.g., '60 days'" },
            remarks: { type: 'string', description: 'Full remarks text from table' },
            zone: { type: 'string', description: 'Zone based on branch mapping' },
            allocation_status: { type: 'string', description: "Status of allocation; set to 'active' for new entries" },
            contractupload: { type: 'string', description: "Contract upload status; set to 'pending' for new entries" },
            error_flag: { type: 'boolean', description: 'Set to false for successful extraction' },
            needs_manual_review: { type: 'boolean', description: 'Manual review flag (based on extraction confidence)' },
            resolved: { type: 'boolean', description: 'Resolution status; set to false for new entries' }
          },
          required: ['auction_code','indent_reference','buyer_type','center_name','variety','branch_name','fibre_length','crop_year','bale_quantity','offer_price','bid_price','cci_discount','brokerage_rate','otr_price','allocation_days','lifting_period','remarks','zone','allocation_status','contractupload','error_flag','needs_manual_review','resolved']
        }
      }
    },
    required: ['indent_number','final_allocation_date','firm_name','total_bales','deposit_terms','payment_terms','lots']
  };
}

async function waitActive(fileName, timeoutMs = 60000) {
  const start = Date.now();
  while (true) {
    const meta = await ai.files.get({ name: fileName });
    const state = meta.state?.name || meta.state;
    if (state === 'ACTIVE') return;
    if (Date.now() - start > timeoutMs) throw new Error('Timed out waiting for file ACTIVE');
    await new Promise(r => setTimeout(r, 1000));
  }
}

async function backgroundExtract(jobId, localPath, originalName) {
  try {
    setJob(jobId, { status: 'processing' });

    const uploaded = await ai.files.upload({ file: localPath, config: { displayName: originalName, mimeType: 'application/pdf' } });

    await waitActive(uploaded.name);

    const prompt = `
      Based on the content of the provided PDF document, extract the information
      and structure it precisely according to the provided JSON schema.
      Pay close attention to the descriptions for each field.
      Ensure all data from the tables, headers, and footers is captured accurately.
      If a row in a table is split across two pages, combine it into a single record in the 'lots' array.
    `;
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: createUserContent([
        createPartFromUri(uploaded.uri, uploaded.mimeType),
        prompt,
      ]),
      config: {
        responseMimeType: 'application/json',
        responseSchema: getJsonSchema(),
      }
    });

    const text = response.text?.trim?.() ?? null;
    if (!text) {
      throw new Error('Empty response from model');
    }
    let json = JSON.parse(text);
    json = normalizeResult(json);

    try { await ai.files.delete({ name: uploaded.name }); } catch {}
    try { await fs.unlink(localPath); } catch {}

    setJob(jobId, { status: 'done', result: json });
  } catch (err) {
    try { await fs.unlink(localPath); } catch {}
    setJob(jobId, { status: 'error', error: String(err?.message || err) });
  }
}

router.post('/extract', upload.single('file'), async (req, res) => {
  if (!process.env.GEMINI_API_KEY) return res.status(500).json({ error: 'GEMINI_API_KEY missing' });
  const f = req.file;
  if (!f || path.extname(f.originalname).toLowerCase() !== '.pdf') {
    if (f) await fs.unlink(f.path).catch(() => {});
    return res.status(400).json({ error: 'Please upload a .pdf' });
  }

  const jobId = crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  setJob(jobId, { status: 'queued' });

  void backgroundExtract(jobId, f.path, f.originalname);

  return res.status(202).json({ job_id: jobId, status: 'queued' });
});

router.get('/status/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'job not found' });
  res.json({ job_id: req.params.jobId, status: job.status, error: job.error });
});

router.get('/result/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'job not found' });
  if (job.status !== 'done') return res.status(409).json({ error: 'job not complete' });
  res.json(job.result);
});

export default router;


// --- Normalization helpers ---
function normalizeResult(doc) {
  if (!doc || typeof doc !== 'object') return doc;
  if (doc.final_allocation_date) doc.final_allocation_date = normalizeDate(doc.final_allocation_date);
  if (Array.isArray(doc.lots)) {
    // Let the model perform split-row merging per prompt; avoid heuristic over-merge here
    doc.lots = doc.lots.map(normalizeLot);
  }
  return doc;
}

function normalizeLot(l) {
  const lot = { ...l };
  // Prices
  lot.bid_price = normalizeIntegerPrice(lot.bid_price);
  lot.offer_price = normalizeIntegerPrice(lot.offer_price);
  lot.brokerage_rate = normalizeIntegerPrice(lot.brokerage_rate);
  lot.otr_price = normalizeOtr(lot.otr_price, lot.bid_price ?? lot.offer_price);
  // Fibre
  if (typeof lot.fibre_length === 'string') lot.fibre_length = lot.fibre_length.replace(/^SL-\s*/i, '').trim();
  // Lifting period
  if (typeof lot.lifting_period === 'string') lot.lifting_period = normalizeLifting(lot.lifting_period);
  // Defaults
  lot.allocation_status = 'active';
  lot.contractupload = 'pending';
  lot.error_flag = false;
  lot.needs_manual_review = false;
  lot.resolved = false;
  // Zone inference from branch
  if (typeof lot.branch_name === 'string') lot.zone = inferZone(lot.branch_name);
  return lot;
}

function normalizeIntegerPrice(n) {
  if (n == null) return n;
  // Keep only digits
  const digits = String(n).replace(/[^0-9]/g, '');
  if (!digits) return 0;
  let val = Number(digits);
  // Heuristic: if value seems in hundreds (3-4 digits) but prices are typically 5 digits, scale by 10
  if (val >= 1000 && val < 10000) val = val * 10;
  // If value looks like already 5 digits or more, keep as-is
  return val;
}

function normalizeOtr(otr, fallbackIntPrice) {
  if (otr != null) {
    const cleaned = String(otr).replace(/[^0-9.]/g, '');
    // If it already has a decimal, keep integer part only
    const parts = cleaned.split('.');
    const intPart = parts[0].replace(/[^0-9]/g, '');
    if (intPart) return `${Number(intPart).toFixed(0)}.00`;
  }
  // Fallback to integer price
  const base = normalizeIntegerPrice(fallbackIntPrice ?? 0);
  return `${base.toFixed(0)}.00`;
}

function normalizeDate(s) {
  // Convert formats like 01-APR-25 to 2025-04-01
  const m = String(s).trim().toUpperCase();
  const map = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
  const m1 = m.match(/^(\d{2})-([A-Z]{3})-(\d{2})$/);
  if (m1) {
    const [_, dd, mon, yy] = m1;
    const yyyy = Number(yy) > 50 ? `19${yy}` : `20${yy}`; // crude pivot
    return `${yyyy}-${map[mon]}-${dd}`;
  }
  // If already ISO-ish, return as-is
  if (/^\d{4}-\d{2}-\d{2}$/.test(m)) return m;
  return m;
}

function normalizeLifting(s) {
  const m = String(s).match(/(\d{1,3})\s*days/i);
  return m ? `${m[1]} days` : String(s).trim();
}

function inferZone(branch) {
  const b = branch.toLowerCase();
  const map = [
    ['adilabad', 'South Zone'], ['coimbatore', 'South Zone'], ['guntur', 'South Zone'],
    ['hubli', 'South Zone'], ['mahabubnagar', 'South Zone'], ['rayagada', 'South Zone'], ['warangal', 'South Zone'],
    ['sirsa', 'Other than South Zone'],
    ['ahmedabad', 'Other'], ['akola', 'Other'], ['aurangabad', 'Other'], ['bathinda', 'Other'], ['bhilwara', 'Other'],
    ['indore', 'Other'], ['rajkot', 'Other'], ['sriganganagar', 'Other']
  ];
  for (const [key, zone] of map) {
    if (b.includes(key)) return zone;
  }
  return '';
}

function mergeSplitLots(lots) {
  // Simple heuristic: if consecutive lots share the same 6-digit number split across auction_code/indent_reference, merge.
  const merged = [];
  for (const lot of lots) {
    const prev = merged[merged.length - 1];
    if (prev && shouldMerge(prev, lot)) {
      merged[merged.length - 1] = mergeTwo(prev, lot);
    } else {
      merged.push(lot);
    }
  }
  return merged;
}

function shouldMerge(a, b) {
  // Merge if one has auction_code like 'AUG/' and the next has only the number part, or indent refs are clearly split
  const codeA = String(a.auction_code || '');
  const codeB = String(b.auction_code || '');
  if (/^[A-Z]{3}\/$/i.test(codeA) && /^\d{6}$/.test(codeB)) return true;
  const irA = String(a.indent_reference || '');
  const irB = String(b.indent_reference || '');
  if (irA && irB && (irA + irB).length >= 10 && (irA.endsWith('/') || irB.startsWith('/'))) return true;
  return false;
}

function mergeTwo(a, b) {
  // Prefer non-empty fields from either; sum bale_quantity; keep prices from the more complete record
  const out = { ...a };
  for (const k of Object.keys(b)) {
    if (!out[k] && b[k]) out[k] = b[k];
  }
  if (typeof a.bale_quantity === 'number' && typeof b.bale_quantity === 'number') {
    out.bale_quantity = a.bale_quantity + b.bale_quantity;
  }
  // Normalize indent_reference and auction_code formats after merge
  if (out.indent_reference) out.indent_reference = normalizeIndent(out.indent_reference);
  if (out.auction_code) out.auction_code = normalizeAuctionCode(out.auction_code);
  // Keep center_name as-is; don't drop even if it includes 'Branch' to avoid losing data
  return out;
}

function normalizeIndent(ir) {
  let s = String(ir).replace(/\s+/g, '');
  // Ensure it ends with '/'
  if (!s.endsWith('/')) s = `${s}/`;
  // Ensure like ABC/123...
  const m = s.match(/^([A-Z]{3})\/(\d+)\/?$/i);
  if (m) return `${m[1].toUpperCase()}/${m[2]}/`;
  return s;
}

function normalizeAuctionCode(ac) {
  const m = String(ac).match(/^([A-Z]{3})\/(\d{6})$/i);
  if (m) return `${m[1].toUpperCase()}/${m[2]}`;
  // If split parts or extra spaces, compress digits and rebuild
  const letters = (String(ac).match(/[A-Za-z]{3}/) || [''])[0].toUpperCase();
  const digits = (String(ac).match(/\d{6}/) || [''])[0];
  if (letters && digits) return `${letters}/${digits}`;
  return String(ac).replace(/\s+/g, '');
}
