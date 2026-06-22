import { state } from '../state.js';
import { apiFetch } from '../api.js';
import { t } from '../i18n.js';

export function openAuthModal() {
  const modal = document.getElementById("auth-modal");
  if (modal) modal.classList.add("open");
  switchAuthTab("login");
}

export function closeAuthModal() {
  const modal = document.getElementById("auth-modal");
  if (modal) modal.classList.remove("open");
}

export function switchAuthTab(tab) {
  const isLogin = tab === "login";
  
  const tabLogin = document.getElementById("tab-login");
  const tabRegister = document.getElementById("tab-register");
  const formLogin = document.getElementById("form-login");
  const formRegister = document.getElementById("form-register");
  
  if (tabLogin) tabLogin.classList.toggle("active", isLogin);
  if (tabRegister) tabRegister.classList.toggle("active", !isLogin);
  if (formLogin) formLogin.style.display = isLogin ? "block" : "none";
  if (formRegister) formRegister.style.display = isLogin ? "none" : "block";
  
  const errLogin = document.getElementById("login-error");
  const errRegister = document.getElementById("reg-error");
  const succRegister = document.getElementById("reg-success");
  
  if (errLogin) errLogin.textContent = "";
  if (errRegister) errRegister.textContent = "";
  if (succRegister) succRegister.textContent = "";
}

export async function handleLoginSubmit(e) {
  e.preventDefault();
  const usernameEl = document.getElementById("login-username");
  const passwordEl = document.getElementById("login-password");
  const errEl = document.getElementById("login-error");

  const username = usernameEl ? usernameEl.value : "";
  const password = passwordEl ? passwordEl.value : "";

  try {
    const res = await apiFetch("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password })
    });
    if (!res.ok) {
      const errData = await res.json();
      throw new Error(errData.error || "Login failed");
    }
    const data = await res.json();
    localStorage.setItem("auth_token", data.token);
    state.currentUser = data.user;
    
    closeAuthModal();
    updateAuthUI();
    
    // Clear passwords
    if (passwordEl) passwordEl.value = "";

    // Trigger dashboard initialization
    if (window._app && typeof window._app.initializeDashboard === 'function') {
      await window._app.initializeDashboard();
    }
  } catch (err) {
    if (errEl) errEl.textContent = err.message;
  }
}

export async function handleRegisterSubmit(e) {
  e.preventDefault();
  const usernameEl = document.getElementById("reg-username");
  const emailEl = document.getElementById("reg-email");
  const passwordEl = document.getElementById("reg-password");
  const errEl = document.getElementById("reg-error");
  const succEl = document.getElementById("reg-success");

  const username = usernameEl ? usernameEl.value : "";
  const email = emailEl ? emailEl.value : "";
  const password = passwordEl ? passwordEl.value : "";

  try {
    const res = await apiFetch("/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, email, password })
    });
    if (!res.ok) {
      const errData = await res.json();
      throw new Error(errData.error || "Registration failed");
    }
    if (succEl) succEl.textContent = "Registration successful! You can now log in.";
    if (errEl) errEl.textContent = "";
    
    // Clear form fields
    if (usernameEl) usernameEl.value = "";
    if (emailEl) emailEl.value = "";
    if (passwordEl) passwordEl.value = "";
    
    setTimeout(() => switchAuthTab("login"), 1500);
  } catch (err) {
    if (errEl) errEl.textContent = err.message;
    if (succEl) succEl.textContent = "";
  }
}

export function logoutUser() {
  localStorage.removeItem("auth_token");
  state.currentUser = null;
  state.matches = [];
  state.scores = {};
  state.sealedRounds = {};
  
  updateAuthUI();
  
  if (window._app && typeof window._app.renderAll === 'function') {
    window._app.renderAll();
  }
  openAuthModal();
}

export function updateAuthUI() {
  const isAuth = state.currentUser !== null;
  const userInfo = document.getElementById("user-info-block");
  const loginTrigger = document.getElementById("btn-login-trigger");
  const userDisplayName = document.getElementById("user-display-name");

  if (userInfo) userInfo.style.display = isAuth ? "flex" : "none";
  if (loginTrigger) loginTrigger.style.display = isAuth ? "none" : "block";
  if (isAuth && userDisplayName) {
    userDisplayName.textContent = state.currentUser.username;
  }
}

// Attach functions to window for direct HTML onclick/onsubmit bindings
window.openAuthModal = openAuthModal;
window.closeAuthModal = closeAuthModal;
window.switchAuthTab = switchAuthTab;
window.handleLoginSubmit = handleLoginSubmit;
window.handleRegisterSubmit = handleRegisterSubmit;
window.logoutUser = logoutUser;
