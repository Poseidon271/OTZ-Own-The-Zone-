"use client";

import React, { useState } from "react";
import MdiIcon from "@/components/MdiIcon";

export default function VendorListingReviewModal({
  listing,
  onClose,
  onSaveDetails,
  onMarkUnderReview,
  onRequestChanges,
  onPublish,
  onReject,
  onRetryNotification,
  notice = null,
  busy = false,
}) {
  const meta =
    listing?.metadata && typeof listing.metadata === "object" ? listing.metadata : {};

  const [isEditing, setIsEditing] = useState(false);
  const [adminNotes, setAdminNotes] = useState(meta.admin_review_notes || "");
  const [requestedFields, setRequestedFields] = useState([]);
  const [editForm, setEditForm] = useState({
    title: listing?.title || "",
    media_type: listing?.media_type || "",
    parent_network: listing?.parent_network || "",
    owner_company: listing?.owner_company || "",
    raw_price: listing?.raw_price ?? "",
    price_band: listing?.price_band || "",
    visibility_metric: listing?.visibility_metric || "",
    reach_source: listing?.reach_source || "",
    specs: listing?.specs || "",
    image_url: listing?.image_url || "",
    geography: Array.isArray(listing?.geography) ? listing.geography.join(", ") : "",
    language: Array.isArray(listing?.language) ? listing.language.join(", ") : "",
    formats: Array.isArray(listing?.formats) ? listing.formats.join(", ") : "",
    description: meta.description || "",
    availability: meta.availability || "",
  });

  const [actionMode, setActionMode] = useState(null); // null | "reject" | "changes"
  const [reasonText, setReasonText] = useState("");

  if (!listing) return null;

  const photos = Array.isArray(meta.uploaded_photos) ? meta.uploaded_photos : [];
  const docs = Array.isArray(meta.supporting_documents) ? meta.supporting_documents : [];
  const packages = Array.isArray(meta.pricing_packages) ? meta.pricing_packages : [];
  const catSpecs = meta.category_specs && typeof meta.category_specs === "object" ? meta.category_specs : {};

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    await onSaveDetails(listing.id, {
      title: editForm.title.trim(),
      media_type: editForm.media_type.trim(),
      parent_network: editForm.parent_network.trim(),
      owner_company: editForm.owner_company.trim(),
      raw_price: Number(editForm.raw_price),
      price_band: editForm.price_band.trim(),
      visibility_metric: editForm.visibility_metric.trim(),
      reach_source: editForm.reach_source.trim(),
      specs: editForm.specs.trim(),
      image_url: editForm.image_url.trim() || null,
      geography: editForm.geography
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      language: editForm.language
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      formats: editForm.formats
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      metadata: {
        description: editForm.description.trim(),
        availability: editForm.availability.trim(),
      },
    });
    setIsEditing(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B1E3B]/85 backdrop-blur-md animate-fade-in no-print">
      <div className="fixed inset-0" onClick={onClose} />

      <div className="relative w-full max-w-4xl bg-[#0F2445] rounded-2xl border border-[var(--border-default)] shadow-2xl p-6 md:p-8 space-y-6 z-10 text-left max-h-[92vh] overflow-y-auto">
        <div className="flex justify-between items-start border-b border-[var(--border-default)] pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-mono font-bold uppercase text-[#FF5A1F]">
                LISTING ID: {listing.id}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-white/10 text-white">
                {listing.state}
              </span>
              {listing.vendor_submission_id && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-blue-500/15 text-blue-300 border border-blue-500/30">
                  Vendor Submission Linked
                </span>
              )}
            </div>
            <h3 className="text-xl font-bold text-white font-display mt-1">{listing.title}</h3>
            <p className="text-xs text-slate-400">
              {listing.media_type} &bull; {listing.parent_network || listing.owner_company}
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-slate-400 mt-1">
              {listing.created_at && (
                <span>Submitted: {new Date(listing.created_at).toLocaleString("en-IN")}</span>
              )}
              {listing.resubmitted_at && (
                <span className="text-emerald-300">
                  Resubmitted: {new Date(listing.resubmitted_at).toLocaleString("en-IN")}
                </span>
              )}
              {listing.reviewed_at && (
                <span>Reviewed: {new Date(listing.reviewed_at).toLocaleString("en-IN")}</span>
              )}
              {listing.vendor_submission_id && (
                <span>App ID: {listing.vendor_submission_id}</span>
              )}
              {listing.notification_status && listing.notification_status !== "not_sent" && (
                <span
                  className={
                    listing.notification_status === "sent" ? "text-emerald-300" : "text-red-300"
                  }
                >
                  Email: {listing.notification_status}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsEditing((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-white/15 bg-[#0B1E3B] hover:bg-white/10 text-xs font-bold text-white cursor-pointer"
            >
              {isEditing ? "Cancel Edit" : "Edit Details"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <MdiIcon name="close" className="text-xl" />
            </button>
          </div>
        </div>

        {notice && (
          <div
            role="status"
            className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold ${
              notice.type === "error"
                ? "bg-red-500/15 border-red-500/30 text-red-200"
                : notice.type === "warning"
                ? "bg-amber-500/15 border-amber-500/30 text-amber-200"
                : "bg-emerald-500/15 border-emerald-500/30 text-emerald-200"
            }`}
          >
            {notice.message}
          </div>
        )}

        {isEditing ? (
          <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Title</label>
                <input
                  type="text"
                  required
                  value={editForm.title}
                  onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                  className="w-full h-9 px-3 rounded bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Media Type</label>
                <input
                  type="text"
                  required
                  value={editForm.media_type}
                  onChange={(e) => setEditForm({ ...editForm, media_type: e.target.value })}
                  className="w-full h-9 px-3 rounded bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Parent Network</label>
                <input
                  type="text"
                  required
                  value={editForm.parent_network}
                  onChange={(e) => setEditForm({ ...editForm, parent_network: e.target.value })}
                  className="w-full h-9 px-3 rounded bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Starting Price (INR)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={editForm.raw_price}
                  onChange={(e) => setEditForm({ ...editForm, raw_price: e.target.value })}
                  className="w-full h-9 px-3 rounded bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Price Band</label>
                <input
                  type="text"
                  required
                  value={editForm.price_band}
                  onChange={(e) => setEditForm({ ...editForm, price_band: e.target.value })}
                  className="w-full h-9 px-3 rounded bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Audience Reach</label>
                <input
                  type="text"
                  required
                  value={editForm.visibility_metric}
                  onChange={(e) => setEditForm({ ...editForm, visibility_metric: e.target.value })}
                  className="w-full h-9 px-3 rounded bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Locations (comma-separated)</label>
                <input
                  type="text"
                  required
                  value={editForm.geography}
                  onChange={(e) => setEditForm({ ...editForm, geography: e.target.value })}
                  className="w-full h-9 px-3 rounded bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Languages (comma-separated)</label>
                <input
                  type="text"
                  required
                  value={editForm.language}
                  onChange={(e) => setEditForm({ ...editForm, language: e.target.value })}
                  className="w-full h-9 px-3 rounded bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Formats (comma-separated)</label>
                <input
                  type="text"
                  required
                  value={editForm.formats}
                  onChange={(e) => setEditForm({ ...editForm, formats: e.target.value })}
                  className="w-full h-9 px-3 rounded bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Cover Image URL</label>
                <input
                  type="url"
                  value={editForm.image_url}
                  onChange={(e) => setEditForm({ ...editForm, image_url: e.target.value })}
                  className="w-full h-9 px-3 rounded bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Specs</label>
                <textarea
                  rows={2}
                  value={editForm.specs}
                  onChange={(e) => setEditForm({ ...editForm, specs: e.target.value })}
                  className="w-full p-2.5 rounded bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={editForm.description}
                  onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                  className="w-full p-2.5 rounded bg-[#0B1E3B] border border-white/15 text-white"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2 rounded-lg bg-[#FF5A1F] text-[#0B1E3B] font-black cursor-pointer"
              >
                {busy ? "Saving..." : "Save Listing Edits"}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-5 text-xs">
            {/* Core Facts Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3 rounded-xl bg-[#0B1E3B]/80 border border-white/10">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Locations</span>
                <p className="font-semibold text-white mt-0.5">
                  {(listing.geography || []).join(", ") || "—"}
                  {meta.location?.state ? ` (${meta.location.state})` : ""}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#0B1E3B]/80 border border-white/10">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Reach &amp; Source</span>
                <p className="font-semibold text-white mt-0.5">
                  {listing.visibility_metric} ({listing.reach_source})
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#0B1E3B]/80 border border-white/10">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Pricing</span>
                <p className="font-semibold text-[#FF5A1F] mt-0.5">
                  {listing.raw_price !== null && listing.raw_price !== undefined
                    ? `₹${Number(listing.raw_price).toLocaleString("en-IN")}`
                    : listing.price_band}
                  {listing.price_band ? ` (${listing.price_band})` : ""}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#0B1E3B]/80 border border-white/10">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Category &amp; Formats</span>
                <p className="text-slate-200 mt-0.5">
                  {listing.media_type}
                  {meta.subcategory ? ` • ${meta.subcategory}` : ""}
                </p>
                <p className="text-slate-400 text-[11px] mt-0.5">{(listing.formats || []).join(", ") || "—"}</p>
              </div>
              <div className="p-3 rounded-xl bg-[#0B1E3B]/80 border border-white/10">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Languages &amp; Audience</span>
                <p className="text-slate-200 mt-0.5">{(listing.language || []).join(", ") || "—"}</p>
                {(listing.niche_tags || []).length > 0 && (
                  <p className="text-slate-400 text-[11px] mt-0.5">{listing.niche_tags.join(", ")}</p>
                )}
              </div>
              <div className="p-3 rounded-xl bg-[#0B1E3B]/80 border border-white/10">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Contact &amp; Availability</span>
                <p className="text-slate-200 mt-0.5">
                  {meta.contact_name || listing.owner_company || "—"} &bull; {meta.availability || "Standard"}
                  {meta.availability === "Available from a Specific Date" && meta.available_from_date
                    ? ` (${meta.available_from_date})`
                    : ""}
                </p>
                {meta.contact_email && (
                  <p className="font-mono text-[11px] text-slate-400 truncate">{meta.contact_email}</p>
                )}
                {meta.contact_phone && (
                  <p className="font-mono text-[11px] text-slate-400 truncate">{meta.contact_phone}</p>
                )}
              </div>
            </div>

            {(meta.website_url ||
              meta.social_links?.instagram ||
              meta.social_links?.linkedin ||
              meta.social_links?.youtube) && (
              <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-1.5">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Web &amp; Social Links</span>
                <div className="flex flex-wrap gap-3 text-[11px]">
                  {meta.website_url && (
                    <a
                      href={meta.website_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-300 hover:underline font-medium"
                    >
                      Website: {meta.website_url}
                    </a>
                  )}
                  {meta.social_links?.instagram && (
                    <a
                      href={meta.social_links.instagram}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-300 hover:underline"
                    >
                      Instagram
                    </a>
                  )}
                  {meta.social_links?.linkedin && (
                    <a
                      href={meta.social_links.linkedin}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-300 hover:underline"
                    >
                      LinkedIn
                    </a>
                  )}
                  {meta.social_links?.youtube && (
                    <a
                      href={meta.social_links.youtube}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-300 hover:underline"
                    >
                      YouTube
                    </a>
                  )}
                </div>
              </div>
            )}

            {(meta.company_overview || meta.description) && (
              <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-2">
                {meta.description && (
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Description</span>
                    <p className="text-slate-200 leading-relaxed mt-0.5">{meta.description}</p>
                  </div>
                )}
                {meta.company_overview && (
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Company Overview</span>
                    <p className="text-slate-200 leading-relaxed mt-0.5">{meta.company_overview}</p>
                  </div>
                )}
              </div>
            )}

            {meta.audience_demographics && (
              <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-1">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Audience Demographics</span>
                <p className="text-slate-200 leading-relaxed">{meta.audience_demographics}</p>
              </div>
            )}

            {Array.isArray(meta.pricing_packages) && meta.pricing_packages.length > 0 && (
              <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-2">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">
                  Pricing Packages ({meta.pricing_packages.length})
                </span>
                <div className="space-y-2">
                  {meta.pricing_packages.map((pkg, idx) => (
                    <div
                      key={`${pkg.name || "pkg"}-${idx}`}
                      className="p-2.5 rounded-lg bg-white/5 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div>
                        <p className="font-bold text-white">
                          {pkg.name || `Package ${idx + 1}`}
                          {pkg.format ? ` • ${pkg.format}` : ""}
                        </p>
                        {(pkg.specs || pkg.unit_details || pkg.deliverables) && (
                          <p className="text-[11px] text-slate-300 mt-0.5">
                            {pkg.specs || [pkg.unit_details, pkg.deliverables].filter(Boolean).join(" — ")}
                          </p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-bold text-[#FF5A1F]">
                          ₹{Number(pkg.price || 0).toLocaleString("en-IN")}
                        </span>
                        {(pkg.unit || pkg.billing_period) && (
                          <span className="block text-[10px] text-slate-400">{pkg.unit || pkg.billing_period}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {listing.specs && (
              <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-1">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Placement Specifications</span>
                <p className="text-slate-200">{listing.specs}</p>
              </div>
            )}

            {Object.keys(catSpecs).length > 0 && (
              <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-2">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">
                  Category Specifications
                </span>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {Object.entries(catSpecs).map(([k, v]) =>
                    v ? (
                      <div key={k} className="text-[11px]">
                        <span className="text-slate-400">{k.replace(/_/g, " ")}: </span>
                        <span className="text-white font-semibold">{String(v)}</span>
                      </div>
                    ) : null
                  )}
                </div>
              </div>
            )}

            {meta.additional_info && (
              <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-1">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Additional Information</span>
                <p className="text-slate-200 leading-relaxed">{meta.additional_info}</p>
              </div>
            )}

            {packages.length > 0 && (
              <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-2">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">
                  Advertising Packages ({packages.length})
                </span>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {packages.map((pkg, idx) => (
                    <div key={idx} className="p-2.5 rounded-lg bg-[#101828] border border-white/10">
                      <p className="font-bold text-white">{pkg.name}</p>
                      <p className="text-[11px] text-slate-400">{pkg.specs}</p>
                      <p className="text-[#FF5A1F] font-mono font-bold mt-1">
                        ₹{Number(pkg.price || 0).toLocaleString("en-IN")} / {pkg.unit || "campaign"}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Uploaded Photos & Documents Previews */}
            {(listing.image_url || photos.length > 0 || docs.length > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(listing.image_url || photos.length > 0) && (
                  <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-2">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">
                      Media Photographs
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      {listing.image_url && (
                        <img
                          src={listing.image_url}
                          alt={listing.title}
                          className="w-full h-24 object-cover rounded-lg border border-white/15"
                        />
                      )}
                      {photos
                        .filter((p) => p.url && p.url !== listing.image_url)
                        .map((p, idx) => (
                          <img
                            key={idx}
                            src={p.url}
                            alt={p.name || "Photo"}
                            className="w-full h-24 object-cover rounded-lg border border-white/15"
                          />
                        ))}
                    </div>
                  </div>
                )}

                {docs.length > 0 && (
                  <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-2">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">
                      Supporting Documents
                    </span>
                    <ul className="space-y-1.5">
                      {docs.map((doc, idx) => (
                        <li key={idx}>
                          <a
                            href={doc.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs text-[#FF5A1F] hover:underline font-semibold"
                          >
                            <MdiIcon name="file-document-outline" />
                            <span>{doc.name || `Document ${idx + 1}`}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {listing.rejection_reason && (
              <div className="p-3 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300">
                <strong>Rejection reason:</strong> {listing.rejection_reason}
              </div>
            )}
            {listing.changes_requested_reason && (
              <div className="p-3 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300">
                <strong>Changes requested:</strong> {listing.changes_requested_reason}
              </div>
            )}

            {Array.isArray(listing.review_history) && listing.review_history.length > 0 && (
              <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-2">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">
                  Review &amp; Resubmission History
                </span>
                <ul className="space-y-1.5 text-[11px] text-slate-300">
                  {listing.review_history.map((entry, idx) => (
                    <li key={idx} className="flex flex-wrap justify-between gap-2 border-b border-white/5 pb-1">
                      <span>
                        <strong className="text-white">{entry.type || entry.state}</strong>
                        {entry.note ? ` — ${entry.note}` : ""}
                      </span>
                      <span className="font-mono text-slate-400">
                        {entry.at ? new Date(entry.at).toLocaleString("en-IN") : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Internal Review Notes */}
            <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-white/10 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[10px] font-bold uppercase text-slate-400">
                  Internal Review Notes (Admin Only)
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onSaveDetails(listing.id, {
                      metadata: { admin_review_notes: adminNotes.trim() },
                    })
                  }
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold cursor-pointer"
                >
                  Save Note
                </button>
              </div>
              <textarea
                rows={2}
                value={adminNotes}
                onChange={(e) => setAdminNotes(e.target.value)}
                placeholder="Internal verification notes, rate-card check details..."
                className="w-full p-2.5 rounded-lg bg-[#091529] border border-white/10 text-xs text-white"
              />
            </div>
          </div>
        )}

        {/* Moderation Actions */}
        {!isEditing && (
          <div className="pt-4 border-t border-[var(--border-default)] space-y-3">
            {actionMode ? (
              <div className="space-y-2">
                {actionMode === "changes" && (
                  <div className="flex flex-wrap gap-1.5">
                    {["Rate Card / Pricing", "Media Photos", "Audience Proof", "Placement Specs", "Contact Details"].map((fld) => {
                      const active = requestedFields.includes(fld);
                      return (
                        <button
                          key={fld}
                          type="button"
                          onClick={() =>
                            setRequestedFields((prev) =>
                              active ? prev.filter((x) => x !== fld) : [...prev, fld]
                            )
                          }
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${
                            active
                              ? "bg-amber-500/25 border-amber-400 text-amber-200"
                              : "bg-[#0B1E3B] border-white/15 text-slate-300"
                          }`}
                        >
                          {fld}
                        </button>
                      );
                    })}
                  </div>
                )}
                <input
                  type="text"
                  value={reasonText}
                  onChange={(e) => setReasonText(e.target.value)}
                  placeholder={
                    actionMode === "reject"
                      ? "Enter rejection reason..."
                      : "Explain what additional information or documents are missing..."
                  }
                  className="w-full h-9 px-3 rounded-lg bg-[#0B1E3B] border border-white/20 text-xs text-white"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActionMode(null);
                      setReasonText("");
                      setRequestedFields([]);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-white/15 text-xs text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy || !reasonText.trim()}
                    onClick={async () => {
                      if (actionMode === "reject") {
                        await onReject(listing.id, reasonText.trim());
                      } else {
                        await onRequestChanges(listing.id, reasonText.trim(), requestedFields);
                      }
                      setActionMode(null);
                      setReasonText("");
                      setRequestedFields([]);
                    }}
                    className={`px-4 py-1.5 rounded-lg text-xs font-bold text-white cursor-pointer ${
                      actionMode === "reject" ? "bg-red-600" : "bg-amber-600"
                    }`}
                  >
                    {actionMode === "reject" ? "Confirm Reject" : "Request More Info & Email Owner"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap justify-between items-center gap-3">
                <div className="flex flex-wrap gap-2">
                  {listing.state === "submitted" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onMarkUnderReview(listing.id)}
                      className="px-3.5 py-2 rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-300 hover:bg-blue-600/30 text-xs font-bold cursor-pointer"
                    >
                      Mark Under Review
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setActionMode("changes")}
                    className="px-3.5 py-2 rounded-lg border border-amber-500/40 text-amber-300 hover:bg-amber-500/10 text-xs font-bold cursor-pointer"
                  >
                    Request Changes
                  </button>
                  {listing.state !== "rejected" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setActionMode("reject")}
                      className="px-3.5 py-2 rounded-lg border border-red-500/40 text-red-400 hover:bg-red-500/10 text-xs font-bold cursor-pointer"
                    >
                      Reject
                    </button>
                  )}
                </div>

                {listing.state !== "published" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onPublish(listing.id)}
                    className="px-5 py-2.5 rounded-lg bg-[#FF5A1F] hover:bg-[#e44d17] text-[#0B1E3B] text-xs font-black cursor-pointer"
                  >
                    Approve &amp; Publish to Marketplace
                  </button>
                )}
                {onRetryNotification &&
                  meta.contact_email &&
                  ["published", "rejected", "changes_requested"].includes(listing.state) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onRetryNotification(listing.id)}
                      className="px-3.5 py-2 rounded-lg border border-white/20 text-slate-200 hover:bg-white/10 text-xs font-bold cursor-pointer"
                    >
                      Retry Notification Email
                    </button>
                  )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
