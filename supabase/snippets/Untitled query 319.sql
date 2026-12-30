SELECT id, email, status, created_at
FROM public.brand_requests
ORDER BY created_at DESC;

SELECT id, name, business_name, email, status, created_at
FROM public.vendor_submissions
ORDER BY created_at DESC;