import http from "node:http";
import path from "node:path";

// 代理环境(典型:本地 WSL——所有外网强制走 127.0.0.1 的 Clash/Mihomo,直连被掐)下,
// Node 的 fetch(undici)默认不读 HTTP(S)_PROXY,会尝试直连而失败,表现为 Supabase
// 「fetch failed / 无法连接」。这里让全局 dispatcher 自动读取环境里的
// HTTP_PROXY/HTTPS_PROXY/NO_PROXY;没有设代理变量时等价于默认直连,生产环境不受影响。
if (
  process.env.HTTPS_PROXY || process.env.https_proxy ||
  process.env.HTTP_PROXY || process.env.http_proxy
) {
  try {
    const { setGlobalDispatcher, EnvHttpProxyAgent } = await import("undici");
    setGlobalDispatcher(new EnvHttpProxyAgent());
    console.log("[local-next-server] 检测到代理环境,已让服务端 fetch 走 HTTP(S)_PROXY");
  } catch (err) {
    console.warn("[local-next-server] 代理 dispatcher 安装失败,fetch 仍走直连:", err?.message || err);
  }
}

function readArg(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) {
    return fallback;
  }
  const value = process.argv[index + 1] ?? fallback;
  return value;
}

function readArgOrEnv(name, envName, fallback) {
  const envValue = process.env[envName];
  return readArg(name, envValue ?? fallback);
}

const isDev = process.argv.includes("--dev");
// v1.7.169-b：发布平台健康检查固定探 3000，且部分启动方式下 PORT 环境变量
// 不会注入沙盒（实测 custom startCmd 时缺失）。prod 默认端口从 3001 改 3000，
// 有 PORT/--port 时仍以它为准；dev 默认仍是 3001（避免和本机已占用端口打架）。
const defaultPort = isDev ? "3001" : "3000";
const port = Number(readArgOrEnv("--port", "PORT", defaultPort));
// v1.7.169-b：prod 也默认绑 0.0.0.0。发布平台的健康检查从容器外探测端口，
// 之前 prod 默认 127.0.0.1，沙盒里偶发探不到端口被判「启动失败」。
const hostname = readArgOrEnv("--host", "HOST", "0.0.0.0");
const dir = process.cwd();

// ── 先占端口、后加载 Next ─────────────────────────────────────
// 沙盒冷启动时（首次读大量文件，node_modules / .next 都没进页缓存），
// 连 `import next` 都可能耗时很久；发布平台 60s 健康检查窗口内端口必须先通。
// 因此：node 一启动就监听端口（预热期请求统一 503），Next 动态加载、
// prepare 完成后无缝接管正常服务。
let handle = null;
const server = http.createServer(async (request, response) => {
  if (!handle) {
    response.statusCode = 503;
    response.setHeader("Retry-After", "2");
    response.end("Server is warming up, please retry.");
    return;
  }
  try {
    await handle(request, response);
  } catch (error) {
    console.error("[server] request error:", error);
    response.statusCode = 500;
    response.end("Internal Server Error");
  }
});

server.on("error", (error) => {
  if (error?.code === "EADDRINUSE") {
    console.error(
      `[server] port ${port} is already in use. Set PORT to another value, for example: PORT=3003 npm run dev`
    );
  }
  console.error("[server] failed to boot:", error);
  process.exit(1);
});

server.listen(port, hostname, () => {
  const mode = isDev ? "dev" : "prod";
  // 走 stderr 打，方便在发布平台只收集 stderr 时也能看到启动进度
  console.error(`[server] ${mode} listening at ${hostname}:${port}, warming up...`);
});

async function boot() {
  const next = (await import("next")).default;
  const app = next({ dev: isDev, dir, hostname, port });
  const requestHandler = app.getRequestHandler();
  await app.prepare();
  handle = requestHandler;
  console.error(`[server] ${isDev ? "dev" : "prod"} ready, project root: ${path.resolve(dir)}`);
}

boot().catch((error) => {
  console.error("[server] failed to boot:", error);
  process.exit(1);
});
