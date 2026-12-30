import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  LogOut,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  User as UserIcon,
  X,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import type {
  SummaryLengthPreference,
  ThemePreference,
} from "../../types/auth";
import type { NewsCategory } from "../../types/news";
import {
  normalizeTopicsList,
  sanitizeProfileName,
  validateAvatarUrlInput,
  validateName,
} from "../../utils/authValidation";
import { applyThemePreference } from "../../utils/theme";
import { CATEGORIES } from "../CategoryBar";

interface ProfilePreferencesViewProps {
  onLoggedOut: () => void;
  onBackToDiscover: () => void;
}

export function ProfilePreferencesView({
  onLoggedOut,
  onBackToDiscover,
}: ProfilePreferencesViewProps) {
  const { user, updateProfile, updatePreferences, logout } = useAuth();

  const [name, setName] = useState(user?.name ?? "");
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? "");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);
  const [avatarBroken, setAvatarBroken] = useState(false);

  const [preferredCategories, setPreferredCategories] = useState<NewsCategory[]>(
    user?.preferences.preferredCategories ?? ["Tech", "Global"]
  );
  const [defaultCategory, setDefaultCategory] = useState<NewsCategory>(
    user?.preferences.defaultCategory ?? "Tech"
  );
  const [preferredTopics, setPreferredTopics] = useState<string[]>(
    user?.preferences.preferredTopics ?? []
  );
  const [topicDraft, setTopicDraft] = useState("");
  const [theme, setTheme] = useState<ThemePreference>(
    user?.preferences.theme ?? "system"
  );
  const [summaryLength, setSummaryLength] = useState<SummaryLengthPreference>(
    user?.preferences.summaryLength ?? "medium"
  );
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [prefsSuccess, setPrefsSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    setName(user.name);
    setAvatarUrl(user.avatarUrl ?? "");
    setAvatarBroken(false);
  }, [user?.id, user?.name, user?.avatarUrl]);

  const preferencesSignature = user
    ? JSON.stringify(user.preferences)
    : "";

  useEffect(() => {
    if (!user) return;
    setPreferredCategories(user.preferences.preferredCategories);
    setDefaultCategory(user.preferences.defaultCategory);
    setPreferredTopics(user.preferences.preferredTopics);
    setTheme(user.preferences.theme);
    setSummaryLength(user.preferences.summaryLength);
  }, [user?.id, preferencesSignature]);

  if (!user) return null;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileSuccess(null);

    const cleanedName = sanitizeProfileName(name);
    const nameErr = validateName(cleanedName);
    if (nameErr) {
      setProfileError(nameErr);
      return;
    }

    const avatarErr = validateAvatarUrlInput(avatarUrl);
    if (avatarErr) {
      setProfileError(avatarErr);
      return;
    }

    const normalizedAvatar = avatarUrl.trim() ? avatarUrl.trim() : null;

    setProfileSaving(true);
    try {
      await updateProfile({
        name: cleanedName,
        avatarUrl: normalizedAvatar,
      });
      setAvatarBroken(false);
      setProfileSuccess("Profile updated.");
    } catch (err) {
      setProfileError(
        err instanceof Error ? err.message : "Failed to update profile."
      );
    } finally {
      setProfileSaving(false);
    }
  };

  const toggleCategory = (category: NewsCategory) => {
    setPrefsError(null);
    setPrefsSuccess(null);
    setPreferredCategories((prev) => {
      if (prev.includes(category)) {
        if (prev.length === 1) {
          setPrefsError("Select at least one preferred category.");
          return prev;
        }
        return prev.filter((c) => c !== category);
      }
      return [...prev, category];
    });
  };

  const handleAddTopic = () => {
    setPrefsError(null);
    setPrefsSuccess(null);
    const candidate = topicDraft.trim();
    if (!candidate) return;

    const { topics, error } = normalizeTopicsList([...preferredTopics, candidate]);
    if (error) {
      setPrefsError(error);
      return;
    }
    setPreferredTopics(topics);
    setTopicDraft("");
  };

  const handleRemoveTopic = (topicToRemove: string) => {
    setPrefsError(null);
    setPrefsSuccess(null);
    setPreferredTopics((prev) => prev.filter((t) => t !== topicToRemove));
  };

  const handleSavePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    setPrefsError(null);
    setPrefsSuccess(null);

    if (preferredCategories.length === 0) {
      setPrefsError("Select at least one preferred category.");
      return;
    }

    const { topics, error: topicErr } = normalizeTopicsList(preferredTopics);
    if (topicErr) {
      setPrefsError(topicErr);
      return;
    }

    setPrefsSaving(true);
    try {
      const saved = await updatePreferences({
        preferredCategories,
        defaultCategory,
        preferredTopics: topics,
        theme,
        summaryLength,
      });
      applyThemePreference(saved.theme);
      setPrefsSuccess("Preferences updated.");
    } catch (err) {
      setPrefsError(
        err instanceof Error ? err.message : "Failed to update preferences."
      );
    } finally {
      setPrefsSaving(false);
    }
  };

  const handleLogoutClick = async () => {
    await logout();
    onLoggedOut();
  };

  return (
    <section className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
      {/* Editorial Profile Banner */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E5E7EB] bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex items-center gap-4">
          {user.avatarUrl && !avatarBroken ? (
            <img
              src={user.avatarUrl}
              alt={user.name}
              onError={() => setAvatarBroken(true)}
              className="h-14 w-14 rounded-xl border border-[#E5E7EB] object-cover dark:border-slate-700"
            />
          ) : (
            <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-[#1E3A8A] text-white dark:bg-[#2563EB]">
              <UserIcon className="h-6 w-6" />
            </span>
          )}
          <div>
            <h1 className="font-editorial text-2xl font-bold text-[#111827] sm:text-3xl dark:text-white">
              {user.name}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#6B7280] dark:text-slate-300">
              <span>{user.email}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 rounded-md border border-[#059669]/25 bg-[#059669]/10 px-2 py-0.5 text-[11px] font-semibold text-[#059669] dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Verified ({user.authProviders.join(", ")})
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBackToDiscover}
            className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-4 py-2 text-xs font-semibold text-[#111827] transition-colors hover:bg-[#F3F4F6] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Back to Discover
          </button>
          <button
            type="button"
            onClick={handleLogoutClick}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-[#DC2626] transition-colors hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950/70"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Profile Settings */}
        <form
          onSubmit={handleSaveProfile}
          className="rounded-xl border border-[#E5E7EB] bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-[#111827]"
          noValidate
        >
          <div className="mb-5 flex items-center gap-2.5 border-b border-[#E5E7EB] pb-3.5 dark:border-slate-800">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1E3A8A]/10 text-[#1E3A8A] dark:bg-blue-500/20 dark:text-blue-300">
              <UserIcon className="h-4 w-4" />
            </span>
            <h2 className="text-base font-semibold text-[#111827] dark:text-white">
              Profile Details
            </h2>
          </div>

          {profileError && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-[#DC2626] dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{profileError}</span>
            </div>
          )}

          {profileSuccess && (
            <div
              role="status"
              className="mb-4 flex items-start gap-2 rounded-lg border border-[#059669]/30 bg-[#059669]/10 px-3.5 py-2.5 text-xs text-[#059669] dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{profileSuccess}</span>
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label
                htmlFor="profile-email-readonly"
                className="mb-1.5 block text-xs font-semibold text-[#6B7280] dark:text-slate-400"
              >
                Account Email (read-only)
              </label>
              <input
                id="profile-email-readonly"
                type="email"
                readOnly
                disabled
                value={user.email}
                className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2.5 text-sm text-[#6B7280] dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400"
              />
            </div>

            <div>
              <label
                htmlFor="profile-name"
                className="mb-1.5 block text-xs font-semibold text-[#111827] dark:text-slate-300"
              >
                Display Name
              </label>
              <input
                id="profile-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2.5 text-sm text-[#111827] focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="profile-avatar"
                className="mb-1.5 block text-xs font-semibold text-[#111827] dark:text-slate-300"
              >
                Avatar URL
              </label>
              <input
                id="profile-avatar"
                type="url"
                value={avatarUrl}
                onChange={(e) => setAvatarUrl(e.target.value)}
                placeholder="https://example.com/avatar.png (leave blank to clear)"
                className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2.5 text-sm text-[#111827] placeholder:text-[#6B7280] focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <button
              type="submit"
              disabled={profileSaving}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#1E3A8A] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#172554] disabled:opacity-60 dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
            >
              {profileSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{profileSaving ? "Saving profile..." : "Save profile"}</span>
            </button>
          </div>
        </form>

        {/* Preferences Settings */}
        <form
          onSubmit={handleSavePreferences}
          className="rounded-xl border border-[#E5E7EB] bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-[#111827]"
          noValidate
        >
          <div className="mb-5 flex items-center gap-2.5 border-b border-[#E5E7EB] pb-3.5 dark:border-slate-800">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#059669]/10 text-[#059669] dark:bg-emerald-500/20 dark:text-emerald-300">
              <SlidersHorizontal className="h-4 w-4" />
            </span>
            <h2 className="text-base font-semibold text-[#111827] dark:text-white">
              Reading Preferences
            </h2>
          </div>

          {prefsError && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-[#DC2626] dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{prefsError}</span>
            </div>
          )}

          {prefsSuccess && (
            <div
              role="status"
              className="mb-4 flex items-start gap-2 rounded-lg border border-[#059669]/30 bg-[#059669]/10 px-3.5 py-2.5 text-xs text-[#059669] dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{prefsSuccess}</span>
            </div>
          )}

          <div className="space-y-5">
            <div>
              <span className="mb-2 block text-xs font-semibold text-[#111827] dark:text-slate-300">
                Preferred Categories
              </span>
              <div className="flex flex-wrap gap-2">
                {CATEGORIES.map((category) => {
                  const selected = preferredCategories.includes(category);
                  return (
                    <button
                      key={category}
                      type="button"
                      onClick={() => toggleCategory(category)}
                      aria-pressed={selected}
                      className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors ${
                        selected
                          ? "bg-[#1E3A8A] text-white dark:bg-[#2563EB]"
                          : "border border-[#E5E7EB] bg-[#F9FAFB] text-[#111827] hover:bg-[#F3F4F6] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      {category}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="prefs-default-category"
                  className="mb-1.5 block text-xs font-semibold text-[#111827] dark:text-slate-300"
                >
                  Default Category
                </label>
                <select
                  id="prefs-default-category"
                  value={defaultCategory}
                  onChange={(e) =>
                    setDefaultCategory(e.target.value as NewsCategory)
                  }
                  className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2.5 text-sm text-[#111827] focus:border-[#1E3A8A] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="prefs-theme"
                  className="mb-1.5 block text-xs font-semibold text-[#111827] dark:text-slate-300"
                >
                  Theme
                </label>
                <select
                  id="prefs-theme"
                  value={theme}
                  onChange={(e) => setTheme(e.target.value as ThemePreference)}
                  className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2.5 text-sm text-[#111827] focus:border-[#1E3A8A] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="system">System</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="prefs-summary-length"
                  className="mb-1.5 block text-xs font-semibold text-[#111827] dark:text-slate-300"
                >
                  Summary Length
                </label>
                <select
                  id="prefs-summary-length"
                  value={summaryLength}
                  onChange={(e) =>
                    setSummaryLength(e.target.value as SummaryLengthPreference)
                  }
                  className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2.5 text-sm text-[#111827] focus:border-[#1E3A8A] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="short">Short</option>
                  <option value="medium">Medium</option>
                  <option value="detailed">Detailed</option>
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="prefs-topic-input"
                className="mb-1.5 block text-xs font-semibold text-[#111827] dark:text-slate-300"
              >
                Preferred Topics ({preferredTopics.length}/15)
              </label>
              <div className="flex gap-2">
                <input
                  id="prefs-topic-input"
                  type="text"
                  value={topicDraft}
                  onChange={(e) => setTopicDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddTopic();
                    }
                  }}
                  placeholder="e.g. artificial intelligence, semiconductors"
                  className="flex-1 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2.5 text-sm text-[#111827] placeholder:text-[#6B7280] focus:border-[#1E3A8A] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={handleAddTopic}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-4 py-2 text-xs font-semibold text-[#111827] transition-colors hover:bg-[#F3F4F6] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </div>

              {preferredTopics.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {preferredTopics.map((topic) => (
                    <span
                      key={topic}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#1E3A8A]/20 bg-[#1E3A8A]/5 px-2.5 py-1 text-xs font-semibold text-[#1E3A8A] dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
                    >
                      <span>{topic}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${topic}`}
                        onClick={() => handleRemoveTopic(topic)}
                        className="rounded p-0.5 hover:bg-[#1E3A8A]/15 dark:hover:bg-blue-900/40"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={prefsSaving}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#1E3A8A] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#172554] disabled:opacity-60 dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
            >
              {prefsSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {prefsSaving ? "Saving preferences..." : "Save preferences"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
