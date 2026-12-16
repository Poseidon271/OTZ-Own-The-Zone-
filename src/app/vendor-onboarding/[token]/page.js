"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import Navbar from "@/components/Navbar";
import MdiIcon from "@/components/MdiIcon";
import { ColumnLines } from "@/components/scrollx/column-lines";
import { ShinyButton } from "@/components/scrollx/shiny-button";
import { MARKETPLACE_CATEGORIES } from "@/data/marketplaceTaxonomy";

const POPULAR_LOCATIONS = [
  "National",
  "Delhi NCR",
  "Mumbai",
  "Bengaluru",
  "Hyderabad",
  "Chennai",
  "Kolkata",
  "Pune",
  "Ahmedabad",
  "Jaipur",
];

const LANGUAGES_LIST = [
  "English",
  "Hindi",
  "Marathi",
  "Tamil",
  "Telugu",
  "Kannada",
  "Malayalam",
  "Bengali",
  "Gujarati",
  "Punjabi",
];

const TARGET_GROUP_LIST = [
  "Working Professionals",
  "Affluent Urban HNI",
  "Gen-Z & Students",
  "Homemakers/Parents",
  "Corporate & B2B",
  "Tier 2/3 Regional Consumers",
  "Real Estate Buyers",
  "Auto Intenders",
];

function resolveInitialCategory(rawMediaType) {
  const s = String(rawMediaType || "").trim().toLowerCase();
  const match = MARKETPLACE_CATEGORIES.find(
    (c) => c.id === s || c.name.toLowerCase() === s
  );
  if (match) return match.id;
  if (s.includes("print") || s.includes("news")) return "newspaper";
  if (s.includes("magazine")) return "magazine";
  if (s.includes("tv")) return "television";
  if (s.includes("radio")) return "radio";
  if (s.includes("cinema")) return "cinema";
  if (s.includes("influencer")) return "influencer";
  if (s.includes("digital")) return "digital";
  return "outdoor";
}

function getConditionalFieldsConfig(categoryId) {
  if (categoryId === "newspaper" || categoryId === "magazine") {
    return [
      { key: "edition_frequency", label: "Edition & Frequency", placeholder: "e.g. Daily Morning / Weekly Issue" },
      { key: "circulation_audit", label: "Circulation & Audit Body", placeholder: "e.g. ABC Audited 1.2M copies" },
      { key: "color_specs", label: "Print Color & Size Specs", placeholder: "e.g. CMYK Broadsheet 330mm x 520mm" },
      { key: "booking_deadline", label: "Material Booking Deadline", placeholder: "e.g. 48 hours prior to print" },
    ];
  }
  if (categoryId === "outdoor" || categoryId === "airport" || categoryId === "hyperlocal") {
    return [
      { key: "dimensions", label: "Display Dimensions / Screen Size", placeholder: "e.g. 40ft x 20ft Unipole / 4K LED Wall" },
      { key: "illumination", label: "Illumination / Lighting", placeholder: "e.g. Frontlit / Backlit / DOOH Digital Loop" },
      { key: "daily_footfall_traffic", label: "Daily Traffic / Footfall Count", placeholder: "e.g. 450,000 daily commuters" },
      { key: "minimum_duration", label: "Minimum Campaign Duration", placeholder: "e.g. 15 Days / 1 Month" },
    ];
  }
  if (categoryId === "television" || categoryId === "ctv" || categoryId === "radio") {
    return [
      { key: "slot_duration", label: "Spot / Slot Duration", placeholder: "e.g. 10 Sec / 20 Sec / 30 Sec" },
      { key: "daypart_window", label: "Prime Time / Daypart Window", placeholder: "e.g. 7 PM – 11 PM Prime Time" },
      { key: "channel_genre", label: "Channel / Station Genre", placeholder: "e.g. Hindi GEC / English Business News / Top 40 FM" },
      { key: "ad_frequency", label: "Rotations / Spots Per Day", placeholder: "e.g. 12 spots/day minimum" },
    ];
  }
  if (categoryId === "digital" || categoryId === "influencer" || categoryId === "digital-pr") {
    return [
      { key: "platform_handles", label: "Platform / Channel Handles", placeholder: "e.g. App, Website, YouTube @handle, Instagram" },
      { key: "monthly_impressions", label: "Average Monthly Impressions / Views", placeholder: "e.g. 5M+ monthly impressions" },
      { key: "avg_engagement_ctr", label: "Engagement Rate / CTR Benchmark", placeholder: "e.g. 4.2% ER / 1.8% CTR" },
      { key: "deliverables", label: "Standard Campaign Deliverables", placeholder: "e.g. 1 Reel + 2 Stories / Banner + Native Push" },
    ];
  }
  return [
    { key: "venue_network", label: "Venue / Multiplex / Property Network", placeholder: "e.g. PVR-INOX 120 Screens / IPL Stadium Concierge" },
    { key: "footprint_scale", label: "Unit Count / Screen Coverage", placeholder: "e.g. 45 Screens across 6 Metros" },
    { key: "activation_lead_time", label: "Campaign Setup Lead Time", placeholder: "e.g. 7 business days prior to launch" },
  ];
}

