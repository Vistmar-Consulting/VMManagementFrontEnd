import { describe, expect, it } from "vitest";
import { isWebLink } from "../webLink.js";

describe("isWebLink", () => {
  it("accepts http and https links", () => {
    expect(isWebLink("https://app.fireflies.ai/view/abc")).toBe(true);
    expect(isWebLink(" http://example.com/x ")).toBe(true);
  });
  it("refuses other schemes, bare text and empty values", () => {
    expect(isWebLink("javascript:alert(1)")).toBe(false);
    expect(isWebLink("mailto:a@b.com")).toBe(false);
    expect(isWebLink("example.com")).toBe(false);
    expect(isWebLink("")).toBe(false);
    expect(isWebLink(null)).toBe(false);
  });
});
