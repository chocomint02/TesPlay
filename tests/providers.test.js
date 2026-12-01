import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto, { randomBytes } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import {
  mkdtemp,
  writeFile,
  mkdir,
  symlink,
  rm,
  realpath,
} from "node:fs/promises";
import express from "express";
import { registerProviderRoutes } from "../server/providers.js";
import {
  addressClass,
  validateRemoteUrl,
  requestRemote,
  remoteData,
  containedPath,
  parseRange,
  rewriteHls,
  subtitleToVtt,
} from "../server/media.js";
import { encryptJSON, decryptJSON } from "../server/security.js";

const lan = Object.values(os.networkInterfaces())
  .flat()
  .find(
    (x) =>
      x.family === "IPv4" &&
      !x.internal &&
      addressClass(x.address) === "private",
  )?.address;
async function listen(app, host = "127.0.0.1") {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, host, resolve));
  return {
    server,
    url: `http://${host === "0.0.0.0" ? lan : host}:${server.address().port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}
async function fixture(t, options = {}) {
  const temp = await mkdtemp(path.join(os.tmpdir(), "aperture-provider-"));
  const app = express();
  app.use(express.json());
  const connections = options.connections || new Map();
  let counter = connections.size;
  const key = options.key || randomBytes(32);
  app.use((req, res, next) => {
    if (req.headers.authorization !== "fixture")
      return res.status(401).json({ error: "Sign in" });
    req.user = { id: "owner" };
    req.session = { id: req.headers["x-session"] || "session" };
    req.profile = req.headers["x-profile"] || "p1";
    next();
  });
  const ctx = {
    sealMedia: (value) =>
      Buffer.from(
        encryptJSON(value, key, "media-resource:v1"),
        "base64",
      ).toString("base64url"),
    openMedia: (token) =>
      decryptJSON(
        Buffer.from(token, "base64url").toString("base64"),
        key,
        "media-resource:v1",
      ),
    stars: () => options.stars || [],
    getProfileId: (req) => req.profile,
    getConnection: (_req, id) => {
      const c = connections.get(id);
      if (!c) throw Object.assign(new Error("Not found"), { status: 404 });
      return c;
    },
    saveConnection: (_req, c) => {
      const id = c.id || String(++counter);
      const previous = connections.get(id);
      const saved = {
        ...previous,
        ...c,
        id,
        config: { ...previous?.config, ...c.config },
      };
      connections.set(id, saved);
      return { id, type: saved.type, name: saved.name };
    },
  };
  registerProviderRoutes(app, ctx, { remoteData: options.remoteData, resolveYouTube: options.resolveYouTube });
  app.use((err, _req, res, _next) =>
    res.status(err.status || 500).json({ error: err.message }),
  );
  const server = await listen(app);
  t.after(async () => {
    await server.close();
    await rm(temp, { recursive: true, force: true });
  });
  return {
    ...server,
    temp,
    connections,
    key,
    add: (type, config) => {
      const id = String(++counter);
      connections.set(id, { id, type, name: type, config });
      return id;
    },
    request: (url, options = {}) =>
      fetch(server.url + url, {
        ...options,
        headers: { Authorization: "fixture", ...options.headers },
      }),
  };
}

test("URL policy rejects loopback, cloud metadata, mapped IPv6, credentials and unsupported protocols", async () => {
  for (const url of [
    "http://127.0.0.1",
    "http://2130706433",
    "http://[::1]",
    "http://[::ffff:7f00:1]",
    "http://169.254.169.254/latest",
    "http://100.100.100.200",
    "http://168.63.129.16",
    "http://metadata.google.internal",
    "http://localhost",
    "file:///etc/passwd",
    "http://user:pass@example.com",
  ])
    assert.throws(() => validateRemoteUrl(url), url);
  assert.equal(addressClass("10.4.0.2"), "private");
  assert.equal(addressClass("192.168.1.8"), "private");
  assert.equal(addressClass("8.8.8.8"), "public");
  assert.equal(addressClass("0:0:0:0:0:0:0:1"), "blocked");
  assert.equal(addressClass("::ffff:169.254.169.254"), "blocked");
  await assert.rejects(() => requestRemote("http://169.254.169.254/latest"));
});

test("HLS rewrites nested manifests, segments, audio renditions and encrypted-stream key URIs", () => {
  const urls = [];
  const result = rewriteHls(
    '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin?token=secret"\n#EXT-X-MEDIA:TYPE=AUDIO,URI="audio/index.m3u8"\n../variant.m3u8\nsegment.ts\n',
    "https://media.example/parent/master.m3u8",
    (url) => {
      urls.push(url);
      return `/api/media/${urls.length}`;
    },
  );
  assert.equal(urls[0], "https://media.example/parent/key.bin?token=secret");
  assert.equal(urls[2], "https://media.example/variant.m3u8");
  assert.equal(urls.length, 4);
  assert.ok(!result.includes("secret"));
  assert.ok(!result.includes("media.example"));
  assert.match(result, /URI="\/api\/media\/1"/);
});

test("byte ranges handle suffixes and malformed/multiple ranges; SRT timestamps become browser captions", () => {
  assert.deepEqual(parseRange("bytes=2-5", 10), { start: 2, end: 5 });
  assert.deepEqual(parseRange("bytes=-3", 10), { start: 7, end: 9 });
  assert.deepEqual(parseRange("bytes=7-", 10), { start: 7, end: 9 });
  for (const range of [
    "bytes=9-1",
    "bytes=10-",
    "bytes=0-1,4-5",
    "bytes=-0",
    "bytes=-",
  ])
    assert.equal(parseRange(range, 10), false);
  assert.equal(
    subtitleToVtt("1\n00:00:00,000 --> 00:00:01,500\nHello"),
    "WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.500\nHello",
  );
});

test(
  "remote requests reject private hosts without explicit configuration and revalidate redirect targets",
  { skip: !lan },
  async (t) => {
    const upstream = await listen((_req, res) => {
      res.writeHead(302, {
        Location: "http://169.254.169.254/latest/meta-data",
      });
      res.end();
    }, "0.0.0.0");
    t.after(upstream.close);
    await assert.rejects(
      () => requestRemote(upstream.url),
      /restricted network/,
    );
    await assert.rejects(
      () => requestRemote(upstream.url, { allowedPrivateHosts: [lan] }),
      /not allowed/,
    );
  },
);

test('media requests reuse an authorized provider connection while forbidden addresses remain blocked',async t=>{
 if(!lan)return t.skip('No private LAN address');let opened=0;
 const server=http.createServer((req,res)=>res.end('segment'));server.on('connection',()=>opened++);await new Promise(resolve=>server.listen(0,'0.0.0.0',resolve));t.after(()=>{server.closeAllConnections();server.close();});
 const url=`http://${lan}:${server.address().port}/segment`;
 for(let i=0;i<2;i++){const response=await requestRemote(url,{allowedPrivateHosts:[lan]});await new Promise((resolve,reject)=>{response.on('data',()=>{});response.once('end',resolve);response.once('error',reject);});}
 assert.equal(opened,1);await assert.rejects(requestRemote(url),/restricted network/);
});

