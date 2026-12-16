"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import Navbar from "@/components/Navbar";
import MdiIcon from "@/components/MdiIcon";
import { ColumnLines } from "@/components/scrollx/column-lines";
import { ShinyButton } from "@/components/scrollx/shiny-button";
import { AVAILABILITY_OPTIONS, BILLING_PERIODS, CATEGORY_SPEC_FIELDS } from "@/lib/mediaInventorySchema";

export default function MediaOwnerUpdatePage() {
  const params = useParams();
  const token = typeof params?.token === "string" ? params.token : "";

  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState(null);
  const [sessionMeta, setSessionMeta] = useState(null);
  const [submittedResult, setSubmittedResult] = useState(null);

  const [form, setForm] = useState({
    title: "",
    media_type: "",
    subcategory: "",
    parent_network: "",
    geography: "",
    primary_state: "",
    language: "",
    formats: "",
    niche_tags: "",
    visibility_metric: "",
    reach_source: "",
    raw_price: "",
    price_band: "",
    specs: "",
    description: "",
    company_overview: "",
    audience_demographics: "",
    availability: "",
    available_from_date: "",
    contact_name: "",
    contact_phone: "",
    website_url: "",
    instagram_url: "",
    linkedin_url: "",
    youtube_url: "",
    additional_info: "",
    owner_response_note: "",
  });
  const [categorySpecs, setCategorySpecs] = useState({});
  const [pricingPackages, setPricingPackages] = useState([]);

  const [uploadedPhotos, setUploadedPhotos] = useState([]);
  const [supportingDocs, setSupportingDocs] = useState([]);
  const [uploadingKind, setUploadingKind] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    if (!token) return;
    let active = true;
    fetch(`/api/media-owner-update/${encodeURIComponent(token)}`, {
      credentials: "include",
      cache: "no-store",
    })
      .then(async (res) => ({ status: res.status, data: await res.json().catch(() => ({})) }))
      .then(({ status, data }) => {
        if (!active) return;
        if (status >= 400 || !data.success) {
          setFatalError(data.error || "This listing update link is invalid or expired.");
          return;
        }
        const l = data.listing || {};
        const meta = l.metadata && typeof l.metadata === "object" ? l.metadata : {};
        setSessionMeta({
          expiresAt: data.expiresAt,
          requestedMessage: data.requestedMessage,
          requestedFields: Array.isArray(data.requestedFields) ? data.requestedFields : [],
          listingId: l.id,
          ownerCompany: l.owner_company,
          state: l.state,
        });
        setForm({
          title: l.title || "",
          media_type: l.media_type || "",
          subcategory: meta.subcategory || "",
          parent_network: l.parent_network || "",
          geography: Array.isArray(l.geography) ? l.geography.join(", ") : "",
          primary_state: meta.location?.state || "",
          language: Array.isArray(l.language) ? l.language.join(", ") : "",
          formats: Array.isArray(l.formats) ? l.formats.join(", ") : "",
          niche_tags: Array.isArray(l.niche_tags) ? l.niche_tags.join(", ") : "",
          visibility_metric: l.visibility_metric || "",
          reach_source: l.reach_source || "",
          raw_price: l.raw_price ?? "",
          price_band: l.price_band || "",
          specs: l.specs || "",
          description: meta.description || "",
          company_overview: meta.company_overview || "",
          audience_demographics: meta.audience_demographics || "",
          availability: meta.availability || "",
          available_from_date: meta.available_from_date || "",
          contact_name: meta.contact_name || "",
          contact_phone: meta.contact_phone || "",
          website_url: meta.website_url || "",
          instagram_url: meta.social_links?.instagram || "",
          linkedin_url: meta.social_links?.linkedin || "",
          youtube_url: meta.social_links?.youtube || "",
          additional_info: meta.additional_info || "",
          owner_response_note: "",
        });
        setCategorySpecs(meta.category_specs && typeof meta.category_specs === "object" ? meta.category_specs : {});
        setPricingPackages(Array.isArray(meta.pricing_packages) ? meta.pricing_packages : []);
        setUploadedPhotos(Array.isArray(meta.uploaded_photos) ? meta.uploaded_photos : []);
        setSupportingDocs(Array.isArray(meta.supporting_documents) ? meta.supporting_documents : []);
      })
      .catch(() => {
        if (active) setFatalError("Unable to load listing update session. Please try again.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const handleFileUpload = async (e, kind) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploadingKind(kind);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("token", token);
      fd.append("kind", kind);
      fd.append("file", file);

      const res = await fetch("/api/media-owner-update/upload", {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.asset) {
        if (kind === "document") {
          setSupportingDocs((prev) => [...prev, data.asset]);
        } else {
          setUploadedPhotos((prev) => [...prev, data.asset]);
        }
        setNotice({ type: "success", message: `${data.asset.name} uploaded.` });
      } else {
        setNotice({ type: "error", message: data.error || "Upload failed." });
      }
    } catch {
      setNotice({ type: "error", message: "Network error during upload." });
    } finally {
      setUploadingKind(null);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setNotice(null);

    if (!form.title.trim() || form.title.trim().length < 2) {
      setNotice({ type: "error", message: "Listing title is required." });
      return;
    }
    const priceNum = Number(form.raw_price);
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      setNotice({ type: "error", message: "Please provide a valid non-negative starting price." });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/media-owner-update/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          ...form,
          raw_price: priceNum,
          social_links: {
            instagram: form.instagram_url,
            linkedin: form.linkedin_url,
            youtube: form.youtube_url,
          },
          category_specs: categorySpecs,
          pricing_packages: pricingPackages,
          uploaded_photos: uploadedPhotos,
          supporting_documents: supportingDocs,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setSubmittedResult(data);
      } else {
        setNotice({ type: "error", message: data.error || "Unable to submit listing updates." });
      }
    } catch {
      setNotice({ type: "error", message: "Network error submitting listing updates." });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="theme-dark min-h-screen bg-[#0B1E3B] text-white relative">
      <ColumnLines className="opacity-20" />
      <Navbar />

      <main className="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 pt-28 pb-16">
        {loading ? (
          <div className="p-12 rounded-2xl bg-[#132A4F]/60 border border-white/10 text-center space-y-3">
            <MdiIcon name="loading" className="text-3xl text-[#FF5A1F] animate-spin mx-auto block" />
            <p className="text-sm text-slate-300">Verifying secure listing update link…</p>
          </div>
        ) : fatalError ? (
          <div className="p-8 rounded-2xl bg-[#132A4F]/80 border border-red-500/30 text-center space-y-4">
            <MdiIcon name="link-off" className="text-4xl text-red-400 mx-auto block" />
            <h1 className="text-xl font-bold text-white font-display">Update Link Unavailable</h1>
            <p className="text-sm text-slate-300 max-w-md mx-auto">{fatalError}</p>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#FF5A1F] text-[#0B1E3B] text-xs font-black"
            >
              Go to Dashboard
            </Link>
          </div>
        ) : submittedResult ? (
          <div className="p-8 rounded-2xl bg-[#132A4F]/80 border border-emerald-500/30 text-center space-y-4">
            <MdiIcon name="check-decagram" className="text-5xl text-emerald-400 mx-auto block" />
            <h1 className="text-2xl font-bold text-white font-display">Listing Resubmitted for Review</h1>
            <p className="text-sm text-slate-300 max-w-lg mx-auto">{submittedResult.message}</p>
            <p className="text-xs font-mono text-slate-400">
              Listing ID: {submittedResult.listingId} &bull; Status: {submittedResult.state}
            </p>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#FF5A1F] text-[#0B1E3B] text-xs font-black"
            >
              Return to Media Owner Dashboard
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Admin Request Banner */}
            <div className="p-6 rounded-2xl bg-[#132A4F]/90 border border-amber-500/40 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#FF5A1F]">
                  Action Required &bull; Listing {sessionMeta?.listingId}
                </span>
                {sessionMeta?.expiresAt && (
                  <span className="text-[11px] font-mono text-slate-400">
                    Link expires: {new Date(sessionMeta.expiresAt).toLocaleString("en-IN")}
                  </span>
                )}
              </div>
              <h1 className="text-2xl font-bold font-display text-white">
                Provide Requested Media Listing Information
              </h1>
              <div className="p-4 rounded-xl bg-[#0B1E3B] border border-amber-500/30 space-y-2 text-sm">
                <p className="text-xs font-bold uppercase text-amber-300">OTZ Reviewer Instructions:</p>
                <p className="text-slate-200 whitespace-pre-wrap">{sessionMeta?.requestedMessage}</p>
                {sessionMeta?.requestedFields?.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {sessionMeta.requestedFields.map((field) => (
                      <span
                        key={field}
                        className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-200 text-[11px] font-semibold"
                      >
                        {field}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {notice && (
              <div
                className={`p-3.5 rounded-xl border text-xs font-semibold ${
                  notice.type === "error"
                    ? "bg-red-500/10 border-red-500/30 text-red-200"
                    : "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                }`}
              >
                {notice.message}
              </div>
            )}

            {/* Editable Listing Fields */}
            <div className="p-6 rounded-2xl bg-[#132A4F]/60 border border-white/10 space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Media / Property Title *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Media Category / Type *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.media_type}
                    onChange={(e) => setForm({ ...form, media_type: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Parent Network / Publisher
                  </label>
                  <input
                    type="text"
                    value={form.parent_network}
                    onChange={(e) => setForm({ ...form, parent_network: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Operating Locations (comma-separated) *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.geography}
                    onChange={(e) => setForm({ ...form, geography: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Formats (comma-separated) *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.formats}
                    onChange={(e) => setForm({ ...form, formats: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Languages (comma-separated) *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.language}
                    onChange={(e) => setForm({ ...form, language: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Audience / Reach Metric *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.visibility_metric}
                    onChange={(e) => setForm({ ...form, visibility_metric: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Reach Verification Source *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.reach_source}
                    onChange={(e) => setForm({ ...form, reach_source: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Starting Price (INR) *
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={form.raw_price}
                    onChange={(e) => setForm({ ...form, raw_price: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Price Band Label *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.price_band}
                    onChange={(e) => setForm({ ...form, price_band: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Subcategory
                  </label>
                  <input
                    type="text"
                    value={form.subcategory}
                    onChange={(e) => setForm({ ...form, subcategory: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Primary State
                  </label>
                  <input
                    type="text"
                    value={form.primary_state}
                    onChange={(e) => setForm({ ...form, primary_state: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Availability Status
                  </label>
                  <select
                    value={form.availability}
                    onChange={(e) => setForm({ ...form, availability: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  >
                    <option value="">Select availability</option>
                    {AVAILABILITY_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
                {form.availability === "Available from a Specific Date" && (
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                      Available From Date *
                    </label>
                    <input
                      type="date"
                      required
                      value={form.available_from_date}
                      onChange={(e) => setForm({ ...form, available_from_date: e.target.value })}
                      className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Website URL (HTTPS)
                  </label>
                  <input
                    type="url"
                    value={form.website_url}
                    onChange={(e) => setForm({ ...form, website_url: e.target.value })}
                    placeholder="https://example.com"
                    className="w-full h-10 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                    Instagram / LinkedIn / YouTube
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="url"
                      value={form.instagram_url}
                      onChange={(e) => setForm({ ...form, instagram_url: e.target.value })}
                      placeholder="https://instagram.com/..."
                      className="w-full h-10 px-2.5 rounded-lg bg-[#0B1E3B] border border-white/15 text-white text-[11px]"
                    />
                    <input
                      type="url"
                      value={form.linkedin_url}
                      onChange={(e) => setForm({ ...form, linkedin_url: e.target.value })}
                      placeholder="https://linkedin.com/..."
                      className="w-full h-10 px-2.5 rounded-lg bg-[#0B1E3B] border border-white/15 text-white text-[11px]"
                    />
                    <input
                      type="url"
                      value={form.youtube_url}
                      onChange={(e) => setForm({ ...form, youtube_url: e.target.value })}
                      placeholder="https://youtube.com/..."
                      className="w-full h-10 px-2.5 rounded-lg bg-[#0B1E3B] border border-white/15 text-white text-[11px]"
                    />
                  </div>
                </div>
              </div>

              {(CATEGORY_SPEC_FIELDS[form.media_type] || []).length > 0 && (
                <div className="p-4 rounded-xl bg-[#0B1E3B]/70 border border-white/10 space-y-3">
                  <p className="text-[11px] font-bold uppercase text-slate-300">
                    {form.media_type} Specifications
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {(CATEGORY_SPEC_FIELDS[form.media_type] || []).map((field) => (
                      <div key={field.key}>
                        <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                          {field.label}
                        </label>
                        <input
                          type="text"
                          value={categorySpecs[field.key] || ""}
                          onChange={(e) =>
                            setCategorySpecs((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                          placeholder={field.placeholder || ""}
                          className="w-full h-9 px-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white text-xs"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {pricingPackages.length > 0 && (
                <div className="p-4 rounded-xl bg-[#0B1E3B]/70 border border-white/10 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-bold uppercase text-slate-300">
                      Pricing Packages ({pricingPackages.length})
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setPricingPackages((prev) => [
                          ...prev,
                          { name: "", format: "", billing_period: "Per Month", price: "", unit_details: "", deliverables: "" },
                        ])
                      }
                      className="text-[11px] font-bold text-[#FF5A1F] hover:underline"
                    >
                      + Add Package
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {pricingPackages.map((pkg, idx) => (
                      <div key={idx} className="p-3 rounded-lg bg-white/5 border border-white/10 grid grid-cols-1 sm:grid-cols-4 gap-2 items-center">
                        <input
                          type="text"
                          value={pkg.name || ""}
                          onChange={(e) =>
                            setPricingPackages((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, name: e.target.value } : p))
                            )
                          }
                          placeholder="Package name"
                          className="h-9 px-2.5 rounded bg-[#0B1E3B] border border-white/15 text-white text-xs"
                        />
                        <input
                          type="number"
                          min="0"
                          value={pkg.price ?? ""}
                          onChange={(e) =>
                            setPricingPackages((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, price: e.target.value } : p))
                            )
                          }
                          placeholder="Price (INR)"
                          className="h-9 px-2.5 rounded bg-[#0B1E3B] border border-white/15 text-white text-xs"
                        />
                        <select
                          value={pkg.billing_period || "Per Month"}
                          onChange={(e) =>
                            setPricingPackages((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, billing_period: e.target.value } : p))
                            )
                          }
                          className="h-9 px-2.5 rounded bg-[#0B1E3B] border border-white/15 text-white text-xs"
                        >
                          {BILLING_PERIODS.map((bp) => (
                            <option key={bp} value={bp}>{bp}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            setPricingPackages((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="h-9 px-2.5 rounded bg-red-500/10 text-red-300 text-xs font-bold hover:bg-red-500/20"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Company Overview
                </label>
                <textarea
                  rows={2}
                  value={form.company_overview}
                  onChange={(e) => setForm({ ...form, company_overview: e.target.value })}
                  className="w-full p-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Audience Demographics
                </label>
                <textarea
                  rows={2}
                  value={form.audience_demographics}
                  onChange={(e) => setForm({ ...form, audience_demographics: e.target.value })}
                  className="w-full p-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Additional Notes
                </label>
                <textarea
                  rows={2}
                  value={form.additional_info}
                  onChange={(e) => setForm({ ...form, additional_info: e.target.value })}
                  className="w-full p-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Placement Specifications
                </label>
                <textarea
                  rows={2}
                  value={form.specs}
                  onChange={(e) => setForm({ ...form, specs: e.target.value })}
                  className="w-full p-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Media Description
                </label>
                <textarea
                  rows={3}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full p-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-300 mb-1">
                  Response Note to OTZ Reviewer
                </label>
                <textarea
                  rows={2}
                  value={form.owner_response_note}
                  onChange={(e) => setForm({ ...form, owner_response_note: e.target.value })}
                  placeholder="Summarize the missing info or documents you have added..."
                  className="w-full p-3 rounded-lg bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>

              {/* Secure Uploads */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <div className="p-4 rounded-xl bg-[#0B1E3B] border border-white/10 space-y-2">
                  <label className="block text-[11px] font-bold uppercase text-slate-300">
                    Media Photos (JPG/PNG/WEBP, max 5MB)
                  </label>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={uploadingKind === "photo"}
                    onChange={(e) => handleFileUpload(e, "photo")}
                    className="block w-full text-xs text-slate-300"
                  />
                  {uploadedPhotos.length > 0 && (
                    <ul className="text-[11px] text-emerald-300 space-y-1">
                      {uploadedPhotos.map((p, i) => (
                        <li key={i}>{p.name}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="p-4 rounded-xl bg-[#0B1E3B] border border-white/10 space-y-2">
                  <label className="block text-[11px] font-bold uppercase text-slate-300">
                    Supporting Documents / Rate Card (PDF/Image, max 5MB)
                  </label>
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    disabled={uploadingKind === "document"}
                    onChange={(e) => handleFileUpload(e, "document")}
                    className="block w-full text-xs text-slate-300"
                  />
                  {supportingDocs.length > 0 && (
                    <ul className="text-[11px] text-emerald-300 space-y-1">
                      {supportingDocs.map((d, i) => (
                        <li key={i}>{d.name}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <ShinyButton type="submit" disabled={submitting} className="px-6 py-3 text-sm font-black">
                {submitting ? "Resubmitting…" : "Submit Updated Details for Review"}
              </ShinyButton>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}
