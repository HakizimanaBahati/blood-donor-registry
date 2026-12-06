-- Remove only unchanged fictional rows inserted by supabase/seed.sql.
-- Review the preview and RETURNING results before changing the final ROLLBACK to COMMIT.
-- Rows that fail the exact seed fingerprints or are still referenced by live requests/profiles are preserved.

SELECT 'hospital' AS record_type, id::text AS id, name AS description
FROM public.hospitals
WHERE (id = '11111111-1111-4111-8111-111111111111'::uuid
       AND name = '[TEST] City General Hospital'
       AND location = 'Springfield, IL'
       AND phone = '+15550101001')
   OR (id = '22222222-2222-4222-8222-222222222222'::uuid
       AND name = '[TEST] Riverside Medical Center'
       AND location = 'Springfield, IL'
       AND phone = '+15550101002')
   OR (id = '33333333-3333-4333-8333-333333333333'::uuid
       AND name = '[TEST] Northside Community Clinic'
       AND location = 'Shelbyville, IL'
       AND phone = '+15550101003')
UNION ALL
SELECT 'donor', id::text, name
FROM public.donors
WHERE (id = 'a0000001-0000-4000-8000-000000000001'::uuid AND name = '[TEST] Alice Carter' AND blood_type = 'A+' AND phone = '+15550102001')
   OR (id = 'a0000002-0000-4000-8000-000000000002'::uuid AND name = '[TEST] Ben Shaw' AND blood_type = 'A-' AND phone = '+15550102002')
   OR (id = 'a0000003-0000-4000-8000-000000000003'::uuid AND name = '[TEST] Carla Mendes' AND blood_type = 'B+' AND phone = '+15550102003')
   OR (id = 'a0000004-0000-4000-8000-000000000004'::uuid AND name = '[TEST] Daniel Kim' AND blood_type = 'B-' AND phone = '+15550102004')
   OR (id = 'a0000005-0000-4000-8000-000000000005'::uuid AND name = '[TEST] Emma Rossi' AND blood_type = 'AB+' AND phone = '+15550102005')
   OR (id = 'a0000006-0000-4000-8000-000000000006'::uuid AND name = '[TEST] Frank Osei' AND blood_type = 'AB-' AND phone = '+15550102006')
   OR (id = 'a0000007-0000-4000-8000-000000000007'::uuid AND name = '[TEST] Grace Patel' AND blood_type = 'O+' AND phone = '+15550102007')
   OR (id = 'a0000008-0000-4000-8000-000000000008'::uuid AND name = '[TEST] Henry Brooks' AND blood_type = 'O-' AND phone = '+15550102008')
   OR (id = 'a0000009-0000-4000-8000-000000000009'::uuid AND name = '[TEST] Isobel Nolan' AND blood_type = 'O+' AND phone = '+15550102009')
   OR (id = 'a0000010-0000-4000-8000-000000000010'::uuid AND name = '[TEST] James Whitfield' AND blood_type = 'A+' AND phone = '+15550102010')
   OR (id = 'a0000011-0000-4000-8000-000000000011'::uuid AND name = '[TEST] Kara Singh' AND blood_type = 'O-' AND phone = '+15550102011')
   OR (id = 'a0000012-0000-4000-8000-000000000012'::uuid AND name = '[TEST] Liam Turner' AND blood_type = 'B+' AND phone = '+15550102012')
