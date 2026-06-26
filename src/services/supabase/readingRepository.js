import { supabaseClient } from "./client";
import { appError } from "../utils/appError";
import { logger } from "../utils/logger";

/**
 * ReadingRepository
 * Handles telemetry data: current readings and historical logs.
 * Maps to 'latest_readings' and 'telemetry_logs' tables.
 */
class ReadingRepository {
  /**
   * Fetches the latest reading for a device.
   */
  async getLatestReading(deviceId) {
    if (!deviceId) throw new appError("Device ID is required.", true, "reading/missing-id");

    try {
      const { data, error } = await supabaseClient
        .from("latest_readings")
        .select("*")
        .eq("device_id", deviceId)
        .single();

      if (error) throw error;
      return data;
    } catch (error) {
      logger.error(`[ReadingRepository]: Failed to fetch latest reading for ${deviceId}`, error);
      if (error instanceof appError) throw error;
      throw new appError(
        "System Error: Could not retrieve latest reading.",
        true,
        "reading/fetch-failed"
      );
    }
  }

  /**
   * Records a new telemetry packet.
   * Implements the "Atomic Update" by writing to both latest and logs tables.
   */
  async insertReading(deviceId, readingData) {
    try {
      const timestamp = new Date().toISOString();

      // 1. Write to historical logs (The Archive)
      const { error: logError } = await supabaseClient.from("telemetry_logs").insert({
        device_id: deviceId,
        ...readingData,
        timestamp: timestamp,
      });

      if (logError) throw logError;

      // 2. Update the latest reading (The Dashboard View)
      const { error: latestError } = await supabaseClient.from("latest_readings").upsert({
        device_id: deviceId,
        ...readingData,
        timestamp: timestamp,
      });

      if (latestError) throw latestError;

      return { success: true };
    } catch (error) {
      logger.error(`[ReadingRepository]: Telemetry write failed for ${deviceId}`, error);
      if (error instanceof appError) throw error;
      throw new appError(
        "Database error: Could not save telemetry data.",
        true,
        "reading/write-failed"
      );
    }
  }

  /**
   * Retrieves historical logs for a device.
   */
  async getHistoricalLogs(deviceId, limit = 50, startDate = null, endDate = null) {
    if (!deviceId) throw new appError("Device ID is required.", true, "reading/missing-id");

    try {
      let query = supabaseClient
        .from("telemetry_logs")
        .select("*")
        .eq("device_id", deviceId)
        .order("timestamp", { ascending: false })
        .limit(limit);

      if (startDate && endDate) {
        query = query.gte("timestamp", startDate).lte("timestamp", endDate);
      }

      const { data, error } = await query;
      if (error) throw error;
      return data;
    } catch (error) {
      logger.error(`[ReadingRepository]: History fetch failed for ${deviceId}`, error);
      if (error instanceof appError) throw error;
      throw new appError(
        "System Error: Could not retrieve historical logs.",
        true,
        "reading/logs-failed"
      );
    }
  }
}

export const readingRepository = new ReadingRepository();
