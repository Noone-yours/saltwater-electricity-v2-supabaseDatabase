import { createClient } from "@supabase/supabase-js";
import { appError } from "../utils/appError";

/**
 * SupabaseClient Singleton
 * Ensures a single connection instance is used across the application
 * to prevent connection exhaustion and maintain session state.
 */
class SupabaseConnector {
  constructor() {
    if (!SupabaseConnector.instance) {
      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
      const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

      if (!supabaseUrl || !supabaseAnonKey) {
        throw new appError(
          "Supabase Environment Variables missing. Check your .env file.",
          false,
          "config/missing-supabase-env"
        );
      }

      this._client = createClient(supabaseUrl, supabaseAnonKey);
      SupabaseConnector.instance = this;
    }
    return SupabaseConnector.instance;
  }

  get client() {
    return this._client;
  }
}

export const supabaseClient = new SupabaseConnector().client;
