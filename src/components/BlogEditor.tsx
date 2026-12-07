import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";

import {
  AdminApiError,
  type AdminPost,
  type AuthStatus,
  type BlogPostInput,
  createAdminPost,
  deleteAdminPost,
  fetchAdminPosts,
  fetchAuthStatus,
  loginAdmin,
  logoutAdmin,
  updateAdminPost,
} from "../lib/admin-api";
import { estimateReadTime, formatPostDate, slugify } from "../lib/blog-parser";
import { validatePostSlug } from "../lib/blog-serializer";
import { AppLink, navigate } from "../lib/router";
import { cn } from "../lib/utils";
import { MarkdownContent } from "./MarkdownContent";

type StudioPhase = "checking" | "unconfigured" | "unavailable" | "login" | "authenticated";
type EditorViewMode = "write" | "preview" | "split";

interface EditorFormState {
  title: string;
  slug: string;
  date: string;
  tagsInput: string;
  summary: string;
  draft: boolean;
  externalUrl: string;
  content: string;
}

type PendingDiscardAction =
  | { type: "select-post"; post: AdminPost }
  | { type: "new-post" }
  | { type: "reload" };

type SuccessBannerState =
  | {
      kind: "saved";
      slug: string;
      commitSha: string;
      commitUrl: string;
    }
  | {
      kind: "deleted";
      slug: string;
      commitUrl: string;
    };

interface ErrorBannerState {
  message: string;
  status?: number;
}

type ToolbarAction =
  | "h2"
  | "h3"
  | "bold"
  | "italic"
  | "code"
  | "code-block"
  | "quote"
  | "list"
  | "link";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const TOOLBAR_ITEMS: ReadonlyArray<{ action: ToolbarAction; label: string; title: string }> = [
  { action: "h2", label: "H2", title: "Heading 2" },
  { action: "h3", label: "H3", title: "Heading 3" },
  { action: "bold", label: "Bold", title: "Bold text" },
  { action: "italic", label: "Italic", title: "Italic text" },
  { action: "code", label: "Code", title: "Inline code" },
  { action: "code-block", label: "Code block", title: "Fenced code block" },
  { action: "quote", label: "Quote", title: "Blockquote" },
  { action: "list", label: "List", title: "Bulleted list" },
  { action: "link", label: "Link", title: "Insert link" },
];

function getTodayLocalIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function createBlankForm(prefillSlug = ""): EditorFormState {
  return {
    title: "",
    slug: prefillSlug,
    date: getTodayLocalIsoDate(),
    tagsInput: "",
    summary: "",
    draft: false,
    externalUrl: "",
    content: "",
  };
}

function postToForm(post: AdminPost): EditorFormState {
  return {
    title: post.title,
    slug: post.slug,
    date: post.publishedAt || getTodayLocalIsoDate(),
    tagsInput: post.tags.join(", "),
    summary: post.summary,
    draft: post.draft,
    externalUrl: post.externalUrl ?? "",
    content: post.content,
  };
}

function areFormsEqual(a: EditorFormState, b: EditorFormState): boolean {
  return (
    a.title === b.title &&
    a.slug === b.slug &&
    a.date === b.date &&
    a.tagsInput === b.tagsInput &&
    a.summary === b.summary &&
    a.draft === b.draft &&
    a.externalUrl === b.externalUrl &&
    a.content === b.content
  );
}

function parseTagsInput(value: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of value.split(",")) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    tags.push(trimmed);
  }
  return tags;
}

function countWords(markdown: string): number {
  const plain = markdown
    .replace(/```[^\n]*\n/g, " ")
    .replace(/```|~~~/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_~\-|]/g, " ")
    .trim();

  if (!plain) {
    return 0;
  }

  return plain.split(/\s+/).filter(Boolean).length;
}

function sortPostsDescending(posts: readonly AdminPost[]): AdminPost[] {
  return [...posts].sort((a, b) => {
    const dateCompare = b.publishedAt.localeCompare(a.publishedAt);
    if (dateCompare !== 0) {
      return dateCompare;
    }
    return a.title.localeCompare(b.title);
  });
}

function validateExternalUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "External URL must start with http:// or https://.";
    }
    return null;
  } catch {
    return "Enter a valid http:// or https:// URL.";
  }
}

