import { state } from './state.js';

const API_BASE = "http://127.0.0.1:8080/api";

export async function apiFetch(path, options = {}) {
  const token = localStorage.getItem("auth_token");
  const headers = {
    "Content-Type": "application/json",
    ...options.headers
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (res.status === 401) {
    localStorage.removeItem("auth_token");
    state.currentUser = null;
    window.dispatchEvent(new CustomEvent("unauthorized"));
    throw new Error("Session expired. Please log in again.");
  }
  return res;
}
