"use client";

import React, { useState, useMemo } from "react";
import { X, Plus, Search } from "lucide-react";

export default function MultiSelectChips({
  label,
  required = false,
  options = [],
  selected = [],
  onChange,
  placeholder = "Search or add custom...",
  allowCustom = true,
  maxItems = 30,
  helperText = "",
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const selectedSet = useMemo(
    () => new Set((selected || []).map((s) => String(s).trim().toLowerCase())),
    [selected]
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (options || []).filter((opt) => {
      const clean = String(opt).trim();
      if (!clean || selectedSet.has(clean.toLowerCase())) return false;
      return !q || clean.toLowerCase().includes(q);
    });
  }, [options, query, selectedSet]);

  const trimmedQuery = query.trim();
  const canAddCustom =
    allowCustom &&
    trimmedQuery.length >= 2 &&
    !selectedSet.has(trimmedQuery.toLowerCase()) &&
    !(options || []).some((o) => String(o).trim().toLowerCase() === trimmedQuery.toLowerCase());

  const addItem = (val) => {
    const clean = String(val || "").trim();
    if (!clean || selectedSet.has(clean.toLowerCase())) return;
    if ((selected || []).length >= maxItems) return;
    onChange([...(selected || []), clean]);
    setQuery("");
  };

  const removeItem = (val) => {
    onChange((selected || []).filter((item) => item !== val));
  };

  return (
    <div className="space-y-2">
      {label && (
        <label className="block text-xs font-bold text-[var(--text-secondary)] uppercase">
          {label} {required ? "*" : ""}
        </label>
      )}

      {/* Selected Chips */}
      {Array.isArray(selected) && selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((item) => (
            <span
              key={item}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FF5A1F]/15 border border-[#FF5A1F]/40 text-xs font-semibold text-white"
            >
              <span>{item}</span>
              <button
                type="button"
                onClick={() => removeItem(item)}
                aria-label={`Remove ${item}`}
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Search & Add Input */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 180)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && trimmedQuery) {
              e.preventDefault();
              if (filteredOptions.length > 0 && !canAddCustom) {
                addItem(filteredOptions[0]);
              } else if (canAddCustom || filteredOptions.length === 0) {
                addItem(trimmedQuery);
              }
            }
          }}
          placeholder={placeholder}
          className="w-full h-10 pl-9 pr-20 rounded-xl bg-[#0B1E3B] border border-white/15 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF5A1F]"
        />
        {canAddCustom && (
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              addItem(trimmedQuery);
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FF5A1F] text-[#0B1E3B] text-[11px] font-bold cursor-pointer"
          >
            <Plus className="w-3 h-3" /> Add
          </button>
        )}

        {open && (filteredOptions.length > 0 || canAddCustom) && (
          <div className="absolute z-30 mt-1 w-full max-h-48 overflow-y-auto rounded-xl bg-[#0B1E3B] border border-white/15 shadow-2xl p-1.5 space-y-0.5">
            {filteredOptions.map((opt) => (
              <button
                key={opt}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  addItem(opt);
                }}
                className="w-full text-left px-3 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                {opt}
              </button>
            ))}
            {canAddCustom && (
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  addItem(trimmedQuery);
                }}
                className="w-full text-left px-3 py-1.5 rounded-lg text-xs font-semibold text-[#FF5A1F] hover:bg-[#FF5A1F]/10 cursor-pointer flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Add &ldquo;{trimmedQuery}&rdquo;
              </button>
            )}
          </div>
        )}
      </div>

      {helperText && <p className="text-[11px] text-slate-400">{helperText}</p>}
    </div>
  );
}
