"use client";

import React, { useState } from "react";
import MdiIcon from "@/components/MdiIcon";
import MultiSelectChips from "@/components/ui/MultiSelectChips";
import {
  MEDIA_CATEGORIES,
  SUBCATEGORIES_BY_CATEGORY,
  FORMAT_SUGGESTIONS_BY_CATEGORY,
  DEFAULT_LOCATIONS,
  DEFAULT_LANGUAGES,
  DEFAULT_AUDIENCE_SEGMENTS,
  REACH_VERIFICATION_SOURCES,
  AVAILABILITY_OPTIONS,
  BILLING_PERIODS,
  CATEGORY_SPEC_FIELDS,
  derivePriceBand,
} from "@/lib/mediaInventorySchema";
import { Check, ChevronLeft, ChevronRight, Plus, Trash2, Upload, ArrowUp, ArrowDown } from "lucide-react";

const STEPS = [
  { id: 1, label: "Identity & Contact" },
  { id: 2, label: "Category & Specs" },
  { id: 3, label: "Locations & Audience" },
  { id: 4, label: "Pricing & Packages" },
  { id: 5, label: "Photos & Documents" },
  { id: 6, label: "Review & Submit" },
];

const INITIAL_STATE = {
  title: "",
  parent_network: "",
  contact_name: "",
  contact_email: "",
  contact_phone: "",
  website_url: "",
  instagram_url: "",
  linkedin_url: "",
  youtube_url: "",
  description: "",
  company_overview: "",
  media_type: "Outdoor",
  subcategory: "Billboard",
  formats: [],
  category_specs: {},
  geography: [],
  primary_state: "",
  language: ["English"],
  target_groups: [],
  visibility_metric: "",
  reach_source: "Vendor Audited",
  audience_demographics: "",
  reach_period_note: "",
  raw_price: "",
  price_band: "",
  availability: "Available Immediately",
  available_from_date: "",
  specs: "",
  pricing_packages: [],
  image_url: "",
  additional_info: "",
};

