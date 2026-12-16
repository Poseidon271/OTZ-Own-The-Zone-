import { isValidUuid } from "@/lib/env";

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Enriches inquiry rows with missing contact fields from `public.profiles`
 * using the inquiry's `user_id` foreign key.
 *
 * - Never overwrites existing non-empty contact fields on the inquiry row.
 * - Supports guest rows (`user_id === null`) without modification.
 * - Fails open (returns original rows) if the profile lookup fails.
 */
export async function enrichInquiriesWithProfileContacts(
  supabase,
  rows,
  fieldMap = {
    name: "name",
    email: "email",
    phone: "phone",
    company: "company_name",
  }
) {
  if (!supabase || !Array.isArray(rows) || rows.length === 0) {
    return Array.isArray(rows) ? rows : [];
  }

  const userIdsNeedingLookup = new Set();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const uid = typeof row.user_id === "string" ? row.user_id.trim() : "";
    if (!uid || !isValidUuid(uid)) continue;

    const missingName = fieldMap.name && !isNonEmptyString(row[fieldMap.name]);
    const missingEmail = fieldMap.email && !isNonEmptyString(row[fieldMap.email]);
    const missingPhone = fieldMap.phone && !isNonEmptyString(row[fieldMap.phone]);
    const missingCompany = fieldMap.company && !isNonEmptyString(row[fieldMap.company]);

    if (missingName || missingEmail || missingPhone || missingCompany) {
      userIdsNeedingLookup.add(uid);
    }
  }

  if (userIdsNeedingLookup.size === 0) {
    return rows;
  }

  const profileById = new Map();
  try {
    const ids = Array.from(userIdsNeedingLookup);
    const { data: profiles, error } = await supabase
      .from("profiles")
      .select("id, name, email, phone, company")
      .in("id", ids);

    if (error || !Array.isArray(profiles)) {
      return rows;
    }

    for (const prof of profiles) {
      if (prof?.id) {
        profileById.set(prof.id, prof);
      }
    }
  } catch {
    return rows;
  }

  if (profileById.size === 0) {
    return rows;
  }

  return rows.map((row) => {
    if (!row || typeof row !== "object") return row;
    const uid = typeof row.user_id === "string" ? row.user_id.trim() : "";
    const prof = uid ? profileById.get(uid) : null;
    if (!prof) return row;

    const patched = { ...row };
    if (fieldMap.name && !isNonEmptyString(patched[fieldMap.name]) && isNonEmptyString(prof.name)) {
      patched[fieldMap.name] = prof.name.trim();
    }
    if (fieldMap.email && !isNonEmptyString(patched[fieldMap.email]) && isNonEmptyString(prof.email)) {
      patched[fieldMap.email] = prof.email.trim().toLowerCase();
    }
    if (fieldMap.phone && !isNonEmptyString(patched[fieldMap.phone]) && isNonEmptyString(prof.phone)) {
      patched[fieldMap.phone] = prof.phone.trim();
    }
    if (
      fieldMap.company &&
      !isNonEmptyString(patched[fieldMap.company]) &&
      isNonEmptyString(prof.company)
    ) {
      patched[fieldMap.company] = prof.company.trim();
    }

    return patched;
  });
}
