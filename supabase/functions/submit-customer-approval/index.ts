import { createClient } from "npm:@supabase/supabase-js@2";
import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
async function sha256(bytes: Uint8Array) { const d = await crypto.subtle.digest("SHA-256", bytes); return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, "0")).join("") }
function decodeDataUrl(value: string) { const m = value.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/); if (!m) throw new Error("The drawn signature image is invalid."); const raw = atob(m[1]); if (raw.length > 500000) throw new Error("The signature image is too large."); return Uint8Array.from(raw, c => c.charCodeAt(0)) }
function pdfSafe(value: string) { return value.normalize("NFKD").replace(/[^\x20-\x7E]/g, "?") }
function wrap(text: string, font: any, size: number, max: number) { const words = pdfSafe(text).split(/\s+/); const lines: string[] = []; let line = ""; for (const w of words) { const test = line ? line + " " + w : w; if (font.widthOfTextAtSize(test, size) > max && line) { lines.push(line); line = w } else line = test } if (line) lines.push(line); return lines }

type PdfInspectionPhoto = {
    photoType: "before" | "after";
    bytes: Uint8Array;
    format: "jpg" | "png";
    createdAt: string;
};

async function loadInspectionPhotos(admin: any, inspectionId: string, bucket: string): Promise<PdfInspectionPhoto[]> {
    const { data: rows, error } = await admin
        .from("inspection_photos")
        .select("storage_path,photo_type,created_at")
        .eq("inspection_id", inspectionId)
        .order("created_at", { ascending: true })
        .limit(30);
    if (error) throw new Error(`Could not load inspection photos: ${error.message}`);

    const photos: PdfInspectionPhoto[] = [];
    for (const row of rows || []) {
        const photoType = String(row.photo_type || "").toLowerCase();
        if (photoType !== "before" && photoType !== "after") continue;

        const { data: file, error: downloadError } = await admin.storage
            .from(bucket)
            .download(row.storage_path);
        if (downloadError || !file) {
            console.error("Inspection photo could not be downloaded for PDF", row.storage_path, downloadError?.message);
            continue;
        }

        const bytes = new Uint8Array(await file.arrayBuffer());
        if (bytes.length < 100) {
            console.error("Skipping invalid inspection photo in PDF", row.storage_path);
            continue;
        }

        const path = String(row.storage_path || "").toLowerCase();
        const mime = String(file.type || "").toLowerCase();
        const format: "jpg" | "png" = mime.includes("png") || path.endsWith(".png") ? "png" : "jpg";
        photos.push({ photoType, bytes, format, createdAt: row.created_at });
    }
    return photos;
}

