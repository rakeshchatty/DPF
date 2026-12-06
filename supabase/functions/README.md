# Supabase Edge Functions – next implementation

Implement these functions using Supabase Edge Functions. Keep the service-role key in Edge Function secrets only.

## issue-approval-link
Input: `{ "inspection_id": "<uuid>" }`
1. Require an authenticated technician.
2. Verify the inspection belongs to the business and is in `inspection_completed`.
3. Generate at least 32 cryptographically random bytes.
4. Hash token with SHA-256 and store only the hash in `approvals`.
5. Set an expiry (for example, 72 hours); revoke any previous pending link.
6. Return the raw token once in a URL such as `https://approve.example.com/a/<token>`.
7. Return a WhatsApp share message/link. For fully automated sending, integrate WhatsApp Business Cloud API and approved templates.

## submit-customer-approval
Input: `{ "token": "...", "accepted": true, "customer_name": "...", "signature_png_base64": "..." }`
1. Hash supplied token and find a pending, non-expired approval.
2. Load the inspection and current immutable terms version.
3. Validate acceptance and signature payload size/type.
4. Store signature image in private Storage.
5. Save terms version and a snapshot of the accepted text, customer name, accepted timestamp, IP and user agent.
6. In a transaction, mark approval approved and inspection approved. Ensure token cannot be reused.
7. Generate the single consolidated PDF from a server-side template; include inspection snapshot, customer/vehicle details, terms snapshot, signature and timestamps.
8. Store PDF in private Storage and insert `documents` row with SHA-256 checksum.

## Security notes
- Never expose approval rows or raw tokens to the mobile app.
- Do not trust an inspection ID alone as proof of customer authorization.
- Do not accept client-supplied price/terms/inspection content as authoritative at approval time; load the saved inspection from the database.
- Make the submission idempotent and prevent replay.
- Do not make signed PDFs publicly readable; issue short-lived signed download URLs when needed.
