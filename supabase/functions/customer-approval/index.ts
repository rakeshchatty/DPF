
import { createClient } from "npm:@supabase/supabase-js@2";

// Escape database values before inserting them into HTML.
function html(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// Hash the approval token before looking it up in Supabase.
async function hash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );

  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

// All HTML responses must explicitly use text/html.
function htmlResponse(
  content: string,
  status = 200
): Response {
  return new Response(content, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

// Display an error page when an approval link is invalid,
// expired, already used, or its details cannot be loaded.
function errorPage(message: string): Response {
  return htmlResponse(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>DPF Pro Clean Services - Customer Consent</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: #f3f6f8;
      color: #172b3e;
      font: 15px Arial, sans-serif;
    }
    .wrap {
      max-width: 760px;
      margin: 0 auto;
      padding: 18px;
    }
    .brand {
      text-align: center;
      background: #10243a;
      color: white;
      border-radius: 14px;
      padding: 22px;
    }
    .brand h1 { margin: 0; font-size: 21px; }
    .card {
      background: white;
      border: 1px solid #e1e7ec;
      border-radius: 16px;
      padding: 20px;
      margin: 14px 0;
    }
  </style>
</head>
<body>
  <main class="wrap">
    <header class="brand">
      <h1>DPF PRO CLEAN SERVICES</h1>
      <p>DPF Inspection & Customer Consent</p>
    </header>
    <section class="card">
      <h2>Approval link unavailable</h2>
      <p>${html(message)}</p>
      <p>Please contact the workshop for assistance.</p>
    </section>
  </main>
</body>
</html>`);
}

Deno.serve(async (req: Request): Promise<Response> => {
  try {
    if (req.method !== "GET") {
      return new Response("Method not allowed", {
        status: 405,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Allow": "GET",
        },
      });
    }

    const url = new URL(req.url);
    const token = url.searchParams.get("token") || "";

    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) {
      return errorPage(
        "This approval link is invalid. Please contact the workshop for a new link."
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!supabaseUrl || !serviceRoleKey) {
      console.error("Supabase environment variables are missing.");
      return errorPage(
        "The approval service is temporarily unavailable. Please contact the workshop."
      );
    }

    const admin = createClient(
      supabaseUrl,
      serviceRoleKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      }
    );

    // Look up the approval using the SHA-256 token hash.
    const tokenHash = await hash(token);

    const { data: approval, error: approvalError } = await admin
      .from("approvals")
      .select(
        "id, inspection_id, status, expires_at, terms_version_id"
      )
      .eq("token_hash", tokenHash)
      .maybeSingle();

    if (approvalError) {
      console.error("Approval lookup failed:", approvalError);
      return errorPage("Unable to verify this approval link.");
    }

    if (!approval) {
      return errorPage(
        "This approval link is invalid or has already been used."
      );
    }

    if (approval.status !== "pending") {
      return errorPage(
        "This approval link is no longer active. Please contact the workshop."
      );
    }

    if (new Date(approval.expires_at).getTime() <= Date.now()) {
      await admin
        .from("approvals")
        .update({ status: "expired" })
        .eq("id", approval.id)
        .eq("status", "pending");

      return errorPage(
        "This approval link has expired. Please contact the workshop for a new link."
      );
    }

    // Fetch inspection, customer, vehicle and terms.
    const [
      { data: inspection, error: inspectionError },
      { data: terms, error: termsError },
    ] = await Promise.all([
      admin
        .from("inspections")
        .select(`
          id,
          inspection_date,
          differential_pressure,
          soot_reading,
          ash_reading,
          fault_codes,
          findings,
          recommendation,
          service_cost,
          currency_code,
          customers(full_name),
          vehicles(
            registration_number,
            make,
            model,
            vin,
            odometer_km
          )
        `)
        .eq("id", approval.inspection_id)
        .single(),

      admin
        .from("terms_versions")
        .select("version, title, content")
        .eq("id", approval.terms_version_id)
        .single(),
    ]);

    if (
      inspectionError ||
      termsError ||
      !inspection ||
      !terms
    ) {
      console.error(
        "Inspection or terms lookup failed:",
        inspectionError,
        termsError
      );

      return errorPage(
        "We could not load the inspection details. Please contact the workshop."
      );
    }

    const customer = inspection.customers as any;
    const vehicle = inspection.vehicles as any;

    const findings = String(inspection.findings || "")
      .split("\n")
      .filter((item) => item.trim().length > 0);

    const formattedCost =
      inspection.service_cost == null
        ? "Not quoted"
        : `${html(inspection.currency_code || "INR")} ${Number(
            inspection.service_cost
          ).toLocaleString("en-IN")}`;

    const endpoint =
      `${supabaseUrl}/functions/v1/submit-customer-approval`;

    // Build the customer approval page.
    const doc = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>DPF Pro Clean Services - Customer Consent</title>

  <style>
    * { box-sizing: border-box; }

    body {
      margin: 0;
      background: #f3f6f8;
      color: #172b3e;
      font: 15px Arial, sans-serif;
    }

    .wrap {
      max-width: 760px;
      margin: 0 auto;
      padding: 14px;
    }

    .brand {
      text-align: center;
      background: #10243a;
      color: white;
      border-radius: 14px;
      padding: 22px;
    }

    .brand h1 {
      margin: 0;
      font-size: 21px;
      letter-spacing: 1px;
    }

    .card {
      background: white;
      border: 1px solid #e1e7ec;
      border-radius: 14px;
      padding: 18px;
      margin: 13px 0;
    }

    .section {
      color: #168f87;
      font-size: 12px;
      font-weight: bold;
      letter-spacing: 1px;
      margin: 0 0 12px;
    }

    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }

    .kv small {
      display: block;
      color: #778494;
      margin-bottom: 4px;
    }

    .kv b { overflow-wrap: anywhere; }

    .finding {
      padding: 9px 0;
      border-bottom: 1px solid #edf0f2;
      line-height: 1.4;
    }

    .terms {
      white-space: pre-wrap;
      line-height: 1.55;
      font-size: 14px;
    }

    .input {
      width: 100%;
      padding: 13px;
      border: 1px solid #d6dee6;
      border-radius: 9px;
      font-size: 16px;
      margin: 7px 0 14px;
    }

    .choice {
      display: flex;
      gap: 18px;
      flex-wrap: wrap;
      margin: 8px 0 14px;
    }

    .choice label {
      display: flex;
      align-items: center;
      gap: 7px;
    }

    .pad {
      width: 100%;
      height: 170px;
      border: 1px dashed #9ba9b7;
      border-radius: 10px;
      background: white;
      touch-action: none;
    }

    .btn {
      width: 100%;
      border: 0;
      border-radius: 10px;
      background: #10243a;
      color: white;
      padding: 16px;
      font-size: 16px;
      font-weight: bold;
    }

    .btn:disabled { opacity: 0.55; }

    .check {
      display: flex;
      gap: 10px;
      line-height: 1.4;
      margin: 16px 0;
    }

    .hidden { display: none; }
    .error { color: #b42318; }
    .success { color: #087443; }
    .small { font-size: 12px; color: #657487; }

    @media (max-width: 520px) {
      .wrap { padding: 10px; }
      .card { padding: 15px; }
      .grid { grid-template-columns: 1fr 1fr; }
    }
  </style>
</head>

<body>
  <main class="wrap">

    <header class="brand">
      <h1>DPF PRO CLEAN SERVICES</h1>
      <div style="margin-top:7px;color:#c5d2df">
        Diesel Particulate Filter (DPF) Refurbishment
        Declaration & Customer Consent
      </div>
    </header>

    <section class="card">
      <h3 class="section">VEHICLE & JOB DETAILS</h3>

      <div class="grid">
        <div class="kv">
          <small>Customer name</small>
          <b>${html(customer?.full_name)}</b>
        </div>

        <div class="kv">
          <small>Inspection date</small>
          <b>${html(
            new Date(inspection.inspection_date).toLocaleDateString("en-IN")
          )}</b>
        </div>

        <div class="kv">
          <small>Vehicle registration</small>
          <b>${html(vehicle?.registration_number)}</b>
        </div>

        <div class="kv">
          <small>Vehicle model</small>
          <b>${html(
            [vehicle?.make, vehicle?.model]
              .filter(Boolean)
              .join(" ") || "Not provided"
          )}</b>
        </div>

        <div class="kv">
          <small>VIN / chassis</small>
          <b>${html(vehicle?.vin || "Not provided")}</b>
        </div>

        <div class="kv">
          <small>Odometer</small>
          <b>${html(
            vehicle?.odometer_km == null
              ? "Not provided"
              : `${vehicle.odometer_km} km`
          )}</b>
        </div>

        <div class="kv">
          <small>Estimated service cost</small>
          <b>${formattedCost}</b>
        </div>

        <div class="kv">
          <small>Job reference</small>
          <b>${html(
            approval.inspection_id.slice(0, 8).toUpperCase()
          )}</b>
        </div>
      </div>
    </section>

    <section class="card">
      <h3 class="section">INSPECTION FINDINGS</h3>

      ${
        findings.length
          ? findings
              .map(
                (item) =>
                  `<div class="finding">&#9744; ${html(item)}</div>`
              )
              .join("")
          : `<p class="small">No specific findings recorded.</p>`
      }

      <div class="finding">
        <b>Recommendation:</b>
        ${html(inspection.recommendation || "Not provided")}
      </div>

      ${
        inspection.differential_pressure != null
          ? `<div class="finding"><b>Differential pressure:</b> ${html(
              inspection.differential_pressure
            )}</div>`
          : ""
      }

      ${
        inspection.soot_reading != null
          ? `<div class="finding"><b>Soot reading:</b> ${html(
              inspection.soot_reading
            )}</div>`
          : ""
      }

      ${
        inspection.ash_reading != null
          ? `<div class="finding"><b>Ash reading:</b> ${html(
              inspection.ash_reading
            )}</div>`
          : ""
      }

      ${
        inspection.fault_codes
          ? `<div class="finding"><b>Fault codes:</b> ${html(
              inspection.fault_codes
            )}</div>`
          : ""
      }
    </section>

    <section class="card">
      <h3 class="section">
        ${html(terms.title)} · v${html(terms.version)}
      </h3>

      <div class="terms">${html(terms.content)}</div>
    </section>

    <section class="card">
      <h3 class="section">CUSTOMER CONFIRMATION & SIGNATURE</h3>

      <label for="customerName">Customer full name</label>

      <input
        class="input"
        id="customerName"
        maxlength="120"
        value="${html(customer?.full_name)}"
        autocomplete="name"
      >

      <div class="small">
        Your name is pre-filled. You can correct it if required.
      </div>

      <p style="margin-bottom:6px;font-weight:bold">
        Signature method
      </p>

      <div class="choice">
        <label>
          <input type="radio" name="sigtype" value="typed" checked>
          Type my name (default)
        </label>

        <label>
          <input type="radio" name="sigtype" value="drawn">
          Draw signature
        </label>
      </div>

      <div id="typedBox">
        <label for="typedSignature">
          Type your full name as your electronic signature
        </label>

        <input
          class="input"
          id="typedSignature"
          maxlength="120"
          value="${html(customer?.full_name)}"
        >
      </div>

      <div id="drawBox" class="hidden">
        <canvas
          id="signaturePad"
          class="pad"
          width="700"
          height="260"
        ></canvas>

        <button
          type="button"
          id="clearPad"
          class="btn"
          style="margin-top:8px;background:#617286"
        >
          Clear signature
        </button>

        <p class="small">
          Sign above using your finger or stylus.
        </p>
      </div>

      <label class="check">
        <input type="checkbox" id="consent">
        <span>
          I have read and understood the inspection findings and
          the declaration and voluntarily authorize DPF
          refurbishment under the terms above.
        </span>
      </label>

      <p id="message" aria-live="polite"></p>

      <button class="btn" id="submit">
        Accept & Submit Approval
      </button>

      <p class="small">
        This secure link expires at
        ${html(new Date(approval.expires_at).toLocaleString("en-IN"))}
        and can be used only once.
      </p>
    </section>
  </main>

  <script>
    const token = ${JSON.stringify(token)};
    const endpoint = ${JSON.stringify(endpoint)};

    const typeInputs = [
      ...document.querySelectorAll('input[name="sigtype"]')
    ];

    const typedBox = document.getElementById("typedBox");
    const drawBox = document.getElementById("drawBox");
    const canvas = document.getElementById("signaturePad");
    const ctx = canvas.getContext("2d");

    let drawing = false;
    let hasInk = false;

    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#14283c";

    function point(event) {
      const rect = canvas.getBoundingClientRect();

      return {
        x: (event.clientX - rect.left) * canvas.width / rect.width,
        y: (event.clientY - rect.top) * canvas.height / rect.height
      };
    }

    canvas.addEventListener("pointerdown", (event) => {
      drawing = true;
      hasInk = true;

      canvas.setPointerCapture(event.pointerId);

      const p = point(event);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
    });

    canvas.addEventListener("pointermove", (event) => {
      if (!drawing) return;

      const p = point(event);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    });

    ["pointerup", "pointercancel"].forEach((eventName) => {
      canvas.addEventListener(eventName, () => {
        drawing = false;
      });
    });

    document.getElementById("clearPad").onclick = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      hasInk = false;
    };

    typeInputs.forEach((input) => {
      input.addEventListener("change", () => {
        const drawn =
          document.querySelector(
            'input[name="sigtype"]:checked'
          ).value === "drawn";

        typedBox.classList.toggle("hidden", drawn);
        drawBox.classList.toggle("hidden", !drawn);
      });
    });

    document.getElementById("customerName").addEventListener(
      "input",
      (event) => {
        const signatureInput =
          document.getElementById("typedSignature");

        if (signatureInput.dataset.edited !== "1") {
          signatureInput.value = event.target.value;
        }
      }
    );

    document.getElementById("typedSignature").addEventListener(
      "input",
      (event) => {
        event.target.dataset.edited = "1";
      }
    );

    document.getElementById("submit").onclick = async () => {
      const btn = document.getElementById("submit");
      const msg = document.getElementById("message");

      const name =
        document.getElementById("customerName").value.trim();

      const sigType = document.querySelector(
        'input[name="sigtype"]:checked'
      ).value;

      if (!name) {
        msg.className = "error";
        msg.textContent = "Please enter your full name.";
        return;
      }

      if (!document.getElementById("consent").checked) {
        msg.className = "error";
        msg.textContent =
          "Please confirm that you accept the declaration.";
        return;
      }

      let signatureData = "";

      if (sigType === "typed") {
        signatureData =
          document.getElementById("typedSignature").value.trim();

        if (!signatureData) {
          msg.className = "error";
          msg.textContent =
            "Please type your name as your signature.";
          return;
        }
      } else {
        if (!hasInk) {
          msg.className = "error";
          msg.textContent = "Please draw your signature.";
          return;
        }

        signatureData = canvas.toDataURL("image/png");
      }

      btn.disabled = true;
      btn.textContent = "Submitting…";

      msg.className = "";
      msg.textContent =
        "Please wait while we securely record your approval.";

      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            token,
            customer_name: name,
            signature_type: sigType,
            signature_data: signatureData,
            accepted: true
          })
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error(
            data.error || "Approval could not be submitted."
          );
        }

        const main = document.querySelector("main");
        main.innerHTML = "";

        const header = document.createElement("header");
        header.className = "brand";
        header.innerHTML =
          "<h1>DPF PRO CLEAN SERVICES</h1><p>Customer consent</p>";

        const section = document.createElement("section");
        section.className = "card";

        const heading = document.createElement("h2");
        heading.className = "success";
        heading.textContent = "Approval submitted successfully";

        const message = document.createElement("p");
        message.textContent =
          "Thank you. Your approval has been recorded.";

        const reference = document.createElement("p");
        reference.textContent =
          "Reference: " + (data.approval_reference || "");

        section.append(heading, message, reference);

        if (data.pdf_url) {
          const link = document.createElement("a");
          link.href = data.pdf_url;
          link.target = "_blank";
          link.rel = "noopener";
          link.textContent = "View your signed inspection report (PDF)";
          section.appendChild(link);
        } else {
          const note = document.createElement("p");
          note.textContent =
            "Your signed report will be made available by the workshop.";
          section.appendChild(note);
        }

        main.append(header, section);

      } catch (error) {
        msg.className = "error";
        msg.textContent =
          error.message || "Something went wrong.";

        btn.disabled = false;
        btn.textContent = "Accept & Submit Approval";
      }
    };
  </script>
</body>
</html>`;

    // Explicitly return HTML, not JSON or plain text.
    return htmlResponse(doc);

  } catch (error) {
    console.error("Customer approval page error:", error);

    return errorPage(
      "We could not load this approval page. Please contact the workshop."
    );
  }
});
