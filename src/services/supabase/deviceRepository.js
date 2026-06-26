import { supabaseClient } from "./client";
import { appError } from "../utils/appError";
import { logger } from "../utils/logger";

/**
 * DeviceRepository
 * Handles all data operations for devices and their ownership.
 * Maps to the 'devices' and 'device_ownership' tables.
 */
class DeviceRepository {
  /**
   * Fetches detailed device information.
   */
  async getDevice(deviceId) {
    if (!deviceId) throw new appError("Device ID is required.", true, "device/missing-id");

    try {
      const { data, error } = await supabaseClient
        .from("devices")
        .select("*")
        .eq("device_id", deviceId)
        .single();

      if (error) throw error;
      return data;
    } catch (error) {
      logger.error(`[DeviceRepository]: Failed to fetch device ${deviceId}`, error);
      if (error instanceof appError) throw error;
      throw new appError(
        "System Error: Could not retrieve device information.",
        true,
        "device/fetch-failed"
      );
    }
  }

  /**
   * Returns a list of devices, optionally filtered by availability.
   */
  async getDevices(filter = {}) {
    try {
      let query = supabaseClient.from("devices").select("*");

      if (filter.availability) {
        query = query.eq("availability", filter.availability);
      }

      const { data, error } = await query;
      if (error) throw error;
      return data;
    } catch (error) {
      logger.error("[DeviceRepository]: Failed to fetch devices list", error);
      if (error instanceof appError) throw error;
      throw new appError(
        "System Error: Could not retrieve device list.",
        true,
        "device/list-failed"
      );
    }
  }

  /**
   * Assigns a device to a user.
   * Performs an atomic-like update across two tables.
   */
  async assignDevice(deviceId, userId, deviceName = null) {
    try {
      // 1. Check if device is available
      const { data: device, error: checkError } = await supabaseClient
        .from("devices")
        .select("availability")
        .eq("device_id", deviceId)
        .single();

      if (checkError) throw checkError;
      if (device?.availability !== "available") {
        throw new appError(
          "This device is already assigned or unavailable.",
          true,
          "device/occupied"
        );
      }

      // 2. Create ownership record
      const { error: ownershipError } = await supabaseClient.from("device_ownership").insert({
        user_id: userId,
        device_id: deviceId,
      });

      if (ownershipError) throw ownershipError;

      // 3. Update device status and metadata
      const updatePayload = {
        availability: "assigned",
        device_name: deviceName || device.device_name,
      };

      const { error: updateError } = await supabaseClient
        .from("devices")
        .update(updatePayload)
        .eq("device_id", deviceId);

      if (updateError) throw updateError;

      return { success: true };
    } catch (error) {
      logger.error(`[DeviceRepository]: Assignment failed for device ${deviceId}`, error);
      if (error instanceof appError) throw error;
      throw new appError("Failed to assign device to user.", true, "device/assign-failed");
    }
  }

  /**
   * Releases a device, making it available again.
   */
  async deprovisionDevice(deviceId) {
    try {
      // 1. Remove ownership
      const { error: delError } = await supabaseClient
        .from("device_ownership")
        .delete()
        .eq("device_id", deviceId);

      if (delError) throw delError;

      // 2. Reset availability
      const { error: updateError } = await supabaseClient
        .from("devices")
        .update({ availability: "available" })
        .eq("device_id", deviceId);

      if (updateError) throw updateError;

      return { success: true };
    } catch (error) {
      logger.error(`[DeviceRepository]: Deprovision failed for ${deviceId}`, error);
      if (error instanceof appError) throw error;
      throw new appError("Failed to release device.", true, "device/deprovision-failed");
    }
  }
}

export const deviceRepository = new DeviceRepository();
