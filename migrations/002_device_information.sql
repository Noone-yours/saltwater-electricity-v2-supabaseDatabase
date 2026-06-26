-- =============================================================================
-- MIGRATION 002: UPDATE DEVICE AVAILABILITY STATUS
-- Project: Saltwater Electricity (iot-app)
-- Description: Adds 'available' to the allowed statuses for hardware devices.
-- =============================================================================

-- 1. Identify and drop the existing check constraint.
-- We use the exact name defined in 001_init_schema.sql.
ALTER TABLE devices
DROP CONSTRAINT IF EXISTS device_information;

-- 2. Re-apply the constraint with the new 'available' option.
-- New set: 'online', 'offline', 'maintenance', 'assigned', 'available'
ALTER TABLE devices
ADD CONSTRAINT device_information
CHECK (availability IN ('online', 'offline', 'maintenance', 'assigned', 'available'));

-- 3. (Optional) Set all currently 'offline' devices to 'available'
UPDATE devices
SET availability = 'available'
WHERE availability = 'offline';
