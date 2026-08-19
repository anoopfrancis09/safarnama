import "../config.js";
import { store as supabaseStore } from "../../../serverless/supabase.js";

export function createStore() {
  return supabaseStore;
}
