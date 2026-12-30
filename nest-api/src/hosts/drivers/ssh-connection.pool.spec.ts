import { EventEmitter } from "node:events";
import { DEFAULT_POOL_SETTINGS, type HostConnectionSpec, SshConnectionPool } from "@hosts/drivers/ssh-connection.pool";

import type { ExternalCall } from "@zeus/interfaces/zeusTypes";

/** What the fake ssh2 client does once asked to connect. */
let onConnect: (client: EventEmitter) => void;

jest.mock("ssh2", () => ({
  Client: class extends EventEmitter {
    connect() {
      onConnect(this);
    }
    sftp(done: (error: null, sftp: object) => void) {
      done(null, {
        end: () => undefined,
        realpath: (_: string, home: (e: null, dir: string) => void) => home(null, "/"),
      });
    }
    destroy() {}
    end() {}
  },
}));

const spec: HostConnectionSpec = {
  hostId: "host-1",
  address: "secret-host.example",
  port: 22,
  username: "someone",
  auth: { kind: "PASSWORD", password: Buffer.from("x") },
};

const failing = (properties: object) => (client: EventEmitter) => {
  setImmediate(() => client.emit("error", Object.assign(new Error("secret-host.example said no"), properties)));
};

/** Every way a connection can end, and what Zeus is told of it. */
const ENDINGS: { name: string; connect: typeof onConnect; told: (string | null)[] }[] = [
  { name: "opened", connect: (client) => setImmediate(() => client.emit("ready")), told: [null] },
  { name: "credential refused", connect: failing({ level: "client-authentication" }), told: [null] },
  { name: "refused by the network", connect: failing({ code: "ECONNREFUSED" }), told: ["EUNREACHABLE"] },
  { name: "timed out", connect: failing({ code: "ETIMEDOUT" }), told: ["ETIMEDOUT"] },
  { name: "never answered", connect: () => undefined, told: ["ETIMEDOUT"] },
  {
    name: "never dialled, on an unreadable key",
    connect: () => {
      throw new Error("Cannot parse privateKey");
    },
    told: [],
  },
];

describe("the connections counted for Zeus (TRE-173)", () => {
  const poolCounting = (calls: ExternalCall[]) =>
    new SshConnectionPool({ ...DEFAULT_POOL_SETTINGS, connectTimeoutMs: 20 }, { record: (call) => calls.push(call) });

  it.each(ENDINGS)("$name: a pooled connection", async ({ connect, told }) => {
    onConnect = connect;
    const calls: ExternalCall[] = [];
    const pool = poolCounting(calls);
    await pool.acquire(spec).catch(() => undefined);
    pool.onApplicationShutdown();

    expect(calls.map((call) => call.failure)).toEqual(told);
    expect(JSON.stringify(calls)).not.toMatch(/secret-host|someone|host-1/);
  });

  it.each(ENDINGS)("$name: a host being tested", async ({ connect, told }) => {
    onConnect = connect;
    const calls: ExternalCall[] = [];
    await poolCounting(calls).probe(spec);
    expect(calls.map((call) => call.failure)).toEqual(told);
  });

  it("counts a connection once, however many requests share it", async () => {
    onConnect = ENDINGS[0].connect;
    const calls: ExternalCall[] = [];
    const pool = poolCounting(calls);
    await Promise.all([pool.acquire(spec), pool.acquire(spec)]);
    await pool.acquire(spec);
    pool.onApplicationShutdown();
    expect(calls).toHaveLength(1);
  });
});
