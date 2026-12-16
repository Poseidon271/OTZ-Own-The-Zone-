"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
import MdiIcon from "@/components/MdiIcon";
import { useAuth } from "@/context/AuthContext";

// Import ScrollX primitives
import { ColumnLines } from "@/components/scrollx/column-lines";
import { ShinyButton } from "@/components/scrollx/shiny-button";
import { VercelCard } from "@/components/scrollx/vercel-card";
import { AnimatedCounter } from "@/components/scrollx/statscount";
import { OtzTerminal } from "@/components/scrollx/otz-terminal";
import { cn } from "@/lib/utils";
import VendorSubmissionDetailModal from "@/components/admin/VendorSubmissionDetailModal";
import VendorListingReviewModal from "@/components/admin/VendorListingReviewModal";
import AdminContactBlock from "@/components/admin/AdminContactBlock";

const PAGE_SIZE = 10;

export default function AdminPage() {
  const router = useRouter();
  const { user, isAdmin, loading: authLoading, logout } = useAuth();

  const [activeTab, setActiveTab] = useState("vendors"); // vendors | brand_requests | listing_review | enquiries | moderation | seeder | accounts | analytics | audit
  const [actionNotice, setActionNotice] = useState(null); // { type: 'success'|'warning'|'error', message }

  // Vendor Submissions State
  const [vendorSubmissions, setVendorSubmissions] = useState([]);
  const [vendorLoading, setVendorLoading] = useState(true);
  const [vendorError, setVendorError] = useState(null);
  const [selectedVendor, setSelectedVendor] = useState(null);
  const [vendorSearch, setVendorSearch] = useState("");
  const [vendorMediaTypeFilter, setVendorMediaTypeFilter] = useState("all");
  const [vendorStatusFilter, setVendorStatusFilter] = useState("all");
  const [vendorSortBy, setVendorSortBy] = useState("newest");
  const [vendorPage, setVendorPage] = useState(1);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  // Brand Requests State (brand_requests)
  const [brandRequests, setBrandRequests] = useState([]);
  const [brandLoading, setBrandLoading] = useState(true);
  const [brandError, setBrandError] = useState(null);
  const [selectedBrandRequest, setSelectedBrandRequest] = useState(null);
  const [brandSearch, setBrandSearch] = useState("");
  const [brandChannelFilter, setBrandChannelFilter] = useState("all");
  const [brandStatusFilter, setBrandStatusFilter] = useState("all");
  const [brandSortBy, setBrandSortBy] = useState("newest");
  const [brandPage, setBrandPage] = useState(1);
  const [updatingBrandStatus, setUpdatingBrandStatus] = useState(false);
  const [brandAdminNoteInput, setBrandAdminNoteInput] = useState("");

  // Vendor Listings Review Queue State
  const [reviewSearch, setReviewSearch] = useState("");
  const [reviewStateFilter, setReviewStateFilter] = useState("pending"); // pending | all | submitted | under_review | changes_requested | published | rejected
  const [reviewPage, setReviewPage] = useState(1);
  const [selectedReviewListing, setSelectedReviewListing] = useState(null);
  const [reviewBusy, setReviewBusy] = useState(false);

  // Database State Lists
  const [enquiries, setEnquiries] = useState([]);
  const [listings, setListings] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [accountsAvailable, setAccountsAvailable] = useState(true);
  const [accountsError, setAccountsError] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditLogsAvailable, setAuditLogsAvailable] = useState(true);
  const [auditLogsError, setAuditLogsError] = useState(null);
  const [adminRegistryLoading, setAdminRegistryLoading] = useState(true);
  const [suspendingAccountId, setSuspendingAccountId] = useState(null);
  const [suspensionActionError, setSuspensionActionError] = useState(null);

  // Pipeline modal update states
  const [selectedEnquiry, setSelectedEnquiry] = useState(null);
  const [pipelineForm, setPipelineForm] = useState({ stage: "", assignee: "", noteText: "" });
  const [pipelineSuccess, setPipelineSuccess] = useState(false);

  // Moderation reason state
  const [rejectionReason, setRejectionReason] = useState("");
  const [rejectingListingId, setRejectingListingId] = useState(null);

  // CSV Seeder state
  const [csvData, setCsvData] = useState("");
  const [importResult, setImportResult] = useState(null);
  const [importLoading, setImportLoading] = useState(false);

  const [refreshKey, setRefreshKey] = useState(0);

  const vendorFetchingRef = useRef(false);
  const brandFetchingRef = useRef(false);
  const syncInFlightRef = useRef(false);

  // Auth Header helper for same-origin API calls (uses httpOnly cookie authentication)
  const getAuthHeaders = () => ({ "Content-Type": "application/json" });

  // Fetch Vendor Submissions strictly via authenticated server API
  const fetchVendorSubmissions = useCallback(async ({ silent = false } = {}) => {
    if (vendorFetchingRef.current) return;
    vendorFetchingRef.current = true;
    if (!silent) {
      setVendorLoading(true);
      setVendorError(null);
    }
    try {
      const res = await fetch("/api/vendor-submissions", {
        headers: getAuthHeaders(),
        credentials: "include",
        cache: "no-store",
      });
      let data = {};
      try {
        data = await res.json();
      } catch (_) {
        data = {};
      }
      if (res.ok && data.success) {
        const fetched = Array.isArray(data.submissions) ? data.submissions : [];
        const sorted = [...fetched].sort(
          (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
        );
        setVendorSubmissions(sorted);
        setVendorError(null);
        setSelectedVendor((prev) =>
          prev ? sorted.find((item) => item.id === prev.id) || prev : null
        );
      } else if (!silent) {
        setVendorError(data.error || "Unable to load submissions. Please try again.");
      }
    } catch (err) {
      if (!silent) {
        setVendorError("Unable to load submissions. Please try again.");
      }
    } finally {
      vendorFetchingRef.current = false;
      if (!silent) {
        setVendorLoading(false);
      }
    }
  }, []);

  // Fetch Brand Requests strictly via authenticated server API
  const fetchBrandRequests = useCallback(async ({ silent = false } = {}) => {
    if (brandFetchingRef.current) return;
    brandFetchingRef.current = true;
    if (!silent) {
      setBrandLoading(true);
      setBrandError(null);
    }
    try {
      const res = await fetch("/api/brand-requests", {
        headers: getAuthHeaders(),
        credentials: "include",
        cache: "no-store",
      });
      let data = {};
      try {
        data = await res.json();
      } catch (_) {
        data = {};
      }
      if (res.ok && data.success) {
        const fetched = Array.isArray(data.brand_requests)
          ? data.brand_requests
          : Array.isArray(data.requests)
          ? data.requests
          : [];
        const sorted = [...fetched].sort(
          (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
        );
        setBrandRequests(sorted);
        setBrandError(null);
        setSelectedBrandRequest((prev) =>
          prev ? sorted.find((item) => item.id === prev.id) || prev : null
        );
      } else if (!silent) {
        setBrandError(data.error || "Unable to load brand requests. Please try again.");
      }
    } catch (err) {
      if (!silent) {
        setBrandError("Unable to load brand requests. Please try again.");
      }
    } finally {
      brandFetchingRef.current = false;
      if (!silent) {
        setBrandLoading(false);
      }
    }
  }, []);

  // Protect Admin Route: Only redirect if authentication check is COMPLETE and user is not admin
  useEffect(() => {
    if (!authLoading) {
      if (!user || !isAdmin) {
        router.replace("/");
      }
    }
  }, [authLoading, user, isAdmin, router]);

  // Load Dashboard Data once user is authorized
  useEffect(() => {
    if (authLoading || !user || !isAdmin) return;

    let active = true;
    const fetchAdminData = async () => {
      try {
        fetchVendorSubmissions();
        fetchBrandRequests();

        // Fetch enquiries
        const enqRes = await fetch("/api/enquiry", { headers: getAuthHeaders(), credentials: "include" });
        const enqData = await enqRes.json();
        if (active && enqData.enquiries) setEnquiries(enqData.enquiries);

        // Fetch all listings for moderation
        const listRes = await fetch("/api/listings?scope=admin", { headers: getAuthHeaders(), credentials: "include" });
        const listData = await listRes.json();
        if (active && listRes.ok && listData.listings) setListings(listData.listings);

        // Fetch real accounts and audit logs from admin API
        if (active) setAdminRegistryLoading(true);
        try {
          const adminRes = await fetch("/api/admin", { headers: getAuthHeaders(), credentials: "include" });
          let adminData = null;
          let jsonParseFailed = false;
          try {
            adminData = await adminRes.json();
          } catch (_) {
            jsonParseFailed = true;
          }

          if (active) {
            if (jsonParseFailed || !adminRes.ok || !adminData || typeof adminData !== "object") {
              const errMsg =
                (!jsonParseFailed && adminData?.error) ||
                "Unable to load admin registry and audit logs.";
              setAccounts([]);
              setAuditLogs([]);
              setAccountsAvailable(false);
              setAuditLogsAvailable(false);
              setAccountsError(errMsg);
              setAuditLogsError(errMsg);
            } else {
              setAccounts(Array.isArray(adminData.accounts) ? adminData.accounts : []);
              setAuditLogs(Array.isArray(adminData.auditLogs) ? adminData.auditLogs : []);
              setAccountsAvailable(adminData.accountsAvailable !== false);
              setAuditLogsAvailable(adminData.auditLogsAvailable !== false);
              setAccountsError(adminData.accountsError || null);
              setAuditLogsError(adminData.auditLogsError || null);
            }
          }
        } catch (adminErr) {
          console.error("Failed to fetch /api/admin registry:", adminErr);
          if (active) {
            const errMsg = "Network error while loading admin registry and audit logs.";
            setAccounts([]);
            setAuditLogs([]);
            setAccountsAvailable(false);
            setAuditLogsAvailable(false);
            setAccountsError(errMsg);
            setAuditLogsError(errMsg);
          }
        } finally {
          if (active) setAdminRegistryLoading(false);
        }
      } catch (e) {
        console.error("Failed to load admin dashboard coordinates", e);
      }
    };

    fetchAdminData();
    return () => { active = false; };
  }, [authLoading, user, isAdmin, refreshKey, fetchVendorSubmissions, fetchBrandRequests]);

  // Automatic 5-second polling + tab visibility + section navigation synchronization
  useEffect(() => {
    if (authLoading || !user || !isAdmin) return;

    let active = true;
    const syncSubmissionsAndListings = async () => {
      if (!active || syncInFlightRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      syncInFlightRef.current = true;
      try {
        await Promise.all([
          fetchVendorSubmissions({ silent: true }),
          fetchBrandRequests({ silent: true }),
          fetch("/api/listings?scope=admin", {
            headers: getAuthHeaders(),
            credentials: "include",
            cache: "no-store",
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (active && d?.listings) {
                setListings(d.listings);
              }
            })
            .catch(() => {}),
        ]);
      } finally {
        syncInFlightRef.current = false;
      }
    };

    // Refresh silently when navigating to a section
    syncSubmissionsAndListings();

    const intervalId = setInterval(syncSubmissionsAndListings, 5000);
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        syncSubmissionsAndListings();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);

    return () => {
      active = false;
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
    };
  }, [authLoading, user, isAdmin, activeTab, fetchVendorSubmissions, fetchBrandRequests]);

  // Update Vendor Submission Status / Notes / Decision Actions
  const handleUpdateVendorStatus = async (id, newStatus, notes) => {
    setUpdatingStatus(true);
    setActionNotice(null);
    try {
      const payload = { id };
      if (newStatus) payload.status = newStatus;
      if (notes !== undefined) payload.notes = notes;
      const res = await fetch("/api/vendor-submissions", {
        method: "PUT",
        headers: getAuthHeaders(),
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        const nextRow = data.submission || { id, status: newStatus, notes };
        setVendorSubmissions((prev) =>
          prev.map((item) => (item.id === id ? { ...item, ...nextRow } : item))
        );
        if (selectedVendor && selectedVendor.id === id) {
          setSelectedVendor((prev) => ({ ...prev, ...nextRow }));
        }
        setActionNotice({ type: "success", message: "Vendor submission updated." });
        setRefreshKey((k) => k + 1);
      } else {
        setActionNotice({ type: "error", message: data.error || "Failed to update vendor submission." });
      }
    } catch (err) {
      setActionNotice({ type: "error", message: "Network error updating vendor submission." });
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleAcceptVendor = async (id, notes, resend = false) => {
    setUpdatingStatus(true);
    setActionNotice(null);
    try {
      const res = await fetch("/api/vendor-submissions", {
        method: "PUT",
        headers: getAuthHeaders(),
        credentials: "include",
        body: JSON.stringify({
          id,
          action: resend ? "resend-onboarding" : "accept",
          notes,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (data.submission) {
          setVendorSubmissions((prev) =>
            prev.map((item) => (item.id === id ? { ...item, ...data.submission } : item))
          );
          setSelectedVendor((prev) =>
            prev && prev.id === id ? { ...prev, ...data.submission } : prev
          );
        }
        const emailSent = Boolean(data.emailResult?.sent);
        setActionNotice({
          type: emailSent ? "success" : "warning",
          message: data.message || (emailSent ? "Onboarding invite sent." : "Accepted; email delivery failed."),
        });
        setRefreshKey((k) => k + 1);
      } else {
        setActionNotice({
          type: "error",
          message: data.error || "Unable to accept vendor submission.",
        });
      }
    } catch (_) {
      setActionNotice({ type: "error", message: "Network error accepting vendor submission." });
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleDeclineVendor = async (id, reason) => {
    setUpdatingStatus(true);
    setActionNotice(null);
    try {
      const res = await fetch("/api/vendor-submissions", {
        method: "PUT",
        headers: getAuthHeaders(),
        credentials: "include",
        body: JSON.stringify({ id, action: "decline", reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (data.submission) {
          setVendorSubmissions((prev) =>
            prev.map((item) => (item.id === id ? { ...item, ...data.submission } : item))
          );
          setSelectedVendor((prev) =>
            prev && prev.id === id ? { ...prev, ...data.submission } : prev
          );
        }
        setActionNotice({
          type: "success",
          message: data.message || "Vendor submission declined.",
        });
        setRefreshKey((k) => k + 1);
      } else {
        setActionNotice({
          type: "error",
          message: data.error || "Unable to decline vendor submission.",
        });
      }
    } catch (_) {
      setActionNotice({ type: "error", message: "Network error declining vendor submission." });
    } finally {
      setUpdatingStatus(false);
    }
  };

  // Delete Vendor Submission
  const handleDeleteVendor = async (id) => {
    if (!confirm("Are you sure you want to remove this vendor submission?")) return;
    try {
      const res = await fetch(`/api/vendor-submissions?id=${id}`, {
        method: "DELETE",
        headers: getAuthHeaders(),
        credentials: "include",
      });
      if (res.ok) {
        setVendorSubmissions(prev => prev.filter(item => item.id !== id));
        if (selectedVendor && selectedVendor.id === id) {
          setSelectedVendor(null);
        }
      }
    } catch (err) {
      console.error("Delete error:", err);
    }
  };

  // Update Brand Request Status / Admin Notes
  const handleUpdateBrandStatus = async (id, newStatus, adminNotes) => {
    setUpdatingBrandStatus(true);
    try {
      const body = { id };
      if (newStatus) body.status = newStatus;
      if (adminNotes !== undefined) body.admin_notes = adminNotes;

      const res = await fetch("/api/brand-requests", {
        method: "PUT",
        headers: getAuthHeaders(),
        credentials: "include",
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setBrandRequests(prev =>
          prev.map(item =>
            item.id === id
              ? {
                  ...item,
                  ...(newStatus ? { status: newStatus } : {}),
                  ...(adminNotes !== undefined ? { admin_notes: adminNotes } : {})
                }
              : item
          )
        );
        if (selectedBrandRequest && selectedBrandRequest.id === id) {
          setSelectedBrandRequest(prev => ({
            ...prev,
            ...(newStatus ? { status: newStatus } : {}),
            ...(adminNotes !== undefined ? { admin_notes: adminNotes } : {})
          }));
        }
        setActionNotice({ type: "success", message: "Brand request updated." });
        setRefreshKey(k => k + 1);
      } else {
        setActionNotice({ type: "error", message: data.error || "Failed to update brand request." });
      }
    } catch (err) {
      console.error("Brand status update error:", err);
      setActionNotice({ type: "error", message: "Network error updating brand request." });
    } finally {
      setUpdatingBrandStatus(false);
    }
  };

  // Delete Brand Request
  const handleDeleteBrandRequest = async (id) => {
    if (!confirm("Are you sure you want to remove this brand request?")) return;
    try {
      const res = await fetch(`/api/brand-requests?id=${id}`, {
        method: "DELETE",
        headers: getAuthHeaders(),
        credentials: "include",
      });
      if (res.ok) {
        setBrandRequests(prev => prev.filter(item => item.id !== id));
        if (selectedBrandRequest && selectedBrandRequest.id === id) {
          setSelectedBrandRequest(null);
        }
      }
    } catch (err) {
      console.error("Brand request delete error:", err);
    }
  };

  // Update pipeline stage handler
  const handleUpdatePipeline = async (e) => {
    e.preventDefault();
    setPipelineSuccess(false);

    try {
      const res = await fetch("/api/enquiry", {
        method: "PUT",
        headers: getAuthHeaders(),
        credentials: "include",
        body: JSON.stringify({
          id: selectedEnquiry.id,
          stage: pipelineForm.stage,
          assignee: pipelineForm.assignee,
          noteText: pipelineForm.noteText
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setPipelineSuccess(true);
        setPipelineForm({ ...pipelineForm, noteText: "" });
        setRefreshKey(k => k + 1);
        setSelectedEnquiry(data.enquiry);
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Publish listing moderator action
  const handlePublishListing = async (listingId) => {
    setReviewBusy(true);
    setActionNotice(null);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: getAuthHeaders(),
        credentials: "include",
        body: JSON.stringify({ action: "publish-listing", id: listingId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (data.listing && selectedReviewListing?.id === listingId) {
          setSelectedReviewListing(data.listing);
        }
        setActionNotice({
          type: "success",
          message: data.message || "Listing approved and published live to Marketplace.",
        });
        setRefreshKey((k) => k + 1);
      } else {
        setActionNotice({ type: "error", message: data.error || "Failed to publish listing." });
      }
    } catch (err) {
      setActionNotice({ type: "error", message: "Network error publishing listing." });
    } finally {
      setReviewBusy(false);
    }
  };

  // Mark Under Review / Request Changes / Update Details
  const handleMarkUnderReview = async (listingId) => {
    setReviewBusy(true);
    setActionNotice(null);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: getAuthHeaders(),
        credentials: "include",
        body: JSON.stringify({ action: "review-listing", id: listingId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (data.listing && selectedReviewListing?.id === listingId) {
          setSelectedReviewListing(data.listing);
        }
        setActionNotice({ type: "success", message: "Listing marked Under Review." });
        setRefreshKey((k) => k + 1);
      } else {
        setActionNotice({ type: "error", message: data.error || "Unable to update listing status." });
      }
    } finally {
      setReviewBusy(false);
    }
  };

  const handleRequestListingChanges = async (listingId, reason, requestedFields = []) => {
    setReviewBusy(true);
    setActionNotice(null);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: getAuthHeaders(),
        credentials: "include",
        body: JSON.stringify({
          action: "request-changes-listing",
          id: listingId,
          reason,
          requestedFields,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (data.listing && selectedReviewListing?.id === listingId) {
          setSelectedReviewListing(data.listing);
        }
        setActionNotice({ type: "warning", message: "Changes requested on vendor listing." });
        setRefreshKey((k) => k + 1);
      } else {
        setActionNotice({ type: "error", message: data.error || "Unable to request changes." });
      }
    } finally {
      setReviewBusy(false);
    }
  };

  const handleSaveListingDetails = async (listingId, updates) => {
    setReviewBusy(true);
    setActionNotice(null);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: getAuthHeaders(),
        credentials: "include",
        body: JSON.stringify({ action: "update-listing-details", id: listingId, updates }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (data.listing && selectedReviewListing?.id === listingId) {
          setSelectedReviewListing(data.listing);
        }
        setActionNotice({ type: "success", message: "Listing details updated." });
        setRefreshKey((k) => k + 1);
      } else {
        setActionNotice({ type: "error", message: data.error || "Unable to update listing details." });
      }
    } finally {
      setReviewBusy(false);
    }
  };

  const handleRejectListingWithReason = async (listingId, reason) => {
    setReviewBusy(true);
    setActionNotice(null);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: getAuthHeaders(),
        credentials: "include",
        body: JSON.stringify({ action: "reject-listing", id: listingId, reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        if (data.listing && selectedReviewListing?.id === listingId) {
          setSelectedReviewListing(data.listing);
        }
        setActionNotice({ type: "success", message: "Listing marked as rejected." });
        setRefreshKey((k) => k + 1);
      } else {
        setActionNotice({ type: "error", message: data.error || "Unable to reject listing." });
      }
    } finally {
      setReviewBusy(false);
    }
  };

  // Reject listing moderator action
  const handleRejectListing = async (e) => {
    e.preventDefault();
    if (!rejectionReason.trim()) return;

    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: getAuthHeaders(),
        credentials: "include",
        body: JSON.stringify({
          action: "reject-listing",
          id: rejectingListingId,
          reason: rejectionReason
        })
      });
      if (res.ok) {
        setRejectingListingId(null);
        setRejectionReason("");
        setRefreshKey(k => k + 1);
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Toggle account suspension action
  const handleToggleSuspension = async (accountId) => {
    setSuspensionActionError(null);
    setSuspendingAccountId(accountId);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: getAuthHeaders(),
        credentials: "include",
        body: JSON.stringify({ action: "toggle-suspension", accountId })
      });
      let data = {};
      try {
        data = await res.json();
      } catch (_) {
        data = {};
      }
      if (!res.ok) {
        setSuspensionActionError(data?.error || "Failed to update account suspension state.");
        return;
      }
      setRefreshKey(k => k + 1);
    } catch (err) {
      console.error(err);
      setSuspensionActionError("Network or server error while updating account suspension state.");
    } finally {
      setSuspendingAccountId(null);
    }
  };

  // CSV Bulk seeder handler
  const handleCsvImport = async (e) => {
    e.preventDefault();
    if (!csvData.trim()) return;

    setImportLoading(true);
    setImportResult(null);

    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: getAuthHeaders(),
        credentials: "include",
        body: JSON.stringify({ action: "import-csv", csvText: csvData })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setImportResult(data);
        setCsvData("");
        setRefreshKey(k => k + 1);
      } else {
        setImportResult({
          error: data.error || "Import parse failed.",
          errorRows: Array.isArray(data.errorRows) ? data.errorRows : [],
        });
      }
    } catch (err) {
      setImportResult({ error: "Server connection failed." });
    } finally {
      setImportLoading(false);
    }
  };

  // Filtered, sorted & paginated vendor submissions
  const filteredVendors = vendorSubmissions
    .filter((item) => {
      const matchesSearch =
        !vendorSearch.trim() ||
        (item.name && item.name.toLowerCase().includes(vendorSearch.toLowerCase())) ||
        (item.business_name && item.business_name.toLowerCase().includes(vendorSearch.toLowerCase())) ||
        (item.phone && item.phone.includes(vendorSearch)) ||
        (item.email && item.email.toLowerCase().includes(vendorSearch.toLowerCase())) ||
        (item.location && item.location.toLowerCase().includes(vendorSearch.toLowerCase()));

      const matchesMediaType =
        vendorMediaTypeFilter === "all" ||
        (item.media_type && item.media_type.toLowerCase() === vendorMediaTypeFilter.toLowerCase()) ||
        (item.media_category && item.media_category.toLowerCase() === vendorMediaTypeFilter.toLowerCase());

      const matchesStatus =
        vendorStatusFilter === "all" ||
        (item.status && item.status.toLowerCase() === vendorStatusFilter.toLowerCase());

      return matchesSearch && matchesMediaType && matchesStatus;
    })
    .sort((a, b) => {
      if (vendorSortBy === "oldest") {
        return new Date(a.created_at || 0) - new Date(b.created_at || 0);
      }
      if (vendorSortBy === "name") {
        return String(a.business_name || a.name || "").localeCompare(String(b.business_name || b.name || ""));
      }
      if (vendorSortBy === "status") {
        return String(a.status || "").localeCompare(String(b.status || ""));
      }
      return new Date(b.created_at || 0) - new Date(a.created_at || 0);
    });

  const vendorTotalPages = Math.max(1, Math.ceil(filteredVendors.length / PAGE_SIZE));
  const safeVendorPage = Math.min(vendorPage, vendorTotalPages);
  const paginatedVendors = filteredVendors.slice(
    (safeVendorPage - 1) * PAGE_SIZE,
    safeVendorPage * PAGE_SIZE
  );

  // Filtered, sorted & paginated brand requests
  const filteredBrandRequests = brandRequests
    .filter((item) => {
      const matchesSearch =
        !brandSearch.trim() ||
        (item.name && item.name.toLowerCase().includes(brandSearch.toLowerCase())) ||
        (item.company_name && item.company_name.toLowerCase().includes(brandSearch.toLowerCase())) ||
        (item.phone && item.phone.includes(brandSearch)) ||
        (item.email && item.email.toLowerCase().includes(brandSearch.toLowerCase())) ||
        (item.media_channel && item.media_channel.toLowerCase().includes(brandSearch.toLowerCase()));

      const matchesChannel =
        brandChannelFilter === "all" ||
        (item.media_channel && item.media_channel.toLowerCase() === brandChannelFilter.toLowerCase());

      const matchesStatus =
        brandStatusFilter === "all" ||
        (item.status && item.status.toLowerCase() === brandStatusFilter.toLowerCase());

      return matchesSearch && matchesChannel && matchesStatus;
    })
    .sort((a, b) => {
      if (brandSortBy === "oldest") {
        return new Date(a.created_at || 0) - new Date(b.created_at || 0);
      }
      if (brandSortBy === "company") {
        return String(a.company_name || a.name || "").localeCompare(String(b.company_name || b.name || ""));
      }
      if (brandSortBy === "status") {
        return String(a.status || "").localeCompare(String(b.status || ""));
      }
      return new Date(b.created_at || 0) - new Date(a.created_at || 0);
    });

  const brandTotalPages = Math.max(1, Math.ceil(filteredBrandRequests.length / PAGE_SIZE));
  const safeBrandPage = Math.min(brandPage, brandTotalPages);
  const paginatedBrandRequests = filteredBrandRequests.slice(
    (safeBrandPage - 1) * PAGE_SIZE,
    safeBrandPage * PAGE_SIZE
  );

  // Vendor & Media Owner Listing Review Queue
  const pendingReviewListings = listings.filter((l) =>
    ["submitted", "under_review", "changes_requested", "resubmitted"].includes(
      String(l.state || "").toLowerCase()
    )
  );
  const filteredReviewListings = listings
    .filter((l) => {
      const state = String(l.state || "").toLowerCase();
      if (reviewStateFilter === "pending") {
        return ["submitted", "under_review", "changes_requested", "resubmitted"].includes(state);
      }
      if (reviewStateFilter === "new_submissions") {
        return ["submitted", "under_review"].includes(state);
      }
      if (reviewStateFilter !== "all" && state !== reviewStateFilter) {
        return false;
      }
      if (!reviewSearch.trim()) return true;
      const q = reviewSearch.toLowerCase();
      return (
        String(l.title || "").toLowerCase().includes(q) ||
        String(l.owner_company || "").toLowerCase().includes(q) ||
        String(l.media_type || "").toLowerCase().includes(q) ||
        String(l.id || "").toLowerCase().includes(q)
      );
    })
    .sort((a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0));

  const reviewTotalPages = Math.max(1, Math.ceil(filteredReviewListings.length / PAGE_SIZE));
  const safeReviewPage = Math.min(reviewPage, reviewTotalPages);
  const paginatedReviewListings = filteredReviewListings.slice(
    (safeReviewPage - 1) * PAGE_SIZE,
    safeReviewPage * PAGE_SIZE
  );

  if (authLoading) {
    return (
      <div className="theme-dark min-h-screen bg-[#0B1E3B] flex items-center justify-center">
        <div className="text-white text-sm animate-pulse flex items-center gap-2">
          <MdiIcon name="loading" className="animate-spin text-xl text-[var(--action-primary)]" />
          <span>Initializing Administrative Console...</span>
        </div>
      </div>
    );
  }

  if (!user || !isAdmin) {
    return null;
  }

  // Helper for status badge style
  const getVendorStatusBadge = (status) => {
    const s = (status || "new").toLowerCase();
    if (["approved", "accepted", "confirmed", "contacted"].includes(s)) {
      return "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30";
    }
    if (["onboarding sent", "proposal shared"].includes(s)) {
      return "bg-indigo-500/15 text-indigo-300 border border-indigo-500/30";
    }
    if (["listing submitted", "in review", "pending"].includes(s)) {
      return "bg-amber-500/10 text-amber-400 border border-amber-500/30";
    }
    if (["declined", "rejected", "archived"].includes(s)) {
      return "bg-red-500/10 text-red-300 border border-red-500/30";
    }
    return "bg-blue-500/10 text-blue-400 border border-blue-500/30";
  };

  // Get stage colors helper
  const getStageColorClass = (stage) => {
    const s = stage?.toLowerCase() || "";
    if (s.includes("confirm") || s.includes("live") || s.includes("complete")) {
      return "bg-emerald-500/10 text-emerald-450 border-emerald-900/30";
    }
    if (s.includes("quote") || s.includes("review")) {
      return "bg-amber-500/10 text-amber-400 border-amber-900/30";
    }
    return "bg-slate-500/10 text-slate-400 border-slate-900/30";
  };

  // Dynamic stats
  const statsList = [
    { label: "Brand Requests", value: brandRequests.length, suffix: "" },
    { label: "Vendor Leads", value: vendorSubmissions.length, suffix: "" },
    { label: "Enquiries Submitted", value: enquiries.length, suffix: "" },
    { label: "Quotes Shared", value: enquiries.filter(e => e.stage === "Quote shared").length, suffix: "" }
  ];

  const adminTerminalCommands = [
    { text: "> initializing admin audit trail listener...", color: "text-[var(--text-secondary)]" },
    { text: `✓ session.verify(): ${user?.name || "adminotz@gmail.com"} session authorized (role: ${user?.role || "admin"})`, color: "text-emerald-500" },
    { text: `✓ database.brand_requests: ${brandRequests.length} brand media inquiries online`, color: "text-[#FF5A1F]" },
    { text: `✓ database.vendor_submissions: ${vendorSubmissions.length} active leads loaded`, color: "text-[#FF5A1F]" },
    { text: `✓ database.listings: ${listings.length} inventory items online`, color: "text-emerald-500" },
    { text: "✓ admin.security: RLS enforcement verified", color: "text-[var(--text-secondary)]" }
  ];

  return (
    <div className="theme-dark min-h-screen bg-[#0B1E3B] text-[var(--text-primary)] pb-16 relative overflow-hidden font-sans">
      {/* Background ScrollX Grid Lines */}
      <ColumnLines
        columnWidth={80}
        columnCount={16}
        radialFadeStart={35}
        radialFadeEnd={80}
        noiseOpacity={0.03}
        className="absolute inset-0 z-0 pointer-events-none"
      />

      <Navbar onLogoClick={() => router.push("/")} />

      <main className="max-w-7xl mx-auto px-6 pt-24 space-y-8 relative z-10 text-left">
        
        {/* Console Header */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-[var(--border-default)] pb-6 w-full">
          <div>
            <div className="flex items-center gap-2 text-[10px] text-[var(--text-secondary)] font-bold uppercase tracking-wider">
              <span className="h-2 w-2 bg-[var(--action-primary)] rounded-full animate-pulse" />
              <span>OTZ ADMIN &bull; Administrator: {user?.email || "adminotz@gmail.com"}</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-black text-white font-display mt-1">OTZ Admin</h1>
          </div>

          <div className="flex items-center gap-3">
            {/* Logout button */}
            <button
              onClick={() => logout()}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-red-500/30 text-red-400 hover:bg-red-500/10 text-xs font-bold transition-colors cursor-pointer"
            >
              <MdiIcon name="logout" className="text-sm" />
              <span>Log Out</span>
            </button>
          </div>
        </div>

        {/* Executive Submissions Overview Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => setActiveTab("brand_requests")}
            className="text-left p-4 rounded-xl bg-[var(--surface-raised)]/50 border border-[var(--border-default)] hover:border-[#FF5A1F]/60 transition-colors cursor-pointer"
          >
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Brand Requests
            </span>
            <p className="text-2xl font-black text-white mt-1">{brandRequests.length}</p>
            <span className="text-[11px] text-[#FF5A1F] font-semibold">
              {brandRequests.filter((r) => String(r.status || "").toLowerCase() === "new").length} awaiting triage
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("vendors")}
            className="text-left p-4 rounded-xl bg-[var(--surface-raised)]/50 border border-[var(--border-default)] hover:border-[#FF5A1F]/60 transition-colors cursor-pointer"
          >
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Vendor Applications
            </span>
            <p className="text-2xl font-black text-white mt-1">{vendorSubmissions.length}</p>
            <span className="text-[11px] text-amber-300 font-semibold">
              {vendorSubmissions.filter((v) => String(v.status || "").toLowerCase() === "new").length} pending review
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("listing_review")}
            className="text-left p-4 rounded-xl bg-[var(--surface-raised)]/50 border border-[var(--border-default)] hover:border-[#FF5A1F]/60 transition-colors cursor-pointer"
          >
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Listing Review Queue
            </span>
            <p className="text-2xl font-black text-white mt-1">{pendingReviewListings.length}</p>
            <span className="text-[11px] text-emerald-300 font-semibold">
              {listings.filter((l) => l.state === "published").length} published live
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("enquiries")}
            className="text-left p-4 rounded-xl bg-[var(--surface-raised)]/50 border border-[var(--border-default)] hover:border-[#FF5A1F]/60 transition-colors cursor-pointer"
          >
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Campaign Enquiries
            </span>
            <p className="text-2xl font-black text-white mt-1">{enquiries.length}</p>
            <span className="text-[11px] text-slate-400 font-semibold">Pipeline & quotes</span>
          </button>
        </div>

        {actionNotice && (
          <div
            role="status"
            className={`px-4 py-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
              actionNotice.type === "error"
                ? "bg-red-500/10 border-red-500/30 text-red-200"
                : actionNotice.type === "warning"
                ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
                : "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
            }`}
          >
            <span>{actionNotice.message}</span>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              className="text-xs underline hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Navigation Tab selectors */}
        <div className="flex flex-wrap gap-1 p-1 bg-[var(--surface-raised)]/80 rounded-xl border border-[var(--border-default)] w-fit">
          {[
            { id: "vendors", label: "Vendor Submissions", count: vendorSubmissions.length },
            { id: "brand_requests", label: "Brand Requests", count: brandRequests.length },
            { id: "listing_review", label: "Vendor Listing Review", count: pendingReviewListings.length },
            { id: "enquiries", label: "Campaign Pipeline", count: enquiries.length },
            { id: "moderation", label: "Supply Moderation", count: listings.length },
            { id: "seeder", label: "CSV Seeder" },
            { id: "accounts", label: "Accounts" },
            { id: "analytics", label: "Analytics" },
            { id: "audit", label: "Audit Logs" }
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center gap-2 ${
                activeTab === tab.id
                  ? "bg-[var(--action-primary)] text-[#0B1E3B] shadow-md"
                  : "text-[var(--text-secondary)] hover:text-white"
              }`}
            >
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span className={`px-1.5 py-0.2 rounded text-[10px] font-black ${
                  activeTab === tab.id ? "bg-[#0B1E3B]/20 text-[#0B1E3B]" : "bg-white/10 text-white"
                }`}>
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* ========================================================================= */}
        {/* 0. BRAND REQUESTS TAB (brand_requests) */}
        {/* ========================================================================= */}
        {activeTab === "brand_requests" && (
          <div className="space-y-6 w-full">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
              <div>
                <h2 className="text-xl font-bold text-white font-display flex items-center gap-2">
                  <MdiIcon name="bullhorn-outline" className="text-[var(--action-primary)]" />
                  <span>BRAND MEDIA PROPOSAL REQUESTS</span>
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Inquiries submitted by brands across all demand media channels (<code className="text-[#FF5A1F] font-mono">brand_requests</code>).
                </p>
              </div>

              <ShinyButton
                onClick={fetchBrandRequests}
                className="px-4 py-1.5 text-xs font-bold"
              >
                <MdiIcon name="refresh" className="mr-1.5" />
                Refresh
              </ShinyButton>
            </div>

            {/* Filter and Search Bar */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 p-3 bg-[var(--surface-raised)]/60 rounded-xl border border-[var(--border-default)]">
              {/* Search Bar */}
              <div className="md:col-span-5 relative">
                <MdiIcon name="magnify" className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-base" />
                <input
                  type="text"
                  value={brandSearch}
                  onChange={(e) => {
                    setBrandSearch(e.target.value);
                    setBrandPage(1);
                  }}
                  placeholder="Search by name, company, phone, email, channel..."
                  className="w-full h-9 pl-9 pr-3 rounded-lg border border-[var(--border-default)] bg-[#0B1E3B]/80 text-white placeholder-slate-500 text-xs font-semibold focus:outline-none focus:border-[var(--action-primary)]"
                />
              </div>

              {/* Media Channel Filter */}
              <div className="md:col-span-3">
                <select
                  value={brandChannelFilter}
                  onChange={(e) => {
                    setBrandChannelFilter(e.target.value);
                    setBrandPage(1);
                  }}
                  className="w-full h-9 px-3 rounded-lg border border-[var(--border-default)] bg-[#0B1E3B]/80 text-white text-xs font-semibold focus:outline-none focus:border-[var(--action-primary)] cursor-pointer"
                >
                  <option value="all">All Media Channels</option>
                  <option value="OOH / Billboards">OOH / Billboards</option>
                  <option value="Print Media">Print Media</option>
                  <option value="BTL">BTL</option>
                  <option value="Radio & FM">Radio & FM</option>
                  <option value="Television & OTT">Television & OTT</option>
                  <option value="Transit & Aviation">Transit & Aviation</option>
                  <option value="Digital & CTV">Digital & CTV</option>
                  <option value="Influencers">Influencers</option>
                  <option value="Events & Sponsorships">Events & Sponsorships</option>
                  <option value="Cinema Screens">Cinema Screens</option>
                </select>
              </div>

              {/* Status Filter */}
              <div className="md:col-span-2">
                <select
                  value={brandStatusFilter}
                  onChange={(e) => {
                    setBrandStatusFilter(e.target.value);
                    setBrandPage(1);
                  }}
                  className="w-full h-9 px-3 rounded-lg border border-[var(--border-default)] bg-[#0B1E3B]/80 text-white text-xs font-semibold focus:outline-none focus:border-[var(--action-primary)] cursor-pointer"
                >
                  <option value="all">All Statuses</option>
                  <option value="New">New</option>
                  <option value="Contacted">Contacted</option>
                  <option value="Proposal Shared">Proposal Shared</option>
                  <option value="In Review">In Review</option>
                  <option value="Approved">Approved</option>
                  <option value="Confirmed">Confirmed</option>
                  <option value="Archived">Archived</option>
                </select>
              </div>

              {/* Sort */}
              <div className="md:col-span-2">
                <select
                  value={brandSortBy}
                  onChange={(e) => {
                    setBrandSortBy(e.target.value);
                    setBrandPage(1);
                  }}
                  className="w-full h-9 px-3 rounded-lg border border-[var(--border-default)] bg-[#0B1E3B]/80 text-white text-xs font-semibold focus:outline-none focus:border-[var(--action-primary)] cursor-pointer"
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="company">Brand A–Z</option>
                  <option value="status">Status</option>
                </select>
              </div>
            </div>

            {/* Table / Content States */}
            {brandLoading ? (
              <div className="p-12 rounded-xl bg-[var(--surface-raised)]/30 border border-[var(--border-default)] text-center text-slate-400">
                <MdiIcon name="loading" className="text-3xl block mx-auto mb-2 text-[var(--action-primary)] animate-spin" />
                <p className="text-xs font-semibold">Loading brand requests…</p>
              </div>
            ) : brandError ? (
              <div className="p-8 rounded-xl bg-red-500/10 border border-red-500/20 text-center text-red-400">
                <MdiIcon name="alert-circle-outline" className="text-3xl block mx-auto mb-2" />
                <p className="text-xs font-bold mb-3">{brandError}</p>
                <button
                  onClick={fetchBrandRequests}
                  className="px-4 py-1.5 bg-red-500 text-white rounded-lg text-xs font-bold cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : filteredBrandRequests.length === 0 ? (
              <div className="p-12 rounded-xl bg-[var(--surface-raised)]/30 border border-[var(--border-default)] text-center text-slate-400 space-y-2">
                <MdiIcon name="inbox-outline" className="text-4xl block mx-auto text-slate-500" />
                <p className="text-sm font-bold text-white">No brand requests found.</p>
                <p className="text-xs text-[var(--text-secondary)] max-w-sm mx-auto">
                  {brandRequests.length > 0
                    ? "No brand requests matched your search filter criteria."
                    : "When brands submit proposal intake requests from any media channel, submissions will appear here in real-time."}
                </p>
              </div>
            ) : (
              <div className="bg-[var(--surface-raised)]/40 border border-[var(--border-default)] rounded-xl overflow-hidden backdrop-blur-md shadow-xl">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#0B1E3B]/90 text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider border-b border-[var(--border-default)]">
                      <tr>
                        <th className="px-5 py-3.5">Name</th>
                        <th className="px-5 py-3.5">Company</th>
                        <th className="px-5 py-3.5">Phone</th>
                        <th className="px-5 py-3.5">Email</th>
                        <th className="px-5 py-3.5">Media Channel</th>
                        <th className="px-5 py-3.5">Request Details</th>
                        <th className="px-5 py-3.5">Submitted Date</th>
                        <th className="px-5 py-3.5">Status</th>
                        <th className="px-5 py-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)] font-medium text-[var(--text-secondary)]">
                      {paginatedBrandRequests.map((req) => {
                        const details = req.request_details || {};
                        const industry = details.industry || "";
                        const audiences = Array.isArray(details.target_audiences)
                          ? details.target_audiences
                          : Array.isArray(details.targetAudiences)
                          ? details.targetAudiences
                          : [];

                        return (
                          <tr
                            key={req.id}
                            className="hover:bg-white/[0.04] transition-colors cursor-pointer group"
                            onClick={() => {
                              setSelectedBrandRequest(req);
                              setBrandAdminNoteInput(req.admin_notes || "");
                            }}
                          >
                            <td className="px-5 py-4 font-bold text-white whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <div className="w-7 h-7 rounded-full bg-[#0B1E3B] border border-[#FF5A1F]/30 text-[#FF5A1F] flex items-center justify-center font-bold text-[11px] shrink-0">
                                  {req.name ? req.name.charAt(0).toUpperCase() : "B"}
                                </div>
                                <span>{req.name}</span>
                              </div>
                            </td>
                            <td className="px-5 py-4 font-semibold text-slate-200 whitespace-nowrap">
                              {req.company_name || req.company || "—"}
                            </td>
                            <td className="px-5 py-4 font-mono text-xs whitespace-nowrap text-slate-300">
                              {req.phone || "—"}
                            </td>
                            <td className="px-5 py-4 font-mono text-xs whitespace-nowrap text-slate-300">
                              {req.email || "—"}
                            </td>
                            <td className="px-5 py-4 whitespace-nowrap">
                              <span className="px-2.5 py-1 rounded-md text-[10px] font-bold bg-[#FF5A1F]/10 border border-[#FF5A1F]/30 text-[#FF5A1F]">
                                {req.media_channel}
                              </span>
                            </td>
                            <td className="px-5 py-4 text-xs text-slate-300 max-w-xs">
                              <div className="truncate">
                                {industry && (
                                  <span className="font-semibold text-white mr-1.5">
                                    [{industry}]
                                  </span>
                                )}
                                {audiences.length > 0 ? (
                                  <span className="text-slate-400">{audiences.join(", ")}</span>
                                ) : (
                                  <span className="text-slate-500">—</span>
                                )}
                              </div>
                            </td>
                            <td className="px-5 py-4 font-mono text-[11px] whitespace-nowrap text-slate-400">
                              {req.created_at
                                ? new Date(req.created_at).toLocaleDateString("en-US", {
                                    month: "short",
                                    day: "numeric",
                                    year: "numeric",
                                    hour: "2-digit",
                                    minute: "2-digit"
                                  })
                                : "—"}
                            </td>
                            <td className="px-5 py-4 whitespace-nowrap">
                              <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${getVendorStatusBadge(req.status)}`}>
                                {req.status || "New"}
                              </span>
                            </td>
                            <td className="px-5 py-4 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                                <button
                                  onClick={() => {
                                    setSelectedBrandRequest(req);
                                    setBrandAdminNoteInput(req.admin_notes || "");
                                  }}
                                  className="p-1.5 rounded hover:bg-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer"
                                  title="Inspect Brand Request"
                                >
                                  <MdiIcon name="eye-outline" className="text-base" />
                                </button>
                                <button
                                  onClick={() => handleDeleteBrandRequest(req.id)}
                                  className="p-1.5 rounded hover:bg-red-500/20 text-slate-400 hover:text-red-400 transition-colors cursor-pointer"
                                  title="Remove Request"
                                >
                                  <MdiIcon name="trash-can-outline" className="text-base" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {brandTotalPages > 1 && (
                  <div className="flex items-center justify-between px-5 py-3 border-t border-[var(--border-default)] bg-[#0B1E3B]/70 text-xs text-slate-300">
                    <span>
                      Page {safeBrandPage} of {brandTotalPages} ({filteredBrandRequests.length} requests)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={safeBrandPage <= 1}
                        onClick={() => setBrandPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1 rounded border border-[var(--border-default)] disabled:opacity-40 cursor-pointer"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={safeBrandPage >= brandTotalPages}
                        onClick={() => setBrandPage((p) => Math.min(brandTotalPages, p + 1))}
                        className="px-3 py-1 rounded border border-[var(--border-default)] disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Brand Request Detail Modal */}
            {selectedBrandRequest && (
              <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B1E3B]/80 backdrop-blur-md animate-fade-in no-print">
                <div
                  className="fixed inset-0"
                  onClick={() => setSelectedBrandRequest(null)}
                ></div>

                <div className="relative w-full max-w-xl bg-[#0F2445] rounded-2xl border border-[var(--border-default)] shadow-2xl p-6 md:p-8 space-y-6 z-10 animate-scale-up text-left max-h-[90vh] overflow-y-auto">
                  {/* Modal Header */}
                  <div className="flex justify-between items-start border-b border-[var(--border-default)] pb-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#FF5A1F]">
                          BRAND REQUEST ID: {selectedBrandRequest.id}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase ${getVendorStatusBadge(selectedBrandRequest.status)}`}>
                          {selectedBrandRequest.status || "New"}
                        </span>
                      </div>
                      <h3 className="text-xl font-bold text-white font-display mt-1">
                        {selectedBrandRequest.name}
                      </h3>
                    </div>

                    <button
                      onClick={() => setSelectedBrandRequest(null)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <MdiIcon name="close" className="text-xl" />
                    </button>
                  </div>

                  {/* Direct Contact Details & Actions */}
                  <AdminContactBlock
                    name={selectedBrandRequest.name}
                    email={selectedBrandRequest.email}
                    phone={selectedBrandRequest.phone}
                    company={selectedBrandRequest.company_name || selectedBrandRequest.company}
                    companyLabel="Company / Organisation"
                  />

                  {/* Modal Details Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-[var(--border-default)] space-y-1">
                      <span className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block">
                        Media Channel
                      </span>
                      <p className="text-sm font-bold text-[#FF5A1F]">
                        {selectedBrandRequest.media_channel || "—"}
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-[var(--border-default)] space-y-1">
                      <span className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block">
                        Submission Timestamp
                      </span>
                      <p className="font-mono text-xs text-slate-300">
                        {selectedBrandRequest.created_at
                          ? new Date(selectedBrandRequest.created_at).toLocaleString("en-US", {
                              dateStyle: "medium",
                              timeStyle: "short"
                            })
                          : "—"}
                      </p>
                    </div>

                    {/* JSONB request_details breakdown */}
                    <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-[var(--border-default)] space-y-2 md:col-span-2">
                      <span className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block">
                        Request Details (JSONB)
                      </span>
                      <div className="space-y-2 text-xs">
                        {selectedBrandRequest.request_details?.industry && (
                          <div className="flex justify-between border-b border-white/5 pb-1">
                            <span className="text-slate-400">Industry / Sector:</span>
                            <span className="font-bold text-white">{selectedBrandRequest.request_details.industry}</span>
                          </div>
                        )}
                        {(selectedBrandRequest.request_details?.target_audiences || selectedBrandRequest.request_details?.targetAudiences) && (
                          <div className="flex flex-col gap-1 border-b border-white/5 pb-1">
                            <span className="text-slate-400">Target Audiences:</span>
                            <div className="flex flex-wrap gap-1.5">
                              {(selectedBrandRequest.request_details?.target_audiences || selectedBrandRequest.request_details?.targetAudiences || []).map((aud) => (
                                <span key={aud} className="bg-white/10 text-white text-[11px] px-2 py-0.5 rounded-full font-semibold">
                                  {aud}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        <pre className="mt-2 p-2 bg-black/40 rounded-lg text-[10px] font-mono text-slate-400 overflow-x-auto">
                          {JSON.stringify(selectedBrandRequest.request_details || {}, null, 2)}
                        </pre>
                      </div>
                    </div>

                    {/* Admin Notes */}
                    <div className="p-3.5 rounded-xl bg-[#0B1E3B]/80 border border-[var(--border-default)] space-y-2 md:col-span-2">
                      <span className="text-[10px] font-bold uppercase text-[var(--text-secondary)] block">
                        Admin Notes
                      </span>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={brandAdminNoteInput}
                          onChange={(e) => setBrandAdminNoteInput(e.target.value)}
                          placeholder="Add internal ops / admin notes..."
                          className="flex-1 bg-[#101828] border border-white/20 text-white rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-[#FF5A1F]"
                        />
                        <button
                          onClick={() => handleUpdateBrandStatus(selectedBrandRequest.id, null, brandAdminNoteInput)}
                          className="px-3 py-1.5 bg-[#FF5A1F] text-[#0B1E3B] font-bold text-xs rounded-lg hover:opacity-90 transition-opacity cursor-pointer shrink-0"
                        >
                          Save Note
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Status update controls */}
                  <div className="pt-4 border-t border-[var(--border-default)] space-y-2">
                    <label className="block text-[10px] uppercase font-bold text-[var(--text-secondary)]">
                      Update Request Status
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {["New", "Contacted", "Proposal Shared", "In Review", "Approved", "Confirmed", "Archived"].map((st) => (
                        <button
                          key={st}
                          disabled={updatingBrandStatus}
                          onClick={() => handleUpdateBrandStatus(selectedBrandRequest.id, st)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            selectedBrandRequest.status === st
                              ? "bg-[#FF5A1F] text-[#0B1E3B] shadow-sm font-black"
                              : "border border-[var(--border-default)] bg-[#0B1E3B] text-slate-300 hover:text-white hover:border-slate-500"
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Actions Footer */}
                  <div className="flex justify-between items-center pt-2">
                    <button
                      onClick={() => handleDeleteBrandRequest(selectedBrandRequest.id)}
                      className="text-xs text-red-400 hover:text-red-300 hover:underline font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <MdiIcon name="trash-can-outline" /> Remove Request
                    </button>

                    <button
                      onClick={() => setSelectedBrandRequest(null)}
                      className="px-5 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* 1. VENDOR NETWORK SUBMISSIONS TAB (PRIMARY REQUIREMENT) */}
        {/* ========================================================================= */}
        {activeTab === "vendors" && (
          <div className="space-y-6 w-full">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
              <div>
                <h2 className="text-xl font-bold text-white font-display flex items-center gap-2">
                  <MdiIcon name="storefront-outline" className="text-[var(--action-primary)]" />
                  <span>JOIN THE OTZ MEDIA NETWORK SUBMISSIONS</span>
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Submissions captured from media owners and inventory providers.
                </p>
              </div>

              <ShinyButton
                onClick={fetchVendorSubmissions}
                className="px-4 py-1.5 text-xs font-bold"
              >
                <MdiIcon name="refresh" className="mr-1.5" />
                Refresh
              </ShinyButton>
            </div>

            {/* Filter and Search Bar */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 p-3 bg-[var(--surface-raised)]/60 rounded-xl border border-[var(--border-default)]">
              {/* Search Bar */}
              <div className="md:col-span-5 relative">
                <MdiIcon name="magnify" className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-base" />
                <input
                  type="text"
                  value={vendorSearch}
                  onChange={(e) => {
                    setVendorSearch(e.target.value);
                    setVendorPage(1);
                  }}
                  placeholder="Search by name, business, phone, email, city..."
                  className="w-full h-9 pl-9 pr-3 rounded-lg border border-[var(--border-default)] bg-[#0B1E3B]/80 text-white placeholder-slate-500 text-xs font-semibold focus:outline-none focus:border-[var(--action-primary)]"
                />
              </div>

              {/* Media Type Filter */}
              <div className="md:col-span-3">
                <select
                  value={vendorMediaTypeFilter}
                  onChange={(e) => {
                    setVendorMediaTypeFilter(e.target.value);
                    setVendorPage(1);
                  }}
                  className="w-full h-9 px-3 rounded-lg border border-[var(--border-default)] bg-[#0B1E3B]/80 text-white text-xs font-semibold focus:outline-none focus:border-[var(--action-primary)] cursor-pointer"
                >
                  <option value="all">All Media Types</option>
                  <option value="OOH">OOH (Outdoor)</option>
                  <option value="TV">Television</option>
                  <option value="Radio">Radio</option>
                  <option value="Print">Print</option>
                  <option value="Digital">Digital</option>
                  <option value="Cinema">Cinema</option>
                  <option value="Influencer-Creator">Influencer</option>
                  <option value="Event or Venue">Events</option>
                  <option value="Production partner">Production</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              {/* Status Filter */}
              <div className="md:col-span-2">
                <select
                  value={vendorStatusFilter}
                  onChange={(e) => {
                    setVendorStatusFilter(e.target.value);
                    setVendorPage(1);
                  }}
                  className="w-full h-9 px-3 rounded-lg border border-[var(--border-default)] bg-[#0B1E3B]/80 text-white text-xs font-semibold focus:outline-none focus:border-[var(--action-primary)] cursor-pointer"
                >
                  <option value="all">All Statuses</option>
                  <option value="New">New</option>
                  <option value="Contacted">Contacted</option>
                  <option value="In Review">In Review</option>
                  <option value="Accepted">Accepted</option>
                  <option value="Onboarding Sent">Onboarding Sent</option>
                  <option value="Listing Submitted">Listing Submitted</option>
                  <option value="Approved">Approved</option>
                  <option value="Declined">Declined</option>
                  <option value="Archived">Archived</option>
                </select>
              </div>

              {/* Sort */}
              <div className="md:col-span-2">
                <select
                  value={vendorSortBy}
                  onChange={(e) => {
                    setVendorSortBy(e.target.value);
                    setVendorPage(1);
                  }}
                  className="w-full h-9 px-3 rounded-lg border border-[var(--border-default)] bg-[#0B1E3B]/80 text-white text-xs font-semibold focus:outline-none focus:border-[var(--action-primary)] cursor-pointer"
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="name">Business A–Z</option>
                  <option value="status">Status</option>
                </select>
              </div>
            </div>

            {/* Table / Content States */}
            {vendorLoading ? (
              <div className="p-12 rounded-xl bg-[var(--surface-raised)]/30 border border-[var(--border-default)] text-center text-slate-400">
                <MdiIcon name="loading" className="text-3xl block mx-auto mb-2 text-[var(--action-primary)] animate-spin" />
                <p className="text-xs font-semibold">Loading submissions…</p>
              </div>
            ) : vendorError ? (
              <div className="p-8 rounded-xl bg-red-500/10 border border-red-500/20 text-center text-red-400">
                <MdiIcon name="alert-circle-outline" className="text-3xl block mx-auto mb-2" />
                <p className="text-xs font-bold mb-3">{vendorError}</p>
                <button
                  onClick={fetchVendorSubmissions}
                  className="px-4 py-1.5 bg-red-500 text-white rounded-lg text-xs font-bold cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : filteredVendors.length === 0 ? (
              <div className="p-12 rounded-xl bg-[var(--surface-raised)]/30 border border-[var(--border-default)] text-center text-slate-400 space-y-2">
                <MdiIcon name="inbox-outline" className="text-4xl block mx-auto text-slate-500" />
                <p className="text-sm font-bold text-white">No vendor submissions yet.</p>
                <p className="text-xs text-[var(--text-secondary)] max-w-sm mx-auto">
                  {vendorSubmissions.length > 0
                    ? "No responses matched your search filter criteria."
                    : "When visitors submit the \"Join the OTZ Media Network\" form, responses will appear here in real-time."}
                </p>
              </div>
            ) : (
              <div className="bg-[var(--surface-raised)]/40 border border-[var(--border-default)] rounded-xl overflow-hidden backdrop-blur-md shadow-xl">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#0B1E3B]/90 text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider border-b border-[var(--border-default)]">
                      <tr>
                        <th className="px-5 py-3.5">Name</th>
                        <th className="px-5 py-3.5">Business / Brand</th>
                        <th className="px-5 py-3.5">Contact</th>
                        <th className="px-5 py-3.5">Media Category</th>
                        <th className="px-5 py-3.5">Location</th>
                        <th className="px-5 py-3.5">Submitted</th>
                        <th className="px-5 py-3.5">Status / Email</th>
                        <th className="px-5 py-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)] font-medium text-[var(--text-secondary)]">
                      {paginatedVendors.map((vendor) => (
                        <tr
                          key={vendor.id}
                          className="hover:bg-white/[0.04] transition-colors cursor-pointer group"
                          onClick={() => setSelectedVendor(vendor)}
                        >
                          <td className="px-5 py-4 font-bold text-white whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <div className="w-7 h-7 rounded-full bg-[#0B1E3B] border border-[var(--border-default)] text-[var(--action-primary)] flex items-center justify-center font-bold text-[11px] shrink-0">
                                {vendor.name ? vendor.name.charAt(0).toUpperCase() : "V"}
                              </div>
                              <span>{vendor.name}</span>
                            </div>
                          </td>
                          <td className="px-5 py-4 font-semibold text-slate-300 whitespace-nowrap">
                            {vendor.business_name || vendor.company || "—"}
                          </td>
                          <td className="px-5 py-4 font-mono text-xs whitespace-nowrap text-slate-300">
                            <div>{vendor.email || "—"}</div>
                            <div className="text-[10px] text-slate-400">{vendor.phone || "—"}</div>
                          </td>
                          <td className="px-5 py-4 whitespace-nowrap">
                            <span className="px-2.5 py-1 rounded-md text-[10px] font-bold bg-[#0B1E3B] border border-[var(--border-default)] text-slate-200">
                              {vendor.media_category || vendor.media_type || "OOH"}
                            </span>
                          </td>
                          <td className="px-5 py-4 text-xs text-slate-300 whitespace-nowrap">
                            {vendor.location || "—"}
                          </td>
                          <td className="px-5 py-4 font-mono text-[11px] whitespace-nowrap text-slate-400">
                            {vendor.created_at
                              ? new Date(vendor.created_at).toLocaleDateString("en-US", {
                                  month: "short",
                                  day: "numeric",
                                  year: "numeric",
                                  hour: "2-digit",
                                  minute: "2-digit"
                                })
                              : "—"}
                          </td>
                          <td className="px-5 py-4 whitespace-nowrap">
                            <div className="flex flex-col gap-1 items-start">
                              <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${getVendorStatusBadge(vendor.status)}`}>
                                {vendor.status || "New"}
                              </span>
                              {vendor.email_delivery_status && vendor.email_delivery_status !== "not_sent" && (
                                <span
                                  className={`text-[9px] font-mono ${
                                    vendor.email_delivery_status === "sent"
                                      ? "text-emerald-300"
                                      : "text-red-300"
                                  }`}
                                >
                                  email: {vendor.email_delivery_status}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-5 py-4 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                              <button
                                onClick={() => setSelectedVendor(vendor)}
                                className="px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 text-slate-200 text-[11px] font-semibold transition-colors cursor-pointer"
                                title="Review & Manage Vendor"
                              >
                                Review
                              </button>
                              <button
                                onClick={() => handleDeleteVendor(vendor.id)}
                                className="p-1.5 rounded hover:bg-red-500/20 text-slate-400 hover:text-red-400 transition-colors cursor-pointer"
                                title="Remove Submission"
                              >
                                <MdiIcon name="trash-can-outline" className="text-base" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {vendorTotalPages > 1 && (
                  <div className="flex items-center justify-between px-5 py-3 border-t border-[var(--border-default)] bg-[#0B1E3B]/70 text-xs text-slate-300">
                    <span>
                      Page {safeVendorPage} of {vendorTotalPages} ({filteredVendors.length} submissions)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={safeVendorPage <= 1}
                        onClick={() => setVendorPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1 rounded border border-[var(--border-default)] disabled:opacity-40 cursor-pointer"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={safeVendorPage >= vendorTotalPages}
                        onClick={() => setVendorPage((p) => Math.min(vendorTotalPages, p + 1))}
                        className="px-3 py-1 rounded border border-[var(--border-default)] disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Vendor Submission Detail & Decision Modal */}
            <VendorSubmissionDetailModal
              key={selectedVendor?.id || "closed-vendor"}
              vendor={selectedVendor}
              busy={updatingStatus}
              getStatusBadge={getVendorStatusBadge}
              onClose={() => setSelectedVendor(null)}
              onAccept={handleAcceptVendor}
              onResend={(id, notes) => handleAcceptVendor(id, notes, true)}
              onDecline={handleDeclineVendor}
              onStatusChange={handleUpdateVendorStatus}
              onDelete={handleDeleteVendor}
              onJumpToListing={(listingId) => {
                const match = listings.find((l) => l.id === listingId);
                setSelectedVendor(null);
                setActiveTab("listing_review");
                if (match) {
                  setSelectedReviewListing(match);
                }
              }}
            />
          </div>
        )}

        {/* ========================================================================= */}
        {/* 1B. VENDOR LISTING REVIEW & APPROVAL TAB */}
        {/* ========================================================================= */}
        {activeTab === "listing_review" && (
          <div className="space-y-6 w-full">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
              <div>
                <h2 className="text-xl font-bold text-white font-display flex items-center gap-2">
                  <MdiIcon name="clipboard-check-outline" className="text-[var(--action-primary)]" />
                  <span>VENDOR ONBOARDING LISTING REVIEW</span>
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Inspect completed vendor media submissions, request changes, edit details, and publish live to Marketplace.
                </p>
              </div>
              <ShinyButton
                onClick={() => setRefreshKey((k) => k + 1)}
                className="px-4 py-1.5 text-xs font-bold"
              >
                <MdiIcon name="refresh" className="mr-1.5" />
                Refresh Queue
              </ShinyButton>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 p-3 bg-[var(--surface-raised)]/60 rounded-xl border border-[var(--border-default)]">
              <div className="md:col-span-7 relative">
                <MdiIcon name="magnify" className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-base" />
                <input
                  type="text"
                  value={reviewSearch}
                  onChange={(e) => {
                    setReviewSearch(e.target.value);
                    setReviewPage(1);
                  }}
                  placeholder="Search by listing title, company, category, ID..."
                  className="w-full h-9 pl-9 pr-3 rounded-lg border border-[var(--border-default)] bg-[#0B1E3B]/80 text-white placeholder-slate-500 text-xs font-semibold focus:outline-none focus:border-[var(--action-primary)]"
                />
              </div>
              <div className="md:col-span-5">
                <select
                  value={reviewStateFilter}
                  onChange={(e) => {
                    setReviewStateFilter(e.target.value);
                    setReviewPage(1);
                  }}
                  className="w-full h-9 px-3 rounded-lg border border-[var(--border-default)] bg-[#0B1E3B]/80 text-white text-xs font-semibold focus:outline-none focus:border-[var(--action-primary)] cursor-pointer"
                >
                  <option value="pending">All Pending Action (New / Awaiting Info / Resubmitted)</option>
                  <option value="new_submissions">New Submissions (Submitted / Under Review)</option>
                  <option value="changes_requested">Awaiting Media Owner Information</option>
                  <option value="resubmitted">Resubmitted / Awaiting Final Review</option>
                  <option value="published">Published Live</option>
                  <option value="rejected">Rejected</option>
                  <option value="all">All Listings</option>
                </select>
              </div>
            </div>

            {paginatedReviewListings.length === 0 ? (
              <div className="p-12 rounded-xl bg-[var(--surface-raised)]/30 border border-[var(--border-default)] text-center text-slate-400 space-y-2">
                <MdiIcon name="check-decagram-outline" className="text-4xl block mx-auto text-slate-500" />
                <p className="text-sm font-bold text-white">No listings match this review filter.</p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Completed vendor onboarding forms appear here automatically as soon as the vendor submits.
                </p>
              </div>
            ) : (
              <div className="bg-[var(--surface-raised)]/40 border border-[var(--border-default)] rounded-xl overflow-hidden shadow-xl">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#0B1E3B]/90 text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider border-b border-[var(--border-default)]">
                      <tr>
                        <th className="px-5 py-3.5">Listing Title</th>
                        <th className="px-5 py-3.5">Category</th>
                        <th className="px-5 py-3.5">Vendor / Company</th>
                        <th className="px-5 py-3.5">Rate</th>
                        <th className="px-5 py-3.5">State</th>
                        <th className="px-5 py-3.5">Updated</th>
                        <th className="px-5 py-3.5 text-right">Review</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)] text-[var(--text-secondary)]">
                      {paginatedReviewListings.map((item) => (
                        <tr
                          key={item.id}
                          onClick={() => setSelectedReviewListing(item)}
                          className="hover:bg-white/[0.04] cursor-pointer"
                        >
                          <td className="px-5 py-4 font-bold text-white">
                            <div>{item.title}</div>
                            <div className="text-[10px] font-mono text-slate-400">{item.id}</div>
                          </td>
                          <td className="px-5 py-4">{item.media_type}</td>
                          <td className="px-5 py-4 text-slate-200">{item.owner_company}</td>
                          <td className="px-5 py-4 font-mono text-white">{item.price_band}</td>
                          <td className="px-5 py-4">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-white/10 text-white">
                              {item.state}
                            </span>
                          </td>
                          <td className="px-5 py-4 font-mono text-[11px]">
                            {item.updated_at || item.created_at
                              ? new Date(item.updated_at || item.created_at).toLocaleDateString("en-IN")
                              : "—"}
                          </td>
                          <td className="px-5 py-4 text-right" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => setSelectedReviewListing(item)}
                              className="px-3 py-1.5 rounded-lg bg-[#FF5A1F] text-[#0B1E3B] text-xs font-bold cursor-pointer hover:bg-[#FF7340]"
                            >
                              Inspect & Moderate
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {reviewTotalPages > 1 && (
                  <div className="flex items-center justify-between px-5 py-3 border-t border-[var(--border-default)] bg-[#0B1E3B]/70 text-xs text-slate-300">
                    <span>
                      Page {safeReviewPage} of {reviewTotalPages} ({filteredReviewListings.length} listings)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={safeReviewPage <= 1}
                        onClick={() => setReviewPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1 rounded border border-[var(--border-default)] disabled:opacity-40 cursor-pointer"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={safeReviewPage >= reviewTotalPages}
                        onClick={() => setReviewPage((p) => Math.min(reviewTotalPages, p + 1))}
                        className="px-3 py-1 rounded border border-[var(--border-default)] disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* 2. CAMPAIGN ENQUIRIES & PIPELINE MANAGER TAB */}
        {/* ========================================================================= */}
        {activeTab === "enquiries" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start w-full">
            {/* Pipeline List aside */}
            <div className="lg:col-span-7 space-y-4 w-full">
              <h3 className="text-sm font-bold uppercase tracking-wider text-white">Campaign Pipeline Rows</h3>
              {enquiries.length > 0 ? (
                <div className="grid grid-cols-1 gap-4">
                  {enquiries.map((enq) => (
                    <VercelCard
                      key={enq.id}
                      bordered={true}
                      glowEffect={true}
                      animateOnHover={false}
                      onClick={() => {
                        setSelectedEnquiry(enq);
                        setPipelineForm({ stage: enq.stage, assignee: enq.assignee, noteText: "" });
                      }}
                      className={cn("p-1 bg-[var(--surface-raised)]/40 rounded-xl text-left w-full h-full cursor-pointer", selectedEnquiry?.id === enq.id && "border-[var(--action-primary)]")}
                    >
                      <div className="p-4 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 w-full">
                        <div className="space-y-1 text-left">
                          <div className="flex items-center gap-2">
                            <span className="text-[9px] uppercase font-bold text-[var(--text-secondary)] font-mono">ENQ: {enq.id}</span>
                            <span className="text-[9px] text-[var(--text-secondary)]">&bull; {enq.brandCompany}</span>
                          </div>
                          <h4 className="text-sm font-bold text-white line-clamp-1">{enq.listingTitle}</h4>
                          <p className="text-[10px] text-[var(--text-secondary)] font-semibold flex gap-2">
                            <span>Assignee: {enq.assignee === "ops-unassigned" ? "Unassigned" : enq.assignee}</span>
                            <span>&bull;</span>
                            <span>Stage: {enq.stage}</span>
                          </p>
                        </div>
                        <div className={`px-3 py-1 rounded-full border text-[10px] font-bold shrink-0 ${getStageColorClass(enq.stage)}`}>
                          {enq.stage}
                        </div>
                      </div>
                    </VercelCard>
                  ))}
                </div>
              ) : (
                <div className="p-8 rounded-xl bg-[var(--surface-raised)]/30 border border-[var(--border-default)] text-center text-slate-500">
                  <MdiIcon name="inbox-outline" className="text-4xl block mx-auto mb-2" />
                  <p className="text-xs">No campaign demand enquiries logged in the pipeline.</p>
                </div>
              )}
            </div>

            {/* Selected Enquiry Pipeline update Panel */}
            <div className="lg:col-span-5 w-full">
              {selectedEnquiry ? (
                <VercelCard bordered={true} className="p-2 bg-[var(--surface-raised)]/40 backdrop-blur-md rounded-2xl w-full text-left font-sans">
                  <div className="p-6 space-y-6 w-full">
                    <div className="border-b border-[var(--border-default)] pb-4 w-full">
                      <span className="text-[9px] uppercase font-bold text-[var(--text-secondary)]">Campaign Details Editor</span>
                      <h4 className="text-base font-bold text-white mt-1">Enquiry #{selectedEnquiry.id}</h4>
                    </div>

                    <div className="space-y-3.5 text-xs">
                      <div>
                        <span className="font-bold text-[var(--text-secondary)] block">Target Asset Placements:</span>
                        <span className="text-white font-semibold">{selectedEnquiry.listingTitle}</span>
                      </div>
                      <AdminContactBlock
                        name={selectedEnquiry.brandName || selectedEnquiry.userName}
                        email={selectedEnquiry.brandEmail || selectedEnquiry.userEmail}
                        phone={selectedEnquiry.brandPhone || selectedEnquiry.userPhone}
                        company={selectedEnquiry.brandCompany || selectedEnquiry.userCompany}
                        companyLabel="Company / Brand"
                      />
                      <div className="p-3 bg-[var(--surface-canvas)] rounded-lg border border-[var(--border-default)]">
                        <span className="font-bold text-[var(--text-secondary)] block mb-1">Proposal message:</span>
                        <p className="italic text-[var(--text-secondary)] leading-relaxed">&ldquo;{selectedEnquiry.message}&rdquo;</p>
                      </div>
                    </div>

                    {/* Timeline Notes list */}
                    {selectedEnquiry.notes && selectedEnquiry.notes.length > 0 && (
                      <div className="space-y-2 border-t border-[var(--border-default)] pt-4 w-full">
                        <span className="text-[10px] font-bold text-[var(--text-secondary)] uppercase block">Ops Notes Log</span>
                        <div className="space-y-2 max-h-32 overflow-y-auto pr-1">
                          {selectedEnquiry.notes.map((n, idx) => (
                            <div key={idx} className="p-2 rounded bg-[var(--surface-canvas)] text-[10px] leading-relaxed border border-[var(--border-default)]">
                              <div className="flex justify-between text-[8px] text-[var(--text-secondary)] font-bold uppercase mb-1">
                                <span>{n.author}</span>
                                <span>{new Date(n.timestamp).toLocaleDateString()}</span>
                              </div>
                              <p className="text-white font-medium">{n.text}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Form Update */}
                    <form onSubmit={handleUpdatePipeline} className="space-y-4 border-t border-[var(--border-default)] pt-4 w-full">
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="block text-[9px] font-bold text-[var(--text-secondary)] uppercase">Pipeline Stage</label>
                          <select
                            value={pipelineForm.stage}
                            onChange={(e) => setPipelineForm({ ...pipelineForm, stage: e.target.value })}
                            className="w-full h-9 px-2 border border-[var(--border-default)] bg-[var(--surface-canvas)] text-white rounded-md text-xs cursor-pointer focus:outline-none"
                          >
                            <option value="Awaiting response">Awaiting response</option>
                            <option value="In negotiations">In negotiations</option>
                            <option value="Quote shared">Quote shared</option>
                            <option value="Confirmed">Confirmed</option>
                            <option value="Live">Live</option>
                            <option value="Completed">Completed</option>
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="block text-[9px] font-bold text-[var(--text-secondary)] uppercase">Assignee Team</label>
                          <select
                            value={pipelineForm.assignee}
                            onChange={(e) => setPipelineForm({ ...pipelineForm, assignee: e.target.value })}
                            className="w-full h-9 px-2 border border-[var(--border-default)] bg-[var(--surface-canvas)] text-white rounded-md text-xs cursor-pointer focus:outline-none"
                          >
                            <option value="ops-unassigned">Unassigned</option>
                            <option value="ops-mumbai">Ops Mumbai</option>
                            <option value="ops-delhi">Ops Delhi</option>
                            <option value="ops-digital">Ops Digital</option>
                          </select>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[9px] font-bold text-[var(--text-secondary)] uppercase">Append Progress Note</label>
                        <input
                          type="text"
                          value={pipelineForm.noteText}
                          onChange={(e) => setPipelineForm({ ...pipelineForm, noteText: e.target.value })}
                          placeholder="e.g. Rate card approved by Times OOH team."
                          className="w-full h-9 px-2 border border-[var(--border-default)] bg-[var(--surface-canvas)] text-white rounded-md text-xs"
                        />
                      </div>

                      {pipelineSuccess && (
                        <p className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                          <MdiIcon name="check-bold" /> Pipeline details synchronized.
                        </p>
                      )}

                      <ShinyButton
                        type="submit"
                        className="w-full py-2.5 text-xs font-bold rounded-lg shadow"
                      >
                        Update pipeline
                      </ShinyButton>
                    </form>
                  </div>
                </VercelCard>
              ) : (
                <div className="p-8 rounded-xl border border-dashed border-[var(--border-default)] bg-[var(--surface-raised)]/20 text-center text-slate-500">
                  <MdiIcon name="cursor-default-click-outline" className="text-4xl block mx-auto mb-2" />
                  <p className="text-xs">Click any enquiry row to configure assignment and pipeline stage updates.</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* 3. PLACEMENT MODERATION TAB */}
        {/* ========================================================================= */}
        {activeTab === "moderation" && (
          <div className="space-y-4 w-full">
            <h3 className="text-sm font-bold uppercase tracking-wider text-white">Supply Verification Moderation</h3>

            {listings.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 w-full">
                {listings.map((item) => (
                  <VercelCard
                    key={item.id}
                    bordered={true}
                    glowEffect={true}
                    animateOnHover={false}
                    className="p-1 bg-[var(--surface-raised)]/40 rounded-xl text-left w-full h-full font-sans"
                  >
                    <div className="p-5 flex flex-col justify-between h-full w-full space-y-4">
                      <div className="text-left w-full space-y-1">
                        <div className="flex justify-between items-center w-full">
                          <span className="text-[9px] uppercase font-bold text-[var(--text-secondary)] font-mono">LISTING: {item.id}</span>
                          <span className={`px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-wider ${
                            item.state === "published"
                              ? "bg-emerald-500/10 text-emerald-450 border border-emerald-900/30"
                              : item.state === "rejected"
                              ? "bg-red-500/10 text-[var(--status-error)] border border-red-900/30"
                              : "bg-amber-500/10 text-[var(--status-warning)] border border-amber-900/30"
                          }`}>
                            {item.state}
                          </span>
                        </div>
                        <h4 className="text-sm font-bold text-white line-clamp-1">{item.title}</h4>
                        <div className="text-[10px] text-[var(--text-secondary)] font-semibold flex flex-wrap gap-x-4 gap-y-1">
                          <span>Owner: {item.owner_company}</span>
                          <span>Reach: {item.visibility_metric} (Src: {item.reach_source})</span>
                          <span>Rate: {item.price_band}</span>
                        </div>
                      </div>

                      {item.specs && (
                        <p className="text-[10px] text-[var(--text-secondary)] italic p-2 bg-[var(--surface-canvas)] rounded border border-[var(--border-default)]">
                          Specs: {item.specs}
                        </p>
                      )}

                      <div className="pt-3 border-t border-[var(--border-default)] flex flex-col gap-3 w-full">
                        {rejectingListingId === item.id ? (
                          <form
                            onSubmit={handleRejectListing}
                            className="flex gap-2 w-full"
                          >
                            <input
                              type="text"
                              value={rejectionReason}
                              onChange={(e) => setRejectionReason(e.target.value)}
                              placeholder="Reason (e.g. rate card illegible)..."
                              className="h-9 px-2 border border-[var(--border-default)] bg-[var(--surface-canvas)] text-white rounded-md text-xs flex-grow focus:outline-none focus:border-[var(--status-error)]"
                              required
                            />
                            <button
                              type="submit"
                              className="h-9 px-3 bg-red-650 hover:bg-red-700 text-white rounded-md text-xs font-bold cursor-pointer shrink-0"
                            >
                              Confirm Reject
                            </button>
                            <button
                              onClick={() => setRejectingListingId(null)}
                              className="h-9 px-3 border border-[var(--border-default)] hover:bg-[var(--surface-hover)] text-white rounded-md text-xs font-semibold cursor-pointer shrink-0"
                            >
                              Cancel
                            </button>
                          </form>
                        ) : (
                          <div className="flex flex-wrap justify-end gap-3 w-full">
                            <button
                              type="button"
                              onClick={() => setSelectedReviewListing(item)}
                              className="rounded-lg border border-[var(--border-default)] bg-[#0B1E3B] text-white hover:border-[#FF5A1F] px-3 py-2 text-xs font-bold cursor-pointer"
                            >
                              Inspect / Edit
                            </button>
                            {item.state !== "published" && (
                              <ShinyButton
                                onClick={() => handlePublishListing(item.id)}
                                className="px-4 py-2 text-xs font-bold rounded-lg"
                              >
                                Approve & Publish Live
                              </ShinyButton>
                            )}
                            {item.state !== "rejected" && (
                              <button
                                onClick={() => setRejectingListingId(item.id)}
                                className="rounded-lg border border-red-900/40 text-[var(--status-error)] hover:bg-red-500/10 px-4 py-2 text-xs font-bold cursor-pointer"
                              >
                                Reject Submission
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </VercelCard>
                ))}
              </div>
            ) : (
              <div className="p-8 rounded-xl bg-[var(--surface-raised)]/30 border border-[var(--border-default)] text-center text-slate-400 w-full">
                <MdiIcon name="check-decagram-outline" className="text-4xl block mx-auto mb-2 text-slate-500" />
                <p className="text-xs">All host listings moderation checks cleared.</p>
              </div>
            )}
          </div>
        )}

        {/* ========================================================================= */}
        {/* 4. CSV BULK DATA SEEDER TAB */}
        {/* ========================================================================= */}
        {activeTab === "seeder" && (
          <div className="max-w-3xl w-full">
            <VercelCard bordered={true} className="p-2 bg-[var(--surface-raised)]/40 backdrop-blur-md rounded-2xl w-full text-left font-sans">
              <div className="p-6 space-y-6 w-full text-left">
                <div>
                  <h3 className="text-lg font-bold text-white uppercase tracking-wider">CSV Catalog Seeder</h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    Bulk upload inventory listings with header row. Required columns: title, media_type, parent_network, geography, visibility_metric, reach_source, price_band, raw_price, formats (use semicolons for multi-value lists; optional: id, niche_tags, language, specs, is_otz_original).
                  </p>
                </div>

                <form onSubmit={handleCsvImport} className="space-y-4 w-full">
                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold text-[var(--text-secondary)] uppercase">Raw CSV Data</label>
                    <textarea
                      rows="6"
                      value={csvData}
                      onChange={(e) => setCsvData(e.target.value)}
                      placeholder={`title,media_type,parent_network,geography,niche_tags,language,visibility_metric,reach_source,price_band,raw_price,formats
"Bandra Gantry Block C",OOH,Times Media,Mumbai,FMCG,English,800K views,Platform Insights,₹10K - ₹50K,15000,15s loop slot;Static Banner
"STAR Plus Prime Spot",TV,Star Network,National Grid,FMCG,English;Hindi,12M reach,BARC Data,₹10L+,120000,30s ad spot`}
                      className="w-full p-3 border border-[var(--border-default)] bg-[var(--surface-canvas)] text-white rounded-lg text-xs font-mono focus:outline-none focus:border-[var(--action-primary)]"
                    />
                  </div>

                  {importResult && (
                    <div className={cn("p-4 rounded-xl text-xs space-y-1 border", importResult.error ? "bg-red-500/10 border-red-500/20 text-[var(--status-error)]" : "bg-emerald-500/10 border-emerald-500/20 text-emerald-400")}>
                      {importResult.error ? (
                        <div className="space-y-1">
                          <p className="font-bold">Error: {importResult.error}</p>
                          {Array.isArray(importResult.errorRows) && importResult.errorRows.length > 0 && (
                            <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                              {importResult.errorRows.slice(0, 5).map((rowErr, idx) => (
                                <li key={idx}>
                                  {rowErr.row ? `Row ${rowErr.row}: ` : ""}
                                  {rowErr.error}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ) : (
                        <>
                          <p className="font-black">✓ Bulk Seeder Sync Complete</p>
                          <p className="font-medium">Rows parsed: {importResult.rowsParsed ?? importResult.importedCount} &bull; Listings inserted: {importResult.importedCount}</p>
                        </>
                      )}
                    </div>
                  )}

                  <ShinyButton
                    type="submit"
                    className="px-8 shadow mt-2"
                  >
                    {importLoading ? "Parsing Rows..." : "Validate & Seed Listings"}
                  </ShinyButton>
                </form>
              </div>
            </VercelCard>
          </div>
        )}

        {/* ========================================================================= */}
        {/* 5. SUSPEND ACCOUNTS REGISTRY TAB */}
        {/* ========================================================================= */}
        {activeTab === "accounts" && (
          <div className="space-y-4 w-full">
            <h3 className="text-sm font-bold uppercase tracking-wider text-white">DPDP Account Registry Moderation</h3>

            {accountsError && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">
                {accountsError}
              </div>
            )}

            {suspensionActionError && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-[var(--status-error)]">
                {suspensionActionError}
              </div>
            )}

            {adminRegistryLoading && accounts.length === 0 && !accountsError ? (
              <div className="rounded-xl border border-[var(--border-default)] bg-[var(--surface-raised)]/40 px-4 py-8 text-center text-xs text-[var(--text-secondary)]">
                Loading account registry...
              </div>
            ) : accountsError && accounts.length === 0 ? null : accountsAvailable && !accountsError && accounts.length === 0 ? (
              <div className="rounded-xl border border-[var(--border-default)] bg-[var(--surface-raised)]/40 px-4 py-8 text-center text-xs text-[var(--text-secondary)]">
                No account records available.
              </div>
            ) : accounts.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 w-full">
                {accounts.map((acc) => {
                  const isDeletionRequested = acc.state === "deletion_requested";
                  const isSelf =
                    String(acc.id) === String(user?.id) ||
                    (user?.account_id && String(acc.id) === String(user.account_id));
                  const isOpsTargetingAdmin =
                    String(acc.role || "").toLowerCase() === "admin" &&
                    String(user?.role || "").toLowerCase() !== "admin";
                  const isBusy = suspendingAccountId === acc.id;
                  const buttonDisabled =
                    !accountsAvailable ||
                    isDeletionRequested ||
                    isSelf ||
                    isOpsTargetingAdmin ||
                    isBusy;

                  return (
                    <VercelCard
                      key={acc.id}
                      bordered={true}
                      glowEffect={true}
                      animateOnHover={false}
                      className="p-1 bg-[var(--surface-raised)]/40 rounded-xl text-left w-full h-full font-sans"
                    >
                      <div className="p-4 flex flex-col justify-between h-full w-full space-y-4">
                        <div className="text-left space-y-1.5">
                          <div className="flex justify-between items-center w-full">
                            <span className="text-[9px] uppercase font-bold text-[var(--text-secondary)] font-mono">{acc.role}</span>
                            <span className={`px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-wider ${
                              acc.state === "verified"
                                ? "bg-emerald-500/10 text-emerald-450 border border-emerald-900/30"
                                : isDeletionRequested
                                ? "bg-amber-500/10 text-amber-400 border border-amber-900/30"
                                : "bg-red-500/10 text-[var(--status-error)] border border-red-900/30"
                            }`}>
                              {acc.state}
                            </span>
                          </div>
                          <h4 className="text-sm font-bold text-white">{acc.name}</h4>
                          <div className="text-[10px] text-[var(--text-secondary)] space-y-0.5">
                            <p>Company: {acc.company || "—"}</p>
                            <p className="font-mono">Phone: {acc.phone && acc.phone !== "—" ? `@${acc.phone}` : "—"}</p>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-[var(--border-default)] flex justify-end w-full">
                          <button
                            disabled={buttonDisabled}
                            onClick={() => handleToggleSuspension(acc.id)}
                            className={cn(
                              "rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors",
                              buttonDisabled
                                ? "border-[var(--border-default)] text-[var(--text-secondary)] opacity-50 cursor-not-allowed"
                                : acc.state === "verified"
                                ? "border-red-900/40 text-[var(--status-error)] hover:bg-red-500/10 cursor-pointer"
                                : "border-emerald-900/40 text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                            )}
                          >
                            {isBusy
                              ? "Updating..."
                              : isDeletionRequested
                              ? "Deletion Requested"
                              : isSelf
                              ? "Current Session"
                              : isOpsTargetingAdmin
                              ? "Admin Protected"
                              : acc.state === "verified"
                              ? "Suspend Account"
                              : "Unsuspend Account"}
                          </button>
                        </div>
                      </div>
                    </VercelCard>
                  );
                })}
              </div>
            ) : null}
          </div>
        )}

        {/* ========================================================================= */}
        {/* 6. METRIC ANALYTICS CONVERSIONS TAB */}
        {/* ========================================================================= */}
        {activeTab === "analytics" && (
          <div className="space-y-6 w-full">
            <h3 className="text-sm font-bold uppercase tracking-wider text-white">Campaign Conversion Funnels</h3>

            {/* Funnel counters widgets */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-6 w-full">
              {statsList.map((st, idx) => (
                <VercelCard key={st.label} bordered={true} className="bg-[var(--surface-raised)]/40 p-4 text-center">
                  <AnimatedCounter
                    value={st.value}
                    suffix={st.suffix}
                    delay={idx}
                    label={st.label}
                    className="w-full text-center"
                  />
                </VercelCard>
              ))}
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* 7. AUDIT LOGGING VIEW PANEL */}
        {/* ========================================================================= */}
        {activeTab === "audit" && (
          <div className="space-y-6 w-full">
            <h3 className="text-sm font-bold uppercase tracking-wider text-white">Administrative Audit Trails</h3>

            {/* OtzTerminal Logger view */}
            <OtzTerminal commands={adminTerminalCommands} className="mb-6 max-w-3xl" />

            {auditLogsError && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">
                {auditLogsError}
              </div>
            )}

            <div className="bg-[var(--surface-raised)]/40 border border-[var(--border-default)] rounded-xl overflow-hidden backdrop-blur-md">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#0B1E3B]/80 text-[9px] font-bold text-[var(--text-secondary)] uppercase tracking-wider border-b border-[var(--border-default)]">
                  <tr>
                    <th className="px-6 py-3">Actor ID</th>
                    <th className="px-6 py-3">Action type</th>
                    <th className="px-6 py-3">Entity scope</th>
                    <th className="px-6 py-3 text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)] font-semibold text-[var(--text-secondary)]">
                  {adminRegistryLoading && auditLogs.length === 0 && !auditLogsError ? (
                    <tr>
                      <td colSpan={4} className="px-6 py-6 text-center text-[var(--text-secondary)]">
                        Loading audit logs...
                      </td>
                    </tr>
                  ) : auditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-6 py-6 text-center text-[var(--text-secondary)]">
                        {auditLogsError
                          ? "Audit logs unavailable."
                          : auditLogsAvailable
                          ? "No audit log events recorded yet."
                          : "Audit logs unavailable."}
                      </td>
                    </tr>
                  ) : (
                    auditLogs.map((log, idx) => {
                      const rawTs = log.timestamp || log.created_at;
                      return (
                        <tr key={log.id || idx} className="hover:bg-white/[0.04]">
                          <td className="px-6 py-4 font-mono text-white">{log.actor_id}</td>
                          <td className="px-6 py-4 uppercase text-[var(--action-primary)] font-bold">{log.action}</td>
                          <td className="px-6 py-4">{log.entity}</td>
                          <td className="px-6 py-4 text-right font-mono">
                            {rawTs ? new Date(rawTs).toLocaleString() : "—"}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

      </main>

      <VendorListingReviewModal
        key={selectedReviewListing?.id || "closed-review"}
        listing={selectedReviewListing}
        notice={actionNotice}
        busy={reviewBusy}
        onClose={() => setSelectedReviewListing(null)}
        onSaveDetails={handleSaveListingDetails}
        onMarkUnderReview={handleMarkUnderReview}
        onRequestChanges={handleRequestListingChanges}
        onPublish={handlePublishListing}
        onReject={handleRejectListingWithReason}
        onRetryNotification={async (listingId) => {
          setReviewBusy(true);
          setActionNotice(null);
          try {
            const res = await fetch("/api/admin", {
              method: "POST",
              headers: getAuthHeaders(),
              credentials: "include",
              body: JSON.stringify({ action: "resend-listing-notification", id: listingId }),
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.success) {
              setActionNotice({
                type: data.notification?.sent ? "success" : "warning",
                message: data.message || "Notification email processed.",
              });
            } else {
              setActionNotice({
                type: "error",
                message: data.error || "Failed to retry notification email.",
              });
            }
          } finally {
            setReviewBusy(false);
          }
        }}
      />
    </div>
  );
}
