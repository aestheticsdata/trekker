import {
  downloadShape,
  duplicateName,
  expiryProblem,
  isShareId,
  MAX_SHARE_SECONDS,
  newShareId,
  SHARE_KIND,
  SHARE_STATE,
  shareState,
} from "@shares/share-rules";

/** TRE-170 — the pure half of share links. */

const NOW = new Date("2026-12-16T12:00:00Z");

function after(seconds: number): Date {
  return new Date(NOW.getTime() + seconds * 1000);
}

describe("ids", () => {
  it("are 22 base64url characters and never repeat", () => {
    const ids = new Set(Array.from({ length: 200 }, () => newShareId()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(isShareId(id)).toBe(true);
  });

  it("refuses anything that is not one", () => {
    expect(isShareId("")).toBe(false);
    expect(isShareId("../../etc/passwd")).toBe(false);
    expect(isShareId("a".repeat(23))).toBe(false);
    expect(isShareId("a+b/c=".padEnd(22, "a"))).toBe(false);
  });
});

describe("state", () => {
  it("is active until the expiry, then expired", () => {
    expect(shareState({ expiresAt: after(1), revokedAt: null }, NOW)).toBe(SHARE_STATE.active);
    expect(shareState({ expiresAt: NOW, revokedAt: null }, NOW)).toBe(SHARE_STATE.expired);
  });

  it("says revoked whatever the expiry", () => {
    expect(shareState({ expiresAt: after(3600), revokedAt: NOW }, NOW)).toBe(SHARE_STATE.revoked);
  });
});

describe("expiry", () => {
  it("accepts a minute to a year", () => {
    expect(expiryProblem(after(60), NOW)).toBeNull();
    expect(expiryProblem(after(MAX_SHARE_SECONDS), NOW)).toBeNull();
  });

  it("refuses the past, the instant and past a year", () => {
    expect(expiryProblem(after(-10), NOW)).not.toBeNull();
    expect(expiryProblem(after(30), NOW)).not.toBeNull();
    expect(expiryProblem(after(MAX_SHARE_SECONDS + 1), NOW)).not.toBeNull();
    expect(expiryProblem(new Date("nonsense"), NOW)).not.toBeNull();
  });
});

describe("names", () => {
  it("finds two roots that would collide in the archive", () => {
    expect(duplicateName(["/a/report.pdf", "/b/report.pdf"])).toBe("report.pdf");
    expect(duplicateName(["/a/one", "/a/two"])).toBeNull();
  });

  it("serves one file as itself", () => {
    expect(downloadShape(["/srv/report.pdf"], true)).toEqual({ filename: "report.pdf", kind: SHARE_KIND.file });
  });

  it("zips one directory under its own name", () => {
    expect(downloadShape(["/srv/photos"], false)).toEqual({ filename: "photos.zip", kind: SHARE_KIND.zip });
  });

  it("names several after the first and how many follow", () => {
    expect(downloadShape(["/srv/a.jpg", "/srv/b.jpg", "/srv/c"], true)).toEqual({
      filename: "a-and-2-more.zip",
      kind: SHARE_KIND.zip,
    });
  });
});
