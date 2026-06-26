import { supabaseClient } from "./supabase/client";
import { readingRepository } from "./supabase/readingRepository";
import { userRepository } from "./supabase/userRepository";
import { appError } from "../utils/appError";
import { logger } from "../utils/logger";
import { createNotification, NOTIFICATION_TYPES } from "./notification.service";
import { logActivity } from "./audit.service";
import { SENSOR_CONFIG, METRICS, METRIC_MAP } from "../constants";

/**
 * Reading Service
 * Handles real-time telemetry subscriptions and historical log retrieval.
 * All DB operations are delegated to ReadingRepository.
 */

/**
 * INTERNAL GUARD: Verifies device ownership or admin clearance.
 */
const verifyDeviceAccess = async (deviceId) => {
  const {
    data: { user },
  } = await supabaseClient.auth.getUser();
  if (!user) throw new appError("Please log in to continue.", true, "auth/unauthorized");

  try {
    // 1. Admin/SuperAdmin Bypass
    const userData = await userRepository.getFullUserData(user.id);
    if (userData.role === "admin" || userData.role === "superAdmin") return true;

    // 2. Ownership Check: Verify if device is assigned to this user
    const { data: ownership, error: ownershipError } = await supabaseClient
      .from("device_ownership")
      .select("user_id")
      .eq("device_id", deviceId)
      .single();

    if (ownershipError) throw ownershipError;
    if (ownership?.user_id === user.id) return true;
  } catch (error) {
    if (error instanceof appError) throw error;
    logger.warn("[Security]: Database access check failed during verification.", error);
  }

  throw new appError(
    "Access Denied: You do not have permission to view this device.",
    true,
    "auth/insufficient-clearance"
  );
};

/**
 * Data Transformation Configuration
 * Defines decimal precision for telemetry metrics.
 */
const PRECISION_CONFIG = {
  voltage: 2,
  tds_ppm: 1,
  bulb_ma: 2,
  esp_ma: 2,
  sensor_ma: 2,
};

/**
 * Internal helper to format numeric readings according to PRECISION_CONFIG.
 */
export const transformReading = (data, id = "Unknown") => {
  if (!data || typeof data !== "object") {
    return {
      voltage: 0,
      tds: 0,
      current: 0,
      esp_ma: 0,
      sensor_ma: 0,
      bulb_ma: 0,
      total_ma: 0,
      timestamp: Date.now(),
      relay_active: false,
      power_mode: "Standby",
      is_maintenance: false,
      device_id: id,
      isFallback: true,
    };
  }

  const transformed = {
    ...data,
    bulb_ma: data.bulb_ma ?? 0,
    esp_ma: data.esp_ma ?? 0,
    sensor_ma: data.sensor_ma ?? 0,
    total_ma: data.total_ma ?? 0,
    power_mode: data.power_mode || "Active",
    is_maintenance: !!data.is_maintenance,
    device_id: data.device_id || id,
    isFallback: false,
  };

  const totalMa =
    transformed.total_ma || transformed.bulb_ma + transformed.esp_ma + transformed.sensor_ma;
  transformed.current = Number((totalMa / 1000).toFixed(2));

  Object.keys(PRECISION_CONFIG).forEach((key) => {
    const val = transformed[key];
    if (val !== undefined && val !== null) {
      const num = Number(val);
      transformed[key] = isNaN(num) ? 0 : Number(num.toFixed(PRECISION_CONFIG[key]));
    }
  });

  Object.entries(METRIC_MAP).forEach(([uiKey, dbKey]) => {
    if (transformed[dbKey] !== undefined && transformed[uiKey] === undefined) {
      transformed[uiKey] = transformed[dbKey];
    }
  });

  transformed.voltage = transformed.voltage ?? 0;
  transformed.tds = transformed.tds ?? 0;
  transformed.current = transformed.current ?? 0;

  return transformed;
};

/**
 * Subscribes to the 'latest' reading node for a specific device.
 */
export const subscribeToLatestReading = (deviceId, onSuccess, onError = null) => {
  if (!deviceId) {
    throw new appError(
      "A valid Device identifier is required to start monitoring.",
      true,
      "reading/invalid-id"
    );
  }

  let unsubscribeNode = null;
  let isCancelled = false;

  verifyDeviceAccess(deviceId)
    .then(() => {
      if (isCancelled) return;

      const channel = supabaseClient
        .channel(`latest-reading-${deviceId}`)
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "latest_readings" },
          (payload) => {
            try {
              const rawData = payload.new;
              onSuccess(transformReading(rawData));
            } catch (error) {
              logger.error("[Reading Service]: Data transformation failed.", error);
              if (onError)
                onError(
                  new appError(
                    "Data processing error: The system had trouble reading the sensor data.",
                    true,
                    "reading/parse-error"
                  )
                );
            }
          }
        )
        .subscribe();

      unsubscribeNode = () => {
        supabaseClient.removeChannel(channel);
      };
    })
    .catch((err) => {
      if (!isCancelled && onError) onError(err);
    });

  return () => {
    isCancelled = true;
    if (unsubscribeNode) unsubscribeNode();
  };
};

/**
 * Updates the bulb state using an atomic multi-path update.
 */
