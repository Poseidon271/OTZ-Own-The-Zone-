import "server-only";

let testEmailTransport = null;

/**
 * Allows automated tests to intercept outgoing emails without sending live messages.
 * Never active unless explicitly set in a test runner.
 */
export function setEmailTransportForTests(fn) {
  testEmailTransport = typeof fn === "function" ? fn : null;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const SAFE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isLocalSupabaseConfigured() {
  const raw = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  if (!raw) return false;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1";
  } catch {
    return false;
  }
}

function resolveEffectiveRecipient(cleanTo) {
  const override = (process.env.ONBOARDING_TEST_RECIPIENT || "").trim().toLowerCase();
  const isCloudRuntime = Boolean(
    process.env.VERCEL === "1" || process.env.VERCEL_ENV
  );
  const isLocalDev = process.env.NODE_ENV !== "production" || isLocalSupabaseConfigured();
  if (!isCloudRuntime && isLocalDev && override && SAFE_EMAIL_REGEX.test(override)) {
    return { effectiveTo: override, overriddenForTest: override !== cleanTo };
  }
  return { effectiveTo: cleanTo, overriddenForTest: false };
}

function getAllowedSandboxRecipient() {
  const candidate = (
    process.env.RESEND_OWNER_EMAIL ||
    process.env.ONBOARDING_TEST_RECIPIENT ||
    ""
  )
    .trim()
    .toLowerCase();
  return candidate && SAFE_EMAIL_REGEX.test(candidate) ? candidate : "";
}

function getResendConfig() {
  const apiKey = (process.env.RESEND_API_KEY || "").trim();
  const configuredFrom = (
    process.env.RESEND_FROM_EMAIL ||
    process.env.EMAIL_FROM ||
    ""
  ).trim();
  const from = configuredFrom || "OTZ <onboarding@resend.dev>";
  const isSandboxSender = from.toLowerCase().includes("onboarding@resend.dev");
  const replyTo = (process.env.EMAIL_REPLY_TO || "").trim() || undefined;
  return { apiKey, from, isSandboxSender, replyTo, configured: Boolean(apiKey) };
}

/**
 * Dispatches a transactional email through Resend (or an injected test transport).
 * Failures are never hidden or reported as sent.
 */
