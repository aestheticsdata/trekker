import { Logger } from "@nestjs/common";
import { readZeusSettings } from "@config/zeus-settings";
import { CronRuns } from "@zeus/cron-runs";
import { errorCode } from "@zeus/error-code";
import { ExternalCalls, FAILURE_REPORTS_PER_MINUTE } from "@zeus/external-calls";
import { ZeusClient } from "@zeus/zeus-client";
import { CRON_JOB, CRON_STATUS, EXTERNAL_API, ZEUS_ENDPOINT } from "@zeus/zeus-names";

const settings = { ingestUrl: "https://zeus.test/api/cron-runs", ingestToken: "token", appName: "trekker" };
const NOW = "2026-12-30T10:00:00.000Z";
const request = jest.fn<Promise<Response>, Parameters<typeof fetch>>();
const realFetch = globalThis.fetch;
let warn: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(NOW) });
  globalThis.fetch = request;
  request.mockReset().mockImplementation(() => Promise.resolve(new Response(null, { status: 202 })));
  warn = jest.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  globalThis.fetch = realFetch;
  warn.mockRestore();
});

const sent = () =>
  request.mock.calls.map(([url, init]) => [
    (url as URL).href,
    JSON.parse(init?.body as string) as Record<string, unknown>,
  ]);

describe("the settings", () => {
  it("are all optional, an empty one counting as unset, and assume no address", () => {
    const unset = { ingestUrl: null, ingestToken: null, appName: "trekker" };
    expect(readZeusSettings({})).toEqual(unset);
    expect(readZeusSettings({ ZEUS_INGEST_URL: "", ZEUS_INGEST_TOKEN: "", ZEUS_APP_NAME: "" })).toEqual(unset);
  });
});

describe("ZeusClient", () => {
  it("sends each kind of report to its own address, with the app's name and the token", async () => {
    const zeus = new ZeusClient(settings);
    await zeus.send(ZEUS_ENDPOINT.cronRuns, { cron: "a-job" });
    await zeus.send(ZEUS_ENDPOINT.callRollups, { api: "a-service" });
    await zeus.send(ZEUS_ENDPOINT.callFailures, { api: "a-service" });
    expect(sent()).toEqual([
      ["https://zeus.test/api/cron-runs", { app: "trekker", cron: "a-job" }],
      ["https://zeus.test/api/external-call-rollups", { app: "trekker", api: "a-service" }],
      ["https://zeus.test/api/external-call-failures", { app: "trekker", api: "a-service" }],
    ]);
    expect(request.mock.calls[0][1]?.headers).toMatchObject({ authorization: "Bearer token" });
  });

  it.each(["ingestUrl", "ingestToken"])("sends nothing without %s", async (name) => {
    await new ZeusClient({ ...settings, [name]: null }).send(ZEUS_ENDPOINT.cronRuns, {});
    expect(request).not.toHaveBeenCalled();
  });

  it("never throws, not even on a malformed address, and says once per breakdown that Zeus takes nothing", async () => {
    await new ZeusClient({ ...settings, ingestUrl: "not an address" }).send(ZEUS_ENDPOINT.cronRuns, {});
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockClear();

    const zeus = new ZeusClient(settings);
    const refuse = () => request.mockResolvedValueOnce(new Response(null, { status: 401 }));
    request.mockRejectedValueOnce(new TypeError("fetch failed"));
    refuse();
    await zeus.send(ZEUS_ENDPOINT.cronRuns, {});
    await zeus.send(ZEUS_ENDPOINT.cronRuns, {});
    expect(warn.mock.calls).toEqual([["Zeus takes no report: cron-runs did not answer (TypeError)"]]);
    await zeus.send(ZEUS_ENDPOINT.cronRuns, {});
    refuse();
    await zeus.send(ZEUS_ENDPOINT.cronRuns, {});
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenLastCalledWith("Zeus takes no report: cron-runs answered 401");
  });
});