function applyMarkdownToolbarAction(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  action: ToolbarAction,
): { nextValue: string; nextStart: number; nextEnd: number } {
  const before = value.slice(0, selectionStart);
  const selected = value.slice(selectionStart, selectionEnd);
  const after = value.slice(selectionEnd);

  const needsLeadingNewline =
    before.length > 0 && !before.endsWith("\n") ? "\n" : "";

  switch (action) {
    case "h2": {
      const text = selected || "Heading";
      const insert = `${needsLeadingNewline}## ${text}`;
      const start = before.length + needsLeadingNewline.length + 3;
      return {
        nextValue: before + insert + after,
        nextStart: start,
        nextEnd: start + text.length,
      };
    }

    case "h3": {
      const text = selected || "Subheading";
      const insert = `${needsLeadingNewline}### ${text}`;
      const start = before.length + needsLeadingNewline.length + 4;
      return {
        nextValue: before + insert + after,
        nextStart: start,
        nextEnd: start + text.length,
      };
    }

    case "bold": {
      const text = selected || "bold text";
      const insert = `**${text}**`;
      const start = before.length + 2;
      return {
        nextValue: before + insert + after,
        nextStart: start,
        nextEnd: start + text.length,
      };
    }

    case "italic": {
      const text = selected || "italic text";
      const insert = `*${text}*`;
      const start = before.length + 1;
      return {
        nextValue: before + insert + after,
        nextStart: start,
        nextEnd: start + text.length,
      };
    }

    case "code": {
      const text = selected || "code";
      const insert = `\`${text}\``;
      const start = before.length + 1;
      return {
        nextValue: before + insert + after,
        nextStart: start,
        nextEnd: start + text.length,
      };
    }

    case "code-block": {
      const text = selected || "// code";
      const prefix = `${needsLeadingNewline}\`\`\`ts\n`;
      const suffix =
        after.length > 0 && !after.startsWith("\n") ? "\n```\n" : "\n```";
      const start = before.length + prefix.length;
      return {
        nextValue: before + prefix + text + suffix + after,
        nextStart: start,
        nextEnd: start + text.length,
      };
    }

    case "quote": {
      const rawText = selected || "Quote";
      const quoted = rawText
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
      const insert = `${needsLeadingNewline}${quoted}`;
      const start = before.length + needsLeadingNewline.length;
      return {
        nextValue: before + insert + after,
        nextStart: start,
        nextEnd: start + quoted.length,
      };
    }

    case "list": {
      const rawText = selected || "List item";
      const listed = rawText
        .split("\n")
        .map((line) => `- ${line}`)
        .join("\n");
      const insert = `${needsLeadingNewline}${listed}`;
      const start = before.length + needsLeadingNewline.length;
      return {
        nextValue: before + insert + after,
        nextStart: start,
        nextEnd: start + listed.length,
      };
    }

    case "link": {
      const label = selected || "link text";
      const urlPlaceholder = "https://";
      const insert = `[${label}](${urlPlaceholder})`;
      const urlStart = before.length + label.length + 3;
      return {
        nextValue: before + insert + after,
        nextStart: urlStart,
        nextEnd: urlStart + urlPlaceholder.length,
      };
    }
  }
}