export default function HostInventoryWizard({ onSuccess, showToast }) {
  const [step, setStep] = useState(1);
  const [form, setForm] = useState(INITIAL_STATE);
  const [uploadedPhotos, setUploadedPhotos] = useState([]);
  const [supportingDocs, setSupportingDocs] = useState([]);
  const [uploadingKind, setUploadingKind] = useState(null);
  const [uploadError, setUploadError] = useState("");
  const [stepError, setStepError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submittedId, setSubmittedId] = useState(null);

  const selectedCatObj =
    MEDIA_CATEGORIES.find((c) => c.value === form.media_type) || MEDIA_CATEGORIES[0];
  const subcategoryOptions = SUBCATEGORIES_BY_CATEGORY[form.media_type] || ["Custom Format"];
  const formatOptions = FORMAT_SUGGESTIONS_BY_CATEGORY[form.media_type] || ["Standard Placement"];
  const specFields = CATEGORY_SPEC_FIELDS[form.media_type] || [];

  const isHttpsOrEmpty = (val) => {
    const clean = String(val || "").trim();
    if (!clean) return true;
    try {
      return new URL(clean).protocol === "https:";
    } catch {
      return false;
    }
  };

  const validateStep = (targetStep) => {
    setStepError("");
    if (targetStep === 1) {
      if (!form.title.trim() || form.title.trim().length < 2) {
        return "Media / Listing Name is required (minimum 2 characters).";
      }
      if (!form.parent_network.trim() || form.parent_network.trim().length < 2) {
        return "Company / Network Name is required.";
      }
      if (!form.contact_name.trim() || form.contact_name.trim().length < 2) {
        return "Contact Person is required.";
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.contact_email.trim())) {
        return "Please enter a valid Work Email.";
      }
      if (!/^\d{7,15}$/.test(form.contact_phone.replace(/\D/g, ""))) {
        return "Contact Phone must contain 7 to 15 digits.";
      }
      for (const [label, url] of [
        ["Website URL", form.website_url],
        ["Instagram URL", form.instagram_url],
        ["LinkedIn URL", form.linkedin_url],
        ["YouTube URL", form.youtube_url],
      ]) {
        if (!isHttpsOrEmpty(url)) {
          return `${label} must be a valid https:// URL.`;
        }
      }
      if (form.description.trim().length < 20) {
        return "Media Description must be at least 20 characters.";
      }
    }

    if (targetStep === 2) {
      if (!form.media_type) return "Please select a Media Category.";
      if (!Array.isArray(form.formats) || form.formats.length === 0) {
        return "Select or add at least one Available Ad Format / Placement.";
      }
    }

    if (targetStep === 3) {
      if (!Array.isArray(form.geography) || form.geography.length === 0) {
        return "Select or add at least one Operating Location.";
      }
      if (!Array.isArray(form.language) || form.language.length === 0) {
        return "Select or add at least one Supported Language.";
      }
      if (!form.visibility_metric.trim()) {
        return "Monthly / Total Audience Reach is required.";
      }
    }

    if (targetStep === 4) {
      const price = Number(form.raw_price);
      if (form.raw_price === "" || !Number.isFinite(price) || price < 0) {
        return "Starting Price (INR) must be a valid non-negative number.";
      }
      if (!form.availability) return "Select Availability.";
      if (form.availability === "Available from a Specific Date" && !form.available_from_date) {
        return "Please choose the Available From date.";
      }
      if (!form.specs.trim() || form.specs.trim().length < 5) {
        return "Placement Specifications are required.";
      }
      for (let i = 0; i < form.pricing_packages.length; i++) {
        const pkg = form.pricing_packages[i];
        if (!String(pkg.name || "").trim()) return `Package #${i + 1} requires a Package Name.`;
        const p = Number(pkg.price);
        if (pkg.price === "" || !Number.isFinite(p) || p < 0) {
          return `Package #${i + 1} requires a valid non-negative Price (INR).`;
        }
      }
    }

    if (targetStep === 5) {
      if (!isHttpsOrEmpty(form.image_url)) {
        return "Cover Image URL must be a valid https:// URL.";
      }
    }

    return "";
  };

  const handleNext = () => {
    const err = validateStep(step);
    if (err) {
      setStepError(err);
      return;
    }
    setStep((s) => Math.min(6, s + 1));
  };

  const handleUpload = async (e, kind) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;

    setUploadingKind(kind);
    setUploadError("");
    try {
      for (const file of files) {
        if (file.size > 5 * 1024 * 1024) {
          setUploadError(`${file.name} exceeds the 5 MB limit.`);
          continue;
        }
        const fd = new FormData();
        fd.append("kind", kind);
        fd.append("file", file);
        const res = await fetch("/api/listings/upload", {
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
        } else {
          setUploadError(data.error || `Failed to upload ${file.name}.`);
        }
      }
    } catch {
      setUploadError("Network error while uploading file.");
    } finally {
      setUploadingKind(null);
    }
  };

  const addPackage = () => {
    setForm((prev) => ({
      ...prev,
      pricing_packages: [
        ...prev.pricing_packages,
        { name: "", specs: "", price: "", unit: "per campaign" },
      ],
    }));
  };

  const updatePackage = (idx, key, value) => {
    setForm((prev) => ({
      ...prev,
      pricing_packages: prev.pricing_packages.map((pkg, i) =>
        i === idx ? { ...pkg, [key]: value } : pkg
      ),
    }));
  };

  const removePackage = (idx) => {
    setForm((prev) => ({
      ...prev,
      pricing_packages: prev.pricing_packages.filter((_, i) => i !== idx),
    }));
  };

  const movePackage = (idx, dir) => {
    setForm((prev) => {
      const next = [...prev.pricing_packages];
      const target = idx + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...prev, pricing_packages: next };
    });
  };

  const handleFinalSubmit = async () => {
    for (let s = 1; s <= 5; s++) {
      const err = validateStep(s);
      if (err) {
        setStep(s);
        setStepError(err);
        return;
      }
    }

    setSubmitting(true);
    setStepError("");
    const numericPrice = Number(form.raw_price);
    const computedBand = derivePriceBand(numericPrice, form.price_band);
    const cleanedPackages = form.pricing_packages.map((p) => ({
      name: p.name.trim(),
      specs: String(p.specs || "").trim(),
      price: Number(p.price),
      unit: p.unit || "per campaign",
    }));

    const locationDisplay = [form.geography[0], form.primary_state.trim()]
      .filter(Boolean)
      .join(" • ");

    try {
      const res = await fetch("/api/listings/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: form.title.trim(),
          media_type: form.media_type,
          parent_network: form.parent_network.trim(),
          geography: form.geography,
          niche_tags:
            form.target_groups.length > 0 ? form.target_groups : ["General Audience"],
          language: form.language,
          formats: form.formats,
          visibility_metric: form.visibility_metric.trim(),
          reach_source: form.reach_source || "Vendor Audited",
          price_band: computedBand,
          raw_price: numericPrice,
          specs: form.specs.trim(),
          image_url: form.image_url.trim() || uploadedPhotos[0]?.url || null,
          sponsorship_tiers: cleanedPackages,
          metadata: {
            category_id: selectedCatObj.id,
            subcategory: form.subcategory.trim(),
            description: form.description.trim(),
            company_overview: form.company_overview.trim(),
            contact_name: form.contact_name.trim(),
            contact_email: form.contact_email.trim().toLowerCase(),
            contact_phone: form.contact_phone.trim(),
            website_url: form.website_url.trim() || null,
            social_links: {
              ...(form.instagram_url.trim() ? { instagram: form.instagram_url.trim() } : {}),
              ...(form.linkedin_url.trim() ? { linkedin: form.linkedin_url.trim() } : {}),
              ...(form.youtube_url.trim() ? { youtube: form.youtube_url.trim() } : {}),
            },
            location: {
              city: form.geography[0] || "National",
              state: form.primary_state.trim(),
              region: "India",
              display: locationDisplay || form.geography[0] || "National",
            },
            category_specs: form.category_specs,
            target_groups: form.target_groups,
            audience_demographics: form.audience_demographics.trim(),
            reach_period_note: form.reach_period_note.trim(),
            availability: form.availability,
            available_from_date:
              form.availability === "Available from a Specific Date"
                ? form.available_from_date
                : null,
            pricing_packages: cleanedPackages,
            uploaded_photos: uploadedPhotos,
            supporting_documents: supportingDocs,
            additional_info: form.additional_info.trim(),
          },
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setSubmittedId(data.listingId);
        if (showToast) showToast("Media inventory submitted for OTZ operations review!");
        if (onSuccess) onSuccess(data.listingId);
      } else {
        setStepError(data.error || "Unable to submit media inventory.");
      }
    } catch {
      setStepError("Network error submitting listing. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedId) {
    return (
      <div className="max-w-3xl bg-[#132A4F] border border-emerald-500/30 rounded-2xl p-8 text-center space-y-4">
        <MdiIcon name="check-decagram" className="text-5xl text-emerald-400 mx-auto block" />
        <h2 className="text-2xl font-bold font-display text-white">
          Inventory Submitted for Review
        </h2>
        <p className="text-sm text-slate-300 max-w-lg mx-auto">
          Your media listing (<span className="font-mono text-[#FF5A1F]">{submittedId}</span>) has been
          received by OTZ Operations and will be reviewed before live marketplace publication.
        </p>
        <button
          type="button"
          onClick={() => {
            setSubmittedId(null);
            setForm(INITIAL_STATE);
            setUploadedPhotos([]);
            setSupportingDocs([]);
            setStep(1);
          }}
          className="px-5 py-2.5 rounded-xl bg-[#FF5A1F] text-[#0B1E3B] text-xs font-black cursor-pointer"
        >
          Submit Another Media Inventory
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-4xl bg-[#132A4F] border border-[var(--border-default)] rounded-2xl p-5 sm:p-8 space-y-6 animate-fade-in">
      {/* Header & Progress */}
      <div className="space-y-4 border-b border-white/10 pb-5">
        <div>
          <h2 className="text-xl font-bold font-display text-white">
            List Your Media Inventory
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Complete all 6 sections so OTZ Operations can verify reach, rate cards, and publish your space.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {STEPS.map((s) => {
            const isCurrent = step === s.id;
            const isDone = step > s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  if (s.id < step) setStep(s.id);
                }}
                className={`text-left px-3 py-2 rounded-xl border text-[11px] font-bold transition-all ${
                  isCurrent
                    ? "bg-[#FF5A1F]/15 border-[#FF5A1F] text-white"
                    : isDone
                    ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300 cursor-pointer"
                    : "bg-[#0B1E3B]/60 border-white/10 text-slate-400 cursor-default"
                }`}
              >
                <span className="block text-[10px] font-mono opacity-80">
                  {isDone ? "✓ Done" : `Step ${s.id}/6`}
                </span>
                <span className="truncate block">{s.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {stepError && (
        <div className="p-3.5 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300 font-semibold flex items-center gap-2">
          <MdiIcon name="alert-circle-outline" className="text-base text-red-400 shrink-0" />
          <span>{stepError}</span>
        </div>
      )}

      {/* STEP 1: IDENTITY & CONTACT */}
      {step === 1 && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">
                Media / Listing Name *
              </label>
              <input
                type="text"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. GAMING"
                className="input-field focus-ring text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">
                Company / Network Name *
              </label>
              <input
                type="text"
                value={form.parent_network}
                onChange={(e) => setForm({ ...form, parent_network: e.target.value })}
                placeholder="e.g. GAMING"
                className="input-field focus-ring text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">Contact Person *</label>
              <input
                type="text"
                value={form.contact_name}
                onChange={(e) => setForm({ ...form, contact_name: e.target.value })}
                placeholder="e.g. PERCYDON"
                className="input-field focus-ring text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">Work Email *</label>
              <input
                type="email"
                value={form.contact_email}
                onChange={(e) => setForm({ ...form, contact_email: e.target.value })}
                placeholder="e.g. otz@gmail.com"
                className="input-field focus-ring text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">Contact Phone *</label>
              <input
                type="tel"
                value={form.contact_phone}
                onChange={(e) => setForm({ ...form, contact_phone: e.target.value })}
                placeholder="e.g. 9999996876"
                className="input-field focus-ring text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">Website URL</label>
              <input
                type="url"
                value={form.website_url}
                onChange={(e) => setForm({ ...form, website_url: e.target.value })}
                placeholder="https://yourmedia.com"
                className="input-field focus-ring text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">Instagram URL</label>
              <input
                type="url"
                value={form.instagram_url}
                onChange={(e) => setForm({ ...form, instagram_url: e.target.value })}
                placeholder="https://instagram.com/..."
                className="input-field focus-ring text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">LinkedIn URL</label>
              <input
                type="url"
                value={form.linkedin_url}
                onChange={(e) => setForm({ ...form, linkedin_url: e.target.value })}
                placeholder="https://linkedin.com/..."
                className="input-field focus-ring text-xs"
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="block font-bold text-slate-300 uppercase">YouTube URL</label>
              <input
                type="url"
                value={form.youtube_url}
                onChange={(e) => setForm({ ...form, youtube_url: e.target.value })}
                placeholder="https://youtube.com/..."
                className="input-field focus-ring text-xs"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block font-bold text-slate-300 uppercase">
              Media Description * (min 20 chars)
            </label>
            <textarea
              rows={3}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Describe audience value, prime location visibility, editorial/programming authority, and campaign outcomes..."
              className="input-field focus-ring text-xs"
            />
          </div>

          <div className="space-y-1">
            <label className="block font-bold text-slate-300 uppercase">Company Overview</label>
            <textarea
              rows={2}
              value={form.company_overview}
              onChange={(e) => setForm({ ...form, company_overview: e.target.value })}
              placeholder="Brief background of your media organization and inventory footprint..."
              className="input-field focus-ring text-xs"
            />
          </div>
        </div>
      )}

      {/* STEP 2: CATEGORY & SPECIFICATIONS */}
      {step === 2 && (
        <div className="space-y-5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">Media Category *</label>
              <select
                value={form.media_type}
                onChange={(e) => {
                  const nextCat = e.target.value;
                  const nextSub = (SUBCATEGORIES_BY_CATEGORY[nextCat] || ["Custom Format"])[0];
                  setForm({
                    ...form,
                    media_type: nextCat,
                    subcategory: nextSub,
                    category_specs: {},
                  });
                }}
                className="input-field focus-ring text-xs"
              >
                {MEDIA_CATEGORIES.map((cat) => (
                  <option key={cat.value} value={cat.value}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">
                Primary Subcategory / Placement Type
              </label>
              <select
                value={form.subcategory}
                onChange={(e) => setForm({ ...form, subcategory: e.target.value })}
                className="input-field focus-ring text-xs"
              >
                {subcategoryOptions.map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <MultiSelectChips
            label="Available Ad Formats & Placements"
            required
            options={formatOptions}
            selected={form.formats}
            onChange={(next) => setForm({ ...form, formats: next })}
            placeholder="Search or add custom ad formats..."
          />

          {specFields.length > 0 && (
            <div className="p-4 rounded-xl bg-[#0B1E3B]/70 border border-white/10 space-y-3">
              <h3 className="text-xs font-bold uppercase text-[#FF5A1F]">
                {selectedCatObj.label} Technical Specifications
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {specFields.map((fld) => (
                  <div key={fld.key} className="space-y-1">
                    <label className="block text-[11px] font-bold text-slate-300">
                      {fld.label}
                    </label>
                    <input
                      type="text"
                      value={form.category_specs[fld.key] || ""}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          category_specs: {
                            ...form.category_specs,
                            [fld.key]: e.target.value,
                          },
                        })
                      }
                      placeholder={fld.placeholder}
                      className="input-field focus-ring text-xs"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 3: LOCATIONS & AUDIENCE */}
      {step === 3 && (
        <div className="space-y-5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-start">
            <div className="sm:col-span-2">
              <MultiSelectChips
                label="Operating Locations & Service Areas"
                required
                options={DEFAULT_LOCATIONS}
                selected={form.geography}
                onChange={(next) => setForm({ ...form, geography: next })}
                placeholder="Search cities or add custom e.g. Surat, Gujarat..."
              />
            </div>
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">Primary State</label>
              <input
                type="text"
                value={form.primary_state}
                onChange={(e) => setForm({ ...form, primary_state: e.target.value })}
                placeholder="e.g. Maharashtra"
                className="input-field focus-ring text-xs"
              />
            </div>
          </div>

          <MultiSelectChips
            label="Languages Supported"
            required
            options={DEFAULT_LANGUAGES}
            selected={form.language}
            onChange={(next) => setForm({ ...form, language: next })}
            placeholder="Search or add language..."
          />

          <MultiSelectChips
            label="Target Audience Segments"
            options={DEFAULT_AUDIENCE_SEGMENTS}
            selected={form.target_groups}
            onChange={(next) => setForm({ ...form, target_groups: next })}
            placeholder="Select or add audience segments..."
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">
                Monthly / Total Audience Reach *
              </label>
              <input
                type="text"
                value={form.visibility_metric}
                onChange={(e) => setForm({ ...form, visibility_metric: e.target.value })}
                placeholder="1,500,000 monthly readers / views"
                className="input-field focus-ring text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">
                Reach Verification Source
              </label>
              <select
                value={form.reach_source}
                onChange={(e) => setForm({ ...form, reach_source: e.target.value })}
                className="input-field focus-ring text-xs"
              >
                {REACH_VERIFICATION_SOURCES.map((src) => (
                  <option key={src} value={src}>
                    {src}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block font-bold text-slate-300 uppercase">
              Audience Demographics & Reach Methodology
            </label>
            <textarea
              rows={2}
              value={form.audience_demographics}
              onChange={(e) => setForm({ ...form, audience_demographics: e.target.value })}
              placeholder="65% NCCS A/B, Ages 25-44, Decision Makers & High-Income Urban Households"
              className="input-field focus-ring text-xs"
            />
          </div>
        </div>
      )}

      {/* STEP 4: PRICING & PACKAGES */}
      {step === 4 && (
        <div className="space-y-5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">
                Starting Price (INR) *
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.raw_price}
                onChange={(e) => setForm({ ...form, raw_price: e.target.value })}
                placeholder="75000"
                className="input-field focus-ring text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">Price Band</label>
              <input
                type="text"
                value={form.price_band}
                onChange={(e) => setForm({ ...form, price_band: e.target.value })}
                placeholder="₹50K - ₹2L"
                className="input-field focus-ring text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="block font-bold text-slate-300 uppercase">Availability *</label>
              <select
                value={form.availability}
                onChange={(e) => setForm({ ...form, availability: e.target.value })}
                className="input-field focus-ring text-xs"
              >
                {AVAILABILITY_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {form.availability === "Available from a Specific Date" && (
            <div className="space-y-1 max-w-xs">
              <label className="block font-bold text-slate-300 uppercase">
                Available From Date *
              </label>
              <input
                type="date"
                value={form.available_from_date}
                onChange={(e) => setForm({ ...form, available_from_date: e.target.value })}
                className="input-field focus-ring text-xs"
              />
            </div>
          )}

          <div className="space-y-1">
            <label className="block font-bold text-slate-300 uppercase">
              Placement Specifications *
            </label>
            <textarea
              rows={2}
              value={form.specs}
              onChange={(e) => setForm({ ...form, specs: e.target.value })}
              placeholder="Dimensions, creative resolution, duration, or insertion specifications..."
              className="input-field focus-ring text-xs"
            />
          </div>

          {/* Dynamic Advertising Packages */}
          <div className="p-4 rounded-xl bg-[#0B1E3B]/70 border border-white/10 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase text-[#FF5A1F]">
                Advertising Packages / Rate Card Tiers
              </h3>
              <button
                type="button"
                onClick={addPackage}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#FF5A1F] text-[#0B1E3B] text-[11px] font-black cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add Package
              </button>
            </div>

            {form.pricing_packages.length === 0 ? (
              <p className="text-[11px] text-slate-400">
                Optional: Add structured packages (e.g. Monthly Roadblock, Weekend Pack) to help brands compare options.
              </p>
            ) : (
              <div className="space-y-3">
                {form.pricing_packages.map((pkg, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl bg-[#132A4F]/60 border border-white/10 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
                  >
                    <div className="sm:col-span-3 space-y-1">
                      <label className="block text-[10px] font-bold text-slate-400">Package Name</label>
                      <input
                        type="text"
                        value={pkg.name}
                        onChange={(e) => updatePackage(idx, "name", e.target.value)}
                        placeholder="Prime Monthly Slot"
                        className="input-field text-xs"
                      />
                    </div>
                    <div className="sm:col-span-4 space-y-1">
                      <label className="block text-[10px] font-bold text-slate-400">Specifications</label>
                      <input
                        type="text"
                        value={pkg.specs}
                        onChange={(e) => updatePackage(idx, "specs", e.target.value)}
                        placeholder="10s loop every 2 mins"
                        className="input-field text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <label className="block text-[10px] font-bold text-slate-400">Price (INR)</label>
                      <input
                        type="number"
                        min="0"
                        value={pkg.price}
                        onChange={(e) => updatePackage(idx, "price", e.target.value)}
                        placeholder="85000"
                        className="input-field text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <label className="block text-[10px] font-bold text-slate-400">Billing</label>
                      <select
                        value={pkg.unit}
                        onChange={(e) => updatePackage(idx, "unit", e.target.value)}
                        className="input-field text-xs"
                      >
                        {BILLING_PERIODS.map((bp) => (
                          <option key={bp} value={bp}>
                            {bp}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-1 flex items-center gap-1 justify-end">
                      <button
                        type="button"
                        onClick={() => movePackage(idx, -1)}
                        disabled={idx === 0}
                        className="p-1.5 rounded bg-white/5 text-slate-300 disabled:opacity-30 cursor-pointer"
                        title="Move Up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => movePackage(idx, 1)}
                        disabled={idx === form.pricing_packages.length - 1}
                        className="p-1.5 rounded bg-white/5 text-slate-300 disabled:opacity-30 cursor-pointer"
                        title="Move Down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removePackage(idx)}
                        className="p-1.5 rounded bg-red-500/15 text-red-400 cursor-pointer"
                        title="Remove Package"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* STEP 5: PHOTOS, DOCUMENTS & NOTES */}
      {step === 5 && (
        <div className="space-y-5 text-xs">
          {uploadError && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 font-semibold">
              {uploadError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-3">
              <label className="block font-bold uppercase text-slate-300">
                Media Photographs (JPG, PNG, WEBP &bull; max 5 MB)
              </label>
              <label className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-dashed border-white/25 hover:border-[#FF5A1F] cursor-pointer text-slate-300">
                <Upload className="w-4 h-4 text-[#FF5A1F]" />
                <span>{uploadingKind === "photo" ? "Uploading..." : "Upload Media Photos"}</span>
                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => handleUpload(e, "photo")}
                />
              </label>
              {uploadedPhotos.length > 0 && (
                <div className="grid grid-cols-2 gap-2">
                  {uploadedPhotos.map((p, idx) => (
                    <div key={idx} className="relative rounded-lg overflow-hidden border border-white/10 bg-[#091529]">
                      <img src={p.url} alt={p.name} className="w-full h-24 object-cover" />
                      <button
                        type="button"
                        onClick={() => setUploadedPhotos((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute top-1 right-1 p-1 rounded bg-black/70 text-white cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-3">
              <label className="block font-bold uppercase text-slate-300">
                Supporting Documents (Rate Card, Audit Report, Media Kit &bull; PDF/Image, max 5 MB)
              </label>
              <label className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-dashed border-white/25 hover:border-[#FF5A1F] cursor-pointer text-slate-300">
                <Upload className="w-4 h-4 text-[#FF5A1F]" />
                <span>
                  {uploadingKind === "document" ? "Uploading..." : "Upload Supporting Documents"}
                </span>
                <input
                  type="file"
                  multiple
                  accept="application/pdf,image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => handleUpload(e, "document")}
                />
              </label>
              {supportingDocs.length > 0 && (
                <ul className="space-y-1.5">
                  {supportingDocs.map((d, idx) => (
                    <li
                      key={idx}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#091529] border border-white/10 text-emerald-300"
                    >
                      <span className="truncate">{d.name}</span>
                      <button
                        type="button"
                        onClick={() => setSupportingDocs((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <label className="block font-bold text-slate-300 uppercase">
              Cover Image HTTPS URL (Optional)
            </label>
            <input
              type="url"
              value={form.image_url}
              onChange={(e) => setForm({ ...form, image_url: e.target.value })}
              placeholder="https://..."
              className="input-field focus-ring text-xs"
            />
          </div>

          <div className="space-y-1">
            <label className="block font-bold text-slate-300 uppercase">
              Additional Information / Booking Notes
            </label>
            <textarea
              rows={2}
              value={form.additional_info}
              onChange={(e) => setForm({ ...form, additional_info: e.target.value })}
              placeholder="Optional cancellation policies, production timelines, or multi-city combo offers..."
              className="input-field focus-ring text-xs"
            />
          </div>
        </div>
      )}

      {/* STEP 6: REVIEW & SUBMIT */}
      {step === 6 && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {[
              {
                stepId: 1,
                title: "Identity & Contact",
                lines: [
                  `Listing: ${form.title}`,
                  `Network: ${form.parent_network}`,
                  `Contact: ${form.contact_name} (${form.contact_email}, ${form.contact_phone})`,
                ],
              },
              {
                stepId: 2,
                title: "Category & Formats",
                lines: [
                  `Category: ${form.media_type} • ${form.subcategory}`,
                  `Formats: ${form.formats.join(", ")}`,
                ],
              },
              {
                stepId: 3,
                title: "Locations & Audience",
                lines: [
                  `Locations: ${form.geography.join(", ")}${form.primary_state ? ` (${form.primary_state})` : ""}`,
                  `Languages: ${form.language.join(", ")}`,
                  `Reach: ${form.visibility_metric} (${form.reach_source})`,
                ],
              },
              {
                stepId: 4,
                title: "Pricing & Packages",
                lines: [
                  `Starting Price: ₹${form.raw_price} (${derivePriceBand(form.raw_price, form.price_band)})`,
                  `Availability: ${form.availability}`,
                  `Packages: ${form.pricing_packages.length} configured`,
                ],
              },
            ].map((sec) => (
              <div
                key={sec.stepId}
                className="p-4 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-1.5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold uppercase text-[#FF5A1F]">{sec.title}</span>
                  <button
                    type="button"
                    onClick={() => setStep(sec.stepId)}
                    className="text-[11px] underline text-slate-300 hover:text-white cursor-pointer"
                  >
                    Edit
                  </button>
                </div>
                {sec.lines.map((ln, i) => (
                  <p key={i} className="text-slate-200">
                    {ln}
                  </p>
                ))}
              </div>
            ))}
          </div>

          <div className="p-4 rounded-xl bg-[#0B1E3B]/80 border border-white/10 flex items-center justify-between">
            <div>
              <span className="font-bold uppercase text-[#FF5A1F] block">Photos &amp; Documents</span>
              <span className="text-slate-200">
                {uploadedPhotos.length} photo(s), {supportingDocs.length} document(s) attached
              </span>
            </div>
            <button
              type="button"
              onClick={() => setStep(5)}
              className="text-[11px] underline text-slate-300 hover:text-white cursor-pointer"
            >
              Edit
            </button>
          </div>
        </div>
      )}

      {/* Footer Navigation */}
      <div className="flex items-center justify-between pt-4 border-t border-white/10">
        <button
          type="button"
          onClick={() => setStep((s) => Math.max(1, s - 1))}
          disabled={step === 1 || submitting}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-white/15 text-xs font-bold text-slate-200 disabled:opacity-40 cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" /> Previous
        </button>

        {step < 6 ? (
          <button
            type="button"
            onClick={handleNext}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#FF5A1F] hover:bg-[#e44d17] text-[#0B1E3B] text-xs font-black cursor-pointer"
          >
            Continue <ChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={handleFinalSubmit}
            disabled={submitting}
            className="inline-flex items-center gap-1.5 px-6 py-2.5 rounded-xl bg-[#FF5A1F] hover:bg-[#e44d17] text-[#0B1E3B] text-xs font-black cursor-pointer disabled:opacity-60"
          >
            <Check className="w-4 h-4" />
            {submitting ? "Submitting Inventory..." : "Submit Inventory for Review"}
          </button>
        )}
      </div>
    </div>
  );
}