export const updateBulbState = async (deviceId, newState) => {
  if (!deviceId) throw new appError("Device identifier required.", true, "reading/invalid-id");

  await verifyDeviceAccess(deviceId);

  try {
    // 1. Fetch current state to preserve a la-carte metrics
    const currentData = await readingRepository.getLatestReading(deviceId);

    const updates = {
      relay_active: newState,
      timestamp: new Date().toISOString(),
    };

    await readingRepository.insertReading(deviceId, updates);

    await logActivity(
      "RELAY_TOGGLED",
      deviceId,
      `Hardware relay state changed to: ${newState ? "ON" : "OFF"}`,
      { severity: "low" }
    );

    // CRITICAL ALERT CHECK
    const tds = currentData?.tds_ppm || 0;
    const voltage = currentData?.voltage || 0;
    const tdsConfig = SENSOR_CONFIG[METRICS.TDS];
    const voltConfig = SENSOR_CONFIG[METRICS.VOLTAGE];
    const userId = (await supabaseClient.auth.getUser()).data.user?.id || "system";

    if (tds >= tdsConfig.critical) {
      await createNotification(
        userId,
        "CRITICAL: Salinity Alert",
        `Unit ${deviceId} detected critical high TDS levels (${tds} PPM).`,
        NOTIFICATION_TYPES.CRITICAL
      );
      await createNotification(
        "admin",
        `CRITICAL: Salinity Alert (${deviceId})`,
        `Unit ${deviceId} detected critical high TDS levels (${tds} PPM).`,
        NOTIFICATION_TYPES.CRITICAL
      );
    } else if (tds <= tdsConfig.lowCritical) {
      await createNotification(
        userId,
        "CRITICAL: Low Salinity",
        `Unit ${deviceId} detected critically low TDS (${tds} PPM).`,
        NOTIFICATION_TYPES.CRITICAL
      );
      await createNotification(
        "admin",
        `CRITICAL: Low Salinity (${deviceId})`,
        `Lowe TDS detected on ${deviceId}.`,
        NOTIFICATION_TYPES.CRITICAL
      );
    } else if (tds <= tdsConfig.lowWarning) {
      await createNotification(
        userId,
        "WARNING: Electrolyte Weakening",
        `Unit ${deviceId} detected low TDS (${tds} PPM).`,
        NOTIFICATION_TYPES.WARNING
      );
      await createNotification(
        "admin",
        `WARNING: Electrolyte Weakening (${deviceId})`,
        `Low TDS detected on ${deviceId}.`,
        NOTIFICATION_TYPES.WARNING
      );
    }

    if (voltage <= voltConfig.lowCritical) {
      await createNotification(
        userId,
        "CRITICAL: Battery Exhausted",
        `Unit ${deviceId} voltage is critically low (${voltage}V).`,
        NOTIFICATION_TYPES.CRITICAL
      );
      await createNotification(
        "admin",
        `CRITICAL: Battery Exhausted (${deviceId})`,
        `Unit ${deviceId} voltage is critically low (${voltage}V).`,
        NOTIFICATION_TYPES.CRITICAL
      );
    } else if (voltage <= voltConfig.lowWarning) {
      await createNotification(
        userId,
        "WARNING: Low Power",
        `Unit ${deviceId} voltage is low (${voltage}V).`,
        NOTIFICATION_TYPES.WARNING
      );
      await createNotification(
        "admin",
        `WARNING: Low Power (${deviceId})`,
        NOTIFICATION_TYPES.WARNING
      );
    }

    return { success: true };
  } catch (error) {
    logger.error("[Reading Service]: Hardware command failed.", error);
    if (error instanceof appError) throw error;
    throw new appError(
      "Device command failed. The sensor node may be offline.",
      true,
      "reading/update-failed"
    );
  }
};

/**
 * Fetches historical logs for a device.
 */
export const getHistoricalLogs = async (deviceId, limit = 50, date = null) => {
  if (!deviceId)
    throw new appError(
      "Device ID is required to fetch history.",
      true,
      "reading/invalid-parameters"
    );

  await verifyDeviceAccess(deviceId);

  let startTs = null;
  let endTs = null;

  if (date) {
    const [y, m, d] = date.split("-").map(Number);
    startTs = new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();
    endTs = new Date(y, m - 1, d, 23, 59, 59, 999).toISOString();
  }

  try {
    const logs = await readingRepository.getHistoricalLogs(deviceId, limit, startTs, endTs);
    return logs;
  } catch (error) {
    if (error instanceof appError) throw error;
    throw new appError(
      "The records service is currently offline. Please try again later.",
      true,
      "reading/logs-fetch-failed"
    );
  }
};

/**
 * Subscribes to all telemetry for a set of devices.
 */
export const subscribeToAllTelemetry = (deviceIdList, callback, _onError = null) => {
  if (!Array.isArray(deviceIdList) || deviceIdList.length === 0) {
    callback({});
    return () => {};
  }

  const channels = [];

  deviceIdList.forEach((id) => {
    const channel = supabaseClient
      .channel(`telemetry-${id}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "latest_readings" },
        (payload) => {
          const rawData = payload.new;
          callback({
            ...callback.currentData, // This is a a la-carte strategy to merge states
            [id]: transformReading(rawData),
          });
        }
      )
      .subscribe();
    channels.push(channel);
  });

  return () => {
    channels.forEach((c) => supabaseClient.removeChannel(c));
  };
};

export default {
  subscribeToLatestReading,
  subscribeToAllTelemetry,
  getHistoricalLogs,
  updateBulbState,
};
