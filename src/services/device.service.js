import { supabaseClient } from "./supabase/client";
import { deviceRepository } from "./supabase/deviceRepository";
import { userRepository } from "./supabase/userRepository";
import { appError } from "../utils/appError";
import { logger } from "../utils/logger";
import { logActivity } from "./audit.service";

/**
 * INTERNAL GUARD: Verifies Admin clearance.
 * Now utilizes the UserRepository for authoritative role checking.
 */
const verifyAdminClearance = async () => {
  const {
    data: { user },
  } = await supabaseClient.auth.getUser();
  if (!user) throw new appError("Please log in to continue.", true, "auth/unauthorized");

  try {
    const userData = await userRepository.getFullUserData(user.id);
    if (userData.role !== "admin" && userData.role !== "superAdmin") {
      throw new appError(
        "Access Denied: You do not have permission to perform this administrative task.",
        true,
        "auth/insufficient-clearance"
      );
    }
    return true;
  } catch (error) {
    if (error instanceof appError) throw error;
    throw new appError("Security verification failed.", true, "auth/verification-error");
  }
};

/**
 * Assigns a device to a user.
 */
export const assignDevice = async (deviceId, userId, newDeviceName) => {
  await verifyAdminClearance();

  if (!deviceId || !userId) {
    throw new appError("Device ID and User ID are required.", true, "device/invalid-parameters");
  }

  try {
    await deviceRepository.assignDevice(deviceId, userId, newDeviceName);

    await logActivity(
      "DEVICE_ASSIGNED",
      deviceId,
      `Device assigned to User: ${userId}${newDeviceName ? ` with name: ${newDeviceName}` : ""}`,
      { severity: "low" }
    );

    return { success: true };
  } catch (error) {
    if (error instanceof appError) throw error;
    logger.error("[Device Service]: Assignment failed", error);
    throw new appError(
      "The monitoring service is currently offline. Please try again.",
      true,
      "device/service-unavailable"
    );
  }
};

/**
 * DEPROVISION DEVICE
 * Removes user binding and resets device state to 'available'.
 */
export const deprovisionDevice = async (deviceId) => {
  if (!deviceId) throw new appError("Please provide a device ID.", true, "device/invalid-id");

  await verifyAdminClearance();

  try {
    await deviceRepository.deprovisionDevice(deviceId);

    await logActivity(
      "DEVICE_DEPROVISIONED",
      deviceId,
      `Device was successfully disconnected and returned to available stock.`,
      { severity: "low" }
    );

    return { success: true };
  } catch (error) {
    logger.error("[Device Service]: Deprovision failed", error);
    if (error instanceof appError) throw error;
    throw new appError(
      "Action failed. Please check your system connection.",
      true,
      "device/override-failed"
    );
  }
};

/**
 * Subscribes to device assignments real-time.
 */
export const subscribeToAssignments = (callback, onError = null) => {
  const channel = supabaseClient
    .channel("device_assignments")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "device_ownership" },
      async (_payload) => {
        try {
          const devices = await deviceRepository.getDevices();
          callback(devices || {});
        } catch (err) {
          if (onError) onError(err);
        }
      }
    )
    .subscribe();

  return () => {
    supabaseClient.removeChannel(channel);
  };
};

/**
 * Subscribes to device information.
 */
export const subscribeToDevices = (onlyAvailable, callback, onError = null) => {
  const channel = supabaseClient
    .channel("devices_info")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "devices" },
      async (_payload) => {
        try {
          const devices = await deviceRepository.getDevices({
            availability: onlyAvailable ? "available" : null,
          });
          callback(devices);
        } catch (err) {
          if (onError) onError(err);
        }
      }
    )
    .subscribe();

  deviceRepository
    .getDevices({ availability: onlyAvailable ? "available" : null })
    .then(callback)
    .catch((err) => {
      if (onError) onError(err);
    });

  return () => {
    supabaseClient.removeChannel(channel);
  };
};

/**
 * Subscribes to the first device assigned to a user.
 */
export const subscribeToUserDevice = (userId, isAdmin, callback, onError = null) => {
  const channel = supabaseClient
    .channel("user_device_link")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "device_ownership" },
      async (_payload) => {
        try {
          const devices = await deviceRepository.getDevices();
          if (isAdmin) {
            callback(devices[0]?.device_id || null);
          } else if (userId) {
            const myDevice = devices.find((d) => d.assigned_user_id === userId);
            callback(myDevice?.device_id || null);
          }
        } catch (err) {
          if (onError) onError(err);
        }
      }
    )
    .subscribe();

  return () => {
    supabaseClient.removeChannel(channel);
  };
};

/**
 * Subscribes to assignment details with hydration from user data.
 */
export const subscribeToAssignmentDetails = (deviceId, callback, onError = null) => {
  if (!deviceId) return () => {};

  const channel = supabaseClient
    .channel("assignment_details")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "device_ownership" },
      async (_payload) => {
        try {
          const _device = await deviceRepository.getDevice(deviceId);
          const ownership = await supabaseClient
            .from("device_ownership")
            .select("user_id, assigned_at")
            .eq("device_id", deviceId)
            .single();

          if (ownership.data) {
            const user = await userRepository.getFullUserData(ownership.data.user_id);
            callback({
              fullName: `${user.firstName || ""} ${user.lastName || ""}`.trim() || "Unnamed User",
              address: "Contact Admin",
              assignedAt: ownership.data.assigned_at,
            });
          } else {
            callback({
              fullName: "Not Assigned",
              address: "N/A",
              assignedAt: null,
            });
          }
        } catch (err) {
          logger.error("[Assignment Details]: Hydration failed", err);
          if (onError) onError(err);
        }
      }
    )
    .subscribe();

  return () => {
    supabaseClient.removeChannel(channel);
  };
};
