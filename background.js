/* global chrome, importScripts, TicketRadarCommon */
importScripts("common.js");

const Common = self.TicketRadarCommon;
const LEADER_TTL_MS = 50000;
const TAB_TASK_TTL_MS = 5 * 60 * 1000;

function withDefaults() {
  return Object.assign({}, Common.DEFAULT_CONFIG, {
    date: Common.formatDateInput(Common.addDays(new Date(), 1))
  });
}

chrome.runtime.onInstalled.addListener(async function () {
  const current = await chrome.storage.local.get(["config", "runtime"]);
  const patch = {};
  if (!current.config) {
    patch.config = withDefaults();
  }
  if (!current.runtime) {
    patch.runtime = {
      active: false,
      phase: "idle",
      logs: [],
      match: null
    };
  }
  if (Object.keys(patch).length) {
    await chrome.storage.local.set(patch);
  }
});

async function claimLeader(tabId, force) {
  const now = Date.now();
  const state = await chrome.storage.session.get("leader");
  const leader = state.leader;
  const claimable =
    force ||
    !leader ||
    leader.tabId === tabId ||
    now - Number(leader.at || 0) > LEADER_TTL_MS;

  if (!claimable) {
    return { ok: false, leader: leader };
  }

  const nextLeader = { tabId: tabId, at: now };
  await chrome.storage.session.set({ leader: nextLeader });
  return { ok: true, leader: nextLeader };
}

async function heartbeatLeader(tabId) {
  const state = await chrome.storage.session.get("leader");
  if (!state.leader || state.leader.tabId !== tabId) {
    return { ok: false };
  }
  const nextLeader = { tabId: tabId, at: Date.now() };
  await chrome.storage.session.set({ leader: nextLeader });
  return { ok: true };
}

async function releaseLeader(tabId) {
  const state = await chrome.storage.session.get("leader");
  if (!state.leader || state.leader.tabId === tabId) {
    await chrome.storage.session.remove("leader");
    return { ok: true };
  }
  return { ok: true };
}

async function openOfficialPage(preferQueryPage) {
  let tabs = await chrome.tabs.query({ url: "https://kyfw.12306.cn/*" });
  if (preferQueryPage) {
    tabs.sort(function (a, b) {
      const aQuery = String(a.url || "").includes("/otn/leftTicket/");
      const bQuery = String(b.url || "").includes("/otn/leftTicket/");
      return Number(bQuery) - Number(aQuery);
    });
  }

  if (tabs.length) {
    const target = tabs[0];
    await chrome.tabs.update(target.id, { active: true });
    if (target.windowId) {
      await chrome.windows.update(target.windowId, { focused: true });
    }
    return { ok: true, tabId: target.id, reused: true };
  }

  const created = await chrome.tabs.create({
    url: Common.OFFICIAL_QUERY_PAGE,
    active: true
  });
  return { ok: true, tabId: created.id, reused: false };
}

async function startMonitor(message) {
  const config = Common.normalizeConfig(message.config || (await chrome.storage.local.get("config")).config);
  await chrome.storage.local.set({ config: config });

  const tabs = await chrome.tabs.query({ url: "https://kyfw.12306.cn/*" });
  tabs.sort(function (a, b) {
    const aQuery = String(a.url || "").includes("/otn/leftTicket/");
    const bQuery = String(b.url || "").includes("/otn/leftTicket/");
    return Number(bQuery) - Number(aQuery);
  });

  for (const tab of tabs) {
    try {
      const response = await chrome.tabs.sendMessage(tab.id, {
        type: "START_MONITOR",
        force: true
      });
      if (response && response.ok) {
        return {
          ok: true,
          started: true,
          tabId: tab.id,
          opened: false
        };
      }
    } catch (_error) {
      // The tab may still be loading or may predate the extension installation.
    }
  }

  await chrome.storage.session.set({ pendingStart: true });
  const created = await chrome.tabs.create({
    url: Common.OFFICIAL_QUERY_PAGE,
    active: true
  });
  return {
    ok: true,
    started: false,
    opened: true,
    tabId: created.id
  };
}

