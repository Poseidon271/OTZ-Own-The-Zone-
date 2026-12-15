"use client";

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { useAuth } from "@/context/AuthContext";

const BagContext = createContext();
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GUEST_CART_KEY = "otz_guest_cart";
const LEGACY_CART_KEYS = ["otz_bag", "otz_media_cart"];
const MAX_CART_ITEMS = 200;
const MIGRATION_CHUNK_SIZE = 50;

function readGuestCartFromStorage() {
  if (typeof window === "undefined") return [];
  try {
    const raw =
      localStorage.getItem(GUEST_CART_KEY) ||
      localStorage.getItem("otz_bag") ||
      localStorage.getItem("otz_media_cart");
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const deduped = new Map();
    for (const entry of parsed) {
      if (!entry || !entry.id) continue;
      const item = normalizeCartItem(entry, entry.duration);
      const key = `${item.id}\u0000${item.specs || ""}`;
      if (!deduped.has(key)) {
        deduped.set(key, item);
      }
    }
    return Array.from(deduped.values());
  } catch {
    return [];
  }
}

function writeGuestCartToStorage(items) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(GUEST_CART_KEY, JSON.stringify(items));
    for (const k of LEGACY_CART_KEYS) {
      localStorage.removeItem(k);
    }
  } catch (e) {
    console.error("Failed to sync guest cart to localStorage", e);
  }
}

function clearGuestCartStorage() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(GUEST_CART_KEY);
    for (const k of LEGACY_CART_KEYS) {
      localStorage.removeItem(k);
    }
  } catch {}
}

function normalizeCartItem(item, targetDuration) {
  const publicationName = item.name || item.title || "Publication";
  const parsedDuration = parseInt(targetDuration || item.duration || 1, 10);
  const safeDuration = Number.isInteger(parsedDuration) && parsedDuration > 0 ? parsedDuration : 1;

  const safePrice =
    typeof item.price === "number"
      ? item.price
      : typeof item.minimumSpend === "number"
      ? item.minimumSpend
      : 0;
  const rawRateStatus =
    typeof item.rateCardStatus === "string" ? item.rateCardStatus.trim().toLowerCase() : "";
  const rateCardStatus = rawRateStatus || (safePrice > 0 ? "available" : "on_request");
  const rateConfirmed =
    typeof item.rateConfirmed === "boolean"
      ? item.rateConfirmed
      : rateCardStatus === "available" && safePrice > 0;

  return {
    id: String(item.id),
    title: item.title || `${publicationName} Advertising`,
    name: publicationName,
    price: safePrice,
    dailyRate: item.dailyRate || item.minimumSpend || item.price || 0,
    duration: safeDuration,
    reach:
      item.reach ||
      (item.audienceReach ? `${item.audienceReach} Readers` : "Verified Readership"),
    location:
      typeof item.location === "object"
        ? `${item.location.city}${item.location.region ? ` • ${item.location.region}` : ""}`
        : item.location || "National",
    image: item.image || item.coverImage || item.logo || "",
    logo: item.logo || item.coverImage || item.image || "",
    category: item.category || "General Interest",
    subCategory:
      item.subCategory || (item.mediaType === "Magazine" ? "Magazine" : "Newspaper"),
    mediaType:
      item.mediaType ||
      (item.subCategory?.toLowerCase() === "magazine" ? "Magazine" : "Newspaper"),
    channelDomain: item.channelDomain || "Print Media",
    specs:
      typeof item.specs === "string"
        ? item.specs
        : Array.isArray(item.adOptions) && item.adOptions.length > 0
        ? String(item.adOptions[0])
        : "",
    frequency: item.frequency || "Regular Edition",
    languages: Array.isArray(item.languages) ? item.languages : [],
    rateCardStatus,
    rateConfirmed,
  };
}

