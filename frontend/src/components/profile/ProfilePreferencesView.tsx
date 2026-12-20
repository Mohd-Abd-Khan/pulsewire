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

  // Profile form state
  const [name, setName] = useState(user?.name ?? "");
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? "");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);
  const [avatarBroken, setAvatarBroken] = useState(false);

  // Preferences form state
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

  useEffect(() => {
    if (!user) return;
    setPreferredCategories(user.preferences.preferredCategories);
    setDefaultCategory(user.preferences.defaultCategory);
    setPreferredTopics(user.preferences.preferredTopics);
    setTheme(user.preferences.theme);
    setSummaryLength(user.preferences.summaryLength);
  }, [user?.id, user?.preferences]);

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
    <section className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 pb-4 dark:border-slate-800">
        <div className="flex items-center gap-3">
          {user.avatarUrl && !avatarBroken ? (
            <img
              src={user.avatarUrl}
              alt={user.name}
              onError={() => setAvatarBroken(true)}
              className="h-12 w-12 rounded-full border border-stone-200 object-cover dark:border-slate-700"
            />
          ) : (
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-900 text-white dark:bg-indigo-600">
              <UserIcon className="h-5 w-5" />
            </span>
          )}
          <div>
            <h1 className="font-editorial text-2xl font-bold text-slate-900 dark:text-slate-100">
              {user.name}
            </h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>{user.email}</span>
              <span>•</span>
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="h-3.5 w-3.5" />
                Verified ({user.authProviders.join(", ")})
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBackToDiscover}
            className="rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-stone-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Back to Discover
          </button>
          <button
            type="button"
            onClick={handleLogoutClick}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70"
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
          className="rounded-2xl border border-stone-200 bg-white p-6 shadow-xs lg:col-span-5 dark:border-slate-800 dark:bg-slate-900"
          noValidate
        >
          <div className="mb-4 flex items-center gap-2">
            <UserIcon className="h-4 w-4 text-slate-700 dark:text-slate-300" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Profile Details
            </h2>
          </div>

          {profileError && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{profileError}</span>
            </div>
          )}

          {profileSuccess && (
            <div
              role="status"
              className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{profileSuccess}</span>
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label
                htmlFor="profile-email-readonly"
                className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400"
              >
                Account Email (read-only)
              </label>
              <input
                id="profile-email-readonly"
                type="email"
                readOnly
                disabled
                value={user.email}
                className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400"
              />
            </div>

            <div>
              <label
                htmlFor="profile-name"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Display Name
              </label>
              <input
                id="profile-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="profile-avatar"
                className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Avatar URL
              </label>
              <input
                id="profile-avatar"
                type="url"
                value={avatarUrl}
                onChange={(e) => setAvatarUrl(e.target.value)}
                placeholder="https://example.com/avatar.png (leave blank to clear)"
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <button
              type="submit"
              disabled={profileSaving}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-indigo-600 dark:hover:bg-indigo-500"
            >
              {profileSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{profileSaving ? "Saving profile..." : "Save profile"}</span>
            </button>
          </div>
        </form>

        {/* Preferences Settings */}
        <form
          onSubmit={handleSavePreferences}
          className="rounded-2xl border border-stone-200 bg-white p-6 shadow-xs lg:col-span-7 dark:border-slate-800 dark:bg-slate-900"
          noValidate
        >
          <div className="mb-4 flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-slate-700 dark:text-slate-300" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Reading Preferences
            </h2>
          </div>

          {prefsError && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{prefsError}</span>
            </div>
          )}

          {prefsSuccess && (
            <div
              role="status"
              className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{prefsSuccess}</span>
            </div>
          )}

          <div className="space-y-5">
            <div>
              <span className="mb-2 block text-xs font-semibold text-slate-700 dark:text-slate-300">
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
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                        selected
                          ? "bg-slate-900 text-white dark:bg-indigo-600"
                          : "border border-stone-300 bg-stone-50 text-slate-700 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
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
                  className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Default Category
                </label>
                <select
                  id="prefs-default-category"
                  value={defaultCategory}
                  onChange={(e) =>
                    setDefaultCategory(e.target.value as NewsCategory)
                  }
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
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
                  className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Theme
                </label>
                <select
                  id="prefs-theme"
                  value={theme}
                  onChange={(e) => setTheme(e.target.value as ThemePreference)}
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="system">System</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="prefs-summary-length"
                  className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Summary Length
                </label>
                <select
                  id="prefs-summary-length"
                  value={summaryLength}
                  onChange={(e) =>
                    setSummaryLength(e.target.value as SummaryLengthPreference)
                  }
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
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
                className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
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
                  className="flex-1 rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={handleAddTopic}
                  className="inline-flex items-center gap-1 rounded-xl border border-stone-300 bg-stone-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </div>

              {preferredTopics.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {preferredTopics.map((topic) => (
                    <span
                      key={topic}
                      className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-800 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-200"
                    >
                      <span>{topic}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${topic}`}
                        onClick={() => handleRemoveTopic(topic)}
                        className="rounded-full p-0.5 hover:bg-indigo-200/70 dark:hover:bg-indigo-900"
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
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-indigo-600 dark:hover:bg-indigo-500"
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