async function stopMonitor() {
  const session = await chrome.storage.session.get(["leader", "pendingStart"]);
  await chrome.storage.session.remove(["leader", "pendingStart"]);

  const local = await chrome.storage.local.get("runtime");
  const runtime = Object.assign({}, local.runtime || {}, {
    active: false,
    phase: "stopped",
    nextCheck: null,
    stoppedAt: Date.now(),
    summary: "监控已停止"
  });
  await chrome.storage.local.set({ runtime: runtime });

  if (session.leader && session.leader.tabId) {
    try {
      await chrome.tabs.sendMessage(session.leader.tabId, { type: "STOP_MONITOR" });
    } catch (_error) {
      // The tab may already be closed; storage has still been reset above.
    }
  }
  return { ok: true };
}

function createNotification(id, options) {
  return new Promise(function (resolve) {
    chrome.notifications.create(id, options, function () {
      resolve();
    });
  });
}

function pruneTabTaskMap(map, now) {
  const result = {};
  Object.keys(map || {}).forEach(function (tabId) {
    const task = map[tabId];
    if (task && now - Number(task.createdAt || 0) <= TAB_TASK_TTL_MS) {
      result[tabId] = task;
    }
  });
  return result;
}

async function setTabTask(storageKey, tabId, task) {
  const state = await chrome.storage.session.get(storageKey);
  const now = Date.now();
  const map = pruneTabTaskMap(state[storageKey], now);
  map[String(tabId)] = Object.assign({}, task, { createdAt: now });
  await chrome.storage.session.set({ [storageKey]: map });
}

async function peekTabTask(storageKey, tabId) {
  const state = await chrome.storage.session.get(storageKey);
  const now = Date.now();
  const map = pruneTabTaskMap(state[storageKey], now);
  const task = map[String(tabId)] || null;
  return { task: task, map: map };
}

async function consumeTabTask(storageKey, tabId) {
  const result = await peekTabTask(storageKey, tabId);
  if (!result.task) {
    return null;
  }
  delete result.map[String(tabId)];
  await chrome.storage.session.set({ [storageKey]: result.map });
  return result.task;
}

async function completeTabTask(storageKey, tabId) {
  const result = await peekTabTask(storageKey, tabId);
  delete result.map[String(tabId)];
  await chrome.storage.session.set({ [storageKey]: result.map });
  return { ok: true };
}

async function sendMatchAlert(message) {
  const config = Common.normalizeConfig(message.config);
  const match = message.match || {};
  const stations = message.stations || {};
  const baseUrl = Common.officialQueryUrl(config, stations);
  const directUrl =
    baseUrl + (baseUrl.includes("?") ? "&" : "?") + "radarDirect=1";
  const url = config.directPurchase ? directUrl : baseUrl;
  const notificationId = "radar-match-" + Date.now();
  const ticketLabel = config.ticketType === "student" ? "学生票" : "普通票";
  const seatLine = [match.code, match.startTime + " → " + match.arriveTime]
    .filter(Boolean)
    .join("  ");
  const body = [
    (stations.from || config.from) + " → " + (stations.to || config.to),
    ticketLabel,
    match.seat ? match.seat + " " + (match.seatDisplay || "有票") : "",
    seatLine
  ]
    .filter(Boolean)
    .join(" · ");

  await chrome.storage.session.set({
    lastAlert: {
      id: notificationId,
      url: url,
      at: Date.now()
    }
  });

  if (config.notify) {
    await createNotification(notificationId, {
      type: "basic",
      iconUrl: chrome.runtime.getURL(
        config.directPurchase ? "icons/icon128-alert.png" : "icons/icon128.png"
      ),
      title: config.directPurchase
        ? "【红色提醒｜" + ticketLabel + "直达预订】发现余票：" + (match.code || "目标车次")
        : "【" + ticketLabel + "】发现余票：" + (match.code || "目标车次"),
      message: config.directPurchase
        ? body + "。将自动打开官方页面并尝试进入预订，请核对订单。"
        : body + "。点击打开 12306 官方页面。",
      contextMessage: config.directPurchase
        ? ticketLabel + "直达预订风险提示 · 自动提交前会核验票种 · 不会自动支付"
        : "12306 余票雷达 · " + ticketLabel + " · 请在官方页面登录、完成验证与支付",
      priority: 2,
      requireInteraction: true,
      silent: false,
      buttons: [{ title: config.directPurchase ? "打开官方预订" : "打开 12306" }]
    });
  }

  let createdTab = null;
  if (config.autoOpen || config.directPurchase) {
    createdTab = await chrome.tabs.create({
      url: url,
      active: true
    });
    if (config.directPurchase && createdTab.id) {
      await setTabTask("directTargets", createdTab.id, {
        match: match,
        config: config,
        stations: stations
      });
    }
  }

  return {
    ok: true,
    notificationId: notificationId,
    tabId: createdTab && createdTab.id ? createdTab.id : null
  };
}

