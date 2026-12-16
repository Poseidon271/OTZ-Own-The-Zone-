"use client";

import React, { useState, useEffect, useRef } from "react";
import { useRouter, usePathname } from "next/navigation";
import MdiIcon from "@/components/MdiIcon";
import { useAuth } from "@/context/AuthContext";

export default function LeadPopup() {
  const router = useRouter();
  const pathname = usePathname();
  const { user, loading: authLoading } = useAuth();
  const isAuthenticated = Boolean(user);
  const showGuestAccountCta = !authLoading && !isAuthenticated;

  // Onboarding Wizard state
  const [isOpen, setIsOpen] = useState(false);
  const [role, setRole] = useState(""); // "brand" | "host"
  const [step, setStep] = useState(0); // 0: role selection, 1-5: Brand flow, 11-13: Host flow
  
  // Brand choices state
  const [niche, setNiche] = useState("");
  const [goals, setGoals] = useState([]);
  const [primaryGoal, setPrimaryGoal] = useState("");
  const [budgetBand, setBudgetBand] = useState("");
  const [geography, setGeography] = useState("");
  const [timeline, setTimeline] = useState("");

  // Host choices state
  const [mediaType, setMediaType] = useState("");

  // Registration Form state
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    phone: "",
    company: "",
    consent: false
  });

  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [leadSavedOnly, setLeadSavedOnly] = useState(false);
  const [savedMessage, setSavedMessage] = useState("");

  const handleClose = () => {
    sessionStorage.setItem("otz_onboarding_session", "dismissed");
    setIsOpen(false);
    // Reset state
    setStep(0);
    setRole("");
    setNiche("");
    setGoals([]);
    setPrimaryGoal("");
    setBudgetBand("");
    setGeography("");
    setTimeline("");
    setMediaType("");
    setFormData({ name: "", email: "", phone: "", company: "", consent: false });
    setErrors({});
    setSuccess(false);
    setLeadSavedOnly(false);
    setSavedMessage("");
  };

  // Esc key closes modal
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && isOpen && step !== 5 && step !== 13) {
        handleClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, step]);



  // Listen to custom open triggers
  useEffect(() => {
    const handleOpen = (e) => {
      const intent = e.detail?.intent; // "brand" | "host"
      setIsOpen(true);
      if (intent === "brand") {
        setRole("brand");
        setStep(1);
      } else if (intent === "host") {
        setRole("host");
        setStep(11);
      } else {
        setRole("");
        setStep(0);
      }
    };

    window.addEventListener("open-lead-popup", handleOpen);
    return () => window.removeEventListener("open-lead-popup", handleOpen);
  }, []);

  const validateEmail = (email) => {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  };

  const validatePhone = (phone) => {
    return /^\d{10}$/.test(phone); // Indian 10-digit format
  };

  const handleRoleSelect = (selectedRole) => {
    setRole(selectedRole);
    if (selectedRole === "brand") {
      setStep(1);
    } else {
      setStep(11);
    }
  };

  const handleGoalToggle = (goal) => {
    if (goals.includes(goal)) {
      setGoals(goals.filter(g => g !== goal));
      if (primaryGoal === goal) setPrimaryGoal("");
    } else {
      setGoals([...goals, goal]);
      if (!primaryGoal) setPrimaryGoal(goal); // default primary
    }
  };

  // Submit profile details & trigger OTP creation
  const handleRegisterSubmit = async (e) => {
    e.preventDefault();
    const newErrors = {};

    if (!formData.name.trim()) newErrors.name = "Full name is required";
    if (!formData.company.trim()) newErrors.company = "Company/organization is required";
    
    if (!formData.email.trim()) {
      newErrors.email = "Work email is required";
    } else if (!validateEmail(formData.email)) {
      newErrors.email = "Please enter a valid work email";
    }

    if (!formData.phone.trim()) {
      newErrors.phone = "Phone number is required";
    } else if (!validatePhone(formData.phone)) {
      newErrors.phone = "Enter a valid 10-digit phone number";
    }

    if (!formData.consent) {
      newErrors.consent = "You must consent to our Privacy Policy and Terms.";
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    setLoading(true);
    setErrors({});

    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "register",
          name: formData.name,
          email: formData.email,
          phone: formData.phone,
          company: formData.company,
          role: role,
          consent: formData.consent,
          profileData: role === "brand" ? {
            niche,
            goals,
            primary_goal: primaryGoal,
            budget_band: budgetBand,
            geography,
            timeline
          } : {
            mediaType: mediaType || "OOH"
          }
        })
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setLeadSavedOnly(true);
        setSavedMessage(
          data.message ||
            (isAuthenticated
              ? "Your inquiry details have been saved! Our team will review your submission and reach out shortly."
              : "Your inquiry details have been saved! Complete email verification to create your OTZ account.")
        );
        setSuccess(true);
      } else {
        setErrors({ form: data.error || "Unable to save your onboarding details. Please try again." });
      }
    } catch (err) {
      setErrors({ form: "Server connection error." });
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  const niches = [
    "FMCG", "Fashion & Lifestyle", "Technology & SaaS", 
    "Real Estate & Infrastructure", "Healthcare & Wellness", "Automobiles",
    "Entertainment & Sports", "Finance & Insurance", "Food & Hospitality"
  ];

  const goalOptions = [
    { value: "awareness", label: "Brand Awareness" },
    { value: "app downloads", label: "App Downloads" },
    { value: "subscribers", label: "Subscribers" },
    { value: "orders", label: "Orders / Sales" },
    { value: "portal visits", label: "Portal Visits" },
    { value: "footfall", label: "Local Retail Footfall" }
  ];

  const priceBands = ["₹10K - ₹50K", "₹50K - ₹2L", "₹2L - ₹10L", "₹10L+"];
  const geographies = ["Mumbai", "Delhi-NCR", "Pan-India"];
  const timelines = ["Immediate", "1-3 Months", "3+ Months"];

  const mediaTypes = [
    { value: "TV", label: "Television (TV)" },
    { value: "Print", label: "Print Media" },
    { value: "Radio", label: "Radio spots" },
    { value: "OOH", label: "Out-of-Home (OOH)" },
    { value: "Digital", label: "Digital banners" },
    { value: "Influencer-Creator", label: "Influencers" },
    { value: "Event or Venue", label: "Events & Exhibitions" },
    { value: "Production partner", label: "Creative production" }
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto animate-fade-in no-print">
      {/* Dark scrim overlay */}
      <div
        className="fixed inset-0 bg-[#0B1E3B]/70 backdrop-blur-md transition-opacity duration-300"
        onClick={() => {
          if (step !== 5 && step !== 13) handleClose();
        }}
      ></div>

      {/* Floating Modal Panel */}
      <div
        className="relative w-full max-w-lg bg-[#0B162C] text-white rounded-2xl shadow-2xl z-10 p-6 sm:p-8 flex flex-col animate-scale-up border border-slate-800"
        style={{ borderRadius: "14px" }}
      >
        {/* Close button */}
        {step !== 5 && step !== 13 && (
          <button
            onClick={handleClose}
            className="absolute top-4 right-4 text-white hover:text-slate-300 p-2 rounded-lg hover:bg-slate-800/70 transition-colors z-20 cursor-pointer"
            aria-label="Close modal"
          >
            <MdiIcon name="close" className="text-xl" />
          </button>
        )}

        {/* Back navigation arrow */}
        {step > 0 && step !== 5 && step !== 13 && (
          <button
            onClick={() => {
              if (role === "brand") {
                setStep(step - 1);
              } else if (role === "host") {
                if (step === 11) setStep(0);
                else setStep(step - 1);
              }
            }}
            className="absolute top-4 left-4 text-white hover:text-[#F95716] p-2 rounded-lg hover:bg-slate-800/70 transition-colors z-20 cursor-pointer flex items-center gap-1 text-xs font-bold"
          >
            <MdiIcon name="arrow-left" /> Back
          </button>
        )}

        {/* Success Sweep state */}
        {success ? (
          <div className="flex flex-col items-center justify-center py-8 text-center space-y-4 animate-fade-in">
            <div className="w-16 h-16 bg-emerald-500/15 text-emerald-400 rounded-full flex items-center justify-center text-3xl border border-emerald-500/30 animate-sweep-green">
              <MdiIcon name="check-bold" />
            </div>
            <h3 className="text-2xl font-bold text-white font-display">
              {leadSavedOnly ? "Inquiry Details Saved" : "Onboarding Completed"}
            </h3>
            <p className="text-xs text-slate-400 leading-relaxed max-w-sm">
              {leadSavedOnly
                ? isAuthenticated
                  ? "Your inquiry details have been saved! Our team will review your submission and reach out shortly."
                  : savedMessage ||
                    "Your inquiry details have been saved! Complete email verification to create your OTZ account."
                : "Your verified account has been configured. Routing you to your goal-matched panel..."}
            </p>
            {leadSavedOnly && (
              <div className="w-full pt-2 space-y-2.5">
                {showGuestAccountCta && (
                  <button
                    type="button"
                    onClick={() => {
                      const selectedRole = role === "host" ? "host" : "brand";
                      const savedEmail = formData.email || "";
                      handleClose();
                      window.dispatchEvent(
                        new CustomEvent("open-auth-modal", {
                          detail: { mode: "signup", role: selectedRole, email: savedEmail },
                        })
                      );
                    }}
                    className="w-full h-11 rounded-lg bg-[#F95716] hover:bg-[#E0480B] text-white font-bold text-xs transition-colors shadow-md focus:outline-none focus:ring-2 focus:ring-[#F95716]/60 cursor-pointer"
                  >
                    Verify Email &amp; Create Account
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleClose}
                  className={
                    showGuestAccountCta
                      ? "w-full py-2.5 text-xs font-bold text-slate-300 hover:text-white rounded-lg bg-[#132240] border border-slate-700 hover:bg-slate-800 transition-colors cursor-pointer"
                      : "w-full h-11 rounded-lg bg-[#F95716] hover:bg-[#E0480B] text-white font-bold text-xs transition-colors shadow-md focus:outline-none focus:ring-2 focus:ring-[#F95716]/60 cursor-pointer"
                  }
                >
                  Done
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-6 pt-2">
            
            {/* Step 0: Intent Role Selection (Section 3.2 & Mockup screenshot) */}
            {step === 0 && (
              <div className="space-y-6 text-left">
                <div className="space-y-1">
                  <h2 className="text-2xl font-black text-white font-display">What brings you to OTZ?</h2>
                  <p className="text-xs text-slate-400 font-semibold">
                    Pick a side of the marketplace &mdash; you can switch anytime.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Brand Intent Card */}
                  <button
                    onClick={() => handleRoleSelect("brand")}
                    className="p-5 rounded-2xl border-2 border-[#F95716] bg-[#132240] hover:bg-slate-800/80 text-left flex flex-col justify-between h-48 cursor-pointer transition-colors shadow-md focus:outline-none"
                  >
                    <div className="h-10 w-10 rounded-xl bg-[#F95716]/15 text-[#F95716] flex items-center justify-center text-lg">
                      <MdiIcon name="bullseye-arrow" />
                    </div>
                    
                    <div className="space-y-1 mt-3">
                      <h4 className="text-sm font-bold text-white uppercase tracking-wider font-display">I&apos;m a Brand</h4>
                      <p className="text-[11px] text-slate-400 leading-normal font-medium">
                        I want to plan, buy and measure media against a goal.
                      </p>
                    </div>

                    <div className="text-xs font-bold text-[#F95716] mt-2 flex items-center gap-1">
                      Start with your niche &rarr;
                    </div>
                  </button>

                  {/* Host Intent Card */}
                  <button
                    onClick={() => handleRoleSelect("host")}
                    className="p-5 rounded-2xl border border-slate-700/80 bg-[#132240] hover:border-slate-600 hover:bg-slate-800/80 text-left flex flex-col justify-between h-48 cursor-pointer transition-colors focus:outline-none"
                  >
                    <div className="h-10 w-10 rounded-xl bg-slate-800 text-slate-300 flex items-center justify-center text-lg">
                      <MdiIcon name="office-building" />
                    </div>
                    
                    <div className="space-y-1 mt-3">
                      <h4 className="text-sm font-bold text-white uppercase tracking-wider font-display">I&apos;m a Host</h4>
                      <p className="text-[11px] text-slate-400 leading-normal font-medium">
                        I own media, events or audiences and want brand demand.
                      </p>
                    </div>

                    <div className="text-xs font-bold text-[#F95716] mt-2 flex items-center gap-1">
                      List your zone &rarr;
                    </div>
                  </button>
                </div>

                <div className="text-center pt-2">
                  <button
                    onClick={handleClose}
                    className="text-xs font-bold text-slate-400 hover:text-white transition-colors cursor-pointer bg-transparent border-none focus:outline-none"
                  >
                    Skip for now &mdash; browse the marketplace freely
                  </button>
                </div>
              </div>
            )}

            {/* BRAND FLOW */}
            {/* Step 1: Brand Niche Selection (Section 3.3) */}
            {step === 1 && (
              <div className="space-y-4 text-left pt-4">
                <div>
                  <h3 className="text-xl font-bold text-white font-display">1. Select Brand Niche</h3>
                  <p className="text-xs font-medium text-slate-400 mt-1">Which industry niche describes your brand?</p>
                </div>
                <div className="grid grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-1">
                  {niches.map((n) => {
                    const isSelected = niche === n;
                    return (
                      <button
                        type="button"
                        key={n}
                        onClick={() => {
                          setNiche(n);
                          setStep(2);
                        }}
                        className={`p-3.5 rounded-lg text-sm font-medium text-left transition-colors cursor-pointer ${
                          isSelected
                            ? "border-2 border-[#F95716] bg-[#F95716]/15 text-white font-bold"
                            : "border border-slate-700/80 bg-[#132240] text-slate-200 hover:border-slate-500 hover:bg-slate-800"
                        }`}
                      >
                        {n}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Step 2: Brand Goals Selection (Section 3.3) */}
            {step === 2 && (
              <div className="space-y-4 pt-4">
                <div>
                  <h3 className="text-xl font-bold text-white font-display">2. Objectives &amp; Primary Goal</h3>
                  <p className="text-xs text-slate-400 mt-0.5">Toggle objectives (multi-select) and choose one primary goal.</p>
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    {goalOptions.map((opt) => {
                      const isSelected = goals.includes(opt.value);
                      return (
                        <button
                          type="button"
                          key={opt.value}
                          onClick={() => handleGoalToggle(opt.value)}
                          className={`px-3 py-2 rounded-full border text-xs font-bold transition-colors cursor-pointer ${
                            isSelected
                              ? "border-[#F95716] bg-[#F95716] text-white shadow-sm"
                              : "border-slate-700/80 bg-[#132240] text-slate-300 hover:bg-slate-800 hover:text-white"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  {goals.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-slate-800">
                      <label className="block text-xs uppercase font-bold text-slate-300">Set Primary Goal</label>
                      <select
                        value={primaryGoal}
                        onChange={(e) => setPrimaryGoal(e.target.value)}
                        className="w-full h-11 px-3 border border-slate-700/80 bg-[#132240] text-white rounded-lg focus:outline-none focus:border-[#F95716] focus:ring-1 focus:ring-[#F95716] text-sm font-semibold"
                      >
                        {goals.map((g) => {
                          const opt = goalOptions.find(o => o.value === g);
                          return (
                            <option key={g} value={g}>{opt?.label}</option>
                          );
                        })}
                      </select>
                    </div>
                  )}
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    disabled={goals.length === 0}
                    onClick={() => setStep(3)}
                    className="h-10 px-5 rounded-lg bg-[#F95716] hover:bg-[#E0480B] text-white font-bold text-xs flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span>Next step</span> <MdiIcon name="arrow-right" />
                  </button>
                </div>
              </div>
            )}

            {/* Step 3: Brand Metadata Selection (Section 3.3) */}
            {step === 3 && (
              <div className="space-y-4 pt-4">
                <div>
                  <h3 className="text-xl font-bold text-white font-display">3. Budget &amp; Geography</h3>
                  <p className="text-xs text-slate-400 mt-0.5">Help us route relevant packages by adding boundaries.</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-300 uppercase">Budget Band</label>
                    <select
                      value={budgetBand}
                      onChange={(e) => setBudgetBand(e.target.value)}
                      className="w-full h-11 px-3 border border-slate-700/80 bg-[#132240] text-white rounded-lg focus:outline-none focus:border-[#F95716] focus:ring-1 focus:ring-[#F95716] text-sm"
                    >
                      <option value="">Select budget...</option>
                      {priceBands.map(b => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-bold text-slate-300 uppercase">Target City</label>
                    <select
                      value={geography}
                      onChange={(e) => setGeography(e.target.value)}
                      className="w-full h-11 px-3 border border-slate-700/80 bg-[#132240] text-white rounded-lg focus:outline-none focus:border-[#F95716] focus:ring-1 focus:ring-[#F95716] text-sm"
                    >
                      <option value="">Select location...</option>
                      {geographies.map(g => (
                        <option key={g} value={g}>{g}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-bold text-slate-300 uppercase">Campaign Timeline</label>
                  <div className="grid grid-cols-3 gap-2">
                    {timelines.map(t => (
                      <button
                        type="button"
                        key={t}
                        onClick={() => setTimeline(t)}
                        className={`p-2.5 rounded-lg border text-xs font-bold text-center transition-colors cursor-pointer ${
                          timeline === t
                            ? "border-[#F95716] bg-[#F95716]/15 text-[#F95716]"
                            : "border-slate-700/80 bg-[#132240] text-slate-300 hover:bg-slate-800 hover:text-white"
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    onClick={() => setStep(4)}
                    className="h-10 px-5 rounded-lg bg-[#F95716] hover:bg-[#E0480B] text-white font-bold text-xs flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <span>Contact Info</span> <MdiIcon name="arrow-right" />
                  </button>
                </div>
              </div>
            )}

            {/* HOST FLOW */}
            {/* Step 11: Host Media Type Selection (Section 3.5) */}
            {step === 11 && (
              <div className="space-y-4 text-left pt-4">
                <div>
                  <h3 className="text-xl font-bold text-white font-display">1. Select Inventory Media Type</h3>
                  <p className="text-xs font-medium text-slate-400 mt-1">Which primary media type describes your supply?</p>
                </div>
                <div className="grid grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-1">
                  {mediaTypes.map((opt) => {
                    const isSelected = mediaType === opt.value;
                    return (
                      <button
                        type="button"
                        key={opt.value}
                        onClick={() => {
                          setMediaType(opt.value);
                          setStep(12);
                        }}
                        className={`p-3.5 rounded-lg text-sm font-medium text-left transition-colors cursor-pointer ${
                          isSelected
                            ? "border-2 border-[#F95716] bg-[#F95716]/15 text-white font-bold"
                            : "border border-slate-700/80 bg-[#132240] text-slate-200 hover:border-slate-500 hover:bg-slate-800"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* REGISTRATION FORM (Steps 4 & 12 - Section 2.2) */}
            {(step === 4 || step === 12) && (
              <div className="space-y-4 text-left pt-4">
                <div>
                  <h3 className="text-xl font-bold text-white font-display">
                    Share Your {role === "brand" ? "Brand" : "Media Owner"} Details
                  </h3>
                  <p className="text-xs font-medium text-slate-400 mt-0.5">
                    Submit your details to connect with the OTZ team, then verify your email to create your account.
                  </p>
                </div>

                <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-300 uppercase mb-1">Full Name</label>
                      <input
                        type="text"
                        value={formData.name}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                        placeholder="Sanskar"
                        className={`w-full h-10 px-3.5 rounded-lg bg-[#132240] border text-white placeholder-slate-500 text-sm transition-colors focus:outline-none focus:ring-1 ${
                          errors.name
                            ? "border-red-500/80 focus:border-red-400 focus:ring-red-400"
                            : "border-slate-700/80 focus:border-[#F95716] focus:ring-[#F95716]"
                        }`}
                      />
                      {errors.name && <p className="text-[10px] text-red-400 font-bold mt-0.5">{errors.name}</p>}
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-300 uppercase mb-1">Company / Organization</label>
                      <input
                        type="text"
                        value={formData.company}
                        onChange={(e) => setFormData({ ...formData, company: e.target.value })}
                        placeholder="Ad Company"
                        className={`w-full h-10 px-3.5 rounded-lg bg-[#132240] border text-white placeholder-slate-500 text-sm transition-colors focus:outline-none focus:ring-1 ${
                          errors.company
                            ? "border-red-500/80 focus:border-red-400 focus:ring-red-400"
                            : "border-slate-700/80 focus:border-[#F95716] focus:ring-[#F95716]"
                        }`}
                      />
                      {errors.company && <p className="text-[10px] text-red-400 font-bold mt-0.5">{errors.company}</p>}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-300 uppercase mb-1">Work Email</label>
                    <input
                      type="email"
                      value={formData.email}
                      onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                      placeholder="test@otz.com"
                      className={`w-full h-10 px-3.5 rounded-lg bg-[#132240] border text-white placeholder-slate-500 text-sm transition-colors focus:outline-none focus:ring-1 ${
                        errors.email
                          ? "border-red-500/80 focus:border-red-400 focus:ring-red-400"
                          : "border-slate-700/80 focus:border-[#F95716] focus:ring-[#F95716]"
                      }`}
                    />
                    {errors.email && <p className="text-[10px] text-red-400 font-bold mt-0.5">{errors.email}</p>}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-300 uppercase mb-1">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      value={formData.phone}
                      onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                      placeholder="9999999999"
                      className={`w-full h-10 px-3.5 rounded-lg bg-[#132240] border text-white placeholder-slate-500 text-sm transition-colors focus:outline-none focus:ring-1 ${
                        errors.phone
                          ? "border-red-500/80 focus:border-red-400 focus:ring-red-400"
                          : "border-slate-700/80 focus:border-[#F95716] focus:ring-[#F95716]"
                      }`}
                    />
                    {errors.phone && <p className="text-[10px] text-red-400 font-bold mt-0.5">{errors.phone}</p>}
                  </div>

                  <div className="pt-1">
                    <div className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        id="register-consent"
                        checked={formData.consent}
                        onChange={(e) => setFormData({ ...formData, consent: e.target.checked })}
                        className="h-4 w-4 rounded border-slate-700 bg-[#132240] text-[#F95716] accent-[#F95716] focus:ring-[#F95716] mt-0.5 cursor-pointer"
                      />
                      <label htmlFor="register-consent" className="text-xs text-slate-400 leading-relaxed cursor-pointer font-semibold">
                        I explicitly consent to Own The Zone&apos;s{" "}
                        <a href="/about#privacy" target="_blank" className="text-[#F95716] hover:underline">Privacy Policy</a>{" "}
                        and{" "}
                        <a href="/about#terms" target="_blank" className="text-[#F95716] hover:underline">Terms of Service</a>.
                      </label>
                    </div>
                    {errors.consent && <p className="text-[10px] text-red-400 font-bold mt-1">{errors.consent}</p>}
                  </div>

                  {errors.form && (
                    <p className="text-xs text-red-300 font-bold flex items-center gap-1.5 bg-red-500/10 border border-red-500/30 p-2.5 rounded-lg">
                      <MdiIcon name="alert-circle-outline" className="text-red-400 shrink-0" /> {errors.form}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full h-11 rounded-lg bg-[#F95716] hover:bg-[#E0480B] text-white font-bold text-sm transition-colors shadow-lg focus:outline-none focus:ring-2 focus:ring-[#F95716]/60 mt-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {loading ? (
                      <span>Saving Details...</span>
                    ) : (
                      <>
                        <MdiIcon name="send-outline" />
                        <span>Submit Inquiry Details</span>
                      </>
                    )}
                  </button>
                </form>
              </div>
            )}

          </div>
        )}
      </div>
    </div>
  );
}