export function BagProvider({ children }) {
  const { user, loading: authLoading } = useAuth();
  const [bag, setBag] = useState([]);
  const [isMounted, setIsMounted] = useState(false);
  const [isBagOpen, setIsBagOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [toast, setToast] = useState(null);

  const requestEpochRef = useRef(0);
  const prevAuthUserIdRef = useRef(null);
  const activeAuthUserIdRef = useRef(null);
  const mutationQueueRef = useRef(Promise.resolve());
  const isMountedRef = useRef(true);
  const bagRef = useRef([]);

  const replaceBagState = useCallback((nextItems) => {
    const normalizedList = Array.isArray(nextItems) ? nextItems : [];
    bagRef.current = normalizedList;
    setBag(normalizedList);
  }, []);

  const authUserId =
    user && typeof user.id === "string" && UUID_REGEX.test(user.id.trim())
      ? user.id.trim()
      : null;
  const isAuthenticatedUuidUser = Boolean(authUserId);

  useEffect(() => {
    isMountedRef.current = true;
    queueMicrotask(() => {
      if (isMountedRef.current) {
        setIsMounted(true);
      }
    });
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Toast auto-dismiss
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => {
      setToast(null);
    }, 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  const showToast = useCallback((message, type = "success") => {
    if (!isMountedRef.current) return;
    setToast({ id: Date.now(), message, type });
  }, []);

  const isStillActiveUser = useCallback((expectedUserId) => {
    return isMountedRef.current && activeAuthUserIdRef.current === expectedUserId;
  }, []);

  const fetchServerCart = useCallback(async (signal) => {
    const res = await fetch("/api/cart", {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      signal,
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }, []);

  const reconcileServerCart = useCallback(
    async (expectedUserId, signal) => {
      try {
        const { res, data } = await fetchServerCart(signal);
        if (!isStillActiveUser(expectedUserId)) return null;
        if (res.ok && Array.isArray(data.items)) {
          replaceBagState(data.items);
          return data.items;
        }
        if (res.status === 401 || res.status === 403) {
          replaceBagState([]);
        }
      } catch (err) {
        if (err?.name !== "AbortError") {
          console.error("Cart reconciliation failed:", err);
        }
      }
      return null;
    },
    [fetchServerCart, isStillActiveUser, replaceBagState]
  );

  // Per-user serialized mutation queue (prevents concurrent write races & never deadlocks)
  const enqueueAuthTask = useCallback(
    (expectedUserId, taskFn) => {
      const nextPromise = mutationQueueRef.current
        .catch(() => {})
        .then(async () => {
          if (!isStillActiveUser(expectedUserId)) {
            return { success: false, error: "Session changed." };
          }
          setIsSyncing(true);
          try {
            return await taskFn();
          } finally {
            if (isStillActiveUser(expectedUserId)) {
              setIsSyncing(false);
            }
          }
        });

      mutationQueueRef.current = nextPromise;
      return nextPromise;
    },
    [isStillActiveUser]
  );

  // Authoritative session/cart synchronization (guest <-> authenticated, account switching, logout)
  useEffect(() => {
    if (!isMounted || authLoading) return;

    const epoch = ++requestEpochRef.current;
    const controller = new AbortController();
    const previousUserId = prevAuthUserIdRef.current;
    activeAuthUserIdRef.current = authUserId;

    // Case 1: Guest session (or logged out)
    if (!authUserId) {
      prevAuthUserIdRef.current = null;
      queueMicrotask(() => {
        if (controller.signal.aborted || epoch !== requestEpochRef.current || !isMountedRef.current) {
          return;
        }
        if (previousUserId !== null) {
          // Logged out from an authenticated account: wipe in-memory and shared storage
          replaceBagState([]);
          clearGuestCartStorage();
        } else {
          replaceBagState(readGuestCartFromStorage());
        }
        setIsSyncing(false);
      });
      return () => {
        controller.abort();
      };
    }

    // Case 2: Authenticated UUID user
    const isAccountSwitch = previousUserId !== null && previousUserId !== authUserId;
    if (isAccountSwitch) {
      // Never display or merge previous user's cart into another user's account
      clearGuestCartStorage();
      queueMicrotask(() => {
        if (!controller.signal.aborted && epoch === requestEpochRef.current && isMountedRef.current) {
          replaceBagState([]);
        }
      });
    }
    prevAuthUserIdRef.current = authUserId;

    const expectedUserId = authUserId;
    enqueueAuthTask(expectedUserId, async () => {
      if (controller.signal.aborted || !isStillActiveUser(expectedUserId)) return;

      const guestItems = previousUserId === null ? readGuestCartFromStorage() : [];

      if (guestItems.length > 0) {
        // Fetch server cart first so we deduplicate & respect 200-item capacity accurately
        const { res: initRes, data: initData } = await fetchServerCart(controller.signal);
        if (controller.signal.aborted || !isStillActiveUser(expectedUserId)) return;

        if (!initRes.ok || !Array.isArray(initData.items)) {
          // Preserve guest cart if server is unreachable
          if (initRes.status === 401 || initRes.status === 403) {
            replaceBagState([]);
          }
          return;
        }

        const serverItems = initData.items;
        const serverKeys = new Set(serverItems.map((s) => `${s.id}\u0000${s.specs || ""}`));
        const newGuestItems = guestItems.filter(
          (g) => !serverKeys.has(`${g.id}\u0000${g.specs || ""}`)
        );

        const availableCapacity = Math.max(0, MAX_CART_ITEMS - serverItems.length);
        const itemsToMigrate = newGuestItems.slice(0, availableCapacity);
        const excessItems = newGuestItems.slice(availableCapacity);

        let allChunksSucceeded = true;
        for (let i = 0; i < itemsToMigrate.length; i += MIGRATION_CHUNK_SIZE) {
          if (controller.signal.aborted || !isStillActiveUser(expectedUserId)) return;
          const chunk = itemsToMigrate.slice(i, i + MIGRATION_CHUNK_SIZE);
          try {
            const mergeRes = await fetch("/api/cart", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              signal: controller.signal,
              body: JSON.stringify({ items: chunk }),
            });
            if (!mergeRes.ok) {
              allChunksSucceeded = false;
              break;
            }
          } catch (err) {
            if (err?.name === "AbortError") return;
            allChunksSucceeded = false;
            break;
          }
        }

        if (controller.signal.aborted || !isStillActiveUser(expectedUserId)) return;

        const { res: finalRes, data: finalData } = await fetchServerCart(controller.signal);
        if (controller.signal.aborted || !isStillActiveUser(expectedUserId)) return;

        if (finalRes.ok && Array.isArray(finalData.items)) {
          replaceBagState(finalData.items);
          if (allChunksSucceeded && excessItems.length === 0) {
            clearGuestCartStorage();
          } else if (!allChunksSucceeded) {
            // Preserve unmigrated guest items for safe retry
            const finalKeys = new Set(finalData.items.map((s) => `${s.id}\u0000${s.specs || ""}`));
            const remaining = guestItems.filter((g) => !finalKeys.has(`${g.id}\u0000${g.specs || ""}`));
            writeGuestCartToStorage(remaining);
            showToast(
              "Some guest cart items could not be synced yet and were kept locally.",
              "info"
            );
          } else if (excessItems.length > 0) {
            writeGuestCartToStorage(excessItems);
            showToast(
              `Cart reached the ${MAX_CART_ITEMS}-item limit; ${excessItems.length} guest items were kept locally.`,
              "info"
            );
          }
        } else {
          replaceBagState(serverItems);
        }
        return;
      }

      // No guest items to merge: hydrate directly from server
      await reconcileServerCart(expectedUserId, controller.signal);
    });

    return () => {
      controller.abort();
    };
  }, [
    isMounted,
    authLoading,
    authUserId,
    enqueueAuthTask,
    fetchServerCart,
    reconcileServerCart,
    replaceBagState,
    isStillActiveUser,
    showToast,
  ]);

  const addToBag = useCallback(
    async (item, targetDuration) => {
      if (!item?.id) {
        return { success: false, error: "Invalid listing item." };
      }
      const cartItem = normalizeCartItem(item, targetDuration);
      const publicationName = cartItem.name;

      if (!isAuthenticatedUuidUser) {
        const prevBag = bagRef.current;
        const alreadyExists = prevBag.some(
          (b) => b.id === cartItem.id && b.specs === cartItem.specs
        );
        if (alreadyExists) {
          showToast(`${publicationName} is already in your cart`, "info");
          return { success: true, alreadyInCart: true };
        }
        if (prevBag.length >= MAX_CART_ITEMS) {
          const msg = `Cart cannot exceed ${MAX_CART_ITEMS} items.`;
          showToast(msg, "info");
          return { success: false, error: msg };
        }
        const next = [...prevBag, cartItem];
        replaceBagState(next);
        writeGuestCartToStorage(next);
        showToast(`Added ${publicationName} to cart`, "success");
        return { success: true, alreadyInCart: false };
      }

      const expectedUserId = authUserId;
      return enqueueAuthTask(expectedUserId, async () => {
        let uncertainFailure = false;
        let result = { success: false, error: "Unable to save item to cart." };
        try {
          const res = await fetch("/api/cart", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({
              listing_id: cartItem.id,
              specs: cartItem.specs,
              duration: cartItem.duration,
              listing_data: cartItem,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!isStillActiveUser(expectedUserId)) {
            return { success: false, error: "Session changed." };
          }

          if (res.ok && Array.isArray(data.items)) {
            replaceBagState(data.items);
            const alreadyInCart = data.addedCount === 0;
            showToast(
              alreadyInCart
                ? `${publicationName} is already in your cart`
                : `Added ${publicationName} to cart`,
              alreadyInCart ? "info" : "success"
            );
            result = { success: true, alreadyInCart };
          } else {
            if (res.status >= 500) uncertainFailure = true;
            const errMsg = data.error || "Unable to save item to cart.";
            showToast(errMsg, "info");
            result = { success: false, error: errMsg };
          }
        } catch {
          uncertainFailure = true;
          const errMsg = "Network error saving item to cart.";
          showToast(errMsg, "info");
          result = { success: false, error: errMsg };
        }

        if (uncertainFailure && isStillActiveUser(expectedUserId)) {
          await reconcileServerCart(expectedUserId);
        }
        return result;
      });
    },
    [isAuthenticatedUuidUser, authUserId, enqueueAuthTask, isStillActiveUser, reconcileServerCart, replaceBagState, showToast]
  );

  const addItemsToBag = useCallback(
    async (items, targetDuration) => {
      if (!Array.isArray(items) || items.length === 0) return;
      const normalized = items.filter((i) => i && i.id).map((i) => normalizeCartItem(i, targetDuration));
      if (normalized.length === 0) return;

      if (!isAuthenticatedUuidUser) {
        const prevBag = bagRef.current;
        const existingKeys = new Set(prevBag.map((b) => `${b.id}\u0000${b.specs || ""}`));
        const uniqueIncoming = [];
        const seenIncoming = new Set();
        for (const item of normalized) {
          const key = `${item.id}\u0000${item.specs || ""}`;
          if (!existingKeys.has(key) && !seenIncoming.has(key)) {
            seenIncoming.add(key);
            uniqueIncoming.push(item);
          }
        }

        if (uniqueIncoming.length === 0) {
          showToast("Selected items are already in your cart", "info");
          return;
        }

        const remainingCapacity = Math.max(0, MAX_CART_ITEMS - prevBag.length);
        if (remainingCapacity === 0) {
          showToast(`Cart cannot exceed ${MAX_CART_ITEMS} items.`, "info");
          return;
        }

        const toAdd = uniqueIncoming.slice(0, remainingCapacity);
        const next = [...prevBag, ...toAdd];
        replaceBagState(next);
        writeGuestCartToStorage(next);
        if (toAdd.length < uniqueIncoming.length) {
          showToast(
            `Added ${toAdd.length} items; cart reached the ${MAX_CART_ITEMS}-item limit.`,
            "info"
          );
        } else {
          showToast(`Added ${toAdd.length} items to cart`, "success");
        }
        return;
      }

      const expectedUserId = authUserId;
      await enqueueAuthTask(expectedUserId, async () => {
        let totalAdded = 0;
        let failed = false;
        let uncertainFailure = false;
        let lastItems = null;
        let lastError = "";

        for (let i = 0; i < normalized.length; i += MIGRATION_CHUNK_SIZE) {
          if (!isStillActiveUser(expectedUserId)) return;
          const chunk = normalized.slice(i, i + MIGRATION_CHUNK_SIZE);
          try {
            const res = await fetch("/api/cart", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ items: chunk }),
            });
            const data = await res.json().catch(() => ({}));
            if (!isStillActiveUser(expectedUserId)) return;

            if (res.ok && Array.isArray(data.items)) {
              totalAdded += Number(data.addedCount || 0);
              lastItems = data.items;
            } else {
              failed = true;
              if (res.status >= 500) uncertainFailure = true;
              lastError = data.error || "Unable to add items to cart.";
              break;
            }
          } catch {
            failed = true;
            uncertainFailure = true;
            lastError = "Network error adding items to cart.";
            break;
          }
        }

        if (!isStillActiveUser(expectedUserId)) return;

        if (uncertainFailure) {
          await reconcileServerCart(expectedUserId);
        } else if (lastItems) {
          replaceBagState(lastItems);
        }

        if (failed) {
          showToast(lastError, "info");
        } else if (totalAdded > 0) {
          showToast(`Added ${totalAdded} items to cart`, "success");
        } else {
          showToast("Selected items are already in your cart", "info");
        }
      });
    },
    [isAuthenticatedUuidUser, authUserId, enqueueAuthTask, isStillActiveUser, reconcileServerCart, replaceBagState, showToast]
  );

  const removeFromBag = useCallback(
    async (itemId, specs) => {
      if (!itemId) return;

      if (!isAuthenticatedUuidUser) {
        const prevBag = bagRef.current;
        const hasSpecs = specs !== undefined && specs !== null;
        const target = prevBag.find((b) => b.id === itemId && (!hasSpecs || b.specs === specs));
        const filtered = prevBag.filter(
          (item) => !(item.id === itemId && (!hasSpecs || item.specs === specs))
        );
        replaceBagState(filtered);
        writeGuestCartToStorage(filtered);
        if (target) {
          showToast(`Removed ${target.name || target.title || "item"} from cart`, "info");
        }
        return;
      }

      const expectedUserId = authUserId;
      await enqueueAuthTask(expectedUserId, async () => {
        const params = new URLSearchParams({ listing_id: String(itemId) });
        if (specs !== undefined && specs !== null) {
          params.set("specs", String(specs));
        } else {
          params.set("all_variants", "true");
        }

        let uncertainFailure = false;
        try {
          const res = await fetch(`/api/cart?${params.toString()}`, {
            method: "DELETE",
            credentials: "include",
          });
          const data = await res.json().catch(() => ({}));
          if (!isStillActiveUser(expectedUserId)) return;

          if (res.ok && Array.isArray(data.items)) {
            replaceBagState(data.items);
            showToast("Removed item from cart", "info");
          } else {
            if (res.status >= 500) uncertainFailure = true;
            showToast(data.error || "Unable to remove item from cart.", "info");
          }
        } catch {
          uncertainFailure = true;
          showToast("Network error removing item from cart.", "info");
        }

        if (uncertainFailure && isStillActiveUser(expectedUserId)) {
          await reconcileServerCart(expectedUserId);
        }
      });
    },
    [isAuthenticatedUuidUser, authUserId, enqueueAuthTask, isStillActiveUser, reconcileServerCart, replaceBagState, showToast]
  );

  const updateDuration = useCallback(
    async (itemId, duration, specs) => {
      const parsed = parseInt(duration, 10);
      if (!itemId || !Number.isInteger(parsed) || parsed < 1) return;

      if (!isAuthenticatedUuidUser) {
        const prevBag = bagRef.current;
        const hasSpecs = specs !== undefined && specs !== null;
        const next = prevBag.map((item) =>
          item.id === itemId && (!hasSpecs || item.specs === specs)
            ? { ...item, duration: parsed }
            : item
        );
        replaceBagState(next);
        writeGuestCartToStorage(next);
        return;
      }

      const expectedUserId = authUserId;
      await enqueueAuthTask(expectedUserId, async () => {
        let uncertainFailure = false;
        try {
          const res = await fetch("/api/cart", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({
              listing_id: String(itemId),
              duration: parsed,
              ...(specs !== undefined && specs !== null ? { specs: String(specs) } : {}),
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!isStillActiveUser(expectedUserId)) return;

          if (res.ok && Array.isArray(data.items)) {
            replaceBagState(data.items);
          } else {
            if (res.status >= 500) uncertainFailure = true;
            showToast(data.error || "Unable to update duration.", "info");
          }
        } catch {
          uncertainFailure = true;
          showToast("Network error updating duration.", "info");
        }

        if (uncertainFailure && isStillActiveUser(expectedUserId)) {
          await reconcileServerCart(expectedUserId);
        }
      });
    },
    [isAuthenticatedUuidUser, authUserId, enqueueAuthTask, isStillActiveUser, reconcileServerCart, replaceBagState, showToast]
  );

  const clearBag = useCallback(async () => {
    if (!isAuthenticatedUuidUser) {
      replaceBagState([]);
      clearGuestCartStorage();
      return;
    }

    const expectedUserId = authUserId;
    await enqueueAuthTask(expectedUserId, async () => {
      let uncertainFailure = false;
      try {
        const res = await fetch("/api/cart?clear=true", {
          method: "DELETE",
          credentials: "include",
        });
        const data = await res.json().catch(() => ({}));
        if (!isStillActiveUser(expectedUserId)) return;

        if (res.ok && Array.isArray(data.items)) {
          replaceBagState(data.items);
        } else {
          if (res.status >= 500) uncertainFailure = true;
          showToast(data.error || "Unable to clear cart.", "info");
        }
      } catch {
        uncertainFailure = true;
        showToast("Network error clearing cart.", "info");
      }

      if (uncertainFailure && isStillActiveUser(expectedUserId)) {
        await reconcileServerCart(expectedUserId);
      }
    });
  }, [isAuthenticatedUuidUser, authUserId, enqueueAuthTask, isStillActiveUser, reconcileServerCart, replaceBagState, showToast]);

  const isInBag = useCallback(
    (itemId, specs) => {
      if (!isMounted) return false;
      const hasSpecs = specs !== undefined && specs !== null;
      return bag.some(
        (item) => item.id === itemId && (!hasSpecs || item.specs === specs)
      );
    },
    [isMounted, bag]
  );

  // Safe cart count (0 before mount to prevent SSR hydration mismatch)
  const cartCount = isMounted ? bag.length : 0;

  return (
    <BagContext.Provider
      value={{
        bag,
        cart: bag,
        isMounted,
        isSyncing,
        isBagOpen,
        setIsBagOpen,
        addToBag,
        addToCart: addToBag,
        addItemsToBag,
        removeFromBag,
        removeFromCart: removeFromBag,
        updateDuration,
        clearBag,
        clearCart: clearBag,
        isInBag,
        isInCart: isInBag,
        bagCount: cartCount,
        cartCount,
        showToast,
      }}
    >
      {children}

      {/* Global Lightweight Midnight Zone Notification Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 right-6 z-[9999] flex items-center gap-3 px-4 py-3 rounded-xl bg-[#0F2444] border border-[#1E375C] shadow-[0_12px_36px_rgba(0,0,0,0.6)] text-white text-xs font-semibold animate-slide-up transition-all pointer-events-auto"
        >
          <div
            className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
              toast.type === "info"
                ? "bg-[#132A4F] text-[#FF5A1F]"
                : "bg-emerald-500/20 text-emerald-400"
            }`}
          >
            {toast.type === "info" ? (
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
            ) : (
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2.5}
                  d="M5 13l4 4L19 7"
                />
              </svg>
            )}
          </div>
          <span className="text-white tracking-wide">{toast.message}</span>
        </div>
      )}
    </BagContext.Provider>
  );
}

export function useBag() {
  const context = useContext(BagContext);
  if (!context) {
    throw new Error("useBag must be used within a BagProvider");
  }
  return context;
}

export const useCart = useBag;