async function makePdf(data: any, terms: string, signatureBytes?: Uint8Array, signatureType = "typed", signatureName = "", acceptedAt = new Date().toISOString(), inspectionPhotos: PdfInspectionPhoto[] = []) {
    const pdf = await PDFDocument.create(); const font = await pdf.embedFont(StandardFonts.Helvetica); const bold = await pdf.embedFont(StandardFonts.HelveticaBold); const italic = await pdf.embedFont(StandardFonts.HelveticaOblique); let page = pdf.addPage([595.28, 841.89]); const margin = 48; let y = 790; const width = 595.28 - margin * 2; const color = rgb(.08, .14, .22); function newPage() { page = pdf.addPage([595.28, 841.89]); y = 790 } function textLine(t: string, size = 10, f = font, gap = 14) { for (const line of wrap(t, f, size, width)) { if (y < 55) newPage(); page.drawText(line, { x: margin, y, size, font: f, color }); y -= gap } } function heading(t: string) { if (y < 80) newPage(); page.drawText(t.toUpperCase(), { x: margin, y, size: 10, font: bold, color: rgb(.08, .56, .52) }); y -= 20 } function rule() { page.drawLine({ start: { x: margin, y }, end: { x: 595.28 - margin, y }, thickness: .6, color: rgb(.82, .86, .89) }); y -= 15 }
    page.drawText("DPF PRO CLEAN SERVICES", { x: margin, y, size: 18, font: bold, color }); y -= 23; textLine("Diesel Particulate Filter (DPF) Refurbishment Declaration & Customer Consent", 10, font); rule(); heading("Vehicle & job details"); const v = data.vehicles || {}; const c = data.customers || {}; textLine(`Customer: ${c.full_name || ""}`); textLine(`Vehicle: ${v.registration_number || ""}  ${[v.make, v.model].filter(Boolean).join(" ")}`); textLine(`VIN / chassis: ${v.vin || "Not provided"}`); textLine(`Odometer: ${v.odometer_km ?? "Not provided"}`); textLine(`Inspection date: ${new Date(data.inspection_date).toLocaleString("en-IN")}`); textLine(`Job reference: ${data.id.slice(0, 8).toUpperCase()}`); textLine(`Service amount: ${data.service_cost == null ? "Not provided" : `${data.currency_code || "INR"} ${data.service_cost}`}`); y -= 5; rule(); heading("Inspection findings"); const findings = String(data.findings || "").split("\n").filter(Boolean); for (const f of findings) textLine(`- ${f}`); if (data.differential_pressure) textLine(`Differential pressure: ${data.differential_pressure}`); y -= 5; rule();
    heading("Inspection photo evidence");
    if (!inspectionPhotos.length) {
        textLine("No inspection photos were attached to this job.", 9, font, 13);
    } else {
        const drawPhotoGroup = async (kind: "before" | "after", title: string) => {
            const group = inspectionPhotos.filter(photo => photo.photoType === kind);
            if (!group.length) return;
            if (y < 300) newPage();
            heading(title);
            for (const photo of group) {
                try {
                    const image = photo.format === "png"
                        ? await pdf.embedPng(photo.bytes)
                        : await pdf.embedJpg(photo.bytes);
                    const maxW = width;
                    const maxH = 245;
                    const scale = Math.min(maxW / image.width, maxH / image.height, 1);
                    const drawW = image.width * scale;
                    const drawH = image.height * scale;
                    if (y - drawH - 32 < 55) newPage();
                    page.drawImage(image, {
                        x: margin + (width - drawW) / 2,
                        y: y - drawH,
                        width: drawW,
                        height: drawH
                    });
                    y -= drawH + 8;
                    const photoDate = photo.createdAt
                        ? new Date(photo.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
                        : "";
                    textLine(photoDate ? `Captured: ${photoDate}` : "Inspection photo", 8, italic, 11);
                    y -= 12;
                } catch (photoError) {
                    console.error("Could not embed inspection photo in PDF", photoError);
                    textLine("An inspection photo could not be embedded. The original remains in secure storage.", 8, font, 11);
                }
            }
        };
        await drawPhotoGroup("before", "Before cleaning");
        await drawPhotoGroup("after", "After cleaning");
    }
    y -= 5; rule(); heading("Customer declaration & consent"); for (const paragraph of terms.split(/\n+/).map(x => x.trim()).filter(Boolean)) { textLine(paragraph, 9.5, font, 13); y -= 4 } y -= 5; rule(); heading("Customer confirmation & signature"); textLine(`Customer name confirmed: ${signatureName}`); textLine(`Signature method: ${signatureType === "drawn" ? "Drawn signature" : "Typed electronic signature"}`); if (signatureType === "drawn" && signatureBytes) { try { const img = await pdf.embedPng(signatureBytes); const scale = Math.min(180 / img.width, 65 / img.height); if (y < 100) newPage(); page.drawImage(img, { x: margin, y: y - 65, width: img.width * scale, height: img.height * scale }); y -= 78 } catch { textLine("Signature image retained in secure evidence storage.") } } else { textLine(signatureName, 20, italic, 26) } textLine(`Accepted at: ${new Date(acceptedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`); textLine("This document records the customer's electronic acceptance of the terms shown above.", 8, font, 12); return await pdf.save()
}
Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors }); if (req.method !== "POST") return json({ error: "Method not allowed" }, 405); const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } }); try {
        const body = await req.json(); const token = String(body.token || ""); const customerName = String(body.customer_name || "").trim(); const signatureType = String(body.signature_type || ""); const accepted = body.accepted === true; if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return json({ error: "Approval link is invalid." }, 400); if (!customerName || customerName.length > 120) return json({ error: "Enter a valid customer name." }, 400); if (!accepted) return json({ error: "Consent confirmation is required." }, 400); if (!["typed", "drawn"].includes(signatureType)) return json({ error: "Choose a valid signature method." }, 400); let signatureBytes: Uint8Array | undefined; let signatureText = ""; if (signatureType === "typed") { signatureText = String(body.signature_data || "").trim(); if (!signatureText || signatureText.length > 120) return json({ error: "Type your name as your signature." }, 400) } else { signatureBytes = decodeDataUrl(String(body.signature_data || "")) }
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)); const tokenHash = [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join(""); const { data: approval, error: ae } = await admin.from("approvals").select("id,inspection_id,status,expires_at,terms_version_id").eq("token_hash", tokenHash).maybeSingle(); if (ae || !approval) return json({ error: "Approval link is invalid or has already been used." }, 404); if (approval.status !== "pending") return json({ error: "This approval link has already been used or revoked." }, 409); if (new Date(approval.expires_at).getTime() <= Date.now()) { await admin.from("approvals").update({ status: "expired" }).eq("id", approval.id).eq("status", "pending"); return json({ error: "This approval link has expired. Contact the workshop for a new link." }, 410) }
        const [{ data: inspection, error: ie }, { data: terms, error: te }] = await Promise.all([admin.from("inspections").select("id,inspection_date,differential_pressure,soot_reading,ash_reading,fault_codes,findings,recommendation,service_cost,currency_code,customers(full_name,phone),vehicles(registration_number,make,model,vin,odometer_km)").eq("id", approval.inspection_id).single(), admin.from("terms_versions").select("id,version,title,content").eq("id", approval.terms_version_id).single()]); if (ie || te || !inspection || !terms) return json({ error: "Inspection or terms version could not be loaded." }, 500);
        const bucket = "inspection-files"; const sigPath = `approvals/${approval.id}/signature.${signatureType === "drawn" ? "png" : "txt"}`; const sigContent = signatureType === "drawn" ? signatureBytes! : new TextEncoder().encode(`Typed electronic signature\nName: ${signatureText}\nCustomer name: ${customerName}\n`); const sigType = signatureType === "drawn" ? "image/png" : "text/plain"; const { error: uploadError } = await admin.storage.from(bucket).upload(sigPath, sigContent, { contentType: sigType, upsert: true }); if (uploadError) throw new Error(`Could not store signature evidence: ${uploadError.message}`);
        const acceptedAt = new Date().toISOString(); const snapshot = `${terms.title} (Version ${terms.version})\n\n${terms.content}`; const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || null; const ua = req.headers.get("user-agent") || null;
        const { data: updated, error: updateError } = await admin.from("approvals").update({ status: "approved", accepted_terms_snapshot: snapshot, customer_name_confirmed: customerName, signature_storage_path: sigPath, accepted_at: acceptedAt, customer_ip: ip, user_agent: ua }).eq("id", approval.id).eq("status", "pending").select("id").maybeSingle(); if (updateError) throw updateError; if (!updated) return json({ error: "This approval has already been submitted." }, 409);
        const { error: statusError } = await admin.from("inspections").update({ status: "approved", approved_at: acceptedAt }).eq("id", inspection.id); if (statusError) console.error("Inspection status update failed", statusError.message);
        let pdfUrl: string | undefined; try { const inspectionPhotos = await loadInspectionPhotos(admin, inspection.id, bucket); const pdfBytes = await makePdf(inspection, snapshot, signatureBytes, signatureType, signatureType === "typed" ? signatureText : customerName, acceptedAt, inspectionPhotos); const pdfPath = `inspections/${inspection.id}/customer-approval-${approval.id}.pdf`; const pdfHash = await sha256(pdfBytes); const { error: pdfUploadError } = await admin.storage.from(bucket).upload(pdfPath, pdfBytes, { contentType: "application/pdf", upsert: true }); if (pdfUploadError) throw pdfUploadError; const { error: docError } = await admin.from("documents").insert({ inspection_id: inspection.id, document_type: "customer_approval_report", storage_path: pdfPath, sha256: pdfHash, generated_at: new Date().toISOString() }); if (docError) throw docError; const { data: signed, error: signedError } = await admin.storage.from(bucket).createSignedUrl(pdfPath, 60 * 60); if (!signedError) pdfUrl = signed.signedUrl; } catch (pdfError) { console.error("PDF generation failed after approval", pdfError); }
        return json({ success: true, approval_reference: approval.id.slice(0, 8).toUpperCase(), pdf_url: pdfUrl, pdf_pending: !pdfUrl });
    } catch (error) {
        console.error("Customer approval submission failed", error);
        return json({ error: error instanceof Error ? error.message : "Customer approval could not be submitted." }, 500);
    }
});