UNION ALL
SELECT 'request', id::text, notes
FROM public.requests
WHERE (id = 'c0000001-0000-4000-8000-000000000001'::uuid AND hospital_id = '11111111-1111-4111-8111-111111111111'::uuid AND blood_type = 'O+' AND units = 4 AND status = 'pending' AND notes = '[TEST] Routine stock replenishment')
   OR (id = 'c0000002-0000-4000-8000-000000000002'::uuid AND hospital_id = '11111111-1111-4111-8111-111111111111'::uuid AND blood_type = 'A-' AND units = 2 AND status = 'fulfilled' AND notes = '[TEST] Elective procedure')
   OR (id = 'c0000003-0000-4000-8000-000000000003'::uuid AND hospital_id = '22222222-2222-4222-8222-222222222222'::uuid AND blood_type = 'B+' AND units = 3 AND status = 'pending' AND notes = '[TEST] Emergency reserve')
   OR (id = 'c0000004-0000-4000-8000-000000000004'::uuid AND hospital_id = '22222222-2222-4222-8222-222222222222'::uuid AND blood_type = 'AB+' AND units = 1 AND status = 'cancelled' AND notes = '[TEST] Cancelled by clinician')
   OR (id = 'c0000005-0000-4000-8000-000000000005'::uuid AND hospital_id = '33333333-3333-4333-8333-333333333333'::uuid AND blood_type = 'O-' AND units = 6 AND status = 'pending' AND notes = '[TEST] Trauma centre request')
   OR (id = 'c0000006-0000-4000-8000-000000000006'::uuid AND hospital_id = '11111111-1111-4111-8111-111111111111'::uuid AND blood_type = 'B-' AND units = 2 AND status = 'pending' AND notes = '[TEST] Weekend coverage');

BEGIN;

DELETE FROM public.requests AS r
WHERE (r.id = 'c0000001-0000-4000-8000-000000000001'::uuid AND r.hospital_id = '11111111-1111-4111-8111-111111111111'::uuid AND r.blood_type = 'O+' AND r.units = 4 AND r.status = 'pending' AND r.notes = '[TEST] Routine stock replenishment')
   OR (r.id = 'c0000002-0000-4000-8000-000000000002'::uuid AND r.hospital_id = '11111111-1111-4111-8111-111111111111'::uuid AND r.blood_type = 'A-' AND r.units = 2 AND r.status = 'fulfilled' AND r.notes = '[TEST] Elective procedure')
   OR (r.id = 'c0000003-0000-4000-8000-000000000003'::uuid AND r.hospital_id = '22222222-2222-4222-8222-222222222222'::uuid AND r.blood_type = 'B+' AND r.units = 3 AND r.status = 'pending' AND r.notes = '[TEST] Emergency reserve')
   OR (r.id = 'c0000004-0000-4000-8000-000000000004'::uuid AND r.hospital_id = '22222222-2222-4222-8222-222222222222'::uuid AND r.blood_type = 'AB+' AND r.units = 1 AND r.status = 'cancelled' AND r.notes = '[TEST] Cancelled by clinician')
   OR (r.id = 'c0000005-0000-4000-8000-000000000005'::uuid AND r.hospital_id = '33333333-3333-4333-8333-333333333333'::uuid AND r.blood_type = 'O-' AND r.units = 6 AND r.status = 'pending' AND r.notes = '[TEST] Trauma centre request')
   OR (r.id = 'c0000006-0000-4000-8000-000000000006'::uuid AND r.hospital_id = '11111111-1111-4111-8111-111111111111'::uuid AND r.blood_type = 'B-' AND r.units = 2 AND r.status = 'pending' AND r.notes = '[TEST] Weekend coverage')
RETURNING 'request' AS record_type, r.id, r.notes AS description;

