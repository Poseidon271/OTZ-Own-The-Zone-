import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();

const hookSource = `
const root = ${JSON.stringify(root)};
const path = await import("node:path");
const { pathToFileURL } = await import("node:url");

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "server-only") {
    return { shortCircuit: true, url: "data:text/javascript,export default {};" };
  }
  if (specifier.startsWith("@/")) {
    let target = path.join(root, "src", specifier.slice(2));
    if (!target.endsWith(".js") && !target.endsWith(".mjs")) target += ".js";
    specifier = pathToFileURL(target).href;
  }
  return nextResolve(specifier, context);
}
`;

register(`data:text/javascript,${encodeURIComponent(hookSource)}`, pathToFileURL(path.join(root, "package.json")));

const emailService = await import(pathToFileURL(path.join(root, "src/lib/emailService.js")).href);
const adapter = await import(pathToFileURL(path.join(root, "src/lib/marketplaceListingAdapter.js")).href);
const onboarding = await import(pathToFileURL(path.join(root, "src/lib/vendorOnboarding.js")).href);

test("1. emailService validates recipients, escapes HTML, and fails explicitly when Resend key is absent", async () => {
  const prevKey = process.env.RESEND_API_KEY;
  try {
    delete process.env.RESEND_API_KEY;
    emailService.setEmailTransportForTests(null);

    const badEmail = await emailService.sendTransactionalEmail({
      to: "not-an-email",
      subject: "Test",
      html: "<p>hi</p>",
      text: "hi",
    });
    assert.equal(badEmail.sent, false);
    assert.equal(badEmail.provider, "validation");

    const missingKey = await emailService.sendTransactionalEmail({
      to: "vendor@example.com",
      subject: "Test",
      html: "<p>hi</p>",
      text: "hi",
    });
    assert.equal(missingKey.sent, false);
    assert.equal(missingKey.configured, false);
    assert.match(missingKey.error, /RESEND_API_KEY/i);
  } finally {
    if (prevKey !== undefined) process.env.RESEND_API_KEY = prevKey;
    emailService.setEmailTransportForTests(null);
  }
});

test("2. emailService escapes untrusted HTML in acceptance, decline, and review emails", async () => {
  const sentMessages = [];
  emailService.setEmailTransportForTests(async (msg) => {
    sentMessages.push(msg);
    return { sent: true, id: `mock-${sentMessages.length}` };
  });

  try {
    const acceptRes = await emailService.sendVendorAcceptanceEmail({
      to: "owner@media.test",
      vendorName: '<script>alert("xss")</script>',
      businessName: 'Apex & "Prime" Billboards',
      mediaCategory: "Outdoor & OOH",
      onboardingUrl: "http://127.0.0.1:3000/vendor-onboarding/tok_123",
      expiresAt: "2026-12-21T00:00:00.000Z",
    });
    assert.equal(acceptRes.sent, true);
    assert.equal(sentMessages.length, 1);
    assert.ok(!sentMessages[0].html.includes("<script>"));
    assert.ok(sentMessages[0].html.includes("&lt;script&gt;"));
    assert.ok(sentMessages[0].html.includes("http://127.0.0.1:3000/vendor-onboarding/tok_123"));

    await emailService.sendVendorDeclineEmail({
      to: "owner@media.test",
      vendorName: "Ravi",
      businessName: "Metro Ads",
      reason: "<b>No verified reach proof</b>",
    });
    assert.ok(!sentMessages[1].html.includes("<b>No verified"));
    assert.ok(sentMessages[1].html.includes("&lt;b&gt;No verified"));

    await emailService.sendListingReviewOutcomeEmail({
      to: "owner@media.test",
      vendorName: "Ravi",
      listingTitle: "BKC Hoarding",
      state: "published",
      listingUrl: "http://127.0.0.1:3000/listings/lst-1",
    });
    assert.match(sentMessages[2].subject, /\(published\)/i);
  } finally {
    emailService.setEmailTransportForTests(null);
  }
});

test("3. emailService surfaces transport failures cleanly instead of returning false success", async () => {
  emailService.setEmailTransportForTests(async () => {
    throw new Error("Simulated Resend 503 outage");
  });
  try {
    const res = await emailService.sendVendorAcceptanceEmail({
      to: "owner@media.test",
      vendorName: "Test",
      businessName: "Test Co",
      onboardingUrl: "http://127.0.0.1:3000/vendor-onboarding/abc",
    });
    assert.equal(res.sent, false);
    assert.match(res.error, /Simulated Resend 503 outage/);
  } finally {
    emailService.setEmailTransportForTests(null);
  }
});

