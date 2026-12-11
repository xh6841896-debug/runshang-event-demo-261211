/* 独立活动演示使用浏览器模拟报名接口。样例不会写入润商系统，也不存储图像原件。 */
(() => {
  "use strict";

  const originalFetch = window.fetch.bind(window);
  const root = new URL(".", document.currentScript.src);
  // 项目站点位于子目录，兼容相对 API 路径与构建中指向站点根目录的 API 路径。
  const projectApi = new URL("api/v1/", root).pathname;
  // 单活动演示从站点根地址或散列路由打开时都只接受固定的公开演示入口。
  const token = "runshang-event-demo";
  const activityPath = "/api/v1/public/registrations/" + token;
  const prefix = "runshang-h5-preview:" + token + ":";
  const DAY = 24 * 60 * 60 * 1000;
  const captchaCodes = new Map();
  const smsCodes = new Map();
  const temporaryRecords = new Map();
  const fakePhone = /^1990000[0-9]{4}$/;
  const uuidFormat = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  let activityConfig;

  function uuid() {
    return crypto.randomUUID();
  }

  function digits(length) {
    return Array.from(crypto.getRandomValues(new Uint8Array(length)), value => String(value % 10)).join("");
  }

  function remember(storage, key, data, ttl = DAY) {
    const name = prefix + key;
    const record = JSON.stringify({ until: Date.now() + ttl, data });
    temporaryRecords.set(name, record);
    try { window[storage].setItem(name, record); } catch {
      // 如果浏览器禁用存储，演示仍能在当前页面完成。
    }
  }

  function recall(storage, key) {
    const name = prefix + key;
    let raw = temporaryRecords.get(name);
    try { raw = window[storage].getItem(name) ?? raw; } catch {
      // 回退到当前页内存。
    }
    if (!raw) return null;
    try {
      const { until, data } = JSON.parse(raw);
      if (Date.now() < until) return data;
      window[storage].removeItem(name);
    } catch {
      // 损坏或过期的记录不能用于恢复。
    }
    temporaryRecords.delete(name);
    return null;
  }

  // 仅用于隔离同一浏览器内的演示记录，不充当真实登录或安全边界。
  async function phoneOwner(phone) {
    const bits = new TextEncoder().encode(prefix + phone);
    const hash = await crypto.subtle.digest("SHA-256", bits);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function json(data, code = "OK", message = "", status = 200) {
    return new Response(JSON.stringify({ code, message, data, timestamp: new Date().toISOString(), requestId: uuid() }), {
      status, headers: { "Content-Type": "application/json;charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  function reject(code, message, status = 400) {
    return json(null, code, message, status);
  }

  function captchaImage(code) {
    const canvas = document.createElement("canvas");
    canvas.width = 260;
    canvas.height = 96;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#e8f8f4";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#a7cdc5";
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(10 + i * 43, 12 + i * 11);
      ctx.lineTo(190 + i * 15, 25 + i * 13);
      ctx.stroke();
    }
    ctx.fillStyle = "#104a51";
    ctx.font = "bold 50px monospace";
    Array.from(code).forEach((digit, i) => ctx.fillText(digit, 35 + i * 53, i % 2 === 0 ? 65 : 70));
    return canvas.toDataURL("image/png");
  }

  async function activity() {
    if (!activityConfig) {
      activityConfig = originalFetch(new URL("demo-activity.json", root)).then(async response => {
        if (!response.ok) throw new Error("活动演示资料读取失败");
        const payload = await response.json();
        const event = payload.data || payload;
        if (!event.design?.definition?.h5?.enabled) throw new Error("演示活动首页配置缺失");
        return { ...event, demo: true, accepting: true, wechatEnabled: false, wechatConfigured: false, wechatIdentified: false };
      }).catch(error => { activityConfig = undefined; throw error; });
    }
    return activityConfig;
  }

  function consume(entries, id) {
    const record = entries.get(id);
    entries.delete(id);
    return record && Date.now() < record.until ? record : null;
  }

  function issue(entries, data, ttl) {
    for (const [id, record] of entries) {
      if (Date.now() >= record.until) entries.delete(id);
    }
    const id = uuid();
    entries.set(id, { ...data, until: Date.now() + ttl });
    return id;
  }

  async function handle(path, method, request) {
    if (path === "/api/v1/auth/csrf" && method === "GET")
      return json({ headerName: "X-XSRF-TOKEN", parameterName: "_csrf", token: "isolated-h5-preview" });
    if (path !== activityPath && !path.startsWith(activityPath + "/"))
      return reject("REGISTRATION_UNAVAILABLE", "此入口仅提供当前活动演示", 404);

    const action = path.slice(activityPath.length);
    if (!action && method === "GET") return json(await activity());
    if (method !== "POST") return reject("REGISTRATION_UNAVAILABLE", "该演示操作不存在", 404);

    let data;
    try { const body = await request.text(); data = body ? JSON.parse(body) : {}; } catch {
      return reject("REGISTRATION_FIELDS", "请检查演示表单");
    }
    if (!data || typeof data !== "object" || Array.isArray(data))
      return reject("REGISTRATION_FIELDS", "请检查演示表单");

    if (action === "/demo/captcha") {
      const code = digits(4);
      const id = issue(captchaCodes, { code }, 3 * 60 * 1000);
      return json({ id, image: captchaImage(code) });
    }

    if (action === "/demo/send") {
      if (!fakePhone.test(data.phone)) return reject("REGISTRATION_FIELDS", "请输入 1990000 开头的模拟手机号");
      const captcha = consume(captchaCodes, data.captchaId);
      if (!captcha || captcha.code !== data.captchaCode)
        return reject("REGISTRATION_DEMO_CAPTCHA", "图形验证码无效，请重试");
      const code = digits(6);
      const id = issue(smsCodes, { code, phone: data.phone }, 5 * 60 * 1000);
      return json({ id, code });
    }

    if (action === "/demo/verify") {
      const challenge = consume(smsCodes, data.id);
      if (!challenge || challenge.phone !== data.phone || challenge.code !== data.code)
        return reject("REGISTRATION_DEMO_CODE", "模拟验证码无效，请重新获取");
      const session = uuid();
      remember("sessionStorage", "session:" + session, await phoneOwner(data.phone));
      return json({ session });
    }

    const session = request.headers.get("X-Registration-Demo") || "";
    const owner = uuidFormat.test(session) ? recall("sessionStorage", "session:" + session) : null;
    if (!owner) return reject("REGISTRATION_DEMO_LOGIN", "请先完成模拟短信登录", 401);

    if (action === "/demo/restore") return json(recall("localStorage", "draft:" + owner));

    if (action === "/demo/save") {
      const people = data.people;
      if (!Number.isInteger(data.version) || typeof data.enterprise !== "string" ||
          !data.enterpriseAnswers || !data.personAnswers || !Array.isArray(people) || !people.length || people.length > 20 ||
          JSON.stringify(data).length > 64000 || people.some(person => {
            const phone = person?.phone;
            return !Number.isInteger(person?.key) || typeof person.name !== "string" || typeof phone !== "string" ||
              typeof person.position !== "string" || (phone && (!/^1990000\d{0,4}$/.test(phone) && !"1990000".startsWith(phone)));
          })) return reject("REGISTRATION_FIELDS", "暂存仅接受虚构资料和 1990000 开头的模拟手机号");
      remember("localStorage", "draft:" + owner, data);
      return json(null);
    }

    if (action === "/demo/photo") {
      if (typeof data.image !== "string" || !data.image.startsWith("data:image/jpeg;base64,") || data.image.length > 135000)
        return reject("REGISTRATION_FIELDS", "请选择有效的模拟图片");
      const id = uuid();
      // 只保存图片凭证和归属。读取和缩放发生在浏览器，图片字节不会留存。
      remember("localStorage", "photo:" + id, owner);
      return json(id);
    }

    if (action === "/receipt") {
      const saved = uuidFormat.test(data.submissionId || "") && recall("sessionStorage", "receipt:" + data.submissionId);
      if (!saved) return json(null);
      if (saved.owner !== owner) return reject("REGISTRATION_DEMO_OWNER", "请用原模拟手机号查询", 403);
      // 第一次查询演示审核完成，并保留状态供后续在同一会话刷新。
      saved.receipt.review = Array(saved.receipt.participants).fill("FORMAL");
      remember("sessionStorage", "receipt:" + data.submissionId, saved);
      return json(saved.receipt);
    }

    if (!action) {
      const people = data.participants;
      if (!uuidFormat.test(data.submissionId || "") || typeof data.enterpriseName !== "string" ||
          !data.enterpriseName.trim() || !data.consent || !Array.isArray(people) || !people.length || people.length > 20 ||
          people.some(person => typeof person?.name !== "string" || !person.name.trim() || !fakePhone.test(person.phone)))
        return reject("REGISTRATION_FIELDS", "请填写虚构报名资料及 1990000 开头的模拟手机号");
      if (data.custom?.version !== (await activity()).design.version)
        return reject("REGISTRATION_PAGE_CHANGED", "表单版本已更新，请按新版表单重新填写", 409);
      const photos = data.demoPhotos;
      if (!Array.isArray(photos) || photos.length !== people.length || new Set(photos).size !== photos.length ||
          photos.some(id => !uuidFormat.test(id) || recall("localStorage", "photo:" + id) !== owner))
        return reject("REGISTRATION_FIELDS", "请分别上传每位参会人的模拟证件照");
      const key = "receipt:" + data.submissionId;
      const existing = recall("sessionStorage", key);
      if (existing && existing.owner !== owner)
        return reject("REGISTRATION_DEMO_OWNER", "请用原模拟手机号查询", 403);
      if (existing) return json(existing.receipt);
      const receipt = { number: data.submissionId, participants: people.length, submittedAt: new Date().toISOString(), bindingLinks: [], review: Array(people.length).fill("PENDING") };
      remember("sessionStorage", key, { owner, receipt });
      return json(receipt);
    }

    return reject("REGISTRATION_UNAVAILABLE", "该演示操作不存在", 404);
  }

  window.fetch = function (input, init) {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    const pathname = url.pathname.startsWith(projectApi) ? "/api/v1/" + url.pathname.slice(projectApi.length) : url.pathname;
    if (url.origin !== location.origin || !pathname.startsWith("/api/v1/")) return originalFetch(input, init);
    const request = new Request(input instanceof Request ? input : url, init);
    return handle(pathname, request.method, request).catch(() => reject("DEMO_UNAVAILABLE", "活动演示暂时无法读取，请刷新重试", 503));
  };
})();
