/**
 * Session cookie helpers. Works on plain Request objects so Route Handlers stay
 * testable without the Next.js runtime.
 *
 * With Secure cookies the `__Host-` prefix is used: the browser then refuses the
 * cookie unless it is Secure, Path=/ and has no Domain, which blocks subdomain tampering.
 */

export interface CookieSettings {
  secure: boolean;
  sameSite: "lax" | "strict" | "none";
}

export const sessionCookieName = (secure: boolean) => (secure ? "__Host-salla_app_session" : "salla_app_session");

export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function serializeSessionCookie(value: string, expiresAt: Date, s: CookieSettings): string {
  const attrs = [
    `${sessionCookieName(s.secure)}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    `SameSite=${s.sameSite[0].toUpperCase()}${s.sameSite.slice(1)}`,
    `Expires=${expiresAt.toUTCString()}`,
  ];
  if (s.secure) attrs.push("Secure");
  // Needed for the cookie to be sent inside a third-party iframe (Salla dashboard) in Chromium.
  if (s.sameSite === "none") attrs.push("Partitioned");
  return attrs.join("; ");
}

export function clearSessionCookie(s: CookieSettings): string {
  return serializeSessionCookie("", new Date(0), s);
}
