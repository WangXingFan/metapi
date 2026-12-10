import React, { useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ToastProvider } from "./components/Toast.js";
import { ConfirmProvider } from "./components/ConfirmDialog.js";
import TooltipLayer from "./components/TooltipLayer.js";
import { clearAuthSession, hasValidAuthSession, persistAuthSession } from "./authSession.js";
import { I18nProvider, useI18n } from "./i18n.js";
import { SITE_DOCS_URL, SITE_GITHUB_URL } from "./docsLink.js";
import ImportExport from "./pages/ImportExport.js";
import CheckinLog from "./pages/CheckinLog.js";
import LiteSites from "./pages/LiteSites.js";
import LiteAccounts from "./pages/LiteAccounts.js";
import LiteKeys from "./pages/LiteKeys.js";

function NavIconBase({ children }: { children: React.ReactNode }) {
  return (
    <svg
      className="sidebar-item-icon"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function SitesIcon() {
  return (
    <NavIconBase>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18" />
    </NavIconBase>
  );
}

function AccountsIcon() {
  return (
    <NavIconBase>
      <path d="M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19" />
      <circle cx="10" cy="8" r="3.5" />
      <path d="M20 19v-1.2a3 3 0 0 0-2.4-2.94" />
      <path d="M16 5.2a3 3 0 0 1 0 5.6" />
    </NavIconBase>
  );
}

function KeysIcon() {
  return (
    <NavIconBase>
      <circle cx="8" cy="15" r="3.5" />
      <path d="M10.5 12.5L20 3" />
      <path d="M16 7l3 3" />
      <path d="M19 4l2 2" />
    </NavIconBase>
  );
}

function CheckinIcon() {
  return (
    <NavIconBase>
      <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
      <path d="M3.5 10h17" />
      <path d="M8 3v4M16 3v4" />
      <path d="M9 14.5l2 2 4-4" />
    </NavIconBase>
  );
}

function ImportExportIcon() {
  return (
    <NavIconBase>
      <path d="M8 3v10" />
      <path d="M4.5 9.5L8 13l3.5-3.5" />
      <path d="M16 21V11" />
      <path d="M19.5 14.5L16 11l-3.5 3.5" />
    </NavIconBase>
  );
}

export const sidebarGroups = [
  {
    label: "核心功能",
    items: [
      { to: "/sites", label: "站点", icon: <SitesIcon /> },
      { to: "/accounts", label: "账户", icon: <AccountsIcon /> },
      { to: "/keys", label: "账号 Key", icon: <KeysIcon /> },
      { to: "/checkin", label: "签到", icon: <CheckinIcon /> },
      { to: "/import-export", label: "导入导出", icon: <ImportExportIcon /> },
    ],
  },
];

const navItems = sidebarGroups[0].items.map(({ to, label, icon }) => ({ to, label, icon }));
const THEME_STORAGE_KEY = "metapi_theme";
type ThemeMode = "light" | "dark";

function getInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === "light" || stored === "dark") return stored;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function ThemeToggle() {
  const { t } = useI18n();
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const isDark = theme === "dark";

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  return (
    <button
      type="button"
      className={`theme-toggle ${isDark ? "is-dark" : "is-light"}`}
      aria-label={isDark ? t("切换到浅色模式") : t("切换到深色模式")}
      aria-pressed={isDark}
      title={isDark ? t("切换到浅色模式") : t("切换到深色模式")}
      onClick={() => setTheme(isDark ? "light" : "dark")}
    >
      <span className="theme-toggle-track" aria-hidden="true">
        <span className="theme-toggle-thumb">{isDark ? t("暗") : t("亮")}</span>
      </span>
    </button>
  );
}

function LegacyPathRedirect({ to }: { to: string }) {
  const location = useLocation();
  return <Navigate to={{ pathname: to, search: location.search }} replace />;
}

export function Login({
  onLogin,
  t,
}: {
  onLogin: (token: string) => void;
  t: (text: string) => string;
}) {
  const [token, setToken] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleLogin = async () => {
    if (!token.trim()) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/settings/auth/info", {
        headers: { Authorization: `Bearer ${token.trim()}` },
      });
      if (!res.ok) {
        throw new Error(t("管理员令牌无效"));
      }
      onLogin(token.trim());
    } catch (err: any) {
      setError(err?.message || t("无法连接到服务器"));
      setLoading(false);
    }
  };

  return (
    <main className="login-page">
      <form
        className="card login-form animate-scale-in"
        onSubmit={(event) => {
          event.preventDefault();
          void handleLogin();
        }}
      >
        <h1>
          <img src="/logo.png" alt="" width="40" height="40" />
          Metapi Lite
        </h1>

        <label>
          {t("管理员令牌")}
          <input
            type="password"
            autoComplete="current-password"
            value={token}
            aria-describedby={error ? "login-error" : undefined}
            onChange={(event) => {
              setToken(event.target.value);
              setError("");
            }}
          />
        </label>
        {error && <div id="login-error" role="alert" className="alert alert-error">{error}</div>}

        <button type="submit" className="btn btn-primary" disabled={loading || !token.trim()}>
          {loading ? t("验证中...") : t("登录")}
        </button>
      </form>

      <footer className="login-links">
        <a href={SITE_DOCS_URL} target="_blank" rel="noreferrer">{t("部署文档")}</a>
        <a href={SITE_GITHUB_URL} target="_blank" rel="noreferrer">GitHub</a>
      </footer>
    </main>
  );
}