export async function sendTransactionalEmail(
  { to, subject, html, text },
  options = {}
) {
  const cleanTo = typeof to === "string" ? to.trim().toLowerCase() : "";
  if (!cleanTo || !SAFE_EMAIL_REGEX.test(cleanTo)) {
    return {
      sent: false,
      configured: true,
      provider: "validation",
      error: "Valid recipient email address is required.",
    };
  }

  const { effectiveTo, overriddenForTest } = options.enforceExactRecipient
    ? { effectiveTo: cleanTo, overriddenForTest: false }
    : resolveEffectiveRecipient(cleanTo);

  const transport = options.transport || testEmailTransport;
  if (typeof transport === "function") {
    try {
      const res = await transport({ to: effectiveTo, intendedTo: cleanTo, subject, html, text });
      if (res && res.sent === false) {
        return {
          sent: false,
          configured: res.configured !== false,
          provider: res.provider || "test-transport",
          error: res.error || "Test transport simulated email failure.",
        };
      }
      return {
        sent: true,
        configured: true,
        provider: res?.provider || "test-transport",
        messageId: res?.id || res?.messageId || `test-${Date.now()}`,
        deliveredTo: effectiveTo,
        overriddenForTest,
        error: null,
      };
    } catch (err) {
      return {
        sent: false,
        configured: true,
        provider: "test-transport",
        error: err?.message || "Test transport threw an email error.",
      };
    }
  }

  const { apiKey, from, isSandboxSender, replyTo, configured } = getResendConfig();
  if (!configured) {
    return {
      sent: false,
      configured: false,
      statusCode: 503,
      provider: "resend",
      error:
        "Transactional email provider (RESEND_API_KEY) is not configured. Please configure RESEND_API_KEY and EMAIL_FROM.",
    };
  }

  if (options.enforceExactRecipient && isSandboxSender) {
    const allowedOwner = getAllowedSandboxRecipient();
    if (allowedOwner && cleanTo !== allowedOwner) {
      return {
        sent: false,
        configured: true,
        statusCode: 403,
        provider: "resend",
        error:
          "Resend testing sender (onboarding@resend.dev) can only deliver OTP emails to the configured Resend account owner email address.",
      };
    }
  }

  const endpoint = (() => {
    const candidate = (process.env.OTZ_TEST_RESEND_ENDPOINT || "").trim();
    if (
      candidate &&
      !process.env.VERCEL &&
      (candidate.startsWith("http://127.0.0.1:") || candidate.startsWith("http://localhost:"))
    ) {
      return candidate;
    }
    return "https://api.resend.com/emails";
  })();

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [effectiveTo],
        ...(replyTo ? { reply_to: replyTo } : {}),
        subject,
        html,
        text,
      }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const rawMsg = data?.message || data?.error?.message || "";
      let msg = rawMsg || `Resend API error (${response.status}).`;
      if (response.status === 401) {
        msg = `Resend authentication failed (401): ${rawMsg || "invalid or revoked RESEND_API_KEY."}`;
      } else if (response.status === 403) {
        msg = `Resend rejected the request (403): ${rawMsg || "sender domain or recipient is not authorized in Resend testing mode."}`;
      } else if (response.status === 429) {
        msg = `Resend rate limit exceeded (429): ${rawMsg || "too many email requests. Please retry shortly."}`;
      }
      console.error(`Transactional email delivery failed (${response.status}):`, msg);
      return {
        sent: false,
        configured: true,
        statusCode: response.status,
        provider: "resend",
        error: msg,
      };
    }

    return {
      sent: true,
      configured: true,
      provider: "resend",
      messageId: data?.id || null,
      deliveredTo: effectiveTo,
      overriddenForTest,
      error: null,
    };
  } catch (err) {
    console.error("Transactional email network error:", err?.message || err);
    return {
      sent: false,
      configured: true,
      provider: "resend",
      error: err?.message || "Network error contacting email provider.",
    };
  }
}