async function handleMessage(message, sender) {
  if (!message || !message.type) {
    return { ok: false, error: "未知消息" };
  }

  switch (message.type) {
    case "CLAIM_LEADER":
      if (!sender.tab || !sender.tab.id) {
        return { ok: false };
      }
      return claimLeader(sender.tab.id, Boolean(message.force));

    case "HEARTBEAT_LEADER":
      if (!sender.tab || !sender.tab.id) {
        return { ok: false };
      }
      return heartbeatLeader(sender.tab.id);

    case "RELEASE_LEADER":
      if (!sender.tab || !sender.tab.id) {
        return { ok: true };
      }
      return releaseLeader(sender.tab.id);

    case "OPEN_12306":
      return openOfficialPage(true);

    case "START_MONITOR":
      return startMonitor(message);

    case "STOP_MONITOR":
      return stopMonitor();

    case "MATCH_ALERT":
      return sendMatchAlert(message);

    case "CONSUME_DIRECT_TARGET":
      if (!sender.tab || !sender.tab.id) {
        return { ok: false };
      }
      return consumeTabTask("directTargets", sender.tab.id).then(function (target) {
        return { ok: true, target: target };
      });

    case "SET_CONFIRM_TASK":
      if (!sender.tab || !sender.tab.id) {
        return { ok: false };
      }
      return setTabTask("confirmTasks", sender.tab.id, {
        match: message.match || {},
        autoSubmitOrder: message.autoSubmitOrder === true,
        ticketType: message.ticketType === "student" ? "student" : "adult",
        passengerNames: Array.isArray(message.passengerNames)
          ? message.passengerNames
          : []
      }).then(function () {
        return { ok: true };
      });

    case "PEEK_CONFIRM_TASK":
      if (!sender.tab || !sender.tab.id) {
        return { ok: false };
      }
      return peekTabTask("confirmTasks", sender.tab.id).then(function (result) {
        return { ok: true, task: result.task };
      });

    case "COMPLETE_CONFIRM_TASK":
      if (!sender.tab || !sender.tab.id) {
        return { ok: true };
      }
      return completeTabTask("confirmTasks", sender.tab.id);

    default:
      return { ok: false, error: "不支持的消息类型" };
  }
}

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch(function (error) {
      sendResponse({ ok: false, error: error && error.message ? error.message : String(error) });
    });
  return true;
});

chrome.tabs.onRemoved.addListener(async function (tabId) {
  const state = await chrome.storage.session.get([
    "leader",
    "pendingStart",
    "directTargets",
    "confirmTasks"
  ]);
  if (state.leader && state.leader.tabId === tabId) {
    await chrome.storage.session.remove("leader");
  }
  const patch = {};
  ["directTargets", "confirmTasks"].forEach(function (key) {
    if (state[key] && state[key][String(tabId)]) {
      const next = Object.assign({}, state[key]);
      delete next[String(tabId)];
      patch[key] = next;
    }
  });
  if (Object.keys(patch).length) {
    await chrome.storage.session.set(patch);
  }
});

async function openLastAlert() {
  const state = await chrome.storage.session.get("lastAlert");
  if (state.lastAlert && state.lastAlert.url) {
    await chrome.tabs.create({ url: state.lastAlert.url, active: true });
  } else {
    await openOfficialPage(true);
  }
}

chrome.notifications.onClicked.addListener(function (notificationId) {
  if (notificationId.startsWith("radar-match-")) {
    chrome.notifications.clear(notificationId);
    openLastAlert();
  }
});

chrome.notifications.onButtonClicked.addListener(function (notificationId) {
  if (notificationId.startsWith("radar-match-")) {
    chrome.notifications.clear(notificationId);
    openLastAlert();
  }
});