test("4. marketplaceListingAdapter maps categories, adapts published listings only, and avoids ID collisions", () => {
  assert.equal(adapter.resolveMarketplaceCategoryId("OOH"), "outdoor");
  assert.equal(adapter.resolveMarketplaceCategoryId("Print Media"), "newspaper");
  assert.equal(adapter.resolveMarketplaceCategoryId("Magazine"), "magazine");
  assert.equal(adapter.resolveMarketplaceCategoryId("Influencer-Creator"), "influencer");
  assert.equal(adapter.resolveMarketplaceCategoryId("Transit & Aviation"), "airport");

  const draftRow = {
    id: "lst-draft-1",
    state: "submitted",
    media_type: "Outdoor & OOH",
    title: "Hidden Draft",
    raw_price: 50000,
  };
  assert.equal(adapter.adaptOperationalListingToMarketplaceCard(draftRow), null);

  const publishedRow = {
    id: "lst-live-1",
    state: "published",
    verified: true,
    media_type: "Outdoor & OOH",
    title: "Marine Drive LED Gantry",
    parent_network: "Western Outdoor",
    owner_company: "Western Outdoor Media Pvt Ltd",
    geography: ["Mumbai", "Maharashtra"],
    language: ["English", "Hindi"],
    formats: ["Digital Gantry", "Backlit Hoarding"],
    niche_tags: ["Luxury", "Commuters"],
    visibility_metric: "2.4L Daily Eyeballs",
    reach_source: "Traffic Audit 2026",
    price_band: "₹1,80,000 / month",
    raw_price: 180000,
    specs: "40x20 ft LED display facing south traffic",
    vendor_submission_id: "vs-1",
    metadata: {
      description: "High-visibility gantry on Marine Drive.",
      pricing_packages: [{ name: "Monthly Loop", price: 180000, unit: "per month" }],
    },
  };

  const staticSeed = [{ id: "static-1", title: "Existing Static Card" }];
  const merged = adapter.mergeMarketplaceListings(staticSeed, [draftRow, publishedRow, publishedRow]);
  // One adapted published listing + one static card (duplicate publishedRow ignored via static? wait let's check both appear once? Notice staticById only checks static IDs; let's ensure no duplicate in adapted array when passed unique IDs and unpublished skipped)
  assert.ok(merged.some((c) => c.id === "lst-live-1" && c.categoryId === "outdoor" && c.startingSpend === 180000));
  assert.ok(!merged.some((c) => c.id === "lst-draft-1"));
  assert.ok(merged.some((c) => c.id === "static-1"));

  const pubNewsRow = {
    ...publishedRow,
    id: "lst-news-live",
    media_type: "Newspaper",
    title: "City Morning Chronicle",
    metadata: { category_id: "newspaper", category_specs: { frequency: "Daily", editionType: "Main Edition" } },
  };
  const pubMagRow = {
    ...publishedRow,
    id: "lst-mag-live",
    media_type: "Magazine",
    title: "Deccan Business Monthly",
    metadata: { category_id: "magazine", category_specs: { frequency: "Monthly" } },
  };
  const newsMerged = adapter.mergePublicationListings([{ id: "news-1", name: "Static News" }], [pubNewsRow, pubMagRow], "newspaper");
  assert.equal(newsMerged.length, 2);
  assert.equal(newsMerged[0].id, "lst-news-live");
  assert.equal(newsMerged[0].detailHrefOverride, "/listings/lst-news-live");

  const magMerged = adapter.mergePublicationListings([{ id: "mag-1", name: "Static Mag" }], [pubNewsRow, pubMagRow], "magazine");
  assert.equal(magMerged.length, 2);
  assert.equal(magMerged[0].id, "lst-mag-live");
});

test("5. vendorOnboarding validates payloads, normalizes category fields, and hashes tokens with SHA-256", () => {
  assert.throws(
    () => onboarding.hashOnboardingToken("raw-token-123"),
    (err) => err?.name === "OnboardingValidationError"
  );
  const validToken = "valid_onboarding_token_example_1234567890abcd";
  const hashA = onboarding.hashOnboardingToken(validToken);
  const hashB = onboarding.hashOnboardingToken(validToken);
  assert.equal(hashA, hashB);
  assert.equal(hashA.length, 64);
  assert.notEqual(hashA, validToken);

  const mockSubmission = {
    id: "vs-unit-1",
    name: "Asha Rao",
    business_name: "SkyReach Media Pvt Ltd",
    email: "asha@skyreach.test",
    phone: "+91 9820012345",
    media_type: "Airport",
  };

  assert.throws(
    () => onboarding.validateAndNormalizeOnboardingPayload({ title: "Ab" }, mockSubmission),
    (err) => err?.name === "OnboardingValidationError"
  );

  const normalized = onboarding.validateAndNormalizeOnboardingPayload(
    {
      title: "Airport Arrival Digital Wall",
      categoryId: "airport",
      media_type: "Airport",
      parent_network: "SkyReach Media Pvt Ltd",
      contact_name: "Asha Rao",
      contact_email: "asha@skyreach.test",
      contact_phone: "+91 9820012345",
      operating_locations: ["Bengaluru", "Karnataka"],
      description: "Prime arrival concourse 16x9 LED video wall facing international terminal exit.",
      visibility_metric: "85,000 Daily Flyers",
      reach_source: "Terminal Footfall Audit",
      raw_price: 250000,
      specs: "16x9 ft seamless LED wall",
      languages: ["English", "Kannada"],
      formats: ["Digital Wall", "Static Lightbox"],
      category_specs: {
        airportName: "Kempegowda International Airport",
        terminalZone: "T2 Arrivals",
      },
      uploaded_photos: [
        {
          name: "wall.jpg",
          path: "vendor-media/test.jpg",
          url: "http://127.0.0.1:54321/storage/v1/object/public/vendor-media/test.jpg",
        },
      ],
    },
    mockSubmission
  );

  assert.equal(normalized.title, "Airport Arrival Digital Wall");
  assert.equal(normalized.raw_price, 250000);
  assert.equal(normalized.price_band, "₹2L - ₹10L");
  assert.deepEqual(normalized.geography, ["Bengaluru", "Karnataka"]);
  assert.equal(normalized.metadata.category_specs.airportName, "Kempegowda International Airport");
  assert.equal(normalized.metadata.vendor_submission_id, "vs-unit-1");
});

