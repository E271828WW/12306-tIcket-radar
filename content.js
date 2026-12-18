(function () {
  "use strict";

  const Common = globalThis.TicketRadarCommon;
  if (!Common || window.top !== window) {
    return;
  }

  const QUERY_ENDPOINTS = [
    "/otn/leftTicket/query",
    "/otn/leftTicket/queryZ",
    "/otn/leftTicket/queryO",
    "/otn/leftTicket/queryG",
    "/otn/leftTicket/queryA",
    "/otn/leftTicket/queryE",
    "/otn/leftTicket/queryT"
  ];
  const STATION_CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
  const HEARTBEAT_INTERVAL = 15000;

  let monitorActive = false;
  let generation = 0;
  let activeRequestGeneration = null;
  let pollTimer = null;
  let heartbeatTimer = null;
  let currentConfig = null;
  let stationIndex = null;
  let stationRefreshPromise = null;
  let preferredEndpoint = null;
  let lastErrorKey = "";
  let lastAlertedKey = "";
  let initializationStarted = false;

  function runtimeMessage(payload) {
    return new Promise(function (resolve) {
      try {
        chrome.runtime.sendMessage(payload, function (response) {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(response || { ok: false });
        });
      } catch (error) {
        resolve({ ok: false, error: error && error.message ? error.message : String(error) });
      }
    });
  }

  function storageGet(keys) {
    return chrome.storage.local.get(keys);
  }

  function storageSet(value) {
    return chrome.storage.local.set(value);
  }

  function makeLog(level, message) {
    return {
      level: level,
      message: message,
      at: Date.now()
    };
  }

  async function writeRuntime(patch, logEntry) {
    const state = await storageGet("runtime");
    const previous = state.runtime || {};
    const logs = Array.isArray(previous.logs) ? previous.logs.slice(0, 12) : [];
    if (logEntry) {
      logs.unshift(Object.assign({ id: logEntry.at + "-" + Math.random().toString(36).slice(2, 7) }, logEntry));
    }
    const runtime = Object.assign({}, previous, patch, {
      logs: logs.slice(0, 12)
    });
    await storageSet({ runtime: runtime });
    return runtime;
  }

  function clearPollTimer() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function stopHeartbeat() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function startHeartbeat(activeGeneration) {
    stopHeartbeat();
    heartbeatTimer = setInterval(async function () {
      if (!monitorActive || activeGeneration !== generation) {
        return;
      }
      const response = await runtimeMessage({ type: "HEARTBEAT_LEADER" });
      if (activeGeneration === generation && response && response.ok === false) {
        haltLocally(false);
      }
    }, HEARTBEAT_INTERVAL);
  }

  function scheduleCycle(delayMs, activeGeneration) {
    clearPollTimer();
    pollTimer = setTimeout(function () {
      pollTimer = null;
      runCycle(activeGeneration);
    }, delayMs);
    return Date.now() + delayMs;
  }

  function haltLocally(releaseLeadership) {
    monitorActive = false;
    generation += 1;
    activeRequestGeneration = null;
    clearPollTimer();
    stopHeartbeat();
    if (releaseLeadership) {
      runtimeMessage({ type: "RELEASE_LEADER" });
    }
  }

  async function stopMonitor(writeStoppedState) {
    haltLocally(true);
    if (writeStoppedState) {
      await writeRuntime(
        {
          active: false,
          phase: "stopped",
          nextCheck: null,
          stoppedAt: Date.now(),
          summary: "监控已停止"
        },
        makeLog("info", "已停止监控")
      );
    }
    return { ok: true };
  }

  function buildStationIndex(stations) {
    const byName = new Map();
    const byCode = new Map();
    const list = [];
    (Array.isArray(stations) ? stations : []).forEach(function (station, index) {
      if (!station || !station.name || !/^[A-Z]{3,5}$/.test(String(station.code || "").toUpperCase())) {
        return;
      }
      const item = {
        name: String(station.name).trim(),
        code: String(station.code).trim().toUpperCase(),
        pinyin: String(station.pinyin || "").trim().toLowerCase(),
        short: String(station.short || "").trim().toLowerCase(),
        index: Number.isFinite(station.index) ? station.index : index
      };
      if (!byName.has(item.name)) {
        byName.set(item.name, item);
      }
      if (!byCode.has(item.code)) {
        byCode.set(item.code, item);
      }
      list.push(item);
    });
    return { byName: byName, byCode: byCode, list: list };
  }

  async function fetchStationScript() {
    const response = await fetchWithTimeout(
      Common.STATION_SCRIPT_URL,
      {
        method: "GET",
        credentials: "include",
        cache: "no-store"
      },
      15000
    );
    if (!response.ok) {
      throw new Error("车站数据请求失败（HTTP " + response.status + "）");
    }
    const text = await response.text();
    const stations = Common.parseStationScript(text);
    if (stations.length < 100) {
      throw new Error("12306 返回的车站数据格式异常");
    }
    return stations;
  }

  async function refreshStationIndex() {
    if (stationRefreshPromise) {
      return stationRefreshPromise;
    }
    stationRefreshPromise = (async function () {
      const stations = await fetchStationScript();
      stationIndex = buildStationIndex(stations);
      await storageSet({
        stationCache: {
          version: 1,
          savedAt: Date.now(),
          stations: stations
        }
      });
      return stationIndex;
    })();
    try {
      return await stationRefreshPromise;
    } finally {
      stationRefreshPromise = null;
    }
  }

  async function ensureStationIndex() {
    if (stationIndex) {
      return stationIndex;
    }

    const cached = (await storageGet("stationCache")).stationCache;
    if (cached && Array.isArray(cached.stations) && cached.stations.length >= 100) {
      stationIndex = buildStationIndex(cached.stations);
      if (Date.now() - Number(cached.savedAt || 0) > STATION_CACHE_MAX_AGE) {
        refreshStationIndex().catch(function () {
          // Keep using the cached station table when a refresh is unavailable.
        });
      }
      return stationIndex;
    }

    try {
      return await refreshStationIndex();
    } catch (error) {
      stationIndex = buildStationIndex(Common.BUILTIN_STATIONS);
      return stationIndex;
    }
  }

  function resolveStation(input, index) {
    const original = String(input || "").trim();
    const normalized = Common.normalizeStationInput(original);
    const upper = normalized.toUpperCase();

    if (/^[A-Z]{3,5}$/.test(upper) && index.byCode.has(upper)) {
      return index.byCode.get(upper);
    }

    const directNames = [normalized, normalized + "站"];
    for (const name of directNames) {
      if (index.byName.has(name)) {
        return index.byName.get(name);
      }
    }

    const lower = normalized.toLowerCase();
    const exactPinyin = index.list.filter(function (station) {
      return station.pinyin === lower || station.short === lower;
    });
    if (exactPinyin.length === 1) {
      return exactPinyin[0];
    }

    const partial = normalized.length >= 2
      ? index.list.filter(function (station) {
          return station.name.includes(normalized);
        })
      : [];
    if (partial.length === 1) {
      return partial[0];
    }
    if (partial.length > 1) {
      const suggestions = partial.slice(0, 5).map(function (station) {
        return station.name;
      }).join("、");
      throw new Error("车站“" + original + "”不唯一，请改用完整站名：" + suggestions);
    }
    throw new Error("未找到车站“" + original + "”，请检查站名（例如“北京南”）");
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(function () {
      controller.abort();
    }, timeoutMs);
    return fetch(url, Object.assign({}, options, { signal: controller.signal })).finally(function () {
      clearTimeout(timer);
    });
  }

  function radarError(message, code) {
    const error = new Error(message);
    error.code = code || "unknown";
    return error;
  }

  function responseMessage(payload) {
    if (!payload) {
      return "";
    }
    const sources = [payload.messages, payload.data && payload.data.messages];
    for (const source of sources) {
      if (Array.isArray(source) && source.length) {
        return source.join("；");
      }
      if (typeof source === "string" && source.trim()) {
        return source.trim();
      }
    }
    return "";
  }

  async function requestTicketEndpoint(endpoint, params) {
    const url = new URL(endpoint, location.origin);
    url.searchParams.set("leftTicketDTO.train_date", params.date);
    url.searchParams.set("leftTicketDTO.from_station", params.fromCode);
    url.searchParams.set("leftTicketDTO.to_station", params.toCode);
    url.searchParams.set("purpose_codes", params.purposeCodes || "ADULT");

    let response;
    try {
      response = await fetchWithTimeout(
        url.toString(),
        {
          method: "GET",
          credentials: "include",
          cache: "no-store",
          headers: {
            Accept: "application/json, text/javascript, */*; q=0.01",
            "X-Requested-With": "XMLHttpRequest"
          }
        },
        15000
      );
    } catch (error) {
      if (error && error.name === "AbortError") {
        throw radarError("查询超时，请检查网络后重试", "timeout");
      }
      throw radarError("网络连接失败，请检查网络或稍后重试", "network");
    }

    if (response.status === 403 || response.status === 429) {
      throw radarError("12306 暂时限制了查询频率，已自动放慢重试，请同时打开官方页面确认", "rate_limit");
    }
    if (response.status === 404 || response.status === 410) {
      throw radarError("接口路径不可用", "endpoint");
    }
    if (!response.ok) {
      throw radarError("12306 返回 HTTP " + response.status + "，稍后会自动重试", "http");
    }

    const text = await response.text();
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith("<")) {
      throw radarError("接口返回了页面而不是余票数据", "endpoint");
    }

    let payload;
    try {
      payload = JSON.parse(trimmed);
    } catch (_error) {
      throw radarError("余票数据解析失败，12306 可能正在更新页面", "parse");
    }

    const rows = payload && payload.data && payload.data.result;
    if (!Array.isArray(rows)) {
      const detail = responseMessage(payload);
      if (detail && /频率|稍后|频繁|限制/.test(detail)) {
        throw radarError(detail, "rate_limit");
      }
      throw radarError(detail || "余票接口未返回有效结果", "payload");
    }

    return {
      rows: rows,
      endpoint: endpoint
    };
  }

  async function queryTickets(config, stations) {
    const endpoints = [];
    if (preferredEndpoint) {
      endpoints.push(preferredEndpoint);
    }
    QUERY_ENDPOINTS.forEach(function (endpoint) {
      if (!endpoints.includes(endpoint)) {
        endpoints.push(endpoint);
      }
    });

    const params = {
      date: config.date,
      fromCode: stations.from.code,
      toCode: stations.to.code,
      purposeCodes: Common.purposeCodeForTicketType(config.ticketType)
    };
    let lastError = null;

    for (const endpoint of endpoints) {
      try {
        const result = await requestTicketEndpoint(endpoint, params);
        preferredEndpoint = endpoint;
        return result;
      } catch (error) {
        lastError = error;
        if (error.code === "rate_limit" || error.code === "timeout" || error.code === "network") {
          throw error;
        }
      }
    }

    if (lastError) {
      throw lastError;
    }
    throw radarError("未找到可用的余票查询接口", "endpoint");
  }

  function playAlertSound(urgent) {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) {
        return;
      }
      const context = new AudioContextClass();
      const notes = urgent
        ? [880, 1175, 880, 1175, 880, 1175, 1318]
        : [784, 988, 1175, 988, 1175];
      notes.forEach(function (frequency, index) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const startAt = context.currentTime + index * 0.16;
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(frequency, startAt);
        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.exponentialRampToValueAtTime(0.18, startAt + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.14);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(startAt);
        oscillator.stop(startAt + 0.15);
      });
      setTimeout(function () {
        context.close().catch(function () {});
      }, notes.length * 170 + 200);
      if (context.state === "suspended") {
        context.resume().catch(function () {});
      }
    } catch (_error) {
      // Audio is best-effort because browsers can restrict autoplay in background tabs.
    }
  }

  function publicCandidates(candidates) {
    return candidates.slice(0, 5).map(function (candidate) {
      return {
        code: candidate.code,
        startTime: candidate.startTime,
        arriveTime: candidate.arriveTime,
        duration: candidate.duration,
        seat: candidate.seat,
        seatDisplay: candidate.seatDisplay
      };
    });
  }

  function describeError(error) {
    const code = error && error.code ? error.code : "unknown";
    let message = error && error.message ? error.message : "未知查询错误";
    if (code === "rate_limit") {
      return {
        code: code,
        message: message,
        delay: 60000
      };
    }
    if (code === "network" || code === "timeout") {
      return {
        code: code,
        message: message,
        delay: 30000
      };
    }
    if (code === "endpoint") {
      message = "查询接口暂时不可用，已自动重试；如持续失败，请刷新 12306 官方查票页";
    }
    return {
      code: code,
      message: message,
      delay: 35000
    };
  }

  async function runCycle(activeGeneration) {
    if (!monitorActive || activeGeneration !== generation || activeRequestGeneration === activeGeneration) {
      return;
    }
    activeRequestGeneration = activeGeneration;

    try {
      const stationsIndex = await ensureStationIndex();
      const from = resolveStation(currentConfig.from, stationsIndex);
      const to = resolveStation(currentConfig.to, stationsIndex);
      if (from.code === to.code) {
        throw radarError("出发站和到达站不能相同", "config");
      }

      const queryResult = await queryTickets(currentConfig, { from: from, to: to });
      if (!monitorActive || activeGeneration !== generation) {
        return;
      }

      const leadership = await runtimeMessage({ type: "HEARTBEAT_LEADER" });
      if (
        !leadership ||
        leadership.ok === false ||
        !monitorActive ||
        activeGeneration !== generation
      ) {
        if (activeGeneration === generation) {
          haltLocally(false);
        }
        return;
      }

      const analysis = Common.analyzeTicketRows(queryResult.rows, currentConfig);
      const now = Date.now();
      const stationNames = { from: from.name, to: to.name };
      const candidates = publicCandidates(analysis.candidates);
      lastErrorKey = "";

      if (analysis.match) {
        const match = Object.assign({}, analysis.match, {
          fromName: from.name,
          toName: to.name
        });
        const alertKey = [match.code, match.seat, match.seatDisplay, match.startTime].join("|");
        const shouldAlert = alertKey !== lastAlertedKey;
        const stopNow = currentConfig.stopAfterMatch;
        const intervalMs = Math.max(10, Number(currentConfig.intervalSec) || 20) * 1000;
        const nextCheck = stopNow ? null : now + intervalMs;
        const summary =
          (currentConfig.directPurchase ? "红色提醒：" : "") +
          (currentConfig.ticketType === "student" ? "学生票 · " : "") +
          "发现 " +
          match.code +
          " · " +
          match.seat +
          " " +
          (match.seatDisplay || "有票");

        await writeRuntime(
          {
            active: !stopNow,
            phase: "matched",
            lastCheck: now,
            nextCheck: nextCheck,
            summary: summary,
            match: match,
            candidates: candidates,
            lastError: null,
            configSignature: Common.configSignature(currentConfig),
            stations: stationNames,
            scanned: analysis.totalScanned,
            matchedTrainCount: analysis.candidates.length,
            directPurchase: currentConfig.directPurchase,
            ticketType: currentConfig.ticketType
          },
          shouldAlert ? makeLog("success", summary + "，已触发提醒") : null
        );

        if (shouldAlert) {
          lastAlertedKey = alertKey;
          if (currentConfig.sound) {
            playAlertSound(currentConfig.directPurchase);
          }
          await runtimeMessage({
            type: "MATCH_ALERT",
            match: match,
            config: currentConfig,
            stations: {
              from: from.name,
              to: to.name,
              fromCode: from.code,
              toCode: to.code
            }
          });
        }

        if (stopNow) {
          haltLocally(true);
          return;
        }

        scheduleCycle(intervalMs, activeGeneration);
        return;
      }

      const intervalMs = Math.max(10, Number(currentConfig.intervalSec) || 20) * 1000;
      const nextCheck = now + intervalMs;
      const summary =
        (currentConfig.ticketType === "student" ? "学生票 · " : "") +
        (analysis.typeMatched > 0
          ? "已扫描 " + analysis.typeMatched + " 趟，本轮暂无符合席别的余票"
          : "已扫描 " + analysis.totalScanned + " 趟，暂无符合条件的车次");
      await writeRuntime(
        {
          active: true,
          phase: "monitoring",
          lastCheck: now,
          nextCheck: nextCheck,
          summary: summary,
          match: null,
          candidates: candidates,
          lastError: null,
          configSignature: Common.configSignature(currentConfig),
          stations: stationNames,
          scanned: analysis.totalScanned,
          matchedTrainCount: analysis.candidates.length,
          directPurchase: currentConfig.directPurchase,
          ticketType: currentConfig.ticketType
        },
        null
      );
      scheduleCycle(intervalMs, activeGeneration);
    } catch (error) {
      if (!monitorActive || activeGeneration !== generation) {
        return;
      }
      const info = describeError(error);
      const now = Date.now();
      const nextCheck = now + info.delay;
      const errorKey = info.code + "|" + info.message;
      const shouldLog = errorKey !== lastErrorKey;
      lastErrorKey = errorKey;
      await writeRuntime(
        {
          active: true,
          phase: info.code === "config" ? "stopped" : "error",
          lastCheck: now,
          nextCheck: info.code === "config" ? null : nextCheck,
          summary: info.code === "config" ? info.message : "查询暂时失败，将自动重试",
          lastError: info.message,
          configSignature: Common.configSignature(currentConfig)
        },
        shouldLog ? makeLog("error", info.message) : null
      );
      if (info.code === "config") {
        haltLocally(true);
        return;
      }
      scheduleCycle(info.delay, activeGeneration);
    } finally {
      if (activeRequestGeneration === activeGeneration) {
        activeRequestGeneration = null;
      }
    }
  }

  async function startMonitor(force) {
    haltLocally(false);
    const activeGeneration = generation;
    const claim = await runtimeMessage({
      type: "CLAIM_LEADER",
      force: Boolean(force)
    });
    if (activeGeneration !== generation) {
      return { ok: false, error: "启动操作已被新的操作覆盖" };
    }
    if (!claim || !claim.ok) {
      return { ok: false, error: "另一个 12306 标签页正在监控。点击“开始/更新条件”可接管它。" };
    }

    const saved = await storageGet("config");
    currentConfig = Common.normalizeConfig(saved.config);
    monitorActive = true;
    activeRequestGeneration = null;
    lastErrorKey = "";
    lastAlertedKey = "";
    preferredEndpoint = null;

    await writeRuntime(
      {
        active: true,
        phase: "monitoring",
        startedAt: Date.now(),
        lastCheck: 0,
        nextCheck: null,
        summary: "正在连接 12306 余票接口…",
        match: null,
        candidates: [],
        lastError: null,
        configSignature: Common.configSignature(currentConfig),
        stations: {
          from: currentConfig.from,
          to: currentConfig.to
        },
        scanned: 0,
        matchedTrainCount: 0,
        directPurchase: currentConfig.directPurchase,
        ticketType: currentConfig.ticketType
      },
      makeLog(
        "info",
        "开始监控：" +
          currentConfig.from +
          " → " +
          currentConfig.to +
          (currentConfig.ticketType === "student" ? " · 学生票" : " · 普通票")
      )
    );
    startHeartbeat(activeGeneration);
    runCycle(activeGeneration);
    return { ok: true };
  }

  function wait(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function showDirectPageBanner(title, message) {
    let banner = document.getElementById("ticket-radar-direct-banner");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "ticket-radar-direct-banner";
      banner.setAttribute("role", "alert");
      banner.style.cssText = [
        "position:fixed",
        "top:14px",
        "left:50%",
        "z-index:2147483647",
        "width:min(680px,calc(100vw - 28px))",
        "transform:translateX(-50%)",
        "box-sizing:border-box",
        "padding:14px 46px 14px 16px",
        "border:2px solid #8f1d17",
        "border-radius:14px",
        "background:linear-gradient(135deg,#d9382e,#a51f19)",
        "box-shadow:0 14px 36px rgba(120,20,15,.34)",
        "color:#fff",
        "font-family:'Microsoft YaHei UI','PingFang SC',sans-serif",
        "line-height:1.55",
        "text-align:left"
      ].join(";");

      const heading = document.createElement("strong");
      heading.className = "radar-banner-heading";
      heading.style.cssText =
        "display:block;margin-bottom:4px;font-size:17px;font-weight:900;letter-spacing:.02em";

      const body = document.createElement("span");
      body.className = "radar-banner-body";
      body.style.cssText = "display:block;font-size:13px;font-weight:700";

      const footnote = document.createElement("small");
      footnote.textContent =
        "直达预订可能因余票变化、页面改版或风控验证而失败；请核对官方订单，提交订单与支付由你本人完成。";
      footnote.style.cssText =
        "display:block;margin-top:6px;color:#ffe1de;font-size:11px;font-weight:500";

      const close = document.createElement("button");
      close.type = "button";
      close.textContent = "×";
      close.setAttribute("aria-label", "关闭红色提醒");
      close.style.cssText = [
        "position:absolute",
        "top:8px",
        "right:10px",
        "width:28px",
        "height:28px",
        "padding:0",
        "border:0",
        "border-radius:50%",
        "background:rgba(255,255,255,.18)",
        "color:#fff",
        "cursor:pointer",
        "font-size:20px",
        "line-height:26px"
      ].join(";");
      close.addEventListener("click", function () {
        banner.remove();
      });

      banner.appendChild(heading);
      banner.appendChild(body);
      banner.appendChild(footnote);
      banner.appendChild(close);
      (document.body || document.documentElement).appendChild(banner);
    }
    banner.querySelector(".radar-banner-heading").textContent = title;
    banner.querySelector(".radar-banner-body").textContent = message;
  }

  function isVisibleElement(element) {
    if (!element) {
      return false;
    }
    const style = window.getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number(style.opacity || 1) !== 0 &&
      rect.width > 0 &&
      rect.height > 0
    );
  }

  function extractTrainCodeFromRow(row, matchTrainNo) {
    const numberElement = row.querySelector(
      ".number, .train-number, .station_train_code, [data-train-code]"
    );
    const directCode = numberElement
      ? numberElement.getAttribute("data-train-code") || numberElement.textContent
      : row.getAttribute("data-train-code") || "";
    const directMatch = String(directCode || "")
      .toUpperCase()
      .match(/\b([GDCZTKYSL]\d{1,5}|\d{3,4})\b/);
    if (directMatch) {
      return directMatch[1];
    }
    if (matchTrainNo) {
      const rowsText = String(row.textContent || "").replace(/\s+/g, "");
      if (rowsText.includes(String(matchTrainNo).toUpperCase())) {
        return String(matchTrainNo).toUpperCase();
      }
    }
    const rowMatch = String(row.textContent || "")
      .toUpperCase()
      .match(/\b([GDCZTKYSL]\d{1,5}|\d{3,4})\b/);
    return rowMatch ? rowMatch[1] : "";
  }

  function findMatchingBookLink(match) {
    const rows = document.querySelectorAll(
      "#queryLeftTable tr, .t-list table tbody tr, .sear-result table tbody tr"
    );
    for (const row of rows) {
      const code = extractTrainCodeFromRow(row, match.trainNo);
      if (!code || code !== String(match.code || "").toUpperCase()) {
        continue;
      }
      const links = row.querySelectorAll("a, button");
      for (const link of links) {
        const text = String(link.textContent || "").replace(/\s+/g, "");
        const disabled =
          link.disabled ||
          link.getAttribute("aria-disabled") === "true" ||
          /disabled/i.test(link.className || "");
        if (/^(预订|购买|立即预订)$/.test(text) && !disabled && isVisibleElement(link)) {
          return link;
        }
      }
    }
    return null;
  }

  function findOfficialQueryButton() {
    const direct = document.querySelector("#query_ticket, #query_ticket_new");
    const candidates = direct
      ? [direct]
      : Array.from(document.querySelectorAll("a, button")).filter(function (button) {
          return String(button.textContent || "").replace(/\s+/g, "") === "查询";
        });
    return (
      candidates.find(function (button) {
        const disabled =
          button.disabled ||
          button.getAttribute("aria-disabled") === "true" ||
          /disabled/i.test(button.className || "");
        return !disabled && isVisibleElement(button);
      }) || null
    );
  }

  async function activateStudentSearchModeAndQuery() {
    const studentRadio = document.querySelector("#sf2, input#sf2");
    if (!studentRadio) {
      return false;
    }
    if (!studentRadio.checked) {
      studentRadio.click();
      await wait(300);
    }
    if (!studentRadio.checked) {
      const label =
        document.querySelector('label[for="sf2"]') || studentRadio.closest("label");
      if (label) {
        label.click();
        await wait(300);
      }
    }
    if (!studentRadio.checked) {
      return false;
    }

    const queryButton = findOfficialQueryButton();
    if (queryButton) {
      await wait(450);
      queryButton.click();
      await wait(900);
    }
    return true;
  }

  async function waitForMatchingBookLink(match, timeoutMs, allowTriggerQuery) {
    const startedAt = Date.now();
    const deadline = Date.now() + timeoutMs;
    let triggeredQuery = false;
    while (Date.now() < deadline) {
      const link = findMatchingBookLink(match);
      if (link) {
        return link;
      }
      if (
        allowTriggerQuery &&
        !triggeredQuery &&
        Date.now() - startedAt > 5000 &&
        document.querySelectorAll("#queryLeftTable tr, .t-list table tbody tr").length === 0
      ) {
        const queryButton = findOfficialQueryButton();
        if (queryButton) {
          triggeredQuery = true;
          queryButton.click();
        }
      }
      await wait(400);
    }
    return null;
  }

  async function runDirectQuery(target) {
    const match = target.match || {};
    const trainName = match.code || "目标车次";
    const isStudent = Boolean(target.config && target.config.ticketType === "student");
    const ticketLabel = isStudent ? "学生票" : "普通票";
    showDirectPageBanner(
      "红色提醒 · 发现 " + trainName + " " + ticketLabel + "余票",
      isStudent
        ? "正在官方查票页强制切换“学生”票种并重新查询…"
        : "正在 12306 官方查票页定位该车次，并准备点击“预订”…"
    );
    if (isStudent) {
      const studentReady = await activateStudentSearchModeAndQuery();
      if (!studentReady) {
        showDirectPageBanner(
          "红色提醒 · 学生票模式切换失败",
          "未能在官方页面确认“学生”票种，已停止自动预订，避免按成人票误下单。请手动选择“学生”并核对后预订。"
        );
        return;
      }
      showDirectPageBanner(
        "红色提醒 · 已切换 " + trainName + " 学生票模式",
        "已选择官方“学生”票种并按学生票重新查询，正在等待对应车次的“预订”按钮…"
      );
    }
    const link = await waitForMatchingBookLink(match, 28000, true);
    if (!link) {
      showDirectPageBanner(
        "红色提醒 · " + trainName + " " + ticketLabel + "需要手动确认",
        "未能在官方页面自动定位可预订按钮。请确认当前为学生票或普通票票种后，立即手动点击对应车次的“预订”。"
      );
      return;
    }

    const passengerNames = Common.normalizePassengerNames(
      target.config && target.config.passengerNames
    );
    await runtimeMessage({
      type: "SET_CONFIRM_TASK",
      match: match,
      autoSubmitOrder: Boolean(target.config && target.config.autoSubmitOrder),
      ticketType: ticketLabel === "学生票" ? "student" : "adult",
      passengerNames: passengerNames
    });
    showDirectPageBanner(
      "红色提醒 · 已定位 " + trainName + " " + ticketLabel,
      passengerNames
        ? "正在进入官方" +
            ticketLabel +
            "预订页；到达确认页后将尝试勾选：" +
            passengerNames +
            (isStudent ? "，并把乘车人切换为学生票" : "") +
            (target.config && target.config.autoSubmitOrder
              ? isStudent
                ? "；仅全部勾选且学生票核验成功后才提交订单（不会支付）"
                : "，全部勾选成功后会继续提交订单（不会支付）"
              : "")
        : "正在进入官方" + ticketLabel + "预订页；请准备好乘车人并手动核对订单。"
    );
    await wait(150);
    link.click();
  }

  function normalizedPersonText(value) {
    return String(value || "").replace(/\s+/g, "");
  }

  function getPassengerCheckboxes() {
    const selectors = [
      'input[type="checkbox"][id^="normalPassenger_"]',
      '#normalPassengerTBody input[type="checkbox"]',
      '#normal_passenger_id input[type="checkbox"]',
      ".passenger-list input[type='checkbox']"
    ];
    const result = [];
    const seen = new Set();
    selectors.forEach(function (selector) {
      document.querySelectorAll(selector).forEach(function (checkbox) {
        if (!seen.has(checkbox)) {
          seen.add(checkbox);
          result.push(checkbox);
        }
      });
    });
    return result;
  }

  async function selectConfiguredPassengers(passengerNames) {
    const targets = passengerNames.map(normalizedPersonText).filter(Boolean);
    const selected = new Set();
    const missing = new Set(targets);
    const deadline = Date.now() + 16000;

    while (Date.now() < deadline) {
      const checkboxes = getPassengerCheckboxes();
      checkboxes.forEach(function (checkbox) {
        if (checkbox.disabled || !isVisibleElement(checkbox)) {
          return;
        }
        const row =
          checkbox.closest("tr, li, .passenger-item, label") || checkbox.parentElement;
        const rowText = normalizedPersonText(row && row.textContent);
        const name = targets.find(function (target) {
          return rowText.includes(target);
        });
        if (!name) {
          return;
        }
        if (!checkbox.checked) {
          checkbox.click();
        }
        const rowAfterClick =
          checkbox.closest("tr, li, .passenger-item, label") || checkbox.parentElement;
        const checkedNow =
          checkbox.checked ||
          Boolean(
            rowAfterClick &&
              rowAfterClick.querySelector('input[type="checkbox"]:checked')
          );
        if (checkedNow) {
          selected.add(name);
          missing.delete(name);
        }
      });
      if (!missing.size) {
        break;
      }
      await wait(500);
    }

    return {
      selected: Array.from(selected),
      missing: Array.from(missing)
    };
  }

  function getPassengerRowForCheckbox(checkbox) {
    return checkbox
      ? checkbox.closest("tr, li, .passenger-item, label") || checkbox.parentElement
      : null;
  }

  function setStudentTicketForPassengerRow(row, checkbox) {
    if (!row) {
      return false;
    }
    const selects = Array.from(row.querySelectorAll("select"));
    const idMatch =
      checkbox && checkbox.id ? /(\d+)$/.exec(checkbox.id) : null;
    if (idMatch) {
      const indexedSelect = document.querySelector(
        '#ticketType_' + idMatch[1] + ", select[id$='_" + idMatch[1] + "']"
      );
      if (indexedSelect && indexedSelect.tagName === "SELECT") {
        selects.push(indexedSelect);
      }
    }

    const seenSelects = new Set();
    for (const select of selects) {
      if (seenSelects.has(select)) {
        continue;
      }
      seenSelects.add(select);
      const studentOption = Array.from(select.options || []).find(function (option) {
        return (
          /学生票/.test(option.textContent || "") ||
          /student/i.test(option.value || "")
        );
      });
      if (!studentOption) {
        continue;
      }
      if (select.value !== studentOption.value) {
        select.value = studentOption.value;
        select.dispatchEvent(new Event("input", { bubbles: true }));
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
      if (select.value === studentOption.value) {
        return true;
      }
    }

    const choiceInputs = Array.from(
      row.querySelectorAll('input[type="radio"], input[type="checkbox"]')
    );
    for (const input of choiceInputs) {
      if (input === checkbox || /^normalPassenger_/.test(input.id || "")) {
        continue;
      }
      const explicitLabel = input.id
        ? document.querySelector('label[for="' + input.id + '"]')
        : null;
      const wrappedLabel = input.closest("label");
      const choiceText = [
        input.value || "",
        input.getAttribute("aria-label") || "",
        explicitLabel ? explicitLabel.textContent : "",
        wrappedLabel ? wrappedLabel.textContent : ""
      ].join(" ");
      if (!/学生票|student/i.test(choiceText)) {
        continue;
      }
      if (!input.checked) {
        input.click();
      }
      if (input.checked) {
        return true;
      }
    }
    return false;
  }

  async function ensureStudentTicketTypes(passengerNames) {
    const targets = passengerNames.map(normalizedPersonText).filter(Boolean);
    const verified = new Set();
    const unverified = new Set(targets);
    const deadline = Date.now() + 14000;

    while (Date.now() < deadline && unverified.size) {
      const checkboxes = getPassengerCheckboxes();
      for (const name of Array.from(unverified)) {
        const checkbox = checkboxes.find(function (item) {
          const row = getPassengerRowForCheckbox(item);
          return normalizedPersonText(row && row.textContent).includes(name);
        });
        const row = getPassengerRowForCheckbox(checkbox);
        if (checkbox && row && setStudentTicketForPassengerRow(row, checkbox)) {
          verified.add(name);
          unverified.delete(name);
        }
      }
      if (unverified.size) {
        await wait(500);
      }
    }

    return {
      verified: Array.from(verified),
      unverified: Array.from(unverified)
    };
  }

  function findEnabledSubmitOrderButton() {
    const selectors = [
      "#submitOrder_id",
      "button#submitOrder_id",
      "a#submitOrder_id",
      "#submitOrder_id button",
      "#submitOrder_id a"
    ];
    const candidates = [];
    const seen = new Set();
    selectors.forEach(function (selector) {
      document.querySelectorAll(selector).forEach(function (element) {
        if (
          ["A", "BUTTON", "INPUT"].includes(element.tagName) &&
          !seen.has(element)
        ) {
          seen.add(element);
          candidates.push(element);
        }
      });
    });
    Array.from(document.querySelectorAll("button, a, input[type='button'], input[type='submit']"))
      .forEach(function (element) {
        const text = String(
          element.textContent || element.value || ""
        ).replace(/\s+/g, "");
        if (text === "提交订单" && !seen.has(element)) {
          seen.add(element);
          candidates.push(element);
        }
      });

    return (
      candidates.find(function (element) {
        const text = String(
          element.textContent || element.value || "提交订单"
        ).replace(/\s+/g, "");
        const disabled =
          element.disabled ||
          element.getAttribute("aria-disabled") === "true" ||
          /disabled/i.test(element.className || "");
        return (
          /提交订单/.test(text) &&
          !disabled &&
          isVisibleElement(element)
        );
      }) || null
    );
  }

  async function waitForSubmitOrderButton(timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const button = findEnabledSubmitOrderButton();
      if (button) {
        return button;
      }
      await wait(450);
    }
    return null;
  }

  async function runConfirmAutofill() {
    const response = await runtimeMessage({ type: "PEEK_CONFIRM_TASK" });
    const task = response && response.ok ? response.task : null;
    if (!task) {
      return false;
    }

    const passengerNames = Array.isArray(task.passengerNames)
      ? task.passengerNames
      : Common.normalizePassengerNames(task.passengerNames).split(/,\s*/).filter(Boolean);
    const trainName = (task.match && task.match.code) || "目标车次";
    const isStudent = task.ticketType === "student";
    const ticketLabel = isStudent ? "学生票" : "普通票";

    if (!passengerNames.length) {
      showDirectPageBanner(
        "红色提醒 · 已进入 " + trainName + " " + ticketLabel + "官方预订页",
        isStudent
          ? "未配置乘车人姓名，因此不会自动勾选或提交。请手动确认乘车人为学生票，并核对日期、价格和订单后提交与支付。"
          : "未配置乘车人姓名，因此不会自动勾选。请核对乘车人、日期、席别和价格后手动提交订单并支付。"
      );
      await runtimeMessage({ type: "COMPLETE_CONFIRM_TASK" });
      return true;
    }

    showDirectPageBanner(
      "红色提醒 · 正在处理 " + trainName + " " + ticketLabel + "乘车人",
      "正在官方订单确认页匹配：" +
        passengerNames.join("、") +
        (isStudent
          ? "，并切换为学生票。" +
            (task.autoSubmitOrder
              ? "仅全部勾选且学生票核验成功后才提交订单，不会自动支付。"
              : "核验学生票后由你手动核对提交。")
          : task.autoSubmitOrder
            ? "。全部勾选成功后会点击提交订单，但不会自动支付。"
            : "。不会自动提交订单或支付。")
    );
    const result = await selectConfiguredPassengers(passengerNames);
    const parts = [];
    if (result.selected.length) {
      parts.push("已勾选：" + result.selected.join("、"));
    }
    if (result.missing.length) {
      parts.push("未找到或不可选：" + result.missing.join("、"));
    }

    let studentResult = { verified: [], unverified: [] };
    let studentReady = !isStudent;
    if (isStudent && result.selected.length) {
      showDirectPageBanner(
        "红色提醒 · 正在确认 " + trainName + " 学生票",
        "正在官方订单确认页把以下乘车人切换并核验为学生票：" +
          result.selected.join("、") +
          "。未全部确认前不会自动提交订单。"
      );
      studentResult = await ensureStudentTicketTypes(result.selected);
      if (studentResult.verified.length) {
        parts.push("学生票已确认：" + studentResult.verified.join("、"));
      }
      if (studentResult.unverified.length) {
        parts.push("未能确认学生票：" + studentResult.unverified.join("、"));
      }
      studentReady =
        result.missing.length === 0 &&
        studentResult.unverified.length === 0 &&
        studentResult.verified.length === passengerNames.length;
    }

    if (
      task.autoSubmitOrder &&
      result.selected.length &&
      result.missing.length === 0 &&
      (!isStudent || studentReady)
    ) {
      showDirectPageBanner(
        "红色提醒 · 正在提交 " + trainName + " " + ticketLabel + "订单",
        parts.join("；") +
          "。正在等待官方“提交订单”按钮可用；本工具不会自动支付。"
      );
      const submitButton = await waitForSubmitOrderButton(14000);
      if (submitButton) {
        await wait(500);
        submitButton.click();
        showDirectPageBanner(
          "红色提醒 · 已点击 " + trainName + " " + ticketLabel + "提交订单",
          parts.join("；") +
            "；已点击官方“提交订单”按钮。请立即核对官方票种、价格和订单结果，并在规定时间内手动完成支付。"
        );
      } else {
        showDirectPageBanner(
          "红色提醒 · 未自动提交 " + trainName + " " + ticketLabel + "订单",
          parts.join("；") +
            "；未找到可用的“提交订单”按钮。请核对票种和订单信息后手动提交并完成支付。"
        );
      }
    } else {
      const autoSubmitNote = task.autoSubmitOrder
        ? result.missing.length
          ? "因存在未找到或不可选的乘车人，已取消自动提交。"
          : isStudent && !studentReady
            ? "未能确认全部乘车人为学生票，已取消自动提交。"
          : "未满足自动提交条件。"
        : isStudent && !studentReady
          ? "请先在官方页面手动确认全部乘车人为学生票。"
          : "";
      showDirectPageBanner(
        "红色提醒 · 请核对 " + trainName + " " + ticketLabel + "订单",
        (parts.join("；") || "未能自动识别乘车人") +
          "。" +
          autoSubmitNote +
          "请核对票种、乘车人、价格和订单信息后手动提交并完成支付。"
      );
    }
    await runtimeMessage({ type: "COMPLETE_CONFIRM_TASK" });
    return true;
  }

  function isConfirmPassengerPage() {
    return /\/otn\/(confirmPassenger|initDc|order)/i.test(location.pathname);
  }

  async function initializeDirectPurchase() {
    const pageUrl = new URL(location.href);
    const directFlag = pageUrl.searchParams.get("radarDirect") === "1";

    if (isConfirmPassengerPage()) {
      const handledConfirm = await runConfirmAutofill();
      if (handledConfirm) {
        return true;
      }
    }

    const consumeTarget = async function () {
      const response = await runtimeMessage({ type: "CONSUME_DIRECT_TARGET" });
      return response && response.ok && response.target ? response.target : null;
    };

    let target = await consumeTarget();
    if (target) {
      await runDirectQuery(target);
      return true;
    }
    if (!directFlag) {
      return false;
    }

    for (let attempt = 0; attempt < 24; attempt += 1) {
      await wait(350);
      target = await consumeTarget();
      if (target) {
        await runDirectQuery(target);
        return true;
      }
    }
    showDirectPageBanner(
      "红色提醒 · 未找到直达预订任务",
      "官方查票页已打开，但直达预订任务已超时或失效。请手动查询并点击对应车次的“预订”。"
    );
    return true;
  }

  async function initializeFromStorage() {
    if (initializationStarted) {
      return;
    }
    initializationStarted = true;
    try {
      const handledDirectPurchase = await initializeDirectPurchase();
      if (handledDirectPurchase) {
        return;
      }
      const session = await chrome.storage.session.get(["pendingStart"]);
      const local = await storageGet("runtime");
      if (session.pendingStart) {
        await chrome.storage.session.remove("pendingStart");
        await startMonitor(true);
        return;
      }
      if (local.runtime && local.runtime.active) {
        await startMonitor(false);
      }
    } catch (_error) {
      // The page remains usable even if extension state cannot be restored.
    }
  }

  chrome.runtime.onMessage.addListener(function (message, _sender, sendResponse) {
    if (!message || !message.type) {
      return undefined;
    }
    if (message.type === "START_MONITOR") {
      startMonitor(message.force).then(sendResponse).catch(function (error) {
        sendResponse({ ok: false, error: error && error.message ? error.message : String(error) });
      });
      return true;
    }
    if (message.type === "STOP_MONITOR") {
      stopMonitor(true).then(function () {
        sendResponse({ ok: true });
      });
      return true;
    }
    return undefined;
  });

  window.addEventListener("pagehide", function () {
    if (monitorActive) {
      runtimeMessage({ type: "RELEASE_LEADER" });
    }
  });

  initializeFromStorage();
})();