export function BlogEditor({
  initialSlug,
}: {
  initialSlug?: string;
}): React.ReactNode {
  const [phase, setPhase] = useState<StudioPhase>("checking");
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [unavailableMessage, setUnavailableMessage] = useState<string>("");

  // Sign-in state
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Studio posts & repo metadata
  const [posts, setPosts] = useState<AdminPost[]>([]);
  const [postsLoaded, setPostsLoaded] = useState(false);
  const [postsLoading, setPostsLoading] = useState(false);
  const [repoInfo, setRepoInfo] = useState<{ repo: string; branch: string } | null>(
    null,
  );

  // Editor state
  const [editingPost, setEditingPost] = useState<AdminPost | null>(null);
  const [form, setForm] = useState<EditorFormState>(() => createBlankForm());
  const [savedSnapshot, setSavedSnapshot] = useState<EditorFormState>(() =>
    createBlankForm(),
  );
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [showExternalUrl, setShowExternalUrl] = useState(false);
  const [viewMode, setViewMode] = useState<EditorViewMode>(() =>
    typeof window !== "undefined" && window.innerWidth >= 1024 ? "split" : "write",
  );

  // Action / feedback state
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [pendingDiscard, setPendingDiscard] =
    useState<PendingDiscardAction | null>(null);
  const [successBanner, setSuccessBanner] = useState<SuccessBannerState | null>(
    null,
  );
  const [errorBanner, setErrorBanner] = useState<ErrorBannerState | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastSyncedSlugRef = useRef<string | undefined>(undefined);
  const saveHandlerRef = useRef<() => void>(() => {});

  const isDirty = useMemo(
    () => !areFormsEqual(form, savedSnapshot),
    [form, savedSnapshot],
  );

  const parsedTags = useMemo(
    () => parseTagsInput(form.tagsInput),
    [form.tagsInput],
  );

  const trimmedSlug = form.slug.trim();
  const slugValidationError = useMemo(() => {
    if (!trimmedSlug) {
      return null;
    }
    return validatePostSlug(trimmedSlug);
  }, [trimmedSlug]);

  const externalUrlError = useMemo(
    () => validateExternalUrl(form.externalUrl),
    [form.externalUrl],
  );

  const isDateValid = ISO_DATE_PATTERN.test(form.date.trim());
  const hasBodyOrExternal =
    form.content.trim().length > 0 || form.externalUrl.trim().length > 0;

  const canSubmit = Boolean(
    form.title.trim() &&
      trimmedSlug &&
      slugValidationError === null &&
      isDateValid &&
      externalUrlError === null &&
      hasBodyOrExternal,
  );

  const wordCount = useMemo(() => countWords(form.content), [form.content]);
  const readTime = useMemo(
    () => estimateReadTime(form.content),
    [form.content],
  );

  const applyPostToEditor = useCallback((post: AdminPost, syncUrl = true) => {
    const nextForm = postToForm(post);
    setEditingPost(post);
    setForm(nextForm);
    setSavedSnapshot(nextForm);
    setSlugManuallyEdited(true);
    setShowExternalUrl(Boolean(post.externalUrl));
    setConfirmingDelete(false);
    setPendingDiscard(null);
    setErrorBanner(null);
    if (syncUrl) {
      lastSyncedSlugRef.current = post.slug;
      navigate(`/blog/write/${encodeURIComponent(post.slug)}`);
    }
  }, []);

  const resetToNewPost = useCallback((syncUrl = true, prefillSlug = "") => {
    const blank = createBlankForm(prefillSlug);
    setEditingPost(null);
    setForm(blank);
    setSavedSnapshot(blank);
    setSlugManuallyEdited(Boolean(prefillSlug));
    setShowExternalUrl(false);
    setConfirmingDelete(false);
    setPendingDiscard(null);
    setErrorBanner(null);
    if (syncUrl) {
      lastSyncedSlugRef.current = undefined;
      navigate("/blog/write");
    }
  }, []);

  const loadPosts = useCallback(
    async (options?: {
      targetSlug?: string;
      preserveCurrent?: boolean;
      forceReplaceForm?: boolean;
    }) => {
      setPostsLoading(true);
      setErrorBanner(null);
      try {
        const data = await fetchAdminPosts();
        const sorted = sortPostsDescending(data.posts);
        setPosts(sorted);
        setRepoInfo({ repo: data.repo, branch: data.branch });
        setPostsLoaded(true);

        const desiredSlug = options?.targetSlug;
        if (desiredSlug) {
          const matched = sorted.find((post) => post.slug === desiredSlug);
          if (matched) {
            if (options?.forceReplaceForm || !options?.preserveCurrent) {
              const nextForm = postToForm(matched);
              setEditingPost(matched);
              setForm(nextForm);
              setSavedSnapshot(nextForm);
              setSlugManuallyEdited(true);
              setShowExternalUrl(Boolean(matched.externalUrl));
              setConfirmingDelete(false);
              lastSyncedSlugRef.current = matched.slug;
            } else {
              setEditingPost(matched);
            }
          } else if (options?.forceReplaceForm) {
            resetToNewPost(true);
            setErrorBanner({
              message: `Post "${desiredSlug}" no longer exists in GitHub.`,
            });
          } else {
            const validPrefill =
              validatePostSlug(desiredSlug) === null ? desiredSlug : "";
            const blank = createBlankForm(validPrefill);
            setEditingPost(null);
            setForm(blank);
            setSavedSnapshot(blank);
            setSlugManuallyEdited(Boolean(validPrefill));
            setShowExternalUrl(false);
            lastSyncedSlugRef.current = desiredSlug;
            setErrorBanner({
              message: `No existing post matched "${desiredSlug}". Starting a new post.`,
            });
          }
        } else if (options?.forceReplaceForm) {
          resetToNewPost(false);
        }
      } catch (err) {
        if (err instanceof AdminApiError) {
          if (err.status === 401) {
            setPhase("login");
            setLoginError("Your session expired. Please sign in again.");
            return;
          }
          if (err.status === 503) {
            setUnavailableMessage(err.message);
            setPhase("unavailable");
            return;
          }
          setErrorBanner({ message: err.message, status: err.status });
        } else {
          setErrorBanner({
            message:
              err instanceof Error
                ? err.message
                : "Failed to load posts from GitHub.",
          });
        }
      } finally {
        setPostsLoading(false);
      }
    },
    [resetToNewPost],
  );

  const checkSession = useCallback(async () => {
    setPhase("checking");
    setUnavailableMessage("");
    setLoginError(null);
    try {
      const status = await fetchAuthStatus();
      setAuthStatus(status);
      if (!status.configured) {
        setPhase("unconfigured");
        return;
      }
      if (status.authenticated) {
        setPhase("authenticated");
        void loadPosts({ targetSlug: initialSlug });
        return;
      }
      setPhase("login");
    } catch (err) {
      if (err instanceof AdminApiError) {
        setUnavailableMessage(err.message);
      } else if (err instanceof Error) {
        setUnavailableMessage(err.message);
      } else {
        setUnavailableMessage("Unable to reach the blog studio API.");
      }
      setPhase("unavailable");
    }
  }, [initialSlug, loadPosts]);

  // Initial auth check on mount
  useEffect(() => {
    void checkSession();
    // Only run on mount; subsequent route changes are synced via the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync external route changes (e.g., browser back/forward on /blog/write/:slug)
  useEffect(() => {
    if (phase !== "authenticated" || !postsLoaded) {
      return;
    }
    if (initialSlug === lastSyncedSlugRef.current) {
      return;
    }

    lastSyncedSlugRef.current = initialSlug;
    if (!initialSlug) {
      resetToNewPost(false);
      return;
    }

    const matched = posts.find((post) => post.slug === initialSlug);
    if (matched) {
      applyPostToEditor(matched, false);
    } else {
      const validPrefill =
        validatePostSlug(initialSlug) === null ? initialSlug : "";
      resetToNewPost(false, validPrefill);
      setErrorBanner({
        message: `No existing post matched "${initialSlug}". Starting a new post.`,
      });
    }
  }, [applyPostToEditor, initialSlug, phase, posts, postsLoaded, resetToNewPost]);

  async function handleLogin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password || isLoggingIn) {
      return;
    }
    setIsLoggingIn(true);
    setLoginError(null);
    try {
      const result = await loginAdmin(password);
      if (result.authenticated) {
        setPassword("");
        setShowPassword(false);
        setPhase("authenticated");
        void loadPosts({ targetSlug: initialSlug });
      } else {
        setLoginError("Sign-in failed. Please try again.");
      }
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.status === 503) {
          setUnavailableMessage(err.message);
          setPhase("unavailable");
          return;
        }
        setLoginError(err.message);
      } else {
        setLoginError(
          err instanceof Error ? err.message : "Failed to sign in.",
        );
      }
    } finally {
      setIsLoggingIn(false);
    }
  }

  async function handleLogout() {
    try {
      await logoutAdmin();
    } catch {
      // Clear local session state even if network request fails.
    }
    setPosts([]);
    setPostsLoaded(false);
    setRepoInfo(null);
    setSuccessBanner(null);
    setErrorBanner(null);
    setPendingDiscard(null);
    setConfirmingDelete(false);
    resetToNewPost(false);
    setPhase("login");
  }

  function handleSelectPost(post: AdminPost) {
    if (editingPost?.slug === post.slug) {
      return;
    }
    if (isDirty) {
      setPendingDiscard({ type: "select-post", post });
      return;
    }
    setSuccessBanner(null);
    applyPostToEditor(post, true);
  }

  function handleRequestNewPost() {
    if (!editingPost && !isDirty) {
      return;
    }
    if (isDirty) {
      setPendingDiscard({ type: "new-post" });
      return;
    }
    setSuccessBanner(null);
    resetToNewPost(true);
  }

  function handleRequestReload() {
    if (postsLoading) {
      return;
    }
    if (isDirty) {
      setPendingDiscard({ type: "reload" });
      return;
    }
    void loadPosts({
      targetSlug: editingPost?.slug,
      forceReplaceForm: Boolean(editingPost),
    });
  }

  function handleConfirmDiscard() {
    const action = pendingDiscard;
    setPendingDiscard(null);
    if (!action) {
      return;
    }

    setSuccessBanner(null);
    if (action.type === "select-post") {
      applyPostToEditor(action.post, true);
    } else if (action.type === "new-post") {
      resetToNewPost(true);
    } else if (action.type === "reload") {
      void loadPosts({
        targetSlug: editingPost?.slug,
        forceReplaceForm: Boolean(editingPost),
      });
    }
  }

  function handleTitleChange(nextTitle: string) {
    setForm((prev) => ({
      ...prev,
      title: nextTitle,
      slug:
        !editingPost && !slugManuallyEdited ? slugify(nextTitle) : prev.slug,
    }));
  }

  function handleSlugChange(nextSlug: string) {
    setSlugManuallyEdited(true);
    setForm((prev) => ({ ...prev, slug: nextSlug }));
  }

  function handleToolbarClick(action: ToolbarAction) {
    const textarea = textareaRef.current;
    const selectionStart = textarea?.selectionStart ?? form.content.length;
    const selectionEnd = textarea?.selectionEnd ?? form.content.length;

    const { nextValue, nextStart, nextEnd } = applyMarkdownToolbarAction(
      form.content,
      selectionStart,
      selectionEnd,
      action,
    );

    setForm((prev) => ({ ...prev, content: nextValue }));

    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextStart, nextEnd);
    });
  }

  const handleSave = useCallback(async () => {
    if (!canSubmit || isSaving || isDeleting) {
      return;
    }

    setIsSaving(true);
    setErrorBanner(null);
    setSuccessBanner(null);
    setPendingDiscard(null);

    const payload: BlogPostInput = {
      slug: trimmedSlug,
      title: form.title.trim(),
      date: form.date.trim(),
      summary: form.summary.trim(),
      tags: parsedTags,
      draft: form.draft,
      externalUrl: form.externalUrl.trim() || undefined,
      content: form.content,
    };

    try {
      const result = editingPost
        ? await updateAdminPost({
            ...payload,
            sha: editingPost.sha,
            originalSlug:
              editingPost.slug !== payload.slug ? editingPost.slug : undefined,
          })
        : await createAdminPost(payload);

      const savedPost = result.post;
      const previousSlug = editingPost?.slug;

      setPosts((prev) => {
        const filtered = prev.filter(
          (post) => post.slug !== previousSlug && post.slug !== savedPost.slug,
        );
        return sortPostsDescending([...filtered, savedPost]);
      });

      const nextForm = postToForm(savedPost);
      setEditingPost(savedPost);
      setForm(nextForm);
      setSavedSnapshot(nextForm);
      setSlugManuallyEdited(true);
      setShowExternalUrl(Boolean(savedPost.externalUrl));
      setConfirmingDelete(false);

      lastSyncedSlugRef.current = savedPost.slug;
      navigate(`/blog/write/${encodeURIComponent(savedPost.slug)}`);

      setSuccessBanner({
        kind: "saved",
        slug: savedPost.slug,
        commitSha: result.commitSha,
        commitUrl: result.commitUrl,
      });
    } catch (err) {
      if (err instanceof AdminApiError) {
        setErrorBanner({ message: err.message, status: err.status });
      } else {
        setErrorBanner({
          message:
            err instanceof Error ? err.message : "Failed to save post.",
        });
      }
    } finally {
      setIsSaving(false);
    }
  }, [
    canSubmit,
    editingPost,
    form.content,
    form.date,
    form.draft,
    form.externalUrl,
    form.summary,
    form.title,
    isDeleting,
    isSaving,
    parsedTags,
    trimmedSlug,
  ]);

  saveHandlerRef.current = () => {
    void handleSave();
  };

  // Cmd/Ctrl + S shortcut
  useEffect(() => {
    if (phase !== "authenticated") {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        saveHandlerRef.current();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [phase]);

  async function handleConfirmDelete() {
    if (!editingPost || isDeleting || isSaving) {
      return;
    }

    setIsDeleting(true);
    setErrorBanner(null);
    setSuccessBanner(null);

    try {
      const deletedSlug = editingPost.slug;
      const result = await deleteAdminPost(editingPost.slug, editingPost.sha);

      setPosts((prev) => prev.filter((post) => post.slug !== deletedSlug));
      resetToNewPost(true);
      setSuccessBanner({
        kind: "deleted",
        slug: result.slug,
        commitUrl: result.commitUrl,
      });
    } catch (err) {
      setConfirmingDelete(false);
      if (err instanceof AdminApiError) {
        setErrorBanner({ message: err.message, status: err.status });
      } else {
        setErrorBanner({
          message:
            err instanceof Error ? err.message : "Failed to delete post.",
        });
      }
    } finally {
      setIsDeleting(false);
    }
  }

  // --- Phase: Checking auth ---
  if (phase === "checking") {
    return (
      <div className="mx-auto max-w-[420px] py-12">
        <div className="rounded-md border border-border bg-card p-6 text-center">
          <div className="mx-auto h-2 w-2 animate-pulse rounded-full bg-foreground/60" />
          <p className="mt-3 text-[14px] text-muted-foreground">
            Checking studio session…
          </p>
        </div>
      </div>
    );
  }

  // --- Phase: API unconfigured / unavailable ---
  if (phase === "unconfigured" || phase === "unavailable") {
    const missingEnv = authStatus?.missingEnv ?? [];

    return (
      <div className="mx-auto max-w-[540px] py-6">
        <div className="mb-6">
          <AppLink
            href="/blog"
            className="inline-flex items-center gap-1.5 text-[14px] text-muted-foreground transition hover:text-foreground"
          >
            <span aria-hidden="true">←</span>
            <span>Back to blog</span>
          </AppLink>
        </div>

        <div className="rounded-md border border-border bg-card p-6 sm:p-8">
          <h1 className="font-serif text-[30px] font-normal leading-tight text-foreground">
            {phase === "unconfigured"
              ? "Blog studio not configured"
              : "Blog studio API unavailable"}
          </h1>

          {phase === "unconfigured" ? (
            <p className="mt-3 text-[14.5px] leading-7 text-muted-foreground">
              Add the missing environment variables to your Vercel project (or
              local <code className="font-mono text-[13px] text-foreground">.env.local</code>)
              to enable writing and publishing posts directly to GitHub.
            </p>
          ) : (
            <p className="mt-3 text-[14.5px] leading-7 text-muted-foreground">
              The studio could not reach its serverless API endpoints. If you are
              running locally, start the dev server with{" "}
              <code className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[12.5px] text-foreground">
                vercel dev
              </code>{" "}
              so the <code className="font-mono text-[13px] text-foreground">/api/*</code>{" "}
              routes are available alongside Vite.
            </p>
          )}

          {missingEnv.length > 0 && (
            <div className="mt-5 rounded-md border border-border bg-background p-4">
              <p className="text-[12px] font-medium uppercase tracking-wider text-muted-foreground">
                Missing environment variables
              </p>
              <ul className="mt-2.5 flex flex-wrap gap-2">
                {missingEnv.map((envName) => (
                  <li
                    key={envName}
                    className="rounded border border-border bg-muted/60 px-2.5 py-1 font-mono text-[12.5px] text-foreground"
                  >
                    {envName}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {phase === "unavailable" && unavailableMessage && (
            <p className="mt-4 rounded-md border border-border bg-muted/40 px-3.5 py-2.5 font-mono text-[12.5px] text-muted-foreground">
              {unavailableMessage}
            </p>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void checkSession()}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-foreground bg-foreground px-4 text-[13.5px] font-medium text-background transition hover:opacity-90"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry</span>
            </button>
            <AppLink
              href="/blog"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border px-4 text-[13.5px] text-muted-foreground transition hover:border-foreground hover:text-foreground"
            >
              <span aria-hidden="true">←</span>
              <span>Back to blog</span>
            </AppLink>
          </div>
        </div>
      </div>
    );
  }

  // --- Phase: Sign-in gate ---
  if (phase === "login") {
    return (
      <div className="mx-auto max-w-[420px] py-8">
        <div className="mb-6">
          <AppLink
            href="/blog"
            className="inline-flex items-center gap-1.5 text-[14px] text-muted-foreground transition hover:text-foreground"
          >
            <span aria-hidden="true">←</span>
            <span>Back to blog</span>
          </AppLink>
        </div>

        <div className="rounded-md border border-border bg-card p-6 sm:p-8">
          <div className="flex items-center gap-2.5 text-muted-foreground">
            <Lock className="h-4 w-4" />
            <span className="font-mono text-[11.5px] uppercase tracking-wider">
              Admin access
            </span>
          </div>

          <h1 className="mt-3 font-serif text-[32px] font-normal leading-tight text-foreground">
            Blog Studio
          </h1>
          <p className="mt-2 text-[14px] leading-6 text-muted-foreground">
            Sign in with your admin password to draft, edit, and publish posts.
          </p>

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="studio-password"
                className="block text-[13px] font-medium text-foreground"
              >
                Password
              </label>
              <div className="relative mt-1.5">
                <input
                  id="studio-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  autoFocus
                  placeholder="Enter admin password"
                  className="h-10 w-full rounded-md border border-border bg-background pl-3 pr-10 text-[14px] text-foreground placeholder:text-muted-foreground/60 transition focus:border-foreground focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition hover:text-foreground"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {loginError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-foreground/30 bg-muted/60 px-3 py-2.5 text-[13px] text-foreground"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <span>{loginError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={!password || isLoggingIn}
              className="inline-flex h-10 w-full items-center justify-center rounded-md bg-foreground px-4 text-[14px] font-medium text-background transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isLoggingIn ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // --- Phase: Authenticated Studio ---
  const showWritePane = viewMode === "write" || viewMode === "split";
  const showPreviewPane = viewMode === "preview" || viewMode === "split";
  const isRenamingSlug = Boolean(
    editingPost && trimmedSlug && editingPost.slug !== trimmedSlug,
  );

  return (
    <div>
      {/* Studio header bar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <AppLink
            href="/blog"
            className="inline-flex items-center gap-1.5 text-[14px] text-muted-foreground transition hover:text-foreground"
          >
            <span aria-hidden="true">←</span>
            <span>Blog</span>
          </AppLink>
          {repoInfo && (
            <>
              <span aria-hidden="true" className="text-border">
                /
              </span>
              <span className="font-mono text-[12px] text-muted-foreground">
                {repoInfo.repo} · {repoInfo.branch}
              </span>
            </>
          )}
          {isDirty && (
            <span className="rounded-full border border-foreground/30 px-2 py-0.5 text-[11px] leading-none text-foreground">
              Unsaved
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRequestNewPost}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border px-3 text-[13px] text-foreground transition hover:border-foreground"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New post</span>
          </button>
          <button
            type="button"
            onClick={handleRequestReload}
            disabled={postsLoading}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border px-3 text-[13px] text-muted-foreground transition hover:border-foreground hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", postsLoading && "animate-spin")}
            />
            <span>Reload</span>
          </button>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border px-3 text-[13px] text-muted-foreground transition hover:border-foreground hover:text-foreground"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </div>

      {/* Feedback banners */}
      {successBanner && (
        <div
          role="status"
          className="mb-5 flex flex-wrap items-start justify-between gap-3 rounded-md border border-foreground/30 bg-card px-4 py-3 text-[13.5px]"
        >
          <div className="flex items-start gap-2.5">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-foreground" />
            <div className="space-y-1">
              <p className="text-foreground">
                {successBanner.kind === "saved"
                  ? "Committed to GitHub — Vercel will redeploy in ~30 seconds."
                  : `Deleted "${successBanner.slug}" from GitHub — Vercel will redeploy in ~30 seconds.`}
              </p>
              <div className="flex flex-wrap items-center gap-3 text-[13px]">
                <a
                  href={successBanner.commitUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-muted-foreground underline decoration-border underline-offset-4 transition hover:text-foreground hover:decoration-foreground"
                >
                  <span>
                    View commit
                    {successBanner.kind === "saved" && successBanner.commitSha
                      ? ` (${successBanner.commitSha.slice(0, 7)})`
                      : ""}
                  </span>
                  <ExternalLink className="h-3 w-3" />
                </a>
                {successBanner.kind === "saved" && (
                  <AppLink
                    href={`/blog/${encodeURIComponent(successBanner.slug)}`}
                    className="text-muted-foreground underline decoration-border underline-offset-4 transition hover:text-foreground hover:decoration-foreground"
                  >
                    View post
                  </AppLink>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSuccessBanner(null)}
            aria-label="Dismiss notification"
            className="rounded p-1 text-muted-foreground transition hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="mb-5 flex flex-wrap items-start justify-between gap-3 rounded-md border border-foreground/40 bg-muted/60 px-4 py-3 text-[13.5px]"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-foreground" />
            <div className="space-y-2">
              <p className="text-foreground">{errorBanner.message}</p>
              <div className="flex flex-wrap items-center gap-2">
                {errorBanner.status === 409 && (
                  <button
                    type="button"
                    onClick={() =>
                      void loadPosts({
                        targetSlug: editingPost?.slug,
                        forceReplaceForm: true,
                      })
                    }
                    className="inline-flex h-7 items-center gap-1.5 rounded-full border border-foreground bg-foreground px-3 text-[12px] font-medium text-background transition hover:opacity-90"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Reload latest</span>
                  </button>
                )}
                {errorBanner.status === 401 && (
                  <button
                    type="button"
                    onClick={() => {
                      setLoginError("Your session expired. Please sign in again.");
                      setPhase("login");
                    }}
                    className="inline-flex h-7 items-center rounded-full border border-foreground bg-foreground px-3 text-[12px] font-medium text-background transition hover:opacity-90"
                  >
                    Sign in again
                  </button>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            aria-label="Dismiss error"
            className="rounded p-1 text-muted-foreground transition hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Inline unsaved-edits guard */}
      {pendingDiscard && (
        <div
          role="alert"
          className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-md border border-foreground/40 bg-card px-4 py-3 text-[13.5px]"
        >
          <p className="text-foreground">
            You have unsaved changes. Discard them and{" "}
            {pendingDiscard.type === "select-post"
              ? `switch to "${pendingDiscard.post.title}"?`
              : pendingDiscard.type === "new-post"
                ? "start a new post?"
                : "reload posts from GitHub?"}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleConfirmDiscard}
              className="inline-flex h-7 items-center rounded-full border border-foreground bg-foreground px-3 text-[12.5px] font-medium text-background transition hover:opacity-90"
            >
              Discard changes
            </button>
            <button
              type="button"
              onClick={() => setPendingDiscard(null)}
              className="inline-flex h-7 items-center rounded-full border border-border px-3 text-[12.5px] text-muted-foreground transition hover:border-foreground hover:text-foreground"
            >
              Keep editing
            </button>
          </div>
        </div>
      )}

      {/* Existing posts strip */}
      <section aria-label="Existing posts" className="mb-6">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <h2 className="font-mono text-[11.5px] uppercase tracking-wider text-muted-foreground">
            Posts {postsLoaded ? `(${posts.length})` : ""}
          </h2>
          <span className="text-[12px] text-muted-foreground">
            {editingPost ? `Editing /blog/${editingPost.slug}` : "Creating new post"}
          </span>
        </div>

        {postsLoading && !postsLoaded ? (
          <div className="rounded-md border border-border bg-card px-4 py-3 text-[13.5px] text-muted-foreground">
            Loading posts from GitHub…
          </div>
        ) : posts.length === 0 ? (
          <div className="rounded-md border border-border bg-card px-4 py-3 text-[13.5px] text-muted-foreground">
            No posts in repository yet. Write your first post below.
          </div>
        ) : (
          <div className="flex gap-2.5 overflow-x-auto pb-1.5">
            {posts.map((post) => {
              const isActive = editingPost?.slug === post.slug;
              return (
                <button
                  key={post.slug}
                  type="button"
                  onClick={() => handleSelectPost(post)}
                  aria-current={isActive ? "true" : undefined}
                  className={cn(
                    "min-w-[210px] max-w-[260px] shrink-0 rounded-md border px-3.5 py-2.5 text-left transition",
                    isActive
                      ? "border-foreground bg-foreground/[0.06]"
                      : "border-border bg-card hover:border-foreground/60",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-1 text-[13.5px] font-medium leading-5 text-foreground">
                      {post.title}
                    </span>
                    {post.draft && (
                      <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[10.5px] leading-none text-muted-foreground">
                        Draft
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[12px] text-muted-foreground tabular-nums">
                    {post.publishedAt && (
                      <time dateTime={post.publishedAt}>
                        {formatPostDate(post.publishedAt)}
                      </time>
                    )}
                    <span className="truncate font-mono text-[11px] opacity-75">
                      /{post.slug}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Metadata card */}
      <section
        aria-label="Post metadata"
        className="rounded-md border border-border bg-card p-5 sm:p-6"
      >
        <div>
          <label htmlFor="post-title" className="sr-only">
            Title
          </label>
          <input
            id="post-title"
            type="text"
            value={form.title}
            onChange={(event) => handleTitleChange(event.target.value)}
            placeholder="Post title"
            className="w-full border-b border-border bg-transparent pb-3 font-serif text-[28px] font-normal leading-tight text-foreground placeholder:text-muted-foreground/50 transition focus:border-foreground focus:outline-none sm:text-[32px]"
          />
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-[minmax(0,1fr)_180px]">
          <div>
            <label
              htmlFor="post-slug"
              className="block text-[12.5px] font-medium text-muted-foreground"
            >
              Slug
            </label>
            <input
              id="post-slug"
              type="text"
              value={form.slug}
              onChange={(event) => handleSlugChange(event.target.value)}
              placeholder="my-post-slug"
              spellCheck={false}
              className={cn(
                "mt-1.5 h-9 w-full rounded-md border bg-background px-3 font-mono text-[13px] text-foreground placeholder:text-muted-foreground/50 transition focus:outline-none",
                slugValidationError
                  ? "border-foreground"
                  : "border-border focus:border-foreground",
              )}
            />
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[12px]">
              {slugValidationError ? (
                <span className="text-foreground">{slugValidationError}</span>
              ) : (
                <span className="font-mono text-muted-foreground">
                  /blog/{trimmedSlug || "your-slug"}
                </span>
              )}
              {isRenamingSlug && !slugValidationError && (
                <span className="text-muted-foreground">
                  Will rename from /{editingPost?.slug}
                </span>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="post-date"
              className="block text-[12.5px] font-medium text-muted-foreground"
            >
              Date
            </label>
            <input
              id="post-date"
              type="date"
              value={form.date}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, date: event.target.value }))
              }
              className="mt-1.5 h-9 w-full rounded-md border border-border bg-background px-3 text-[13.5px] text-foreground tabular-nums transition [color-scheme:light] focus:border-foreground focus:outline-none dark:[color-scheme:dark]"
            />
          </div>
        </div>

        <div className="mt-4">
          <label
            htmlFor="post-tags"
            className="block text-[12.5px] font-medium text-muted-foreground"
          >
            Tags <span className="font-normal opacity-75">(comma-separated)</span>
          </label>
          <input
            id="post-tags"
            type="text"
            value={form.tagsInput}
            onChange={(event) =>
              setForm((prev) => ({ ...prev, tagsInput: event.target.value }))
            }
            placeholder="engineering, typescript, tooling"
            className="mt-1.5 h-9 w-full rounded-md border border-border bg-background px-3 text-[13.5px] text-foreground placeholder:text-muted-foreground/50 transition focus:border-foreground focus:outline-none"
          />
          {parsedTags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {parsedTags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-border px-2.5 py-0.5 text-[12px] text-muted-foreground"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="mt-4">
          <label
            htmlFor="post-summary"
            className="block text-[12.5px] font-medium text-muted-foreground"
          >
            Summary
          </label>
          <textarea
            id="post-summary"
            rows={2}
            value={form.summary}
            onChange={(event) =>
              setForm((prev) => ({ ...prev, summary: event.target.value }))
            }
            placeholder="A short one or two sentence description shown on the blog index."
            className="mt-1.5 w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-[14px] leading-6 text-foreground placeholder:text-muted-foreground/50 transition focus:border-foreground focus:outline-none"
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <label className="inline-flex cursor-pointer items-center gap-2.5 text-[13.5px] text-foreground">
            <input
              type="checkbox"
              checked={form.draft}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, draft: event.target.checked }))
              }
              className="h-4 w-4 rounded border-border accent-foreground"
            />
            <span>Save as draft — hidden on production</span>
          </label>

          <button
            type="button"
            onClick={() => setShowExternalUrl((prev) => !prev)}
            aria-expanded={showExternalUrl}
            className="inline-flex items-center gap-1 text-[13px] text-muted-foreground transition hover:text-foreground"
          >
            <span>External URL (optional)</span>
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 transition-transform",
                showExternalUrl && "rotate-180",
              )}
            />
          </button>
        </div>

        {showExternalUrl && (
          <div className="mt-3">
            <label
              htmlFor="post-external-url"
              className="block text-[12.5px] font-medium text-muted-foreground"
            >
              External URL
            </label>
            <input
              id="post-external-url"
              type="url"
              value={form.externalUrl}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, externalUrl: event.target.value }))
              }
              placeholder="https://example.com/article"
              className="mt-1.5 h-9 w-full rounded-md border border-border bg-background px-3 font-mono text-[13px] text-foreground placeholder:text-muted-foreground/50 transition focus:border-foreground focus:outline-none"
            />
            {externalUrlError ? (
              <p className="mt-1.5 text-[12px] text-foreground">
                {externalUrlError}
              </p>
            ) : (
              <p className="mt-1.5 text-[12px] text-muted-foreground">
                When set, the blog index links directly to this external article
                (Markdown body becomes optional).
              </p>
            )}
          </div>
        )}
      </section>

      {/* Editor & Live Preview section */}
      <section aria-label="Post content" className="mt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Editor view mode"
            className="inline-flex items-center gap-1 rounded-full border border-border bg-card p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "write"}
              onClick={() => setViewMode("write")}
              className={cn(
                "rounded-full px-3 py-1 text-[13px] transition",
                viewMode === "write"
                  ? "bg-foreground font-medium text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Write
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "preview"}
              onClick={() => setViewMode("preview")}
              className={cn(
                "rounded-full px-3 py-1 text-[13px] transition",
                viewMode === "preview"
                  ? "bg-foreground font-medium text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Preview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "split"}
              onClick={() => setViewMode("split")}
              className={cn(
                "hidden rounded-full px-3 py-1 text-[13px] transition lg:inline-flex",
                viewMode === "split"
                  ? "bg-foreground font-medium text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Split
            </button>
          </div>

          <div className="text-[12.5px] text-muted-foreground tabular-nums">
            {wordCount} {wordCount === 1 ? "word" : "words"} · {readTime}
          </div>
        </div>

        <div
          className={cn(
            "grid gap-5",
            viewMode === "split" && "lg:grid-cols-2",
          )}
        >
          {/* Write pane */}
          {showWritePane && (
            <div className="flex min-w-0 flex-col overflow-hidden rounded-md border border-border bg-card">
              <div
                role="toolbar"
                aria-label="Markdown formatting"
                className="flex flex-wrap items-center gap-1 border-b border-border bg-muted/30 px-2.5 py-2"
              >
                {TOOLBAR_ITEMS.map((item) => (
                  <button
                    key={item.action}
                    type="button"
                    title={item.title}
                    onClick={() => handleToolbarClick(item.action)}
                    className="rounded px-2 py-1 font-mono text-[12px] text-muted-foreground transition hover:bg-muted hover:text-foreground"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <label htmlFor="post-content" className="sr-only">
                Markdown content
              </label>
              <textarea
                ref={textareaRef}
                id="post-content"
                value={form.content}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, content: event.target.value }))
                }
                placeholder="Write your post in Markdown…"
                className="min-h-[440px] w-full flex-1 resize-y bg-transparent p-4 font-mono text-[13.5px] leading-7 text-foreground placeholder:text-muted-foreground/50 focus:outline-none"
              />
            </div>
          )}

          {/* Live Preview pane */}
          {showPreviewPane && (
            <div
              className={cn(
                "min-h-[440px] min-w-0 rounded-md border border-border bg-card p-5 sm:p-6",
                viewMode === "split" && "hidden lg:block",
              )}
            >
              <article>
                <header>
                  <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground tabular-nums">
                    {form.date && (
                      <time dateTime={form.date}>
                        {formatPostDate(form.date)}
                      </time>
                    )}
                    {form.date && <span aria-hidden="true">·</span>}
                    <span>{readTime}</span>
                    {form.draft && (
                      <span className="rounded-full border border-border px-2 py-0.5 text-[11px] leading-none">
                        Draft
                      </span>
                    )}
                  </div>

                  <h1
                    className={cn(
                      "mt-2.5 font-serif text-[32px] font-normal leading-[1.1] sm:text-[36px]",
                      form.title.trim()
                        ? "text-foreground"
                        : "text-muted-foreground/50",
                    )}
                  >
                    {form.title.trim() || "Untitled post"}
                  </h1>

                  {form.summary.trim() && (
                    <p className="mt-3 text-[15px] leading-7 text-muted-foreground">
                      {form.summary.trim()}
                    </p>
                  )}

                  {parsedTags.length > 0 && (
                    <div className="mt-3.5 flex flex-wrap gap-1.5">
                      {parsedTags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full border border-border px-2.5 py-0.5 text-[12px] text-muted-foreground"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </header>

                <hr className="my-6 border-t border-border" />

                {form.content.trim() ? (
                  <MarkdownContent content={form.content} />
                ) : form.externalUrl.trim() ? (
                  <p className="text-[14.5px] leading-7 text-muted-foreground">
                    External article linking to{" "}
                    <span className="font-mono text-[13px] text-foreground">
                      {form.externalUrl.trim()}
                    </span>
                    .
                  </p>
                ) : (
                  <p className="text-[14.5px] leading-7 text-muted-foreground/70">
                    Start writing Markdown to see a live preview.
                  </p>
                )}
              </article>
            </div>
          )}
        </div>
      </section>

      {/* Action bar */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-5">
        <div>
          {editingPost &&
            (confirmingDelete ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] text-foreground">
                  Delete this post?
                </span>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => void handleConfirmDelete()}
                  className="inline-flex h-8 items-center rounded-full border border-foreground bg-foreground px-3.5 text-[13px] font-medium text-background transition hover:opacity-90 disabled:opacity-50"
                >
                  {isDeleting ? "Deleting…" : "Confirm delete"}
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setConfirmingDelete(false)}
                  className="inline-flex h-8 items-center rounded-full border border-border px-3 text-[13px] text-muted-foreground transition hover:border-foreground hover:text-foreground disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={isSaving || isDeleting}
                onClick={() => setConfirmingDelete(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border px-3.5 text-[13.5px] text-muted-foreground transition hover:border-foreground hover:text-foreground disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete</span>
              </button>
            ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="hidden font-mono text-[12px] text-muted-foreground sm:inline">
            ⌘/Ctrl + S
          </span>
          <button
            type="button"
            disabled={!canSubmit || isSaving || isDeleting}
            onClick={() => void handleSave()}
            className="inline-flex h-9 items-center justify-center rounded-full bg-foreground px-5 text-[13.5px] font-medium text-background transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {editingPost
              ? isSaving
                ? "Saving…"
                : "Save changes"
              : isSaving
                ? "Publishing…"
                : "Publish post"}
          </button>
        </div>
      </div>
    </div>
  );
}