DELETE FROM public.donors AS d
WHERE (
       (d.id = 'a0000001-0000-4000-8000-000000000001'::uuid AND d.name = '[TEST] Alice Carter' AND d.blood_type = 'A+' AND d.phone = '+15550102001')
    OR (d.id = 'a0000002-0000-4000-8000-000000000002'::uuid AND d.name = '[TEST] Ben Shaw' AND d.blood_type = 'A-' AND d.phone = '+15550102002')
    OR (d.id = 'a0000003-0000-4000-8000-000000000003'::uuid AND d.name = '[TEST] Carla Mendes' AND d.blood_type = 'B+' AND d.phone = '+15550102003')
    OR (d.id = 'a0000004-0000-4000-8000-000000000004'::uuid AND d.name = '[TEST] Daniel Kim' AND d.blood_type = 'B-' AND d.phone = '+15550102004')
    OR (d.id = 'a0000005-0000-4000-8000-000000000005'::uuid AND d.name = '[TEST] Emma Rossi' AND d.blood_type = 'AB+' AND d.phone = '+15550102005')
    OR (d.id = 'a0000006-0000-4000-8000-000000000006'::uuid AND d.name = '[TEST] Frank Osei' AND d.blood_type = 'AB-' AND d.phone = '+15550102006')
    OR (d.id = 'a0000007-0000-4000-8000-000000000007'::uuid AND d.name = '[TEST] Grace Patel' AND d.blood_type = 'O+' AND d.phone = '+15550102007')
    OR (d.id = 'a0000008-0000-4000-8000-000000000008'::uuid AND d.name = '[TEST] Henry Brooks' AND d.blood_type = 'O-' AND d.phone = '+15550102008')
    OR (d.id = 'a0000009-0000-4000-8000-000000000009'::uuid AND d.name = '[TEST] Isobel Nolan' AND d.blood_type = 'O+' AND d.phone = '+15550102009')
    OR (d.id = 'a0000010-0000-4000-8000-000000000010'::uuid AND d.name = '[TEST] James Whitfield' AND d.blood_type = 'A+' AND d.phone = '+15550102010')
    OR (d.id = 'a0000011-0000-4000-8000-000000000011'::uuid AND d.name = '[TEST] Kara Singh' AND d.blood_type = 'O-' AND d.phone = '+15550102011')
    OR (d.id = 'a0000012-0000-4000-8000-000000000012'::uuid AND d.name = '[TEST] Liam Turner' AND d.blood_type = 'B+' AND d.phone = '+15550102012')
)
AND NOT EXISTS (
    SELECT 1
    FROM public.requests AS r
    WHERE r.donor_id = d.id
)
RETURNING 'donor' AS record_type, d.id, d.name AS description;

DELETE FROM public.hospitals AS h
WHERE (
       (h.id = '11111111-1111-4111-8111-111111111111'::uuid AND h.name = '[TEST] City General Hospital' AND h.location = 'Springfield, IL' AND h.phone = '+15550101001')
    OR (h.id = '22222222-2222-4222-8222-222222222222'::uuid AND h.name = '[TEST] Riverside Medical Center' AND h.location = 'Springfield, IL' AND h.phone = '+15550101002')
    OR (h.id = '33333333-3333-4333-8333-333333333333'::uuid AND h.name = '[TEST] Northside Community Clinic' AND h.location = 'Shelbyville, IL' AND h.phone = '+15550101003')
)
AND NOT EXISTS (
    SELECT 1
    FROM public.requests AS r
    WHERE r.hospital_id = h.id
)
AND NOT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.hospital_id = h.id
)
RETURNING 'hospital' AS record_type, h.id, h.name AS description;

SELECT 'hospitals' AS table_name, count(*) AS seed_id_rows_remaining
FROM public.hospitals
WHERE id IN (
      '11111111-1111-4111-8111-111111111111'::uuid,
      '22222222-2222-4222-8222-222222222222'::uuid,
      '33333333-3333-4333-8333-333333333333'::uuid
  )
UNION ALL
SELECT 'donors', count(*)
FROM public.donors
WHERE id IN (
      'a0000001-0000-4000-8000-000000000001'::uuid,
      'a0000002-0000-4000-8000-000000000002'::uuid,
      'a0000003-0000-4000-8000-000000000003'::uuid,
      'a0000004-0000-4000-8000-000000000004'::uuid,
      'a0000005-0000-4000-8000-000000000005'::uuid,
      'a0000006-0000-4000-8000-000000000006'::uuid,
      'a0000007-0000-4000-8000-000000000007'::uuid,
      'a0000008-0000-4000-8000-000000000008'::uuid,
      'a0000009-0000-4000-8000-000000000009'::uuid,
      'a0000010-0000-4000-8000-000000000010'::uuid,
      'a0000011-0000-4000-8000-000000000011'::uuid,
      'a0000012-0000-4000-8000-000000000012'::uuid
  )
UNION ALL
SELECT 'requests', count(*)
FROM public.requests
WHERE id IN (
      'c0000001-0000-4000-8000-000000000001'::uuid,
      'c0000002-0000-4000-8000-000000000002'::uuid,
      'c0000003-0000-4000-8000-000000000003'::uuid,
      'c0000004-0000-4000-8000-000000000004'::uuid,
      'c0000005-0000-4000-8000-000000000005'::uuid,
      'c0000006-0000-4000-8000-000000000006'::uuid
  );

-- This is intentionally a dry run. Replace with COMMIT only after reviewing the rows above.
ROLLBACK;