export async function sendVendorAcceptanceEmail(
  { to, vendorName, businessName, mediaType, onboardingUrl, expiresAt },
  options = {}
) {
  const safeName = escapeHtml(vendorName || "Media Partner");
  const safeBusiness = escapeHtml(businessName || "your media business");
  const safeMediaType = escapeHtml(mediaType || "Media Inventory");
  const safeUrl = escapeHtml(onboardingUrl);
  const expiryLabel = expiresAt
    ? new Date(expiresAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
    : "7 days";

  const subject = `OTZ Partner Application Accepted — Complete Your ${businessName || "Media"} Listing`;

  const html = `
  <div style="background:#0B1E3B;padding:32px 16px;font-family:Inter,Arial,sans-serif;color:#FFFFFF;">
    <div style="max-width:600px;margin:0 auto;background:#132A4F;border:1px solid #1E375C;border-radius:16px;overflow:hidden;">
      <div style="padding:24px 28px;border-bottom:1px solid #1E375C;background:#08172D;">
        <div style="font-size:12px;font-weight:800;letter-spacing:2px;color:#FF5A1F;text-transform:uppercase;">OTZ &bull; OWN THE ZONE</div>
        <h1 style="margin:8px 0 0;font-size:22px;line-height:1.3;color:#FFFFFF;">Welcome to the OTZ Media Network</h1>
      </div>
      <div style="padding:28px;font-size:14px;line-height:1.65;color:#E2E8F0;">
        <p style="margin:0 0 16px;">Hi <strong>${safeName}</strong>,</p>
        <p style="margin:0 0 16px;">
          Great news — your initial vendor application for <strong>${safeBusiness}</strong> (${safeMediaType}) has been <strong>accepted</strong> by the OTZ Operations team.
        </p>
        <p style="margin:0 0 16px;">
          <strong>Next step:</strong> Please complete your full media listing profile (formats, locations, audience metrics, rate cards, and inventory media photos) using the secure single-use onboarding link below.
        </p>
        <div style="margin:24px 0;text-align:center;">
          <a href="${safeUrl}" style="display:inline-block;background:#FF5A1F;color:#0B1E3B;font-weight:800;font-size:14px;text-decoration:none;padding:14px 28px;border-radius:10px;">
            Complete Media Listing Onboarding &rarr;
          </a>
        </div>
        <p style="margin:0 0 12px;font-size:12px;color:#A5B5CD;">
          If the button does not work, copy and paste this link into your browser:<br />
          <a href="${safeUrl}" style="color:#FF5A1F;word-break:break-all;">${safeUrl}</a>
        </p>
        <div style="margin-top:20px;padding:14px 16px;background:#0B1E3B;border:1px solid #1E375C;border-radius:10px;font-size:12px;color:#A5B5CD;">
          <strong style="color:#FFFFFF;">Important security &amp; review notice:</strong>
          <ul style="margin:8px 0 0;padding-left:18px;">
            <li>This link is valid for one submission only and expires on <strong>${escapeHtml(expiryLabel)}</strong>.</li>
            <li>After you submit, the OTZ team will review your rate cards and inventory details before final publication to the live OTZ Marketplace.</li>
          </ul>
        </div>
      </div>
      <div style="padding:18px 28px;border-top:1px solid #1E375C;font-size:11px;color:#677E9E;">
        Own The Zone &bull; Media Buying &amp; Zone Marketplace Operations
      </div>
    </div>
  </div>`;

  const text = [
    `Hi ${vendorName || "Media Partner"},`,
    "",
    `Your initial vendor application for ${businessName || "your media business"} (${mediaType || "Media Inventory"}) has been accepted by OTZ Operations.`,
    "",
    "Next step: Complete your full media listing form using this single-use secure onboarding link:",
    onboardingUrl,
    "",
    `Notice: This link can only be submitted once and expires on ${expiryLabel}. Final publication to the OTZ Marketplace is subject to administrative review.`,
    "",
    "— Own The Zone Operations",
  ].join("\n");

  return sendTransactionalEmail({ to, subject, html, text }, options);
}

export async function sendVendorDeclineEmail(
  { to, vendorName, businessName, reason },
  options = {}
) {
  const safeName = escapeHtml(vendorName || "Media Partner");
  const safeBusiness = escapeHtml(businessName || "your media business");
  const cleanReason = typeof reason === "string" ? reason.trim() : "";

  const subject = `Update on Your OTZ Partner Application — ${businessName || "Media Network"}`;

  const html = `
  <div style="background:#0B1E3B;padding:32px 16px;font-family:Inter,Arial,sans-serif;color:#FFFFFF;">
    <div style="max-width:600px;margin:0 auto;background:#132A4F;border:1px solid #1E375C;border-radius:16px;overflow:hidden;">
      <div style="padding:24px 28px;border-bottom:1px solid #1E375C;background:#08172D;">
        <div style="font-size:12px;font-weight:800;letter-spacing:2px;color:#FF5A1F;text-transform:uppercase;">OTZ &bull; OWN THE ZONE</div>
        <h1 style="margin:8px 0 0;font-size:20px;line-height:1.3;color:#FFFFFF;">Vendor Application Status Update</h1>
      </div>
      <div style="padding:28px;font-size:14px;line-height:1.65;color:#E2E8F0;">
        <p style="margin:0 0 16px;">Hi <strong>${safeName}</strong>,</p>
        <p style="margin:0 0 16px;">
          Thank you for applying to list <strong>${safeBusiness}</strong> on the Own The Zone Media Network.
        </p>
        <p style="margin:0 0 16px;">
          After reviewing your submission, we are unable to move forward with onboarding at this time.
        </p>
        ${
          cleanReason
            ? `<div style="margin:16px 0;padding:14px 16px;background:#0B1E3B;border:1px solid #1E375C;border-radius:10px;font-size:13px;color:#CBD5E1;">
                <strong style="color:#FFFFFF;">Reviewer note:</strong> ${escapeHtml(cleanReason)}
               </div>`
            : ""
        }
        <p style="margin:0;font-size:13px;color:#A5B5CD;">
          You are welcome to reply with updated inventory credentials or rate card specifications if circumstances change.
        </p>
      </div>
    </div>
  </div>`;

  const text = [
    `Hi ${vendorName || "Media Partner"},`,
    "",
    `Thank you for applying to list ${businessName || "your media business"} on the Own The Zone Media Network.`,
    "After review, we are unable to approve onboarding at this time.",
    cleanReason ? `Reviewer note: ${cleanReason}` : "",
    "",
    "— Own The Zone Operations",
  ]
    .filter(Boolean)
    .join("\n");

  return sendTransactionalEmail({ to, subject, html, text }, options);
}

export async function sendListingReviewOutcomeEmail(
  { to, vendorName, listingTitle, state, reason, listingUrl },
  options = {}
) {
  if (!to) return { sent: false, configured: false, provider: "none", error: "No recipient email." };

  const safeName = escapeHtml(vendorName || "Partner");
  const safeTitle = escapeHtml(listingTitle || "Your OTZ Media Listing");
  const cleanReason = typeof reason === "string" ? reason.trim() : "";

  const heading =
    state === "published"
      ? "Your Listing Is Now Live on OTZ Marketplace"
      : state === "changes_requested"
      ? "Action Needed: Changes Requested for Your OTZ Listing"
      : "Listing Review Status Update";

  const subject = `OTZ Marketplace Review: ${listingTitle || "Media Listing"} (${state.replace("_", " ")})`;

  const html = `
  <div style="background:#0B1E3B;padding:32px 16px;font-family:Inter,Arial,sans-serif;color:#FFFFFF;">
    <div style="max-width:600px;margin:0 auto;background:#132A4F;border:1px solid #1E375C;border-radius:16px;overflow:hidden;">
      <div style="padding:24px 28px;border-bottom:1px solid #1E375C;background:#08172D;">
        <div style="font-size:12px;font-weight:800;letter-spacing:2px;color:#FF5A1F;text-transform:uppercase;">OTZ &bull; OWN THE ZONE</div>
        <h1 style="margin:8px 0 0;font-size:20px;color:#FFFFFF;">${escapeHtml(heading)}</h1>
      </div>
      <div style="padding:28px;font-size:14px;line-height:1.65;color:#E2E8F0;">
        <p>Hi <strong>${safeName}</strong>,</p>
        <p>Your media listing <strong>${safeTitle}</strong> status has been updated to <strong>${escapeHtml(state)}</strong>.</p>
        ${
          cleanReason
            ? `<div style="margin:16px 0;padding:14px 16px;background:#0B1E3B;border:1px solid #1E375C;border-radius:10px;font-size:13px;">
                 <strong>Review details:</strong> ${escapeHtml(cleanReason)}
               </div>`
            : ""
        }
        ${
          state === "published" && listingUrl
            ? `<div style="margin:20px 0;"><a href="${escapeHtml(listingUrl)}" style="display:inline-block;background:#FF5A1F;color:#0B1E3B;font-weight:800;text-decoration:none;padding:12px 24px;border-radius:10px;">View Live Listing &rarr;</a></div>`
            : ""
        }
      </div>
    </div>
  </div>`;

  const text = [
    `Hi ${vendorName || "Partner"},`,
    `${heading}: ${listingTitle || "Media Listing"} (${state}).`,
    cleanReason ? `Details: ${cleanReason}` : "",
    state === "published" && listingUrl ? `Live URL: ${listingUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return sendTransactionalEmail({ to, subject, html, text }, options);
}

export async function sendMediaOwnerMoreInfoEmail(
  { to, ownerName, listingTitle, mediaType, requestedMessage, requestedFields = [], updateUrl, expiresAt },
  options = {}
) {
  const safeName = escapeHtml(ownerName || "Media Partner");
  const safeTitle = escapeHtml(listingTitle || "your media listing");
  const safeMediaType = escapeHtml(mediaType || "Media Inventory");
  const safeMessage = escapeHtml(requestedMessage || "");
  const safeUrl = escapeHtml(updateUrl);
  const fieldsList = Array.isArray(requestedFields)
    ? requestedFields.map((f) => String(f || "").trim()).filter(Boolean)
    : [];
  const expiryLabel = expiresAt
    ? new Date(expiresAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
    : "7 days";

  const subject = `OTZ Action Required: Additional Information Needed for ${listingTitle || "Your Media Listing"}`;

  const html = `
  <div style="background:#0B1E3B;padding:32px 16px;font-family:Inter,Arial,sans-serif;color:#FFFFFF;">
    <div style="max-width:600px;margin:0 auto;background:#132A4F;border:1px solid #1E375C;border-radius:16px;overflow:hidden;">
      <div style="padding:24px 28px;border-bottom:1px solid #1E375C;background:#08172D;">
        <div style="font-size:12px;font-weight:800;letter-spacing:2px;color:#FF5A1F;text-transform:uppercase;">OTZ &bull; OWN THE ZONE</div>
        <h1 style="margin:8px 0 0;font-size:20px;line-height:1.3;color:#FFFFFF;">Additional Listing Details Requested</h1>
      </div>
      <div style="padding:28px;font-size:14px;line-height:1.65;color:#E2E8F0;">
        <p style="margin:0 0 16px;">Hi <strong>${safeName}</strong>,</p>
        <p style="margin:0 0 16px;">
          Our OTZ Operations team reviewed your listing <strong>${safeTitle}</strong> (${safeMediaType}) and needs additional information before it can be approved for publication.
        </p>
        <div style="margin:16px 0;padding:14px 16px;background:#0B1E3B;border:1px solid #1E375C;border-radius:10px;font-size:13px;color:#CBD5E1;">
          <strong style="color:#FFFFFF;">Requested Information:</strong>
          <p style="margin:8px 0 0;white-space:pre-wrap;">${safeMessage}</p>
          ${
            fieldsList.length > 0
              ? `<p style="margin:10px 0 4px;font-size:12px;color:#FF5A1F;"><strong>Fields / Documents to update:</strong></p>
                 <ul style="margin:4px 0 0;padding-left:18px;font-size:12px;">${fieldsList
                   .map((f) => `<li>${escapeHtml(f)}</li>`)
                   .join("")}</ul>`
              : ""
          }
        </div>
        <div style="margin:24px 0;text-align:center;">
          <a href="${safeUrl}" style="display:inline-block;background:#FF5A1F;color:#0B1E3B;font-weight:800;font-size:14px;text-decoration:none;padding:14px 28px;border-radius:10px;">
            Update &amp; Resubmit Listing &rarr;
          </a>
        </div>
        <p style="margin:0 0 12px;font-size:12px;color:#A5B5CD;">
          Direct secure link:<br />
          <a href="${safeUrl}" style="color:#FF5A1F;word-break:break-all;">${safeUrl}</a>
        </p>
        <div style="margin-top:20px;padding:12px 14px;background:#0B1E3B;border:1px solid #1E375C;border-radius:10px;font-size:12px;color:#A5B5CD;">
          <strong style="color:#FFFFFF;">Notice:</strong> Your listing is currently <strong>not approved or published</strong> on the public OTZ Marketplace. This single-use link expires on <strong>${escapeHtml(expiryLabel)}</strong>.
        </div>
      </div>
    </div>
  </div>`;

  const text = [
    `Hi ${ownerName || "Media Partner"},`,
    "",
    `Our OTZ Operations team reviewed your listing "${listingTitle || "Media Listing"}" (${mediaType || "Media Inventory"}) and needs additional information before approval:`,
    "",
    requestedMessage || "",
    fieldsList.length > 0 ? `Fields / Documents requested: ${fieldsList.join(", ")}` : "",
    "",
    "Update and resubmit your listing using this single-use secure link:",
    updateUrl,
    "",
    `Notice: Your listing is not yet approved or published. Link expires on ${expiryLabel}.`,
    "— Own The Zone Operations",
  ]
    .filter(Boolean)
    .join("\n");

  return sendTransactionalEmail({ to, subject, html, text }, options);
}

/**
 * Dispatches an OTZ-branded email OTP verification message for pre-registration verification.
 * Never logs or echoes the raw OTP code.
 */
export async function sendEmailOtpVerificationEmail(
  { to, code, intendedRole = "brand", expiresMinutes = 10 },
  options = {}
) {
  const safeCode = escapeHtml(String(code || "").trim());
  const roleLabel = intendedRole === "host" ? "Media Owner / Host" : "Brand / Advertiser";
  const expiryMins = Number.isFinite(Number(expiresMinutes)) ? Number(expiresMinutes) : 10;
  const subject = "Your Own The Zone (OTZ) Verification Code";

  const html = `
  <div style="background:#0B1E3B;padding:32px 16px;font-family:Inter,Arial,sans-serif;color:#FFFFFF;">
    <div style="max-width:560px;margin:0 auto;background:#0E1A33;border:1px solid #1E375C;border-radius:16px;overflow:hidden;">
      <div style="padding:24px 28px;border-bottom:1px solid #1E375C;background:#081021;">
        <div style="font-size:12px;font-weight:800;letter-spacing:2px;color:#FF5A1F;text-transform:uppercase;">OTZ &bull; OWN THE ZONE</div>
        <h1 style="margin:8px 0 0;font-size:20px;line-height:1.3;color:#FFFFFF;">Verify Your Email Address</h1>
      </div>
      <div style="padding:28px;font-size:14px;line-height:1.65;color:#E2E8F0;">
        <p style="margin:0 0 14px;">
          Use the 6-digit verification code below to verify your email and continue creating your <strong>${escapeHtml(roleLabel)}</strong> workspace on Own The Zone:
        </p>
        <div style="margin:24px 0;padding:20px;background:#081021;border:1px solid #FF5A1F;border-radius:12px;text-align:center;">
          <div style="font-size:11px;font-weight:700;letter-spacing:1.5px;color:#94A3B8;text-transform:uppercase;margin-bottom:8px;">Verification Code</div>
          <div style="font-size:32px;font-weight:900;letter-spacing:10px;color:#FFFFFF;font-family:monospace;">${safeCode}</div>
        </div>
        <p style="margin:0 0 16px;font-size:13px;color:#CBD5E1;">
          This code expires in <strong>${escapeHtml(String(expiryMins))} minutes</strong> and can only be used once.
        </p>
        <div style="margin-top:20px;padding:12px 14px;background:#132240;border:1px solid #1E375C;border-radius:10px;font-size:12px;color:#CBD5E1;">
          <strong style="color:#FF5A1F;">Security Notice:</strong> If you did not request this verification code, someone may have entered your email address by mistake. You can safely ignore this email, and never share this code with anyone.
        </div>
      </div>
    </div>
  </div>`;

  const text = [
    "OWN THE ZONE (OTZ) — Email Verification Code",
    "",
    `Your 6-digit verification code for your ${roleLabel} account is: ${String(code || "").trim()}`,
    "",
    `This code expires in ${expiryMins} minutes and is single-use.`,
    "",
    "SECURITY NOTICE: If you did not request this code, safely ignore this email and never share it with anyone.",
    "— Own The Zone",
  ].join("\n");

  return sendTransactionalEmail(
    { to, subject, html, text },
    { ...options, enforceExactRecipient: true }
  );
}