describe("errorCode", () => {
  it("gives the network's code or the error's name, never the message", () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:443"), { code: "ECONNREFUSED" });
    expect(errorCode(new TypeError("fetch failed", { cause: refused }))).toBe("ECONNREFUSED");
    expect(errorCode(new RangeError("10.0.0.1 is down"))).toBe("RangeError");
    expect(errorCode("10.0.0.1 is down")).toBe("unknown");
  });
});

describe("CronRuns", () => {
  const cron = CRON_JOB.auditRetention;

  it("reports the outcome, when the run started and how long it took, and no schedule", async () => {
    await new CronRuns(new ZeusClient(settings)).run(cron, () => {
      jest.advanceTimersByTime(1200);
      return Promise.resolve({ status: CRON_STATUS.ok, summary: "3 done" });
    });
    expect(sent()).toEqual([
      [
        "https://zeus.test/api/cron-runs",
        { app: "trekker", cron, status: "ok", summary: "3 done", startedAt: NOW, durationMs: 1200 },
      ],
    ]);
  });

  it("reports an error as failed, without its message, and gives it back unchanged", async () => {
    const error = new RangeError("someone@example.com");
    const runs = new CronRuns(new ZeusClient(settings));
    await expect(runs.run(cron, () => Promise.reject(error))).rejects.toBe(error);
    expect(sent()[0][1]).toMatchObject({ status: "failed", summary: "RangeError" });
  });

  it("does not wait for Zeus", async () => {
    request.mockReturnValue(new Promise(() => undefined));
    const runs = new CronRuns(new ZeusClient(settings));
    const done = runs.run(cron, () => Promise.resolve({ status: CRON_STATUS.ok, summary: "" }));
    await expect(done).resolves.toBeUndefined();
  });
});

describe("ExternalCalls", () => {
  const call = (failure: string | null, tookMs = 0) => ({
    api: EXTERNAL_API.sshHosts,
    startedAt: new Date(Date.now() - tookMs),
    failure,
  });

  it("tells a failure at once, and sends the count of all calls every five minutes", async () => {
    const calls = new ExternalCalls(new ZeusClient(settings));
    calls.onApplicationBootstrap();
    calls.record(call(null, 300));
    expect(request).not.toHaveBeenCalled();
    calls.record(call("ETIMEDOUT", 100));
    const failure = { occurredAt: "2026-12-30T09:59:59.900Z", durationMs: 100, summary: "ETIMEDOUT" };
    expect(sent()).toEqual([
      ["https://zeus.test/api/external-call-failures", { app: "trekker", api: "ssh-hosts", ...failure }],
    ]);

    request.mockClear();
    // Ten minutes: the second window had no call, so it sends nothing.
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    const window = { windowStart: NOW, windowEnd: "2026-12-30T10:05:00.000Z" };
    const count = { totalCalls: 2, failedCalls: 1, avgDurationMs: 200, maxDurationMs: 300 };
    expect(sent()).toEqual([
      ["https://zeus.test/api/external-call-rollups", { app: "trekker", api: "ssh-hosts", ...window, ...count }],
    ]);
    await calls.onApplicationShutdown();
  });

  it("caps the failures reported in a minute, and still counts them all, at shutdown too", async () => {
    const calls = new ExternalCalls(new ZeusClient(settings));
    for (let i = 0; i < 100; i += 1) calls.record(call("EUNREACHABLE"));
    expect(request).toHaveBeenCalledTimes(FAILURE_REPORTS_PER_MINUTE);
    jest.advanceTimersByTime(60_000);
    calls.record(call("EUNREACHABLE"));
    expect(request).toHaveBeenCalledTimes(FAILURE_REPORTS_PER_MINUTE + 1);

    request.mockClear();
    await calls.onApplicationShutdown();
    expect(sent()).toHaveLength(1);
    expect(sent()[0][1]).toMatchObject({ totalCalls: 101, failedCalls: 101 });
  });
});