function AppShell() {
  const { t } = useI18n();
  const [authed, setAuthed] = useState(() => hasValidAuthSession(localStorage));

  useEffect(() => {
    if (!authed) return;
    const timer = setInterval(() => {
      if (hasValidAuthSession(localStorage)) return;
      clearAuthSession(localStorage);
      setAuthed(false);
    }, 60_000);
    return () => clearInterval(timer);
  }, [authed]);

  if (!authed) {
    return (
      <Login
        t={t}
        onLogin={(token) => {
          persistAuthSession(localStorage, token);
          setAuthed(true);
        }}
      />
    );
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-logo">
          <img src="/logo.png" alt="Metapi" style={{ width: 30, height: 30, borderRadius: 8 }} />
          <span className="topbar-logo-text">Metapi Lite</span>
        </div>
        <nav className="topbar-nav" aria-label={t("主导航")}>
          {navItems.map((item) => (
            <NavLink key={item.to} to={item.to} end className={({ isActive }) => `topbar-nav-item ${isActive ? "active" : ""}`}>
              <span className="topbar-nav-icon" aria-hidden="true">{item.icon}</span>
              <span className="topbar-nav-label">{t(item.label)}</span>
            </NavLink>
          ))}
        </nav>
        <div className="topbar-right">
          <ThemeToggle />
          <button
            type="button"
            className="btn btn-ghost"
            style={{ border: "1px solid var(--color-border)", minHeight: 36 }}
            onClick={() => {
              clearAuthSession(localStorage);
              setAuthed(false);
            }}
          >
            {t("退出")}
          </button>
        </div>
      </header>

      <main
        style={{
          maxWidth: 1360,
          margin: "0 auto",
          padding: "28px 24px 48px",
          display: "grid",
          gap: 20,
        }}
        className="main-content"
      >
        <Routes>
          <Route path="/" element={<Navigate to="/sites" replace />} />
          <Route path="/sites" element={<LiteSites />} />
          <Route path="/accounts" element={<LiteAccounts />} />
          <Route path="/keys" element={<LiteKeys />} />
          <Route path="/tokens" element={<LegacyPathRedirect to="/keys" />} />
          <Route path="/checkin" element={<CheckinLog />} />
          <Route path="/import-export" element={<ImportExport />} />
          <Route path="/settings/import-export" element={<LegacyPathRedirect to="/import-export" />} />
          <Route path="*" element={<Navigate to="/sites" replace />} />
        </Routes>
      </main>
    </>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <ToastProvider>
        <ConfirmProvider>
          <AppShell />
          <TooltipLayer />
        </ConfirmProvider>
      </ToastProvider>
    </I18nProvider>
  );
}
