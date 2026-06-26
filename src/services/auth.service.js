import { supabaseClient } from "./supabase/client";
import { userRepository } from "./supabase/userRepository";
import { appError } from "../utils/appError";
import { logger } from "../utils/logger";
import { generateDefaultPassword } from "../utils/passwordGenerator";
import { logLoginSuccess, logLoginFailure, logLogout, logActivity } from "./audit.service";

/**
 * ERROR MAPPER: Centralized for all auth actions.
 * Updated to handle Supabase/Postgres error codes.
 */
export const AUTH_ERROR_MESSAGES = Object.freeze({
  invalid_credentials: "Invalid email or password. Please try again.",
  user_not_found: "Invalid email or password. Please try again.",
  email_already_in_use: "This email is already registered in the system.",
  weak_password:
    "Security Check: Password must be at least 12 characters and include numbers/symbols.",
  invalid_email: "The email address format is not valid.",
  session_expired: "Session expired. Please log in again.",
  network_error: "Connection Error: The system is having trouble reaching the internet.",
  account_suspended: "Your account has been suspended. Please contact support.",
  permission_denied: "Security Check: Access denied. You do not have the required permissions.",
  default: "An unexpected error occurred. Please try again.",
});

export const validateEmail = (email) => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!email || !emailRegex.test(email)) {
    throw new appError(AUTH_ERROR_MESSAGES.invalid_email, true, "auth/invalid-email");
  }
};

export const validatePassword = (password) => {
  if (!password || password.length < 12) {
    throw new appError(AUTH_ERROR_MESSAGES.weak_password, true, "auth/weak-password");
  }
  const complexityRegex = /^(?=.*\d)(?=.*[!@#$%^&*(),.?":{}|<>]).*$/;
  if (!complexityRegex.test(password)) {
    throw new appError(AUTH_ERROR_MESSAGES.weak_password, true, "auth/weak-password");
  }
};

/**
 * Updates password for the current user.
 */
export const changeUserPassword = async (
  newPassword,
  { _currentPassword = null, _isForceReset = false } = {}
) => {
  const {
    data: { user },
  } = await supabaseClient.auth.getUser();
  if (!user) throw new appError(AUTH_ERROR_MESSAGES.session_expired, true, "auth/session-expired");

  validatePassword(newPassword);

  try {
    const { error } = await supabaseClient.auth.updateUser({ password: newPassword });
    if (error) throw error;

    await logActivity("PASSWORD_RESET", user.email, "User password changed successfully.", {
      severity: "medium",
    });

    await supabaseClient
      .from("account_settings")
      .update({ requires_password_change: false, updated_at: new Date().toISOString() })
      .eq("user_id", user.id);

    return { success: true };
  } catch (error) {
    logger.error("[Auth Service]: Password update failed.", error);
    throw new appError(AUTH_ERROR_MESSAGES.default, true, "auth/update-failed");
  }
};

/**
 * Registers a new user account (IDENTITY ONLY).
 */
export const registerUserAccount = async (userData) => {
  const { email } = userData;
  try {
    validateEmail(email);
    const autoPassword = generateDefaultPassword();

    const { data, error } = await supabaseClient.auth.admin.createUser({
      email,
      password: autoPassword,
      email_confirm: true,
    });

    if (error) throw error;

    return {
      uid: data.user.id,
      tempPassword: autoPassword,
      tempUser: data.user,
    };
  } catch (error) {
    if (error instanceof appError) throw error;
    throw new appError(AUTH_ERROR_MESSAGES.email_already_in_use, true, "auth/registration-failed");
  }
};

/**
 * Logs in a user.
 */
export const loginUser = async (email, password) => {
  try {
    const cleanEmail = email?.toLowerCase().trim();
    if (!cleanEmail || !password) {
      throw new appError("Email and password are required.", true, "auth/missing-credentials");
    }

    const { data, error } = await supabaseClient.auth.signInWithPassword({
      email: cleanEmail,
      password: password,
    });

    if (error) {
      const code = error.message.includes("Invalid login credentials")
        ? "invalid_credentials"
        : "default";
      throw new appError(AUTH_ERROR_MESSAGES[code], true, code);
    }

    const user = data.user;
    const uid = user.id;

    const userData = await userRepository.getFullUserData(uid);

    if (userData.status === "disabled") {
      await supabaseClient.auth.signOut();
      throw new appError(AUTH_ERROR_MESSAGES.account_suspended, true, "auth/account-suspended");
    }

    logLoginSuccess(cleanEmail, uid).catch(() => {});

    return {
      user: user,
      userData: { ...userData, uid },
    };
  } catch (error) {
    const cleanEmail = email?.toLowerCase().trim();
    if (cleanEmail) {
      logLoginFailure(cleanEmail, error.message || "Unknown error").catch(() => {});
    }
    if (error instanceof appError) throw error;
    throw new appError(AUTH_ERROR_MESSAGES.default, true, "auth/login-failed");
  }
};

export const logoutUser = async () => {
  try {
    const {
      data: { user },
    } = await supabaseClient.auth.getUser();
    if (user) {
      logLogout(user.email, user.id).catch(() => {});
    }

    await supabaseClient.auth.signOut();
    sessionStorage.removeItem("pending_uid");
    localStorage.removeItem("last_activity");

    return { success: true };
  } catch {
    throw new appError(
      "Security Check: Failed to securely terminate the session.",
      true,
      "auth/logout-failed"
    );
  }
};

export const subscribeToAuthChanges = (callback) => {
  return supabaseClient.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_IN") {
      callback(session?.user);
    } else if (event === "SIGNED_OUT") {
      callback(null);
    }
  });
};

export const getFullUserData = async (uid, _firebaseUser = null, _forceRefresh = false) => {
  return await userRepository.getFullUserData(uid);
};
