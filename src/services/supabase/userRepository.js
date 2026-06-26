import { supabaseClient } from "./client";
import { appError } from "../utils/appError";
import { logger } from "../utils/logger";

/**
 * UserRepository
 * Handles all data operations for profiles, account settings, and roles.
 * Implements the Repository Pattern to decouple the UI from the DB schema.
 */
class UserRepository {
  /**
   * Fetches a complete user profile including their account status and role.
   * Maps to the 'getFullUserData' logic from Firebase.
   */
  async getFullUserData(userId) {
    if (!userId) throw new appError("User ID is required.", true, "db/missing-uid");

    try {
      // In SQL, we can fetch from 3 tables in one single query using joins
      const { data, error } = await supabaseClient
        .from("profiles")
        .select(
          `
          *,
          account_settings(status, requires_password_change),
          user_roles(role, is_private)
        `
        )
        .eq("id", userId)
        .single();

      if (error) throw error;

      // Transform the relational join into the flat object the UI expects
      return {
        uid: data.id,
        email: data.email,
        firstName: data.first_name,
        lastName: data.last_name,
        role: data.user_roles?.role || "resident",
        status: data.account_settings?.status || "active",
        requiresPasswordChange: data.account_settings?.requires_password_change ?? false,
        isPrivate: data.user_roles?.is_private || false,
        updatedAt: data.updated_at,
      };
    } catch (error) {
      logger.error(`[UserRepository]: Failed to fetch full user data for ${userId}`, error);
      if (error instanceof appError) throw error;
      throw new appError(
        "System Error: Could not retrieve the user profile.",
        true,
        "db/fetch-failed"
      );
    }
  }

  /**
   * Updates a user's account status (e.g., active -> disabled).
   */
  async updateAccountStatus(userId, newStatus) {
    if (!userId) throw new appError("User ID is required.", true, "db/missing-uid");

    try {
      const { error } = await supabaseClient
        .from("account_settings")
        .update({ status: newStatus })
        .eq("user_id", userId);

      if (error) throw error;
      return { success: true };
    } catch (error) {
      logger.error(`[UserRepository]: Failed to update status for ${userId}`, error);
      if (error instanceof appError) throw error;
      throw new appError(
        "System Error: Could not update account status.",
        true,
        "db/update-failed"
      );
    }
  }

  /**
   * Updates the detailed profile information.
   */
  async updateProfile(userId, profileData) {
    if (!userId) throw new appError("User ID is required.", true, "db/missing-uid");

    try {
      // Map camelCase JS keys to snake_case SQL columns
      const updateData = {
        first_name: profileData.firstName,
        middle_name: profileData.middleName,
        last_name: profileData.lastName,
        suffix: profileData.suffix,
        gender: profileData.gender,
        mobile_num: profileData.mobileNum,
        street: profileData.street,
        baranggay: profileData.baranggay,
        city_province: profileData.cityProvince,
        region: profileData.region,
        zip_code: profileData.zipCode,
      };

      const { error } = await supabaseClient.from("profiles").update(updateData).eq("id", userId);

      if (error) throw error;
      return { success: true };
    } catch (error) {
      logger.error(`[UserRepository]: Failed to update profile for ${userId}`, error);
      if (error instanceof appError) throw error;
      throw new appError("Server Error: Could not update profile info.", true, "db/update-failed");
    }
  }
}

export const userRepository = new UserRepository();
