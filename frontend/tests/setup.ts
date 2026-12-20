import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { resetClientAuthStateForTests } from "../src/api/client";

afterEach(() => {
  cleanup();
  resetClientAuthStateForTests();
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.classList.remove("dark");
  delete document.documentElement.dataset.theme;
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});
