import { describe, expect, it } from "vitest";

import { postLoginPath } from "@/lib/navigation";

describe("postLoginPath", () => {
  it("uses the role's dashboard when no return path is provided", () => {
    expect(postLoginPath(null, "admin")).toBe("/admin/dashboard");
    expect(postLoginPath(null, "hospital")).toBe("/hospital/dashboard");
  });

  it("preserves safe same-origin paths allowed to the authenticated role", () => {
    expect(postLoginPath("/requests?status=open", "hospital")).toBe("/requests?status=open");
    expect(postLoginPath("/donors/new", "admin")).toBe("/donors/new");
  });

  it("redirects role-restricted destinations to the user's authorized dashboard", () => {
    expect(postLoginPath("/admin/dashboard", "hospital")).toBe("/hospital/dashboard");
    expect(postLoginPath("/donors/new", "hospital")).toBe("/hospital/dashboard");
    expect(postLoginPath("/hospital/dashboard", "admin")).toBe("/admin/dashboard");
  });

  it("rejects external and protocol-relative return paths", () => {
    expect(postLoginPath("//attacker.example", "admin")).toBe("/admin/dashboard");
    expect(postLoginPath("https://attacker.example", "hospital")).toBe("/hospital/dashboard");
  });
});
