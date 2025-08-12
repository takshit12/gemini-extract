# Schema and Normalization: Deep Dive

This document details the JSON schema strategy and post-generation normalization used by the extractor backend.

## Schema Philosophy
- Use descriptive `description` on fields to guide Gemini.
- Avoid strict regex/patterns that cause missing rows or placeholder values.
- Request `responseMimeType: 'application/json'` and pass the schema to `responseSchema`.

## Key Fields
- `indent_number`: From letter header (e.g., NO.CCI/HO/SALES/ 2024-25)
- `final_allocation_date`: Prefer ISO `YYYY-MM-DD`
- `firm_name`: Company name
- `total_bales`: Aggregate bales from table total
- `deposit_terms`, `payment_terms`: Footer text
- `lots`: Array of table rows merged across page breaks
  - `auction_code`: e.g., ABC/123456
  - `indent_reference`: e.g., AUG/2425101556/
  - `center_name`, `variety`, `branch_name`, `fibre_length`, `crop_year`
  - `bale_quantity`, `offer_price`, `bid_price`, `cci_discount`, `brokerage_rate`, `otr_price`
  - `allocation_days`, `lifting_period`, `remarks`
  - `zone`, `allocation_status`, `contractupload`, `error_flag`, `needs_manual_review`, `resolved`

## Hints in Descriptions
- `otr_price`: “string with .00 decimals; no '/-' suffix”
- `fibre_length`: “strip 'SL-' and produce 'NN mm'”
- `allocation_status`: “set 'active' for new entries”
- `contractupload`: “set 'pending' for new entries”
- `zone`: Derived by mapping branch to zone

## Normalization Steps
- Prices:
  - Ensure `.00` display for `otr_price` only
  - Avoid changing integer magnitude (no auto-multiplying unless clearly missing a digit)
- Fibre length: `SL-28 mm` → `28 mm`
- Lifting period: Extract `NN days` when present
- Indent/Auction codes: trim extra spaces; ensure trailing slash for `indent_reference` if obviously missing
- No heuristic merging of lots (the model merges split rows per prompt)

## Avoiding Over-Constraint
- Strict patterns led to:
  - Model omitting rows to stay valid
  - Placeholder outputs like `AUG/000000`
- Solution: favor descriptions and post-fixes instead of gating patterns.

## Evolving the Schema
- Start descriptive; observe outputs on a corpus of PDFs
- Add gentle normalization where patterns are consistent
- Only add regex/pattern constraints if they don’t reduce recall

## Testing
- Maintain golden JSON for representative PDFs
- Validate shape and key formats, not exact text where OCR variance exists
- Unit test normalization helpers to prevent regressions
