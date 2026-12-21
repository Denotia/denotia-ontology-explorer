import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sanitizeBrandHomeUrl } from "./main.js";

const currentDir = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(currentDir, "../public");

describe("Local Explorer brand home URL sanitization", () => {
  it("[REQ-VIEW-004] accepts valid https and localhost http origins", () => {
    expect(sanitizeBrandHomeUrl("https://denotia.io")).toBe("https://denotia.io/");
    expect(sanitizeBrandHomeUrl("  https://denotia.io  ")).toBe("https://denotia.io/");
    expect(sanitizeBrandHomeUrl("http://127.0.0.1:5173")).toBe("http://127.0.0.1:5173/");
  });

  it("[REQ-CLD-004] rejects empty, non-http(s), credentialed, and whitespace/control-char URLs", () => {
    const invalidInputs: Array<string | undefined> = [
      undefined,
      "",
      "   ",
      "javascript:alert(1)",
      "data:text/html,<script>",
      "ftp://denotia.io",
      "https://user:pass@denotia.io",
      "https://user@denotia.io",
      "https://:pass@denotia.io",
      "https://denotia.io/with space",
      "https://denotia.io/with\nnewline",
      "https://denotia.io/with\rreturn",
      "https://denotia.io/with\ttab",
      "https://denotia.io/with\u0000null",
      "https://denotia.io/with\u001fctrl",
      "https://denotia.io/with\u007fdel",
      "not-a-valid-url"
    ];

    for (const candidate of invalidInputs) {
      expect(sanitizeBrandHomeUrl(candidate)).toBeNull();
    }
  });
});

describe("Local Explorer static edge security headers and SPA routing", () => {
  it("[REQ-CLD-004] enforces connect-src 'self', frame-ancestors 'none', no-referrer, and SPA fallback", () => {
    const headersPath = resolve(publicDir, "_headers");
    const redirectsPath = resolve(publicDir, "_redirects");

    expect(existsSync(headersPath)).toBe(true);
    expect(existsSync(redirectsPath)).toBe(true);

    const headersText = readFileSync(headersPath, "utf8");
    expect(headersText).toContain("connect-src 'self'");
    expect(headersText).toContain("frame-ancestors 'none'");
    expect(headersText).toContain("Referrer-Policy: no-referrer");

    const redirectsText = readFileSync(redirectsPath, "utf8");
    expect(redirectsText.trim()).toBe("/* /index.html 200");
  });
});
