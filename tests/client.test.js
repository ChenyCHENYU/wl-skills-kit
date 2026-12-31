import { afterEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { once } from "node:events";
import http from "node:http";

const require = createRequire(import.meta.url);
const client = require("../mcp/api/client");
const { wlsFetch } = client;
const {
  buildRequest,
  parseResponse,
  retryAfterMilliseconds,
  retryDelayMilliseconds,
} = client._internal;
const servers = [];

async function listen(handler) {
  const server = http.createServer(handler);
  await once(server.listen(0, "127.0.0.1"), "listening");
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) =>
    new Promise((resolve) => server.close(resolve))));
});

describe("MCP backend client", () => {
  it("保留业务页面上下文请求头且不允许覆盖鉴权头", () => {
    const result = buildRequest(
      "https://gateway.example/sit-api/system/dictModule/save",
      {
        method: "POST",
        body: { strSn: "plSteelmaking" },
        headers: {
          menuid: "24",
          menuname: "业务字典",
          menupath: "dataDic",
          menupermission: "sys_businessDict",
          Authorization: "invalid",
        },
      },
      { token: "secret", sysAppNo: "produce" },
      "request-dict",
    );
    expect(result.requestOptions.headers).toMatchObject({
      menuid: "24",
      menuname: "%E4%B8%9A%E5%8A%A1%E5%AD%97%E5%85%B8",
      menupath: "dataDic",
      menupermission: "sys_businessDict",
      Authorization: "Bearer secret",
      sysAppNo: "produce",
    });
  });

  it("构造带应用、当前应用和 requestId 的请求", () => {
    const result = buildRequest(
      "https://gateway.example/uat-api/system/test",
      { method: "POST", body: { id: "1" } },
      { token: "secret", sysAppNo: "mdata", dict: { sysOnlyCurrentApp: true } },
      "request-1",
    );
    expect(result.requestOptions).toMatchObject({
      method: "POST",
      path: "/uat-api/system/test",
      headers: {
        Authorization: "Bearer secret",
        sysAppNo: "mdata",
        sysOnlyCurrentApp: "true",
        "X-WL-Skills-Request-Id": "request-1",
      },
    });
  });

  it("HTTP 非 2xx 即使业务 code=2000 也不判成功", () => {
    const result = parseResponse('{"code":2000,"data":null}', 500, "request-2");
    expect(result).toMatchObject({ ok: false, statusCode: 500, requestId: "request-2" });
  });

  it("响应解析错误只返回状态和 requestId，不回显原始响应", () => {
    expect(() => parseResponse("token=secret", 502, "request-3")).toThrow(
      /HTTP 502，requestId=request-3/,
    );
  });

  it("优先遵守后端 Retry-After，并对异常值回退指数退避", () => {
    expect(retryAfterMilliseconds("1.5", 0)).toBe(1500);
    expect(retryAfterMilliseconds("not-a-date", 0)).toBeNull();
    expect(retryDelayMilliseconds("0", 200, 2)).toBe(0);
    expect(retryDelayMilliseconds(undefined, 200, 2)).toBe(800);
  });

  it("GET 对临时 503 做有界退避重试", async () => {
    let requests = 0;
    const gatewayPath = await listen((_request, response) => {
      requests += 1;
      response.statusCode = requests < 3 ? 503 : 200;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ code: requests < 3 ? 5000 : 2000, data: { ok: true } }));
    });
    const result = await wlsFetch("/retry", {}, {
      gatewayPath,
      token: "token",
      network: { getRetries: 2, retryDelayMs: 10, timeoutMs: 1000 },
    });
    expect(result).toMatchObject({ ok: true, data: { ok: true } });
    expect(requests).toBe(3);
  });

  it("POST 即使遇到 503 也绝不自动重试", async () => {
    let requests = 0;
    const gatewayPath = await listen((_request, response) => {
      requests += 1;
      response.statusCode = 503;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ code: 5000, message: "temporary" }));
    });
    const result = await wlsFetch("/write", { method: "POST", body: { id: 1 } }, {
      gatewayPath,
      token: "token",
      network: { getRetries: 3, retryDelayMs: 10, timeoutMs: 1000 },
    });
    expect(result.ok).toBe(false);
    expect(requests).toBe(1);
  });

  it("响应超过配置上限时停止接收，避免长驻 MCP 进程无限占用内存", async () => {
    const gatewayPath = await listen((_request, response) => {
      response.end(JSON.stringify({ code: 2000, data: "x".repeat(2048) }));
    });
    await expect(wlsFetch("/large", {}, {
      gatewayPath,
      token: "token",
      network: { getRetries: 0, maxResponseBytes: 1024 },
    })).rejects.toThrow(/大小上限/);
  });
});
