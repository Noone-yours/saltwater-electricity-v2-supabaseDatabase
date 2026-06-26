import { createClient } from '@supabase/supabase-js';
import { logger } from '../utils/logger';

// Initialize Supabase with the SERVICE ROLE key
// This is required because the ESP32 does not have a Supabase Auth session.
// The service_role key allows us to bypass RLS but we MUST implement manual token verification.
const supabaseAdmin = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { device_id, secret_token, readings } = req.body;

    if (!device_id || !secret_token || !readings) {
      return res.status(400).json({ error: 'Missing required fields: device_id, secret_token, or readings.' });
    }

    // 1. SECURITY: Verify the device token
    const { data: device, error: deviceError } = await supabaseAdmin
      .from('devices')
      .select('secret_token')
      .eq('device_id', device_id)
      .single();

    if (deviceError || !device) {
      logger.warn(`[Telemetry API]: Unauthorized attempt from device ${device_id}`);
      return res.status(401).json({ error: 'Unauthorized: Invalid device token.' });
    }

    if (device.secret_token !== secret_token) {
      logger.warn(`[Telemetry API]: Token mismatch for device ${device_id}`);
      return res.status(401).json({ error: 'Unauthorized: Token mismatch.' });
    }

    // 2. DATA VALIDATION: Ensure the payload contains la-carte metrics
    const requiredMetrics = ['tds_ppm', 'voltage', 'total_ma'];
    for (const metric of requiredMetrics) {
      if (readings[metric] === undefined) {
        return res.status(400).json({ error: `Missing critical metric: ${metric}` });
      }
    }

    const timestamp = new Date().toISOString();

    // 3. ATOMIC WRITE: Save to both tables
    // First: The Historical Log
    const { error: logError } = await supabaseAdmin
      .from('telemetry_logs')
      .insert({
        device_id,
        ...readings,
        timestamp: timestamp,
      });

    if (logError) throw logError;

    // Second: The Latest Reading (Upsert)
    const { error: latestError } = await supabaseAdmin
      .from('latest_readings')
      .upsert({
        device_id,
        ...readings,
        timestamp: timestamp,
      });

    if (latestError) throw latestError;

    return res.status(200).json({
      success: true,
      message: 'Telemetry recorded successfully',
      timestamp
    });

  } catch (error) {
    logger.error('[Telemetry API]: Internal Server Error', error);
    return res.status(500).json({ error: 'Internal server error occurred while processing telemetry.' });
  }
}