export default function VendorOnboardingPage() {
  const params = useParams();
  const rawToken = typeof params?.token === "string" ? params.token : Array.isArray(params?.token) ? params.token[0] : "";
  const localDraftKey = rawToken ? `otz_vendor_draft_${rawToken.slice(0, 12)}` : "";

  const [sessionLoading, setSessionLoading] = useState(true);
  const [sessionError, setSessionError] = useState(null);
  const [submission, setSessionSubmission] = useState(null);
  const [expiresAt, setExpiresAt] = useState(null);

  const [form, setForm] = useState({
    title: "",
    media_category: "outdoor",
    subcategory: "",
    description: "",
    parent_network: "",
    company_overview: "",
    contact_name: "",
    contact_email: "",
    contact_phone: "",
    website_url: "",
    social_links: { instagram: "", linkedin: "", youtube: "" },
    geography: [],
    customLocationInput: "",
    city: "",
    state: "",
    region: "India",
    language: ["English"],
    niche_tags: [],
    audience_demographics: "",
    visibility_metric: "",
    reach_source: "Vendor Audited",
    formats: [],
    customFormatInput: "",
    raw_price: "",
    price_band: "",
    specs: "",
    availability: "Available Immediately",
    additional_info: "",
    image_url: "",
    uploaded_photos: [],
    supporting_documents: [],
    category_specs: {},
    pricing_packages: [{ name: "", specs: "", estimatedReach: "", price: "", unit: "per month" }],
  });

  const [uploadingKind, setUploadingKind] = useState(null);
  const [uploadError, setUploadError] = useState("");
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftNotice, setDraftNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submittedResult, setSubmittedResult] = useState(null);

  useEffect(() => {
    if (!rawToken) return;
    let active = true;

    const loadSession = async () => {
      setSessionLoading(true);
      setSessionError(null);
      try {
        const res = await fetch(`/api/vendor-onboarding/${encodeURIComponent(rawToken)}`, {
          credentials: "include",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          if (active) setSessionError(data.error || "This onboarding link is invalid or expired.");
          return;
        }

        if (!active) return;
        const sub = data.submission || {};
        setSessionSubmission(sub);
        setExpiresAt(data.expiresAt || null);

        let localSaved = {};
        try {
          if (localDraftKey && typeof window !== "undefined") {
            const rawLocal = localStorage.getItem(localDraftKey);
            if (rawLocal) localSaved = JSON.parse(rawLocal) || {};
          }
        } catch (_) {}

        const mergedDraft = {
          ...(localSaved && typeof localSaved === "object" ? localSaved : {}),
          ...(data.draftPayload && typeof data.draftPayload === "object" ? data.draftPayload : {}),
        };

        const defaultCat = resolveInitialCategory(sub.media_category || sub.media_type);
        setForm((prev) => ({
          ...prev,
          title: mergedDraft.title || sub.business_name || "",
          media_category: mergedDraft.media_category || defaultCat,
          subcategory: mergedDraft.subcategory || "",
          description: mergedDraft.description || "",
          parent_network: mergedDraft.parent_network || sub.business_name || "",
          company_overview: mergedDraft.company_overview || "",
          contact_name: mergedDraft.contact_name || sub.name || "",
          contact_email: mergedDraft.contact_email || sub.email || "",
          contact_phone: mergedDraft.contact_phone || sub.phone || "",
          website_url: mergedDraft.website_url || "",
          social_links: {
            instagram: mergedDraft.social_links?.instagram || "",
            linkedin: mergedDraft.social_links?.linkedin || "",
            youtube: mergedDraft.social_links?.youtube || "",
          },
          geography: Array.isArray(mergedDraft.geography)
            ? mergedDraft.geography
            : sub.location
            ? [sub.location]
            : [],
          city: mergedDraft.city || sub.location || "",
          state: mergedDraft.state || "",
          region: mergedDraft.region || "India",
          language: Array.isArray(mergedDraft.language) && mergedDraft.language.length > 0
            ? mergedDraft.language
            : ["English"],
          niche_tags: Array.isArray(mergedDraft.niche_tags) ? mergedDraft.niche_tags : [],
          audience_demographics: mergedDraft.audience_demographics || "",
          visibility_metric: mergedDraft.visibility_metric || "",
          reach_source: mergedDraft.reach_source || "Vendor Audited",
          formats: Array.isArray(mergedDraft.formats) ? mergedDraft.formats : [],
          raw_price: mergedDraft.raw_price ?? "",
          price_band: mergedDraft.price_band || "",
          specs: mergedDraft.specs || "",
          availability: mergedDraft.availability || "Available Immediately",
          additional_info: mergedDraft.additional_info || "",
          image_url: mergedDraft.image_url || "",
          uploaded_photos: Array.isArray(mergedDraft.uploaded_photos) ? mergedDraft.uploaded_photos : [],
          supporting_documents: Array.isArray(mergedDraft.supporting_documents)
            ? mergedDraft.supporting_documents
            : [],
          category_specs:
            mergedDraft.category_specs && typeof mergedDraft.category_specs === "object"
              ? mergedDraft.category_specs
              : {},
          pricing_packages:
            Array.isArray(mergedDraft.pricing_packages) && mergedDraft.pricing_packages.length > 0
              ? mergedDraft.pricing_packages
              : prev.pricing_packages,
        }));
      } catch (err) {
        if (active) setSessionError("Unable to verify onboarding link. Please try again.");
      } finally {
        if (active) setSessionLoading(false);
      }
    };

    loadSession();
    return () => {
      active = false;
    };
  }, [rawToken, localDraftKey]);

  const activeCategoryObj = useMemo(
    () =>
      MARKETPLACE_CATEGORIES.find((c) => c.id === form.media_category) ||
      MARKETPLACE_CATEGORIES[0],
    [form.media_category]
  );

  const conditionalFields = useMemo(
    () => getConditionalFieldsConfig(form.media_category),
    [form.media_category]
  );

  const updateForm = (patch) => {
    setForm((prev) => {
      const next = { ...prev, ...patch };
      try {
        if (localDraftKey && typeof window !== "undefined") {
          localStorage.setItem(localDraftKey, JSON.stringify(next));
        }
      } catch (_) {}
      return next;
    });
  };

  const toggleArrayValue = (field, val) => {
    const arr = Array.isArray(form[field]) ? form[field] : [];
    const next = arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];
    updateForm({ [field]: next });
  };

  const handleUploadFile = async (e, kind) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploadError("");
    if (file.size > 5 * 1024 * 1024) {
      setUploadError("Maximum file size is 5 MB per upload.");
      return;
    }

    setUploadingKind(kind);
    try {
      const fd = new FormData();
      fd.append("token", rawToken);
      fd.append("kind", kind);
      fd.append("file", file);

      const res = await fetch("/api/vendor-onboarding/upload", {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.asset) {
        setUploadError(data.error || "File upload failed.");
        return;
      }

      if (kind === "photo") {
        const nextPhotos = [...form.uploaded_photos, data.asset];
        updateForm({
          uploaded_photos: nextPhotos,
          image_url: form.image_url || data.asset.url,
        });
      } else {
        updateForm({
          supporting_documents: [...form.supporting_documents, data.asset],
        });
      }
    } catch (_) {
      setUploadError("Network error while uploading attachment.");
    } finally {
      setUploadingKind(null);
    }
  };

  const handleSaveDraft = async () => {
    setSavingDraft(true);
    setDraftNotice("");
    try {
      const res = await fetch(`/api/vendor-onboarding/${encodeURIComponent(rawToken)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ draftPayload: form }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setDraftNotice("Progress saved safely. You can continue anytime before expiry.");
      } else {
        setDraftNotice(data.error || "Could not save draft to server.");
      }
    } catch (_) {
      setDraftNotice("Saved locally; server connection unavailable.");
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError("");

    if (!form.title.trim()) return setSubmitError("Media / Listing Name is required.");
    if (form.description.trim().length < 20) {
      return setSubmitError("Please provide a description of at least 20 characters.");
    }
    if (form.geography.length === 0) {
      return setSubmitError("Select or enter at least one operating location.");
    }
    if (form.formats.length === 0) {
      return setSubmitError("Select or enter at least one ad format / placement type.");
    }
    if (!form.visibility_metric.trim()) {
      return setSubmitError("Audience reach metric is required.");
    }
    if (form.raw_price === "" || Number(form.raw_price) < 0 || Number.isNaN(Number(form.raw_price))) {
      return setSubmitError("Enter a valid starting price in INR.");
    }
    if (form.specs.trim().length < 5) {
      return setSubmitError("Placement specifications are required (minimum 5 characters).");
    }

    setSubmitting(true);
    try {
      const payload = {
        title: form.title.trim(),
        media_category: form.media_category,
        media_type: activeCategoryObj.name,
        subcategory: form.subcategory || form.formats[0] || "",
        description: form.description.trim(),
        parent_network: form.parent_network.trim(),
        company_overview: form.company_overview.trim(),
        contact_name: form.contact_name.trim(),
        contact_email: form.contact_email.trim(),
        contact_phone: form.contact_phone.trim(),
        website_url: form.website_url.trim(),
        social_links: form.social_links,
        geography: form.geography,
        location: {
          city: form.city.trim() || form.geography[0],
          state: form.state.trim(),
          region: form.region.trim() || "India",
          display: form.geography.slice(0, 2).join(" • "),
        },
        language: form.language,
        niche_tags: form.niche_tags,
        audience_demographics: form.audience_demographics.trim(),
        visibility_metric: form.visibility_metric.trim(),
        reach_source: form.reach_source.trim() || "Vendor Audited",
        formats: form.formats,
        raw_price: Number(form.raw_price),
        price_band: form.price_band.trim(),
        specs: form.specs.trim(),
        availability: form.availability.trim(),
        additional_info: form.additional_info.trim(),
        image_url: form.image_url.trim() || form.uploaded_photos[0]?.url || "",
        uploaded_photos: form.uploaded_photos,
        supporting_documents: form.supporting_documents,
        category_specs: form.category_specs,
        pricing_packages: form.pricing_packages.filter((p) => p.name?.trim()),
      };

      const res = await fetch(`/api/vendor-onboarding/${encodeURIComponent(rawToken)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setSubmitError(data.error || "Unable to submit media listing. Please review your fields.");
        return;
      }

      try {
        if (localDraftKey && typeof window !== "undefined") {
          localStorage.removeItem(localDraftKey);
        }
      } catch (_) {}

      setSubmittedResult(data);
    } catch (_) {
      setSubmitError("Network error while submitting your listing. Your progress was preserved.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="theme-dark min-h-screen bg-[#0B1E3B] text-white relative overflow-hidden font-sans">
      <ColumnLines
        columnWidth={80}
        columnCount={16}
        radialFadeStart={30}
        radialFadeEnd={80}
        noiseOpacity={0.03}
        className="absolute inset-0 z-0 pointer-events-none"
      />
      <Navbar />

      <main className="max-w-4xl mx-auto px-4 sm:px-6 pt-28 pb-20 relative z-10 text-left">
        {sessionLoading ? (
          <div className="p-12 rounded-2xl bg-[#132A4F]/60 border border-[var(--border-default)] text-center space-y-3">
            <MdiIcon name="loading" className="text-3xl text-[#FF5A1F] animate-spin block mx-auto" />
            <p className="text-sm font-semibold text-slate-300">Verifying your secure onboarding invitation...</p>
          </div>
        ) : sessionError ? (
          <div className="p-8 md:p-10 rounded-2xl bg-[#132A4F]/80 border border-red-500/30 text-center space-y-4">
            <MdiIcon name="shield-alert-outline" className="text-4xl text-red-400 block mx-auto" />
            <h1 className="text-2xl font-black font-display text-white">Onboarding Link Unavailable</h1>
            <p className="text-sm text-slate-300 max-w-md mx-auto">{sessionError}</p>
            <div className="pt-2">
              <Link
                href="/"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#FF5A1F] text-[#0B1E3B] text-xs font-black"
              >
                Return to OTZ Homepage
              </Link>
            </div>
          </div>
        ) : submittedResult ? (
          <div className="p-8 md:p-10 rounded-2xl bg-[#132A4F]/80 border border-emerald-500/30 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto">
              <MdiIcon name="check-decagram-outline" className="text-3xl" />
            </div>
            <h1 className="text-2xl font-black font-display text-white">Media Listing Submitted for Review</h1>
            <p className="text-sm text-slate-300 max-w-lg mx-auto leading-relaxed">
              {submittedResult.message}
            </p>
            <div className="inline-flex items-center gap-3 px-4 py-2 rounded-xl bg-[#0B1E3B] border border-[var(--border-default)] text-xs font-mono">
              <span className="text-slate-400">Listing ID:</span>
              <span className="text-[#FF5A1F] font-bold">{submittedResult.listingId}</span>
              <span className="text-amber-400 uppercase font-bold">({submittedResult.state})</span>
            </div>
            <p className="text-xs text-slate-400">
              Your single-use onboarding link has now been completed and invalidated. OTZ Operations will publish your listing once verified.
            </p>
            <div className="pt-3">
              <Link
                href="/marketplace"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold"
              >
                Explore OTZ Marketplace
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-8">
            {/* Header Card */}
            <div className="p-6 md:p-8 rounded-2xl bg-[#132A4F]/75 border border-[var(--border-default)] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="px-2.5 py-1 rounded-full bg-[#FF5A1F]/15 border border-[#FF5A1F]/30 text-[#FF5A1F] text-[10px] font-mono font-bold uppercase tracking-wider">
                  OTZ PARTNER ONBOARDING &bull; SINGLE-USE INVITATION
                </span>
                {expiresAt && (
                  <span className="text-[11px] font-mono text-slate-400">
                    Link valid until {new Date(expiresAt).toLocaleDateString("en-US", { dateStyle: "medium" })}
                  </span>
                )}
              </div>
              <h1 className="text-2xl md:text-3xl font-black font-display text-white">
                Complete Your Media Listing Profile
              </h1>
              <p className="text-xs md:text-sm text-slate-300 leading-relaxed">
                Welcome <strong className="text-white">{submission?.name}</strong> ({submission?.business_name}). Complete the inventory details below so OTZ Operations can review, verify, and publish your media to the live marketplace.
              </p>
            </div>

            {/* 1. Business & Contact Identity */}
            <section className="p-6 md:p-8 rounded-2xl bg-[#132A4F]/60 border border-[var(--border-default)] space-y-5">
              <h2 className="text-base font-bold text-white uppercase tracking-wider border-b border-white/10 pb-3">
                1. Media Identity &amp; Contact Information
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                    Media / Listing Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.title}
                    onChange={(e) => updateForm({ title: e.target.value })}
                    placeholder="e.g. Bandra Linking Road DOOH Tower"
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white focus:outline-none focus:border-[#FF5A1F]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                    Company / Network Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.parent_network}
                    onChange={(e) => updateForm({ parent_network: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white focus:outline-none focus:border-[#FF5A1F]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                    Contact Person *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.contact_name}
                    onChange={(e) => updateForm({ contact_name: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white focus:outline-none focus:border-[#FF5A1F]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                    Work Email *
                  </label>
                  <input
                    type="email"
                    required
                    value={form.contact_email}
                    onChange={(e) => updateForm({ contact_email: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white focus:outline-none focus:border-[#FF5A1F]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                    Contact Phone *
                  </label>
                  <input
                    type="tel"
                    required
                    value={form.contact_phone}
                    onChange={(e) => updateForm({ contact_phone: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white focus:outline-none focus:border-[#FF5A1F]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                    Website URL
                  </label>
                  <input
                    type="url"
                    value={form.website_url}
                    onChange={(e) => updateForm({ website_url: e.target.value })}
                    placeholder="https://yourmedia.com"
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white focus:outline-none focus:border-[#FF5A1F]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {["instagram", "linkedin", "youtube"].map((net) => (
                  <div key={net}>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      {net} URL
                    </label>
                    <input
                      type="url"
                      value={form.social_links[net] || ""}
                      onChange={(e) =>
                        updateForm({
                          social_links: { ...form.social_links, [net]: e.target.value },
                        })
                      }
                      placeholder={`https://${net}.com/...`}
                      className="w-full h-9 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-xs text-white focus:outline-none focus:border-[#FF5A1F]"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                  Media Description * (min 20 characters)
                </label>
                <textarea
                  rows={3}
                  required
                  value={form.description}
                  onChange={(e) => updateForm({ description: e.target.value })}
                  placeholder="Describe audience value, prime location visibility, editorial/programming authority, and campaign outcomes..."
                  className="w-full p-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white focus:outline-none focus:border-[#FF5A1F]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                  Company Overview
                </label>
                <textarea
                  rows={2}
                  value={form.company_overview}
                  onChange={(e) => updateForm({ company_overview: e.target.value })}
                  placeholder="Brief background of your media organization and inventory footprint..."
                  className="w-full p-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-xs text-white focus:outline-none focus:border-[#FF5A1F]"
                />
              </div>
            </section>

            {/* 2. Category, Formats & Conditional Category Fields */}
            <section className="p-6 md:p-8 rounded-2xl bg-[#132A4F]/60 border border-[var(--border-default)] space-y-5">
              <h2 className="text-base font-bold text-white uppercase tracking-wider border-b border-white/10 pb-3">
                2. Media Category, Formats &amp; Technical Specifications
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                    Media Category *
                  </label>
                  <select
                    value={form.media_category}
                    onChange={(e) =>
                      updateForm({
                        media_category: e.target.value,
                        subcategory: "",
                        formats: [],
                        category_specs: {},
                      })
                    }
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white focus:outline-none focus:border-[#FF5A1F]"
                  >
                    {MARKETPLACE_CATEGORIES.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                    Primary Subcategory / Placement Type
                  </label>
                  <select
                    value={form.subcategory}
                    onChange={(e) => updateForm({ subcategory: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white focus:outline-none focus:border-[#FF5A1F]"
                  >
                    <option value="">Select primary option...</option>
                    {(activeCategoryObj.options || []).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-2">
                  Available Ad Formats &amp; Placements *
                </label>
                <div className="flex flex-wrap gap-2 mb-3">
                  {(activeCategoryObj.options || []).map((opt) => {
                    const active = form.formats.includes(opt);
                    return (
                      <button
                        type="button"
                        key={opt}
                        onClick={() => toggleArrayValue("formats", opt)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer border ${
                          active
                            ? "bg-[#FF5A1F] text-[#0B1E3B] border-[#FF5A1F] font-bold"
                            : "bg-[#0B1E3B] text-slate-300 border-[var(--border-default)] hover:border-slate-500"
                        }`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={form.customFormatInput}
                    onChange={(e) => updateForm({ customFormatInput: e.target.value })}
                    placeholder="Add custom format..."
                    className="flex-1 h-9 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const val = form.customFormatInput.trim();
                      if (!val) return;
                      updateForm({
                        formats: form.formats.includes(val) ? form.formats : [...form.formats, val],
                        customFormatInput: "",
                      });
                    }}
                    className="px-4 h-9 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              </div>

              {/* Conditional Category Fields */}
              <div className="p-4 rounded-xl bg-[#0B1E3B]/70 border border-[var(--border-default)] space-y-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#FF5A1F]">
                  {activeCategoryObj.name}-Specific Specifications
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {conditionalFields.map((fld) => (
                    <div key={fld.key}>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                        {fld.label}
                      </label>
                      <input
                        type="text"
                        value={form.category_specs[fld.key] || ""}
                        onChange={(e) =>
                          updateForm({
                            category_specs: {
                              ...form.category_specs,
                              [fld.key]: e.target.value,
                            },
                          })
                        }
                        placeholder={fld.placeholder}
                        className="w-full h-9 px-3 rounded-lg bg-[#101828] border border-[var(--border-default)] text-xs text-white"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* 3. Geography, Languages & Audience */}
            <section className="p-6 md:p-8 rounded-2xl bg-[#132A4F]/60 border border-[var(--border-default)] space-y-5">
              <h2 className="text-base font-bold text-white uppercase tracking-wider border-b border-white/10 pb-3">
                3. Operating Locations, Languages &amp; Audience Metrics
              </h2>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-2">
                  Operating Locations &amp; Service Areas *
                </label>
                <div className="flex flex-wrap gap-2 mb-3">
                  {POPULAR_LOCATIONS.map((loc) => {
                    const active = form.geography.includes(loc);
                    return (
                      <button
                        type="button"
                        key={loc}
                        onClick={() => toggleArrayValue("geography", loc)}
                        className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer border ${
                          active
                            ? "bg-[#FF5A1F] text-[#0B1E3B] border-[#FF5A1F] font-bold"
                            : "bg-[#0B1E3B] text-slate-300 border-[var(--border-default)]"
                        }`}
                      >
                        {loc}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="md:col-span-2 flex gap-2">
                    <input
                      type="text"
                      value={form.customLocationInput}
                      onChange={(e) => updateForm({ customLocationInput: e.target.value })}
                      placeholder="Add city/state (e.g. Surat, Gujarat)..."
                      className="flex-1 h-9 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const val = form.customLocationInput.trim();
                        if (!val) return;
                        updateForm({
                          geography: form.geography.includes(val)
                            ? form.geography
                            : [...form.geography, val],
                          city: form.city || val,
                          customLocationInput: "",
                        });
                      }}
                      className="px-4 h-9 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                  <input
                    type="text"
                    value={form.state}
                    onChange={(e) => updateForm({ state: e.target.value })}
                    placeholder="Primary State (optional)"
                    className="h-9 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-xs text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-2">
                  Languages Supported *
                </label>
                <div className="flex flex-wrap gap-2">
                  {LANGUAGES_LIST.map((lang) => {
                    const active = form.language.includes(lang);
                    return (
                      <button
                        type="button"
                        key={lang}
                        onClick={() => toggleArrayValue("language", lang)}
                        className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer border ${
                          active
                            ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/50 font-bold"
                            : "bg-[#0B1E3B] text-slate-300 border-[var(--border-default)]"
                        }`}
                      >
                        {lang}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-2">
                  Target Audience Segments
                </label>
                <div className="flex flex-wrap gap-2">
                  {TARGET_GROUP_LIST.map((tg) => {
                    const active = form.niche_tags.includes(tg);
                    return (
                      <button
                        type="button"
                        key={tg}
                        onClick={() => toggleArrayValue("niche_tags", tg)}
                        className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer border ${
                          active
                            ? "bg-blue-500/20 text-blue-300 border-blue-500/50 font-bold"
                            : "bg-[#0B1E3B] text-slate-300 border-[var(--border-default)]"
                        }`}
                      >
                        {tg}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                    Monthly / Total Audience Reach *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.visibility_metric}
                    onChange={(e) => updateForm({ visibility_metric: e.target.value })}
                    placeholder="e.g. 1,500,000 monthly readers / views"
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                    Reach Verification Source
                  </label>
                  <select
                    value={form.reach_source}
                    onChange={(e) => updateForm({ reach_source: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white"
                  >
                    {["Vendor Audited", "IRS Verified", "ABC Certified", "BARC India", "RAM Data", "Platform Insights"].map(
                      (src) => (
                        <option key={src} value={src}>
                          {src}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                  Audience Demographics Breakdown
                </label>
                <input
                  type="text"
                  value={form.audience_demographics}
                  onChange={(e) => updateForm({ audience_demographics: e.target.value })}
                  placeholder="e.g. 65% NCCS A/B, Ages 25-44, Decision Makers & High-Income Urban Households"
                  className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-xs text-white"
                />
              </div>
            </section>

            {/* 4. Pricing, Packages & Availability */}
            <section className="p-6 md:p-8 rounded-2xl bg-[#132A4F]/60 border border-[var(--border-default)] space-y-5">
              <h2 className="text-base font-bold text-white uppercase tracking-wider border-b border-white/10 pb-3">
                4. Pricing, Advertising Packages &amp; Availability
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                    Starting Price (INR) *
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={form.raw_price}
                    onChange={(e) => updateForm({ raw_price: e.target.value })}
                    placeholder="75000"
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                    Price Band (Optional)
                  </label>
                  <input
                    type="text"
                    value={form.price_band}
                    onChange={(e) => updateForm({ price_band: e.target.value })}
                    placeholder="e.g. ₹50K - ₹2L"
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                    Availability
                  </label>
                  <input
                    type="text"
                    value={form.availability}
                    onChange={(e) => updateForm({ availability: e.target.value })}
                    placeholder="e.g. Available Immediately / 48h Notice"
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-sm text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                  Placement Specifications *
                </label>
                <textarea
                  rows={2}
                  required
                  value={form.specs}
                  onChange={(e) => updateForm({ specs: e.target.value })}
                  placeholder="Dimensions, creative resolution, duration, or insertion specifications..."
                  className="w-full p-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-xs text-white"
                />
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase text-slate-300">
                    Advertising Packages / Rate Card Tiers
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      updateForm({
                        pricing_packages: [
                          ...form.pricing_packages,
                          { name: "", specs: "", estimatedReach: "", price: "", unit: "per month" },
                        ],
                      })
                    }
                    className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold cursor-pointer"
                  >
                    + Add Package
                  </button>
                </div>

                {form.pricing_packages.map((pkg, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 md:grid-cols-12 gap-2 p-3 rounded-xl bg-[#0B1E3B]/70 border border-[var(--border-default)] items-center"
                  >
                    <input
                      type="text"
                      value={pkg.name}
                      onChange={(e) => {
                        const next = [...form.pricing_packages];
                        next[idx] = { ...next[idx], name: e.target.value };
                        updateForm({ pricing_packages: next });
                      }}
                      placeholder="Package name"
                      className="md:col-span-3 h-9 px-2.5 rounded bg-[#101828] border border-white/10 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={pkg.specs}
                      onChange={(e) => {
                        const next = [...form.pricing_packages];
                        next[idx] = { ...next[idx], specs: e.target.value };
                        updateForm({ pricing_packages: next });
                      }}
                      placeholder="Specs"
                      className="md:col-span-4 h-9 px-2.5 rounded bg-[#101828] border border-white/10 text-xs text-white"
                    />
                    <input
                      type="number"
                      min="0"
                      value={pkg.price}
                      onChange={(e) => {
                        const next = [...form.pricing_packages];
                        next[idx] = { ...next[idx], price: e.target.value };
                        updateForm({ pricing_packages: next });
                      }}
                      placeholder="Price (INR)"
                      className="md:col-span-2 h-9 px-2.5 rounded bg-[#101828] border border-white/10 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={pkg.unit}
                      onChange={(e) => {
                        const next = [...form.pricing_packages];
                        next[idx] = { ...next[idx], unit: e.target.value };
                        updateForm({ pricing_packages: next });
                      }}
                      placeholder="Unit"
                      className="md:col-span-2 h-9 px-2.5 rounded bg-[#101828] border border-white/10 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateForm({
                          pricing_packages: form.pricing_packages.filter((_, i) => i !== idx),
                        })
                      }
                      className="md:col-span-1 h-9 rounded text-red-400 hover:bg-red-500/15 text-xs font-bold cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            </section>

            {/* 5. Media Photos & Supporting Documents */}
            <section className="p-6 md:p-8 rounded-2xl bg-[#132A4F]/60 border border-[var(--border-default)] space-y-5">
              <h2 className="text-base font-bold text-white uppercase tracking-wider border-b border-white/10 pb-3">
                5. Media Photographs, Supporting Documents &amp; Notes
              </h2>

              {uploadError && (
                <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/30 text-xs text-red-300 font-semibold">
                  {uploadError}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-[#0B1E3B]/70 border border-dashed border-[var(--border-default)] space-y-3">
                  <label className="block text-xs font-bold text-white">
                    Upload Media Photos (JPG, PNG, WEBP &bull; max 5MB)
                  </label>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={uploadingKind === "photo"}
                    onChange={(e) => handleUploadFile(e, "photo")}
                    className="block w-full text-xs text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#FF5A1F] file:text-[#0B1E3B] file:font-bold cursor-pointer"
                  />
                  {uploadingKind === "photo" && (
                    <p className="text-[11px] text-[#FF5A1F]">Uploading photo...</p>
                  )}
                  {form.uploaded_photos.length > 0 && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      {form.uploaded_photos.map((img, i) => (
                        <div key={i} className="relative rounded-lg overflow-hidden border border-white/15 bg-black/30 p-1">
                          <img src={img.url} alt={img.name} className="w-full h-20 object-cover rounded" />
                          <div className="flex items-center justify-between text-[10px] pt-1 px-1">
                            <span className="truncate text-slate-300">{img.name}</span>
                            <button
                              type="button"
                              onClick={() => {
                                const rest = form.uploaded_photos.filter((_, idx) => idx !== i);
                                updateForm({
                                  uploaded_photos: rest,
                                  image_url: form.image_url === img.url ? rest[0]?.url || "" : form.image_url,
                                });
                              }}
                              className="text-red-400 font-bold ml-1 cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-4 rounded-xl bg-[#0B1E3B]/70 border border-dashed border-[var(--border-default)] space-y-3">
                  <label className="block text-xs font-bold text-white">
                    Supporting Documents (Rate Card / Audit PDF &bull; max 5MB)
                  </label>
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    disabled={uploadingKind === "document"}
                    onChange={(e) => handleUploadFile(e, "document")}
                    className="block w-full text-xs text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-white/15 file:text-white file:font-bold cursor-pointer"
                  />
                  {uploadingKind === "document" && (
                    <p className="text-[11px] text-[#FF5A1F]">Uploading document...</p>
                  )}
                  {form.supporting_documents.length > 0 && (
                    <ul className="space-y-1.5 pt-1 text-xs">
                      {form.supporting_documents.map((doc, i) => (
                        <li key={i} className="flex items-center justify-between px-2.5 py-1.5 rounded bg-black/30 border border-white/10">
                          <span className="truncate text-slate-200">{doc.name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              updateForm({
                                supporting_documents: form.supporting_documents.filter((_, idx) => idx !== i),
                              })
                            }
                            className="text-red-400 font-bold ml-2 cursor-pointer"
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                  Or Cover Image HTTPS URL
                </label>
                <input
                  type="url"
                  value={form.image_url}
                  onChange={(e) => updateForm({ image_url: e.target.value })}
                  placeholder="https://..."
                  className="w-full h-9 px-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-xs text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1.5">
                  Additional Information / Booking Notes
                </label>
                <textarea
                  rows={2}
                  value={form.additional_info}
                  onChange={(e) => updateForm({ additional_info: e.target.value })}
                  placeholder="Optional cancellation policies, production timelines, or multi-city combo offers..."
                  className="w-full p-3 rounded-lg bg-[#0B1E3B] border border-[var(--border-default)] text-xs text-white"
                />
              </div>
            </section>

            {/* Footer Actions */}
            {draftNotice && (
              <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 text-xs text-blue-300 font-semibold">
                {draftNotice}
              </div>
            )}
            {submitError && (
              <div className="p-3.5 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-300 font-bold">
                {submitError}
              </div>
            )}

            <div className="flex flex-col sm:flex-row justify-between items-center gap-4 pt-2">
              <button
                type="button"
                disabled={savingDraft || submitting}
                onClick={handleSaveDraft}
                className="w-full sm:w-auto px-5 py-3 rounded-xl border border-[var(--border-default)] bg-[#132A4F] hover:bg-white/10 text-xs font-bold text-white cursor-pointer"
              >
                {savingDraft ? "Saving Draft..." : "Save Draft & Continue Later"}
              </button>

              <ShinyButton
                type="submit"
                disabled={submitting || uploadingKind !== null}
                className="w-full sm:w-auto px-8 py-3 text-xs font-black rounded-xl shadow-xl"
              >
                {submitting ? "Submitting Listing..." : "Submit Completed Listing for Review"}
              </ShinyButton>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}