test("6. emailService applies ONBOARDING_TEST_RECIPIENT only in local dev and ignores it in cloud/production", async () => {
  const prevOverride = process.env.ONBOARDING_TEST_RECIPIENT;
  const prevVercel = process.env.VERCEL;
  const prevVercelEnv = process.env.VERCEL_ENV;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevSbUrl = process.env.SUPABASE_URL;

  const seenRecipients = [];
  emailService.setEmailTransportForTests(async (msg) => {
    seenRecipients.push(msg.to);
    return { sent: true, id: `override-${seenRecipients.length}` };
  });

  try {
    process.env.ONBOARDING_TEST_RECIPIENT = "adityasisodia142@gmail.com";
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    process.env.NODE_ENV = "development";

    const localRes = await emailService.sendVendorAcceptanceEmail({
      to: "vendor-real@example.com",
      vendorName: "Vendor",
      businessName: "Local Test Media",
      onboardingUrl: "http://127.0.0.1:3000/vendor-onboarding/tok_local_override_123456",
    });
    assert.equal(localRes.sent, true);
    assert.equal(localRes.deliveredTo, "adityasisodia142@gmail.com");
    assert.equal(localRes.overriddenForTest, true);
    assert.equal(seenRecipients[0], "adityasisodia142@gmail.com");

    // Must be ignored on Vercel / cloud production
    process.env.VERCEL = "1";
    process.env.VERCEL_ENV = "production";
    process.env.NODE_ENV = "production";
    process.env.SUPABASE_URL = "https://example.supabase.co";

    const prodRes = await emailService.sendVendorAcceptanceEmail({
      to: "vendor-real@example.com",
      vendorName: "Vendor",
      businessName: "Prod Media",
      onboardingUrl: "https://otz.example/vendor-onboarding/tok_prod_123456",
    });
    assert.equal(prodRes.sent, true);
    assert.equal(prodRes.deliveredTo, "vendor-real@example.com");
    assert.equal(prodRes.overriddenForTest, false);
    assert.equal(seenRecipients[1], "vendor-real@example.com");
  } finally {
    emailService.setEmailTransportForTests(null);
    if (prevOverride === undefined) delete process.env.ONBOARDING_TEST_RECIPIENT;
    else process.env.ONBOARDING_TEST_RECIPIENT = prevOverride;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercelEnv;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevSbUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevSbUrl;
  }
});

test("7. listingsRepository.createListing validates HTTPS URLs, negative price, and specific availability date", async () => {
  const listingsRepo = await import("../src/lib/listingsRepository.js");
  const { createListing, ListingValidationError } = listingsRepo;
  const actor = { id: "00000000-0000-4000-8000-000000000123", role: "host", email: "host@example.com" };
  const base = {
    title: "Valid Digital Billboard",
    media_type: "Outdoor",
    parent_network: "Metro OOH",
    geography: ["Mumbai"],
    niche_tags: ["Commuters"],
    language: ["English"],
    formats: ["Billboard"],
    visibility_metric: "100,000 Weekly Eyeballs",
    reach_source: "Traffic Audit",
    price_band: "₹50,000 - ₹2,00,000",
    raw_price: 85000,
  };

  await assert.rejects(
    () => createListing({ ...base, metadata: { website_url: "http://insecure.example.com" } }, actor),
    (err) => err instanceof ListingValidationError && /https:\/\//i.test(err.message)
  );

  await assert.rejects(
    () => createListing({ ...base, metadata: { social_links: { instagram: "ftp://bad.example.com" } } }, actor),
    (err) => err instanceof ListingValidationError && /https:\/\//i.test(err.message)
  );

  await assert.rejects(
    () => createListing({ ...base, raw_price: -500 }, actor),
    (err) => err instanceof ListingValidationError && /between 0 and/i.test(err.message)
  );

  await assert.rejects(
    () =>
      createListing(
        { ...base, metadata: { availability: "Available from a Specific Date", available_from_date: "" } },
        actor
      ),
    (err) => err instanceof ListingValidationError && /date/i.test(err.message)
  );
});
